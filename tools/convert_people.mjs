// Turns Microsoft Rocketbox characters (MIT) into the game's compact format.
// Usage: node tools/convert_people.mjs <node_modules with three> <download dir> <game dir>
// Writes <game dir>/people.json; tools/people_textures.py makes the matching images.
import fs from 'fs'; import path from 'path';
const [nm, dl, game] = process.argv.slice(2).map(p => path.resolve(p));
const THREE = await import(nm + '/three/build/three.module.js');
const { FBXLoader } = await import(nm + '/three/examples/jsm/loaders/FBXLoader.js');
globalThis.window = globalThis; globalThis.self = globalThis;
THREE.TextureLoader.prototype.load = function () { return new THREE.Texture(); };
console.warn = () => {};
const load = f => { const b = fs.readFileSync(f); return new FBXLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), ''); };
export const PICKS = [['Male_Adult_01', 'm'], ['Male_Adult_05', 'm'], ['Male_Adult_08', 'm'], ['Female_Adult_01', 'f'], ['Female_Adult_07', 'f'], ['Female_Adult_12', 'f'], ['Business_Male_01', 'm'], ['Business_Female_01', 'f']];
// the skeleton the game animates: fingers fold into the hands and the face into the head
const KEEP = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'L_Clavicle', 'L_UpperArm', 'L_Forearm', 'L_Hand', 'R_Clavicle', 'R_UpperArm', 'R_Forearm', 'R_Hand', 'L_Thigh', 'L_Calf', 'L_Foot', 'L_Toe0', 'R_Thigh', 'R_Calf', 'R_Foot', 'R_Toe0'];
// where each part of the packed picture lives: [x, y, w, h] in a 1536 x 1024 sheet
const SHEET = { body: [0, 0, 1024, 1024], head: [1024, 0, 512, 512], opacity: [1024, 512, 512, 512] };
// game space: metres, y up, facing +z
const b64 = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
const people = [];
for (const [name, sex] of PICKS) {
  const o = load(path.join(dl, name, name + '.fbx')); o.updateMatrixWorld(true);
  let mesh; o.traverse(n => { if (n.isSkinnedMesh && !mesh) mesh = n; });
  const bones = mesh.skeleton.bones, byName = {}; o.traverse(n => { if (n.isBone) byName[n.name] = n; });
  const kept = KEEP.map(k => { const b = byName['Bip01_' + k]; if (!b) throw new Error(name + ' lacks ' + k); return b; });
  const keptIndex = b => { for (let q = b; q; q = q.parent) { const i = kept.indexOf(q); if (i >= 0) return i; } return 0; };
  const remap = bones.map(keptIndex);
  const parent = kept.map((b, i) => i === 0 ? -1 : keptIndex(b.parent));
  // bind pose in game space
  const T = new THREE.Matrix4().makeScale(0.01, 0.01, 0.01);
  const bindWorld = kept.map(b => new THREE.Matrix4().copy(mesh.skeleton.boneInverses[bones.indexOf(b)]).invert());
  const joint = bindWorld.map(m => new THREE.Vector3().setFromMatrixPosition(m).applyMatrix4(T));
  const g = mesh.geometry, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight;
  const mats = [].concat(mesh.material).map(m => /body/i.test(m.name) ? 'body' : /head/i.test(m.name) ? 'head' : 'opacity');
  const nmat = new THREE.Matrix3().getNormalMatrix(mesh.bindMatrix);
  const verts = new Map(), pos = [], nrm = [], uv = [], si = [], sw = [], idx = [], v = new THREE.Vector3(); let outside = 0;
  for (const gr of g.groups) { const part = mats[gr.materialIndex], [sx, sy, w, h] = SHEET[part];
    for (let i = gr.start; i < gr.start + gr.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(mesh.bindMatrix).multiplyScalar(0.01); const p = [v.x, v.y, v.z];
      v.fromBufferAttribute(N, i).applyMatrix3(nmat).normalize(); const n = [v.x, v.y, v.z];
      let tu = U.getX(i), tv = U.getY(i); if (tu < -0.01 || tu > 1.01 || tv < -0.01 || tv > 1.01) outside++; tu = Math.min(0.998, Math.max(0.002, tu - Math.floor(tu === 1 ? 0 : tu))); tv = Math.min(0.998, Math.max(0.002, tv - Math.floor(tv === 1 ? 0 : tv)));
      const U2 = (sx + tu * w) / 1536, V2 = 1 - (sy + (1 - tv) * h) / 1024;
      const inf = new Map(); for (let k = 0; k < 4; k++) { const wt = SW.getComponent(i, k); if (wt > 0) { const b = remap[SI.getComponent(i, k)]; inf.set(b, (inf.get(b) || 0) + wt); } }
      const top = [...inf].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((a, q) => a + q[1], 0) || 1; while (top.length < 4) top.push([0, 0]);
      const bi = top.map(q => q[0]), bw = top.map(q => Math.round(q[1] / sum * 255)); bw[0] += 255 - bw.reduce((a, q) => a + q, 0);
      const key = [...p.map(x => x.toFixed(5)), ...n.map(x => x.toFixed(2)), U2.toFixed(4), V2.toFixed(4)].join();
      let at = verts.get(key); if (at === undefined) { at = verts.size; verts.set(key, at); pos.push(...p); nrm.push(...n); uv.push(U2, V2); si.push(...bi); sw.push(...bw); }
      idx.push(at); } }
  // opacity cards (hair, lashes) must come last so the solid body is drawn first
  let minY = 1e9, maxY = -1e9; for (let i = 1; i < pos.length; i += 3) { minY = Math.min(minY, pos[i]); maxY = Math.max(maxY, pos[i]); }
  // ---- movements: world rotation of every bone away from the bind pose, stored relative to its parent
  const clips = {};
  for (const [key, file, fps] of [['idle', 'idle_neutral_01', 12], ['walk', 'walk_neutral', 30], ['run', 'run_neutral', 30]]) {
    const fresh = load(path.join(dl, name, name + '.fbx')); const a = load(path.join(dl, 'anim', `${sex}_${file}.max.fbx`)).animations[0];
    const tracks = a.tracks.filter(t => t.name.endsWith('.quaternion') || t.name === 'Bip01.position'), clip = new THREE.AnimationClip(key, a.duration, tracks);
    const rootT = tracks.find(t => t.name === 'Bip01.position'), nk = rootT.times.length, first = rootT.values.slice(0, 3), last = rootT.values.slice((nk - 1) * 3);
    const travel = Math.hypot(last[0] - first[0], last[2] - first[2]) * 0.01;
    let mx = 0, mz = 0, my = 0; const at = i => { const t = rootT.times[i] / a.duration; return [rootT.values[i * 3] - (first[0] + (last[0] - first[0]) * t), rootT.values[i * 3 + 1], rootT.values[i * 3 + 2] - (first[2] + (last[2] - first[2]) * t)]; };
    for (let i = 0; i < nk; i++) { const q = at(i); mx += q[0] / nk; my += q[1] / nk; mz += q[2] / nk; }
    const mixer = new THREE.AnimationMixer(fresh); mixer.clipAction(clip).play();
    let m2; fresh.traverse(n => { if (n.isSkinnedMesh && !m2) m2 = n; }); const fb = {}; fresh.traverse(n => { if (n.isBone) fb[n.name] = n; });
    const frames = Math.max(8, Math.round(a.duration * fps)), rot = new Int16Array(frames * kept.length * 4), root = new Float32Array(frames * 3);
    const W = kept.map(() => new THREE.Quaternion()), q = new THREE.Quaternion(), qb = new THREE.Quaternion(), tp = new THREE.Vector3(), sc = new THREE.Vector3(), pw = new THREE.Vector3();
    for (let f = 0; f < frames; f++) {
      mixer.setTime(f / frames * a.duration); const t = f / frames * a.duration; let i = 0; while (i < nk - 2 && rootT.times[i + 1] < t) i++; const u = (t - rootT.times[i]) / (rootT.times[i + 1] - rootT.times[i] || 1), A = at(i), B = at(i + 1), r = A.map((x, k) => x + (B[k] - x) * u);
      fb.Bip01.position.set(r[0] - mx, r[1], r[2] - mz); fresh.updateMatrixWorld(true);
      KEEP.forEach((k, j) => { fb['Bip01_' + k].matrixWorld.decompose(tp, q, sc); bindWorld[j].decompose(tp, qb, sc); W[j].copy(q).multiply(qb.invert()); });
      kept.forEach((_, j) => { const L = parent[j] < 0 ? W[j].clone() : W[parent[j]].clone().invert().multiply(W[j]); if (L.w < 0) L.set(-L.x, -L.y, -L.z, -L.w); rot.set([L.x, L.y, L.z, L.w].map(x => Math.round(x * 32767)), (f * kept.length + j) * 4); });
      fb.Bip01_Pelvis.getWorldPosition(pw); root.set([pw.x * 0.01, pw.y * 0.01, pw.z * 0.01], f * 3);
    }
    clips[key] = { frames, dur: a.duration, travel, rot, root };
  }
  // stand every movement on the ground: skin the soles through each frame and take the lowest point
  const sole = []; for (let i = 0; i < pos.length / 3; i++) if (pos[i * 3 + 1] < minY + 0.06) sole.push(i);
  for (const c of Object.values(clips)) { let low = 1e9; const R = kept.map(() => new THREE.Quaternion()), J = kept.map(() => new THREE.Vector3()), v2 = new THREE.Vector3(), acc = new THREE.Vector3();
    for (let f = 0; f < c.frames; f++) {
      kept.forEach((_, j) => { const L = new THREE.Quaternion().fromArray([0, 1, 2, 3].map(k => c.rot[(f * kept.length + j) * 4 + k] / 32767)).normalize(), p = parent[j];
        if (p < 0) { R[j].copy(L); J[j].fromArray(c.root, f * 3); } else { R[j].copy(R[p]).multiply(L); J[j].copy(joint[j]).sub(joint[p]).applyQuaternion(R[p]).add(J[p]); } });
      for (const i of sole) { acc.set(0, 0, 0); for (let k = 0; k < 4; k++) { const w = sw[i * 4 + k] / 255; if (!w) continue; const j = si[i * 4 + k]; v2.fromArray(pos, i * 3).sub(joint[j]).applyQuaternion(R[j]).add(J[j]); acc.addScaledVector(v2, w); } low = Math.min(low, acc.y); } }
    for (let f = 0; f < c.frames; f++) c.root[f * 3 + 1] -= low;
  }
  const Q = new Int16Array(pos.length); for (let i = 0; i < pos.length; i++) Q[i] = Math.round(pos[i] * 10000);
  people.push({ name, sex, height: +(maxY - minY).toFixed(3), parent, joint: joint.flatMap(j => [+j.x.toFixed(5), +(j.y).toFixed(5), +j.z.toFixed(5)]),
    pos: b64(Q), nrm: b64(Int8Array.from(nrm, x => Math.round(x * 127))), uv: b64(Uint16Array.from(uv, x => Math.round(x * 65535))), si: b64(Uint8Array.from(si)), sw: b64(Uint8Array.from(sw)), idx: b64(Uint16Array.from(idx)),
    clips: Object.fromEntries(Object.entries(clips).map(([k, c]) => [k, { frames: c.frames, dur: +c.dur.toFixed(4), travel: +c.travel.toFixed(3), rot: b64(c.rot), root: b64(c.root) }])) });
  console.log(name, 'verts', verts.size, 'tris', idx.length / 3, 'height', (maxY - minY).toFixed(2), 'foot', minY.toFixed(3), 'uv outside', outside, 'parts', mats.join(), Object.entries(clips).map(([k, c]) => `${k} ${c.frames}f ${c.dur.toFixed(2)}s ${c.travel.toFixed(2)}m`).join(' '));
}
fs.writeFileSync(path.join(game, 'people.json'), JSON.stringify({ credit: 'Microsoft Rocketbox avatars, MIT licence, Copyright (c) 2020 Microsoft', bones: KEEP, people }));
console.log('people.json', (fs.statSync(path.join(game, 'people.json')).size / 1e6).toFixed(2), 'MB');
