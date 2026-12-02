// in-page speed probe for the detailed stretch (not shipped)
window.BENCHQ = async () => { const g = window.__game, r = g.dbg.renderer; g.sim(1);
  const spots = { banqueting: [303, 5, -345, 335, 9, -364], pavement: [317, 2.2, -345, 329, 3, -352], guards: [322, 8, -384, 268, 9, -385], along: [312, 4, -290, 308, 8, -420], square: [250, 8, 80, 380, 8, 120] }, out = {};
  for (const [n, c] of Object.entries(spots)) { g.view([c[0], g.hAt(c[0], c[2]) + c[1], c[2], c[3], g.hAt(c[3], c[5]) + c[4], c[5]]); g.stream(5000, 5000, 1e9); const t0 = performance.now(); g.stream((c[0] + c[3]) / 2, (c[2] + c[5]) / 2, 1e9); const load = performance.now() - t0; g.bench(15); const ms = Math.min(g.bench(30), g.bench(30), g.bench(30)); r.info.autoReset = false; r.info.reset(); g.bench(2); const calls = r.info.render.calls / 2, tris = r.info.render.triangles / 2e6; r.info.autoReset = true;
    const seen = new Set(); let mb = 0; g.dbg.scene.traverse(q => { if (q.geometry && !seen.has(q.geometry)) { seen.add(q.geometry); for (const a of Object.values(q.geometry.attributes)) if (a.array) mb += a.array.byteLength / 1e6; } });
    out[n] = { ms: +ms.toFixed(1), calls: Math.round(calls), tris: +tris.toFixed(1), reloadS: +(load / 1000).toFixed(1), keptMB: Math.round(mb) }; }
  g.view(null); out.heapMB = Math.round(performance.memory.usedJSHeapSize / 1e6); return JSON.stringify(out); };
