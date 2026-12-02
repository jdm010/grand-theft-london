// ---------- vehicles: Kenney Car Kit (CC0), a London black cab, and a hand-built red double-decker ----------
function recolor(img, fn) { // repaint parts of the kit's colour atlas
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height); for (let i = 0; i < d.data.length; i += 4) { const o = fn(d.data[i], d.data[i + 1], d.data[i + 2]); if (o) { d.data[i] = o[0]; d.data[i + 1] = o[1]; d.data[i + 2] = o[2]; } }
  g.putImageData(d, 0, 0); const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter; return t;
}
const cabAtlas = recolor(A.carAtlas, (r, g, b) => (r > 160 && g > 110 && b < 120 && r - b > 70) ? [24, 24, 28] : null);          // yellow cab -> black cab
const policeAtlas = recolor(A.carAtlas, (r, g, b) => (r < 75 && g < 75 && b < 90 && Math.abs(r - b) < 30) ? [28, 78, 205] : null); // dark panels -> police blue
const LEN = { taxi: 4.6, van: 5.2, delivery: 5.8, truck: 7.2, 'garbage-truck': 7.8, ambulance: 5.8, police: 4.7, 'suv-luxury': 4.9, suv: 4.7 };
const carProtos = {};
function carProto(type) {
  if (carProtos[type]) return carProtos[type];
  const root = A['car:' + type].scene.clone(true);
  const atlas = type === 'taxi' ? cabAtlas : type === 'police' ? policeAtlas : null;
  root.traverse(o => { if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = true; if (atlas && !/wheel/.test(o.name)) { o.material = o.material.clone(); o.material.map = atlas; } });
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root), size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const lenAxis = size.x > size.z ? 'x' : 'z', s = (LEN[type] || 4.5) / Math.max(size.x, size.z);
  const fw = root.getObjectByName('wheel-front-left') || root.getObjectByName('wheel-front-right');
  const front = fw ? fw.getWorldPosition(new THREE.Vector3())[lenAxis] - ctr[lenAxis] : 1;
  root.scale.setScalar(s);
  root.rotation.y = lenAxis === 'x' ? (front > 0 ? -PI / 2 : PI / 2) : (front > 0 ? 0 : PI);
  root.updateMatrixWorld(true); const b2 = new THREE.Box3().setFromObject(root);
  root.position.set(-(b2.min.x + b2.max.x) / 2, -b2.min.y, -(b2.min.z + b2.max.z) / 2);
  const wrap = new THREE.Group(); wrap.add(root);
  return carProtos[type] = { wrap, roof: b2.max.y - b2.min.y };
}
const wheelProto = (() => { const w = A['car:wheel-default'].scene.clone(true); w.traverse(o => { if (o.isMesh) o.castShadow = true; });
  const b = new THREE.Box3().setFromObject(w), s = b.getSize(new THREE.Vector3()); w.scale.setScalar(1.1 / Math.max(s.y, 0.01)); return w; })();
