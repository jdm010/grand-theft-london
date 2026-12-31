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

export function createVehicleKit(D, { glass, busPaint, signs, uNight }) {
  const nightU = uNight || { value: 0 };
  const textures = {};
  const tex = (i, srgb) => { if (i === null || i === undefined) return null; let t = textures[i]; if (!t) { t = textures[i] = new THREE.Texture(D.images[i]); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; } return t; };
  const mats = {};
  const cached = (k, make) => mats[k] || (mats[k] = make());
  // shared soft radial-gradient ground contact-shadow quad for cars and buses
  const contactShadowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 14, 64, 64, 62);
    gr.addColorStop(0, 'rgba(0,0,0,0.96)'); gr.addColorStop(0.42, 'rgba(0,0,0,0.78)');
    gr.addColorStop(0.70, 'rgba(0,0,0,0.38)'); gr.addColorStop(0.88, 'rgba(0,0,0,0.10)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    // reinforce soft tyre-contact patches near the four corners so tyres look firmly planted
    for (const [tx, ty] of [[30, 31], [98, 31], [30, 97], [98, 97]]) {
      const tg = g.createRadialGradient(tx, ty, 3, tx, ty, 26);
      tg.addColorStop(0, 'rgba(0,0,0,0.58)'); tg.addColorStop(0.5, 'rgba(0,0,0,0.24)'); tg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = tg; g.fillRect(tx - 26, ty - 26, 52, 52);
    }
    const t = new THREE.CanvasTexture(c); t.needsUpdate = true; return t;
  })();
  const contactShadowMat = new THREE.MeshBasicMaterial({ map: contactShadowTex, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const contactShadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2); contactShadowGeo.userData.keep = true;
  const addContactShadow = (parent, box) => {
    const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
    const s = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    s.scale.set(size.x * 1.24, 1, size.z * 1.16);
    s.position.set(ctr.x, 0.015, ctr.z);
    s.renderOrder = 1; s.castShadow = false; s.receiveShadow = false;
    s.userData.isContactShadow = true; s.raycast = () => {};
    parent.add(s); return s;
  };
  // shared soft dual-cone headlight ground-glow plane + shared lens geometry/materials
  const headBeamTex = (() => {
    // two pools that start narrow at the lamps, widen and run together, and fade to nothing on every side
    const S = 128, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), im = g.createImageData(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const f = y / (S - 1), wide = 0.05 + 0.15 * f; let a = 0;
      for (const o of [-0.13, 0.13]) { const d = ((x + 0.5) / S - 0.5 - o * (1 + f * 0.35)) / wide; a += Math.exp(-d * d * 0.9); }
      const edge = Math.min(1, Math.min(x, S - 1 - x) / (S * 0.2)), along = Math.min(1, f / 0.05) * Math.pow(1 - f, 1.5), i = (y * S + x) * 4;
      im.data[i] = 255; im.data[i + 1] = 241; im.data[i + 2] = 208; im.data[i + 3] = 255 * Math.min(1, a * 0.85 * along * edge * edge * (3 - 2 * edge)); }
    g.putImageData(im, 0, 0);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
  })();
  const headBeamGeo = contactShadowGeo;
  const headBeamMat = new THREE.MeshBasicMaterial({ map: headBeamTex, color: 0xffebc0, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  // prototype beam material stays invisible so parked-car instancing skips unlit beam quads
  const parkedBeamMat = new THREE.MeshBasicMaterial({ map: headBeamTex, color: 0xffebc0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, visible: false });
  const lightLensGeo = new THREE.BoxGeometry(1, 1, 1); lightLensGeo.userData.keep = true;
  const carHeadMat = new THREE.MeshStandardMaterial({ color: 0xf6f0e0, emissive: new THREE.Color().setRGB(1.32, 1.15, 0.84), emissiveIntensity: 0.08, roughness: 0.08, metalness: 0.24, envMapIntensity: 1.5 });
  const carTailMat = new THREE.MeshStandardMaterial({ color: 0x3b0508, emissive: new THREE.Color().setRGB(0.95, 0.02, 0.02), emissiveIntensity: 0.05, roughness: 0.10, metalness: 0.16, envMapIntensity: 1.35 });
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
      hw: hasF ? Math.max(0.20, Math.min(0.32, (fMaxX - fMinX) * 0.92)) : Math.min(0.30, size.x * 0.16),
      hh: hasF ? Math.max(0.075, Math.min(0.12, (fMaxY - fMinY) * 0.54)) : Math.min(0.12, size.y * 0.09),
      tx: hasR ? (rMinX + rMaxX) * 0.5 : size.x * 0.34,
      ty: hasR ? (rMinY + rMaxY) * 0.5 : box.min.y + size.y * 0.45,
      tz: hasR ? rMinZ - 0.006 : box.min.z + Math.min(0.08, size.z * 0.015),
      tw: hasR ? Math.max(0.22, Math.min(0.36, (rMaxX - rMinX) * 1.0)) : Math.min(0.34, size.x * 0.18),
      th: hasR ? Math.max(0.065, Math.min(0.105, (rMaxY - rMinY) * 0.50)) : Math.min(0.10, size.y * 0.075)
    };
  }
  const carGlassMat = new THREE.MeshPhysicalMaterial({ color: 0x0b1116, metalness: 0.25, roughness: 0.07, clearcoat: 0.4, clearcoatRoughness: 0.12, reflectivity: 0.6, envMapIntensity: 0.85 });
  // painted panels: the grey, half-transparent texels take the car's colour, everything else keeps its own
  function bodyMat(p, colour, livery) {
    return cached(`body|${p.map}|${colour}|${livery || ''}`, () => {
      const map = tex(p.map, true), mr = tex(p.mr), bare = !map;
      const m = new THREE.MeshPhysicalMaterial({ map, roughnessMap: mr, metalnessMap: mr, roughness: mr ? 0.88 : 0.20, metalness: mr ? 1 : 0.48, color: 0xffffff, clearcoat: 0.32, clearcoatRoughness: 0.22, envMapIntensity: 0.8 });
      const paintCol = new THREE.Color(colour), lum = paintCol.r * 0.2126 + paintCol.g * 0.7152 + paintCol.b * 0.0722;
      // gently lift dark body paints so night sky/lamp env reflections read instead of crushing to #000
      if (lum < 0.055) { const lift = 0.055 - lum; paintCol.setRGB(paintCol.r + lift * 0.82, paintCol.g + lift * 0.94, paintCol.b + lift * 1.18); }
      const paint = { value: paintCol };
      m.onBeforeCompile = sh => {
        sh.uniforms.uPaint = paint;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCarP; varying vec3 vCarN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCarP = position; vCarN = normal;');
        let body = bare
          ? 'bool isCarTrim = vCarP.y < 0.47;\ndiffuseColor.rgb *= isCarTrim ? vec3(0.022) : uPaint;'
          : 'bool isCarPaint = false;\n{ vec4 t = texture2D(map, vMapUv); if (t.a < 0.75) { t.rgb *= uPaint; isCarPaint = true; } diffuseColor.rgb *= t.rgb; if (isCarPaint) { float pLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)); if (pLum < 0.018) diffuseColor.rgb += (0.018 - pLum) * vec3(0.82, 0.94, 1.18); } }';
        // the police estate wears blue and yellow squares along its sides
        if (livery === 'police') body += `\nif (abs(vCarN.x) > 0.55 && vCarP.y > 0.55 && vCarP.y < 0.93 && abs(vCarP.z) < 1.95) { float k = mod(floor((vCarP.z + 4.0) / 0.44) + floor((vCarP.y - 0.55) / 0.19), 2.0); diffuseColor.rgb = k < 0.5 ? vec3(0.006, 0.075, 0.45) : vec3(0.75, 0.86, 0.004); ${bare ? 'isCarTrim = false;' : 'isCarPaint = true;'} }`;
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform vec3 uPaint; varying vec3 vCarP; varying vec3 vCarN;')
          .replace('#include <map_fragment>', body)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${bare ? 'if (isCarTrim) roughnessFactor = 0.85;' : 'if (isCarPaint) roughnessFactor = clamp(roughnessFactor, 0.42, 0.62);'}`)
          .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${bare ? 'if (isCarTrim) metalnessFactor = 0.04;' : 'if (isCarPaint) metalnessFactor = min(metalnessFactor, 0.12);'}`)
          .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\n${bare ? 'if (isCarTrim) material.clearcoat = 0.0;' : 'if (!isCarPaint && roughnessFactor > 0.45) material.clearcoat = 0.0;'}\n#endif`);
      };
      m.customProgramCacheKey = () => `car|${bare}|${livery || ''}`;
      return m;
    });
  }
  const wheelMat = p => cached(`wheel|${p.map}`, () => { const mr = tex(p.mr); return new THREE.MeshStandardMaterial({ map: tex(p.map, true), roughnessMap: mr, metalnessMap: mr, roughness: mr ? 1 : 0.86, metalness: mr ? 1 : 0.1, envMapIntensity: 0.90 }); });
  const lampTexCache = new Map();
  const makeLampMat = (p, lampU) => {
    const map = tex(p.map, true);
    const m = new THREE.MeshStandardMaterial({ map, color: 0xffffff, roughness: 0.08, metalness: 0.26, envMapIntensity: 1.55 });
    m.userData.isCarLamp = true;
    m.onBeforeCompile = sh => {
      sh.uniforms.uHeadGlow = lampU.head;
      sh.uniforms.uTailGlow = lampU.tail;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vLampP;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLampP = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uHeadGlow, uTailGlow; varying vec3 vLampP;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{ vec3 lt = texture2D(map, vMapUv).rgb;
  float isRear = step(vLampP.z, 0.0);
  float isRed = smoothstep(0.03, 0.14, lt.r - lt.g * 1.8) * smoothstep(0.03, 0.14, lt.r - lt.b * 1.4);
  float lLum = dot(lt, vec3(0.299, 0.587, 0.114));
  float isHead = (1.0 - isRear) * smoothstep(0.10, 0.42, lLum) * (1.0 - smoothstep(0.12, 0.28, lt.r - lt.b));
  totalEmissiveRadiance += vec3(0.95, 0.025, 0.02) * isRear * isRed * uTailGlow + vec3(1.0, 0.90, 0.72) * isHead * uHeadGlow; }`);
    };
    m.customProgramCacheKey = () => 'carlamp|v1';
    return m;
  };
  const sharedParkedLampU = { head: { value: 0.0 }, tail: { value: 0.04 } };
  const lampMat = p => cached(`lamp|${p.map}`, () => { let m = lampTexCache.get(p.map); if (!m) lampTexCache.set(p.map, m = makeLampMat(p, sharedParkedLampU)); return m; });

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
    const lampU = { head: { value: 0.0 }, tail: { value: 0.06 } };
    const lampMats = new Map();
    let beam = null;
    c.traverse(o => {
      if (!o.isMesh) return;
      if (o.material && o.material.userData && o.material.userData.isCarLamp) {
        let lm = lampMats.get(o.material);
        if (!lm) {
          lm = o.material.clone();
          lm.userData = { isCarLamp: true };
          lm.onBeforeCompile = sh => {
            sh.uniforms.uHeadGlow = lampU.head;
            sh.uniforms.uTailGlow = lampU.tail;
            sh.vertexShader = sh.vertexShader
              .replace('#include <common>', '#include <common>\nvarying vec3 vLampP;')
              .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLampP = position;');
            sh.fragmentShader = sh.fragmentShader
              .replace('#include <common>', '#include <common>\nuniform float uHeadGlow, uTailGlow; varying vec3 vLampP;')
              .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{ vec3 lt = texture2D(map, vMapUv).rgb;
  float isRear = step(vLampP.z, 0.0);
  float isRed = smoothstep(0.03, 0.14, lt.r - lt.g * 1.8) * smoothstep(0.03, 0.14, lt.r - lt.b * 1.4);
  float lLum = dot(lt, vec3(0.299, 0.587, 0.114));
  float isHead = (1.0 - isRear) * smoothstep(0.10, 0.42, lLum) * (1.0 - smoothstep(0.12, 0.28, lt.r - lt.b));
  totalEmissiveRadiance += vec3(0.95, 0.025, 0.02) * isRear * isRed * uTailGlow + vec3(1.0, 0.90, 0.72) * isHead * uHeadGlow; }`);
          };
          lm.customProgramCacheKey = () => 'carlamp|v1';
          lampMats.set(o.material, lm);
        }
        o.material = lm;
      } else if (o.userData.isHeadBeam) { o.material = headBeamMat.clone(); o.visible = false; beam = o; }
    });
    c.userData.lampU = lampU;
    c.userData.beam = beam;
    c.clone = cloneVehicle;
    return c;
  }
  function car(name, colour, livery) {
    const c = byName[name], wrap = new THREE.Group(), body = new THREE.Group(); wrap.add(body);
    for (const p of c.parts) mesh(geo(p), p.kind === 'glass' ? carGlassMat : p.kind === 'lamp' ? lampMat(p) : bodyMat(p, colour, livery), body);
    ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'].forEach((n, i) => { const w = c.wheels[i], g = new THREE.Group(); g.name = n; g.position.fromArray(w.c); for (const p of w.parts) mesh(geo(p), p.kind === 'body' ? bodyMat(p, colour) : wheelMat(p), g); wrap.add(g); });
    const box = new THREE.Box3().setFromObject(wrap), size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
    addContactShadow(wrap, box);
    // Keep only the forward headlight ground-glow plane; real curved lamp geometry handles all headlight & ruby brake glow.
    const beamLen = Math.min(12.5, Math.max(7.5, size.z * 1.85));
    const beam = new THREE.Mesh(headBeamGeo, parkedBeamMat);
    beam.scale.set(size.x * 2.15, 1, beamLen);
    beam.position.set(ctr.x, 0.032, box.max.z + beamLen * 0.46);
    beam.renderOrder = 2; beam.castShadow = false; beam.receiveShadow = false;
    beam.visible = false; beam.userData.isHeadBeam = true; beam.raycast = () => {};
    wrap.add(beam);
    wrap.userData.beam = beam;
    wrap.clone = cloneVehicle;
    return { wrap, roof: c.H, spec: null, L: c.L };
  }

  const busMats = {
    paint: new THREE.MeshPhysicalMaterial({ color: busPaint ? busPaint.color.clone() : 0xc4161f, roughness: 0.74, metalness: 0.04, clearcoat: 0.0, envMapIntensity: 0.18 }),
    matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.02 }),
    metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.55, envMapIntensity: 0.60 }),
    lit: new THREE.MeshBasicMaterial({ vertexColors: true }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x2a3a48, metalness: 0.10, roughness: 0.30, clearcoat: 0.0, reflectivity: 0.30, envMapIntensity: 0.25 }),
    // far off there is no inside to see, so the windows are solid
    farGlass: new THREE.MeshPhysicalMaterial({ color: 0x2a3a48, metalness: 0.10, roughness: 0.32, clearcoat: 0.0, reflectivity: 0.28, envMapIntensity: 0.24 })
  };
  // Warm double-decker interior cabin glow (ceiling strip + dark seat/passenger band + pillar breaks) & subtle red bounce
  busMats.paint.onBeforeCompile = sh => { sh.uniforms.uNight = nightU; sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBusP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBusP = position;'); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; varying vec3 vBusP;').replace('#include <color_fragment>', `#include <color_fragment>
{ // panel joints, a darker skirt and road dirt low down
  float wz = fwidth(vBusP.z) + 0.001, wy = fwidth(vBusP.y) + 0.001, jz = abs(fract(vBusP.z / 1.55 + 0.5) - 0.5) * 1.55, jy = min(abs(vBusP.y - 0.86), min(abs(vBusP.y - 2.36), abs(vBusP.y - 3.12)));
  float sideOn = step(abs(vBusP.z), 5.0) * step(1.1, abs(vBusP.x));
  float jt = max((1.0 - smoothstep(0.008, 0.008 + wz, jz)) * min(1.0, 0.016 / wz) * step(vBusP.y, 0.95), (1.0 - smoothstep(0.009, 0.009 + wy, jy)) * min(1.0, 0.018 / wy));
  diffuseColor.rgb *= 1.0 - 0.45 * jt * sideOn; diffuseColor.rgb *= mix(0.72, 1.0, smoothstep(0.30, 0.85, vBusP.y)); diffuseColor.rgb *= 0.95 + 0.12 * smoothstep(2.3, 4.3, vBusP.y); }`).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.015 * uNight;'); };
  for (const gm of [busMats.glass, busMats.farGlass]) {
    gm.onBeforeCompile = sh => {
      sh.uniforms.uNight = nightU;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBusP;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBusP = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uNight; varying vec3 vBusP; float inBus = 0.0;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{ // the people and seat backs inside
  float upd = step(2.7, vBusP.y), hy = vBusP.y - mix(1.0, 3.3, upd), sz = vBusP.z / 0.86, si = floor(sz), dx = (fract(sz) - 0.5) * 0.86, wp = fwidth(vBusP.z) + fwidth(vBusP.y) + 0.004;
  float who = fract(sin(si * 12.9 + upd * 41.7 + sign(vBusP.x) * 7.3) * 4375.85), side_ = (1.0 - smoothstep(4.2, 4.6, abs(vBusP.z))) * step(1.0, abs(vBusP.x)) * (1.0 - smoothstep(0.15, 0.5, wp));
  float seat = 1.0 - smoothstep(-wp, wp, max(abs(dx) - 0.25, hy - 0.24)), lean = 0.03 + 0.10 * (fract(who * 17.3) - 0.5), tall = 0.05 * (fract(who * 31.7) - 0.6), body_ = 1.0 - smoothstep(1.0 - wp * 5.0, 1.0 + wp * 5.0, length(vec2((dx - lean) / 0.205, max(0.0, hy - 0.12) / (0.24 + tall)))), head = 1.0 - smoothstep(1.0 - wp * 9.0, 1.0 + wp * 9.0, length(vec2((dx - lean - 0.02) / 0.078, (hy - 0.425 - tall) / 0.105))), hair = smoothstep(-0.01 - wp, 0.03 + wp, hy - 0.44 - tall + (dx - lean) * 0.35 * sign(vBusP.x));
  float on = step(0.42, who); vec3 coat = who < 0.6 ? vec3(0.035, 0.045, 0.075) : who < 0.75 ? vec3(0.095, 0.045, 0.040) : who < 0.9 ? vec3(0.110, 0.092, 0.066) : vec3(0.040, 0.066, 0.052);
  float front = smoothstep(4.3, 4.7, vBusP.z), fx = vBusP.x, fy = vBusP.y, wq = fwidth(fx) + fwidth(fy) + 0.004;
  float cabDim = 0.0; if (front > 0.0) {   // looking in through the windscreen: dashboard, the driver on the right, a wheel and the wipers; seat backs upstairs
    float low = 1.0 - upd, drv = max(1.0 - smoothstep(1.0 - wq * 5.0, 1.0 + wq * 5.0, length(vec2((fx + 0.62) / 0.27, max(0.0, fy - 1.62) / 0.26))), 1.0 - smoothstep(1.0 - wq * 8.0, 1.0 + wq * 8.0, length(vec2((fx + 0.62) / 0.10, (fy - 2.02) / 0.13)))) * low;
    float dash = (1.0 - smoothstep(1.42 - wq, 1.42 + wq, fy)) * low, wheel = (1.0 - smoothstep(0.02, 0.02 + wq, abs(length(vec2(fx + 0.62, (fy - 1.52) * 1.5)) - 0.23))) * low;
    float wip = (1.0 - smoothstep(0.012, 0.012 + wq, abs(fy - 1.34 - abs(fract(fx * 0.9 + 0.5) - 0.1) * 0.42))) * low * step(fy, 1.75), backs = upd * (1.0 - smoothstep(3.42 - wq, 3.42 + wq, fy)) * smoothstep(0.06, 0.06 + wq, abs(fract(fx * 1.05 + 0.25) - 0.5) - 0.02);
    cabDim = front * max(max(dash, drv), max(max(wheel, wip), backs * 0.8)); }
  inBus = side_ * max(seat, on * max(body_, head)); vec3 tone = mix(vec3(0.028, 0.050, 0.095), coat, on * body_); tone = mix(tone, mix(who < 0.7 ? vec3(0.17, 0.115, 0.085) : vec3(0.075, 0.048, 0.036), vec3(0.030, 0.024, 0.020), hair), on * head); diffuseColor.rgb = mix(diffuseColor.rgb, tone, inBus); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.022, 0.026, 0.034), cabDim); inBus = max(inBus, cabDim); }
{ if (uNight > 0.05) {
  float deck = fract((vBusP.y - 1.35) / 1.65);
  float w = fwidth(vBusP.z) + 0.002, wy = fwidth(vBusP.y) + 0.002;
  float ceilGlow = smoothstep(0.70 - wy, 0.70 + wy, deck);   // lit ceiling, seats and pillars with clean edges
  float isSide = 1.0 - smoothstep(4.2, 4.9, abs(vBusP.z));
  float seats = smoothstep(0.24 - w, 0.24 + w, abs(fract(vBusP.z * 0.92) - 0.5));
  float pillars = smoothstep(0.05 - w, 0.05 + w, abs(fract(vBusP.z * 0.65) - 0.5));
  float sideCab = (0.30 + 0.46 * ceilGlow) * (0.45 + 0.55 * seats) * pillars;
  float cab = vBusP.z < 0.0 ? mix(0.05, sideCab, isSide) : mix(0.06 + 0.34 * smoothstep(0.55, 0.80, deck), sideCab, isSide);
  totalEmissiveRadiance += vec3(1.0, 0.74, 0.36) * cab * (1.0 - 0.75 * inBus) * ${gm === busMats.farGlass ? '0.62' : '0.96'} * uNight;
}
  // by day the glass holds a pale band of sky and a slanting glint
  float dk = fract((vBusP.y - 1.35) / 1.65), sl = fract(vBusP.z * 0.28 + dk * 0.22), slant = smoothstep(0.42, 0.44, sl) * (1.0 - smoothstep(0.62, 0.64, sl));
  totalEmissiveRadiance += vec3(0.62, 0.78, 0.92) * (0.035 + 0.075 * smoothstep(0.30, 0.95, dk) + 0.045 * slant) * (1.0 - 0.18 * inBus) * (1.0 - uNight); }`);
    };
  }
  const sign = (parent, m, w, h, x, y, z, ry) => { const o = mesh(new THREE.PlaneGeometry(w, h), m, parent, false); o.position.set(x, y, z); o.rotation.y = ry; };
  function bus(route) {
    const { busAds, busRoutes } = signs();
    const g = new THREE.Group(), body = new THREE.Group(), near = new THREE.Group(), far = new THREE.Group(); g.add(body); body.add(near, far); far.visible = false;
    for (const p of D.bus.parts) mesh(geo(p), busMats[p.kind], near, p.kind !== 'glass');
    for (const p of D.busFar.parts) mesh(geo(p), busMats[p.kind === 'glass' ? 'farGlass' : p.kind], far, p.kind !== 'glass');
    for (const s of [-1, 1]) sign(near, busAds[(s + 1) / 2], 5.0, 0.56, s * 1.283, 2.76, s > 0 ? 0.3 : -1.05, s * Math.PI / 2);
    sign(near, busRoutes[route], 1.66, 0.31, 0, 2.65, 5.49, 0);
    sign(near, busRoutes[route], 1.05, 0.2, 0, 2.62, -5.66, Math.PI);
    const wheels = D.bus.wheels.map(w => { const h = new THREE.Group(); h.position.fromArray(w.c); h.rotation.order = 'YXZ'; for (const p of w.parts) mesh(geo(p), busMats[p.kind], h); g.add(h); return h; });
    const box = new THREE.Box3().setFromObject(far), bSize = box.getSize(new THREE.Vector3());
    addContactShadow(g, box);
    const headMat = carHeadMat.clone(); headMat.emissiveIntensity = 0.45;
    const brakeMat = carTailMat.clone(); brakeMat.emissiveIntensity = 0.18;
    addVehicleLights(g, body, box, headMat, brakeMat, headBeamMat.clone(), {
      hx: bSize.x * 0.33, hy: box.min.y + bSize.y * 0.145, hz: box.max.z + 0.01, hw: 0.30, hh: 0.12,
      tx: bSize.x * 0.31, ty: box.min.y + bSize.y * 0.165, tz: box.min.z - 0.02, tw: 0.30, th: 0.13
    });
    g.userData.wheels = wheels; g.userData.lod = { near, far, wheels };
    return g;
  }
  return { car, bus, has: name => !!byName[name] };
}
