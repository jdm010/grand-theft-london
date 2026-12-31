// Detail levels for small repeated pieces (railings, balusters, window mouldings...): beyond a set distance they are drawn
// with a thinned copy of their shape. The copy reuses the original corners and only lists fewer triangles between them.
// Pieces that would cover only a pixel or two are not drawn at all: they cost as much as near ones and only add shimmer.
// The original mesh is left as it was; while it is thinned it draws nothing itself, and its children draw in its place.
import * as THREE from 'three';

// merge corners that fall in the same cell of a coarse grid over the shape (keeping differently facing sides apart)
function thin(g, cells) {
  const pos = g.attributes.position, nor = g.attributes.normal, bb = g.boundingBox, lo = [bb.min.x, bb.min.y, bb.min.z];
  const size = [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z], big = Math.max(...size);
  const n = size.map(s => Math.max(1, Math.min(cells, Math.round(s / big * cells)))), first = new Map(), to = new Uint32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    let key = '';
    for (let a = 0; a < 3; a++) key += Math.round((pos.getComponent(i, a) - lo[a]) / (size[a] || 1) * n[a]) + ',';
    if (nor) { let m = 0; for (let a = 1; a < 3; a++) if (Math.abs(nor.getComponent(i, a)) > Math.abs(nor.getComponent(i, m))) m = a; key += m + (nor.getComponent(i, m) > 0 ? '+' : '-'); }
    let r = first.get(key); if (r === undefined) first.set(key, r = i); to[i] = r;
  }
  const idx = g.index ? g.index.array : null, count = idx ? idx.length : pos.count, out = [], seen = new Set();
  for (let i = 0; i + 2 < count; i += 3) {
    const a = to[idx ? idx[i] : i], b = to[idx ? idx[i + 1] : i + 1], c = to[idx ? idx[i + 2] : i + 2];
    if (a === b || b === c || a === c) continue;
    const key = [a, b, c].sort((x, y) => x - y).join(); if (seen.has(key)) continue; seen.add(key); out.push(a, b, c);
  }
  if (out.length < 12 || out.length > count * 0.75) return null;           // nothing worth saving, or nothing left
  const q = new THREE.BufferGeometry(); for (const name in g.attributes) q.setAttribute(name, g.attributes[name]);
  q.setIndex(new THREE.BufferAttribute(new Uint32Array(out), 1)); q.boundingBox = bb.clone(); q.boundingSphere = g.boundingSphere.clone();
  return q;
}

// One big merged mesh (shopfronts, sills, signs of a whole block): its triangles are put in order of size, largest first,
// so that from further off the smallest ones can be left out just by drawing fewer of them.
const STEPS = 28;                                                     // sizes in halvings of area
export function orderBySize(m) {
  const g = m.geometry; if (!m.isMesh || m.isInstancedMesh || m.isSkinnedMesh || g.userData.upTo || g.groups.length || g.drawRange.count !== Infinity) return;
  const P = g.attributes.position.array, I = g.index && g.index.array; if (!P || (g.index && !I)) return;
  const n = (I ? I.length : P.length / 3) / 3; if (n < 4000 || m.material.transparent) return;
  const step = new Uint8Array(n), many = new Uint32Array(STEPS + 1);
  for (let t = 0; t < n; t++) { const a = (I ? I[t * 3] : t * 3) * 3, b = (I ? I[t * 3 + 1] : t * 3 + 1) * 3, c = (I ? I[t * 3 + 2] : t * 3 + 2) * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const s = Math.max(0, Math.min(STEPS - 1, Math.floor(6 - 0.5 * Math.log2(x * x + y * y + z * z + 1e-16)))); step[t] = s; many[s]++; }   // step s: twice the area is under 2^(7-s)
  const upTo = new Uint32Array(STEPS), at = new Uint32Array(STEPS); let sum = 0; for (let s = 0; s < STEPS; s++) { at[s] = sum; sum += many[s]; upTo[s] = sum * 3; }
  const to = new Uint32Array(n); for (let t = 0; t < n; t++) to[t] = at[step[t]]++;
  if (I) { const J = new I.constructor(I.length); for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) J[to[t] * 3 + k] = I[t * 3 + k]; g.index.array = J; }
  else for (const q of Object.values(g.attributes)) { const A = q.array, w = q.itemSize * 3, B = new A.constructor(A.length); for (let t = 0; t < n; t++) { const f = t * w, d = to[t] * w; for (let k = 0; k < w; k++) B[d + k] = A[f + k]; } q.array = B; }
  if (!g.boundingSphere) g.computeBoundingSphere(); g.userData.upTo = upTo;
}
export function showBySize(m, eye, tiny = 0.0032) {
  const g = m.geometry, upTo = g && g.userData.upTo; if (!upTo) return;
  const c = g.boundingSphere.center, d = Math.max(0, Math.hypot(c.x - eye.x, c.y - eye.y, c.z - eye.z) - g.boundingSphere.radius), least = (tiny * d) ** 2;
  g.setDrawRange(0, d < 10 ? Infinity : upTo[Math.max(0, Math.min(STEPS - 1, Math.floor(6 - Math.log2(least + 1e-9))))]);
}

