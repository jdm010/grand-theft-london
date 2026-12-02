// ---------- ground, parks, the Thames, streets ----------
const canvasTex = (S, draw, rep, srgb = true) => { const c = document.createElement('canvas'); c.width = c.height = S; draw(c.getContext('2d'), S); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
const speckle = (g, S, n, a) => { for (let i = 0; i < n; i++) { const v = rand() < 0.5 ? 0 : 255; g.fillStyle = `rgba(${v},${v},${v},${a * rand()})`; g.fillRect(rand() * S, rand() * S, 1 + rand() * 2, 1 + rand() * 2); } };
// pavement: big pale York-stone slabs
const paveTex = canvasTex(512, (g, S) => { g.fillStyle = '#b9b3a8'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const o = (y % 2) * 64; g.fillStyle = `hsl(40, ${8 + rand() * 6}%, ${76 + rand() * 6}%)`; g.fillRect(((x * 128 + o) % S) + 2, y * 128 + 2, 124, 124); if (o) g.fillRect(-128 + o + 2, y * 128 + 2, 124, 124); }
  speckle(g, S, 6000, 0.08); }, 4000 / 4.8);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ map: paveTex, roughness: 0.95 }));
ground.rotation.x = -PI / 2; ground.receiveShadow = true; scene.add(ground);
function shapeGeo(polys) { return new THREE.ShapeGeometry(polys.map(p => new THREE.Shape(p.map(q => new THREE.Vector2(q[0], -q[1]))))); }
// parks: mown-stripe lawns
const lawnTex = canvasTex(256, (g, S) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#7fb35a' : '#74a851'; g.fillRect(0, i * 32, S, 32); } speckle(g, S, 3000, 0.07); }, 1 / 14);
{ const m = new THREE.Mesh(shapeGeo(data.g), new THREE.MeshStandardMaterial({ map: lawnTex, roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })); m.rotation.x = -PI / 2; m.position.y = 0.03; m.receiveShadow = true; scene.add(m); }
// water: calm teal with a slow sheen
const waterNormals = (() => { const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), img = g.createImageData(S, S), waves = [];
  for (let i = 0; i < 10; i++) waves.push([((rand() * 7 | 0) - 3) || 1, ((rand() * 7 | 0) - 3) || 2, rand() * TAU, 1 / (1 + i * .5)]);
  const h = (x, y) => { let s = 0; for (const w of waves) s += Math.sin(TAU * (w[0] * x + w[1] * y) / S + w[2]) * w[3]; return s; };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const dx = h(x + 1, y) - h(x - 1, y), dy = h(x, y + 1) - h(x, y - 1), l = Math.hypot(dx * 2, dy * 2, 1), i = (y * S + x) * 4;
    img.data[i] = (-dx * 2 / l * .5 + .5) * 255; img.data[i + 1] = (-dy * 2 / l * .5 + .5) * 255; img.data[i + 2] = (1 / l * .5 + .5) * 255; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 14, 1 / 14); return t; })();
