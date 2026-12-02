// ---------- stylised London facades ----------
// Window grids are drawn in the shader from world position: punched sash windows with white frames on
// stone/brick/stucco, ribbon glazing on modern blocks, tall pointed gothic windows on Parliament and the Abbey.
// Per-vertex attributes: color = wall colour, aTop = this tier's top height (for cornices), aSeed = per building.
const facadeUniforms = { uNight: { value: 0 } };
function facadeMaterial(style) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.85, metalness: 0 });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, facadeUniforms, { uStyle: { value: style } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aTop; attribute float aSeed; varying vec3 vWPos; varying vec3 vWNrm; varying float vTop; varying float vSeed;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal); vTop = aTop; vSeed = aSeed;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWPos; varying vec3 vWNrm; varying float vTop; varying float vSeed; uniform float uStyle, uNight;
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float gWin = 0.0; float gLit = 0.0;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 N = normalize(vWNrm); float wall = step(abs(N.y), 0.4);
  vec3 T = normalize(vec3(N.z, 0.0, -N.x));
  float u = dot(vWPos, T), y = vWPos.y;
  vec3 wallC = diffuseColor.rgb;
  vec2 cellS = uStyle < 0.5 ? vec2(3.3, 3.5) : uStyle < 1.5 ? vec2(1.6, 3.6) : vec2(2.4, 7.0);
  vec2 cell = vec2(u / cellS.x, (y - 0.4) / cellS.y), id = floor(cell), f = fract(cell);
  vec2 fw = fwidth(cell); float aa = smoothstep(0.12, 0.45, max(fw.x, fw.y));
  float ground = step(y, 4.2) * step(uStyle, 0.5);
  float win = 0.0, frame = 0.0;
  if (uStyle < 0.5) {          // classic: sash windows, white frames, shopfronts at street level
    vec2 lo = ground > 0.5 ? vec2(0.08, 0.05) : vec2(0.3, 0.3), hi = ground > 0.5 ? vec2(0.92, 0.82) : vec2(0.7, 0.86);
    float inner = step(lo.x, f.x) * step(f.x, hi.x) * step(lo.y, f.y) * step(f.y, hi.y);
    float outer = step(lo.x - 0.045, f.x) * step(f.x, hi.x + 0.045) * step(lo.y - 0.04, f.y) * step(f.y, hi.y + 0.03);
    win = inner; frame = (outer - inner);
    float bar = step(abs(f.y - (lo.y + hi.y) * 0.5), 0.012) * inner * (1.0 - ground);   // sash bar
    frame = max(frame, bar);
  } else if (uStyle < 1.5) {   // modern: continuous ribbon glazing with thin mullions
    float band = step(0.28, f.y) * step(f.y, 0.92);
    float mull = step(0.94, f.x);
    win = band * (1.0 - mull); frame = band * mull;
  } else {                      // gothic: tall pointed windows between buttress ribs
    float px = abs(f.x - 0.5);
    float arch = f.y < 0.78 ? 1.0 : step(px, 0.16 * (1.0 - (f.y - 0.78) / 0.14));
    win = step(px, 0.16) * step(0.12, f.y) * step(f.y, 0.92) * arch;
    float rib = step(0.94, f.x) + step(f.x, 0.06);
    wallC *= 1.0 - rib * 0.12;
    wallC *= 0.96 + 0.08 * step(0.5, fract(y * 0.5));   // stone courses
  }
  win *= wall; frame *= wall;
  // cornice: a pale band and a dark shadow line just under each roofline
  float dTop = vTop - y;
  float cornice = wall * step(dTop, 0.9) * step(0.0, dTop);
  float shade = wall * step(0.9, dTop) * step(dTop, 1.15);
  // shopfront fascia: a painted band above ground-floor windows, colour picked per building
  float fascia = ground * wall * step(3.45, y) * step(y, 4.05);
  vec3 fasciaC = h21(vec2(vSeed, 3.0)) < 0.33 ? vec3(0.08, 0.16, 0.28) : h21(vec2(vSeed, 4.0)) < 0.5 ? vec3(0.12, 0.25, 0.16) : vec3(0.35, 0.07, 0.08);
  float r = h21(id + vSeed);
  gLit = step(0.62, h21(id * 1.7 + vSeed)) ;
  vec3 glass = mix(vec3(0.16, 0.24, 0.30), vec3(0.26, 0.36, 0.42), r);
  if (uStyle > 0.5 && uStyle < 1.5) glass = mix(vec3(0.30, 0.45, 0.52), vec3(0.42, 0.56, 0.62), r);
  vec3 c = wallC;
  c = mix(c, vec3(0.95, 0.94, 0.9), frame * (1.0 - aa));
  c = mix(c, glass, win * (1.0 - aa * 0.6));
  c = mix(c, wallC * 0.82 + glass * 0.18, aa * 0.35 * wall);
  c = mix(c, min(wallC * 1.12, vec3(1.0)), cornice); c *= 1.0 - shade * 0.35;
  c = mix(c, fasciaC, fascia);
  gWin = win * (1.0 - aa * 0.5);
  diffuseColor.rgb = c;
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.12, gWin);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.82, 0.55) * gWin * gLit * uNight * 1.1;');
  };
  return m;
}
const PAL = {
  classic: ['#ece5d3', '#f2ecdd', '#f5f2ea', '#c9a87a', '#b85c44', '#d2d0c9', '#ddc9a0', '#e8dcc2', '#a8533f', '#cdb38a'],
  modern: ['#dde1e3', '#eef0f0', '#cfc9be', '#c4ccd1', '#e3ded4'],
  gothic: ['#d9c495', '#d3bd8c'],
};
const isGothic = b => /Palace of Westminster|Westminster Abbey|Houses of Parliament|Victoria Tower|Westminster Hall|St Margaret/.test(b.n);
(function buildCity() {
  const acc = new Map(), CH = 250;
  const col = new THREE.Color();
  let seed = 0;
  for (const b of buildings) {
    if (b.hand) continue;
    const style = isGothic(b) ? 2 : (b.h >= 40 || (b.h >= 24 && rand() < 0.35)) ? 1 : 0;
    const key = style + '_' + Math.floor((b.bb[0] + b.bb[2]) / 2 / CH) + '_' + Math.floor((b.bb[1] + b.bb[3]) / 2 / CH);
    let A2 = acc.get(key); if (!A2) acc.set(key, A2 = { style, p: [], c: [], t: [], s: [], rp: [] });
    col.set(pick(style === 2 ? PAL.gothic : style === 1 ? PAL.modern : PAL.classic)); seed = (seed + 1) % 997;
    for (const [poly, y0, y1] of (b.prisms || [[b.p, 0, b.h]])) {
      if (y1 - y0 < 0.3) continue;
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(poly.map(q => new THREE.Vector2(q[0], -q[1]))), { depth: y1 - y0, bevelEnabled: false });
      g.rotateX(-PI / 2); g.translate(0, y0, 0);
      const pos = g.attributes.position.array;
      for (const gr of g.groups) for (let i = gr.start; i < gr.start + gr.count; i++) {
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        if (gr.materialIndex === 0) { if (y > y0 + 0.05) A2.rp.push(x, y, z); }
        else { A2.p.push(x, y, z); A2.c.push(col.r, col.g, col.b); A2.t.push(y1); A2.s.push(seed); }
      }
      g.dispose();
    }
  }
  const mats = [0, 1, 2].map(s => facadeMaterial(s));
  const roofMats = [new THREE.MeshStandardMaterial({ color: 0x6b747b, roughness: 0.9 }), new THREE.MeshStandardMaterial({ color: 0xb7b8b2, roughness: 0.9 }), new THREE.MeshStandardMaterial({ color: 0x6f7880, roughness: 0.85 })];
  acc.forEach(A2 => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(A2.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(A2.c, 3));
    g.setAttribute('aTop', new THREE.Float32BufferAttribute(A2.t, 1)); g.setAttribute('aSeed', new THREE.Float32BufferAttribute(A2.s, 1));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mats[A2.style]); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(A2.rp, 3)); rg.computeVertexNormals();
    const roof = new THREE.Mesh(rg, roofMats[A2.style]); roof.castShadow = roof.receiveShadow = true; scene.add(roof);
  });
})();

