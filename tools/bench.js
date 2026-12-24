// in-page speed probe (not shipped)
window.BENCH = async () => { const g = window.__game, r = g.dbg.renderer; g.sim(1);
  const spots = { square: [250, 8, 80, 380, 8, 120], whitehall: [316, 5, -250, 305, 8, -420], trafalgar: [150, 14, -640, 200, 10, -760], river: [620, 8, 240, 450, 4, 130] }, out = {};
  for (const [n, c] of Object.entries(spots)) { const y = g.hAt(c[0], c[2]); g.view([c[0], y + c[1], c[2], c[3], g.hAt(c[3], c[5]) + c[4], c[5]]); const t0 = performance.now(); g.stream((c[0] + c[3]) / 2, (c[2] + c[5]) / 2, 1e9); const load = performance.now() - t0; g.bench(10); const ms = Math.min(g.bench(30), g.bench(30)); r.info.autoReset = false; r.info.reset(); g.bench(2); const calls = r.info.render.calls / 2, tris = r.info.render.triangles / 2e6; r.info.autoReset = true;
    const seen = new Set(); let mb = 0; g.dbg.scene.traverse(q => { if (q.geometry && !seen.has(q.geometry)) { seen.add(q.geometry); for (const a of Object.values(q.geometry.attributes)) if (a.array) mb += a.array.byteLength / 1e6; } });
    out[n] = { ms: +ms.toFixed(1), calls: Math.round(calls), tris: +tris.toFixed(1), loadS: +(load / 1000).toFixed(1), keptMB: Math.round(mb) }; }
  g.view(null); out.heapMB = Math.round(performance.memory.usedJSHeapSize / 1e6);
  const mats = new Set(), tex = new Set(), geos = new Set(); let meshes = 0, instanced = 0, castShadow = 0, visible = 0;
  g.dbg.scene.traverse(o => { if (!(o.isMesh || o.isInstancedMesh || o.isSkinnedMesh)) return; meshes++; if (o.isInstancedMesh) instanced++; if (o.castShadow) castShadow++; if (o.visible) visible++; if (o.geometry) geos.add(o.geometry); for (const m of [].concat(o.material || [])) { mats.add(m); for (const k of ['map', 'normalMap', 'roughnessMap', 'emissiveMap', 'alphaMap']) if (m[k]) tex.add(m[k]); } });
  out.scene = { meshes, instanced, castShadow, visible, materials: mats.size, textures: tex.size, geometries: geos.size, lazyTotal: g.lazy.length, lazyBuilt: g.lazy.filter(l => l.objs).length, lodTracked: g.dbg.levels.tracked };
  return JSON.stringify(out); };
