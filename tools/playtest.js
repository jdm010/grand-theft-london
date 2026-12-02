// in-page playtest probes (not shipped)
window.PT = {
  // sit a car-sized probe along every driving lane and record what it bumps into
  roads(step = 4) {
    const g = window.__game, C = g.cells, net = g.carNet, out = { samples: 0, hit: 0, by: { building: 0, edge: 0, tree: 0, wall: 0, water: 0 }, steps: 0, ex: {} };
    const note = (k, x, z, extra) => { out.by[k]++; (out.ex[k] = out.ex[k] || []).length < 6 && out.ex[k].push([Math.round(x), Math.round(z), extra]); };
    for (const L of net.lines) { let prev = null;
      for (let i = 0; i < L.p.length - 1; i++) { const a = L.p[i], b = L.p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 0.5) continue; const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
        for (let s = 0; s < l; s += step) { const x = a[0] + dx * s + dz * L.w / 4, z = a[1] + dz * s - dx * L.w / 4; if (Math.abs(x) > 2950 || Math.abs(z) > 2950) continue; out.samples++;
          const gy = g.groundAt(x, z, prev === null ? 99 : prev);
          if (prev !== null && Math.abs(gy - prev) > 1.4) { out.steps++; (out.ex.step = out.ex.step || []).length < 8 && out.ex.step.push([Math.round(x), Math.round(z), +(gy - prev).toFixed(1)]); }
          prev = gy;
          let h = false;
          const probe = { x, z, gy, maxV: 44, vx: 0, vz: 0 }, n = g.collide(probe, 1.1);
          if (n && Math.hypot(probe.x - x, probe.z - z) > 0.05) { h = true; const bd = g.buildingAt(x, z), k = C.ci(x) * C.GW + C.ci(z); const t = (C.tGrid.get(k) || []).find(t => Math.hypot(x - t[0], z - t[1]) < 1.15 + t[2]);
            note(bd ? 'building' : t ? 'tree' : g.inWaterRaw(x, z) ? 'water' : 'edge', x, z, bd ? bd.n : t ? t[2] : undefined); }
          if (h) out.hit++;
        } } }
    return out;
  },
  // traffic left to itself
  traffic(sec = 90) { const g = window.__game; const still = new Map(); let n = 0; g.sim(sec, t => { if (++n % 60) return; for (const c of g.cars) if (c.mode === 'ai') still.set(c, Math.abs(c.spd) < 0.5 ? (still.get(c) || 0) + 1 : 0); });
    const modes = {}; for (const c of g.cars) modes[c.kind + ':' + c.mode] = (modes[c.kind + ':' + c.mode] || 0) + 1;
    return { modes, jammed: [...still.values()].filter(v => v > 6).length, inBuildings: g.cars.filter(c => g.buildingAt(c.x, c.z)).length, sunk: g.cars.filter(c => c.sink).length, nan: g.cars.some(c => !isFinite(c.x + c.z)) }; },
  // get in the spawn car and follow the road network with the real keys
  drive(sec = 120) { const g = window.__game, p = g.player; g.sim(0.05); if (!p.car) { const c = g.cars.reduce((a, c) => Math.hypot(c.x - p.x, c.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? c : a); p.x = c.x + 2.5; p.z = c.z; g.toggleCar(); }
    const car = p.car; if (!car) return 'no car';
    const net = g.carNet; let near = null, bd = 1e9; net.lines.forEach((L, li) => L.p.forEach((q, i) => { const d = Math.hypot(q[0] - car.x, q[1] - car.z); if (d < bd && i < L.p.length - 1) { bd = d; near = { li, i, dir: 1 }; } }));
    let tgt = near, dist = 0, bumps = 0, stuck = 0, stuckAt = [], lx = car.x, lz = car.z, top = 0, rev = 0, last = [car.x, car.z], timer = 0, maxJump = 0, py = car.gy, splashes = 0;
    const nextT = () => { const P = net.lines[tgt.li].p; let i = tgt.i + tgt.dir; if (i < 0 || i >= P.length || Math.random() < 0.15) { const c = net.neighbors(P[Math.max(0, Math.min(P.length - 1, tgt.i))], tgt.li); if (c.length) { const [l2, k2] = c[Math.random() * c.length | 0]; tgt = { li: l2, i: k2, dir: k2 === 0 ? 1 : k2 === net.lines[l2].p.length - 1 ? -1 : Math.random() < 0.5 ? 1 : -1 }; return nextT(); } if (i < 0 || i >= P.length) { tgt.dir = -tgt.dir; i = tgt.i + tgt.dir; } } tgt = { li: tgt.li, i, dir: tgt.dir }; };
    g.sim(sec, t => { if (!p.car) return false; const L = net.lines[tgt.li], q = L.p[tgt.i]; if (Math.hypot(q[0] - car.x, q[1] - car.z) < 7) nextT();
      const aim = net.lines[tgt.li].p[tgt.i]; let d = Math.atan2(aim[0] - car.x, aim[1] - car.z) - car.h; d = Math.atan2(Math.sin(d), Math.cos(d));
      const K = g.keys; K.KeyA = d > 0.12; K.KeyD = d < -0.12; const sp = Math.hypot(car.vx, car.vz); K.KeyW = rev <= 0 && sp < (Math.abs(d) > 0.5 ? 6 : 17); K.KeyS = rev > 0 || (Math.abs(d) > 0.8 && sp > 9); if (rev > 0) { rev -= 1 / 60; K.KeyA = d < 0; K.KeyD = d > 0; }
      top = Math.max(top, sp); const mv = Math.hypot(car.x - lx, car.z - lz); dist += mv; lx = car.x; lz = car.z; if (car.sink) splashes++;
      if (py !== undefined && car.gy !== undefined) maxJump = Math.max(maxJump, Math.abs(car.gy - py)); py = car.gy;
      timer += 1 / 60; if (timer > 3) { if (Math.hypot(car.x - last[0], car.z - last[1]) < 3) { stuck++; stuckAt.length < 8 && stuckAt.push([Math.round(car.x), Math.round(car.z)]); rev = 1.4; if (stuck % 3 === 0) nextT(); } last = [car.x, car.z]; timer = 0; } });
    for (const k in g.keys) g.keys[k] = false;
    return { dist: Math.round(dist), topMph: Math.round(top * 2.237), stuck, stuckAt, maxJump: +maxJump.toFixed(2), sank: splashes > 0, end: [Math.round(car.x), Math.round(car.z)], state: g.state, cars: g.cars.length };
  },
  police(stars = 3, sec = 60) { const g = window.__game, p = g.player; if (p.car) { p.car.vx = p.car.vz = 0; } g.addWanted(stars); let first = null, bust = null, n = 0, maxCops = 0, sunk = 0, minD = 1e9; const start = [p.x, p.z];
    g.sim(sec, t => { const cops = g.cars.filter(c => c.mode === 'police'); maxCops = Math.max(maxCops, cops.length); for (const c of cops) { const d = Math.hypot(c.x - p.x, c.z - p.z); minD = Math.min(minD, d); if (first === null && d < 12) first = t; if (c.sink && !c.counted) { c.counted = 1; sunk++; } } if (g.state.wanted === 0 && t > 1) { bust = t; return false; } });
    return { start: start.map(Math.round), maxCops, firstArrived: first && +first.toFixed(1), clearedAt: bust && +bust.toFixed(1), closest: Math.round(minD), copsSunk: sunk, state: g.state, at: [Math.round(p.x), Math.round(p.z)], inCar: !!p.car }; },
};
// can a driver actually get away?
PT.escape = (stars = 1, tries = 4) => { const g = window.__game, p = g.player, res = [];
  for (let k = 0; k < tries; k++) { g.busted(); g.sim(8); PT.drive(8); g.addWanted(stars); let t = 0, caught = false, lost = null, far = 0;
    const r = PT.drive(100); res.push({ stuck: r.stuck, wanted: g.state.wanted, inCar: !!p.car, dist: r.dist }); }
  return res; };
// slip away: get 200 m from the scene, out of sight, and keep still
PT.hide = (stars) => { const g = window.__game, p = g.player; g.busted(); g.sim(8); g.addWanted(stars); g.sim(1);
  const q = g.carNet.lines.flatMap(L => L.p).find(q => { const d = Math.hypot(q[0] - p.x, q[1] - p.z); return d > 330 && d < 380; }); p.x = q[0] + 5; p.z = q[1] + 3; p.gy = p.px = undefined; g.collide(p, 0.4);
  let t0 = null; g.sim(60, t => { if (g.state.wanted === 0 && t0 === null) { t0 = t; return false; } }); return { stars, clearedAfter: t0 && +t0.toFixed(1), state: g.state, moved: Math.round(Math.hypot(p.x - q[0], p.z - q[1])) }; };
