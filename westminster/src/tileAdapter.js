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

export function reconstructLegacyData(manifest, spine, tiles) {
  if (!manifest || manifest.format !== TILE_FORMAT) throw new Error('not a ' + TILE_FORMAT + ' manifest');
  if (!spine || spine.format !== SPINE_FORMAT) throw new Error('not a ' + SPINE_FORMAT + ' spine');
  const b = [], lb = [], bp = [], bt = {}, trees = [], shops = [];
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
  }
  const expected = manifest.counts?.buildings;
  if (expected !== undefined && b.length !== expected) throw new Error(`tile set has ${b.length} buildings, manifest expects ${expected}`);
  for (let i = 0; i < b.length; i++) if (!b[i]) throw new Error('building index ' + i + ' missing from tile set');
  lb.sort((x, y) => x[0] - y[0]);
  bp.sort((x, y) => x[0] - y[0]);
  const w = spine.world;
  const R = spine.roads, L = spine.landscape;
  return {
    c: { lat: w.lat, lon: w.lon, half: w.half },
    b, r: R.r, w: L.w, wr: L.wr, g: L.g, rl: L.rl,
    pts: spine.places.pts, lb, t: trees, x: spine.props,
    bw: R.bw, hg: spine.hg, th: spine.th, wl: L.wl,
    br: R.br, rb: R.rb, ph: spine.places.ph || [],
    rn: R.rn, sh: shops, bt, bp, ow: R.ow, rt: R.rt,
  };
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
