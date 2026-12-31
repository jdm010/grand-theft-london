// Carved detail for the hand-built landmarks and the bridges. The plain masses are built by the game itself;
// everything here is laid over them when you come near, from parts modelled once and instanced.
import * as THREE from 'three';

const PI = Math.PI, TAU = PI * 2;
const V2 = (x, y) => new THREE.Vector2(x, y), V3 = (x, y, z) => new THREE.Vector3(x, y, z);

export function createLandmarkDetail({ kit, sites, bridges, bridgeLamps }) {
  const { module, box, lathe, prism, sweep, add } = kit.tools, M = kit.M, city = kit.city, gothic = kit.gothic;
  const std = o => new THREE.MeshStandardMaterial(o);
  const bronze = std({ color: 0x3f4a3c, metalness: 0.65, roughness: 0.46 }), gold = std({ color: 0xd8b04a, metalness: 0.95, roughness: 0.27 }), slate = std({ color: 0x46515a, roughness: 0.55, metalness: 0.2 }),
    lead = std({ color: 0x8d989e, roughness: 0.5, metalness: 0.35 }), marble = std({ color: 0xf1eee6, roughness: 0.5 }), dark = std({ color: 0x1a2026, roughness: 0.22, metalness: 0.5 }), water = std({ color: 0xeaf8ff, transparent: true, opacity: 0.55, roughness: 0.15 }),
    wreath = std({ color: 0x35552c, roughness: 0.9 }), poppy = std({ color: 0xb5141c, roughness: 0.7 }), alu = std({ color: 0xc3c8cc, metalness: 0.9, roughness: 0.3 });

  // ------------------------------------------------------------ small reusable parts
  const unitBox = mat => module('lm_box' + mat.uuid, B => box(B, mat, 0, 0, 0, 1, 1, 1));
  const rod = mat => module('lm_rod' + mat.uuid, B => { const g = new THREE.CylinderGeometry(1, 1, 1, 6); g.translate(0, 0.5, 0); add(B, g, mat); });
  const orb = mat => module('lm_orb' + mat.uuid, B => add(B, new THREE.SphereGeometry(1, 10, 7), mat));
  const hoop = (mat, t) => module('lm_hoop' + mat.uuid + t, B => { const g = new THREE.TorusGeometry(1, t, 6, 40); add(B, g, mat); });
  const crocket = mat => module('lm_crocket' + mat.uuid, B => { const g = new THREE.IcosahedronGeometry(1, 0); g.scale(1, 1.35, 1); add(B, g, mat); const t = new THREE.ConeGeometry(0.45, 1.5, 5); t.translate(0.2, 1.5, 0); add(B, t, mat); });
  const quatre = mat => module('lm_quatre' + mat.uuid, B => { const t = new THREE.TorusGeometry(1, 0.09, 5, 24); add(B, t, mat); for (let i = 0; i < 4; i++) { const f = new THREE.TorusGeometry(0.42, 0.08, 5, 14); f.translate(Math.cos(i * PI / 2) * 0.52, Math.sin(i * PI / 2) * 0.52, 0); add(B, f, mat); } add(B, new THREE.SphereGeometry(0.2, 8, 6), mat);
    for (let i = 0; i < 4; i++) { const l = new THREE.ConeGeometry(0.16, 0.6, 4); l.translate(0, 0.72, 0); l.rotateZ(i * PI / 2 + PI / 4); add(B, l, mat); } });
  const pointed = (r, spring, rise, n = 9) => { const R = (r * r + rise * rise) / (2 * r), top = Math.asin(rise / R), half = Array.from({ length: n + 1 }, (_, i) => { const a = i / n * top; return [-r + R - Math.cos(a) * R, spring + Math.sin(a) * R]; }); return [...half, ...half.slice(0, -1).reverse().map(([x, y]) => [-x, y])]; };
  // a row of little cusped blind arches, one unit of 1.2 metres
  const arcade = () => module('lm_arcade', B => { sweep(B, M.trim, [[-0.52, 0], ...pointed(0.52, 0.62, 0.55, 7), [0.52, 0]], [[-0.035, 0], [-0.035, 0.1], [0.04, 0.09], [0.05, 0]], 0); for (const x of [-0.24, 0.24]) sweep(B, M.trim, pointed(0.2, 0, 0.27, 5).map(p => [p[0] + x, p[1] + 0.42]), [[-0.02, 0], [-0.02, 0.07], [0.03, 0.06], [0.03, 0]], 0); box(B, M.trim, 0, 0.21, 0.035, 0.05, 0.44, 0.07); const t = new THREE.TorusGeometry(0.12, 0.025, 5, 16); t.translate(0, 0.86, 0.05); add(B, t, M.trim); box(B, M.trim, 0.6, 0.6, 0.06, 0.1, 1.22, 0.12, 0.012); });
  const shield = () => module('lm_shield', B => { prism(B, M.trim, [[-0.32, 0.4], [0.32, 0.4], [0.32, -0.02], [0, -0.42], [-0.32, -0.02]], 0.12, 0, 0.025); box(B, gold, 0, 0.06, 0.13, 0.07, 0.5, 0.03); box(B, gold, 0, 0.16, 0.13, 0.42, 0.07, 0.03); const t = new THREE.TorusGeometry(0.44, 0.035, 5, 20); t.translate(0, 0.03, 0.05); add(B, t, M.trim); });
  // a draped standing figure about two units tall
  const figure = (mat, hat) => module('lm_figure' + mat.uuid + hat, B => {
    lathe(B, mat, 0, 0, 0, [[0.001, 0], [0.36, 0.02], [0.31, 0.4], [0.24, 0.8], [0.2, 1.05], [0.25, 1.32], [0.27, 1.46], [0.17, 1.56], [0.07, 1.6]], 14);
    for (let i = 0; i < 11; i++) { const a = i / 11 * TAU, g = new THREE.CylinderGeometry(0.018, 0.05, 1.02, 5); g.translate(0, 0.53, 0); g.rotateZ(0.12); g.translate(0.29, 0, 0); g.rotateY(a); add(B, g, mat); }
    add(B, new THREE.SphereGeometry(0.135, 12, 9).translate(0, 1.73, 0), mat); add(B, new THREE.SphereGeometry(0.03, 6, 5).translate(0, 1.72, 0.135), mat);
    const limb = (a, b, r) => { const A = V3(...a), d = V3(...b).sub(A), g = new THREE.CylinderGeometry(r * 0.75, r, d.length(), 7); g.translate(0, d.length() / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.normalize())); g.translate(...a); add(B, g, mat); add(B, new THREE.SphereGeometry(r * 0.8, 7, 5).translate(...b), mat); };
    limb([-0.25, 1.45, 0], [-0.4, 1.05, 0.05], 0.08); limb([-0.4, 1.05, 0.05], [-0.34, 0.78, 0.18], 0.06); limb([0.25, 1.45, 0], [0.42, 1.18, 0.14], 0.08); limb([0.42, 1.18, 0.14], [0.3, 1.38, 0.34], 0.06); limb([-0.34, 0.8, 0.18], [-0.46, 0.05, 0.26], 0.025);
    const cloak = new THREE.CylinderGeometry(0.2, 0.42, 1.35, 12, 1, true, PI * 0.55, PI * 0.9); cloak.translate(0, 0.78, -0.03); add(B, cloak, mat);
    if (hat === 'bicorn') { const g = new THREE.SphereGeometry(0.2, 12, 7); g.scale(1.5, 0.52, 0.55); g.translate(0, 1.88, 0); add(B, g, mat); }
    else if (hat === 'crown') { lathe(B, mat, 0, 1.83, 0, [[0.11, 0], [0.13, 0.1], [0.05, 0.13], [0.02, 0.2], [0.001, 0.22]], 12); for (let i = 0; i < 8; i++) add(B, new THREE.ConeGeometry(0.022, 0.08, 5).translate(Math.cos(i / 8 * TAU) * 0.125, 1.97, Math.sin(i / 8 * TAU) * 0.125), mat); }
    else add(B, new THREE.SphereGeometry(0.15, 10, 7, 0, TAU, 0, PI * 0.55).rotateX(-0.4).translate(0, 1.75, -0.015), mat); });
  // outspread wings built feather by feather
  const wings = mat => module('lm_wings' + mat.uuid, B => { for (const e of [-1, 1]) for (let i = 0; i < 15; i++) { const u = i / 14, len = 0.35 + u * 0.8, g = new THREE.SphereGeometry(1, 8, 5); g.scale(0.075, len / 2, 0.025); g.translate(0, -len / 2, 0); g.rotateZ(e * (0.15 + (1 - u) * 0.35)); g.translate(e * (0.1 + u * 1.15), 0.1 + Math.sin(u * 2.2) * 0.75, -0.05 - u * 0.06); add(B, g, mat); }
    for (const e of [-1, 1]) { const g = new THREE.TorusGeometry(0.75, 0.06, 6, 18, PI * 0.5); g.rotateZ(e > 0 ? PI * 0.5 : 0); g.translate(e * 0.82, 0.08, -0.02); add(B, g, mat); } });
  // a recumbent lion, four units long, facing +z
  const lion = () => module('lm_lion', B => {
    const ball = (x, y, z, rx, ry, rz) => { const g = new THREE.SphereGeometry(1, 14, 10); g.scale(rx, ry, rz); g.translate(x, y, z); add(B, g, bronze); };
    ball(0, 0.72, -0.35, 0.72, 0.62, 1.35); ball(0, 0.95, 0.55, 0.68, 0.76, 0.72); ball(0, 0.66, -1.35, 0.76, 0.66, 0.62);
    for (const e of [-1, 1]) { ball(e * 0.62, 0.46, -1.15, 0.3, 0.46, 0.62); ball(e * 0.66, 0.16, -0.62, 0.17, 0.16, 0.5); ball(e * 0.42, 0.52, 0.78, 0.24, 0.46, 0.3); ball(e * 0.4, 0.18, 1.45, 0.2, 0.18, 0.74); for (let k = -1; k <= 1; k++) ball(e * 0.4 + k * 0.12, 0.13, 2.16, 0.085, 0.11, 0.14);
      ball(e * 0.31, 2.27, 0.82, 0.13, 0.15, 0.07); ball(e * 0.17, 1.99, 1.43, 0.065, 0.05, 0.05); }
    ball(0, 1.87, 1.02, 0.47, 0.49, 0.46); ball(0, 1.72, 1.42, 0.28, 0.23, 0.27); ball(0, 1.82, 1.66, 0.12, 0.09, 0.07); ball(0, 1.54, 1.38, 0.2, 0.1, 0.22); ball(0, 2.08, 1.36, 0.33, 0.12, 0.15);
    for (let i = 0; i < 96; i++) { const t = i / 96, a = i * 2.39996, y = 1 - 1.7 * t, r = Math.sqrt(Math.max(0, 1 - y * y)), dx = Math.cos(a) * r, dz = Math.sin(a) * r; if (dz > 0.55 && y > -0.35) continue;
      const g = new THREE.ConeGeometry(0.13, 0.5, 5); g.translate(0, 0.16, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), V3(dx, y * 0.35 - 0.75, dz * 0.45 - 0.55).normalize())); g.translate(dx * 0.53, 1.68 + y * 0.6, 0.9 + dz * 0.45); add(B, g, bronze); }
    const tail = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V3(0, 0.55, -1.8), V3(0.55, 0.22, -2.02), V3(0.98, 0.16, -1.45), V3(0.95, 0.15, -0.55)]), 20, 0.085, 7); add(B, tail, bronze); ball(0.95, 0.17, -0.44, 0.13, 0.13, 0.25); });
  const horse = mat => module('lm_horse' + mat.uuid, B => {
    const ball = (x, y, z, rx, ry, rz) => { const g = new THREE.SphereGeometry(1, 12, 9); g.scale(rx, ry, rz); g.translate(x, y, z); add(B, g, mat); };
    const limb = (a, b, r0, r1) => { const A = V3(...a), d = V3(...b).sub(A), g = new THREE.CylinderGeometry(r1, r0, d.length(), 8); g.translate(0, d.length() / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.normalize())); g.translate(...a); add(B, g, mat); ball(...b, r1, r1, r1); };
    ball(0, 1.35, 0, 0.36, 0.38, 0.72); ball(0, 1.45, 0.45, 0.37, 0.4, 0.4); ball(0, 1.42, -0.5, 0.39, 0.41, 0.42); limb([0, 1.55, 0.6], [0, 2.2, 0.95], 0.26, 0.15); limb([0, 2.22, 0.93], [0, 1.9, 1.4], 0.16, 0.08);
    for (const e of [-1, 1]) limb([e * 0.07, 2.3, 0.9], [e * 0.1, 2.5, 0.87], 0.045, 0.012);
    for (let i = 0; i < 12; i++) limb([0, 2.32 - i * 0.065, 0.86 - i * 0.042], [(i & 1 ? 0.1 : -0.1), 2.14 - i * 0.065, 0.7 - i * 0.05], 0.045, 0.01);
    limb([0.2, 1.2, 0.55], [0.22, 1.05, 1.02], 0.13, 0.07); limb([0.22, 1.05, 1.02], [0.22, 0.65, 0.9], 0.07, 0.055); limb([-0.2, 1.2, 0.55], [-0.21, 0.62, 0.68], 0.13, 0.07); limb([-0.21, 0.62, 0.68], [-0.21, 0.06, 0.66], 0.065, 0.06);
    for (const e of [-1, 1]) { limb([e * 0.22, 1.25, -0.55], [e * 0.23, 0.7, -0.85], 0.16, 0.075); limb([e * 0.23, 0.7, -0.85], [e * 0.23, 0.07, -0.62 - e * 0.1], 0.07, 0.06); }
    for (let i = 0; i < 7; i++) limb([0, 1.52, -0.85], [(i - 3) * 0.055, 0.6 + (i % 3) * 0.12, -1.28 - (i % 2) * 0.12], 0.07, 0.012); });

  // ------------------------------------------------------------ a placing frame: coordinates measured from the landmark, turned with it
  function frame(K, x, y, z, ry, cols) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = V3(0, 1, 0), c = Math.cos(ry), s = Math.sin(ry);
    const world = (lx, ly, lz) => V3(x + lx * c + lz * s, y + ly, z - lx * s + lz * c);
    const P = (mod, lx, ly, lz, turn = 0, sx = 1, sy = sx, sz = sx, tones = cols) => { const p = world(lx, ly, lz), a = ry + turn; K.place(mod, [p.x, p.y, p.z], Math.cos(a), -Math.sin(a), sx, sy, sz, tones); };
    // u across a face, out from the middle; a is which way the face looks
    const face = a => (mod, u, v, out, sx = 1, sy = sx, sz = sx, tones = cols) => P(mod, u * Math.cos(a) + out * Math.sin(a), v, -u * Math.sin(a) + out * Math.cos(a), a, sx, sy, sz, tones);
    // a rod or bar from one point to another
    const span = (mat, A, B, r, square = false, tones = cols) => { const a = world(...A), d = world(...B).sub(a), len = d.length(); if (len < 0.01) return; q.setFromUnitVectors(up, d.clone().normalize()); if (square) a.addScaledVector(d, 0.5); m4.compose(a, q, V3(r, len, r)); K.matrix(square ? unitBox(mat) : rod(mat), m4, tones); };
    const flat = (mat, lx, ly, lz, rx, ry2, rz, tones = cols) => { const p = world(lx, ly, lz); m4.compose(p, q.setFromAxisAngle(up, ry), V3(rx, ry2, rz)); K.matrix(unitBox(mat), m4, tones); };
    const lie = (mod, lx, ly, lz, r, t = 1) => { const p = world(lx, ly, lz); m4.compose(p, q.setFromAxisAngle(V3(1, 0, 0), PI / 2), V3(r, r, r * t)); K.matrix(mod, m4, cols); };
    const column = (lx, ly, lz, height, radius) => { const k = radius / 0.31, head = city.CAP * k, foot = 0.45 * k; P(city.colBase(), lx, ly, lz, 0, k); P(city.shaft(), lx, ly + foot, lz, 0, k, Math.max(0.2, height - foot - head), k); P(city.capital(), lx, ly + height - head, lz, 0, k); };
    // balusters and rails round a drum
    const balustrade = (r, ly, k = 1.3, cx = 0, cz = 0) => { const n = Math.round(TAU * r / (0.33 * k)); for (let i = 0; i < n; i++) { const a = i / n * TAU; P(i % 12 ? city.baluster() : city.pier(), cx + Math.sin(a) * r, ly + (i % 12 ? 0.12 * k : 0), cz + Math.cos(a) * r, a, k); } for (const [yy, t] of [[0.08, 0.13], [0.99, 0.15]]) lie(hoop(marble, 0.012), cx, ly + yy * k, cz, r, t * k / (r * 0.024)); };
    const teeth = (r, ly, step = 0.55, k = 1.8, cx = 0, cz = 0) => { const n = Math.round(TAU * r / step); for (let i = 0; i < n; i++) { const a = i / n * TAU; P(city.tooth(), cx + Math.sin(a) * r, ly, cz + Math.cos(a) * r, a, k); } };
    return { P, face, span, flat, lie, column, balustrade, teeth, world };
  }
  const tone = (hex, extra) => ({ trim: new THREE.Color(hex), paint: new THREE.Color(0xe9e4d4), door: new THREE.Color(0x1a1f33), rub: new THREE.Color(0xa5624a), ...extra });

  const roundWin = module('lm_roundwin', B => { box(B, dark, 0, 0.9, 0, 0.9, 1.8, 0.1); const arch = Array.from({ length: 13 }, (_, i) => { const t = PI - i / 12 * PI; return [Math.cos(t) * 0.55, 1.8 + Math.sin(t) * 0.55]; }); const g = new THREE.CircleGeometry(0.46, 20, 0, PI); g.translate(0, 1.8, 0.052); add(B, g, dark); sweep(B, M.trim, [[-0.55, 0], ...arch, [0.55, 0]], [[-0.09, 0], [-0.09, 0.16], [0.1, 0.18], [0.14, 0]], 0); box(B, M.trim, 0, -0.1, 0.16, 1.45, 0.18, 0.36, 0.03); box(B, M.trim, 0, 0.9, 0.09, 0.1, 1.8, 0.1); box(B, M.trim, 0, 1.78, 0.09, 0.95, 0.1, 0.1); });
  const list = [];
  const site = (x, z, range, half, build) => list.push({ x, z, range, half, build });

  // ------------------------------------------------------------ the Elizabeth Tower
  const bb = sites.ben;
  if (bb) site(bb.x, bb.z, 320, 8, K => {
    const F = frame(K, bb.x, bb.y, bb.z, bb.ry, tone(0xdcc897)), shade = tone(0xcdb782);
    const words = (() => { const c = document.createElement('canvas'); c.width = 1024; c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#1b2233'; g.fillRect(0, 0, 1024, 64); g.strokeStyle = '#d8b04a'; g.lineWidth = 4; g.strokeRect(5, 5, 1014, 54); g.fillStyle = '#e6c266'; g.font = '600 30px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('DOMINE · SALVAM · FAC · REGINAM · NOSTRAM · VICTORIAM · PRIMAM', 512, 34, 980); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return std({ map: t, roughness: 0.4, metalness: 0.4 }); })();
    const motto = module('lm_motto', B => { const g = new THREE.PlaneGeometry(11, 0.7).toNonIndexed(); B.set(words, [g]); });
    for (let i = 0; i < 4; i++) { const a = i * PI / 2, put = F.face(a);
      put(unitBox(M.trim), 0, 28, 6.03, 12, 56, 0.06);   // a clean stone skin over the painted shaft
      for (const u of [-2.4, 0, 2.4]) for (let f = 0; f < 7; f++) put(gothic.window(), u, 0.4 + f * 7, 6.06, 1, f === 6 ? 0.99 : 1, 1);
      for (const u of [-4.8, 4.8]) for (let f = 0; f < 7; f++) for (let r = 0; r < 4; r++) put(arcade(), u, 0.9 + f * 7 + r * 1.62, 6.06, 0.82, 1.25, 1);
      for (const u of [-3.6, -1.2, 1.2, 3.6]) { for (let y = 7.4; y < 50; y += 7) put(gothic.gablet(), u, y + 0.3, 6.36, 0.62); put(gothic.pinnacle(), u, 55.9, 6.55, 0.42, 0.55, 0.42); }
      for (let u = -5.4; u <= 5.41; u += 1.2) put(shield(), u, 56.45, 6.75, 0.95);
      // the clock stage: gilded frame, carved spandrels, inscription and a second arcade
      for (const e of [-1, 1]) for (const v of [-1, 1]) { put(quatre(gold), e * 4.55, 64.5 + v * 4.55, 7.12, 1.0); put(quatre(gold), e * 5.55, 64.5 + v * 2.55, 7.08, 0.36); put(quatre(gold), e * 2.55, 64.5 + v * 5.55, 7.08, 0.36); }
      for (const [r, t] of [[5.85, 0.016], [4.95, 0.012]]) put(hoop(gold, t), 0, 64.5, 7.16, r, r, r);
      for (let k = 0; k < 48; k++) { const t = k / 48 * TAU; put(orb(gold), Math.sin(t) * 5.64, 64.5 + Math.cos(t) * 5.64, 7.12, k % 4 ? 0.075 : 0.14); }
      for (const [h, len, w] of [[TAU * 10 / 12, 2.9, 0.34], [TAU * 10 / 60, 4.5, 0.2]]) { const at = (r, o) => { const lx = Math.sin(h) * r, v = 64.5 + Math.cos(h) * r; return [lx * Math.cos(a) + o * Math.sin(a), v, -lx * Math.sin(a) + o * Math.cos(a)]; }; const o = len > 3 ? 7.34 : 7.27; F.span(M.iron, at(-1.1, o), at(len, o), w / 2); put(quatre(M.iron), Math.sin(h) * len * 0.68, 64.5 + Math.cos(h) * len * 0.68, o + 0.03, w * 1.4); }
      put(orb(gold), 0, 64.5, 7.36, 0.34);
      put(motto, 0, 57.5, 7.06); for (let u = -5.4; u <= 5.41; u += 1.2) put(arcade(), u, 70.0 - 0.05, 7.02, 0.95, 0.9, 1);
      for (const u of [-6.35, 6.35]) for (let v = 57.8; v < 70; v += 2) { put(arcade(), u, v, 7.02, 0.62, 1.4, 1); }
      for (let u = -5.9; u <= 5.91; u += 0.84) put(gothic.merlon(), u, 72.65, 6.9, 1);
      // belfry openings under crocketed gables
      for (const u of [-3.3, -1.1, 1.1, 3.3]) { put(gothic.window(), u, 72.2, 5.5, 0.82, 0.98, 1); put(gothic.gablet(), u, 78.9, 5.55, 1.5, 1.25, 1); }
      for (const u of [-4.4, -2.2, 0, 2.2, 4.4]) put(gothic.pinnacle(), u, 79, 5.35, 0.45, 0.7, 0.45);
      // the iron spire: gabled lucarnes, gilded courses and crockets climbing the ridges
      for (const [y, half, k, n] of [[80.6, 4.72, 1.5, 3], [84.8, 3.0, 1.15, 2], [88.6, 1.43, 0.8, 1]]) for (let j = 0; j < n; j++) { const u = (j - (n - 1) / 2) * half * 0.55; put(unitBox(dark), u, y + 0.35 * k, half - 0.05, 0.42 * k, 0.75 * k, 0.5); put(gothic.gablet(), u, y + 0.7 * k, half + 0.15, k, k, 1, tone(0xd8b04a)); }
      for (const t of [0.04, 0.34, 0.66]) { const y = 79 + t * 13, half = 5.37 * (1 - t); put(unitBox(gold), 0, y, half + 0.03, half * 2, 0.22, 0.14); } }
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { F.span(gold, [sx * 5.4, 79, sz * 5.4], [0, 92.1, 0], 0.17); for (let i = 1; i < 13; i++) { const t = i / 13.5; F.P(crocket(gold), sx * 5.52 * (1 - t), 79 + 13 * t, sz * 5.52 * (1 - t), 0, 0.2 * (1 - t * 0.45)); }
      F.P(gothic.pinnacle(), sx * 7, 66.2, sz * 7, 0, 1.15, 2.1, 1.15, shade); F.P(gothic.pinnacle(), sx * 5.5, 79, sz * 5.5, 0, 0.85, 1.35, 0.85, shade);
      for (let y = 7.4; y < 72; y += 7) F.P(hoop(marble, 0.1), sx * (y < 56 ? 6 : 7), y, sz * (y < 56 ? 6 : 7), 0, 0.001);
      for (let y = 7.4; y < 56; y += 7) F.lie(hoop(M.trim, 0.14), sx * 6, y, sz * 6, 1.32);
      for (const y of [57.8, 64, 70.6]) F.lie(hoop(gold, 0.14), sx * 7, y, sz * 7, 0.86); }
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; F.span(gold, [Math.sin(a) * 1.55, 91.8, Math.cos(a) * 1.55], [Math.sin(a) * 1.55, 94.7, Math.cos(a) * 1.55], 0.11); F.P(crocket(gold), Math.sin(a) * 1.6, 95, Math.cos(a) * 1.6, a, 0.2); }
    F.span(gold, [0, 96, 0], [0, 101.5, 0], 0.09); F.P(orb(gold), 0, 99, 0, 0, 0.36); F.span(gold, [-0.65, 100.6, 0], [0.65, 100.6, 0], 0.075);
  });

  // ------------------------------------------------------------ St Paul's dome
  const sp = sites.paul;
  if (sp) site(sp.x, sp.z, 380, 24, K => {
    const F = frame(K, sp.x, sp.y, sp.z, 0, tone(0xded3bb)), urn = () => city.pier();
    const win = module('lm_drumwin', B => { box(B, dark, 0, 1.6, 0, 1.25, 3.2, 0.12); for (const x of [-0.68, 0.68]) box(B, M.trim, x, 1.6, 0.1, 0.17, 3.4, 0.26, 0.02); for (const y of [0, 1.1, 2.2]) box(B, M.trim, 0, y + 0.02, 0.07, 1.3, 0.07, 0.1); box(B, M.trim, 0, 1.6, 0.07, 0.07, 3.2, 0.1); box(B, M.trim, 0, -0.14, 0.18, 1.75, 0.22, 0.42, 0.03); box(B, M.trim, 0, 3.46, 0.16, 1.75, 0.24, 0.38, 0.03); prism(B, M.trim, [[-0.92, 3.58], [0.92, 3.58], [0, 4.12]], 0.3, 0.04, 0.02); });
    const niche = module('lm_niche', B => { box(B, dark, 0, 1.2, -0.1, 1.2, 2.4, 0.1); const arch = Array.from({ length: 13 }, (_, i) => { const t = PI - i / 12 * PI; return [Math.cos(t) * 0.72, 2.2 + Math.sin(t) * 0.72]; }); sweep(B, M.trim, [[-0.72, 0], ...arch, [0.72, 0]], [[-0.1, 0], [-0.1, 0.18], [0.08, 0.2], [0.12, 0]], 0); box(B, M.trim, 0, 3.02, 0.14, 0.3, 0.4, 0.28, 0.04); });
    const oculus = module('lm_oculus', B => { const g = new THREE.CircleGeometry(0.5, 20); g.translate(0, 0, 0.1); add(B, g, dark); for (const [r, t] of [[0.55, 0.12], [0.8, 0.09]]) { const o = new THREE.TorusGeometry(r, t, 8, 24); o.translate(0, 0, 0.1); add(B, o, M.trim); } prism(B, M.trim, [[-0.9, 0.72], [0.9, 0.72], [0, 1.45]], 0.35, -0.05, 0.03); for (const x of [-0.95, 0.95]) box(B, M.trim, x, -0.05, 0.1, 0.24, 1.5, 0.35, 0.05); });
    // base drum
    for (let i = 0; i < 40; i++) { const a = i / 40 * TAU, put = F.face(a); put(niche, 0, 31.7, 20.95, 1, 1.35, 1); put(city.pil(), 0 + Math.PI * 21 / 40, 31, 20.8, 1.1, 5.6, 1.6); }
    F.teeth(21.15, 36.5, 0.62, 2.2); F.balustrade(21.2, 37, 1.1);
    // the peristyle
    for (let i = 0; i < 32; i++) { const a = i / 32 * TAU; F.column(Math.sin(PI / 2 - a) * 18.6, 37, Math.cos(PI / 2 - a) * 18.6, 13.1, 0.86); }
    for (let i = 0; i < 32; i++) { const a = (i + 0.5) / 32 * TAU, put = F.face(a); if (i % 4 === 1) put(niche, 0, 39, 15.62, 1.5, 2.3, 1.3); else put(win, 0, 40.2, 15.55, 1.2, 1.75, 1.2); put(win, 0, 54.4, 16.25, 0.9, 0.82, 1); put(urn(), 0, 60.1, 16.3, 1.35); }
    F.teeth(19.9, 50.35, 0.5, 2); F.teeth(19.95, 51.9, 0.9, 1.5); F.balustrade(19.55, 52, 1.55); F.teeth(16.45, 59.8, 0.55, 1.8);
    for (const [r, y, t] of [[19.95, 50.7, 0.34], [19.9, 51.9, 0.26], [16.55, 59.2, 0.2], [16.7, 60.1, 0.42]]) F.lie(hoop(M.trim, 0.016), 0, y, 0, r, t / (r * 0.016));
    // the lead dome: paired ribs, a ring of round windows and a gilded gallery
    const shell = (a, t, lift = 0) => [Math.sin(a) * (16.6 + lift) * Math.cos(t), 60 + (21.58 + lift) * Math.sin(t), Math.cos(a) * (16.6 + lift) * Math.cos(t)];
    for (let i = 0; i < 64; i++) { const a = (i + 0.5) / 64 * TAU; for (let k = 0; k < 12; k++) { const t0 = k / 12 * 1.24, t1 = (k + 1) / 12 * 1.24; if (i % 2 === 0 || k > 2) F.span(lead, shell(a, t0, 0.08), shell(a, t1, 0.08), i % 2 ? 0.075 : 0.13); } }
    for (let i = 0; i < 24; i++) { const a = (i + 0.5) / 24 * TAU, p = shell(a, 0.2, 0.1); F.P(oculus, p[0], p[1], p[2], a, 0.92); const q = shell(a, 0.62, 0.05); F.P(oculus, q[0], q[1], q[2], a, 0.45); }
    // lantern and ball
    F.balustrade(5.45, 84.5, 1.15); for (let i = 0; i < 16; i++) { const a = (Math.floor(i / 2) + (i % 2 ? 0.17 : -0.17)) / 8 * TAU + PI / 8; F.column(Math.sin(a) * 4.05, 84.5, Math.cos(a) * 4.05, 8.4, 0.36); }
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU, put = F.face(a); put(win, 0, 85.6, 3.18, 0.85, 1.7, 1); put(urn(), 0, 93.6, 4.0, 1.2); }
    F.teeth(4.3, 92.8, 0.4, 1.4); F.lie(hoop(M.trim, 0.05), 0, 93.15, 0, 4.35, 1.2); F.lie(hoop(M.trim, 0.05), 0, 93.6, 0, 4.3, 1.1);
    F.balustrade(1.9, 97, 0.75); F.lie(hoop(gold, 0.09), 0, 99, 0, 1.46);
  });

  // ------------------------------------------------------------ Nelson's Column and its lions
  const nc = sites.nelson;
  if (nc) site(nc.x, nc.z, 300, 9, K => {
    const F = frame(K, nc.x, nc.y, nc.z, 0, tone(0xb4b0a6));
    F.column(0, 10.4, 0, 36.1, 1.52);
    const relief = module('lm_relief', B => { box(B, bronze, 0, 0, 0, 4.4, 3.4, 0.14, 0.03); sweep(B, M.trim, [[-2.35, -1.85], [-2.35, 1.85], [2.35, 1.85], [2.35, -1.85]], [[0, 0], [0, 0.22], [-0.16, 0.24], [-0.24, 0.06]], 0, true); });
    for (let i = 0; i < 4; i++) { const put = F.face(i * PI / 2); put(relief, 0, 6.3, 3.04);
      for (let k = 0; k < 7; k++) { const u = -1.75 + k * 0.58 + (k % 2) * 0.1; put(figure(bronze, k % 3 ? '' : 'bicorn'), u, 4.75 + (k % 3) * 0.08, 3.12, 0.95 + (k % 2) * 0.18, 0.9 + ((k * 3) % 4) * 0.09, 0.35); }
      for (const [v, w, k] of [[2.55, 6.35, 1.6], [9.95, 6.1, 1.4], [10.35, 5.2, 1.1], [2.15, 11.1, 1.5], [0.95, 15.1, 1.7]]) put(city.moulding('string'), 0, v, w / 2 - 0.02, w + 0.4, k, k);
      put(city.moulding('cornice'), 0, 9.55, 3.02, 6.6, 1.15, 0.85);
      for (let u = -2.5; u <= 2.51; u += 0.4) put(city.tooth(), u, 9.5, 3.08, 1.4);
      put(quatre(bronze), 0, 8.75, 3.12, 0.42); put(city.moulding('cornice'), 0, 48.2, 1.82, 3.9, 0.8, 0.7); }
    for (const [x, z, a] of [[6.5, 0, PI / 2], [-6.5, 0, -PI / 2], [0, 6.5, 0], [0, -6.5, PI]]) { F.P(lion(), x * 1.02, 2.4, z * 1.02, a, 1.08); F.P(unitBox(M.granite), x * 1.02, 1.3, z * 1.02, a, 2.6, 2.4, 5.2); }
    F.P(figure(bronze, 'bicorn'), 0, 48.6, 0, 0, 2.15);
  });

  // ------------------------------------------------------------ Victoria Memorial
  const vm = sites.victoria;
  if (vm) site(vm.x, vm.z, 300, 16, K => {
    const F = frame(K, vm.x, vm.y, vm.z, 0, tone(0xf4f2ec));
    const basin = module('lm_basin', B => { lathe(B, marble, 0, 0, 0, [[2.3, 0], [2.5, 0.35], [2.2, 0.5], [2.6, 0.95], [2.85, 1.05], [2.75, 1.15], [2.4, 1.0]], 28); const g = new THREE.CircleGeometry(2.4, 28); g.rotateX(-PI / 2); g.translate(0, 1.02, 0); add(B, g, water); });
    F.balustrade(13.6, 1.2, 1.0); F.teeth(10.55, 2.45, 0.5, 1.3);
    for (const [r, y, t] of [[14.1, 1.15, 0.2], [15.0, 0.15, 0.2], [10.1, 2.55, 0.2], [11.0, 1.35, 0.15]]) F.lie(hoop(marble, 0.016), 0, y, 0, r, t / (r * 0.016));
    for (let i = 0; i < 4; i++) { const a = i * PI / 2, put = F.face(a);
      put(figure(marble, i === 0 ? 'crown' : ''), 0, 6.1, 4.0, i === 0 ? 2.3 : 1.8); put(unitBox(marble), 0, 5.6, 3.9, 3.0, 1.0, 1.1);
      for (const u of [-2.9, 2.9]) { F.column(u * Math.cos(a) + 3.75 * Math.sin(a), 2.7, -u * Math.sin(a) + 3.75 * Math.cos(a), 8.6, 0.36); put(figure(marble, ''), u * 1.5, 2.65, 5.2, 1.25); }
      for (const [v, w, k] of [[3.0, 7.6, 1.6], [11.45, 7.4, 1.5], [12.0, 6.2, 1.2], [16.45, 4.6, 1.2]]) put(city.moulding('cornice'), 0, v, w / 2 - 0.05, w + 0.4, k * 0.8, k * 0.7);
      for (let u = -3; u <= 3.01; u += 0.42) put(city.tooth(), u, 11.4, 3.58, 1.4);
      put(quatre(gold), 0, 10.4, 3.6, 0.62); put(figure(gold, ''), 0, 12.4, 2.55, 1.05); put(basin, 0, 0.15, 12.2, 1, 1, 0.75); put(lion(), 5.3 * 0.9, 2.6, 8.2, 0.62); put(lion(), -5.3 * 0.9, 2.6, 8.2, 0.62); }
    F.P(orb(gold), 0, 18.6, 0, 0, 0.95); F.P(figure(gold, ''), 0, 19.3, 0, 0, 1.85); F.P(wings(gold), 0, 21.9, -0.2, 0, 1.55); F.span(gold, [0.6, 21.5, 0.5], [1.5, 24.2, 0.8], 0.07); F.P(hoop(gold, 0.16), 1.55, 24.4, 0.82, 0, 0.42);
  });

  // ------------------------------------------------------------ porticos: fluted columns with leaf capitals, dentils and a carved pediment
  for (const q of sites.porticos) { const w = q.w;
    site(q.x, q.z, 230, w / 2 + 3, K => {
      const F = frame(K, q.x, q.y, q.z, q.ry, tone(0xe6dcc4)), front = F.face(0), top = q.base + q.h + 2.6, rise = w * (q.pedRatio || (q.plain ? 0.12 : 0.16)), peak = top + rise, zf = q.depth + 1.0;
      for (let i = 0; i < q.cols; i++) { const x = -w / 2 + 1 + (w - 2) * i / (q.cols - 1); F.column(x, q.base, q.depth, q.h + 0.62, 0.8); }
      const edge = q.depth + 0.8 + 0.2 + 0.0;
      front(city.moulding('cornice'), 0, q.base + q.h + 1.75, edge, w + 1.8, 1.7, 1.2); front(city.moulding('string'), 0, q.base + q.h + 0.85, edge, w + 1.5, 1.6, 1.2);
      for (let u = -w / 2 - 0.4; u <= w / 2 + 0.41; u += 0.46) front(city.tooth(), u, q.base + q.h + 1.72, edge + 0.1, 1.6);
      for (let u = -w / 2; u <= w / 2 + 0.01; u += 1.5) front(city.moulding('string'), u, q.base - 0.4, q.depth / 2 + 1 + q.depth / 2, 1.5, 1.4, 1.2);
      const slope = rise / (w / 2 + 0.7), sinA = slope / Math.hypot(1, slope), eaveX = w / 2 + 0.95, eaveY = top - 0.25 * slope;
      for (const e of [-1, 1]) for (const [r, off, dz] of [[0.34, 0.08, 0.16], [0.2, 0.24, 0.26]]) {
        const tip = r * 0.5 * sinA;
        F.span(M.trim, [e * eaveX, eaveY + off, zf + dz], [-e * tip, peak + off + tip * slope, zf + dz], r, true);
      }
      front(city.moulding('string'), 0, top + 0.02, zf - 0.1, w + 1.9, 1.5, 1.3);
      // the plinth the columns stand on: rusticated blocks, with arched openings where it is tall enough
      { const zb = q.depth + 1.04, half = w / 2 + 1, bays = q.base >= 5 ? q.cols - 1 : 0, gap = (w - 2) / Math.max(1, q.cols - 1), holes = Array.from({ length: bays }, (_, i) => -w / 2 + 1 + gap * (i + 0.5)), hw = Math.min(0.95, gap * 0.34), rowH = 0.5;
        for (let y = 0.06, r = 0; y + rowH <= q.base - 0.25; y += rowH, r++) { let x = -half; for (const hx of [...holes, half + hw + 0.2]) { const open = y < Math.min(q.base - 1.1, 4.6), end = Math.min(hx - hw - 0.2, half); if (!open && hx <= half) continue; let from = x, first = (r % 2) * 0.7; while (end - from > 0.1) { let len = first || 1.4; first = 0; if (end - from - len < 0.4) len = end - from; front(city.chip(), from + len / 2, y + rowH / 2, zb, len - 0.025, rowH - 0.01, 0.18); from += len; } x = hx + hw + 0.2; } }
        for (const hx of holes) front(roundWin, hx, 0.45, zb, hw * 1.75, Math.min(q.base - 1.5, 4.2) / 2.4, 1.2);
        front(city.moulding('cornice'), 0, q.base - 0.28, zb, half * 2 + 0.2, 0.9, 0.8); }
      if (!q.plain) {
        const n = Math.floor(w / 2.1); for (let i = 0; i < n; i++) { const u = (i - (n - 1) / 2) * 1.9, room = rise * (1 - Math.abs(u) / (w / 2 + 0.7)) - 0.45, k = Math.min(1.35, room / 1.9); if (k > 0.25) front(figure(marble, Math.abs(u) < 0.5 ? 'crown' : ''), u, top + 0.2, zf - 0.22, k, k, k * 0.5, tone(0xefe8d8)); }
        for (const u of [-w / 2 - 0.5, 0, w / 2 + 0.5]) { const y = u ? top + 0.35 : peak + 0.65; front(unitBox(M.trim), u, y, zf - 0.4, 1.1, 0.5, 1.0); front(figure(marble, ''), u, y + 0.25, zf - 0.4, u ? 1.2 : 1.5); }
      }
    }); }
  for (const q of sites.shafts) site(q.x, q.z, 190, 3, K => { const F = frame(K, q.x, q.y, q.z, q.ry, tone(0xe6dcc4)); F.column(0, 0, 0, q.h, q.r); });

  // ------------------------------------------------------------ the triumphal arches
  for (const q of sites.arches) site(q.x, q.z, 240, q.w / 2 + 3, K => {
    const F = frame(K, q.x, q.y, q.z, q.ry, tone(q.tone));
    const keystone = module('lm_key', B => { prism(B, M.trim, [[-0.26, -0.45], [0.26, -0.45], [0.4, 0.55], [-0.4, 0.55]], 0.42, 0, 0.05); add(B, new THREE.SphereGeometry(0.2, 10, 8).translate(0, 0.12, 0.45), M.trim); });
    const curve = (ow, oh) => module(`lm_archivolt${ow}_${oh}`, B => { const r = ow / 2, c = oh - r, pts = Array.from({ length: 25 }, (_, i) => { const a = PI - i / 24 * PI; return [Math.cos(a) * r, c + Math.sin(a) * r]; }); sweep(B, M.trim, [[-r, 0], ...pts, [r, 0]], [[0, 0], [0, 0.16], [0.14, 0.2], [0.18, 0.12], [0.34, 0.24], [0.46, 0.2], [0.5, 0]], 0); for (const e of [-1, 1]) box(B, M.trim, e * (r + 0.3), c - 0.2, 0.18, 0.7, 0.36, 0.36, 0.05); });
    for (const side of [0, PI]) { const put = F.face(side), zf = q.d / 2;
      for (const [o, ow, oh] of q.openings) { const ox = side ? -o : o; put(curve(ow, oh), ox, 0, zf); put(keystone, ox, oh + 0.25, zf + 0.1);
        for (const e of [-1, 1]) { const x = ox + e * (ow / 2 + 0.55); F.column(side ? -x : x, 0.9, (side ? -1 : 1) * (zf + 0.38), q.h * 0.76 - 1.35, 0.46); put(unitBox(M.trim), x, 0.45, zf + 0.38, 1.2, 0.9, 1.2);
          put(figure(marble, ''), ox + e * (ow / 2 * 0.72), oh - ow * 0.1, zf + 0.06, Math.min(1.2, (q.h * 0.76 - oh + ow * 0.1) / 2.4), undefined, 0.3); } }
      for (const [v, k] of [[q.h * 0.76 + 0.15, 1.5], [q.h - 0.5, 1.2], [q.h + 2.05, 0.9]]) put(city.moulding('cornice'), 0, v, v > q.h + 1 ? q.d * 0.425 : zf + (v < q.h - 1 ? 0.55 : 0), v > q.h + 1 ? q.w * 0.82 : q.w + 1.4, k, k);
      for (let u = -q.w / 2; u <= q.w / 2 + 0.01; u += 0.5) put(city.tooth(), u, q.h * 0.76 - 0.55, zf + 0.14, 1.7);
      for (let u = -q.w * 0.36; u <= q.w * 0.361; u += q.w * 0.12) put(quatre(M.trim), u, q.h + 1.1, q.d * 0.425 + 0.08, 0.55);
      // rusticated piers between the openings, and a carved panel over each side passage
      const cuts = q.openings.map(([o, ow]) => [(side ? -o : o) - ow / 2 - 0.12, (side ? -o : o) + ow / 2 + 0.12]).sort((m, n) => m[0] - n[0]);
      for (let y = 0.1, r = 0; y + 0.55 <= q.h * 0.76 - 0.7; y += 0.55, r++) { let from = -q.w / 2; for (const [c0, c1] of [...cuts, [q.w / 2, q.w / 2]]) { let x = from, first = (r % 2) * 0.55; while (c0 - x > 0.1) { let len = first || 1.2; first = 0; if (c0 - x - len < 0.35) len = c0 - x; put(city.chip(), x + len / 2, y + 0.275, zf, len - 0.03, 0.53, 0.2); x += len; } from = c1; } }
      for (let u = -q.w / 2 + 1.4; u <= q.w / 2 - 1.3; u += (q.w - 2.8) / 4) put(arcade(), u, q.h * 0.76 + 0.75, zf, 1.6, Math.max(0.6, (q.h - q.h * 0.76 - 1.5) / 1.25), 1); }
    // the two narrow ends
    for (const a of [PI / 2, -PI / 2]) { const put = F.face(a), out = q.w / 2, d = q.d;
      for (let y = 0.1, r = 0; y + 0.55 <= q.h * 0.76 - 0.7; y += 0.55, r++) { let x = -d / 2, first = (r % 2) * 0.55; while (d / 2 - x > 0.1) { let len = first || 1.2; first = 0; if (d / 2 - x - len < 0.35) len = d / 2 - x; put(city.chip(), x + len / 2, y + 0.275, out, len - 0.03, 0.53, 0.2); x += len; } }
      for (const [v, k] of [[q.h * 0.76 + 0.15, 1.5], [q.h - 0.5, 1.2]]) put(city.moulding('cornice'), 0, v, out + (v < q.h - 1 ? 0.55 : 0), d + 1.2, k, k);
      for (const u of [-d / 2 + 0.7, d / 2 - 0.7]) { F.column(u * Math.cos(a) + (out + 0.38) * Math.sin(a), 0.9, -u * Math.sin(a) + (out + 0.38) * Math.cos(a), q.h * 0.76 - 1.35, 0.46); put(unitBox(M.trim), u, 0.45, out + 0.38, 1.2, 0.9, 1.2); }
      put(roundWin, 0, q.h * 0.28, out + 0.14, 1.8, q.h * 0.14, 1.4); put(quatre(M.trim), 0, q.h * 0.88, out + 0.05, 0.9); }
    if (q.quadriga) { const y = q.h + 2.2; F.P(unitBox(bronze), 0, y + 0.25, 0, 0, 9, 0.5, 4.5); for (const [x, t] of [[-3, 0.12], [-1.05, 0.04], [1.05, -0.04], [3, -0.12]]) F.P(horse(bronze), x, y + 0.5, 1.05, t, 1.5); F.P(figure(bronze, ''), 0, y + 1.9, -0.9, 0, 2.1); F.P(wings(bronze), 0, y + 5, -1.15, 0, 2.1); for (const e of [-1.1, 1.1]) F.P(hoop(bronze, 0.14), e, y + 1.4, -0.9, PI / 2, 1.0); F.P(unitBox(bronze), 0, y + 1.4, -0.9, 0, 2.3, 1.1, 1.6); }
    else for (let i = -2; i <= 2; i++) F.P(city.pier(), i * q.w * 0.19, q.h + 2.2, 0, 0, 1.6);
  });

  // ------------------------------------------------------------ the Palace towers and the Abbey's west towers
  const vt = sites.victoriaTower;
  if (vt) site(vt.x, vt.z, 300, 13, K => { const F = frame(K, vt.x, vt.y, vt.z, vt.ry, tone(0xd9c495));
    for (const [x, z] of [[-10.5, -10.5], [10.5, -10.5], [-10.5, 10.5], [10.5, 10.5]]) { for (let y = 8; y < 88; y += 8) { F.lie(hoop(M.trim, 0.13), x, y, z, 2.2); for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * TAU; F.P(arcade(), x + Math.sin(a) * 1.96, y - 2.6, z + Math.cos(a) * 1.96, a, 1, 2.1, 1); } }
      for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; F.P(gothic.pinnacle(), x + Math.sin(a) * 2.35, 86.6, z + Math.cos(a) * 2.35, a, 0.55, 1.0, 0.55); for (let k = 1; k < 9; k++) { const t = k / 9.5; F.P(crocket(gold), x + Math.sin(a) * 2.65 * (1 - t), 88 + 9.45 * t, z + Math.cos(a) * 2.65 * (1 - t), a, 0.17 * (1 - t * 0.4)); } } }
    for (let i = 0; i < 4; i++) { const put = F.face(i * PI / 2); for (let u = -7.4; u <= 7.41; u += 1.48) { put(gothic.merlon(), u, 79.6, 10.9, 1.5); put(arcade(), u, 76.8, 10.6, 1.2, 1.8, 1); } }
    for (let i = 0; i < 4; i++) { const a = PI / 4 + i * PI / 2; F.span(gold, [Math.sin(a) * 8.9, 79, Math.cos(a) * 8.9], [0, 88, 0], 0.2); }
  });
  const ct = sites.central;
  if (ct) site(ct.x, ct.z, 300, 12, K => { const F = frame(K, ct.x, ct.y, ct.z, 0, tone(0xd9c495));
    for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * TAU, put = F.face(a); for (const u of [-2.45, 2.45]) { put(gothic.window(), u, 30.4, 10.02, 1, 1.12, 1); put(gothic.window(), u, 38.6, 9.62, 1, 1.12, 1); put(gothic.gablet(), u, 46.8, 9.4, 1.8); }
      for (let u = -3; u <= 3.01; u += 0.86) put(gothic.merlon(), u, 47.6, 9.35); put(gothic.window(), 0, 48.2, 5.92, 1.35, 1.65, 1); put(gothic.gablet(), 0, 59.2, 6.0, 3.0, 2.4, 1); }
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; F.P(gothic.pinnacle(), Math.sin(a) * 6.4, 59.6, Math.cos(a) * 6.4, a, 1.1, 2.0, 1.1); F.span(M.trim, [Math.sin(a) * 6.32, 60, Math.cos(a) * 6.32], [0, 90.8, 0], 0.24); for (let k = 2; k < 15; k += 4) { const t = k / 16; F.P(crocket(M.trim), Math.sin(a) * 6.42 * (1 - t), 60 + 30.8 * t, Math.cos(a) * 6.42 * (1 - t), a, 0.24 * (1 - t * 0.45)); } }
    for (const t of [0.24, 0.48, 0.72]) F.lie(hoop(M.trim, 0.06), 0, 60 + 30.8 * t, 0, 6.26 * (1 - t));
  });
  for (const q of sites.abbey) site(q.x, q.z, 280, 8, K => { const F = frame(K, q.x, q.y, q.z, q.ry, tone(0xe6dcc4));
    for (let i = 0; i < 4; i++) { const put = F.face(i * PI / 2);
      for (const v of [3.5, 12.5, 21.5, 31.8]) { for (const u of [-2.3, 0, 2.3]) put(gothic.window(), u, v, 5.52, 1, 1.18, 1); put(city.moulding('string'), 0, v - 0.7, 5.5, 11.2, 1.8, 1.6); for (let u = -3.6; u <= 3.61; u += 1.2) put(arcade(), u, v + 7.4, 5.52, 1, 0.9, 1); }
      for (const u of [-1.15, 1.15]) put(gothic.window(), u, 45.4, 5.66, 1.15, 2.05, 1);
      put(gothic.gablet(), 0, 59, 5.75, 6.2, 2.2, 1); put(hoop(M.trim, 0.12), 0, 41.2, 5.72, 1.5); put(quatre(M.trim), 0, 41.2, 5.74, 1.2);
      for (let u = -4.4; u <= 4.41; u += 0.8) put(gothic.merlon(), u, 63.35, 5.85);
      for (const u of [-4.2, 4.2]) for (let v = 4; v < 60; v += 4.4) put(arcade(), u, v, 5.52, 0.75, 2.4, 1); }
    for (const [x, z] of [[-5.4, -5.4], [5.4, -5.4], [-5.4, 5.4], [5.4, 5.4]]) { F.P(gothic.pinnacle(), x, 65.6, z, 0, 1.35, 2.1, 1.35); for (let y = 12; y < 62; y += 9) F.lie(hoop(M.trim, 0.15), x, y, z, 1.12); }
  });

  // ------------------------------------------------------------ Westminster Cathedral campanile and St Martin's steeple
  const wc = sites.cathedral;
  if (wc) site(wc.x, wc.z, 280, 8, K => { const F = frame(K, wc.x, wc.y, wc.z, wc.ry, tone(0xe9dcc0));
    for (let i = 0; i < 4; i++) { const put = F.face(i * PI / 2); for (let y = 7.6; y < 60; y += 5.2) { const wide = y > 45; for (const u of wide ? [-3.2, -1.07, 1.07, 3.2] : [-2.4, 2.4]) put(roundWin, u, y, 5.55, wide ? 0.95 : 0.85, wide ? 1.35 : 0.95, 1); }
      put(city.moulding('cornice'), 0, 63.2, 5.55, 11.6, 2, 1.5); for (let u = -5.2; u <= 5.21; u += 0.5) put(city.tooth(), u, 63.1, 5.65, 1.9);
      for (let u = -5.6; u <= 5.61; u += 0.42) put(city.baluster(), u, 65.35, 5.9, 1.3);
      for (const u of [-2.2, 2.2]) put(roundWin, u, 66.4, 4.35, 1.7, 2.15, 1); }
    for (const [x, z] of [[-4.3, -4.3], [4.3, -4.3], [-4.3, 4.3], [4.3, 4.3]]) { F.column(x, 65.2, z, 8.8, 0.55); F.P(orb(M.trim), x, 74.8, z, 0, 0.75); }
    for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; F.column(Math.sin(a) * 4.15, 74.2, Math.cos(a) * 4.15, 3.9, 0.28); for (let k = 0; k < 8; k++) { const t0 = k / 8 * 1.45, t1 = (k + 1) / 8 * 1.45; F.span(M.trim, [Math.sin(a) * 3.76 * Math.cos(t0), 78 + 3.76 * Math.sin(t0), Math.cos(a) * 3.76 * Math.cos(t0)], [Math.sin(a) * 3.76 * Math.cos(t1), 78 + 3.76 * Math.sin(t1), Math.cos(a) * 3.76 * Math.cos(t1)], 0.09); } }
    F.balustrade(4.3, 78.1, 0.75);
  });
  const sm = sites.martin;
  if (sm) site(sm.x, sm.z, 260, 6, K => { const F = frame(K, sm.x, sm.y, sm.z, sm.ry, tone(0xece6d6));
    for (let i = 0; i < 4; i++) { const put = F.face(i * PI / 2); for (const v of [5, 12.5, 20]) { put(roundWin, 0, v, 3.8, 1.6, v === 20 ? 1.9 : 1.5, 1); put(city.moulding('string'), 0, v - 1.1, 3.75, 7.7, 1.5, 1.4); }
      put(hoop(gold, 0.08), 0, 29, 3.9, 1.85); put(city.moulding('cornice'), 0, 32.9, 3.75, 8, 2, 1.4); put(city.moulding('cornice'), 0, 25.9, 3.75, 7.7, 1.2, 1); put(city.surround(1.4, 2.2, 'tri'), 0, 25.3, 3.78, 2.4, 0.2, 1);
      for (let u = -3.4; u <= 3.41; u += 0.4) { put(city.tooth(), u, 32.8, 3.86, 1.4); put(city.baluster(), u, 34.2, 3.75, 1.2); }
      for (const u of [-3.25, 3.25]) { put(city.pil(), u, 22.5, 3.7, 1.5, 10.3, 1.6); put(city.pilCap(), u, 32.8, 3.7, 1.5); } }
    for (const [x, z] of [[-3.6, -3.6], [3.6, -3.6], [-3.6, 3.6], [3.6, 3.6]]) F.P(city.pier(), x, 34.2, z, 0, 2.1);
    for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * TAU, put = F.face(a); F.column(Math.sin(a) * 3.55, 34.4, Math.cos(a) * 3.55, 6.6, 0.36); F.column(Math.sin(a) * 2.7, 41.2, Math.cos(a) * 2.7, 5.4, 0.26); const b = a + PI / 8; put(city.pier(), 0, 41, 3.4, 1.05); F.P(roundWin, Math.sin(b) * 3.35, 35.4, Math.cos(b) * 3.35, b, 0.9, 1.5, 1); F.span(M.trim, [Math.sin(a - PI / 8) * 2.45, 47, Math.cos(a - PI / 8) * 2.45], [0, 61, 0], 0.11);
      for (let k = 1; k < 5; k++) { const t = k / 5.4; F.P(roundWin, Math.sin(a) * 2.2 * (1 - t), 47 + 14 * t, Math.cos(a) * 2.2 * (1 - t), a, 0.34 * (1 - t * 0.6)); } }
    F.balustrade(3.75, 40.9, 0.62); F.span(gold, [0, 61.5, 0], [0, 64, 0], 0.08); F.span(gold, [-0.7, 63.3, 0], [0.7, 63.3, 0], 0.07);
  });

  // ------------------------------------------------------------ domes on the Gallery and Central Hall
  for (const q of sites.domes) site(q.x, q.z, 280, q.r + 2, K => { const F = frame(K, q.x, q.y, q.z, 0, tone(0xe6dcc4)), n = Math.round(q.r * 2.4);
    for (let i = 0; i < n; i++) { const a = i / n * TAU, b = a + PI / n; F.column(Math.sin(a) * (q.r + 0.55), q.drum0, Math.cos(a) * (q.r + 0.55), q.drum1 - q.drum0, 0.42); F.P(roundWin, Math.sin(b) * (q.r + 0.12), q.drum0 + 1, Math.cos(b) * (q.r + 0.12), b, 1.25, (q.drum1 - q.drum0) / 4.4, 1); }
    F.teeth(q.r + 0.75, q.drum1, 0.45, 1.6); F.balustrade(q.r + 0.45, q.drum1 + 0.35, 0.9); F.lie(hoop(M.trim, 0.025), 0, q.drum1 + 0.18, 0, q.r + 0.7, 1.2); F.lie(hoop(M.trim, 0.025), 0, q.drum0, 0, q.r + 0.6, 1.2);
    for (let i = 0; i < n; i++) { const a = i / n * TAU; for (let k = 0; k < 9; k++) { const t0 = k / 9 * 1.45, t1 = (k + 1) / 9 * 1.45, p = t => [Math.sin(a) * (q.r + 0.1) * Math.cos(t), q.drum1 + (q.r + 0.1) * q.tall * Math.sin(t), Math.cos(a) * (q.r + 0.1) * Math.cos(t)]; F.span(lead, p(t0), p(t1), 0.1); } }
    const peak = q.drum1 + q.r * q.tall; for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; F.column(Math.sin(a) * 1.75, peak - 0.4, Math.cos(a) * 1.75, 3.6, 0.2); } F.lie(hoop(M.trim, 0.12), 0, peak + 3.25, 0, 1.9); F.P(orb(lead), 0, peak + 3.4, 0, 0, 1.7, 1.1, 1.7);
  });

  // ------------------------------------------------------------ Tate Modern's chimney
  const tm = sites.tate;
  if (tm) site(tm.x, tm.z, 280, 8, K => { const F = frame(K, tm.x, tm.y, tm.z, tm.ry, tone(0x8a5646)), mortar = tone(0xa8735f);
    for (let i = 0; i < 4; i++) { const put = F.face(i * PI / 2); for (const u of [-5.3, -4.4, -1.5, 1.5, 4.4, 5.3]) put(unitBox(M.trim), u, 46, 5.85, 0.42, 92, 0.24);
      for (let y = 1.4; y < 92; y += 1.4) put(unitBox(M.trim), 0, y, 5.77, 11.5, 0.07, 0.06, mortar);
      for (let y = 24.5; y < 86; y += 0.75) for (const u of [-3, 0, 3]) put(unitBox(M.trim), u, y, 5.93, 1.0, 0.16, 0.14);
      for (const v of [86.6, 92.6]) put(city.moulding('cornice'), 0, v, 5.7, 12.4, 1.6, 1);
      for (let u = -6; u <= 6.01; u += 1.5) put(unitBox(alu), u, 96, 6.34, 0.14, 6, 0.1); for (const v of [93.2, 96, 98.9]) put(unitBox(alu), 0, v, 6.35, 12.7, 0.14, 0.1); }
  });

  // ------------------------------------------------------------ the Cenotaph, Piccadilly's fountain and the Trafalgar fountains
  const cn = sites.cenotaph;
  if (cn) site(cn.x, cn.z, 160, 4, K => { const F = frame(K, cn.x, cn.y, cn.z, cn.ry, tone(0xe6dcc4));
    const ring = module('lm_wreath', B => { const t = new THREE.TorusGeometry(0.46, 0.09, 8, 28); add(B, t, wreath); for (let i = 0; i < 34; i++) { const a = i / 34 * TAU, g = new THREE.SphereGeometry(1, 7, 5); g.scale(0.05, 0.13, 0.035); g.rotateZ(a + (i % 2 ? 0.7 : -0.7)); g.translate(Math.cos(a) * (0.46 + (i % 2 ? 0.07 : -0.07)), Math.sin(a) * (0.46 + (i % 2 ? 0.07 : -0.07)), 0.07); add(B, g, wreath); } for (let i = 0; i < 7; i++) { const a = -PI / 2 + (i - 3) * 0.2; add(B, new THREE.SphereGeometry(0.055, 8, 6).translate(Math.cos(a) * 0.47, Math.sin(a) * 0.47, 0.13), poppy); } });
    for (const [a, w, d] of [[0, 3, 2.3], [PI, 3, 2.3], [PI / 2, 4.6, 1.5], [-PI / 2, 4.6, 1.5]]) { const put = F.face(a);
      for (const [v, s, o] of [[1.05, 1.5, 0], [8.25, 1.2, 0], [9.7, 0.8, -0.35]]) put(city.moulding('cornice'), 0, v, d + o, w + 0.4 + o * 1.6, s * 0.7, s * 0.55);
      put(city.moulding('string'), 0, 0.5, d + 0.85, w + 1.9, 1.2, 1.2); for (let k = 0; k < 4; k++) put(ring, (k - 1.5) * w / 4.2, 0.45 + (k % 2) * 0.05, d + 0.95 + (k % 2) * 0.04, 0.72); }
    for (const s of [0, PI]) F.face(s)(ring, 0, 7.2, 2.34, 1.15);
    F.face(0)(ring, 0, 11.0, 0, 1.5);
  });
  const pc = sites.piccadilly;
  if (pc) site(pc.x, pc.z, 170, 6, K => { const F = frame(K, pc.x, pc.y, pc.z, 0, tone(0xcfc6b2));
    const bowl = module('lm_bowl', B => { lathe(B, bronze, 0, 0, 0, [[0.4, 0], [0.55, 0.15], [0.35, 0.3], [1.3, 0.62], [2.05, 0.78], [1.95, 0.9], [1.2, 0.75]], 32); for (let i = 0; i < 24; i++) { const a = i / 24 * TAU; add(B, new THREE.SphereGeometry(0.13, 8, 6).translate(Math.cos(a) * 1.9, 0.78, Math.sin(a) * 1.9), bronze); } });
    F.P(bowl, 0, 2.0, 0, 0, 1.45); F.P(bowl, 0, 3.7, 0, 0, 0.72); F.P(figure(alu, ''), 0, 5.5, 0, 0.5, 0.95); F.P(wings(alu), 0, 6.9, -0.12, 0.5, 0.82); F.P(hoop(alu, 0.045), 0.52, 6.85, 0.4, 1.3, 0.58);
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU, put = F.face(a); put(figure(bronze, ''), 0, 0.8, 3.0, 0.62); put(city.moulding('cornice'), 0, 0.5, 3.9, 3.0, 1, 0.8); for (let k = 1; k < 8; k++) { const t = k / 8; F.P(orb(water), Math.sin(a + 0.4) * (2.9 + t * 1.5), 3.1 + Math.sin(t * PI) * 0.7 - t * 2.4, Math.cos(a + 0.4) * (2.9 + t * 1.5), 0, 0.075); } }
  });
  for (const q of sites.fountains) site(q.x, q.z, 170, 8, K => { const F = frame(K, q.x, q.y, q.z, 0, tone(0xd8d0bd));
    const bowl = module('lm_fbowl', B => { lathe(B, marble, 0, 0, 0, [[0.9, 0], [0.7, 0.2], [1.0, 0.45], [2.4, 0.7], [3.1, 0.92], [3.0, 1.05], [2.2, 0.9]], 36); const g = new THREE.CircleGeometry(2.7, 32); g.rotateX(-PI / 2); g.translate(0, 0.93, 0); add(B, g, water); });
    F.P(bowl, 0, 1.55, 0, 0, 1.05); F.P(bowl, 0, 3.1, 0, 0, 0.42);
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; F.P(figure(bronze, ''), Math.sin(a) * 1.45, 0.1, Math.cos(a) * 1.45, a, 0.95); for (let k = 1; k < 12; k++) { const t = k / 12; F.P(orb(water), Math.sin(a) * (4 - t * 2.6), 0.4 + Math.sin(t * PI) * 2.3 + t * 2.2, Math.cos(a) * (4 - t * 2.6), 0, 0.1 - t * 0.03); } }
    for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; for (let k = 1; k < 7; k++) { const t = k / 7; F.P(orb(water), Math.sin(a) * (3.25 + t * 1.1), 2.5 - t * t * 2.3, Math.cos(a) * (3.25 + t * 1.1), 0, 0.065); } }
  });

  // ------------------------------------------------------------ bridges: moulded edges, arch ribs, pierced parapets, turreted piers
  const panel = () => module('lm_panel', B => { for (const x of [-0.25, 0.25]) { sweep(B, M.trim, [[x - 0.21, 0], ...pointed(0.21, 0.34, 0.24, 5).map(p => [p[0] + x, p[1]]), [x + 0.21, 0]], [[-0.025, -0.05], [-0.025, 0.05], [0.025, 0.05], [0.025, -0.05]], 0); const t = new THREE.TorusGeometry(0.07, 0.016, 5, 12); t.translate(x, 0.36, 0); add(B, t, M.trim); } box(B, M.trim, 0, 0.31, 0, 0.055, 0.64, 0.1); });
  const turretCap = () => module('lm_turret', B => { lathe(B, M.carve, 0, 0, 0, [[0.62, -2.6], [0.9, -2.2], [0.78, -2.05], [0.78, -0.2], [0.95, 0], [0.95, 0.2], [0.8, 0.28], [0.8, 1.35], [0.98, 1.45], [0.98, 1.62], [0.6, 1.8], [0.2, 1.95], [0.24, 2.1], [0.001, 2.3]], 8); });
  const lampHead = () => module('lm_bridgelamp', B => { lathe(B, M.iron, 0, 0, 0, [[0.36, 0], [0.38, 0.14], [0.26, 0.2], [0.28, 0.55], [0.18, 0.66], [0.2, 0.74], [0.12, 0.8]], 8);
    for (const e of [-1, 1]) { const t = new THREE.TorusGeometry(0.22, 0.025, 6, 20, PI * 1.4); t.rotateY(PI / 2); t.translate(0, 2.84, e * 0.25); add(B, t, M.iron); const s = new THREE.TorusGeometry(0.1, 0.018, 5, 14); s.rotateY(PI / 2); s.translate(0, 2.99, e * 0.36); add(B, s, M.iron); }
    for (const [z, y] of [[0, 3.85], [0.52, 3.28], [-0.52, 3.28]]) { lathe(B, M.iron, 0, y - 0.33, z, [[0.001, 0], [0.07, 0.03], [0.1, 0.09], [0.2, 0.12]], 8); lathe(B, gold, 0, y + 0.22, z, [[0.17, 0], [0.19, 0.03], [0.09, 0.1], [0.03, 0.13], [0.05, 0.19], [0.001, 0.27]], 8); for (let i = 0; i < 6; i++) { const g = new THREE.TorusGeometry(0.22, 0.011, 4, 16, PI); g.rotateZ(-PI / 2); g.scale(1, 1.2, 1); g.rotateY(i / 6 * TAU); g.translate(0, y, z); add(B, g, M.iron); } } });
  const cells = new Map(), put = (x, z, kind, item) => { const k = Math.floor(x / 70) + ',' + Math.floor(z / 70); let c = cells.get(k); if (!c) cells.set(k, c = { x: (Math.floor(x / 70) + 0.5) * 70, z: (Math.floor(z / 70) + 0.5) * 70, edges: [], lamps: [] }); c[kind].push(item); };
  for (const e of bridges) put((e.p[0] + e.q[0]) / 2, (e.p[2] + e.q[2]) / 2, 'edges', e);
  for (const l of bridgeLamps) put(l[0], l[2], 'lamps', l);
  for (const c of cells.values()) site(c.x, c.z, 190, 35, K => {
    const m4 = new THREE.Matrix4(), tones = new Map(), toned = (hex, k) => { const key = hex + ':' + k; let t = tones.get(key); if (!t) tones.set(key, t = { trim: new THREE.Color(hex).multiplyScalar(k) }); return t; };
    const bar = (mod, x0, y0, z0, x1, y1, z1, h, d, nx, nz, t) => { m4.makeBasis(V3(x1 - x0, y1 - y0, z1 - z0), V3(0, h, 0), V3(nx * d, 0, nz * d)).setPosition((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); K.matrix(mod, m4, t); };
    const block = unitBox(M.trim);
    for (const e of c.edges) { const { p, q, nx, nz, d0, d1 } = e, len = Math.hypot(q[0] - p[0], q[2] - p[2]); if (len < 0.2) continue; const tx = (q[0] - p[0]) / len, tz = (q[2] - p[2]) / len, light = toned(e.col, 1.18), deep = toned(e.col, 0.72);
      const at = (s, y, out) => [p[0] + (q[0] - p[0]) * s + nx * out, p[1] + (q[1] - p[1]) * s + y, p[2] + (q[2] - p[2]) * s + nz * out];
      const line = (y0, y1, out, h, d, t = light) => { const a = at(0, y0, out), b = at(1, y1, out); bar(block, a[0], a[1], a[2], b[0], b[1], b[2], h, d, nx, nz, t); };
      line(0.1, 0.1, 0.17, 0.16, 0.34); line(-0.08, -0.08, 0.1, 0.2, 0.2, deep);
      for (let s = 0.08; s < 1; s += 0.5 / len) { const a = at(s, -0.24, 0.12); bar(block, a[0] - tx * 0.09, a[1], a[2] - tz * 0.09, a[0] + tx * 0.09, a[1], a[2] + tz * 0.09, 0.16, 0.2, nx, nz, light); }
      if (e.rail) { line(1.2, 1.2, 0.02, 0.14, 0.32); line(0.93, 0.93, 0.05, 0.07, 0.2, deep);
        const n = Math.max(1, Math.round(len / 1.0)); for (let i = 0; i < n; i++) { const a = at(i / n, 0.2, 0.09), b = at((i + 1) / n, 0.2, 0.09); bar(panel(), a[0], a[1], a[2], b[0], b[1], b[2], 1, 1, nx, nz, light); } }
      if (e.over && !e.pier) {   // the arch: a moulded rib along its edge, a second ring inside it and open spandrels above
        line(-d0 + 0.14, -d1 + 0.14, 0.14, 0.3, 0.28); line(-d0 + 0.5, -d1 + 0.5, 0.07, 0.12, 0.14, deep);
        for (let k = 0; k < 3; k++) { const s = (k + 0.5) / 3, deepAt = d0 + (d1 - d0) * s; if (deepAt < 1.35) continue; const a = at(s, -0.18, 0.09), b = at(s, -deepAt + 0.55, 0.09); bar(block, a[0] - tx * 0.065, (a[1] + b[1]) / 2, a[2] - tz * 0.065, a[0] + tx * 0.065, (a[1] + b[1]) / 2, a[2] + tz * 0.065, a[1] - b[1], 0.14, nx, nz, light);
          if (deepAt > 2.1) { const r = Math.min(0.42, (deepAt - 1.3) * 0.3), m = at(s + 0.5 / 3, -0.32 - r, 0.09); m4.makeBasis(V3(tx * r, 0, tz * r), V3(0, r, 0), V3(nx * r, 0, nz * r)).setPosition(m[0], m[1], m[2]); K.matrix(quatre(M.trim), m4, light); } } }
      if (e.pier) { const pierTone = toned(0xd4cec0, 1.0), a = at(0.5, 0, 0.58); m4.makeBasis(V3(tx, 0, tz), V3(0, 1, 0), V3(nx, 0, nz)).setPosition(a[0], a[1], a[2]); K.matrix(turretCap(), m4, pierTone); m4.makeBasis(V3(tx * 0.45, 0, tz * 0.45), V3(0, 0.45, 0), V3(nx * 0.45, 0, nz * 0.45)).setPosition(a[0] + nx * 0.72, a[1] - 1.05, a[2] + nz * 0.72); K.matrix(shield(), m4, pierTone); } }
    for (const [x, y, z, tx, tz] of c.lamps) { m4.makeBasis(V3(tz, 0, -tx), V3(0, 1, 0), V3(tx, 0, tz)).setPosition(x, y, z); K.matrix(lampHead(), m4, {}); }
  });

  return list;
}
