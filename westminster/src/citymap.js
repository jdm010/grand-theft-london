// The full-screen map, the waypoint you can drop on it, and the route there along the streets.
import * as THREE from 'three';

export function createCityMap(G) {
  const wrap = document.getElementById('bigmap'), canvas = wrap.querySelector('canvas'), g = canvas.getContext('2d'), info = wrap.querySelector('.info');
  const view = { x: 0, z: 0, s: 0.5 };      // centre in game metres, and screen pixels per metre
  const nav = { point: null, path: null, to: null, wait: 0 };
  let open = false, drag = null, dirty = true, travelMode = false;
  const travelBtn = wrap.querySelector('[data-map="travel"]');

  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 120, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xc64bff, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }));
  beam.visible = false; G.scene.add(beam);

  const boxed = list => list.map(p => ({ p, bb: G.bbox(p) }));
  const water = boxed(G.data.w), parks = boxed(G.data.g), roads = G.roads.map(r => ({ p: r.p, w: r.w, bb: G.bbox(r.p) }));
  const streets = []; { const seen = new Map(); for (const [i, name] of Object.entries(G.data.rn || {})) { const r = G.data.r[+i]; if (!r) continue; const p = r[0], m = p.length >> 1, a = p[Math.max(0, m - 1)], b = p[m]; if (!a || !b) continue;
    const x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2, list = seen.get(name) || []; if (list.some(q => Math.hypot(q[0] - x, q[1] - z) < 260)) continue; list.push([x, z]); seen.set(name, list); let t = Math.atan2(b[1] - a[1], b[0] - a[0]); if (t > Math.PI / 2) t -= Math.PI; if (t < -Math.PI / 2) t += Math.PI; streets.push([x, z, t, name]); } }

  // ---- route ----
  const target = () => nav.point;
  function plan() {
    const t = target(), p = G.player; if (!t) { nav.path = null; nav.to = null; return; }
    let path = G.route(p.x, p.z, t.x, t.z);
    nav.path = path && path.length ? [...path, [t.x, t.z]] : [[t.x, t.z]]; nav.to = [t.x, t.z]; nav.driving = !!p.car; nav.wait = 4; dirty = true;
  }
  function setPoint(x, z) { nav.point = { x, z }; beam.position.set(x, G.groundAt(x, z) + 60, z); beam.visible = true; plan(); }
  function clearPoint() { nav.point = null; beam.visible = false; plan(); dirty = true; }
  function update(dt) {
    const t = target(), p = G.player;
    if (nav.point && Math.hypot(nav.point.x - p.x, nav.point.z - p.z) < 12) { clearPoint(); G.big('Arrived', 'Waypoint reached', '#d58bff'); return; }
    if (!t) { nav.path = null; nav.to = null; return; }
    nav.wait -= dt;
    if (!nav.to || nav.to[0] !== t.x || nav.to[1] !== t.z || nav.driving !== !!p.car) return plan();
    const q = nav.path; let near = 0, best = 1e9;
    for (let i = 0; i < Math.min(q.length, 30); i++) { const d = Math.hypot(q[i][0] - p.x, q[i][1] - p.z); if (d < best) { best = d; near = i; } }
    if (near > 0) q.splice(0, near);
    if (nav.wait <= 0 && best > 35) plan();
  }
  function length() { const q = nav.path; if (!q) return 0; let d = 0, x = G.player.x, z = G.player.z; for (const [a, b] of q) { d += Math.hypot(a - x, b - z); x = a; z = b; } return d; }

  // ---- drawing ----
  const sx = x => (x - view.x) * view.s + canvas.width / 2, sz = z => (z - view.z) * view.s + canvas.height / 2;
  function shape(p) { g.beginPath(); for (let i = 0; i < p.length; i++) g[i ? 'lineTo' : 'moveTo'](sx(p[i][0]), sz(p[i][1])); }
  function draw() {
    const W = canvas.width, H = canvas.height, k = canvas.width / canvas.clientWidth || 1, s = view.s;
    g.fillStyle = '#5d6461'; g.fillRect(0, 0, W, H);
    if (s < 0.9) { const M = G.mapImg, size = M.width / G.MS * s; g.drawImage(M, sx(-G.MAPH), sz(-G.MAPH), size, size); }
    else {
      const x0 = view.x - W / 2 / s, x1 = view.x + W / 2 / s, z0 = view.z - H / 2 / s, z1 = view.z + H / 2 / s, seen = b => b[2] >= x0 && b[0] <= x1 && b[3] >= z0 && b[1] <= z1;
      g.fillStyle = '#2b5b70'; for (const w of water) if (seen(w.bb)) { shape(w.p); g.fill(); }
      g.fillStyle = '#5d7f4c'; for (const w of parks) if (seen(w.bb)) { shape(w.p); g.fill(); }
      g.strokeStyle = '#c9ccc5'; g.lineCap = g.lineJoin = 'round'; for (const r of roads) if (seen(r.bb)) { g.lineWidth = Math.max(1, r.w * s); shape(r.p); g.stroke(); }
      g.fillStyle = '#363c3f'; for (const b of G.buildings) if (seen(b.bb)) { shape(b.p); g.fill(); }
    }
    const text = (t, x, y, size, color = '#fff', align = 'center') => { g.font = `600 ${size * k}px Inter, system-ui, sans-serif`; g.textAlign = align; g.textBaseline = 'middle'; g.lineWidth = 3 * k; g.strokeStyle = 'rgba(8,14,18,.85)'; g.strokeText(t, x, y); g.fillStyle = color; g.fillText(t, x, y); };
    if (s > 1.6) for (const [x, z, t, name] of streets) { const X = sx(x), Y = sz(z); if (X < -100 || X > W + 100 || Y < -20 || Y > H + 20) continue; g.save(); g.translate(X, Y); g.rotate(t); text(name, 0, 0, 11, '#e8ecea'); g.restore(); }
    if (nav.path) { g.strokeStyle = nav.point ? '#c64bff' : '#ffb020'; g.lineWidth = 5 * k; g.lineCap = g.lineJoin = 'round'; g.beginPath(); g.moveTo(sx(G.player.x), sz(G.player.z)); for (const [x, z] of nav.path) g.lineTo(sx(x), sz(z)); g.stroke(); }
    const dot = (x, z, r, fill) => { g.beginPath(); g.arc(sx(x), sz(z), r * k, 0, 7); g.fillStyle = fill; g.fill(); g.lineWidth = 2 * k; g.strokeStyle = '#0b1216'; g.stroke(); };
    if (s > 4) for (const d of G.city.doorsIn(view.x, view.z, Math.max(W, H) / 2 / s)) { dot(d.x, d.z, 3.5, '#7fe0c0'); if (s > 7) text(d.name, sx(d.x), sz(d.z) - 10 * k, 10, '#bdf3e2'); }
    for (const [name, x, z] of G.data.pts || []) { dot(x, z, 3, '#fff'); if (s > 0.28) text(name, sx(x), sz(z) + 11 * k, 11); }
    for (const t of G.city.stations) { dot(t.x, t.z, 7, '#e1251b'); g.fillStyle = '#1c3f94'; g.fillRect(sx(t.x) - 10 * k, sz(t.z) - 2 * k, 20 * k, 4 * k); if (s > 0.45) text(t.name, sx(t.x), sz(t.z) - 14 * k, 11, '#9fc1ff'); }
    if (nav.point) { dot(nav.point.x, nav.point.z, 9, '#c64bff'); dot(nav.point.x, nav.point.z, 3, '#fff'); }
    { const c = G.player.car, h = c ? c.h : G.player.h; g.save(); g.translate(sx(G.player.x), sz(G.player.z)); g.rotate(Math.PI - h); g.scale(k, k); g.beginPath(); g.moveTo(0, -13); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10); g.closePath(); g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 2; g.fill(); g.stroke(); g.restore(); }
    info.textContent = travelMode ? 'Travel mode: click anywhere to jump there' : nav.point ? 'Waypoint ' + distance(length()) + ' by road' : 'Click anywhere to set a waypoint';
    dirty = false;
  }
  const distance = d => d < 950 ? Math.round(d / 10) * 10 + ' m' : (d / 1000).toFixed(1) + ' km';
  function size() { const k = Math.min(2, devicePixelRatio || 1); canvas.width = Math.round(canvas.clientWidth * k); canvas.height = Math.round(canvas.clientHeight * k); dirty = true; }
  const world = e => { const r = canvas.getBoundingClientRect(), k = canvas.width / r.width; return [((e.clientX - r.left) * k - canvas.width / 2) / view.s + view.x, ((e.clientY - r.top) * k - canvas.height / 2) / view.s + view.z, k]; };
  function zoom(f, e) { const [x, z] = e ? world(e) : [view.x, view.z], s = G.clamp(view.s * f, 0.18, 14); view.x = x + (view.x - x) * view.s / s; view.z = z + (view.z - z) * view.s / s; view.s = s; paint(); }
  let queued = false;
  function paint() { dirty = true; if (!queued && open) { queued = true; Promise.resolve().then(() => { queued = false; if (open) draw(); }); } }

  canvas.addEventListener('pointerdown', e => { if (e.button === 2) return; drag = { x: e.clientX, y: e.clientY, far: 0 }; try { canvas.setPointerCapture(e.pointerId); } catch (x) {} });
  canvas.addEventListener('pointermove', e => { if (!drag) return; const k = canvas.width / canvas.clientWidth, dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.far += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY; if (drag.far > 4) { view.x -= dx * k / view.s; view.z -= dy * k / view.s; paint(); } });
  canvas.addEventListener('pointerup', e => { if (drag && drag.far <= 4) {
      const [x, z] = world(e), cx = G.clamp(x, -G.WORLD, G.WORLD), cz = G.clamp(z, -G.WORLD, G.WORLD);
      if (travelMode || e.shiftKey) { if (G.fastTravel(cx, cz)) { api.hide(); return; } }
      if (nav.point && Math.hypot(nav.point.x - x, nav.point.z - z) * view.s < 16) clearPoint(); else setPoint(cx, cz); paint();
    } drag = null; });
  canvas.addEventListener('contextmenu', e => { e.preventDefault(); clearPoint(); paint(); });
  wrap.addEventListener('wheel', e => { e.preventDefault(); e.stopPropagation(); zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.006), e); }, { passive: false });
  for (const b of wrap.querySelectorAll('[data-map]')) b.addEventListener('click', () => { const a = b.dataset.map; if (a === 'in') zoom(1.6); else if (a === 'out') zoom(1 / 1.6); else if (a === 'me') { view.x = G.player.x; view.z = G.player.z; paint(); } else if (a === 'clear') { clearPoint(); paint(); } else if (a === 'travel') { travelMode = !travelMode; travelBtn.classList.toggle('active', travelMode); travelBtn.setAttribute('aria-pressed', String(travelMode)); paint(); } else api.hide(); });
  addEventListener('resize', () => { if (open) { size(); draw(); } });

  const api = {
    get open() { return open; }, nav, setPoint, clearPoint, update, length, target, get travelMode() { return travelMode; }, setTravelMode(v) { travelMode = !!v; if (travelBtn) { travelBtn.classList.toggle('active', travelMode); travelBtn.setAttribute('aria-pressed', String(travelMode)); } paint(); },
    travelTo(x, z) { if (G.fastTravel(x, z)) { api.hide(); return true; } return false; },
    show() { open = true; wrap.hidden = false; if (document.pointerLockElement) document.exitPointerLock(); view.x = G.player.x; view.z = G.player.z; view.s = 1.4 * Math.min(2, devicePixelRatio || 1); size(); if (target()) plan(); draw(); },
    hide() { open = false; wrap.hidden = true; drag = null; },
    key(code) {
      if (!open) return false;
      const b = G.binds || {};
      if (code === (b.map || 'KeyM') || code === 'Escape') api.hide();
      else if (code === 'Equal' || code === 'NumpadAdd') zoom(1.6); else if (code === 'Minus' || code === 'NumpadSubtract') zoom(1 / 1.6);
      else if (code === (b.camera || 'KeyC')) { view.x = G.player.x; view.z = G.player.z; paint(); }
      else if (code === 'KeyX' || code === 'Backspace') { clearPoint(); paint(); }
      else { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], [b.left || 'KeyA']: [-1, 0], [b.right || 'KeyD']: [1, 0], [b.forward || 'KeyW']: [0, -1], [b.back || 'KeyS']: [0, 1] }[code]; if (d) { view.x += d[0] * 90 / view.s; view.z += d[1] * 90 / view.s; paint(); } }
      return true;
    },
    // the route drawn on the little round map, inside its already turned and scaled view
    mini(m, z) { if (!nav.path) return; m.strokeStyle = nav.point ? '#c64bff' : '#ffb020'; m.lineWidth = 6 / z; m.lineCap = m.lineJoin = 'round'; m.beginPath(); m.moveTo((G.player.x + G.MAPH) * G.MS, (G.player.z + G.MAPH) * G.MS); for (const [x, y] of nav.path.slice(0, 60)) m.lineTo((x + G.MAPH) * G.MS, (y + G.MAPH) * G.MS); m.stroke(); },
    spin(dt) { if (beam.visible) beam.material.opacity = 0.24 + Math.sin(performance.now() / 250) * 0.08; }
  };
  return api;
}
