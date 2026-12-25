// Client-side semantic tile store: bounded worker pool, transferable terrain buffers, priority queue, retry and an
// LRU cache. `?tiles=1` uses it for the compiled tile load; streaming subsystems can call getTile()/prefetch()
// on demand without fetching the whole grid, and TerrainCache provides a coarse fallback behind hAt().
//
// The worker script is embedded as a string so the hosted build stays a single inline game.html; it replicates the
// small header/JSON decoder from tiles.js and transfers the decoded terrain Int16Array buffer back to the page.
import { tileAt } from './tiles.js';

const WORKER_SRC = `
const NAMES = ['meta','buildings','roads','trees','places','props','terrain','landscape'];
async function decode(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 24) throw new Error('tile truncated: missing header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'LTL1') throw new Error('not a London tile: bad magic ' + JSON.stringify(magic));
  if (view.getUint16(4, true) !== 1) throw new Error('unsupported London tile version');
  const count = view.getUint16(8, true), sections = [];
  for (let i = 0; i < count; i++) {
    const at = 24 + i * 16;
    sections.push({ type: view.getUint16(at, true), name: NAMES[view.getUint16(at, true)] || '', encoding: view.getUint16(at + 2, true), offset: view.getUint32(at + 4, true), byteLength: view.getUint32(at + 8, true) });
  }
  const out = { format: 'gtl-tiles/1', version: 1, ix: null, iz: null, x0: view.getFloat32(12, true), z0: view.getFloat32(16, true), size: view.getFloat32(20, true),
    meta: null, buildings: [], roads: [], trees: [], places: { shops: [], landmarks: [] }, props: {}, landscape: { water: [], green: [] }, terrain: null };
  for (const sec of sections) {
    let payload = bytes.subarray(sec.offset, sec.offset + sec.byteLength);
    if (sec.encoding === 1) payload = new Uint8Array(await new Response(new Blob([payload]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    else if (sec.encoding !== 0) throw new Error('unsupported tile section encoding ' + sec.encoding);
    const value = JSON.parse(new TextDecoder().decode(payload));
    switch (sec.name) {
      case 'meta': out.meta = value; out.ix = value.ix; out.iz = value.iz; break;
      case 'buildings': out.buildings = value; break;
      case 'roads': out.roads = value; break;
      case 'trees': out.trees = value; break;
      case 'places': out.places = value; break;
      case 'props': out.props = value; break;
      case 'terrain': if (value && Array.isArray(value.data)) value.data = Int16Array.from(value.data); out.terrain = value; break;
      case 'landscape': out.landscape = value; break;
      default: break;
    }
  }
  return out;
}
self.onmessage = async e => {
  const { id, url } = e.data;
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) { const err = new Error('tile ' + url + ' returned ' + res.status); err.permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429; err.status = res.status; throw err; }
    const tile = await decode(await res.arrayBuffer());
    const transfer = tile.terrain && tile.terrain.data && tile.terrain.data.buffer ? [tile.terrain.data.buffer] : [];
    self.postMessage({ id, ok: true, tile }, transfer);
  } catch (err) {
    self.postMessage({ id, ok: false, error: { message: err && err.message ? err.message : String(err), permanent: !!(err && err.permanent) } });
  }
};
`;

const retryable = e => !e.permanent;
const wait = ms => new Promise(r => setTimeout(r, ms));

