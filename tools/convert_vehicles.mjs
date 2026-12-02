// Converts the downloaded vehicle models into the game's compact format.
//   "Generic passenger car pack" by Comrade1280 (CC BY 4.0)  and  "London Bus 3D" by Vasyl Pavlyuchok (CC BY 4.0)
// Usage: node tools/convert_vehicles.mjs <node_modules dir> <car-pack.glb> <london-bus.glb> <london-bus_LOD1.glb> [game_dir=westminster]
// Writes <game_dir>/vehicles.json; tools/vehicle_textures.py writes the pictures beside it.
import { writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadGLB } from './glb_load.mjs';
globalThis.self = globalThis;
const [nmArg, carFile, busFile, lodFile, dir = 'westminster'] = process.argv.slice(2);
const nm = path.resolve(nmArg), root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', dir);
const THREE = await import(path.join(nm, 'three/build/three.module.js'));
const V = () => new THREE.Vector3();
const b64 = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');

// a bag of triangles: weld matching corners, then store positions to 0.5 mm
function bag() { const P = [], N = [], U = [], C = [], idx = [], seen = new Map();
  return { idx, corner(p, n, u, c) { const q = [Math.round(p.x * 2000), Math.round(p.y * 2000), Math.round(p.z * 2000)], m = [Math.round(n.x * 127), Math.round(n.y * 127), Math.round(n.z * 127)], t = u ? [Math.round(u[0] * 8192), Math.round(u[1] * 8192)] : null;
      const k = q + '|' + m + '|' + t + '|' + c; let i = seen.get(k); if (i === undefined) { i = P.length / 3; seen.set(k, i); P.push(...q); N.push(...m); if (t) U.push(...t); if (c) C.push(...c); } idx.push(i); },
    pack() { if (!idx.length) return null; if (P.length / 3 > 65535) throw new Error('too many vertices in one part'); const o = { pos: b64(Int16Array.from(P)), nrm: b64(Int8Array.from(N)), idx: b64(Uint16Array.from(idx)) }; if (U.length) o.uv = b64(Int16Array.from(U)); if (C.length) o.col = b64(Uint8Array.from(C)); return o; } };
}
// every triangle of a mesh, in the frame given by m
function triangles(mesh, m, fn) {
  const g = mesh.geometry, p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, ix = g.index.array;
  const full = new THREE.Matrix4().multiplyMatrices(m, mesh.matrixWorld), nm3 = new THREE.Matrix3().getNormalMatrix(full), flip = full.determinant() < 0;
  for (let i = 0; i < ix.length; i += 3) { const t = (flip ? [ix[i], ix[i + 2], ix[i + 1]] : [ix[i], ix[i + 1], ix[i + 2]]).map(k => ({ p: V().fromBufferAttribute(p, k).applyMatrix4(full), n: V().fromBufferAttribute(n, k).applyMatrix3(nm3).normalize(), u: uv ? [uv.getX(k), uv.getY(k)] : null })); fn(t); }
}
const meshesOf = o => { const a = []; o.traverse(c => { if (c.isMesh) a.push(c); }); return a; };

