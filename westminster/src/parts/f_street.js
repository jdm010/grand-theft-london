// ---------- trees (at LiDAR-measured positions), lamps, red phone and post boxes ----------
const lampHeadMat = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xffd38a, emissiveIntensity: 0, roughness: 0.4 });
const treeChunks = [];
(function buildStreet() {
  const pts = [];
  for (const [x, z, h] of (data.t || [])) if (!buildingAt(x, z) && !inWaterRaw(x, z) && !onRoad(x, z, -1.2)) pts.push([x, z, clamp(h / 12, 0.55, 2.0)]);
  const dm = new THREE.Object3D(), c = new THREE.Color();
  // stylised London plane: a slim trunk and three soft faceted crown lobes
  const crown = (() => { const parts = [[0, 6.6, 0, 3.4], [1.9, 5.8, 0.8, 2.5], [-1.6, 6.0, -1.0, 2.6]].map(([x, y, z, r]) => new THREE.IcosahedronGeometry(r, 1).translate(x, y, z));
    const pos = [], nrm = []; for (const g of parts) { const n = g.toNonIndexed(); pos.push(...n.attributes.position.array); nrm.push(...n.attributes.normal.array); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); return g; })();
  const trunk = new THREE.CylinderGeometry(0.22, 0.32, 5, 7).translate(0, 2.5, 0);
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }), barkMat = new THREE.MeshStandardMaterial({ color: 0x7a6650, roughness: 0.95 });
  const chunks = new Map(); for (const q of pts) { const k = Math.floor(q[0] / 200) + '_' + Math.floor(q[1] / 200); let a = chunks.get(k); if (!a) chunks.set(k, a = []); a.push(q); }
  for (const mine of chunks.values()) {
    const Cr = new THREE.InstancedMesh(crown, crownMat, mine.length), Tr = new THREE.InstancedMesh(trunk, barkMat, mine.length);
    mine.forEach(([x, z, s], i) => { dm.position.set(x, 0, z); dm.rotation.set(0, rand() * TAU, 0); dm.scale.set(s, s * (0.9 + rand() * 0.25), s); dm.updateMatrix(); Cr.setMatrixAt(i, dm.matrix); Tr.setMatrixAt(i, dm.matrix);
      c.setHSL(0.24 + rand() * 0.07, 0.42 + rand() * 0.15, 0.36 + rand() * 0.12); Cr.setColorAt(i, c); });
    Cr.castShadow = Tr.castShadow = true; Cr.receiveShadow = true; Cr.computeBoundingSphere(); Tr.computeBoundingSphere(); scene.add(Cr, Tr); treeChunks.push(Cr, Tr);
  }
  // Victorian lamp posts along main roads; phone boxes and post boxes on the pavement now and then
  const lamps = [], boxes = [], posts = [];
  for (const r of roads) { if (r.w < 7) continue; const p = r.p, hw = r.w / 2; let lacc = rand() * 28, bacc = rand() * 200, side = 1;
    for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 1) continue; const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
      for (let s = 0; s < l; s++) { const ok = (x, z) => !buildingAt(x, z) && !inWaterRaw(x, z) && !onRoad(x, z, -0.2);
        if (++lacc > 28 && r.w >= 9) { lacc = 0; side = -side; const x = a[0] + dx * s + dz * side * (hw + 0.8), z = a[1] + dz * s - dx * side * (hw + 0.8); if (ok(x, z)) lamps.push([x, z]); }
        if (++bacc > 230) { bacc = rand() * 60; const sd = rand() < 0.5 ? -1 : 1, x = a[0] + dx * s + dz * sd * (hw + 1.6), z = a[1] + dz * s - dx * sd * (hw + 1.6); if (ok(x, z)) (rand() < 0.5 ? boxes : posts).push([x, z, Math.atan2(dx, dz)]); } } } }
  const iron = new THREE.MeshStandardMaterial({ color: 0x1f2326, roughness: 0.5, metalness: 0.4 });
  const mkInst = (geo, mat, list, fn, shadow = true) => { const im = new THREE.InstancedMesh(geo, mat, list.length); list.forEach((q, i) => { fn(q); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); }); im.castShadow = shadow; im.receiveShadow = true; scene.add(im); return im; };
  dm.scale.set(1, 1, 1); dm.rotation.set(0, 0, 0);
  mkInst(new THREE.CylinderGeometry(0.09, 0.14, 5.2, 8), iron, lamps, ([x, z]) => dm.position.set(x, 2.6, z));
  mkInst(new THREE.CylinderGeometry(0.42, 0.24, 0.75, 6), lampHeadMat, lamps, ([x, z]) => dm.position.set(x, 5.4, z), false);
  mkInst(new THREE.ConeGeometry(0.5, 0.35, 6), iron, lamps, ([x, z]) => dm.position.set(x, 5.95, z));
  const red = new THREE.MeshStandardMaterial({ color: 0xc8202b, roughness: 0.45 });
  const boxGlass = new THREE.MeshStandardMaterial({ color: 0x2c3a40, roughness: 0.2 });
  mkInst(new RoundedBoxGeometry(1.05, 2.55, 1.05, 2, 0.08), red, boxes, ([x, z, h]) => { dm.position.set(x, 1.28, z); dm.rotation.set(0, h, 0); });
  mkInst(new THREE.BoxGeometry(1.08, 1.5, 0.9), boxGlass, boxes, ([x, z, h]) => { dm.position.set(x, 1.45, z); dm.rotation.set(0, h, 0); }, false);
  mkInst(new THREE.BoxGeometry(0.85, 1.5, 1.08), boxGlass, boxes, ([x, z, h]) => { dm.position.set(x, 1.45, z); dm.rotation.set(0, h, 0); }, false);
  mkInst(new THREE.CylinderGeometry(0.3, 0.32, 1.35, 14), red, posts, ([x, z]) => { dm.position.set(x, 0.68, z); dm.rotation.set(0, 0, 0); });
  mkInst(new THREE.SphereGeometry(0.31, 14, 8, 0, TAU, 0, PI / 2), red, posts, ([x, z]) => dm.position.set(x, 1.35, z));
})();

