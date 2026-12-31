// The detailed building kit: real OpenStreetMap walls dressed to the standard of the Whitehall study.
// Repeated parts (windows, rustication blocks, columns, balusters, railings) are modelled once and instanced.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const PI = Math.PI, TAU = PI * 2;
const V2 = (x, y) => new THREE.Vector2(x, y), V3 = (x, y, z) => new THREE.Vector3(x, y, z);

export function createDetailKit({ glassMat, wetMats, surf, lampPool = null, LAMP_DECL = '', LAMP_EVAL = null, uSoft = null, softNormals = null }) {
  const softU = uSoft || { value: 0 };
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const hasLamps = Boolean(lampPool && LAMP_DECL && LAMP_EVAL);
  const LAMP_VERT = `
    #ifdef USE_INSTANCING
    vec4 wpL = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
    vec3 wnL = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * (objectNormal / max(vec3(1e-6), vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz))))));
    #else
    vec4 wpL = modelMatrix * vec4(transformed, 1.0);
    vec3 wnL = normalize(mat3(modelMatrix) * objectNormal);
    #endif
    vWPosL = wpL.xyz; vWNrmL = wnL;`;
  function injectLamps(sh) {
    if (!hasLamps) return;
    Object.assign(sh.uniforms, lampPool);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + LAMP_DECL)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + LAMP_EVAL('vWPosL', 'vWNrmL'));
  }
  function applyLampHook(m) {
    if (!hasLamps) return m;
    m.onBeforeCompile = sh => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPosL; varying vec3 vWNrmL;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n{' + LAMP_VERT + '\n}');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPosL; varying vec3 vWNrmL;');
      injectLamps(sh);
    };
    m.customProgramCacheKey = () => 'lamp-lit';
    return m;
  }

  // ------------------------------------------------------------ stone textures, generated once
  function noise2(S, cell) { const g = Math.max(1, Math.round(S / cell)), v = Float32Array.from({ length: g * g }, rnd), out = new Float32Array(S * S);
    for (let y = 0; y < S; y++) { const fy = y / S * g, j = fy | 0, t = fy - j, st = t * t * (3 - 2 * t); for (let x = 0; x < S; x++) { const fx = x / S * g, i = fx | 0, u = fx - i, su = u * u * (3 - 2 * u), a = v[j * g + i], b = v[j * g + (i + 1) % g], c = v[(j + 1) % g * g + i], d = v[(j + 1) % g * g + (i + 1) % g]; out[y * S + x] = (a + (b - a) * su) * (1 - st) + (c + (d - c) * su) * st; } }
    return out; }
  function surface(base, grain, bump, S = 1024, joints = false) {
    const n1 = noise2(S, S / 4), n2 = noise2(S, S / 24), n3 = noise2(S, 4), n4 = noise2(S, 1.6), streak = noise2(S, 6), H = new Float32Array(S * S);
    const make = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; }, col = make(), nor = make(), rou = make(), cd = new ImageData(S, S), nd = new ImageData(S, S), rd = new ImageData(S, S);
    for (let k = 0; k < S * S; k++) { const a = n1[k], b = n2[k], c = n3[k], d = n4[k], run = Math.max(0, Math.min(1, (streak[(((k / S) | 0) >> 5) * S + k % S] - 0.55) * 2.4)) * 5, fleck = d > 0.82 ? -5 * grain : d < 0.15 ? 4 : 0, tone = (a - 0.5) * 10 + (b - 0.5) * 6 + (c - 0.5) * 4 * grain + fleck;
      let cut = 0, shade = 0; if (joints) { const y = (k / S) | 0, x = k % S, ch = S / 6, row = Math.floor(y / ch), bw = S / 3, bx = (x + (row % 2) * bw / 2) % bw, e = Math.min(y % ch, ch - (y % ch), bx, bw - bx); if (e < S / 230) { cut = 1.3; shade = 24; } else if (e < S / 110) cut = 1.3 * (1 - (e - S / 230) / (S / 110 - S / 230)); else shade = (((row * 7 + Math.floor((x + (row % 2) * bw / 2) / bw) % 3 * 13) % 5) - 2) * 2; }
      H[k] = b * 0.45 + c * 0.35 + d * 0.2 * grain - cut; cd.data.set([base[0] + tone - run - shade, base[1] + tone - run - shade, base[2] + tone * 0.95 - run - shade, 255], k * 4); const r = (0.86 + (c - 0.5) * 0.10) * 255; rd.data.set([r, r, r, 255], k * 4); }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const v = V3(-(H[y * S + (x + 1) % S] - H[y * S + (x + S - 1) % S]) * bump, (H[(y + 1) % S * S + x] - H[(y + S - 1) % S * S + x]) * bump, 1).normalize(); nd.data.set([(v.x * .5 + .5) * 255, (v.y * .5 + .5) * 255, (v.z * .5 + .5) * 255, 255], (y * S + x) * 4); }
    col.getContext('2d').putImageData(cd, 0, 0); nor.getContext('2d').putImageData(nd, 0, 0); rou.getContext('2d').putImageData(rd, 0, 0);
    const tex = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
    return { map: tex(col, true), normalMap: tex(nor), roughnessMap: tex(rou) };
  }
  // texture coordinates taken from where a surface is in the world, so scaled and repeated blocks never stretch or match
  function worldUV(m) { if (softNormals) softNormals.push(m); m.onBeforeCompile = sh => { sh.uniforms.uSoft = softU; sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
    { vec4 wq = vec4(position, 1.0); vec3 nq = normal;
      #ifdef USE_INSTANCING
      wq = instanceMatrix * wq; nq = mat3(instanceMatrix) * (nq / vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz)));
      #endif
      wq = modelMatrix * wq; nq = normalize(mat3(modelMatrix) * nq);
      vec2 q = (abs(nq.y) > 0.7 ? wq.xz : vec2(dot(wq.xz, normalize(vec2(nq.z, -nq.x))), wq.y)) / 3.0;
      vMapUv = q; vNormalMapUv = q;
      #ifdef USE_ROUGHNESSMAP
      vRoughnessMapUv = q;
      #endif
      vStone = wq.xyz; }`).replace('#include <common>', '#include <common>\nvarying vec3 vStone;\nvarying vec3 vWPosL; varying vec3 vWNrmL;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n{' + LAMP_VERT + '\n}');
    // weathering that follows the building, not the tile: rain streaks, sooty patches and warmer, newer stone
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform float uSoft; varying vec3 vStone; varying vec3 vWPosL; varying vec3 vWNrmL;
float sh_(vec2 p){ return fract(sin(dot(p, vec2(27.1, 61.7))) * 43758.5453); }
float sn_(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(sh_(i), sh_(i + vec2(1, 0)), f.x), mix(sh_(i + vec2(0, 1)), sh_(i + vec2(1, 1)), f.x), f.y); }`).replace('#include <map_fragment>', `#include <map_fragment>
  { float along = vStone.x * 0.83 + vStone.z * 0.57;
    float patchy = sn_(vec2(along, vStone.y) * 0.19) * 0.65 + sn_(vec2(along, vStone.y) * 0.55) * 0.35;
    float streak = sn_(vec2(along * 2.6, vStone.y * 0.22)) * 0.7 + sn_(vec2(along * 6.5, vStone.y * 0.5)) * 0.3;
    vec3 gouache = mix(vec3(0.75, 0.71, 0.63), vec3(0.83, 0.79, 0.70), smoothstep(0.22, 0.78, patchy));
    diffuseColor.rgb = mix(diffuseColor.rgb, gouache * min(diffuse, vec3(1.0)), uSoft * 0.96);
    diffuseColor.rgb *= mix(mix(vec3(0.80, 0.79, 0.77), vec3(1.03, 1.01, 0.98), smoothstep(0.22, 0.74, patchy)), vec3(1.0), uSoft * 0.90);
    diffuseColor.rgb *= 1.0 - 0.34 * smoothstep(0.50, 0.86, streak) * (1.0 - uSoft * 0.94); }`);
    injectLamps(sh); };
    m.customProgramCacheKey = () => hasLamps ? 'worldstone-ls' : 'worldstone-s'; return m; }
  const photoStone = want => ({ map: surf.pic('river'), normalMap: surf.pic('river_n'), roughnessMap: surf.rough('river'), color: surf.tint('river', want) });
  const portland = photoStone(new THREE.Color('rgb(220,209,185)')), dressing = surface([231, 222, 200], 0.6, 1.4), granite = surface([134, 130, 125], 2.2, 2.2);
  const std = o => new THREE.MeshStandardMaterial(o);
  const M = {
    stone: worldUV(std({ ...portland, roughness: 1, normalScale: V2(0.48, 0.48) })), trim: worldUV(std({ ...dressing, roughness: 1, normalScale: V2(0.38, 0.38) })), granite: worldUV(std({ ...granite, roughness: 0.85 })),
    carve: applyLampHook(std({ ...dressing, roughness: 1, normalScale: V2(0.4, 0.4) })),
    white: std({ color: 0xe9e6dc, roughness: 0.45 }), iron: std({ color: 0x2c323b, roughness: 0.46, metalness: 0.32, envMapIntensity: 0.48 }), brass: std({ color: 0xc89b4a, roughness: 0.28, metalness: 1 }),
    door: new THREE.MeshPhysicalMaterial({ color: 0x0d1a22, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.12 }), lamp: std({ color: 0xfff2d0, emissive: 0xffd48a, emissiveIntensity: 0.7 })
  };
  M.lamp.userData.nightGlow = 3;
  M.granite.color.setRGB(0.50, 0.50, 0.49);   // steps and plinths are a worn grey, darker than the walls
  wetMats.push(M.stone, M.trim, M.granite, M.carve);

  // ------------------------------------------------------------ geometry helpers; a "bag" collects parts by material
  const bag = () => new Map();
  function add(B, g, mat) { let q = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(q.attributes)) if (k !== 'position' && k !== 'normal' && !(k === 'uv' && mat === M.carve)) q.deleteAttribute(k); q.clearGroups(); let a = B.get(mat); if (!a) B.set(mat, a = []); a.push(q); return q; }
  const box = (B, mat, x, y, z, w, h, d, r = 0) => { const g = r ? new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2.1, h / 2.1, d / 2.1)) : new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return add(B, g, mat); };
  // carved and turned parts keep their own texture coordinates, scaled to metres
  const carve = (B, g, x = 0, y = 0, z = 0, su = 1, sv = 1) => { const uv = g.attributes.uv; if (uv) for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su / 3, uv.getY(i) * sv / 3); g.translate(x, y, z); return add(B, g, M.carve); };
  const lathe = (B, mat, x, y, z, pts, seg) => { const g = new THREE.LatheGeometry(pts.map(p => V2(p[0], p[1])), seg); if (mat === M.carve) return carve(B, g, x, y, z, 1.6, 0.8); g.translate(x, y, z); return add(B, g, mat); };
  const prism = (B, mat, pts, depth, z, bevel = 0) => { const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(p => V2(p[0], p[1]))), { depth: depth - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1, curveSegments: 12 }); g.translate(0, 0, z + bevel); return add(B, g, mat); };
  function sweep(B, mat, path, profile, z, closed = false) {
    const n = path.length, P = [], I = [];
    for (let i = 0; i < n; i++) { const a = path[(i - 1 + n) % n], b = path[i], c = path[(i + 1) % n], d0 = (i > 0 || closed) ? V2(b[0] - a[0], b[1] - a[1]).normalize() : null, d1 = (i < n - 1 || closed) ? V2(c[0] - b[0], c[1] - b[1]).normalize() : null, e0 = d0 || d1, e1 = d1 || d0, n0 = V2(-e0.y, e0.x), m = n0.clone().add(V2(-e1.y, e1.x)).normalize(), k = 1 / Math.max(0.3, m.dot(n0));
      for (const [o, out] of profile) P.push(b[0] + m.x * o * k, b[1] + m.y * o * k, z + out); }
    const L = profile.length, segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) { const a = i * L, b = ((i + 1) % n) * L; for (let j = 0; j < L - 1; j++) I.push(a + j, b + j, a + j + 1, b + j, b + j + 1, a + j + 1); }
    if (!closed) for (const [end, flip] of [[0, false], [(n - 1) * L, true]]) for (let j = 1; j < L - 1; j++) flip ? I.push(end, end + j + 1, end + j) : I.push(end, end + j, end + j + 1);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); const flat = g.toNonIndexed(); flat.computeVertexNormals(); return add(B, flat, mat);
  }
  const run = (B, mat, x0, x1, y, z, profile) => sweep(B, mat, [[x0, y], [x1, y]], [[0, 0], ...profile, [profile[profile.length - 1][0], 0]], z);
  const CORNICE = [[0, 0.05], [0.06, 0.06], [0.07, 0.11], [0.13, 0.16], [0.16, 0.17], [0.17, 0.36], [0.28, 0.37], [0.29, 0.40], [0.34, 0.44], [0.40, 0.52], [0.42, 0.52], [0.43, 0.02]];
  const ARCHI = [[0, 0], [0, 0.035], [-0.05, 0.045], [-0.055, 0.075], [-0.12, 0.08], [-0.13, 0.11], [-0.17, 0.11], [-0.175, 0]];

  // ------------------------------------------------------------ modules, built on demand and shared
  const modules = new Map(), bakeGeos = new Map();   // bakeGeos: module key + material role -> shared geometry/material for precompiled tiles
  function module(key, build, far) { let m = modules.get(key); if (m) return m; const B = bag(); build(B); m = [...B].map(([mat, list]) => { const g = mergeGeometries(list, false); g.userData.keep = true; list.forEach(q => q.dispose()); return [g, mat]; }); m.key = key;
    if (far) { const F = bag(); far(F); for (const [g, mat] of m) if (F.has(mat)) { g.userData.low = mergeGeometries(F.get(mat), false); g.userData.low.userData.keep = true; } }   // a hand-made version for the distance
   
    m.forEach(([g, mat], slot) => { const [use, role] = REMAP.get(mat) || [mat, null]; g.userData.slot = (role || '') + '#' + slot; bakeGeos.set(key + '|' + g.userData.slot, { g, mat: use }); });   // several parts can share a role, so the slot tells them apart
    modules.set(key, m); return m; }
  const FRAME_Z = -0.27;
  function sashes(B, w, h, arched) {
    const t = 0.07, r = w / 2, spring = h - (arched ? r : 0), z = FRAME_Z;
    const outline = arched ? [[-r, 0], [-r, spring], ...Array.from({ length: 15 }, (_, i) => { const a = PI - (i + 1) / 16 * PI; return [Math.cos(a) * r, spring + Math.sin(a) * r]; }), [r, spring], [r, 0]] : [[-r, 0], [-r, h], [r, h], [r, 0]];
    sweep(B, M.white, outline, [[0, -0.02], [0, 0.07], [-t, 0.07], [-t, -0.02]], z, true);
    const mid = spring * 0.52;
    for (const [y0, y1, dz] of [[t, mid, 0.0], [mid, spring, 0.04]]) {
      box(B, M.white, 0, y0 + 0.032, z + dz, w - 2 * t, 0.064, 0.045); box(B, M.white, 0, y1 - 0.027, z + dz, w - 2 * t, 0.054, 0.045);
      for (let i = 1; i < 3; i++) box(B, M.white, -r + t + (w - 2 * t) * i / 3, (y0 + y1) / 2, z + dz, 0.022, y1 - y0, 0.035);
      box(B, M.white, 0, (y0 + y1) / 2, z + dz, w - 2 * t, 0.022, 0.035);
    }
    if (arched) { box(B, M.white, 0, spring, z + 0.04, w - 2 * t, 0.065, 0.05); for (let i = 1; i < 6; i++) { const g = new THREE.BoxGeometry(r - t, 0.022, 0.035); g.translate((r - t) / 2, 0, 0); g.rotateZ(i / 6 * PI); g.translate(0, spring, z + 0.035); add(B, g, M.white); } }
  }
  const rectWindow = (w, h, kind) => module(`rect${w}_${h}_${kind}`, B => {
    const r = w / 2; sashes(B, w, h, false);
    sweep(B, M.trim, [[r, 0], [r, h], [-r, h], [-r, 0]], ARCHI.map(([o, d]) => [-o, d]), 0.0);
    run(B, M.trim, -r - 0.25, r + 0.25, -0.17, 0, [[0, 0.12], [0.04, 0.17], [0.12, 0.2], [0.17, 0.2]]);
    for (const e of [-1, 1]) { const g = prism(B, M.trim, [[-0.07, 0], [0.07, 0], [0.1, 0.3], [-0.1, 0.3]], 0.14, -0.01, 0.015); g.translate(e * (r + 0.06), -0.47, 0); }
    if (kind === 'plain') { const g = prism(B, M.trim, [[-0.09, 0], [0.09, 0], [0.14, 0.34], [-0.14, 0.34]], 0.22, -0.02, 0.015); g.translate(0, h - 0.03, 0); return; }
    const hy = h + 0.2; box(B, M.trim, 0, hy + 0.1, 0.04, w + 0.32, 0.2, 0.1); run(B, M.trim, -r - 0.3, r + 0.3, hy + 0.21, 0, [[0, 0.14], [0.05, 0.23], [0.1, 0.27], [0.13, 0.27]]);
    for (const e of [-1, 1]) { const g = prism(B, M.trim, [[-0.07, 0.36], [0.07, 0.36], [0.05, 0.05], [0, 0], [-0.05, 0.05]], 0.22, -0.02, 0.012); g.translate(e * (r + 0.2), hy - 0.14, 0); }
    const wide = r + 0.36, y = hy + 0.34;
    if (kind === 'tri') { prism(B, M.stone, [[-wide + 0.1, y], [wide - 0.1, y], [0, y + 0.4]], 0.18, 0); sweep(B, M.trim, [[-wide, y - 0.02], [0, y + 0.43], [wide, y - 0.02]], [[0, 0], [0, 0.1], [0.05, 0.13], [0.06, 0.24], [0.14, 0.26], [0.14, 0]], 0); }
    else { const rise = 0.44, R = (wide * wide + rise * rise) / (2 * rise), a = Math.asin(wide / R), arc = Array.from({ length: 17 }, (_, k) => { const t = -a + 2 * a * k / 16; return [Math.sin(t) * R, y + Math.cos(t) * R - (R - rise)]; }); prism(B, M.stone, arc, 0.18, 0); sweep(B, M.trim, arc, [[0, 0], [0, 0.1], [0.05, 0.13], [0.06, 0.24], [0.14, 0.26], [0.14, 0]], 0); }
  });
  function voussoirs(B, w, h) { const r = w / 2 + 0.02, cy = h - w / 2, N = 11;
    for (let k = 0; k < N; k++) { const a0 = PI * k / N + 0.008, a1 = PI * (k + 1) / N - 0.008, key = k === 5, R = r + (key ? 0.64 : 0.5), pt = (a, q) => [Math.cos(a) * q, cy + Math.sin(a) * q];
      prism(B, key ? M.trim : M.stone, [pt(a0, r), pt(a0, R), pt((a0 + a1) / 2, R + 0.004), pt(a1, R), pt(a1, r)], key ? 0.34 : 0.2, key ? -0.12 : -0.08, 0.022); }
    for (const e of [-1, 1]) run(B, M.trim, e < 0 ? -r - 0.46 : r - 0.03, e < 0 ? -r + 0.03 : r + 0.46, cy - 0.16, 0.08, [[0, 0.05], [0.06, 0.09], [0.15, 0.1]]); }
  const archWindow = (w, h, rich) => module(`arch${w}_${h}_${rich}`, B => { sashes(B, w, h, true); if (rich) voussoirs(B, w, h); else sweep(B, M.trim, Array.from({ length: 13 }, (_, i) => { const a = PI - i / 12 * PI; return [Math.cos(a) * w / 2, h - w / 2 + Math.sin(a) * w / 2]; }), ARCHI.map(([o, d]) => [-o, d]), 0);
    run(B, M.trim, -w / 2 - 0.12, w / 2 + 0.12, -0.17, 0.0, [[0, 0.16], [0.05, 0.22], [0.16, 0.24]]); });
  function lantern(B, x, y, z, s) { const P = (a, b) => [a * s, b * s];
    lathe(B, M.iron, x, y - 0.4 * s, z, [P(0.001, 0), P(0.05, 0.02), P(0.03, 0.07), P(0.1, 0.1), P(0.13, 0.13)], 6);
    for (let i = 0; i < 6; i++) { const g = new THREE.CylinderGeometry(0.011 * s, 0.011 * s, 0.48 * s, 5); g.translate(0, 0.23 * s, 0); g.rotateZ(-0.23); g.translate(0.13 * s, 0, 0); g.rotateY(i / 6 * TAU); g.translate(x, y - 0.27 * s, z); add(B, g, M.iron); }
    lathe(B, M.iron, x, y + 0.19 * s, z, [P(0.27, 0), P(0.29, 0.03), P(0.2, 0.08), P(0.12, 0.17), P(0.06, 0.19), P(0.07, 0.23), P(0.02, 0.27), P(0.035, 0.31), P(0.001, 0.38)], 6);
    const g = new THREE.CylinderGeometry(0.06 * s, 0.075 * s, 0.34 * s, 8); g.translate(x, y - 0.06 * s, z); add(B, g, M.lamp); }
  const doorway = () => module('door', B => {
    const w = 1.86, h = 3.68, r = w / 2, spring = h - r;
    box(B, M.door, 0, spring / 2, -0.34, w, spring, 0.1);
    for (const e of [-1, 1]) for (const [py, ph] of [[0.14, 0.7], [0.98, 0.9], [2.02, 0.52]]) { const cx = e * w / 4; sweep(B, M.door, [[cx - 0.3, py], [cx + 0.3, py], [cx + 0.3, py + ph], [cx - 0.3, py + ph]].reverse(), [[0, 0], [0, 0.045], [0.035, 0.05], [0.075, 0.012], [0.075, 0]], -0.29, true); box(B, M.door, cx, py + ph / 2, -0.285, 0.36, ph - 0.24, 0.04, 0.015); }
    box(B, M.iron, 0, spring / 2, -0.28, 0.02, spring, 0.03);
    for (const e of [-1, 1]) { const k = new THREE.SphereGeometry(0.048, 12, 8); k.translate(e * 0.11, 1.2, -0.23); add(B, k, M.brass); box(B, M.brass, e * 0.11, 1.42, -0.275, 0.05, 0.12, 0.02, 0.008); }
    box(B, M.brass, -w / 4, 0.9, -0.275, 0.34, 0.08, 0.025, 0.01); box(B, M.brass, 0, 0.07, -0.27, w - 0.1, 0.1, 0.03);
    const t = new THREE.TorusGeometry(0.075, 0.016, 8, 20); t.translate(w / 4, 1.78, -0.26); add(B, t, M.brass);
    box(B, M.white, 0, spring + 0.05, -0.28, w, 0.13, 0.14, 0.02);
    const fan = Array.from({ length: 19 }, (_, i) => { const a = PI - i / 18 * PI; return [Math.cos(a) * (r - 0.03), spring + 0.1 + Math.sin(a) * (r - 0.13)]; });
    sweep(B, M.white, fan, [[0, 0], [0, 0.08], [-0.06, 0.08], [-0.06, 0]], -0.29);
    for (let i = 1; i < 8; i++) { const g = new THREE.BoxGeometry(r - 0.12, 0.022, 0.035); g.translate((r - 0.12) / 2, 0, 0); g.rotateZ(i / 8 * PI); g.translate(0, spring + 0.11, -0.27); add(B, g, M.white); }
    voussoirs(B, w + 0.04, h + 0.03);
    for (let i = 0; i < 3; i++) box(B, M.granite, 0, -0.29 + i * 0.11 + 0.055, 0.7 - i * 0.28, 3 - i * 0.32, 0.12, 0.62, 0.02);
    box(B, M.granite, 0, -0.02, -0.04, 2.3, 0.07, 0.5, 0.015);
    for (const e of [-1, 1]) { const bx = e * 1.52; box(B, M.stone, bx, 1.78, 0.16, 0.34, 3.5, 0.2, 0.03); for (let i = 0; i < 4; i++) box(B, M.trim, bx, 0.16 + i * 0.1, 0.28 - i * 0.012, 0.44 - i * 0.03, 0.1, 0.1, 0.02);
      const g = prism(B, M.trim, [[0, 0], [0.12, 0.02], [0.18, 0.2], [0.34, 0.34], [0.52, 0.5], [0.56, 0.74], [0, 0.74]], 0.24, -0.12, 0.02); g.rotateY(-PI / 2); g.translate(bx, 3.2, 0.2);
      lantern(B, e * 2.02, 2.15, 0.46, 0.8); box(B, M.iron, e * 2.02, 1.9, 0.28, 0.05, 0.05, 0.38); }
    run(B, M.trim, -1.82, 1.82, 3.94, 0.1, [[0, 0.1], [0.05, 0.14], [0.08, 0.55], [0.18, 0.57], [0.2, 0.62], [0.28, 0.68], [0.3, 0.68]]);
  });
  const block = () => module('block', B => box(B, M.stone, 0, 0, 0, 1.1, 0.43, 0.16, 0.028));
  const dentil = () => module('dentil', B => box(B, M.trim, 0, 0, 0, 0.095, 0.14, 0.16, 0.008));
  const modillion = () => module('modillion', B => { box(B, M.trim, 0, 0, 0, 0.17, 0.12, 0.36, 0.025); const s = new THREE.CylinderGeometry(0.065, 0.065, 0.17, 10); s.rotateZ(PI / 2); s.translate(0, -0.05, 0.12); add(B, s, M.trim); });
  const baluster = () => module('baluster', B => lathe(B, M.carve, 0, 0, 0, [[0.085, 0], [0.085, 0.07], [0.055, 0.09], [0.045, 0.13], [0.075, 0.2], [0.105, 0.3], [0.095, 0.38], [0.055, 0.5], [0.04, 0.62], [0.05, 0.68], [0.075, 0.7], [0.075, 0.76]], 10));
  const pier = () => module('pier', B => { box(B, M.stone, 0, 0.54, 0, 0.5, 0.78, 0.36, 0.02); box(B, M.trim, 0, 1.14, 0, 0.6, 0.1, 0.46, 0.015); lathe(B, M.carve, 0, 1.19, 0, [[0.14, 0], [0.15, 0.05], [0.06, 0.09], [0.06, 0.14], [0.2, 0.24], [0.23, 0.38], [0.17, 0.46], [0.19, 0.5], [0.08, 0.56], [0.1, 0.62], [0.02, 0.72]], 14); });
  const R = 0.31;
  const colBase = () => module('colbase', B => { box(B, M.trim, 0, 0.09, 0, R * 2.9, 0.18, R * 2.9, 0.015); lathe(B, M.carve, 0, 0.18, 0, [[R * 1.38, 0], [R * 1.42, 0.045], [R * 1.36, 0.09], [R * 1.18, 0.105], [R * 1.1, 0.15], [R * 1.18, 0.19], [R * 1.24, 0.215], [R * 1.18, 0.245], [R * 1.02, 0.27]], 28); });
  const shaft = () => module('shaft', B => { const g = new THREE.CylinderGeometry(1, 1, 1, 80, 8, true), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const v = p.getY(i) + 0.5, a = Math.atan2(p.getZ(i), p.getX(i)), flute = v > 0.01 && v < 0.99 ? Math.pow(Math.abs(Math.sin(a * 10)), 0.55) : 0.2, q = R * (1 - 0.14 * v * v) * (1 - 0.09 * flute); p.setX(i, Math.cos(a) * q); p.setZ(i, Math.sin(a) * q); }
    g.computeVertexNormals(); carve(B, g, 0, 0.5, 0, 2, 7); });
  function leaf(len, wid) { const g = new THREE.PlaneGeometry(wid, len, 4, 7), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const v = p.getY(i) / len + 0.5, u = p.getX(i) / wid, taper = Math.sin(Math.min(1, v * 0.9 + 0.12) * PI) * (1 + 0.22 * Math.abs(Math.sin(v * 17))); p.setXYZ(i, u * wid * taper, v * len, v * v * v * len * 0.55 - Math.abs(u) * 0.03); } g.computeVertexNormals();
    const f = g.toNonIndexed(), back = f.clone(), q = back.attributes.position; for (let i = 0; i < q.count; i += 3) { const a = [q.getX(i), q.getY(i), q.getZ(i)]; q.setXYZ(i, q.getX(i + 1), q.getY(i + 1), q.getZ(i + 1)); q.setXYZ(i + 1, ...a); } back.translate(0, 0, -0.012); back.computeVertexNormals(); return mergeGeometries([f, back]); }
  const CAP = R * 2.15;
  const capital = () => module('capital', B => { const tr = R * 0.86;
    lathe(B, M.carve, 0, 0, 0, [[tr, 0], [tr * 1.12, 0.025], [tr * 1.12, 0.055], [tr * 0.98, 0.07], [tr * 0.96, CAP * 0.45], [tr * 1.16, CAP * 0.72], [tr * 1.42, CAP * 0.82]], 24);
    for (const [ly, len, lean, off] of [[0.06, CAP * 0.46, 0.04, 0], [0.1, CAP * 0.68, 0.1, PI / 8]]) for (let i = 0; i < 8; i++) { const l = leaf(len, R * 0.62); l.rotateX(lean); l.translate(0, ly, tr); l.rotateY(i / 8 * TAU + off); carve(B, l); }
    for (let i = 0; i < 4; i++) { const a = i * PI / 2 + PI / 4; for (const s of [0.1, 0.06]) { const t = new THREE.TorusGeometry(s, 0.02, 6, 14); t.rotateY(PI / 2); t.rotateY(a); carve(B, t, Math.sin(a) * tr * 1.5, CAP * 0.74, Math.cos(a) * tr * 1.5); } }
    box(B, M.trim, 0, CAP * 0.91, 0, R * 2.85, CAP * 0.12, R * 2.85, 0.012); box(B, M.trim, 0, CAP * 0.975, 0, R * 3, CAP * 0.05, R * 3, 0.008); });
  // railings from across the street: square bars and plain points, evenly spaced
  const plainRails = (n, gap, w, y0, y1, tip, rails, post) => B => { for (const y of rails) { const g = new THREE.BoxGeometry(w, 0.045, 0.045); g.translate(0, y, 0); add(B, g, M.iron); }
    for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * gap, g = new THREE.CylinderGeometry(0.018, 0.018, y1 - y0, 4, 1, true), t = new THREE.ConeGeometry(0.032, tip, 4, 1, true); g.translate(x, (y0 + y1) / 2, 0); t.translate(x, y1 + tip / 2 - 0.01, 0); add(B, g, M.iron); add(B, t, M.iron); }
    if (post) { const g = new THREE.CylinderGeometry(0.04, 0.045, 1.3, 5, 1, true); g.translate(-0.54, 0.7, 0); add(B, g, M.iron); } };
  const railing = () => module('railing', B => { box(B, M.granite, 0, 0.06, 0, 1.08, 0.12, 0.24, 0.02); for (const y of [0.26, 1.04]) box(B, M.iron, 0, y, 0, 1.08, 0.045, 0.045);
    for (let i = 0; i < 8; i++) { const x = -0.54 + 0.0675 + i * 0.135, g = new THREE.CylinderGeometry(0.012, 0.012, 1.08, 6); g.translate(x, 0.64, 0); add(B, g, M.iron); lathe(B, M.iron, x, 1.17, 0, [[0.012, 0], [0.028, 0.025], [0.012, 0.045], [0.032, 0.07], [0.001, 0.17]], 6); }
    lathe(B, M.iron, -0.54, 0.1, 0, [[0.05, 0], [0.036, 0.06], [0.036, 1.12], [0.055, 1.15], [0.03, 1.2], [0.06, 1.28], [0.04, 1.36], [0.001, 1.39]], 10); }, plainRails(8, 0.135, 1.08, 0.1, 1.18, 0.15, [0.26, 1.04], true));

  // ------------------------------------------------------------ dressing the walls of one building
  // each wall: a, c (ends), nx, nz (outward), L, y0, y1, base, grand (faces the street), top, door, banq, open, seed, ground(s) = terrain height above base
  function* buildGen(walls, scene) {
    const solid = bag(), inst = new Map(), GL = { p: [], n: [], u: [], r: [] };
    const m4 = new THREE.Matrix4(), local = new THREE.Matrix4(), frame = new THREE.Matrix4(), q = new THREE.Quaternion();
    for (const w of walls) {
      const { L, y0, y1, grand, banq, open, nx, nz } = w; let tx = nz, tz = -nx, o = w.a; if ((w.c[0] - w.a[0]) * tx + (w.c[1] - w.a[1]) * tz < 0) o = w.c;
      frame.makeBasis(V3(tx, 0, tz), V3(0, 1, 0), V3(nx, 0, nz)).setPosition(o[0], w.base, o[1]);
      const B = bag();
      const place = (mod, x, y, z, sx = 1, sy = 1, sz = 1) => { local.compose(V3(x, y, z), q.identity(), V3(sx, sy, sz)); m4.multiplyMatrices(frame, local); let a = inst.get(mod); if (!a) inst.set(mod, a = []); a.push(m4.clone()); };
      const ground = y0 < 0.1, nb = Math.max(1, Math.round(L / 3.3)), cw = L / nb, gAt = s => w.ground(o[0] + tx * s + nx * 0.6, o[1] + tz * s + nz * 0.6);
      const holes = [], glass = (pts) => { const shape = pts.map(p => V2(p[0], p[1])); for (const tri of THREE.ShapeUtils.triangulateShape(shape, [])) { const v = tri.map(i => pts[i]); const area = (v[1][0] - v[0][0]) * (v[2][1] - v[0][1]) - (v[1][1] - v[0][1]) * (v[2][0] - v[0][0]); if (area < 0) v.reverse();
          for (const [s, y] of v) { const p = V3(s, y, -0.25).applyMatrix4(frame); GL.p.push(p.x, p.y, p.z); GL.n.push(nx, 0, nz); GL.u.push(p.x * tx + p.z * tz, y); GL.r.push(w.seed, 0, 0); } } };
      const archPts = (x, y, ww, h) => { const r = ww / 2; return [[x - r, y], [x + r, y], ...Array.from({ length: 13 }, (_, i) => { const a = i / 12 * PI; return [x + Math.cos(a) * r, y + h - r + Math.sin(a) * r]; })]; };
      const rectPts = (x, y, ww, h) => [[x - ww / 2, y], [x + ww / 2, y], [x + ww / 2, y + h], [x - ww / 2, y + h]];
      const GF = 4.9, doorBay = ground && w.door && grand && nb >= 1 && cw >= 2.2 ? Math.floor(nb / 2) : -1;
      // ground floor
      if (ground && open && L >= 2.4 && y1 >= 5.5) for (let j = 0; j < nb; j++) { const x = (j + 0.5) * cw, g = gAt(x);
        if (j === doorBay) { const y = g + 0.32, h = Math.min(3.68, GF - 0.6 - y); if (h > 3) { holes.push({ pts: archPts(x, y, 1.9, 3.7) }); place(doorway(), x, y, 0); glass(archPts(x, y + 2.84, 1.76, 0.8)); } continue; }
        const ww = cw >= 3 ? 1.6 : cw >= 2.4 ? 1.2 : 0; if (!ww || g > 1.1) continue; const y = Math.max(1.15, g + 0.8), h = Math.round((4.05 - y) * 5) / 5; if (h < 1.8) continue;
        holes.push({ pts: archPts(x, y, ww, h), x, y, w: ww, h, arch: true }); place(archWindow(ww, h, grand), x, y, 0); glass(archPts(x, y, ww, h)); }
      // upper floors
      const start = ground ? (y1 >= 5.5 ? GF : 0.6) : y0, head = y1 >= 8 ? 1.35 : 0.55, avail = y1 - head - start, rows = avail < 2.3 ? 0 : Math.max(1, Math.floor(avail / 3.5)), ch = avail / (rows || 1);
      const upper = [];
      if (open && L >= 2.4) for (let r = 0; r < rows; r++) { const ww = cw >= 2.9 ? 1.4 : cw >= 2.4 ? 1.15 : 0, h = Math.floor(Math.min(2.6, ch - (grand && r === 0 && ch > 3.4 ? 1.75 : 1.0)) * 4) / 4; if (!ww || h < 1) continue;
        const y = start + r * ch + Math.min(0.75, (ch - h) * 0.45);
        for (let j = 0; j < nb; j++) { const x = (j + 0.5) * cw, kind = grand && r === 0 && ch > 3.4 ? (j & 1 ? 'tri' : 'seg') : 'plain'; if (ground === false && gAt(x) > y - 0.4) continue;
          const hole = { pts: rectPts(x, y, ww, h), x, y, w: ww, h }; holes.push(hole); upper.push(hole); place(rectWindow(ww, h, kind), x, y, 0); glass(rectPts(x, y, ww, h)); } }
      // the wall itself, with real openings
      { const bottom = ground ? -3 : y0, s = new THREE.Shape([V2(0, bottom), V2(L, bottom), V2(L, y1), V2(0, y1)]);
        for (const h of holes) s.holes.push(new THREE.Path(h.pts.map(p => V2(p[0], p[1]))));
        const g = new THREE.ExtrudeGeometry(s, { depth: 0.45, bevelEnabled: false }); g.translate(0, 0, -0.45); add(B, g, M.stone); }
      // rusticated ground floor
      if (ground && y1 >= 5.5) {
        const g0 = Math.min(gAt(0.3), gAt(L / 2), gAt(L - 0.3));
        if (open) for (let row = 0, y = Math.max(0.52, g0 + 0.45); y + 0.43 <= GF - 0.32; row++, y += 0.43) { let spans = [[0, L]];
          for (const h of holes) { if (h.y > 4.5) continue; const hw = (h.w || 1.9) / 2 + 0.02; let half = 0; if (h.arch || !h.w) { const hh = h.h || 3.7, hy = h.y !== undefined ? h.y : 0.32, spring = hy + hh - hw; if (y + 0.43 > hy && y < spring) half = hw; else if (y >= spring - 0.01 && y < hy + hh + 0.5) half = Math.sqrt(Math.max(0, (hw + 0.48) ** 2 - (y - spring) ** 2)); } else if (y + 0.43 > h.y && y < h.y + h.h) half = hw;
            const hx = h.x !== undefined ? h.x : (doorBay + 0.5) * cw; if (half) spans = spans.flatMap(([a, b]) => hx - half >= b || hx + half <= a ? [[a, b]] : [[a, hx - half], [hx + half, b]].filter(([c, d]) => d - c > 0.06)); }
          if (!grand && row % 2) continue;
          for (const [a, b] of spans) { let x = a; const first = (row % 2) * 0.55; while (x < b - 0.02) { let len = x === a && first ? Math.min(first, b - a) : 1.1; if (b - x - len < 0.35) len = b - x; place(block(), x + len / 2, y + 0.215, grand ? 0.05 : -0.04, Math.max(0.05, len - 0.035) / 1.1, 0.9, 1); x += len; } } }
        box(B, M.granite, L / 2, g0 - 0.2, 0.06, L, 1.3 + Math.max(0, 0.1 - g0), 0.2, 0.02);
        run(B, M.trim, -0.1, L + 0.1, GF - 0.32, 0, CORNICE);
      }
      // ashlar joints on the upper wall
      if (grand) for (let y = start + 0.14; y < y1 - head - 0.4; y += 0.5) { let spans = [[0, L]]; for (const h of upper) if (y + 0.5 > h.y - 0.2 && y < h.y + h.h + 0.2) spans = spans.flatMap(([a, b]) => h.x - h.w / 2 - 0.16 >= b || h.x + h.w / 2 + 0.16 <= a ? [[a, b]] : [[a, h.x - h.w / 2 - 0.16], [h.x + h.w / 2 + 0.16, b]]);
        const row = Math.round(y / 0.5); for (const [a, b] of spans) { let x = a; if (row % 2 && b - a > 0.5) { place(block(), x + 0.2, y + 0.25, -0.055, 0.39 / 1.1, 1.14, 0.9); x += 0.4; } while (x < b - 0.05) { const len = Math.min(1.1, b - x); place(block(), x + len / 2, y + 0.25, -0.055, Math.max(0.05, len - 0.012) / 1.1, 1.14, 0.9); x += len; } } }
      // the giant order: columns across the middle of a long front, pilasters elsewhere
      const tall = y1 - head - start;
      if (grand && tall >= 5 && L >= 3) { const split = banq || tall > 11 ? start + tall * 0.52 : null, centre = nb >= 7 ? [Math.floor(nb / 2) - 2, Math.floor(nb / 2) + 3] : nb >= 3 ? [0, nb] : [1, 0];
        if (split) { box(B, M.stone, L / 2, split, 0.12, L, 0.22, 0.24); run(B, M.trim, -0.1, L + 0.1, split + 0.1, 0.02, CORNICE.map(([y, d]) => [y * 0.75, d * 1.15])); }
        for (let j = 0; j <= nb; j++) { const x = Math.max(0.36, Math.min(L - 0.36, j * cw)), col = L >= 8 && (banq || (j >= centre[0] && j <= centre[1]));
          for (const [p, t] of split ? [[start + 0.1, split - 0.12], [split + 0.45, y1 - head]] : [[start + 0.1, y1 - head]]) { const hh = t - p; if (hh < 2) continue;
            if (col) { const sh = hh - 0.45 - CAP; place(colBase(), x, p, 0.34); place(shaft(), x, p + 0.45, 0.34, 1, sh, 1); place(capital(), x, p + 0.45 + sh, 0.34); }
            else { box(B, M.stone, x, p + hh / 2, 0.06, 0.52, hh, 0.14, 0.012); box(B, M.trim, x, p + 0.2, 0.1, 0.66, 0.34, 0.2, 0.025); box(B, M.trim, x, t - 0.1, 0.1, 0.66, 0.14, 0.24, 0.02); box(B, M.trim, x, t - 0.34, 0.07, 0.58, 0.3, 0.18, 0.05); } } } }
      // entablature
      if (y1 >= 8) { const e = y1 - 1.35, out = grand && L >= 8 ? 0.4 : 0.06;
        box(B, M.trim, L / 2, e + 0.17, out - 0.2, L + 0.05, 0.34, 0.5, 0.012); box(B, M.stone, L / 2, e + 0.56, out - 0.24, L, 0.44, 0.48, 0.01); box(B, M.trim, L / 2, e + 0.85, out - 0.2, L, 0.14, 0.44);
        if (grand) { for (let x = 0.1; x < L - 0.05; x += 0.17) place(dentil(), x, e + 0.85, out + 0.06); for (let x = 0.3; x < L - 0.2; x += 0.6) place(modillion(), x, e + 1.02, out + 0.2); }
        run(B, M.trim, -0.12, L + 0.12, e + 0.94, out, CORNICE);
        if (grand && w.top && !banq && L >= 24) { const wd = cw * 3 + 1.4, h = wd * 0.15, x = L / 2; prism(B, M.stone, [[x - wd / 2, y1 + 0.05], [x + wd / 2, y1 + 0.05], [x, y1 + 0.05 + h]], 0.7, out - 0.1);
          sweep(B, M.trim, [[x - wd / 2 - 0.1, y1 + 0.03], [x, y1 + h + 0.08], [x + wd / 2 + 0.1, y1 + 0.03]], [[0, 0], [0, 0.08], [0.06, 0.1], [0.08, 0.2], [0.17, 0.21], [0.2, 0.28], [0.25, 0.28], [0.25, 0]], out + 0.56);
          const t = new THREE.TorusGeometry(0.4, 0.07, 8, 30); carve(B, t, x, y1 + h * 0.38, out + 0.62); for (let i = 0; i < 36; i++) { const a = i / 36 * TAU, l = leaf(0.22, 0.1); l.rotateZ(a + (i % 2 ? 0.5 : -0.5)); carve(B, l, x + Math.cos(a) * 0.42, y1 + h * 0.38 + Math.sin(a) * 0.42, out + 0.65); } } }
      else if (y1 - y0 > 2) run(B, M.trim, -0.1, L + 0.1, y1 - 0.45, 0, CORNICE);
      if (w.top) {
        if (grand && L >= 4) { const y = y1 + 0.08, piers = Math.max(1, Math.round(L / (cw * 2))), gap = (L - 0.5) / piers, middle = !banq && L >= 24 && y1 >= 8 ? [L / 2 - cw * 1.5 - 0.9, L / 2 + cw * 1.5 + 0.9] : null;
          for (const [a, b] of middle ? [[0, middle[0]], [middle[1], L]] : [[0, L]]) { run(B, M.trim, a, b, y, -0.12, [[0, 0.24], [0.14, 0.26], [0.16, 0.2]]); run(B, M.trim, a, b, y + 0.92, -0.14, [[0, 0.24], [0.04, 0.3], [0.13, 0.31], [0.16, 0.22]]); for (let x = a + 0.25; x < b - 0.15; x += 0.29) place(baluster(), x, y + 0.16, 0.02); }
          for (let i = 0; i <= piers; i++) { const x = 0.25 + i * gap; if (!middle || x < middle[0] || x > middle[1]) place(pier(), x, y, 0.02); } }
        else box(B, M.stone, L / 2, y1 + 0.3, -0.2, L, 0.6, 0.3, 0.02);
      }
      // area railings
      if (grand && ground && open && L > 5 && w.railOK) { const door = doorBay >= 0 ? (doorBay + 0.5) * cw : -99; for (let x = 0.75; x < L - 0.6; x += 1.08) if (Math.abs(x - door) > 2.5) place(railing(), x, gAt(x) + 0.1, 1.05); }
      for (const [mat, list] of B) for (const g of list) { g.applyMatrix4(frame); add(solid, g, mat); }
      yield;
    }
    const out = [];
    for (const [mat, list] of solid) { const g = mergeGeometries(list, false); list.forEach(x => x.dispose()); g.computeBoundingSphere(); const mesh = new THREE.Mesh(g, mat); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); out.push(mesh); }
    for (const [mod, list] of inst) for (const [g, mat] of mod) { const im = new THREE.InstancedMesh(g, mat, list.length); list.forEach((m, i) => im.setMatrixAt(i, m)); im.computeBoundingSphere(); im.castShadow = mat !== M.white; im.receiveShadow = true; im.userData.shared = true; scene.add(im); out.push(im); }
    if (GL.p.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(GL.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(GL.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(GL.u, 2)); g.setAttribute('aRoom', new THREE.Float32BufferAttribute(GL.r, 3)); g.computeBoundingSphere(); const mesh = new THREE.Mesh(g, glassMat); mesh.receiveShadow = true; scene.add(mesh); out.push(mesh); }
    return out;
  }
  // synchronous wrapper for callers that need the full result immediately
  function build(walls, scene) { const it = buildGen(walls, scene); let r; do { r = it.next(); } while (!r.done); return r.value; }
  // ------------------------------------------------------------ the rest of the city: the same craft, tinted to each building
  const grey = surface([226, 224, 220], 0.7, 1.5), ashl = photoStone(new THREE.Color(0.9, 0.9, 0.9)), lift = 1.24;
  const tinted = (set, o = {}) => std({ color: new THREE.Color(lift, lift, lift), ...set, roughness: 1, normalScale: V2(0.55, 0.55), ...o });
  const wallStucco = worldUV(tinted(grey, { vertexColors: true })), wallAshlar = worldUV(tinted(ashl, { vertexColors: true, normalScale: V2(0.52, 0.52) }));
  const cTrim = worldUV(tinted(grey)), cCarve = applyLampHook(tinted(grey)), cPaint = std({ color: 0xffffff, roughness: 0.42 }), cDoor = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.12 });
  const cRub = applyLampHook(std({ color: 0xffffff, roughness: 0.88, normalMap: grey.normalMap })), pot = std({ color: 0xb0603f, roughness: 0.8 }), slateD = std({ color: 0x3d4550, roughness: 0.7 }), soil = std({ color: 0x1b1713, roughness: 0.95 });
  wetMats.push(wallStucco, wallAshlar, cTrim, cCarve, cRub);
  const REMAP = new Map([[M.trim, [cTrim, 'trim']], [M.stone, [cTrim, 'trim']], [M.carve, [cCarve, 'trim']], [M.white, [cPaint, 'paint']], [M.door, [cDoor, 'door']], [cRub, [cRub, 'rub']]]);

  // window frames sit just proud of the glass, which is 0.24 behind the face of the wall
  const cSash = (w, h, dp) => module(`csash${w}_${h}_${dp}`, B => { const t = new Map(); sashes(t, w, h, false); for (const [mat, list] of t) for (const g of list) { g.translate(0, 0, -dp + 0.05 - FRAME_Z); add(B, g, mat); } });
  const sill = (B, r, brackets = true) => { run(B, M.trim, -r - 0.14, r + 0.14, -0.15, 0, [[0, 0.1], [0.04, 0.16], [0.11, 0.19], [0.15, 0.19]]); if (brackets) for (const e of [-1, 1]) { const g = prism(B, M.trim, [[-0.05, 0], [0.05, 0], [0.075, 0.2], [-0.075, 0.2]], 0.11, -0.01, 0); g.translate(e * (r - 0.02), -0.35, 0); } };
  const surround = (w, h, kind) => module(`sur${w}_${h}_${kind}`, B => { const r = w / 2;
    if (kind === 'gauged') { sill(B, r, false); const n = 9, s = (w + 0.1) / n; for (let k = 0; k < n; k++) { const j = k - (n - 1) / 2, key = j === 0, x = j * s; prism(B, key ? M.trim : cRub, [[x - s * 0.47, h], [x + s * 0.47, h], [x * 1.17 + s * 0.55, h + (key ? 0.37 : 0.29)], [x * 1.17 - s * 0.55, h + (key ? 0.37 : 0.29)]], key ? 0.11 : 0.05, -0.005, 0); } return; }
    if (kind === 'sill') { sill(B, r); box(B, M.trim, 0, h + 0.08, 0.02, w + 0.2, 0.16, 0.07, 0.012); return; }
    if (kind === 'gothic') { sill(B, r); const rise = Math.min(0.72, Math.max(0.28, r * 0.62)), arc = [];
      for (let k = 0; k <= 8; k++) { const t = k / 8, x = r * Math.pow(1 - t, 1.32); arc.push([x, h + rise * t]); }
      for (let k = 7; k >= 0; k--) { const t = k / 8, x = r * Math.pow(1 - t, 1.32); arc.push([-x, h + rise * t]); }
      sweep(B, M.trim, [[r, 0], ...arc, [-r, 0]], ARCHI.map(([o, d]) => [-o, d]), 0.0);
      const g = prism(B, M.trim, [[-0.06, 0], [0.06, 0], [0.09, 0.34], [-0.09, 0.34]], 0.2, -0.02, 0.014); g.translate(0, h + rise + 0.02, 0); return; }
    sill(B, r); sweep(B, M.trim, [[r, 0], [r, h], [-r, h], [-r, 0]], ARCHI.map(([o, d]) => [-o, d]), 0.0);
    if (kind === 'archi') { const g = prism(B, M.trim, [[-0.08, 0], [0.08, 0], [0.12, 0.32], [-0.12, 0.32]], 0.2, -0.02, 0.014); g.translate(0, h - 0.04, 0); return; }
    const hy = h + 0.18; box(B, M.trim, 0, hy + 0.08, 0.035, w + 0.3, 0.16, 0.09); run(B, M.trim, -r - 0.27, r + 0.27, hy + 0.17, 0, [[0, 0.12], [0.04, 0.2], [0.09, 0.23], [0.12, 0.23]]);
    for (const e of [-1, 1]) { const g = prism(B, M.trim, [[-0.06, 0.32], [0.06, 0.32], [0.045, 0.04], [0, 0], [-0.045, 0.04]], 0.19, -0.02, 0.01); g.translate(e * (r + 0.19), hy - 0.13, 0); }
    const wide = r + 0.32, y = hy + 0.29;
    if (kind === 'tri') { prism(B, M.stone, [[-wide + 0.1, y], [wide - 0.1, y], [0, y + 0.34]], 0.15, 0); sweep(B, M.trim, [[-wide, y - 0.02], [0, y + 0.37], [wide, y - 0.02]], [[0, 0], [0, 0.09], [0.05, 0.12], [0.06, 0.2], [0.12, 0.22], [0.12, 0]], 0); }
    else if (kind === 'seg') { const rise = 0.36, R2 = (wide * wide + rise * rise) / (2 * rise), a = Math.asin(wide / R2), arc = Array.from({ length: 13 }, (_, k) => { const t = -a + 2 * a * k / 12; return [Math.sin(t) * R2, y + Math.cos(t) * R2 - (R2 - rise)]; }); prism(B, M.stone, arc, 0.15, 0); sweep(B, M.trim, arc, [[0, 0], [0, 0.09], [0.05, 0.12], [0.06, 0.2], [0.12, 0.22], [0.12, 0]], 0); }
  });
  const metalWin = (w, h, dp) => module(`metal${w}_${h}_${dp}`, B => { const z = -dp + 0.04, r = w / 2; for (const y of [0.03, h - 0.03, h * 0.7]) box(B, M.white, 0, y, z, w, 0.05, 0.07, 0.008); for (const x of [-r + 0.025, r - 0.025]) box(B, M.white, x, h / 2, z, 0.05, h, 0.09, 0.008); if (w > 0.9) box(B, M.white, 0, h / 2, z, 0.035, h, 0.06); box(B, M.white, 0.06, h * 0.36, z + 0.06, 0.025, 0.2, 0.025); box(B, M.white, 0, -0.025, -dp / 2, w, 0.04, dp + 0.08); });
  const spandrel = (w) => module(`span${w}`, B => { box(B, M.trim, 0, 0, 0.03, w, 0.1, 0.07, 0.015); box(B, M.trim, 0, -0.34, 0.0, w, 0.05, 0.035); });
  const fin = () => module('fin', B => { box(B, M.white, 0, 0.5, 0.11, 0.055, 1, 0.22, 0.012); });
  const shopfront = (w, h) => module(`shop${w}_${h}`, B => { const r = w / 2, z = -0.27, sr = 0.56;
    box(B, M.white, 0, sr / 2, z, w, sr, 0.1); const pw = Math.max(0.45, (w - 1.3) / 2);
    for (const x of [-r + pw / 2 + 0.06, r - pw / 2 - 0.06]) sweep(B, M.white, [[x - pw / 2 + 0.06, 0.12], [x - pw / 2 + 0.06, sr - 0.12], [x + pw / 2 - 0.06, sr - 0.12], [x + pw / 2 - 0.06, 0.12]], [[0, 0], [0, 0.03], [-0.025, 0.035], [-0.05, 0]], z + 0.05, true);
    box(B, M.white, 0, sr + 0.025, z + 0.07, w + 0.03, 0.06, 0.2, 0.012);
    for (const y of [h - 0.52, h - 0.05]) box(B, M.white, 0, y, z + 0.03, w, 0.085, 0.1, 0.012);
    for (let x = -r + 0.2; x < r - 0.1; x += 0.27) box(B, M.white, x, h - 0.285, z + 0.02, 0.025, 0.42, 0.04);
    const n = Math.max(2, Math.round(w / 0.75)); for (let i = 0; i <= n; i++) { const x = -r + 0.03 + i * (w - 0.06) / n; box(B, M.white, x, (sr + h - 0.55) / 2, z + 0.025, 0.045, h - 0.55 - sr, 0.065, 0.008); }
    for (const e of [-1, 1]) { const x = e * (r + 0.09); box(B, M.white, x, h / 2, -0.02, 0.2, h, 0.17, 0.018); box(B, M.white, x, 0.2, 0.03, 0.26, 0.4, 0.2, 0.02); sweep(B, M.white, [[x - 0.045, 0.6], [x - 0.045, h - 0.45], [x + 0.045, h - 0.45], [x + 0.045, 0.6]], [[0, 0], [0, 0.015], [-0.02, 0.02], [-0.025, 0]], 0.068, true); box(B, M.white, x, h - 0.12, 0.05, 0.25, 0.09, 0.22, 0.015); }
  });
  const shopDoor = h => module(`shopdoor${h}`, B => { const z = -0.2; box(B, M.door, 0, 0.45, z - 0.03, 0.98, 0.9, 0.06); for (const x of [-0.46, 0.46]) box(B, M.door, x, (h - 0.55) / 2, z, 0.1, h - 0.55, 0.09, 0.012); for (const y of [0.95, h - 0.9, h - 0.55]) box(B, M.door, 0, y, z, 0.92, 0.1, 0.09, 0.012);
    for (const e of [-0.22, 0.22]) sweep(B, M.door, [[e - 0.15, 0.17], [e - 0.15, 0.75], [e + 0.15, 0.75], [e + 0.15, 0.17]], [[0, 0], [0, 0.03], [-0.025, 0.035], [-0.045, 0]], z, true);
    box(B, M.brass, 0.31, 1.1, z + 0.09, 0.035, 0.34, 0.035, 0.012); box(B, M.brass, 0, 0.07, z + 0.05, 0.86, 0.1, 0.02); box(B, M.granite, 0, 0.02, -0.08, 1.12, 0.05, 0.42, 0.012); });
  const console_ = () => module('console', B => { const g = prism(B, M.trim, [[0, 0], [0.09, 0.02], [0.1, 0.18], [0.22, 0.3], [0.31, 0.52], [0.33, 0.7], [0, 0.7]], 0.2, -0.1, 0.015); g.rotateY(-PI / 2); g.translate(0, 0, 0.14); box(B, M.trim, 0, 0.75, 0.3, 0.28, 0.1, 0.4, 0.015); });
  // mews carriage doors: tall timber double doors with plank seams, a heavy frame and iron strap hinges
  const carriage = () => module('carriage', B => { const w = 2.6, h = 2.75, z = 0.05;
    box(B, M.door, 0, h / 2, z, w, h, 0.08);
    for (const e of [-0.65, 0.65]) for (const y of [0.42, 1.02, 1.62, 2.22]) box(B, M.door, e, y, z + 0.05, 1.1, 0.05, 0.03, 0.008);
    for (const x of [-1.3, 0, 1.3]) box(B, M.trim, x, h / 2, z + 0.04, 0.13, h, 0.11, 0.012);
    box(B, M.trim, 0, h + 0.08, z + 0.03, w + 0.3, 0.16, 0.14, 0.014);
    for (const e of [-1, 1]) for (const y of [0.55, 1.45, 2.3]) box(B, M.iron, e * 0.62, y, z + 0.08, 0.34, 0.06, 0.035); });
  const houseDoor = () => module('hdoor', B => { const w = 1.12, h = 2.2, z = 0.04;
    box(B, M.door, 0, h / 2, z, w, h, 0.07);
    for (const e of [-0.27, 0.27]) for (const [py, ph] of [[0.16, 0.55], [0.86, 0.66], [1.68, 0.36]]) { sweep(B, M.door, [[e - 0.18, py], [e - 0.18, py + ph], [e + 0.18, py + ph], [e + 0.18, py]], [[0, 0], [0, 0.032], [-0.025, 0.038], [-0.055, 0.008]], z + 0.034, true); box(B, M.door, e, py + ph / 2, z + 0.045, 0.2, ph - 0.18, 0.025, 0.01); }
    const knob = new THREE.SphereGeometry(0.038, 10, 8); knob.translate(0.43, 1.05, z + 0.1); add(B, knob, M.brass); box(B, M.brass, 0, 0.86 - 0.08, z + 0.045, 0.28, 0.06, 0.02, 0.008); const ring = new THREE.TorusGeometry(0.055, 0.012, 6, 16); ring.translate(0, 1.62, z + 0.075); add(B, ring, M.brass);
    box(B, soil, 0, h + 0.26, -0.01, w, 0.4, 0.05); box(B, M.white, 0, h + 0.04, z + 0.02, w, 0.09, 0.1, 0.012); for (let i = 1; i < 6; i++) { const g = new THREE.BoxGeometry(0.42, 0.018, 0.025); g.translate(0.21, 0, 0); g.rotateZ(i / 6 * PI); g.translate(0, h + 0.09, z + 0.03); add(B, g, M.white); }
    const arc = new THREE.TorusGeometry(0.42, 0.016, 6, 20, PI); arc.scale(1, 0.84, 1); arc.translate(0, h + 0.09, z + 0.03); add(B, arc, M.white);
    for (const e of [-1, 1]) { const x = e * (w / 2 + 0.14); box(B, M.trim, x, 0.2, 0.12, 0.26, 0.4, 0.22, 0.02); lathe(B, M.carve, x, 0.4, 0.12, [[0.11, 0], [0.1, 0.06], [0.085, 0.1], [0.082, 1.2], [0.068, 2.02], [0.1, 2.05], [0.075, 2.1], [0.105, 2.15]], 14); box(B, M.trim, x, 2.58, 0.12, 0.25, 0.08, 0.24, 0.01); box(B, M.trim, x, 2.62 - 0.02, 0.06, 0.2, 0.1, 0.12, 0.01); }
    box(B, M.trim, 0, 2.74, 0.1, w + 0.56, 0.18, 0.22, 0.012); run(B, M.trim, -w / 2 - 0.4, w / 2 + 0.4, 2.83, 0.08, [[0, 0.14], [0.05, 0.22], [0.1, 0.27], [0.14, 0.27]]);
    box(B, M.granite, 0, -0.07, 0.34, 1.7, 0.16, 0.7, 0.02); box(B, M.granite, 0, -0.2, 0.72, 1.9, 0.14, 0.34, 0.02);
    lantern(B, w / 2 + 0.52, 1.95, 0.2, 0.42); box(B, M.iron, w / 2 + 0.52, 1.95 - 0.2, 0.08, 0.03, 0.03, 0.2); });
  const STRING = [[0, 0.05], [0.05, 0.1], [0.11, 0.11], [0.13, 0.16], [0.18, 0.16], [0.2, 0.02]];
  const moulding = (kind) => module('mould' + kind, B => run(B, M.trim, -0.5, 0.5, 0, 0, kind === 'cornice' ? CORNICE : STRING));
  // a rusticated block one unit long: crisp chamfered arrises, so the joints read as clean shadow lines
  const chip = () => module('chip', B => { const g = new THREE.BoxGeometry(1, 1, 1, 3, 3, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { let x = p.getX(i), y = p.getY(i); const front = p.getZ(i) > 0; if (Math.abs(Math.abs(x) - 1 / 6) < 0.01) x = Math.sign(x) * (front ? 0.485 : 0.488); if (Math.abs(Math.abs(y) - 1 / 6) < 0.01) y = Math.sign(y) * (front ? 0.46 : 0.47); if (front && (Math.abs(x) > 0.495 || Math.abs(y) > 0.495)) p.setZ(i, 0.28); p.setX(i, x); p.setY(i, y); } const f = g.toNonIndexed(); f.computeVertexNormals(); add(B, f, M.trim); });
  const tooth = () => module('tooth', B => box(B, M.trim, 0, 0, 0, 0.11, 0.15, 0.17));
  const pil = () => module('pil', B => { box(B, M.trim, 0, 0.5, 0.045, 0.44, 1, 0.1, 0.008); });
  const pilCap = () => module('pilcap', B => { box(B, M.trim, 0, 0.05, 0.07, 0.56, 0.1, 0.17, 0.012); box(B, M.trim, 0, -0.1, 0.055, 0.48, 0.2, 0.13, 0.03); for (const e of [-1, 1]) { const t = new THREE.TorusGeometry(0.065, 0.02, 6, 12); t.translate(e * 0.19, -0.05, 0.13); add(B, t, M.trim); } });
  const pilBase = () => module('pilbase', B => { box(B, M.trim, 0, 0.09, 0.075, 0.6, 0.18, 0.17, 0.015); box(B, M.trim, 0, 0.23, 0.065, 0.52, 0.1, 0.14, 0.035); });
  const chimney = (rub) => module('chimney' + rub, B => { box(B, cRub, 0, 0.5, 0, 2.05, 1, 0.72); });
  const chimneyTop = () => module('chimtop', B => { box(B, cRub, 0, -0.16, 0, 2.16, 0.07, 0.83); box(B, M.trim, 0, 0.07, 0, 2.3, 0.15, 0.96, 0.02); box(B, M.trim, 0, 0.18, 0, 2.12, 0.08, 0.8, 0.015);
    for (const x of [-0.75, -0.25, 0.25, 0.75]) { lathe(B, pot, x, 0.2, 0, [[0.15, 0], [0.15, 0.07], [0.12, 0.1], [0.095, 0.48], [0.125, 0.51], [0.125, 0.57], [0.08, 0.57]], 12); } });
  const dormer = () => module('dormer', B => { box(B, M.trim, 0, 0, -0.12, 1.1, 1.42, 0.82, 0.015); box(B, soil, 0, 0, 0.3, 0.74, 0.98, 0.02); const t = new Map(); sashes(t, 0.76, 1.0, false); for (const [mat, list] of t) for (const g of list) { g.translate(0, -0.5, 0.33 - FRAME_Z); add(B, g, mat); }
    for (const e of [-1, 1]) box(B, M.trim, e * 0.47, -0.02, 0.33, 0.15, 1.2, 0.08, 0.015); sill(B, 0, false); run(B, M.trim, -0.62, 0.62, -0.62, 0.29, [[0, 0.07], [0.05, 0.12], [0.1, 0.12]]);
    prism(B, M.trim, [[-0.62, 0.7], [0.62, 0.7], [0, 1.12]], 0.14, 0.24); sweep(B, slateD, [[-0.72, 0.66], [0, 1.16], [0.72, 0.66]], [[0, 0], [0, 0.45], [0.09, 0.45], [0.09, 0]], -0.05); });
  const areaRail = () => module('arearail', B => { box(B, M.granite, 0, 0.04, 0, 1.0, 0.1, 0.16, 0.015); for (const y of [0.2, 0.92]) box(B, M.iron, 0, y, 0, 1.0, 0.046, 0.046); for (let i = 0; i < 7; i++) { const x = -0.43 + i * 0.1433, g = new THREE.CylinderGeometry(0.018, 0.018, 0.98, 6); g.translate(x, 0.56, 0); add(B, g, M.iron); lathe(B, M.iron, x, 1.04, 0, [[0.018, 0], [0.032, 0.025], [0.018, 0.045], [0.034, 0.065], [0.001, 0.15]], 6); }
    lathe(B, M.iron, -0.5, 0.08, 0, [[0.045, 0], [0.032, 0.05], [0.032, 0.98], [0.05, 1.01], [0.027, 1.05], [0.052, 1.12], [0.001, 1.22]], 8); }, plainRails(7, 0.1433, 1.0, 0.07, 1.05, 0.15, [0.2, 0.92], false));
  const sconce = () => module('sconce', B => { box(B, M.iron, 0, -0.12, 0.14, 0.035, 0.035, 0.3); const t = new THREE.TorusGeometry(0.12, 0.012, 5, 12, PI / 2); t.rotateY(-PI / 2); t.rotateX(PI); t.translate(0, -0.12, 0.02); add(B, t, M.iron); lantern(B, 0, 0.14, 0.32, 0.55); });

  // collects placements for a whole block of buildings, then makes one instanced mesh per part
  function collector() {
    const parts = new Map(), m4 = new THREE.Matrix4(), WHITE = new THREE.Color(1, 1, 1);
    function place(mod, p, tx, tz, sx, sy, sz, cols) {
      m4.makeBasis(V3(tx * sx, 0, tz * sx), V3(0, sy, 0), V3(-tz * sz, 0, tx * sz)).setPosition(p[0], p[1], p[2]);
      for (const [g, mat] of mod) { const [use, role] = REMAP.get(mat) || [mat, null]; let e = parts.get(g); if (!e) parts.set(g, e = { mat: use, tint: !!role, m: [], c: [], key: mod.key || '', role: role || '' }); e.m.push(m4.clone()); if (e.tint) e.c.push(cols[role] || WHITE); } }
    function finish(scene, shadow = false) { const out = []; for (const [g, e] of parts) { const im = new THREE.InstancedMesh(g, e.mat, e.m.length); e.m.forEach((m, i) => { im.setMatrixAt(i, m); if (e.tint) im.setColorAt(i, e.c[i]); }); im.computeBoundingSphere(); im.castShadow = shadow; im.receiveShadow = true; im.userData.shared = true; if (e.key) im.userData.bake = { key: e.key, role: g.userData.slot }; scene.add(im); out.push(im); } return out; }
    const matrix = (mod, m, cols) => { for (const [g, mat] of mod) { const [use, role] = REMAP.get(mat) || [mat, null]; let e = parts.get(g); if (!e) parts.set(g, e = { mat: use, tint: !!role, m: [], c: [], key: mod.key || '', role: role || '' }); e.m.push(m.clone()); if (e.tint) e.c.push(cols[role] || WHITE); } };
    return { place, matrix, finish };
  }
  // Recreate a lazily built module from its key (used when replaying precompiled facade instance batches).
  function warmBaked(key) {
    if (modules.has(key)) return;
    let m;
    if ((m = /^csash([\d.]+)_([\d.]+)_([\d.]+)$/.exec(key))) cSash(+m[1], +m[2], +m[3]);
    else if ((m = /^sur([\d.]+)_([\d.]+)_([a-z]+)$/.exec(key))) surround(+m[1], +m[2], m[3]);
    else if ((m = /^metal([\d.]+)_([\d.]+)_([\d.]+)$/.exec(key))) metalWin(+m[1], +m[2], +m[3]);
    else if ((m = /^span([\d.]+)$/.exec(key))) spandrel(+m[1]);
    else if ((m = /^shop([\d.]+)_([\d.]+)$/.exec(key))) shopfront(+m[1], +m[2]);
    else if ((m = /^shopdoor([\d.]+)$/.exec(key))) shopDoor(+m[1]);
    else if (key === 'door') doorway(); else if (key === 'hdoor') houseDoor(); else if (key === 'console') console_(); else if (key === 'carriage') carriage();
    else if (key.startsWith('mould')) moulding(key.slice(5));
    else if (key === 'chip') chip(); else if (key === 'tooth') tooth(); else if (key === 'pil') pil(); else if (key === 'pilcap') pilCap(); else if (key === 'pilbase') pilBase();
    else if (key === 'colbase') colBase(); else if (key === 'shaft') shaft(); else if (key === 'capital') capital(); else if (key === 'baluster') baluster(); else if (key === 'pier') pier();
    else if (key === 'chimney') chimney(''); else if (key === 'chimtop') chimneyTop(); else if (key === 'dormer') dormer(); else if (key === 'arearail') areaRail(); else if (key === 'sconce') sconce(); else if (key === 'fin') fin();
  }
  const city = { doorway, baluster, pier, colBase, shaft, capital, CAP, collector, cSash, surround, metalWin, spandrel, fin, shopfront, shopDoor, console: console_, houseDoor, carriage, moulding, chip, tooth, pil, pilCap, pilBase, chimney, chimneyTop, dormer, areaRail, sconce, wallStucco, wallAshlar, baked: (key, role) => bakeGeos.get(key + '|' + (role || '')), warmBaked };
  // ------------------------------------------------------------ street furniture, modelled once and stood wherever the map puts it
  const redP = new THREE.MeshPhysicalMaterial({ color: 0xa50f14, roughness: 0.42, clearcoat: 0.8, clearcoatRoughness: 0.18 }), oak = std({ color: 0x8a5f3c, roughness: 0.7, normalMap: grey.normalMap }), ivory = std({ color: 0xefe9da, roughness: 0.5, emissive: 0xfff2cc, emissiveIntensity: 0.2 }), pane = std({ color: 0x27343a, roughness: 0.08, metalness: 0.7, transparent: true, opacity: 0.62 }), black = std({ color: 0x101214, roughness: 0.5, metalness: 0.4 });
  const lit = c => std({ color: c, emissive: c, emissiveIntensity: c === 0xff3b30 ? 1.2 : 0.06, roughness: 0.35 }), phases = [0, 1].map(() => [lit(0x4a0f0c), lit(0x4a3500), lit(0x08401a)]);
  const label = (text, w, h, bg, fg, font) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 3); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return std({ map: t, roughness: 0.55, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.18 }); };
  const teleM = label('TELEPHONE', 512, 80, '#efe9da', '#16130f', '600 50px "Gill Sans", Arial'), busM = label('BUS STOP', 256, 56, '#f4f2ec', '#a50f14', 'bold 36px "Gill Sans", Arial'), postM = label('POST OFFICE', 256, 48, '#efe9da', '#16130f', 'bold 27px Arial');
  const plate = (B, mat, w, h, x, y, z, ry = 0) => { const g = new THREE.PlaneGeometry(w, h); g.rotateY(ry); g.translate(x, y, z); const q = g.toNonIndexed(); q.clearGroups(); if (!mat.map) q.deleteAttribute('uv'); let a = B.get(mat); if (!a) B.set(mat, a = []); a.push(q); };
  const tube = (B, mat, x, y, z, r0, r1, h, n = 10) => { const g = new THREE.CylinderGeometry(r1, r0, h, n); g.translate(x, y + h / 2, z); return add(B, g, mat); };
  const ball = (B, mat, x, y, z, r, sx = 1, sy = 1, sz = 1) => { const g = new THREE.SphereGeometry(r, 12, 8); g.scale(sx, sy, sz); g.translate(x, y, z); return add(B, g, mat); };
  const ring = (B, mat, x, y, z, r, t, flat = true) => { const g = new THREE.TorusGeometry(r, t, 6, 24); if (flat) g.rotateX(PI / 2); g.translate(x, y, z); return add(B, g, mat); };
  // which of red, amber and green are showing on the lamp heads of one phase
  const setLights = (phase, show) => [[0xff3b30, 0x4a0f0c], [0xffab00, 0x4a3500], [0x23e27a, 0x08401a]].forEach(([on, off], i) => { const m = phases[phase][i], c = show[i] ? on : off; m.color.setHex(c); m.emissive.setHex(c); m.emissiveIntensity = show[i] ? 1.4 : 0.06; });
  const street = {
    setLights,
    lamp: head => module('s_lamp' + head.uuid, B => {
      lathe(B, M.iron, 0, 0, 0, [[0.24, 0], [0.25, 0.1], [0.19, 0.14], [0.2, 0.24], [0.15, 0.3], [0.16, 0.86], [0.19, 0.9], [0.12, 0.98], [0.095, 1.1], [0.1, 1.16], [0.075, 1.24], [0.055, 3.7], [0.085, 3.74], [0.06, 3.8], [0.045, 4.55], [0.08, 4.6], [0.03, 4.68]], 16);
      for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; box(B, M.iron, Math.sin(a) * 0.158, 0.58, Math.cos(a) * 0.158, 0.024, 0.46, 0.024); }
      box(B, M.iron, 0, 4.18, 0, 0.74, 0.035, 0.035); for (const e of [-1, 1]) { ball(B, M.brass, e * 0.37, 4.18, 0, 0.04); const t = new THREE.TorusGeometry(0.14, 0.014, 5, 16, PI); t.translate(e * 0.2, 4.18, 0); add(B, t, M.iron); }
      const T = new Map(); lantern(T, 0, 5.2, 0, 1.25); for (const [mat, list] of T) for (const g of list) add(B, g, mat === M.lamp ? head : mat); }),
    bench: () => module('s_bench', B => {
      for (let i = 0; i < 4; i++) box(B, oak, 0, 0.47, -0.19 + i * 0.13, 1.82, 0.035, 0.1, 0.01);
      for (let i = 0; i < 4; i++) { const g = new THREE.BoxGeometry(1.82, 0.085, 0.028); g.rotateX(-0.2); g.translate(0, 0.63 + i * 0.115, -0.285 - i * 0.024); add(B, g, oak); }
      for (const x of [-0.86, 0, 0.86]) { box(B, black, x, 0.23, 0.2, 0.06, 0.46, 0.06, 0.012); box(B, black, x, 0.5, -0.27, 0.06, 1.0, 0.06, 0.012); box(B, black, x, 0.43, -0.03, 0.055, 0.05, 0.5); if (x) { const t = new THREE.TorusGeometry(0.17, 0.028, 6, 14, PI); t.rotateY(PI / 2); t.translate(x, 0.47, 0.03); add(B, t, black); const a = new THREE.TorusGeometry(0.15, 0.024, 6, 12, PI); a.rotateY(PI / 2); a.rotateX(PI); a.translate(x, 0.28, -0.03); add(B, a, black); } }
      box(B, M.brass, 0, 0.86, -0.31, 0.2, 0.05, 0.01); }),
    bin: () => module('s_bin', B => { lathe(B, black, 0, 0, 0, [[0.27, 0], [0.285, 0.06], [0.255, 0.09], [0.27, 0.8], [0.3, 0.83], [0.3, 0.89], [0.24, 0.9]], 20); for (let i = 0; i < 18; i++) { const a = i / 18 * TAU; box(B, black, Math.sin(a) * 0.268, 0.45, Math.cos(a) * 0.268, 0.03, 0.66, 0.03); } for (const a of [0, PI / 2, PI, PI * 1.5]) box(B, black, Math.sin(a) * 0.24, 0.97, Math.cos(a) * 0.24, 0.05, 0.16, 0.05); lathe(B, black, 0, 1.04, 0, [[0.31, 0], [0.3, 0.05], [0.18, 0.13], [0.05, 0.16], [0.045, 0.2], [0.001, 0.22]], 20); for (const y of [0.16, 0.74]) ring(B, M.brass, 0, y, 0, 0.275, 0.009); }),
    bollard: () => module('s_bollard', B => { lathe(B, M.iron, 0, 0, 0, [[0.14, 0], [0.145, 0.05], [0.11, 0.08], [0.095, 0.14], [0.075, 0.72], [0.095, 0.74], [0.095, 0.78], [0.07, 0.8], [0.068, 0.84], [0.105, 0.9], [0.1, 0.96], [0.06, 1.01], [0.001, 1.025]], 16); for (const y of [0.745, 0.775]) ring(B, ivory, 0, y, 0, 0.094, 0.008); }),
    signal: (phase = 0) => module('s_signal' + phase, B => { const [sigR, sigA, sigG] = phases[phase]; lathe(B, black, 0, 0, 0, [[0.13, 0], [0.13, 0.28], [0.08, 0.34], [0.065, 3.0], [0.09, 3.02]], 12); box(B, black, 0, 3.42, 0, 0.34, 0.94, 0.3, 0.05); [[sigR, 3.71], [sigA, 3.42], [sigG, 3.13]].forEach(([m, y]) => { for (const e of [-1, 1]) { ball(B, m, 0, y, e * 0.148, 0.098, 1, 1, 0.3); const hood = new THREE.CylinderGeometry(0.118, 0.118, 0.16, 14, 1, true, -PI * 0.62, PI * 1.24); hood.rotateX(PI / 2); hood.rotateZ(PI); hood.rotateZ(PI); hood.translate(0, y + 0.012, e * 0.23); add(B, hood, black); } }); box(B, black, 0.14, 1.15, 0, 0.12, 0.26, 0.16, 0.02); ball(B, M.brass, 0.205, 1.11, 0, 0.022); ball(B, black, 0, 3.93, 0, 0.06); }),
    busStop: () => module('s_bus', B => { tube(B, M.iron, 0, 0, 0, 0.06, 0.05, 2.85, 12); tube(B, M.iron, 0, 0, 0, 0.1, 0.09, 0.22, 12); const disc = new THREE.CylinderGeometry(0.34, 0.34, 0.07, 28); disc.rotateX(PI / 2); disc.translate(0, 3.1, 0); add(B, disc, ivory); const t = new THREE.TorusGeometry(0.29, 0.055, 8, 32); t.translate(0, 3.1, 0); t.scale(1, 1, 0.8); add(B, t, redP); box(B, redP, 0, 3.1, 0, 0.86, 0.17, 0.095, 0.02); for (const e of [-1, 1]) plate(B, busM, 0.7, 0.14, 0, 3.1, e * 0.05, e < 0 ? PI : 0); box(B, black, 0, 1.55, 0, 0.42, 0.62, 0.09, 0.015); for (const e of [-1, 1]) { plate(B, ivory, 0.36, 0.55, 0, 1.55, e * 0.048, e < 0 ? PI : 0); for (let i = 0; i < 11; i++) box(B, black, -0.03, 1.77 - i * 0.043, e * 0.05, 0.24 - (i % 3) * 0.03, 0.009, 0.002); } box(B, redP, 0, 2.5, 0, 0.3, 0.2, 0.06, 0.012); }),
    bikeDock: () => module('s_bikedock', B => {
      // A short Santander Cycles-style dock row: red-framed bikes in black docking points on a low rail. Five bikes
      // keep the module light; a real station's full dock count is shown in the HUD hint instead.
      box(B, black, 0, 0.07, 0, 6.6, 0.14, 0.68, 0.02); box(B, redP, 0, 0.16, 0.36, 6.6, 0.09, 0.05, 0.015);
      tube(B, M.iron, 3.22, 0, -0.04, 0.045, 0.04, 1.75, 8); box(B, redP, 3.22, 1.8, -0.04, 0.4, 0.48, 0.07, 0.025); box(B, ivory, 3.22, 1.8, 0.0, 0.3, 0.12, 0.02, 0.01);
      const bar = (a, b, r = 0.026) => { const A = V3(...a), C = V3(...b), d = C.clone().sub(A), len = d.length(); const g = new THREE.CylinderGeometry(r, r, len, 5); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.normalize())); g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); add(B, g, redP); };
      for (let i = 0; i < 5; i++) {
        const x = -2.2 + i * 1.1;
        box(B, black, x, 0.46, -0.08, 0.09, 0.92, 0.1, 0.018); box(B, redP, x, 0.95, -0.08, 0.19, 0.15, 0.11, 0.018);
        for (const zz of [-0.44, 0.44]) { const g = new THREE.TorusGeometry(0.3, 0.032, 4, 10); g.rotateY(PI / 2); g.translate(x, 0.35, zz); add(B, g, M.iron); }
        bar([x, 0.35, -0.44], [x, 0.86, -0.12]); bar([x, 0.35, 0.44], [x, 0.88, 0.16]); bar([x, 0.86, -0.12], [x, 0.88, 0.16]);
        bar([x, 0.38, 0.02], [x, 0.35, -0.44]); bar([x, 0.38, 0.02], [x, 0.88, 0.16]); bar([x, 0.88, 0.16], [x, 1.03, 0.2], 0.022);
        box(B, black, x, 0.93, -0.15, 0.13, 0.05, 0.27, 0.02); box(B, black, x, 1.03, 0.2, 0.46, 0.045, 0.045, 0.02);
        box(B, black, x, 0.8, 0.31, 0.25, 0.15, 0.22, 0.02);
      }
    }),
    phoneBox: () => module('s_phone', B => { box(B, M.granite, 0, 0.04, 0, 1.1, 0.1, 1.1, 0.012);
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { box(B, redP, x * 0.45, 1.2, z * 0.45, 0.14, 2.25, 0.14, 0.022); for (const o of [-0.035, 0.035]) { box(B, redP, x * 0.45 + o, 1.2, z * 0.522, 0.025, 2.15, 0.012); box(B, redP, x * 0.522, 1.2, z * 0.45 + o, 0.012, 2.15, 0.025); } }
      for (let f = 0; f < 4; f++) { const a = f * PI / 2, push = (mat, u, v, o, w, h, d, r = 0.006) => { const g = r ? new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2.1, h / 2.1, d / 2.1)) : new THREE.BoxGeometry(w, h, d); g.translate(u, v, o); g.rotateY(a); add(B, g, mat); };
        push(redP, 0, 0.27, 0.45, 0.78, 0.36, 0.06); push(redP, 0, 2.16, 0.45, 0.78, 0.07, 0.06);
        if (f === 2) push(redP, 0, 1.29, 0.44, 0.78, 1.7, 0.05); else { for (const e of [-0.37, 0.37]) push(redP, e, 1.29, 0.455, 0.05, 1.7, 0.06); for (const e of [-0.21, 0.21]) push(redP, e, 1.29, 0.45, 0.018, 1.68, 0.035); for (let i = 0; i <= 8; i++) push(redP, 0, 0.45 + i * 0.21, 0.45, 0.76, i === 0 || i === 8 ? 0.05 : 0.018, 0.035); push(pane, 0, 1.29, 0.435, 0.74, 1.68, 0.006, 0); if (f === 0) push(M.brass, 0.31, 1.22, 0.505, 0.026, 0.28, 0.03); }
        push(redP, 0, 2.35, 0.46, 0.95, 0.31, 0.1, 0.012); { const g = new THREE.PlaneGeometry(0.7, 0.11); g.translate(0, 2.35, 0.512); g.rotateY(a); const q = g.toNonIndexed(); q.clearGroups(); let l = B.get(teleM); if (!l) B.set(teleM, l = []); l.push(q); }
        const arc = Array.from({ length: 13 }, (_, i) => { const u = -0.47 + i * 0.94 / 12; return V2(u, Math.cos(u / 0.47 * PI / 2) * 0.17 + 0.02); }); const g = new THREE.ExtrudeGeometry(new THREE.Shape([V2(-0.475, 0), ...arc, V2(0.475, 0)]), { depth: 0.07, bevelEnabled: false }); g.translate(0, 2.5, 0.43); g.rotateY(a); add(B, g, redP);
        const crown = new THREE.TorusGeometry(0.035, 0.01, 6, 12); crown.translate(0, 2.585, 0.51); crown.rotateY(a); add(B, crown, M.brass); }
      const dome = new THREE.SphereGeometry(0.65, 24, 8, 0, TAU, 0, PI / 4.3); dome.scale(1, 0.72, 1); dome.translate(0, 2.23, 0); add(B, dome, redP); box(B, redP, 0, 2.51, 0, 0.9, 0.05, 0.9, 0.015); }),
    postBox: () => module('s_post', B => { lathe(B, black, 0, 0, 0, [[0.33, 0], [0.34, 0.12], [0.31, 0.16]], 24); lathe(B, redP, 0, 0.16, 0, [[0.31, 0], [0.3, 0.05], [0.295, 1.15], [0.31, 1.18], [0.34, 1.2], [0.34, 1.25], [0.36, 1.27], [0.36, 1.32], [0.3, 1.36], [0.2, 1.43], [0.08, 1.47], [0.001, 1.48]], 24);
      box(B, redP, 0, 1.12, 0.29, 0.34, 0.1, 0.07, 0.014); box(B, black, 0, 1.11, 0.325, 0.24, 0.032, 0.012); sweep(B, redP, [[-0.17, 0.3], [-0.17, 0.98], [0.17, 0.98], [0.17, 0.3]], [[0, 0], [0, 0.015], [-0.018, 0.02], [-0.028, 0]], 0.288, true); plate(B, postM, 0.25, 0.05, 0, 1.0, 0.31); plate(B, ivory, 0.19, 0.14, 0, 0.82, 0.302); ball(B, M.brass, 0.11, 0.6, 0.3, 0.018); ring(B, black, 0, 0.17, 0, 0.31, 0.012); })
  };
  // ------------------------------------------------------------ perpendicular gothic: traceried windows and crocketed pinnacles for the Palace and the Abbey
  const leadTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#324252'; g.fillRect(0, 0, 256, 256);
    for (let j = -1; j < 9; j++) for (let i = -1; i < 9; i++) { const x = i * 32 + (j & 1) * 16, y = j * 32; g.fillStyle = `hsl(${206 + rnd() * 20}, ${20 + rnd() * 12}%, ${24 + rnd() * 12}%)`; g.beginPath(); g.moveTo(x, y - 16); g.lineTo(x + 16, y); g.lineTo(x, y + 16); g.lineTo(x - 16, y); g.closePath(); g.fill(); g.strokeStyle = '#222d38'; g.lineWidth = 2; g.stroke(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.repeat.set(1.6, 1.6); return t; })();
  const lead = std({ map: leadTex, roughness: 0.52, metalness: 0.14, emissive: 0xffc878, emissiveMap: leadTex, emissiveIntensity: 0 }); lead.userData.nightGlow = 1.4;
  const arch = (r, spring, rise, n = 9) => { const R = (r * r + rise * rise) / (2 * r), top = Math.asin(rise / R), half = Array.from({ length: n + 1 }, (_, i) => { const a = i / n * top; return [-r + R - Math.cos(a) * R, spring + Math.sin(a) * R]; }); return [...half, ...half.slice(0, -1).reverse().map(([x, y]) => [-x, y])]; };
  const gothicWindow = () => module('gwin', B => { const r = 0.5, base = 0.86, spring = 5.05, rise = 1.3, outline = [[-r, base], ...arch(r, spring, rise, 12), [r, base]];
    { const g = new THREE.ShapeGeometry(new THREE.Shape(outline.map(p => V2(p[0], p[1])))); g.translate(0, 0, 0.08); const q = g.toNonIndexed(); q.clearGroups(); B.set(lead, [q]); }
    sweep(B, M.trim, outline, [[-0.035, 0.03], [-0.035, 0.12], [0.015, 0.15], [0.05, 0.11], [0.07, 0.2], [0.13, 0.22], [0.16, 0.14], [0.17, 0]], 0);
    for (const x of [-0.17, 0.17]) { box(B, M.trim, x, (base + spring + 0.55) / 2, 0.085, 0.05, spring + 0.55 - base, 0.1, 0.012); }
    for (const y of [1.0, 2.95, spring]) box(B, M.trim, 0, y, 0.082, r * 2 - 0.05, 0.085, 0.095, 0.012);
    for (const x of [-0.335, 0, 0.335]) for (const y of [2.62, spring - 0.34, spring + 0.28]) sweep(B, M.trim, arch(0.15, 0, 0.23, 6).map(p => [p[0] + x, p[1] + y]), [[-0.025, 0.05], [-0.025, 0.11], [0.02, 0.1], [0.025, 0.05]], 0);
    const eye = (x, y, s) => { const t = new THREE.TorusGeometry(s, 0.022, 6, 20); t.translate(x, y, 0.1); add(B, t, M.trim); for (let i = 0; i < 4; i++) { const f = new THREE.TorusGeometry(s * 0.42, 0.014, 5, 10); f.translate(x + Math.cos(i * PI / 2) * s * 0.52, y + Math.sin(i * PI / 2) * s * 0.52, 0.095); add(B, f, M.trim); } };
    eye(0, spring + 0.83, 0.15);
    const hood = arch(r + 0.2, spring, rise + 0.28, 12); sweep(B, M.trim, hood, [[-0.02, 0], [-0.02, 0.2], [0.04, 0.27], [0.09, 0.2], [0.1, 0]], 0);
    for (const e of [-1, 1]) box(B, M.trim, e * (r + 0.2), spring - 0.1, 0.14, 0.19, 0.2, 0.28, 0.05);
    for (let i = 2; i < hood.length - 2; i += 3) { const [x, y] = hood[i], k = new THREE.IcosahedronGeometry(0.055, 0); k.scale(1, 1.25, 1); k.translate(x * 1.1, y + 0.09, 0.19); add(B, k, M.trim); }
    lathe(B, M.carve, 0, spring + rise + 0.34, 0.17, [[0.05, 0], [0.09, 0.07], [0.035, 0.13], [0.03, 0.2], [0.075, 0.25], [0.001, 0.36]], 8);
    run(B, M.trim, -r - 0.16, r + 0.16, 0.66, 0, [[0, 0.1], [0.06, 0.24], [0.13, 0.25], [0.2, 0.06]]);
    for (const x of [-0.335, 0, 0.335]) { box(B, M.trim, x - 0.155, 0.38, 0.07, 0.035, 0.52, 0.09); eye(x, 0.34, 0.105); } box(B, M.trim, 0.49, 0.38, 0.07, 0.035, 0.52, 0.09); box(B, M.trim, 0, 0.1, 0.09, 1.1, 0.09, 0.15, 0.012);
    for (const e of [-1, 1]) { box(B, M.trim, e * 0.86, 3.5, 0.06, 0.075, 5.6, 0.1, 0.01); for (const y of [1.7, 3.9, 6.1]) sweep(B, M.trim, arch(0.12, 0, 0.2, 5).map(p => [p[0] + e * 0.86, p[1] + y]), [[-0.02, 0.02], [-0.02, 0.1], [0.025, 0.08], [0.03, 0]], 0); } });
  const gablet = () => module('gablet', B => { prism(B, M.trim, [[-0.27, 0], [0.27, 0], [0, 0.62]], 0.14, 0, 0.012); sweep(B, M.trim, [[-0.31, -0.04], [0, 0.68], [0.31, -0.04]], [[0, 0], [0, 0.18], [0.07, 0.2], [0.08, 0]], 0); lathe(B, M.carve, 0, 0.68, 0.1, [[0.035, 0], [0.065, 0.06], [0.025, 0.11], [0.055, 0.17], [0.001, 0.27]], 6); box(B, M.trim, 0, -0.07, 0.07, 0.62, 0.09, 0.19, 0.012);
    for (const x of [-0.11, 0.11]) sweep(B, M.trim, arch(0.09, 0, 0.14, 5).map(p => [p[0] + x, p[1] + 0.06]), [[-0.015, 0.1], [-0.015, 0.18], [0.018, 0.16], [0.02, 0.1]], 0); });
  const pinnacle = () => module('pinnacle', B => { box(B, M.trim, 0, 0.75, 0, 0.5, 1.5, 0.5, 0.02); for (const y of [0.06, 1.46]) box(B, M.trim, 0, y, 0, 0.62, 0.12, 0.62, 0.02);
    for (let f = 0; f < 4; f++) { const T = new Map(); prism(T, M.trim, [[-0.27, 0], [0.27, 0], [0, 0.56]], 0.08, 0.2, 0.008); sweep(T, M.trim, arch(0.15, 0, 0.3, 6).map(p => [p[0], p[1] + 0.8]), [[-0.025, 0], [-0.025, 0.05], [0.02, 0.04], [0.025, 0]], 0.25); box(T, M.trim, 0, 0.5, 0.255, 0.035, 0.74, 0.03); for (const [mat, list] of T) for (const g of list) { if (g.boundingBox === null) g.computeBoundingBox(); if (g.boundingBox.min.y < 0.5 && g.boundingBox.max.y < 0.6) g.translate(0, 1.5, 0); g.rotateY(f * PI / 2); add(B, g, mat); } }
    lathe(B, M.carve, 0, 1.52, 0, [[0.27, 0], [0.04, 2.12], [0.08, 2.18], [0.03, 2.24], [0.07, 2.32], [0.001, 2.46]], 8);
    for (let f = 0; f < 4; f++) for (let i = 1; i < 8; i++) { const t = i / 8.5, q = 0.28 * (1 - t) + 0.05, a = f * PI / 2 + PI / 4, k = new THREE.IcosahedronGeometry(0.052 * (1 - t * 0.5), 0); k.translate(Math.sin(a) * q, 1.55 + t * 2.1, Math.cos(a) * q); add(B, k, M.trim); } });
  const merlon = () => module('merlon', B => { sweep(B, M.trim, [[-0.2, -0.26], [-0.2, 0.26], [0.2, 0.26], [0.2, -0.26]], [[0, 0], [0, 0.07], [-0.055, 0.07], [-0.065, 0]], 0.14, true); const t = new THREE.TorusGeometry(0.075, 0.018, 5, 14); t.translate(0, 0.02, 0.18); add(B, t, M.trim); box(B, M.trim, 0, 0.3, 0.02, 0.48, 0.09, 0.4, 0.015); });
  const gothic = { window: gothicWindow, gablet, pinnacle, merlon };
  return { build, buildGen, city, street, gothic, M, tools: { module, box, lathe, prism, sweep, add } };
}