// ---------- cars ----------
async function cars() {
  const { gltf, json } = await loadGLB(nm, carFile);
  // which picture each material uses, by position in the file
  const pics = new Map(); const raw = JSON.parse((await import('fs')).readFileSync(carFile).subarray(20, 20 + (await import('fs')).readFileSync(carFile).readUInt32LE(12)).toString());
  const src = t => t === undefined ? null : (raw.textures[t].extensions?.EXT_texture_webp?.source ?? raw.textures[t].source);
  for (const m of raw.materials) pics.set(m.name, [src(m.pbrMetallicRoughness?.baseColorTexture?.index), src(m.pbrMetallicRoughness?.metallicRoughnessTexture?.index)]);
  let rn; gltf.scene.traverse(o => { if ((o.userData.name || o.name) === 'RootNode') rn = o; });
  const items = rn.children.map(o => { const b = new THREE.Box3().setFromObject(o, true); return { o, name: o.userData.name || o.name, c: b.getCenter(V()), s: b.getSize(V()) }; });
  const NAMES = { 'Compact Body': 'compact', 'Coupe Body': 'coupe', 'Hatchback Body': 'hatchback', 'minivan body': 'minivan', 'Offroad Body': 'offroad', 'Pickup Body': 'pickup', 'Sedan Body': 'sedan', 'Sport body': 'sport', 'SUV Body': 'suv', 'Wagon Body': 'wagon' };
  const SCALE = 1.05, out = [];
  for (const body of items.filter(i => NAMES[i.name])) {
    const ws = items.filter(i => /^Wheel/.test(i.name)).sort((a, b) => a.c.distanceTo(body.c) - b.c.distanceTo(body.c)).slice(0, 4);
    const mid = ws.reduce((a, w) => a.addScaledVector(w.c, 0.25), V()); let xx = 0, zz = 0, xz = 0; for (const w of ws) { const x = w.c.x - mid.x, z = w.c.z - mid.z; xx += x * x; zz += z * z; xz += x * z; }
    const a = 0.5 * Math.atan2(2 * xz, xx - zz), f = V().set(Math.cos(a), 0, Math.sin(a));
    // the front is the end without the red lamps
    const frame = dirv => { const yaw = Math.atan2(dirv.x, dirv.z), ground = Math.min(...ws.map(w => w.c.y - w.s.y / 2)); return new THREE.Matrix4().makeScale(SCALE, SCALE, SCALE).multiply(new THREE.Matrix4().makeRotationY(-yaw)).multiply(new THREE.Matrix4().makeTranslation(-mid.x, -ground, -mid.z)); };
    const lamps = meshesOf(body.o).filter(m => /Optics/.test(m.material.name)); let red = 0;
    for (const m of lamps) triangles(m, frame(f), t => { const u = (t[0].u[0] + t[1].u[0] + t[2].u[0]) / 3, v = (t[0].u[1] + t[1].u[1] + t[2].u[1]) / 3, z = (t[0].p.z + t[1].p.z + t[2].p.z) / 3; const isRed = (u > 0.33 && u < 0.56 && v < 0.22) || (u > 0.63 && v > 0.70 && v < 0.84) || (u > 0.81 && v > 0.84); if (isRed) red += z; });
    const forward = red > 0 ? f.clone().negate() : f, M = frame(forward);
    const parts = {};
    for (const m of meshesOf(body.o)) { const name = m.material.name, kind = /Glass/.test(name) ? 'glass' : /Optics/.test(name) ? 'lamp' : 'body', [map, mr] = pics.get(name) || [null, null];
      const e = parts[kind] || (parts[kind] = { kind, map, mr, bag: bag() }); triangles(m, M, t => t.forEach(c => e.bag.corner(c.p, c.n, kind === 'glass' ? null : c.u))); }
    const box = new THREE.Box3(); for (const m of meshesOf(body.o)) triangles(m, M, t => t.forEach(c => box.expandByPoint(c.p)));
    const wheels = ws.map(w => { const c = w.c.clone().applyMatrix4(M), back = new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z).multiply(M);
      return { c: c.toArray().map(x => +x.toFixed(4)), r: +(w.s.y / 2 * SCALE).toFixed(4), parts: meshesOf(w.o).map(m => { const name = m.material.name, [map, mr] = pics.get(name) || [null, null], g = bag(); triangles(m, back, t => t.forEach(q => g.corner(q.p, q.n, q.u))); return { kind: /^Body/.test(name) ? 'body' : 'wheel', map, mr, ...g.pack() }; }) }; });
    // front-left, front-right, back-left, back-right (+x is the game's "left")
    wheels.sort((p, q) => (q.c[2] > 0) - (p.c[2] > 0) || q.c[0] - p.c[0]);
    const size = box.getSize(V());
    out.push({ name: NAMES[body.name], L: +size.z.toFixed(3), W: +size.x.toFixed(3), H: +box.max.y.toFixed(3), z: [+box.min.z.toFixed(3), +box.max.z.toFixed(3)], parts: Object.values(parts).map(e => ({ kind: e.kind, map: e.map, mr: e.mr, ...e.bag.pack() })), wheels });
    console.log(NAMES[body.name].padEnd(10), 'L', size.z.toFixed(2), 'W', size.x.toFixed(2), 'H', box.max.y.toFixed(2), 'wheel r', wheels[0].r, red > 0 ? '(turned round)' : '');
  }
  return out;
}