export function createDetailLevels(scene, { distance = 28, cells = 4, step = 3, tiny = 0.0028 } = {}) {
  const shapes = new WeakMap(), known = new WeakMap(), live = new Set(), at = new THREE.Vector3(1e9, 0, 0), m4 = new THREE.Matrix4(), v = new THREE.Vector3();
  let on = true, wait = 0;
  function shapeOf(g) {
    let s = shapes.get(g); if (s !== undefined) return s;
    const p = g.attributes.position; s = null;
    if (p && p.array && (!g.index || g.index.array) && g.drawRange.count === Infinity && g.groups.length < 2 && !Object.values(g.attributes).some(a => a.isInstancedBufferAttribute || !a.array) && (g.index ? g.index.count : p.count) >= 36) {
      if (!g.boundingBox) g.computeBoundingBox(); if (!g.boundingSphere) g.computeBoundingSphere();
      const size = g.boundingBox.getSize(v), big = Math.max(size.x, size.y, size.z);
      const tris = (g.index ? g.index.count : p.count) / 3;
      if (big <= 7) { const low = tris < 34 ? null : g.userData.low || thin(g, tris > 4000 ? 64 : cells); s = { low: low || g, big, tris, size: size.clone() }; if (low) g.addEventListener('dispose', () => low.dispose()); }
    }
    shapes.set(g, s); return s;
  }
  // where each copy of a mesh's shape stands, worked out once
  function learn(o) {
    if (o.count < 1 || !o.frustumCulled || Array.isArray(o.material) || o.morphTexture || o.instanceMatrix.usage !== THREE.StaticDrawUsage) return null;
    const shape = shapeOf(o.geometry); if (!shape || shape.tris * o.count < 250) return null;
    const total = o.count, mid = new Float32Array(total * 3), reach = new Float32Array(total), centre = o.geometry.boundingBox.getCenter(new THREE.Vector3());
    for (let i = 0; i < total; i++) { o.getMatrixAt(i, m4); if (shape.big * m4.getMaxScaleOnAxis() > 6) return null; v.copy(centre).applyMatrix4(m4).applyMatrix4(o.matrixWorld); mid.set([v.x, v.y, v.z], i * 3);
      // the distance (squared) at which the face this copy shows shrinks to about three pixels
      const e = m4.elements, a = Math.hypot(e[0], e[1], e[2]) * shape.size.x, b = Math.hypot(e[4], e[5], e[6]) * shape.size.y, c = Math.hypot(e[8], e[9], e[10]) * shape.size.z, most = Math.max(a, b, c), next = a + b + c - most - Math.min(a, b, c);
      reach[i] = most * next / (tiny * tiny); }
    if (!o.boundingSphere) o.computeBoundingSphere();
    const k = { shape, total, mid, reach, nearest: 0, from: new THREE.Vector3(1e9, 0, 0), version: o.instanceMatrix.version, colours: o.instanceColor ? o.instanceColor.version : 0, whole: null, near: null, far: null, split: new Uint8Array(total) };
    live.add(o);
    o.addEventListener('dispose', () => { for (const q of [k.whole, k.near, k.far]) if (q) q.dispose(); live.delete(o); });
    return k;
  }
  function stand(o, geometry, room) {
    const q = new THREE.InstancedMesh(geometry, o.material, room);
    q.userData.detail = true; q.castShadow = o.castShadow; q.receiveShadow = o.receiveShadow; q.renderOrder = o.renderOrder; q.customDepthMaterial = o.customDepthMaterial; q.onBeforeRender = o.onBeforeRender; q.layers.mask = o.layers.mask;
    q.matrixAutoUpdate = q.matrixWorldAutoUpdate = false; q.matrixWorld.copy(o.matrixWorld); o.add(q); return q;
  }
  function fill(o, k, q, far) {
    const from = o.instanceMatrix.array, to = q.instanceMatrix.array, c = o.instanceColor;
    if (c && !q.instanceColor) q.instanceColor = new THREE.InstancedBufferAttribute(new c.array.constructor(k.total * c.itemSize), c.itemSize, c.normalized);
    let n = 0;
    for (let i = 0; i < k.total; i++) if (k.split[i] === far) { to.set(from.subarray(i * 16, i * 16 + 16), n * 16); if (c) q.instanceColor.array.set(c.array.subarray(i * c.itemSize, (i + 1) * c.itemSize), n * c.itemSize); n++; }
    q.count = n; q.instanceMatrix.needsUpdate = true; if (c) q.instanceColor.needsUpdate = true; q.computeBoundingSphere();
  }
  const show = (k, mode) => { if (k.whole) k.whole.visible = mode === 'far'; if (k.near) { k.near.visible = mode === 'both' && k.near.count > 0; k.far.visible = mode === 'both' && k.far.count > 0; } };
  function sort(o, k, eye) {
    const changed = o.instanceMatrix.version !== k.version || (o.instanceColor ? o.instanceColor.version : 0) !== k.colours;
    if (changed) { o.count = k.total; show(k, 'near'); live.delete(o); known.set(o, null); return; }     // something animates it: leave it alone
    const moved = Math.max(step, k.nearest * 0.08); if (k.from.distanceToSquared(eye) < moved * moved) return;   // far groups change slowly
    k.from.copy(eye);
    let far = 0, gone = 0, least = 1e12;
    for (let i = 0; i < k.total; i++) { const dx = k.mid[i * 3] - eye.x, dy = k.mid[i * 3 + 1] - eye.y, dz = k.mid[i * 3 + 2] - eye.z, d2 = dx * dx + dy * dy + dz * dz, f = d2 > k.reach[i] ? 2 : d2 > distance * distance ? 1 : 0; if (f === 2) gone++; else if (f) far++; if (d2 < least) least = d2; k.split[i] = f; }
    k.nearest = Math.sqrt(least);
    if (!far && !gone) { o.count = k.total; show(k, 'near'); return; }
    o.count = 0;
    if (gone === k.total) { show(k, 'none'); return; }
    if (far === k.total) {
      if (!k.whole) { k.whole = stand(o, k.shape.low, 1); k.whole.instanceMatrix = o.instanceMatrix; k.whole.instanceColor = o.instanceColor; k.whole.count = k.total; k.whole.boundingSphere = o.boundingSphere; }
      show(k, 'far'); return;
    }
    if (!k.near) { k.near = stand(o, o.geometry, k.total); k.far = stand(o, k.shape.low, k.total); }
    fill(o, k, k.near, 0); fill(o, k, k.far, 1); show(k, 'both');
  }
  const look = o => { if (!o.isInstancedMesh || o.userData.detail) return; let k = known.get(o); if (k === undefined) known.set(o, k = learn(o)); if (k) sort(o, k, at); };
  return {
    // call before drawing; looks again when the eye has moved a little, or now and then for newly built pieces
    update(eye) {
      if (!on || (--wait > 0 && at.distanceToSquared(eye) < 1)) return;
      wait = 12; at.copy(eye); scene.traverse(look);
    },
    set on(v) {
      if (v === on) return; on = v; wait = 0; at.set(1e9, 0, 0);
      if (!v) for (const o of live) { const k = known.get(o); o.count = k.total; k.from.set(1e9, 0, 0); show(k, 'near'); }
    },
    get on() { return on; },
    get tracked() { return live.size; },
  };
}