export class TileStore {
  constructor({ manifest, base = 'tiles/', workers = 4, cacheSize = 64, fetchImpl = null, decode = null, useWorker = null, retries = 3 } = {}) {
    if (!manifest || !Array.isArray(manifest.tiles)) throw new Error('TileStore needs a tile manifest');
    this.manifest = manifest; this.base = base; this.cacheSize = Math.max(1, cacheSize); this.retries = retries;
    this.fetchImpl = fetchImpl; this.decode = decode;
    this.useWorker = useWorker === null ? (typeof Worker !== 'undefined' && !fetchImpl && !decode && typeof Blob !== 'undefined' && typeof URL !== 'undefined') : useWorker;
    this.queue = []; this.inflight = new Map(); this._pendingByKey = new Map(); this.cache = new Map(); this.nextId = 1;
    this.workers = []; this.idle = []; this.workerOf = new Map(); this.localActive = 0; this.localConcurrency = Math.max(1, workers);
    this.stats = { requests: 0, fetched: 0, cacheHits: 0, evictions: 0, retries: 0, bytes: 0 };
    this._workerUrl = null;
    if (this.useWorker) {
      const n = Math.max(1, workers);
      this._workerUrl = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
      for (let i = 0; i < n; i++) {
        const w = new Worker(this._workerUrl);
        w.onmessage = e => this._onWorkerMessage(w, e.data);
        w.onerror = e => this._onWorkerError(w, e.message || 'worker error');
        this.workers.push(w); this.idle.push(w);
      }
    }
  }
  destroy() {
    for (const w of this.workers) w.terminate();
    this.workers = []; this.idle = [];
    if (this._workerUrl) { try { URL.revokeObjectURL(this._workerUrl); } catch (e) {} this._workerUrl = null; }
  }
  _key(rec) { return rec.ix + ',' + rec.iz; }
  _url(rec, attempt) {
    let u = this.base + rec.file;
    if (attempt) u += (u.includes('?') ? '&' : '?') + 'retry=' + attempt;
    if (this.useWorker && typeof location !== 'undefined') u = new URL(u, location.href).href;
    return u;
  }
  _remember(rec, tile) {
    const k = this._key(rec);
    this.cache.delete(k); this.cache.set(k, tile);
    while (this.cache.size > this.cacheSize) { const first = this.cache.keys().next().value; this.cache.delete(first); this.stats.evictions++; }
  }
  _enqueue(job, priority = 0) {
    job.priority = priority;
    // higher priority first; FIFO within the same priority
    let i = this.queue.length; while (i > 0 && this.queue[i - 1].priority < priority) i--;
    this.queue.splice(i, 0, job);
    this._pump();
  }
  _pump() {
    if (!this.useWorker) {
      while (this.localActive < this.localConcurrency && this.queue.length) {
        const job = this.queue.shift(); this.localActive++;
        this._runLocal(job).finally(() => { this.localActive--; this._pump(); });
      }
      return;
    }
    while (this.idle.length && this.queue.length) {
      const w = this.idle.pop(), job = this.queue.shift();
      this.workerOf.set(w, job);
      w.postMessage({ id: job.id, url: job.url });
    }
  }
  async _runLocal(job) {
    try {
      let lastErr;
      for (let attempt = 0; attempt <= this.retries; attempt++) {
        try {
          if (attempt) { this.stats.retries++; await wait(Math.min(200, 25 * attempt * attempt)); }
          const res = await this.fetchImpl(this._url(job.rec, attempt));
          if (!res.ok) { const e = new Error('tile ' + job.url + ' returned ' + res.status); e.permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429; throw e; }
          const buf = await res.arrayBuffer(); this.stats.bytes += buf.byteLength || 0;
          const tile = await this.decode(buf);
          this._finishJob(job, tile); return;
        } catch (e) { lastErr = e; if (!retryable(e)) break; }
      }
      this._failJob(job, lastErr);
    } catch (e) { this._failJob(job, e); }
  }
  _onWorkerMessage(w, data) {
    const job = this.workerOf.get(w); if (!job) return;
    if (data.ok) { this._finishJob(job, data.tile); this.workerOf.delete(w); this.idle.push(w); this._pump(); return; }
    const err = new Error(data.error && data.error.message || 'tile fetch failed'); err.permanent = !!(data.error && data.error.permanent);
    if (retryable(err) && job.attempt < this.retries) {
      job.attempt++; this.stats.retries++;
      job.url = this._url(job.rec, job.attempt);
      this.workerOf.delete(w); this.idle.push(w);
      setTimeout(() => this._enqueue(job, job.priority), Math.min(200, 25 * job.attempt * job.attempt));
      this._pump(); return;
    }
    this._failJob(job, err); this.workerOf.delete(w); this.idle.push(w); this._pump();
  }
  _onWorkerError(w, message) {
    const job = this.workerOf.get(w);
    if (job) {
      job.attempt++;
      if (job.attempt <= this.retries) {
        this.stats.retries++; job.url = this._url(job.rec, job.attempt);
        this.workerOf.delete(w); setTimeout(() => this._enqueue(job, job.priority), 40);
      } else { this._failJob(job, new Error(message)); this.workerOf.delete(w); }
    }
    if (!this.idle.includes(w)) this.idle.push(w);
    this._pump();
  }
  _finishJob(job, tile) {
    this.stats.fetched++;
    this._remember(job.rec, tile);
    const p = this.inflight.get(job.id); if (p) { this.inflight.delete(job.id); p.resolve(tile); }
  }
  _failJob(job, err) {
    const p = this.inflight.get(job.id); if (p) { this.inflight.delete(job.id); p.reject(err); }
  }
  request(rec, { priority = 0 } = {}) {
    const key = this._key(rec), hit = this.cache.get(key);
    if (hit) { this.stats.cacheHits++; this.cache.delete(key); this.cache.set(key, hit); return Promise.resolve(hit); }
    this.stats.requests++;
    const id = this.nextId++;
    // one shared fetch per tile; extra callers join the in-flight promise
    const shared = this._pendingByKey.get(key);
    if (shared) return shared;
    let resolveOuter, rejectOuter;
    const promise = new Promise((resolve, reject) => { resolveOuter = resolve; rejectOuter = reject; });
    const job = { id, rec, url: this._url(rec, 0), attempt: 0,
      resolve: v => { this._pendingByKey.delete(key); resolveOuter(v); },
      reject: e => { this._pendingByKey.delete(key); rejectOuter(e); } };
    this.inflight.set(id, job); this._pendingByKey.set(key, promise);
    this._enqueue(job, priority);
    return promise;
  }
  getTile(ix, iz, opts) {
    const size = this.manifest.tileSize || 300, g = this.manifest.grid;
    const rec = tileAt(this.manifest, g.x0 + (ix + 0.5) * size, g.x0 + (iz + 0.5) * size);
    return rec ? this.request(rec, opts) : Promise.reject(new Error('no tile at ' + ix + ',' + iz));
  }
  getTileRecord(rec, opts) { return this.request(rec, opts); }
  // Demand-load through the record at world coordinates (manifest coordinates are tile corners).
  tileAtWorld(x, z, opts) { const rec = tileAt(this.manifest, x, z); return rec ? this.request(rec, opts) : Promise.reject(new Error('no tile at ' + x + ',' + z)); }
  prefetch(recs, priority = -1) { const out = []; for (const rec of recs) { const k = this._key(rec); if (!this.cache.has(k)) out.push(this.request(rec, { priority }).catch(() => null)); } return Promise.all(out); }
  prefetchAround(x, z, radius = 600, opts = {}) {
    const size = this.manifest.tileSize || 300, recs = [];
    for (const rec of this.manifest.tiles) {
      const cx = rec.x0 + size / 2, cz = rec.z0 + size / 2;
      if (Math.abs(cx - x) <= radius + size / 2 && Math.abs(cz - z) <= radius + size / 2) recs.push(rec);
    }
    return this.prefetch(recs, opts.priority ?? 0);
  }
  get size() { return this.cache.size; }
}

