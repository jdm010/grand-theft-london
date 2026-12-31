// Lifelike people: Microsoft Rocketbox avatars (MIT licence), converted by tools/convert_people.mjs.
import { shrink } from './shrink.js';
import * as THREE from 'three';
import { loadImage as getImage } from './retry.js';

const PI = Math.PI, TAU = PI * 2;
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const typed = (s, T) => new T(bytes(s).buffer);

export async function loadPeople(getJSON, max = 0) {
  try {
    const D = window.PEOPLE_DATA || await getJSON('people.json');
    D.images = await Promise.all(D.people.map((p, i) => Promise.all(D.tex ? D.tex[i].map(getImage) : [getImage(`people/${i}.webp`), getImage(`people/${i}_n.jpg`)])));
    if (max) D.images = D.images.map(pair => pair.map(i => shrink(i, max)));
    return D;
  } catch (e) { console.error('people models unavailable, using the simple ones', e); return null; }
}

export function createPeopleKit(D, uNight = { value: 0 }, uWet = { value: 0 }) {
  const N = D.bones.length, at = Object.fromEntries(D.bones.map((n, i) => [n, i]));
  const kinds = D.people.map((p, k) => {
    const q = typed(p.pos, Int16Array), pos = new Float32Array(q.length); for (let i = 0; i < q.length; i++) pos[i] = q[i] / 10000;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(typed(p.nrm, Int8Array), 3, true));
    geo.setAttribute('uv', new THREE.BufferAttribute(typed(p.uv, Uint16Array), 2, true));
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(bytes(p.si), 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(bytes(p.sw), 4, true));
    geo.setIndex(new THREE.BufferAttribute(typed(p.idx, Uint16Array), 1));
    geo.userData.keep = true;
    const tex = (img, srgb) => { const t = new THREE.Texture(img); t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; };
    const mat = new THREE.MeshStandardMaterial({ map: tex(D.images[k][0], true), normalMap: tex(D.images[k][1]), roughness: 0.74, metalness: 0, alphaTest: 0.42, side: THREE.DoubleSide });
    // black cloth keeps some shape in shade, and street light catches the edge of everyone after dark
    mat.onBeforeCompile = sh => { sh.uniforms.uNight = uNight; sh.uniforms.uWet = uWet; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight, uWet;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb += vec3(0.020, 0.021, 0.026) * (1.0 + uNight);\ndiffuseColor.rgb *= 1.0 - 0.22 * uWet;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.30, uWet * 0.85);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n{ float rim = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 2.6); totalEmissiveRadiance += (diffuseColor.rgb * vec3(0.20, 0.19, 0.21) + rim * smoothstep(-0.4, 0.8, normal.y + 0.3) * vec3(0.115, 0.105, 0.105)) * uNight; totalEmissiveRadiance += vec3(0.15, 0.17, 0.20) * smoothstep(0.35, 0.95, (vec4(normal, 0.0) * viewMatrix).y) * uWet * (1.0 - 0.6 * smoothstep(0.5, 1.0, uNight)); }'); };
    const joint = Array.from({ length: N }, (_, j) => new THREE.Vector3().fromArray(p.joint, j * 3));
    const clips = {}; for (const [name, c] of Object.entries(p.clips)) clips[name] = { frames: c.frames, dur: c.dur, travel: c.travel, rot: typed(c.rot, Int16Array), root: typed(c.root, Float32Array) };
    return { geo, mat, joint, parent: p.parent, clips, female: p.sex === 'f' };
  });

  // scratch space for one skeleton
  const A = new Float32Array(N * 4), B = new Float32Array(N * 4), rootA = new THREE.Vector3(), rootB = new THREE.Vector3(), tmpR = new THREE.Vector3();
  const R = Array.from({ length: N }, () => new THREE.Quaternion()), P = Array.from({ length: N }, () => new THREE.Vector3()), L = new THREE.Quaternion(), v = new THREE.Vector3();
  const nlerp = (a, ai, b, bi, t, out, oi) => { const d = a[ai] * b[bi] + a[ai + 1] * b[bi + 1] + a[ai + 2] * b[bi + 2] + a[ai + 3] * b[bi + 3], s = d < 0 ? -t : t; let x = a[ai] * (1 - t) + b[bi] * s, y = a[ai + 1] * (1 - t) + b[bi + 1] * s, z = a[ai + 2] * (1 - t) + b[bi + 2] * s, w = a[ai + 3] * (1 - t) + b[bi + 3] * s; const l = Math.hypot(x, y, z, w) || 1; out[oi] = x / l; out[oi + 1] = y / l; out[oi + 2] = z / l; out[oi + 3] = w / l; };
  // one moment of a clip: f is how far through it, 0..1
  function sample(c, f, out, root) {
    const x = (f - Math.floor(f)) * c.frames, i = Math.floor(x) % c.frames, j = (i + 1) % c.frames, t = x - Math.floor(x);
    for (let b = 0; b < N; b++) nlerp(c.rot, (i * N + b) * 4, c.rot, (j * N + b) * 4, t, out, b * 4);
    root.fromArray(c.root, i * 3).lerp(tmpR.fromArray(c.root, j * 3), t);
  }
  const mixInto = (t) => { for (let b = 0; b < N; b++) nlerp(A, b * 4, B, b * 4, t, A, b * 4); rootA.lerp(rootB, t); };
  // walk down the skeleton from the hips; `turn` can force a bone's direction in the character's own space
  function solve(kind, turn) {
    const { joint, parent } = kind;
    for (let b = 0; b < N; b++) { const p = parent[b]; L.fromArray(A, b * 4);
      if (p < 0) { R[b].copy(L); P[b].copy(rootA); } else { R[b].copy(R[p]).multiply(L); P[b].copy(joint[b]).sub(joint[p]).applyQuaternion(R[p]).add(P[p]); }
      if (turn && turn[b]) R[b].copy(turn[b](R[b])); }
  }

  const sphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.5);
  function make(k, tall) {
    const kind = kinds[k], bones = kind.joint.map(() => new THREE.Bone()), mesh = new THREE.SkinnedMesh(kind.geo, kind.mat);
    for (const b of bones) mesh.add(b);
    mesh.bind(new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4())), new THREE.Matrix4());
    mesh.boundingSphere = sphere; mesh.castShadow = mesh.receiveShadow = true;
    const inner = new THREE.Group(); inner.add(mesh); inner.scale.setScalar(tall);
    const g = new THREE.Group(); g.add(inner);
    g.userData = { real: kind, bones, tall, phase: Math.random() * TAU, blend: 0, run: 0, idle: Math.random() * 30 };
    return g;
  }
  function animate(m, speed, dt) {
    const u = m.userData, kind = u.real, C = kind.clips, k = Math.min(1, dt * 7);
    u.blend += ((speed > 0.2 ? 1 : 0) - u.blend) * k; u.run += (Math.max(0, Math.min(1, (speed - 2.4) / 2.5)) - u.run) * k; u.idle += dt;
    // one turn of phase is one full stride, so the feet keep pace with the ground
    const stride = (C.walk.travel + (C.run.travel * 1.3 - C.walk.travel) * u.run) * u.tall;
    if (speed > 0.2) u.phase += dt * speed / stride * TAU;
    const f = u.phase / TAU;
    sample(C.idle, u.idle / C.idle.dur, A, rootA);
    if (u.blend > 0.004) {
      const keep = A.slice(), kr = rootA.clone();
      sample(C.walk, f, A, rootA); if (u.run > 0.004) { sample(C.run, f, B, rootB); mixInto(u.run); }
      B.set(A); rootB.copy(rootA); A.set(keep); rootA.copy(kr); mixInto(u.blend);
    }
    // an open umbrella needs a hand under it
    let turn = u.brolly && u.brolly.visible ? (kind.holding || (kind.holding = arm(kind, 1, [0.04, -1, 0.14], [-0.3, 0.4, 0.8]))) : null;
    if (u.act) turn = { ...turn, ...swing(kind, u.act) };
    // afloat: a front crawl, arms turning over one after the other and the legs kicking
    if (u.swim) { u.stroke = (u.stroke || 0) + dt * (2.2 + speed * 1.1); turn = {};
      for (const side of [1, -1]) { const a = u.stroke + (side > 0 ? 0 : Math.PI), over = Math.max(0, -Math.sin(a)), b = a + 0.15 + over * 0.95; Object.assign(turn, arm(kind, side, [0.2, Math.cos(a), Math.sin(a)], [0.1, Math.cos(b), Math.sin(b)]));
        const S = side > 0 ? 'L' : 'R', kick = Math.sin(u.stroke * 2.4 + (side > 0 ? 0 : Math.PI)) * 0.24; turn[at[S + '_Thigh']] = aim(kind, at[S + '_Thigh'], at[S + '_Calf'], [Math.sign(kind.joint[at[S + '_Thigh']].x) * 0.05, -1, kick]); turn[at[S + '_Calf']] = aim(kind, at[S + '_Calf'], at[S + '_Foot'], [0, -1, kick - 0.22]); } }
    solve(kind, turn);
    for (let b = 0; b < N; b++) { const bone = u.bones[b]; bone.quaternion.copy(R[b]); bone.position.copy(kind.joint[b]).applyQuaternion(R[b]).negate().add(P[b]); }
  }

  // the right arm through a punch, a swing of the bat or a shot
  const between = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  function swing(kind, act) {
    const f = Math.min(1, act.t / act.len);
    if (act.kind === 'punch') { const k = Math.sin(Math.PI * f); return arm(kind, -1, between([0.3, -1, -0.15], [0.02, -0.1, 1], k), between([-0.15, 0.45, 0.9], [-0.12, 0.02, 1], k)); }
    if (act.kind === 'bat') { const back = [[0.75, 0.45, -0.35], [0.25, 0.9, -0.45]], low = [[-0.3, -0.35, 0.9], [-0.75, -0.2, 0.65]], rest = [[0.25, -1, 0.05], [0.05, -0.6, 0.8]];
      const [a, b, t] = f < 0.3 ? [rest, back, f / 0.3] : f < 0.62 ? [back, low, (f - 0.3) / 0.32] : [low, rest, (f - 0.62) / 0.38]; return arm(kind, -1, between(a[0], b[0], t), between(a[1], b[1], t)); }
    const kick = Math.max(0, 1 - f * 2.4); return arm(kind, -1, [-0.1, -0.06 + kick * 0.12, 1], [-0.14, 0.02 + kick * 0.35, 1]);
  }
  // something carried in the right hand, built pointing down the forearm
  function hold(m, thing) {
    const u = m.userData, kind = u.real, h = at.R_Hand, f = at.R_Forearm;
    thing.position.copy(kind.joint[h]); thing.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), kind.joint[h].clone().sub(kind.joint[f]).normalize()); u.bones[h].add(thing);
  }

  // people who stay put: one frame of standing, re-posed, then baked into a still shape shared by everyone alike
  const aim = (kind, bone, child, dir) => { const from = v.copy(kind.joint[child]).sub(kind.joint[bone]).normalize().clone(), q = new THREE.Quaternion().setFromUnitVectors(from, new THREE.Vector3(...dir).normalize()); return () => q; };
  const arm = (kind, side, upper, fore) => { const S = side > 0 ? 'L' : 'R', s = Math.sign(kind.joint[at[S + '_UpperArm']].x) || side;
    return { [at[S + '_UpperArm']]: aim(kind, at[S + '_UpperArm'], at[S + '_Forearm'], [upper[0] * s, upper[1], upper[2]]), [at[S + '_Forearm']]: aim(kind, at[S + '_Forearm'], at[S + '_Hand'], [fore[0] * s, fore[1], fore[2]]) }; };
  const legs = kind => { const t = {}; for (const S of ['L', 'R']) { const s = Math.sign(kind.joint[at[S + '_Thigh']].x); t[at[S + '_Thigh']] = aim(kind, at[S + '_Thigh'], at[S + '_Calf'], [s * 0.05, -0.1, 1]); t[at[S + '_Calf']] = aim(kind, at[S + '_Calf'], at[S + '_Foot'], [0, -1, 0.06]); const flat = new THREE.Quaternion(); t[at[S + '_Foot']] = () => flat; t[at[S + '_Toe0']] = () => flat; } return t; };
  const POSES = {
    wait: () => null,
    look: kind => arm(kind, -1, [0.12, -1, 0.12], [-0.5, 0.15, 0.85]),
    sit: kind => ({ ...legs(kind), ...arm(kind, 1, [0.14, -1, 0.12], [-0.18, -0.38, 0.9]), ...arm(kind, -1, [0.14, -1, 0.12], [-0.18, -0.38, 0.9]) }),
    sip: kind => ({ ...legs(kind), ...arm(kind, 1, [0.14, -1, 0.12], [-0.18, -0.38, 0.9]), ...arm(kind, -1, [0.18, -0.7, 0.65], [-0.5, 0.75, 0.3]) }),
    behind: kind => ({ ...arm(kind, 1, [0.14, -1, -0.22], [-0.65, -0.55, -0.35]), ...arm(kind, -1, [0.14, -1, -0.22], [-0.65, -0.55, -0.35]) })
  };
  const cache = new Map(), M = Array.from({ length: N }, () => new THREE.Matrix4()), one = new THREE.Vector3(1, 1, 1), shift = new THREE.Vector3();
  function still(k, pose) {
    const key = k + pose; let geo = cache.get(key); if (geo) return geo;
    const kind = kinds[k], sitting = pose === 'sit' || pose === 'sip';
    sample(kind.clips.idle, (pose.length * 0.137 + k * 0.211) % 1, A, rootA); if (sitting) rootA.set(0, 0.6, -0.02);
    solve(kind, (POSES[pose] || POSES.wait)(kind));
    for (let b = 0; b < N; b++) M[b].compose(shift.copy(kind.joint[b]).applyQuaternion(R[b]).negate().add(P[b]), R[b], one);
    const src = kind.geo, p = src.attributes.position, n = src.attributes.normal, si = src.attributes.skinIndex, sw = src.attributes.skinWeight, count = p.count, op = new Float32Array(count * 3), on = new Float32Array(count * 3), a = new THREE.Vector3(), c = new THREE.Vector3(), sum = new THREE.Vector3(), ns = new THREE.Vector3();
    for (let i = 0; i < count; i++) { sum.set(0, 0, 0); ns.set(0, 0, 0);
      for (let j = 0; j < 4; j++) { const w = sw.getComponent(i, j); if (!w) continue; const b = si.getComponent(i, j); sum.addScaledVector(a.fromBufferAttribute(p, i).applyMatrix4(M[b]), w); ns.addScaledVector(c.fromBufferAttribute(n, i).applyQuaternion(R[b]), w); }
      sum.toArray(op, i * 3); ns.normalize().toArray(on, i * 3); }
    geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(op, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(on, 3)); geo.setAttribute('uv', src.attributes.uv); geo.setIndex(src.index); geo.computeBoundingSphere(); geo.userData.keep = true; cache.set(key, geo); return geo;
  }
  function place(k, pose, x, y, z, h, tall) { const m = new THREE.Mesh(still(k, pose), kinds[k].mat); m.position.set(x, y, z); m.rotation.y = h; m.scale.setScalar(tall); m.castShadow = m.receiveShadow = true; return m; }

  return { count: kinds.length, make, animate, place, hold };
}
