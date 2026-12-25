// Migration adapter: rebuild the legacy `data` object the game already understands from a gtl-spine/1
// spine plus every gtl-tiles/1 tile. This lets the unchanged runtime boot from compiled output
// (?tiles=1) and gives P2 a byte-for-byte seam before individual subsystems start streaming tiles.
import { TILE_FORMAT } from './tiles.js';

export const SPINE_FORMAT = 'gtl-spine/1';

const TAG_KEYS = [['colour', 'c'], ['material', 'm'], ['roofShape', 'rs'], ['roofColour', 'rc'], ['levels', 'l']];
// Compiled coordinates are rounded to 0.01 m; round again after adding the tile origin so the legacy
// object gets the same clean numbers as map.json (-37.2, not -37.19999999999999).
const r2 = v => Math.round(v * 100) / 100;
const worldPoly = (tile, poly) => poly.map(p => [r2(tile.x0 + p[0]), r2(tile.z0 + p[1])]);

// The spine no longer carries the 6 MB global height grid. Each tile has a 4 m int16 terrain patch with a one-cell
// halo; stitch them into the legacy {x0, step, n, b(base64 int16 LE)} grid and copy the outermost ring from its
// neighbour (the original grid reaches 10 m beyond the map square; runtime never samples outside WORLD).
function rebuildTerrain(manifest, tiles) {
  const meta = manifest.terrain;
  if (!meta) throw new Error('manifest has no terrain metadata');
  const { x0, step, n } = meta, v = new Int16Array(n * n), seen = new Uint8Array(n * n);
  for (const tile of tiles) {
    const t = tile.terrain; if (!t) continue;
    const bi = Math.round((t.x0 - x0) / step), bj = Math.round((t.z0 - x0) / step);
    for (let r = 0; r < t.nz; r++) {
      const gj = bj + r; if (gj < 0 || gj >= n) continue;
      for (let c = 0; c < t.nx; c++) {
        const gi = bi + c; if (gi < 0 || gi >= n) continue;
        v[gj * n + gi] = t.data[r * t.nx + c]; seen[gj * n + gi] = 1;
      }
    }
  }
  for (let j = 0; j < n; j++) { let last = -1; for (let i = 0; i < n; i++) { const k = j * n + i; if (seen[k]) last = v[k]; else if (last >= 0) v[k] = last; } let next = -1; for (let i = n - 1; i >= 0; i--) { const k = j * n + i; if (seen[k]) next = v[k]; else if (next >= 0) v[k] = next; } }
  for (let i = 0; i < n; i++) { let last = -1; for (let j = 0; j < n; j++) { const k = j * n + i; if (seen[k]) last = v[k]; else if (last >= 0) v[k] = last; } let next = -1; for (let j = n - 1; j >= 0; j--) { const k = j * n + i; if (seen[k]) next = v[k]; else if (next >= 0) v[k] = next; } }
  const bytes = new Uint8Array(n * n * 2);
  for (let k = 0; k < n * n; k++) { const q = v[k]; bytes[2 * k] = q & 255; bytes[2 * k + 1] = (q >> 8) & 255; }
  let b;
  if (typeof Buffer !== 'undefined') b = Buffer.from(bytes).toString('base64');
  else { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); b = btoa(s); }
  return { x0, step, n, b };
}