// ---------- hand-built landmarks ----------
const std = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.8 }, o));
const M_STONE = std(0xdcc897), M_STONE2 = std(0xc9b47f), M_SLATE = std(0x3f4a52, { roughness: 0.6 }), M_GOLD = std(0xd8b04a, { metalness: 0.9, roughness: 0.3 }), M_WHITE = std(0xf4f2ec), M_BRONZE = std(0x3a3b33, { metalness: 0.5, roughness: 0.5 }), M_GRANITE = std(0xa7a49c);
function add(parent, geo, mat, x, y, z, sh = true) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = sh; m.receiveShadow = true; parent.add(m); return m; }
const clockTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#f6f1df'; g.beginPath(); g.arc(128, 128, 124, 0, TAU); g.fill(); g.strokeStyle = '#1d1d1d'; g.lineWidth = 10; g.stroke();
  g.fillStyle = '#1d1d1d'; for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; g.save(); g.translate(128 + Math.sin(a) * 100, 128 - Math.cos(a) * 100); g.rotate(a); g.fillRect(-3, -12, 6, 24); g.restore(); }
  const hand = (a, l, w) => { g.save(); g.translate(128, 128); g.rotate(a); g.fillRect(-w / 2, -l, w, l); g.restore(); };
  hand(TAU * (10 / 12), 62, 9); hand(TAU * (10 / 60), 92, 6); g.beginPath(); g.arc(128, 128, 8, 0, TAU); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const footprintAngle = b => { if (!b) return 0; let best = 0, ang = 0; const p = b.p; for (let i = 0; i < p.length; i++) { const a = p[i], q = p[(i + 1) % p.length], l = Math.hypot(q[0] - a[0], q[1] - a[1]); if (l > best) { best = l; ang = Math.atan2(q[1] - a[1], q[0] - a[0]); } } return ang; };
