// Ready-made vehicles, converted by tools/convert_vehicles.mjs. Both works are CC BY 4.0 and modified here:
// "Generic passenger car pack" by Comrade1280, and "London Bus 3D" by Vasyl Pavlyuchok.
import * as THREE from 'three';
import { loadImage as getImage } from './retry.js';

const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const typed = (s, T) => new T(bytes(s).buffer);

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
  // shared soft radial-gradient ground contact-shadow quad for cars and buses
  const contactShadowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    gr.addColorStop(0, 'rgba(0,0,0,0.88)'); gr.addColorStop(0.5, 'rgba(0,0,0,0.62)');
    gr.addColorStop(0.78, 'rgba(0,0,0,0.24)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.needsUpdate = true; return t;
  })();
  const contactShadowMat = new THREE.MeshBasicMaterial({ map: contactShadowTex, transparent: true, opacity: 0.82, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const contactShadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2); contactShadowGeo.userData.keep = true;
  const addContactShadow = (parent, box) => {
    const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
    const s = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    s.scale.set(size.x * 1.16, 1, size.z * 1.10);
    s.position.set(ctr.x, 0.025, ctr.z);
    s.renderOrder = 1; s.castShadow = false; s.receiveShadow = false;
    s.userData.isContactShadow = true; s.raycast = () => {};
    parent.add(s); return s;
  };
  // shared soft dual-cone headlight ground-glow plane + shared lens geometry/materials
  const headBeamTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    for (const cx of [44, 84]) {
      g.save();
      g.translate(cx, 6);
      g.scale(0.82, 2.15);
      const gr = g.createRadialGradient(0, 16, 2, 0, 16, 46);
      gr.addColorStop(0, 'rgba(255,244,214,0.92)');
      gr.addColorStop(0.32, 'rgba(255,242,208,0.52)');
      gr.addColorStop(0.68, 'rgba(255,238,198,0.16)');
      gr.addColorStop(1, 'rgba(255,236,190,0)');
      g.fillStyle = gr;
      g.beginPath(); g.arc(0, 16, 46, 0, Math.PI * 2); g.fill();
      g.restore();
    }
    g.globalCompositeOperation = 'destination-in';
    const mask = g.createLinearGradient(0, 0, 0, 128);
    mask.addColorStop(0, 'rgba(0,0,0,0)');
    mask.addColorStop(0.10, 'rgba(0,0,0,1)');
    mask.addColorStop(0.62, 'rgba(0,0,0,0.65)');
    mask.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = mask;
    g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
  })();
  const headBeamGeo = contactShadowGeo;
  const headBeamMat = new THREE.MeshBasicMaterial({ map: headBeamTex, color: 0xfff0cc, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  // prototype beam material stays invisible so parked-car instancing skips unlit beam quads
  const parkedBeamMat = new THREE.MeshBasicMaterial({ map: headBeamTex, color: 0xfff0cc, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, visible: false });
  const lightLensGeo = new THREE.BoxGeometry(1, 1, 1); lightLensGeo.userData.keep = true;
  const carHeadMat = new THREE.MeshStandardMaterial({ color: 0xf4efe2, emissive: 0xfff3d8, emissiveIntensity: 0.08, roughness: 0.08, metalness: 0.24, envMapIntensity: 1.5 });
  const carTailMat = new THREE.MeshStandardMaterial({ color: 0x3a0608, emissive: 0xff1e24, emissiveIntensity: 0.06, roughness: 0.12, metalness: 0.18, envMapIntensity: 1.35 });
  function addVehicleLights(wrap, body, box, headMat, brakeMat, beamMat, spec) {
    const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
    const addLens = (x, y, z, w, h, d, mat, flag) => {
      for (const s of [-1, 1]) {
        const m = new THREE.Mesh(lightLensGeo, mat);
        m.scale.set(w, h, d);
        m.position.set(ctr.x + s * x, y, z);
        m.castShadow = false; m.receiveShadow = false;
        m.userData[flag] = true;
        body.add(m);
      }
    };
    addLens(spec.hx, spec.hy, spec.hz, spec.hw, spec.hh, 0.05, headMat, 'isHeadLight');
    addLens(spec.tx, spec.ty, spec.tz, spec.tw, spec.th, 0.05, brakeMat, 'isBrakeLight');
    const beamLen = Math.min(12.5, Math.max(7.5, size.z * 1.85));
    const beam = new THREE.Mesh(headBeamGeo, beamMat);
    beam.scale.set(size.x * 2.15, 1, beamLen);
    beam.position.set(ctr.x, 0.032, box.max.z + beamLen * 0.46);
    beam.renderOrder = 2; beam.castShadow = false; beam.receiveShadow = false;
    beam.visible = false; beam.userData.isHeadBeam = true; beam.raycast = () => {};
    wrap.add(beam);
    wrap.userData.headMat = headMat;
    wrap.userData.brakeMat = brakeMat;
    wrap.userData.lights = { head: headMat, tail: brakeMat };
    wrap.userData.beam = beam;
    return beam;
  }
  function carLightSpec(c, box) {
    const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
    let fMinX = Infinity, fMaxX = -Infinity, fMinY = Infinity, fMaxY = -Infinity, fMaxZ = -Infinity;
    let rMinX = Infinity, rMaxX = -Infinity, rMinY = Infinity, rMaxY = -Infinity, rMinZ = Infinity;
    for (const p of c.parts) {
      if (p.kind !== 'lamp') continue;
      const pos = geo(p).attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), ax = Math.abs(x), y = pos.getY(i), z = pos.getZ(i);
        if (ax < size.x * 0.24 || y < box.min.y + size.y * 0.28) continue;
        if (z > ctr.z) {
          if (ax < fMinX) fMinX = ax; if (ax > fMaxX) fMaxX = ax;
          if (y < fMinY) fMinY = y; if (y > fMaxY) fMaxY = y;
          if (z > fMaxZ) fMaxZ = z;
        } else {
          if (ax < rMinX) rMinX = ax; if (ax > rMaxX) rMaxX = ax;
          if (y < rMinY) rMinY = y; if (y > rMaxY) rMaxY = y;
          if (z < rMinZ) rMinZ = z;
        }
      }
    }
    const hasF = fMaxZ > -Infinity && fMaxX > fMinX;
    const hasR = rMinZ < Infinity && rMaxX > rMinX;
    return {
      hx: hasF ? (fMinX + fMaxX) * 0.5 : size.x * 0.34,
      hy: hasF ? (fMinY + fMaxY) * 0.5 : box.min.y + size.y * 0.40,
      hz: hasF ? fMaxZ + 0.006 : box.max.z - Math.min(0.11, size.z * 0.022),
      hw: hasF ? Math.max(0.16, Math.min(0.28, (fMaxX - fMinX) * 0.85)) : Math.min(0.26, size.x * 0.14),
      hh: hasF ? Math.max(0.065, Math.min(0.11, (fMaxY - fMinY) * 0.48)) : Math.min(0.11, size.y * 0.08),
      tx: hasR ? (rMinX + rMaxX) * 0.5 : size.x * 0.34,
      ty: hasR ? (rMinY + rMaxY) * 0.5 : box.min.y + size.y * 0.45,
      tz: hasR ? rMinZ - 0.006 : box.min.z + Math.min(0.08, size.z * 0.015),
      tw: hasR ? Math.max(0.16, Math.min(0.28, (rMaxX - rMinX) * 0.90)) : Math.min(0.28, size.x * 0.15),
      th: hasR ? Math.max(0.055, Math.min(0.09, (rMaxY - rMinY) * 0.42)) : Math.min(0.085, size.y * 0.065)
    };
  }
  const carGlassMat = new THREE.MeshPhysicalMaterial({ color: 0x0b1116, metalness: 0.25, roughness: 0.07, clearcoat: 1, clearcoatRoughness: 0.03, reflectivity: 0.95, envMapIntensity: 1.85 });
  // painted panels: the grey, half-transparent texels take the car's colour, everything else keeps its own
  function bodyMat(p, colour, livery) {
    return cached(`body|${p.map}|${colour}|${livery || ''}`, () => {
      const map = tex(p.map, true), mr = tex(p.mr), bare = !map;
      const m = new THREE.MeshPhysicalMaterial({ map, roughnessMap: mr, metalnessMap: mr, roughness: mr ? 0.88 : 0.20, metalness: mr ? 1 : 0.48, color: 0xffffff, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.3 });
      const paint = { value: new THREE.Color(colour) };
      m.onBeforeCompile = sh => {
        sh.uniforms.uPaint = paint;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCarP; varying vec3 vCarN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCarP = position; vCarN = normal;');
        let body = bare
          ? 'bool isCarTrim = vCarP.y < 0.47;\ndiffuseColor.rgb *= isCarTrim ? vec3(0.018) : uPaint;'
          : 'bool isCarPaint = false;\n{ vec4 t = texture2D(map, vMapUv); if (t.a < 0.75) { t.rgb *= uPaint; isCarPaint = true; } diffuseColor.rgb *= t.rgb; }';
        // the police estate wears blue and yellow squares along its sides
        if (livery === 'police') body += `\nif (abs(vCarN.x) > 0.55 && vCarP.y > 0.55 && vCarP.y < 0.93 && abs(vCarP.z) < 1.95) { float k = mod(floor((vCarP.z + 4.0) / 0.44) + floor((vCarP.y - 0.55) / 0.19), 2.0); diffuseColor.rgb = k < 0.5 ? vec3(0.006, 0.075, 0.45) : vec3(0.75, 0.86, 0.004); ${bare ? 'isCarTrim = false;' : 'isCarPaint = true;'} }`;
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform vec3 uPaint; varying vec3 vCarP; varying vec3 vCarN;')
          .replace('#include <map_fragment>', body)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${bare ? 'if (isCarTrim) roughnessFactor = 0.85;' : 'if (isCarPaint) roughnessFactor = clamp(roughnessFactor * 0.72, 0.14, 0.34);'}`)
          .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${bare ? 'if (isCarTrim) metalnessFactor = 0.04;' : 'if (isCarPaint) metalnessFactor = max(metalnessFactor, 0.36);'}`);
      };
      m.customProgramCacheKey = () => `car|${bare}|${livery || ''}`;
      return m;
    });
  }
  const wheelMat = p => cached(`wheel|${p.map}`, () => { const mr = tex(p.mr); return new THREE.MeshStandardMaterial({ map: tex(p.map, true), roughnessMap: mr, metalnessMap: mr, roughness: mr ? 1 : 0.86, metalness: mr ? 1 : 0.1, envMapIntensity: 1.05 }); });
  const lampMat = p => cached(`lamp|${p.map}`, () => new THREE.MeshStandardMaterial({ map: tex(p.map, true), emissiveMap: tex(p.map, true), emissive: 0xffffff, emissiveIntensity: 0.2, roughness: 0.08, metalness: 0.38, envMapIntensity: 1.4 }));

  const geos = new Map();
  const geo = p => { let g = geos.get(p); if (!g) geos.set(p, g = geometry(p)); return g; };
  const mesh = (g, m, parent, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o; };
  const byName = Object.fromEntries(D.cars.map(c => [c.name, c]));
  function cloneVehicle(recursive = true) {
    // clear non-JSON userData handles during THREE.Group.clone so Object3D.copy doesn't serialize materials/meshes
    const saved = this.userData;
    this.userData = {};
    const c = THREE.Group.prototype.clone.call(this, recursive);
    this.userData = saved;
    const headMat = carHeadMat.clone(); headMat.emissiveIntensity = 0.45;
    const brakeMat = carTailMat.clone(); brakeMat.emissiveIntensity = 0.30;
    let beam = null;
    c.traverse(o => {
      if (!o.isMesh) return;
      if (o.userData.isHeadLight) o.material = headMat;
      else if (o.userData.isBrakeLight) o.material = brakeMat;
      else if (o.userData.isHeadBeam) { o.material = headBeamMat.clone(); o.visible = false; beam = o; }
    });
    c.userData.headMat = headMat;
    c.userData.brakeMat = brakeMat;
    c.userData.lights = { head: headMat, tail: brakeMat };
    c.userData.beam = beam;
    c.clone = cloneVehicle;
    return c;
  }
  function car(name, colour, livery) {
    const c = byName[name], wrap = new THREE.Group(), body = new THREE.Group(); wrap.add(body);
    for (const p of c.parts) mesh(geo(p), p.kind === 'glass' ? carGlassMat : p.kind === 'lamp' ? lampMat(p) : bodyMat(p, colour, livery), body);
    ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'].forEach((n, i) => { const w = c.wheels[i], g = new THREE.Group(); g.name = n; g.position.fromArray(w.c); for (const p of w.parts) mesh(geo(p), p.kind === 'body' ? bodyMat(p, colour) : wheelMat(p), g); wrap.add(g); });
    const box = new THREE.Box3().setFromObject(wrap);
    addContactShadow(wrap, box);
    addVehicleLights(wrap, body, box, carHeadMat, carTailMat, parkedBeamMat, carLightSpec(c, box));
    wrap.clone = cloneVehicle;
    return { wrap, roof: c.H, spec: null, L: c.L };
  }

  const busMats = {
    paint: new THREE.MeshPhysicalMaterial({ color: busPaint ? busPaint.color.clone() : 0xc4161f, roughness: 0.22, metalness: 0.28, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.28 }),
    matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.04 }),
    metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.24, metalness: 0.82, envMapIntensity: 1.25 }),
    lit: new THREE.MeshBasicMaterial({ vertexColors: true }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0a1015, metalness: 0.25, roughness: 0.07, clearcoat: 1, clearcoatRoughness: 0.04, reflectivity: 0.95, envMapIntensity: 1.85, transparent: true, opacity: 0.84, depthWrite: false }),
    // far off there is no inside to see, so the windows are solid
    farGlass: new THREE.MeshPhysicalMaterial({ color: 0x080d12, metalness: 0.25, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.05, reflectivity: 0.95, envMapIntensity: 1.75 })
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
    const box = new THREE.Box3().setFromObject(far), bSize = box.getSize(new THREE.Vector3());
    addContactShadow(g, box);
    const headMat = carHeadMat.clone(); headMat.emissiveIntensity = 0.45;
    const brakeMat = carTailMat.clone(); brakeMat.emissiveIntensity = 0.30;
    addVehicleLights(g, body, box, headMat, brakeMat, headBeamMat.clone(), {
      hx: bSize.x * 0.33, hy: box.min.y + bSize.y * 0.145, hz: box.max.z + 0.01, hw: 0.26, hh: 0.11,
      tx: bSize.x * 0.31, ty: box.min.y + bSize.y * 0.165, tz: box.min.z - 0.02, tw: 0.24, th: 0.12
    });
    g.userData.wheels = wheels; g.userData.lod = { near, far, wheels };
    return g;
  }
  return { car, bus, has: name => !!byName[name] };
}
