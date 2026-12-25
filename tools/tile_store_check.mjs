// Node checks for the client tile store and lazy terrain cache: bounded async loading, retry, dedupe, LRU eviction,
// terrain patch transfer/typing, coarse fallback and seam continuity against the compiled tile set.
import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseTile } from '../westminster/src/tiles.js';
import { TileStore, TerrainCache, coarseFromLegacy } from '../westminster/src/tileStore.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tilesDir = path.join(root, 'westminster/tiles');
const manifest = JSON.parse(await readFile(path.join(tilesDir, 'manifest.json'), 'utf8'));
let failed = 0;
const ok = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) failed++; };

const calls = [];
let failedOnce = true;
const fetchImpl = async url => {
  calls.push(url);
  const clean = url.replace(/^tiles\//, '').replace(/\?.*$/, '');
  if (clean === 'tile-05-05.ltl' && failedOnce) { failedOnce = false; return { ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) }; }
  const buf = await readFile(path.join(tilesDir, clean));
  return { ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
};
const store = new TileStore({ manifest, base: 'tiles/', workers: 6, cacheSize: 24, fetchImpl, decode: b => parseTile(b), useWorker: false });
const all = await Promise.all(manifest.tiles.map(rec => store.request(rec)));
ok(all.length === 400 && all.every(t => t && t.meta && t.buildings && t.terrain), 'loads all 400 tiles with local decode');
ok(store.stats.fetched === 400 && store.stats.retries >= 1, `retried the injected 503 and fetched ${store.stats.fetched} tiles`);
const attempted = calls.filter(u => /tile-05-05\.ltl/.test(u));
ok(attempted.length >= 2 && /\?retry=1/.test(attempted[1] || ''), 'retry uses the retry query parameter on the same tile');
ok(store.stats.evictions >= 370 && store.size === 24, `LRU cache stays bounded (${store.size} entries, ${store.stats.evictions} evictions)`);

// dedupe concurrent requests for one tile
const one = manifest.tiles.find(t => t.file === 'tile-10-10.ltl');
const before = store.stats.fetched;
const dup = await Promise.all([store.request(one), store.request(one), store.request(one)]);
ok(dup[0] === dup[1] && dup[1] === dup[2] && store.stats.fetched === before + 1, 'concurrent requests for a tile share one fetch/cache entry');

// terrain cache: coarse fallback until the patch loads, then exact 4 m samples
const source = JSON.parse(await readFile(path.join(root, 'westminster/map.json'), 'utf8'));
const coarse = coarseFromLegacy(source.hg, 4);
const cache = new TerrainCache(store, { coarse });
const x = 360, z = -120;
const coarseBefore = cache.hAt(x, z);
ok(!cache.has(x, z) && Math.abs(coarseBefore - 5.6) < 8, `coarse terrain fallback works before a tile is loaded (${coarseBefore.toFixed(2)} m)`);
await cache.ensure(x, z);
ok(cache.has(x, z), 'ensure() loads the terrain patch containing a point');
// exact expected sample from source hg at 4 m grid (same triangle interpolation as main hAt)
const h = source.hg, bin = Buffer.from(h.b, 'base64'), u = new Uint8Array(bin), src = new Int16Array(u.buffer, u.byteOffset, u.length >> 1);
const i = Math.max(0, Math.min(h.n - 1.001, (x - h.x0) / h.step)), j = Math.max(0, Math.min(h.n - 1.001, (z - h.x0) / h.step));
const a = i | 0, b = j | 0, fu = i - a, fv = j - b, k = b * h.n + a;
const exact = (fu + fv <= 1 ? src[k] + (src[k + 1] - src[k]) * fu + (src[k + h.n] - src[k]) * fv : src[k + h.n + 1] + (src[k + h.n] - src[k + h.n + 1]) * (1 - fu) + (src[k + 1] - src[k + h.n + 1]) * (1 - fv)) / 100;
ok(Math.abs(cache.hAt(x, z) - exact) < 0.02, `loaded terrain patch matches the source height grid (${cache.hAt(x, z).toFixed(2)} m vs ${exact.toFixed(2)} m)`);

// seam continuity across a 300 m tile boundary: both patches include one halo cell and agree on shared world points
await Promise.all([cache.ensure(290, -120), cache.ensure(310, -120), cache.ensure(360, -130), cache.ensure(360, 170)]);
let maxSeam = 0, seamPoints = 0;
const size = manifest.tileSize, gx = manifest.grid.x0;
for (let tz = -3; tz <= -1; tz++) {
  const seamZ = gx + tz * size, sx = gx + 11 * size;
  for (let u = 0.25; u < 1; u += 0.25) for (const xw of [sx - 40, sx, sx + size + 70]) {
    await cache.ensure(xw, seamZ - 5); await cache.ensure(xw, seamZ + 5);
    const d = Math.abs(cache.hAt(xw, seamZ - 0.01) - cache.hAt(xw, seamZ + 0.01)); maxSeam = Math.max(maxSeam, d); seamPoints++;
  }
}
ok(seamPoints > 0 && maxSeam < 0.06, `terrain patches are continuous across tile seams (max step ${maxSeam.toFixed(2)} m over ${seamPoints} points)`);

store.destroy();
console.log(failed ? `\n${failed} tile store check(s) failed` : '\nall tile store checks passed');
process.exit(failed ? 1 : 0);
