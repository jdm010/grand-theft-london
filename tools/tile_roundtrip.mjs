// Compile the London tile set from westminster/map.json, decode every tile with the runtime decoder,
// and check that the compiled representation preserves the source features and is deterministic.
// Usage: node tools/tile_roundtrip.mjs
import { execFileSync } from 'child_process';
import { mkdtemp, rm, readFile } from 'fs/promises';
import { createHash } from 'crypto';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseTile, loadTile, tileAt, parseTileHeader, TILE_FORMAT, TILE_MAGIC } from '../westminster/src/tiles.js';
import { reconstructLegacyData, loadCityFromTiles, SPINE_FORMAT } from '../westminster/src/tileAdapter.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mapPath = path.join(root, 'westminster/map.json');
const tmp = await mkdtemp(path.join(os.tmpdir(), 'gtl-tiles-'));
let failed = 0;
const ok = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) failed++; };
const sha = b => createHash('sha256').update(b).digest('hex');

function compile(out) {
  return execFileSync('python3', [path.join(root, 'tools/compile_london.py'), mapPath, out], { cwd: root, encoding: 'utf8' });
}

try {
  const outA = path.join(tmp, 'a'), outB = path.join(tmp, 'b');
  const log = compile(outA);
  compile(outB);
  console.log(log.trim().split('\n').map(l => '     ' + l).join('\n'));

  const source = JSON.parse(await readFile(mapPath, 'utf8'));
  const manBuf = await readFile(path.join(outA, 'manifest.json'));
  const man = JSON.parse(manBuf);
  ok(man.format === TILE_FORMAT, `manifest format is ${TILE_FORMAT}`);
  ok(man.tileCount === man.grid.nx * man.grid.nz && man.tiles.length === man.tileCount, `manifest lists ${man.tileCount} tiles (${man.grid.nx}x${man.grid.nz})`);
  ok(man.source.sha256 === sha(await readFile(mapPath)), 'manifest pins the source map hash');

  // deterministic output
  const manB = JSON.parse(await readFile(path.join(outB, 'manifest.json'), 'utf8'));
  ok(manB.tiles.every((t, i) => t.sha256 === man.tiles[i].sha256), 'second compile produces identical tile bytes');
  ok(sha(manBuf) === sha(await readFile(path.join(outB, 'manifest.json'))), 'second compile produces an identical manifest');

  // the spine carries global truth for the legacy adapter
  const spineBuf = await readFile(path.join(outA, 'spine.json'));
  const spine = JSON.parse(spineBuf);
  ok(spine.format === SPINE_FORMAT, `spine format is ${SPINE_FORMAT}`);
  ok(!('hg' in spine) && !('props' in spine) && !('landscape' in spine) && man.terrain && man.terrain.n === 1506, 'spine omits terrain, furniture and landscape (all rebuilt from tiles); manifest carries terrain geometry metadata');
  ok(man.spine && man.spine.sha256 === sha(spineBuf) && man.spine.bytes === spineBuf.length, 'manifest pins the spine hash and size');
  ok(sha(await readFile(path.join(outB, 'spine.json'))) === man.spine.sha256, 'second compile produces an identical spine');

  // decode every tile with the browser decoder (Node 22 has DecompressionStream)
  const decoded = [];
  let bytes = 0, sections = 0, badTiles = [];
  for (const rec of man.tiles) {
    const buf = await readFile(path.join(outA, rec.file));
    bytes += buf.length;
    const head = parseTileHeader(buf);
    const tile = await parseTile(buf);
    sections += tile.sections.length;
    const cx = rec.x0 + rec.size / 2, cz = rec.z0 + rec.size / 2;
    const checks = [
      sha(buf) === rec.sha256 && buf.length === rec.bytes,
      String.fromCharCode(...buf.subarray(0, 4)) === TILE_MAGIC && head.sections.length === 8,
      tile.ix === rec.ix && tile.iz === rec.iz && tile.x0 === rec.x0 && tile.z0 === rec.z0,
      tile.terrain && tile.terrain.nx >= 3 && tile.terrain.nz >= 3 && tile.terrain.data.length === tile.terrain.nx * tile.terrain.nz,
      tile.buildings.length === rec.counts.buildings && tile.roads.length === rec.counts.roads && tile.trees.length === rec.counts.trees && tile.places.shops.length === rec.counts.shops,
      tileAt(man, cx, cz).id === rec.id,
    ];
    if (checks.some(c => !c)) badTiles.push(rec.file);
    decoded.push(tile);
  }
  console.log(`     decoded ${decoded.length} tiles, ${sections} sections, ${(bytes / 1e6).toFixed(1)} MB`);
  ok(decoded.length === man.tileCount && badTiles.length === 0, `all ${man.tileCount} tiles decode, match their manifest hash/shape, and resolve through tileAt()` + (badTiles.length ? ': ' + badTiles.slice(0, 4).join(', ') : ''));

  const buildings = decoded.flatMap(t => t.buildings);
  const sourceIndices = new Set(buildings.map(b => b.sourceIndex));
  ok(buildings.length === source.b.length, `all ${source.b.length} buildings survive compilation`);
  ok(sourceIndices.size === source.b.length && Math.min(...sourceIndices) === 0 && Math.max(...sourceIndices) === source.b.length - 1, 'building source indices are unique and complete');

  const trees = decoded.flatMap(t => t.trees);
  ok(trees.length === (source.t || []).length, `all ${(source.t || []).length} trees survive compilation`);
  const shops = decoded.flatMap(t => t.places.shops), landmarks = decoded.flatMap(t => t.places.landmarks);
  ok(shops.length === (source.sh || []).length, `all ${(source.sh || []).length} shops survive compilation`);
  ok(landmarks.length === (source.pts || []).length, `all ${(source.pts || []).length} landmark points survive compilation`);

  // roads: each source road keeps its total length after tile splitting, within 5 cm
  const roadLen = new Map();
  const roadMeta = new Map();
  for (const t of decoded) for (const r of t.roads) {
    if (!r.id.startsWith('r:')) continue;
    let len = 0; for (let i = 1; i < r.line.length; i++) len += Math.hypot(r.line[i][0] - r.line[i - 1][0], r.line[i][1] - r.line[i - 1][1]);
    roadLen.set(r.sourceIndex, (roadLen.get(r.sourceIndex) || 0) + len);
    roadMeta.set(r.sourceIndex, r);
  }
  let lengthErrors = 0, missingRoads = 0, degenerateRoads = 0;
  const validRoad = i => {
    const line = source.r[i][0];
    let len = 0; for (let k = 1; k < line.length; k++) len += Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]);
    return len > 1e-6;
  };
  source.r.forEach(([line], i) => {
    if (!validRoad(i)) { degenerateRoads++; return; }
    let len = 0; for (let k = 1; k < line.length; k++) len += Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]);
    if (!roadLen.has(i)) missingRoads++;
    else if (Math.abs(roadLen.get(i) - len) > 0.05) lengthErrors++;
  });
  ok(missingRoads === 0, 'every non-degenerate source road is present in at least one tile');
  ok(lengthErrors === 0, 'road splitting preserves total length (within 5 cm)');
  ok(man.skipped.zeroLengthRoads === degenerateRoads, `${degenerateRoads} zero-length source roads are reported as skipped`);
  let named = 0, oneWay = 0, bridge = 0;
  for (const [i, r] of roadMeta) {
    if (source.rn && source.rn[i] && r.name === source.rn[i]) named++;
    if (source.ow && source.ow[i] && r.oneWay === source.ow[i]) oneWay++;
    if (source.br && source.br[i] && r.isBridge && r.bridgeDeck) bridge++;
  }
  const validKeys = o => Object.keys(o || {}).filter(k => +k < source.r.length && validRoad(+k));
  ok(named === validKeys(source.rn).length, `all ${named} street names on real roads are attached`);
  ok(oneWay === validKeys(source.ow).length, `all ${oneWay} one-way directions on real roads are attached`);
  ok(bridge === validKeys(source.br).length, `all ${bridge} bridge deck profiles on real roads are attached`);

  // building side tables are folded into the building records
  const parts = buildings.filter(b => b.parts).reduce((n, b) => n + b.parts.length, 0);
  ok(parts === (source.bp || []).reduce((n, e) => n + e[2].length, 0), `all ${parts} OSM building parts are embedded in building records`);
  ok(buildings.filter(b => b.lidar).length === (source.lb || []).length, `all ${(source.lb || []).length} LiDAR building entries are embedded`);
  ok(buildings.filter(b => b.tags).length === Object.keys(source.bt || {}).length, `all ${Object.keys(source.bt || {}).length} tagged buildings keep their tags`);

  // landscape covers every source polygon somewhere (count of pieces >= source count; sample-level)
  ok(decoded.some(t => t.landscape.water.length > 0) && decoded.some(t => t.landscape.green.length > 0), 'water and green polygons are distributed across landscape tiles');
  ok(decoded.every(t => t.terrain.baseY === man.baseY), 'terrain patches carry the shared base height');

  // legacy adapter: spine + tiles reconstruct the data object the current runtime expects
  const data = reconstructLegacyData(man, spine, decoded);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  ok(data.c.lat === source.c.lat && data.c.lon === source.c.lon && data.c.half === source.c.half, 'adapter restores world origin and extent');
  ok(same(data.r, source.r) && same(data.rn, source.rn) && same(data.ow, source.ow) && same(data.br, source.br) && same(data.rt, source.rt), 'adapter restores roads, names, one-way data, bridges and tunnels exactly');
  const area = poly => { let a = 0; for (let i = 0; i < poly.length; i++) { const u = poly[i], v = poly[(i + 1) % poly.length]; a += u[0] * v[1] - v[0] * u[1]; } return Math.abs(a) / 2; };
  const totalArea = polys => polys.reduce((s, p) => s + area(p), 0);
  const tidalArea = (w, wr) => wr.reduce((s, i) => s + area(w[i]), 0);
  ok(data.w.length >= source.w.length && data.g.length >= source.g.length
    && Math.abs(totalArea(data.w) - totalArea(source.w)) < 1 && Math.abs(tidalArea(data.w, data.wr) - tidalArea(source.w, source.wr)) < 2
    && Math.abs(totalArea(data.g) - totalArea(source.g)) < 5, `adapter rebuilds water/green from clipped tiles with preserved area (${data.w.length} water / ${data.g.length} green pieces vs ${source.w.length}/${source.g.length})`);
  const sameSet = (a, b) => JSON.stringify(a.map(q => JSON.stringify(q)).sort()) === JSON.stringify(b.map(q => JSON.stringify(q)).sort());
  const ptLayers = ['lamp', 'signal', 'bus', 'bench', 'bin', 'bollard'], lineLayers = ['fence', 'wall', 'hedge', 'steps'];
  ok(ptLayers.every(k => sameSet(data.x[k] || [], source.x[k] || [])), 'adapter restores all furniture points (trees, lamps, signals, stops, benches, bins, bollards)');
  const lineLen = lines => (lines || []).reduce((s, p) => s + p.slice(1).reduce((q, pt, i) => q + Math.hypot(pt[0] - p[i][0], pt[1] - p[i][1]), 0), 0);
  ok(lineLayers.every(k => Math.abs(lineLen(data.x[k]) - lineLen(source.x[k])) < 0.5), 'adapter restores all furniture lines (fences, walls, hedges, steps) with the same total length');
  ok(same(data.bw, source.bw) && same(data.rb, source.rb) && same(data.pts, source.pts), 'adapter restores bridge ways, rail decks and landmarks exactly');
  const decodeHG = h => { const buf = Buffer.from(h.b, 'base64'), dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), out = new Int16Array(h.n * h.n); for (let k = 0; k < out.length; k++) out[k] = dv.getInt16(k * 2, true); return out; };
  const origHG = decodeHG(source.hg), rebuiltHG = decodeHG(data.hg);
  let hgMismatch = 0; for (let j = 1; j < data.hg.n - 1; j++) for (let i = 1; i < data.hg.n - 1; i++) if (origHG[j * data.hg.n + i] !== rebuiltHG[j * data.hg.n + i]) hgMismatch++;
  ok(data.hg.x0 === source.hg.x0 && data.hg.step === source.hg.step && data.hg.n === source.hg.n && hgMismatch === 0 && data.th === source.th, `adapter rebuilds terrain from tile patches exactly inside the tiled square (${hgMismatch} mismatches); outer ring copied from neighbours`);
  let bMismatch = 0;
  for (let i = 0; i < source.b.length; i++) {
    const s = source.b[i], d = data.b[i];
    if (!d || !same(d[0], s[0]) || Math.abs(d[1] - s[1]) > 0.011 || (d[2] || '') !== (s[2] || '')) bMismatch++;
  }
  ok(bMismatch === 0, `adapter restores all ${source.b.length} building footprints, heights and names (${bMismatch} mismatches)`);
  ok(same(data.bt, source.bt), 'adapter restores all building tags');
  const byIndex = (list) => list.slice().sort((a, b) => a[0] - b[0]);
  ok(same(byIndex(data.lb), byIndex(source.lb)), 'adapter restores all LiDAR building tiers exactly');
  ok(same(byIndex(data.bp), byIndex(source.bp)), 'adapter restores all OSM building parts exactly');
  const sig = rows => rows.map(r => JSON.stringify(r)).sort();
  ok(same(sig(data.t), sig(source.t)), `adapter restores all ${source.t.length} trees (order-independent)`);
  ok(same(sig(data.sh), sig(source.sh)), `adapter restores all ${source.sh.length} shops/venues (order-independent)`);
  const loaded = await loadCityFromTiles(man, spine, async rec => parseTile(await readFile(path.join(outA, rec.file))), 16);
  ok(loaded.b.length === source.b.length && loaded.r.length === source.r.length && loaded.t.length === source.t.length && same(loaded.bt, source.bt), 'loadCityFromTiles loads and reconstructs the whole city with bounded concurrency');

  // a smaller grid compiles as well
  const outC = path.join(tmp, 'c');
  execFileSync('python3', [path.join(root, 'tools/compile_london.py'), mapPath, outC, '--tile-size', '500'], { cwd: root, encoding: 'utf8' });
  const manC = JSON.parse(await readFile(path.join(outC, 'manifest.json'), 'utf8'));
  ok(manC.tileSize === 500 && manC.grid.nx === 12 && manC.tileCount === 144, '--tile-size 500 produces a 12x12 grid');
  const sample = await loadTile('file://' + path.join(outC, manC.tiles[0].file), { fetchImpl: async url => { const b = await readFile(fileURLToPath(url)); return { ok: true, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; } });
  ok(sample.ix === 0 && sample.iz === 0 && sample.buildings.length === manC.tiles[0].counts.buildings, 'loadTile() fetches and decodes through the injectable fetch path');
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e));
  failed++;
} finally {
  await rm(tmp, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall tile checks passed');
process.exit(failed ? 1 : 0);