// Lazy terrain cache: each 300 m tile's 4 m height patch is fetched on demand and written into a view over the
// global grid. Until a patch arrives, layers above it sample a coarse fallback (built from the tile set or a
// supplied downsampled grid), so gameplay never blocks on network I/O.
export class TerrainCache {
  constructor(store, { coarse = null, onPatch = null } = {}) {
    this.store = store; this.manifest = store.manifest; this.meta = store.manifest.terrain;
    this.onPatch = onPatch; this.patches = new Map(); this.loading = new Map();
    if (!this.meta) throw new Error('manifest has no terrain metadata');
    const n = this.meta.n;
    this.patchSpan = this.manifest.tileSize || 300;
    if (coarse) { this.coarse = coarse; }
    else { const step = this.meta.step; this.coarse = { x0: this.meta.x0, step: step * 4, n: Math.ceil(n / 4), data: new Int16Array(Math.ceil(n / 4) * Math.ceil(n / 4)) }; }
  }
  _coarseAt(x, z) {
    const c = this.coarse, n = c.n, i = Math.max(0, Math.min(n - 1.001, (x - c.x0) / c.step)), j = Math.max(0, Math.min(n - 1.001, (z - c.x0) / c.step)), a = i | 0, b = j | 0, u = i - a, v = j - b, k = b * n + a, H = c.data;
    return (H[k] * (1 - u) + H[k + 1] * u) * (1 - v) + (H[k + n] * (1 - u) + H[k + n + 1] * u) * v;
  }
  // Synchronous sample with coarse fallback; call ensure()/prefetch() to refine nearby tiles.
  hAt(x, z) {
    const size = this.manifest.tileSize || 300, g = this.manifest.grid;
    const ix = Math.max(0, Math.min(g.nx - 1, Math.floor((x - g.x0) / size))), iz = Math.max(0, Math.min(g.nz - 1, Math.floor((z - g.x0) / size)));
    const t = this.patches.get(ix + ',' + iz);
    if (!t) return this._coarseAt(x, z) / 100;
    const sx = (x - t.x0) / t.step, sz = (z - t.z0) / t.step;
    if (sx < 0 || sz < 0 || sx >= t.nx - 1 || sz >= t.nz - 1) return this._coarseAt(x, z) / 100;
    const a = sx | 0, b = sz | 0, u = sx - a, v = sz - b, k = b * t.nx + a, H = t.data;
    return (u + v <= 1 ? H[k] * (1 - u - v) + H[k + 1] * u + H[k + t.nx] * v : H[k + t.nx + 1] + (H[k + t.nx] - H[k + t.nx + 1]) * (1 - u) + (H[k + 1] - H[k + t.nx + 1]) * (1 - v)) / 100;
  }
  has(x, z) { const size = this.manifest.tileSize || 300, g = this.manifest.grid; return this.patches.has(Math.floor((x - g.x0) / size) + ',' + Math.floor((z - g.x0) / size)); }
  async ensure(x, z) {
    const size = this.manifest.tileSize || 300, g = this.manifest.grid;
    const ix = Math.max(0, Math.min(g.nx - 1, Math.floor((x - g.x0) / size))), iz = Math.max(0, Math.min(g.nz - 1, Math.floor((z - g.x0) / size))), key = ix + ',' + iz;
    if (this.patches.has(key)) return this.patches.get(key);
    if (this.loading.has(key)) return this.loading.get(key);
    const rec = this.manifest.tiles[iz * g.nx + ix];
    if (!rec) return null;
    const p = this.store.request(rec, { priority: 2 }).then(tile => {
      const t = tile.terrain; if (t) { this.patches.set(key, t); if (this.onPatch) this.onPatch(t, tile); }
      this.loading.delete(key); return t || null;
    }).catch(e => { this.loading.delete(key); throw e; });
    this.loading.set(key, p); return p;
  }
  radius(x, z, radius = 600) {
    const size = this.manifest.tileSize || 300, g = this.manifest.grid, jobs = [];
    const ix0 = Math.max(0, Math.floor((x - radius - g.x0) / size)), ix1 = Math.min(g.nx - 1, Math.floor((x + radius - g.x0) / size));
    const iz0 = Math.max(0, Math.floor((z - radius - g.x0) / size)), iz1 = Math.min(g.nz - 1, Math.floor((z + radius - g.x0) / size));
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) jobs.push(this.ensure(g.x0 + (ix + 0.5) * size, g.x0 + (iz + 0.5) * size));
    return Promise.all(jobs);
  }
}

// Try to build a coarse fallback grid by decimating a full-height legacy `data.hg` grid (for tests/migrations).
export function coarseFromLegacy(hg, factor = 4) {
  const n = Math.ceil(hg.n / factor), bin = typeof atob === 'function' ? atob(hg.b || '') : null;
  if (!bin) return null;
  const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const src = new Int16Array(bytes.buffer), data = new Int16Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[j * n + i] = src[Math.min(hg.n - 1, j * factor) * hg.n + Math.min(hg.n - 1, i * factor)];
  return { x0: hg.x0, step: hg.step * factor, n, data };
}