const M = { red: new THREE.MeshBasicMaterial({ color: 0xff2030 }), blue: new THREE.MeshBasicMaterial({ color: 0x2a6bff }), off: new THREE.MeshStandardMaterial({ color: 0x333344 }) };
function makeBus() {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const red = std(0xc8202b, { roughness: 0.4 }), glass = std(0x1f2b33, { roughness: 0.12 }), cream = std(0xefe6cf), dark = std(0x1a1a1a);
  add(body, new RoundedBoxGeometry(2.5, 3.9, 10.4, 3, 0.3), red, 0, 2.55, 0);
  add(body, new THREE.BoxGeometry(2.54, 0.95, 8.9), glass, 0, 2.05, 0.4, false);
  add(body, new THREE.BoxGeometry(2.54, 0.95, 9.6), glass, 0, 3.7, 0, false);
  add(body, new THREE.BoxGeometry(2.2, 1.15, 0.06), glass, 0, 1.95, 5.21, false); add(body, new THREE.BoxGeometry(2.2, 0.95, 0.06), glass, 0, 3.7, 5.21, false);
  add(body, new THREE.BoxGeometry(1.7, 0.32, 0.06), std(0x111111, { emissive: 0xffb300, emissiveIntensity: 0.7 }), 0, 3.0, 5.22, false);
  add(body, new THREE.BoxGeometry(2.52, 0.1, 10.2), cream, 0, 2.86, 0, false);
  add(body, new THREE.BoxGeometry(2.4, 0.3, 10.2), dark, 0, 0.62, 0);
  const wheels = [];
  for (const [x, z] of [[-1.05, 3.4], [1.05, 3.4], [-1.05, -3.3], [1.05, -3.3]]) { const w = wheelProto.clone(true); const h = new THREE.Group(); h.position.set(x, 0.55, z); h.rotation.order = 'YXZ'; if (x < 0) w.rotation.y = PI; h.add(w); g.add(h); wheels.push(h); }
  g.userData.wheels = wheels; return g;
}
const CIV = [['taxi', 4], ['sedan', 3], ['hatchback-sports', 2], ['suv', 2], ['suv-luxury', 1], ['van', 2], ['delivery', 1.2], ['truck', 0.8], ['sedan-sports', 1], ['ambulance', 0.3], ['garbage-truck', 0.3], ['bus', 2.4]];
const CIV_TOTAL = CIV.reduce((a, c) => a + c[1], 0);
function pickType() { let r = rand() * CIV_TOTAL; for (const [t, w] of CIV) { if ((r -= w) <= 0) return t; } return 'sedan'; }
function makeCarMesh(type) {
  let g;
  if (type === 'bus') g = makeBus();
  else { const P = carProto(type); g = P.wrap.clone(true);
    g.userData.wheels = ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'].map(n => g.getObjectByName(n)).filter(Boolean);
    g.userData.wheels.forEach(w => w.rotation.order = 'YXZ');
    if (type === 'police') { const bar = new THREE.Group(), l = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.14, 0.28), M.red), r = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.14, 0.28), M.blue);
      l.position.x = -0.26; r.position.x = 0.26; bar.add(l, r); bar.position.set(0, P.roof + 0.06, -0.2); g.add(bar); g.userData.pips = [l, r]; } }
  scene.add(g); return g;
}

// ---------- people: Kenney Mini Characters (CC0) with their own idle / walk / sprint animations ----------
const PEOPLE = CHAR_TYPES.map(t => { const gl = A['char:' + t], root = gl.scene; root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
  root.updateMatrixWorld(true); const h = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3()).y; return { root, clips: gl.animations, scale: 1.72 / (h || 1.72) }; });
const ANIM = { Idle: 'idle', Walk: 'walk', Run: 'sprint' };
const PLAYER_KIND = 0;
function makePerson(kind) {
  const P = PEOPLE[kind], inner = SkeletonUtils.clone(P.root); inner.scale.setScalar(P.scale);
  const g = new THREE.Group(); g.add(inner);
  const mixer = new THREE.AnimationMixer(inner), act = {};
  for (const [k, n] of Object.entries(ANIM)) { const c = P.clips.find(x => x.name === n); if (c) { act[k] = mixer.clipAction(c); act[k].play(); act[k].setEffectiveWeight(k === 'Idle' ? 1 : 0); act[k].time = rand() * c.duration; } }
  g.userData = { mixer, act, cur: 'Idle' }; scene.add(g); return g;
}
function animPerson(m, speed, dt, far) {
  const u = m.userData, want = speed < 0.2 ? 'Idle' : speed < 4 ? 'Walk' : 'Run';
  if (want !== u.cur && u.act[want]) { for (const n in u.act) u.act[n].setEffectiveWeight(n === want ? 1 : 0); u.cur = want; }
  if (u.act.Walk) u.act.Walk.timeScale = clamp(speed / 1.4, 0.5, 2); if (u.act.Run) u.act.Run.timeScale = clamp(speed / 6, 0.7, 1.4);
  if (!far) u.mixer.update(dt);
}