// ---------- bus ----------
const GROUPS = { paint: /pintura/, glass: /vidrio/, lit: /faros|pilotos|ambar/, metal: /metal|llanta/ };
const groupOf = n => Object.keys(GROUPS).find(k => GROUPS[k].test(n)) || 'matte';
async function bus(file, wheelsToo) {
  const { gltf } = await loadGLB(nm, file);
  const groups = {}, wheels = [], I = new THREE.Matrix4(), srgb = c => { const t = c.clone().convertLinearToSRGB(); return [Math.round(t.r * 255), Math.round(t.g * 255), Math.round(t.b * 255)]; };
  const centres = [[1, 3.045], [-1, 3.045], [1, -3.175], [-1, -3.175]];
  if (wheelsToo) for (const [s, z] of centres) wheels.push({ c: [s * 1.05, 0.5, z], r: 0.5, groups: {} });
  const meshes = meshesOf(gltf.scene).filter(m => !wheelsToo || !/LOD/i.test(m.parent.name + m.name));
  for (const m of meshes) { const name = m.material.name; if (/anuncio|logo|rotulo/.test(name)) continue; const g = groupOf(name), col = srgb(m.material.color);
    triangles(m, I, t => {
      const cx = (t[0].p.x + t[1].p.x + t[2].p.x) / 3, cy = (t[0].p.y + t[1].p.y + t[2].p.y) / 3;
      if (/blanco/.test(name) && Math.abs(cx) > 1.2 && cy > 2.38 && cy < 3.14) return; // the maker's own advert
      let w = -1; if (wheelsToo && /goma|llanta|metal|negro/.test(name)) { const reach = /goma|llanta/.test(name) ? 0.505 : 0.36; w = centres.findIndex(([s, z]) => t.every(c => c.p.x * s > 0.5 && Math.abs(c.p.x) < 1.2 && Math.hypot(c.p.y - 0.5, c.p.z - z) <= reach)); }
      const into = w < 0 ? groups : wheels[w].groups, e = into[g] || (into[g] = bag());
      t.forEach(c => e.corner(w < 0 ? c.p : c.p.clone().sub(V().fromArray(wheels[w].c)), c.n, null, col));
    }); }
  const pack = o => Object.entries(o).map(([kind, e]) => ({ kind, ...e.pack() }));
  return { parts: pack(groups), wheels: wheels.map(w => ({ c: w.c, r: w.r, parts: pack(w.groups) })), tris: Object.values(groups).concat(...wheels.map(w => Object.values(w.groups))).reduce((a, e) => a + e.idx.length / 3, 0) };
}

const data = { credit: 'Cars: "Generic passenger car pack" by Comrade1280 (CC BY 4.0), compressed copy from the Idle Car Empire project. Bus: "London Bus 3D" by Vasyl Pavlyuchok (CC BY 4.0). Both modified.', cars: await cars(), bus: await bus(busFile, true), busFar: await bus(lodFile, false) };
console.log('bus triangles', data.bus.tris, 'far', data.busFar.tris, 'wheel triangles', data.bus.wheels.map(w => w.parts.length));
writeFileSync(path.join(root, 'vehicles.json'), JSON.stringify(data));
console.log('vehicles.json', (JSON.stringify(data).length / 1e6).toFixed(2), 'MB');