const LANDMARK_NAMES = [];
(function bigBen() {
  const b = buildings.find(q => q.n === 'Elizabeth Tower'), p = LM['Elizabeth Tower'] || LM['Big Ben']; if (!p) return;
  const g = new THREE.Group(); g.position.set(p.x, 0, p.z); g.rotation.y = -footprintAngle(b);
  const shaft = add(g, new THREE.BoxGeometry(12, 56, 12), facadeMaterial(2), 0, 28, 0);
  const sg = shaft.geometry, n = sg.attributes.position.count; sg.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n).fill(0).flatMap(() => [0.85, 0.77, 0.58]), 3));
  sg.setAttribute('aTop', new THREE.Float32BufferAttribute(new Array(n).fill(56), 1)); sg.setAttribute('aSeed', new THREE.Float32BufferAttribute(new Array(n).fill(7), 1));
  add(g, new THREE.BoxGeometry(13.4, 1.2, 13.4), M_STONE2, 0, 56.4, 0);
  add(g, new THREE.BoxGeometry(14, 15, 14), M_STONE, 0, 64, 0);
  const faceMat = new THREE.MeshStandardMaterial({ map: clockTex, roughness: 0.5, emissive: 0xfff3d0, emissiveMap: clockTex, emissiveIntensity: 0 });
  faceMat.userData.nightGlow = 0.9;
  for (let i = 0; i < 4; i++) { const f = new THREE.Mesh(new THREE.CircleGeometry(5.2, 40), faceMat); const a = i * PI / 2; f.position.set(Math.sin(a) * 7.05, 64.5, Math.cos(a) * 7.05); f.rotation.y = a; g.add(f);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(5.4, 0.35, 8, 40), M_GOLD); ring.position.copy(f.position); ring.rotation.y = a; g.add(ring); }
  add(g, new THREE.BoxGeometry(14.6, 1, 14.6), M_GOLD, 0, 71.8, 0);
  add(g, new THREE.BoxGeometry(11, 7, 11), M_STONE, 0, 75.5, 0);
  for (const [x, z] of [[-5.5, -5.5], [5.5, -5.5], [-5.5, 5.5], [5.5, 5.5]]) add(g, new THREE.ConeGeometry(0.9, 6, 4), M_SLATE, x, 82, z);
  const spire = add(g, new THREE.ConeGeometry(7.6, 13, 4), M_SLATE, 0, 85.5, 0); spire.rotation.y = PI / 4;
  add(g, new THREE.BoxGeometry(2.6, 3, 2.6), M_GOLD, 0, 93.2, 0);
  add(g, new THREE.ConeGeometry(0.9, 4, 8), M_GOLD, 0, 96.6, 0);
  scene.add(g); LANDMARK_NAMES.push('Big Ben');
})();
let eyeWheel = null, eyePods = [];
(function londonEye() {
  const p = LM['London Eye']; if (!p) return;
  const R = 60, H = 69, g = new THREE.Group(); g.position.set(p.x + 30, 0, p.z); g.rotation.y = PI / 2 - 0.25;
  const wheel = new THREE.Group(); wheel.position.y = H; g.add(wheel);
  const white = std(0xf2f4f5, { roughness: 0.4, metalness: 0.3 });
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(R, 0.9, 8, 96), white));
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(R - 4, 0.45, 6, 96), white));
  for (let i = 0; i < 32; i++) { const a = i / 32 * TAU; const s = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, R, 4), white); s.position.set(Math.cos(a) * R / 2, Math.sin(a) * R / 2, 0); s.rotation.z = a + PI / 2; wheel.add(s); }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 6, 16), white); hub.rotation.x = PI / 2; wheel.add(hub);
  const podGeo = new THREE.CapsuleGeometry(1.5, 4.6, 4, 12), podMat = new THREE.MeshStandardMaterial({ color: 0xdfeef4, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.85 });
  for (let i = 0; i < 32; i++) { const a = i / 32 * TAU, pod = new THREE.Mesh(podGeo, podMat); pod.rotation.z = PI / 2; const holder = new THREE.Group(); holder.position.set(Math.cos(a) * (R + 2.5), Math.sin(a) * (R + 2.5), 0); holder.add(pod); wheel.add(holder); eyePods.push(holder); }
  for (const s of [-1, 1]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.6, H * 1.25, 10), white); leg.position.set(0, H / 2, s * 7); leg.position.x = -H * 0.32; leg.rotation.z = -0.62; leg.castShadow = true; g.add(leg); }
  wheel.traverse(o => { if (o.isMesh) o.castShadow = true; });
  scene.add(g); eyeWheel = wheel; LANDMARK_NAMES.push('London Eye');
})();
(function nelson() {
  const p = LM["Nelson's Column"]; if (!p) return;
  const g = new THREE.Group(); g.position.set(p.x, 0, p.z);
  add(g, new THREE.BoxGeometry(15, 1.2, 15), M_GRANITE, 0, 0.6, 0); add(g, new THREE.BoxGeometry(11, 1.2, 11), M_GRANITE, 0, 1.8, 0);
  add(g, new THREE.BoxGeometry(6, 8, 6), M_GRANITE, 0, 6.4, 0);
  add(g, new THREE.CylinderGeometry(1.25, 1.45, 36, 20), M_GRANITE, 0, 28.4, 0);
  add(g, new THREE.BoxGeometry(3.6, 2.2, 3.6), M_BRONZE, 0, 47.5, 0);
  add(g, new THREE.CapsuleGeometry(0.55, 1.6, 4, 8), M_BRONZE, 0, 50, 0); add(g, new THREE.SphereGeometry(0.42, 10, 8), M_BRONZE, 0, 51.6, 0);
  for (const [x, z, a] of [[6.5, 0, -PI / 2], [-6.5, 0, PI / 2], [0, 6.5, PI], [0, -6.5, 0]]) {   // the four lions, as chunky bronze shapes
    const lion = new THREE.Group(); lion.position.set(x, 2.4, z); lion.rotation.y = a; g.add(lion);
    add(lion, new RoundedBoxGeometry(1.8, 1.2, 3.6, 2, 0.4), M_BRONZE, 0, 0.6, 0); add(lion, new RoundedBoxGeometry(1.6, 1.6, 1.4, 2, 0.5), M_BRONZE, 0, 1.4, 1.6); }
  scene.add(g); LANDMARK_NAMES.push("Nelson's Column");
})();
(function victoriaMemorial() {
  const p = LM['Victoria Memorial']; if (!p) return;
  const g = new THREE.Group(); g.position.set(p.x, 0, p.z);
  add(g, new THREE.CylinderGeometry(14, 15, 1.2, 40), M_WHITE, 0, 0.6, 0); add(g, new THREE.CylinderGeometry(10, 11, 1.4, 32), M_WHITE, 0, 1.9, 0);
  add(g, new THREE.BoxGeometry(7, 9, 7), M_WHITE, 0, 7, 0); add(g, new THREE.BoxGeometry(4.2, 5, 4.2), M_WHITE, 0, 14, 0);
  add(g, new THREE.ConeGeometry(1.1, 4, 10), M_GOLD, 0, 18.5, 0); add(g, new THREE.SphereGeometry(0.7, 12, 8), M_GOLD, 0, 20.8, 0);
  for (const s of [-1, 1]) { const w = add(g, new THREE.BoxGeometry(3.2, 0.25, 1), M_GOLD, s * 1.4, 19.6, 0); w.rotation.z = s * 0.5; }
  scene.add(g); LANDMARK_NAMES.push('Victoria Memorial');
})();

