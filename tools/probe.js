// Per-frame performance probe for the built game. Loaded by tools/perf_budget.mjs after the Start button is enabled.
// Samples each fixed camera spot frame by frame (warmed up first) so occasional shadow refreshes show up as p95/max
// instead of being averaged away by a two-frame window. Returns a JSON string.
window.GTL_PROBE = function GTL_PROBE(opts = {}) {
  const g = window.__game, r = g.dbg.renderer, s = g.dbg.scene;
  const WARM = opts.warm ?? 24, N = opts.frames ?? 48;
  const spots = {
    whitehall: [316, 5, -250, 305, 8, -420],
    square: [250, 8, 80, 380, 8, 120],
    trafalgar: [150, 14, -640, 200, 10, -760],
    river: [620, 8, 240, 450, 4, 130],
    banqueting: [303, 5, -345, 335, 9, -364],
    pavement: [317, 2.2, -345, 329, 3, -352],
    guards: [322, 8, -384, 268, 9, -385],
    along: [312, 4, -290, 308, 8, -420],
    soho: [-100, 3, -500, 100, 6, -450],
  };
  const pct = (a, p) => { const b = a.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.max(0, Math.round((b.length - 1) * p)))]; };
  const round = (v, n = 2) => +v.toFixed(n);
  g.sim(1);
  r.info.autoReset = false;
  const out = { spots: {} };
  for (const [name, c] of Object.entries(spots)) {
    const cx = (c[0] + c[3]) / 2, cz = (c[2] + c[5]) / 2;
    g.view([c[0], g.hAt(c[0], c[2]) + c[1], c[2], c[3], g.hAt(c[3], c[5]) + c[4], c[5]]);
    const t0 = performance.now();
    g.stream(5000, 5000, 1e9);            // unload the previous spot first, like the legacy probe
    const t1 = performance.now();
    g.stream(cx, cz, 1e9);
    const loadS = (performance.now() - t1) / 1000;
    g.bench(WARM);                         // warm shaders and uploads
    const ms = [], calls = [], tris = [];
    for (let i = 0; i < N; i++) {
      r.info.reset();
      const a = performance.now();
      g.bench(1);
      ms.push(performance.now() - a);
      calls.push(r.info.render.calls);
      tris.push(r.info.render.triangles / 1e6);
    }
    const seen = new Set(); let mb = 0;
    s.traverse(q => { if (q.geometry && !seen.has(q.geometry)) { seen.add(q.geometry); for (const at of Object.values(q.geometry.attributes)) if (at.array) mb += at.array.byteLength / 1e6; } });
    out.spots[name] = {
      loadS: round(loadS),
      unloadS: round((t1 - t0) / 1000),
      ms: { p50: round(pct(ms, 0.5)), p95: round(pct(ms, 0.95)), max: round(Math.max(...ms)) },
      calls: { p50: Math.round(pct(calls, 0.5)), p95: Math.round(pct(calls, 0.95)), max: Math.max(...calls) },
      tris: { p50: round(pct(tris, 0.5)), p95: round(pct(tris, 0.95)), max: round(Math.max(...tris)) },
      keptMB: Math.round(mb),
    };
  }
  g.view(null);
  const mats = new Set(), tex = new Set(), geos = new Set(); let meshes = 0, instanced = 0, castShadow = 0, visible = 0;
  s.traverse(o => { if (!(o.isMesh || o.isInstancedMesh || o.isSkinnedMesh)) return; meshes++; if (o.isInstancedMesh) instanced++; if (o.castShadow) castShadow++; if (o.visible) visible++; if (o.geometry) geos.add(o.geometry); for (const m of [].concat(o.material || [])) { mats.add(m); for (const k of ['map', 'normalMap', 'roughnessMap', 'emissiveMap', 'alphaMap']) if (m[k]) tex.add(m[k]); } });
  out.scene = { meshes, instanced, castShadow, visible, materials: mats.size, textures: tex.size, geometries: geos.size, programs: r.info.programs ? r.info.programs.length : 0, lazyTotal: g.lazy.length, lazyBuilt: g.lazy.filter(l => l.objs).length, lodTracked: g.dbg.levels.tracked };
  out.gpuMemory = { geometries: r.info.memory.geometries, textures: r.info.memory.textures };
  out.heapMB = Math.round(performance.memory.usedJSHeapSize / 1e6);
  out.pixelRatio = { renderer: r.getPixelRatio(), composer: g.dbg.composer._pixelRatio ?? null };
  return JSON.stringify(out);
};