export function reconstructLegacyData(manifest, spine, tiles) {
  if (!manifest || manifest.format !== TILE_FORMAT) throw new Error('not a ' + TILE_FORMAT + ' manifest');
  if (!spine || spine.format !== SPINE_FORMAT) throw new Error('not a ' + SPINE_FORMAT + ' spine');
  const b = [], lb = [], bp = [], bt = {}, trees = [], shops = [];
  const props = {}, water = [], wl = [], green = [], wr = [];
  for (const tile of tiles) {
    for (const rec of tile.buildings) {
      const i = rec.sourceIndex;
      if (i === undefined || i === null) throw new Error('building record without sourceIndex in tile ' + tile.ix + ',' + tile.iz);
      const poly = worldPoly(tile, rec.footprint);
      const row = [poly, rec.height];
      if (rec.name) row.push(rec.name);
      b[i] = row;
      if (rec.tags) {
        const t = {};
        for (const [from, to] of TAG_KEYS) if (rec.tags[from] !== undefined) t[to] = rec.tags[from];
        if (Object.keys(t).length) bt[String(i)] = t;
      }
      if (rec.lidar) lb.push([i, rec.lidar.top, rec.lidar.tiers.map(q => [worldPoly(tile, q[0]), q[1], q[2]])]);
      if (rec.parts) bp.push([i, rec.partsWhole ? 1 : 0, rec.parts.map(q => [worldPoly(tile, q[0]), ...q.slice(1)])]);
    }
    for (const t of tile.trees) {
      const row = [r2(tile.x0 + t[0]), r2(tile.z0 + t[1]), t[2], t[3]];
      if (t[4]) row.push(1);
      trees.push(row);
    }
    for (const s of tile.places.shops) shops.push([r2(tile.x0 + s[0]), r2(tile.z0 + s[1]), s[2], s[3]]);
    // furniture and landscape are no longer in the spine: points are unique in their tile, line pieces are split at
    // tile borders, and landscape polygons are clipped into the tiles they overlap.
    for (const [layer, list] of Object.entries(tile.props || {})) {
      const out = props[layer] || (props[layer] = []);
      for (const q of list) out.push(typeof q[0] === 'number' ? [r2(tile.x0 + q[0]), r2(tile.z0 + q[1])] : worldPoly(tile, q));
    }
    const L = tile.landscape || { water: [], green: [] };
    for (const q of L.water) { water.push(worldPoly(tile, q.poly)); wl.push(q.level); if (q.tidal) wr.push(water.length - 1); }
    for (const q of L.green) green.push(worldPoly(tile, q.poly));
  }
  const expected = manifest.counts?.buildings;
  if (expected !== undefined && b.length !== expected) throw new Error(`tile set has ${b.length} buildings, manifest expects ${expected}`);
  for (let i = 0; i < b.length; i++) if (!b[i]) throw new Error('building index ' + i + ' missing from tile set');
  lb.sort((x, y) => x[0] - y[0]);
  bp.sort((x, y) => x[0] - y[0]);
  const w = spine.world;
  const R = spine.roads;
  return {
    c: { lat: w.lat, lon: w.lon, half: w.half },
    b, r: R.r, w: water, wr, g: green, rl: spine.rl || [],
    pts: spine.places.pts, lb, t: trees, x: props,
    bw: R.bw, hg: rebuildTerrain(manifest, tiles), th: spine.th, wl,
    br: R.br, rb: R.rb, ph: spine.places.ph || [],
    rn: R.rn, sh: shops, bt, bp, ow: R.ow, rt: R.rt,
  };
}