const waterMat = new THREE.MeshStandardMaterial({ color: 0x4d8a96, roughness: 0.18, metalness: 0.05, normalMap: waterNormals, normalScale: new THREE.Vector2(0.25, 0.25), side: THREE.DoubleSide });
const water = new THREE.Mesh(shapeGeo(data.w), waterMat); water.rotation.x = -PI / 2; water.position.y = 0.05; water.receiveShadow = true; scene.add(water);
// river walls along the Thames: a low stone parapet on every water edge
(function riverWalls() {
  const P = [], N = [];
  for (const w of data.w) for (let i = 0; i < w.length; i++) { const a = w[i], b = w[(i + 1) % w.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 0.5 || Math.abs(a[0]) >= WORLD + 5 && Math.abs(b[0]) >= WORLD + 5) continue;
    if (Math.max(Math.abs(a[0]), Math.abs(a[1]), Math.abs(b[0]), Math.abs(b[1])) > WORLD + 8) continue;
    const nx = (b[1] - a[1]) / l, nz = -(b[0] - a[0]) / l, y0 = 0, y1 = 1.1;
    P.push(a[0], y0, a[1], b[0], y0, b[1], a[0], y1, a[1], a[0], y1, a[1], b[0], y0, b[1], b[0], y1, b[1]); for (let k = 0; k < 6; k++) N.push(nx, 0, nz); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xb4ab98, roughness: 0.9, side: THREE.DoubleSide })); m.castShadow = m.receiveShadow = true; scene.add(m);
})();
(function buildRoads() {
  const P = [], U = [], Pp = [], Pw = [], Py = [], K = [], KN = [], Z = [];
  const quad = (arr, ax, az, bx, bz, hw, y, uv) => { const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1, nx = -dz / l * hw, nz = dx / l * hw;
    const v = [ax + nx, az + nz, ax - nx, az - nz, bx + nx, bz + nz, bx + nx, bz + nz, ax - nx, az - nz, bx - nx, bz - nz];
    for (let i = 0; i < 12; i += 2) { arr.push(v[i], y, v[i + 1]); if (uv) uv.push(v[i] / 8, v[i + 1] / 8); } };
  const disc = (arr, q, hw, y, uv) => { for (let k = 0; k < 12; k++) { const a0 = k / 12 * TAU, a1 = (k + 1) / 12 * TAU; const v = [q[0], q[1], q[0] + Math.cos(a0) * hw, q[1] + Math.sin(a0) * hw, q[0] + Math.cos(a1) * hw, q[1] + Math.sin(a1) * hw]; for (let i = 0; i < 6; i += 2) { arr.push(v[i], y, v[i + 1]); if (uv) uv.push(v[i] / 8, v[i + 1] / 8); } } };
  const offLine = (arr, p, off, y, w, dash) => { for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < .5) continue; const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l, ox = dz * off, oz = -dx * off;
    if (dash) { for (let s = 2; s + 3 < l; s += 9) quad(arr, a[0] + dx * s + ox, a[1] + dz * s + oz, a[0] + dx * (s + 3) + ox, a[1] + dz * (s + 3) + oz, w, y); } else quad(arr, a[0] + ox + dx * .6, a[1] + oz + dz * .6, b[0] + ox - dx * .6, b[1] + oz - dz * .6, w, y); } };
  const kerb = (p, off) => { for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 3) continue; const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l, nx = dz * Math.sign(off), nz = -dx * Math.sign(off);
    const o = Math.abs(off), pt = (s, w) => [a[0] + dx * s + nx * (o + w), a[1] + dz * s + nz * (o + w)];
    const [p0, p1, q0, q1] = [pt(1.5, 0), pt(l - 1.5, 0), pt(1.5, 0.3), pt(l - 1.5, 0.3)], yT = 0.15, yB = 0.08;
    K.push(p0[0], yT, p0[1], q0[0], yT, q0[1], p1[0], yT, p1[1], p1[0], yT, p1[1], q0[0], yT, q0[1], q1[0], yT, q1[1]); for (let k = 0; k < 6; k++) KN.push(0, 1, 0);
    K.push(p0[0], yB, p0[1], p0[0], yT, p0[1], p1[0], yB, p1[1], p1[0], yB, p1[1], p0[0], yT, p0[1], p1[0], yT, p1[1]); for (let k = 0; k < 6; k++) KN.push(-nx, 0, -nz); } };
  for (const r of roads) { const p = r.p, hw = r.w / 2;
    if (r.w <= 3) { for (let i = 0; i < p.length - 1; i++) quad(Pp, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1], 1.4, 0.06); for (const q of p) disc(Pp, q, 1.4, 0.06); continue; }   // park paths
    for (let i = 0; i < p.length - 1; i++) quad(P, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1], hw, 0.09, U);
    for (const q of p) disc(P, q, hw, 0.09, U);
    if (r.w >= 9) offLine(Pw, p, 0, 0.11, 0.08, true);
    if (r.w >= 7) { for (const s of [-1, 1]) { offLine(Py, p, s * (hw - 0.35), 0.11, 0.05, false); offLine(Py, p, s * (hw - 0.55), 0.11, 0.05, false); kerb(p, s * hw); } }
    // zebra crossings near the ends of long main-road segments
    if (r.w >= 9 && p.length >= 2) { const a = p[0], b = p[1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > 25) { const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l, cx = a[0] + dx * 9, cz = a[1] + dz * 9;
      for (let k = -hw + 0.6; k < hw - 0.4; k += 1.0) { const x = cx + dz * k, z = cz - dx * k; quad(Z, x - dx * 1.6, z - dz * 1.6, x + dx * 1.6, z + dz * 1.6, 0.25, 0.115); } } }
  }
  const mk = (arr, uv, mat, nrm) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); if (nrm) g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); else { const n = new Float32Array(arr.length); for (let i = 1; i < n.length; i += 3) n[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); }
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; scene.add(m); return m; };
  const off = n => ({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n });
  const asph = canvasTex(256, (g, S) => { g.fillStyle = '#50555c'; g.fillRect(0, 0, S, S); speckle(g, S, 9000, 0.12); }, 1);
  mk(Pp, null, new THREE.MeshStandardMaterial(Object.assign({ color: 0xe0d2b0, roughness: 1 }, off(1))));
  mk(P, U, new THREE.MeshStandardMaterial(Object.assign({ map: asph, roughness: 0.92 }, off(2))));
  mk(Pw, null, new THREE.MeshStandardMaterial(Object.assign({ color: 0xf1efe8, roughness: .7 }, off(3))));
  mk(Z, null, new THREE.MeshStandardMaterial(Object.assign({ color: 0xf1efe8, roughness: .7 }, off(3))));
  mk(Py, null, new THREE.MeshStandardMaterial(Object.assign({ color: 0xe8b52a, roughness: .7 }, off(3))));
  mk(K, null, new THREE.MeshStandardMaterial({ color: 0x9d9a92, roughness: .9, side: THREE.DoubleSide }), KN).castShadow = true;
})();

