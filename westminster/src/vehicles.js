// Ready-made vehicles, converted by tools/convert_vehicles.mjs. Both works are CC BY 4.0 and modified here:
// "Generic passenger car pack" by Comrade1280, and "London Bus 3D" by Vasyl Pavlyuchok.
import * as THREE from 'three';

const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const typed = (s, T) => new T(bytes(s).buffer);
const getImage = src => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('image ' + src.slice(0, 40))); i.src = src; });

export async function loadVehicles(getJSON) {
  try {
    const D = window.VEHICLE_DATA || await getJSON('vehicles.json');
    const used = new Set(); for (const c of D.cars) for (const p of [...c.parts, ...c.wheels.flatMap(w => w.parts)]) for (const i of [p.map, p.mr]) if (i !== null && i !== undefined) used.add(i);
    D.images = {}; await Promise.all([...used].map(async i => { D.images[i] = await getImage(D.tex ? D.tex[i] : `vehicles/${i}.webp`); }));
    return D;
  } catch (e) { console.error('vehicle models unavailable, using the simple ones', e); return null; }
}

function geometry(p) {
  const g = new THREE.BufferGeometry(), q = typed(p.pos, Int16Array), pos = new Float32Array(q.length); for (let i = 0; i < q.length; i++) pos[i] = q[i] / 2000;
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(typed(p.nrm, Int8Array), 3, true));
  if (p.uv) { const u = typed(p.uv, Int16Array), uv = new Float32Array(u.length); for (let i = 0; i < u.length; i++) uv[i] = u[i] / 8192; g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); }
  if (p.col) { const b = bytes(p.col), col = new Float32Array(b.length), c = new THREE.Color(); for (let i = 0; i < b.length; i += 3) { c.setRGB(b[i] / 255, b[i + 1] / 255, b[i + 2] / 255, THREE.SRGBColorSpace); c.toArray(col, i); } g.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
  g.setIndex(new THREE.BufferAttribute(typed(p.idx, Uint16Array), 1));
  g.userData.keep = true;
  return g;
}