// Load only the tiles overlapping a square pilot district of ±half metres around the origin. Buildings, trees,
// props and landscape are cropped, building indices are compacted, and the terrain grid is rebuilt only for the
// pilot square — enough for the Whitehall pilot to boot from 36 tiles instead of all 400.
export function reconstructPilotData(manifest, spine, tiles, half = 900) {
  if (!manifest || manifest.format !== TILE_FORMAT) throw new Error('not a ' + TILE_FORMAT + ' manifest');
  if (!spine || spine.format !== SPINE_FORMAT) throw new Error('not a ' + SPINE_FORMAT + ' spine');
  const inside = (x, z) => Math.abs(x) <= half && Math.abs(z) <= half;
  const recs = [];
  for (const tile of tiles) for (const rec of tile.buildings) {
    let cx = 0, cz = 0; for (const q of rec.footprint) { cx += q[0]; cz += q[1]; } cx = tile.x0 + cx / rec.footprint.length; cz = tile.z0 + cz / rec.footprint.length;
    if (inside(cx, cz)) recs.push([rec.sourceIndex, tile, rec]);
  }
  recs.sort((a, b) => a[0] - b[0]);
  const b = [], lb = [], bp = [], bt = {}, trees = [], shops = [], maps = new Map();
  const props = {}, water = [], wl = [], green = [], wr = [];
  for (let i = 0; i < recs.length; i++) {
    const [src, tile, rec] = recs[i], ni = i; maps.set(src, ni);
    const poly = worldPoly(tile, rec.footprint), row = [poly, rec.height]; if (rec.name) row.push(rec.name); b[ni] = row;
    if (rec.tags) { const t = {}; for (const [from, to] of TAG_KEYS) if (rec.tags[from] !== undefined) t[to] = rec.tags[from]; if (Object.keys(t).length) bt[String(ni)] = t; }
    if (rec.lidar) lb.push([ni, rec.lidar.top, rec.lidar.tiers.map(q => [worldPoly(tile, q[0]), q[1], q[2]])]);
    if (rec.parts) bp.push([ni, rec.partsWhole ? 1 : 0, rec.parts.map(q => [worldPoly(tile, q[0]), ...q.slice(1)])]);
  }
  lb.sort((x, y) => x[0] - y[0]); bp.sort((x, y) => x[0] - y[0]);
  for (const tile of tiles) {
    for (const t of tile.trees) { const x = r2(tile.x0 + t[0]), z = r2(tile.z0 + t[1]); if (!inside(x, z)) continue; const row = [x, z, t[2], t[3]]; if (t[4]) row.push(1); trees.push(row); }
    for (const s of tile.places.shops) { const x = r2(tile.x0 + s[0]), z = r2(tile.z0 + s[1]); if (inside(x, z)) shops.push([x, z, s[2], s[3]]); }
    for (const [layer, list] of Object.entries(tile.props || {})) {
      const out = props[layer] || (props[layer] = []);
      for (const q of list) { if (typeof q[0] === 'number') { const x = r2(tile.x0 + q[0]), z = r2(tile.z0 + q[1]); if (inside(x, z)) out.push([x, z]); } else { const wp = worldPoly(tile, q), bb = bboxOf(wp); if (bb[2] >= -half && bb[0] <= half && bb[3] >= -half && bb[1] <= half) out.push(wp); } }
    }
    const L = tile.landscape || { water: [], green: [] };
    for (const q of L.water) { const wp = worldPoly(tile, q.poly), bb = bboxOf(wp); if (bb[2] < -half || bb[0] > half || bb[3] < -half || bb[1] > half) continue; water.push(wp); wl.push(q.level); if (q.tidal) wr.push(water.length - 1); }
    for (const q of L.green) { const wp = worldPoly(tile, q.poly), bb = bboxOf(wp); if (bb[2] < -half || bb[0] > half || bb[3] < -half || bb[1] > half) continue; green.push(wp); }
  }
  // cropped terrain grid covering the pilot square at the native 4 m step
  const meta = manifest.terrain, step = meta.step, x0 = -half, n = Math.round(2 * half / step) + 1, v = new Int16Array(n * n), seen = new Uint8Array(n * n);
  for (const tile of tiles) { const t = tile.terrain; if (!t) continue; const bi = Math.round((t.x0 - x0) / step), bj = Math.round((t.z0 - x0) / step);
    for (let r = 0; r < t.nz; r++) { const gj = bj + r; if (gj < 0 || gj >= n) continue; for (let c = 0; c < t.nx; c++) { const gi = bi + c; if (gi < 0 || gi >= n) continue; v[gj * n + gi] = t.data[r * t.nx + c]; seen[gj * n + gi] = 1; } } }
  // fill any uncovered border cells from their nearest seen neighbour
  for (let pass = 0; pass < 2; pass++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * n + i; if (seen[k]) continue; const ns = [i > 0 ? k - 1 : -1, i < n - 1 ? k + 1 : -1, j > 0 ? k - n : -1, j < n - 1 ? k + n : -1]; for (const q of ns) if (q >= 0 && seen[q]) { v[k] = v[q]; seen[k] = 2; break; } }
  const bytes = new Uint8Array(n * n * 2); for (let k = 0; k < n * n; k++) { const q = v[k]; bytes[2 * k] = q & 255; bytes[2 * k + 1] = (q >> 8) & 255; }
  let hb; if (typeof Buffer !== 'undefined') hb = Buffer.from(bytes).toString('base64'); else { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); hb = btoa(s); }
  const w = spine.world, R = spine.roads;
  return {
    c: { lat: w.lat, lon: w.lon, half }, b, r: R.r, w: water, wr, g: green, rl: spine.rl || [],
    pts: (spine.places.pts || []).filter(p => inside(p[1], p[2])), lb, t: trees, x: props,
    bw: R.bw, hg: { x0, step, n, b: hb }, th: spine.th, wl,
    br: R.br, rb: R.rb, ph: (spine.places.ph || []).filter(p => inside(p[0], p[1])),
    rn: R.rn, sh: shops, bt, bp, ow: R.ow, rt: R.rt,
  };
}
const bboxOf = p => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const q of p) { if (q[0] < a) a = q[0]; if (q[1] < b) b = q[1]; if (q[0] > c) c = q[0]; if (q[1] > d) d = q[1]; } return [a, b, c, d]; };

export async function loadPilotFromTiles(manifest, spine, loadTile, half = 900, concurrency = 8) {
  const recs = manifest.tiles.filter(rec => rec.x0 + rec.size >= -half && rec.x0 <= half && rec.z0 + rec.size >= -half && rec.z0 <= half);
  const out = new Array(recs.length); let next = 0, failure = null;
  async function worker() { while (!failure && next < recs.length) { const at = next++; try { out[at] = await loadTile(recs[at]); } catch (e) { failure = failure || e; } } }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, recs.length)) }, worker));
  if (failure) throw failure;
  return reconstructPilotData(manifest, spine, out, half);
}

// Load and reconstruct every tile with bounded concurrency. `loadTile(record)` must resolve to a parsed tile
// (for example `fetch(record.file).then(r => r.arrayBuffer()).then(parseTile)`). A failure in one worker stops
// new work and rejects the whole load so the existing retry/error path in main.js can handle it.
export async function loadCityFromTiles(manifest, spine, loadTile, concurrency = 16) {
  if (!Array.isArray(manifest.tiles)) throw new Error('manifest has no tile list');
  const out = new Array(manifest.tiles.length);
  let next = 0, failure = null;
  async function worker() {
    while (!failure && next < manifest.tiles.length) {
      const at = next++;
      try { out[at] = await loadTile(manifest.tiles[at]); }
      catch (e) { failure = failure || e; }
    }
  }
  const workers = Math.max(1, Math.min(concurrency, manifest.tiles.length));
  await Promise.all(Array.from({ length: workers }, worker));
  if (failure) throw failure;
  return reconstructLegacyData(manifest, spine, out);
}