export function createVehicleKit(D, { glass, busPaint, signs }) {
  const textures = {};
  const tex = (i, srgb) => { if (i === null || i === undefined) return null; let t = textures[i]; if (!t) { t = textures[i] = new THREE.Texture(D.images[i]); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; } return t; };
  const mats = {};
  const cached = (k, make) => mats[k] || (mats[k] = make());
  // painted panels: the grey, half-transparent texels take the car's colour, everything else keeps its own
  function bodyMat(p, colour, livery) {
    return cached(`body|${p.map}|${colour}|${livery || ''}`, () => {
      const map = tex(p.map, true), mr = tex(p.mr), bare = !map;
      const m = new THREE.MeshPhysicalMaterial({ map, roughnessMap: mr, metalnessMap: mr, roughness: mr ? 1 : 0.28, metalness: mr ? 1 : 0.4, color: 0xffffff, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.15 });
      const paint = { value: new THREE.Color(colour) };
      m.onBeforeCompile = sh => {
        sh.uniforms.uPaint = paint;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCarP; varying vec3 vCarN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCarP = position; vCarN = normal;');
        let body = bare ? 'diffuseColor.rgb *= vCarP.y < 0.47 ? vec3(0.018) : uPaint;' : '{ vec4 t = texture2D(map, vMapUv); if (t.a < 0.75) t.rgb *= uPaint; diffuseColor.rgb *= t.rgb; }';
        // the police estate wears blue and yellow squares along its sides
        if (livery === 'police') body += '\nif (abs(vCarN.x) > 0.55 && vCarP.y > 0.55 && vCarP.y < 0.93 && abs(vCarP.z) < 1.95) { float k = mod(floor((vCarP.z + 4.0) / 0.44) + floor((vCarP.y - 0.55) / 0.19), 2.0); diffuseColor.rgb = k < 0.5 ? vec3(0.006, 0.075, 0.45) : vec3(0.75, 0.86, 0.004); }';
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uPaint; varying vec3 vCarP; varying vec3 vCarN;').replace('#include <map_fragment>', body);
      };
      m.customProgramCacheKey = () => `car|${bare}|${livery || ''}`;
      return m;
    });
  }
  const wheelMat = p => cached(`wheel|${p.map}`, () => { const mr = tex(p.mr); return new THREE.MeshStandardMaterial({ map: tex(p.map, true), roughnessMap: mr, metalnessMap: mr, roughness: mr ? 1 : 0.7, metalness: mr ? 1 : 0.2 }); });
  const lampMat = p => cached(`lamp|${p.map}`, () => new THREE.MeshStandardMaterial({ map: tex(p.map, true), emissiveMap: tex(p.map, true), emissive: 0xffffff, emissiveIntensity: 0.2, roughness: 0.16, metalness: 0.35 }));

  const geos = new Map();
  const geo = p => { let g = geos.get(p); if (!g) geos.set(p, g = geometry(p)); return g; };
  const mesh = (g, m, parent, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o; };
  const byName = Object.fromEntries(D.cars.map(c => [c.name, c]));
  function car(name, colour, livery) {
    const c = byName[name], wrap = new THREE.Group(), body = new THREE.Group(); wrap.add(body);
    for (const p of c.parts) mesh(geo(p), p.kind === 'glass' ? glass : p.kind === 'lamp' ? lampMat(p) : bodyMat(p, colour, livery), body);
    ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'].forEach((n, i) => { const w = c.wheels[i], g = new THREE.Group(); g.name = n; g.position.fromArray(w.c); for (const p of w.parts) mesh(geo(p), p.kind === 'body' ? bodyMat(p, colour) : wheelMat(p), g); wrap.add(g); });
    return { wrap, roof: c.H, spec: null, L: c.L };
  }

  const busMats = {
    paint: busPaint,
    matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05 }),
    metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.75 }),
    lit: new THREE.MeshBasicMaterial({ vertexColors: true }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x10181e, metalness: 0.65, roughness: 0.04, envMapIntensity: 2.8, transparent: true, opacity: 0.8, depthWrite: false }),
    // far off there is no inside to see, so the windows are solid
    farGlass: new THREE.MeshPhysicalMaterial({ color: 0x0c1318, metalness: 0.65, roughness: 0.06, envMapIntensity: 2.4 })
  };
  const sign = (parent, m, w, h, x, y, z, ry) => { const o = mesh(new THREE.PlaneGeometry(w, h), m, parent, false); o.position.set(x, y, z); o.rotation.y = ry; };
  function bus(route) {
    const { busAds, busRoutes } = signs();
    const g = new THREE.Group(), body = new THREE.Group(), near = new THREE.Group(), far = new THREE.Group(); g.add(body); body.add(near, far); far.visible = false;
    for (const p of D.bus.parts) mesh(geo(p), busMats[p.kind], near, p.kind !== 'glass');
    for (const p of D.busFar.parts) mesh(geo(p), busMats[p.kind === 'glass' ? 'farGlass' : p.kind], far, p.kind !== 'glass');
    for (const s of [-1, 1]) sign(near, busAds[(s + 1) / 2], 5.0, 0.56, s * 1.283, 2.76, s > 0 ? 0.3 : -1.05, s * Math.PI / 2);
    sign(near, busRoutes[route], 1.66, 0.31, 0, 2.65, 5.49, 0);
    const wheels = D.bus.wheels.map(w => { const h = new THREE.Group(); h.position.fromArray(w.c); h.rotation.order = 'YXZ'; for (const p of w.parts) mesh(geo(p), busMats[p.kind], h); g.add(h); return h; });
    g.userData.wheels = wheels; g.userData.lod = { near, far, wheels };
    return g;
  }
  return { car, bus, has: name => !!byName[name] };
}
