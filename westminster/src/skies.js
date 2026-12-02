// Photographed skies (Poly Haven, CC0), made by tools/sky_photos.py. Each lights the city as well as filling the sky.
import * as THREE from 'three';
import { shrink } from './shrink.js';

const getImage = src => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('sky ' + src.slice(0, 40))); i.src = src; });

export async function loadSkies(getJSON, max = 0) {
  const meta = window.SKY_DATA || await getJSON('skies.json'), images = {};
  await Promise.all(Object.keys(meta).filter(k => k !== 'tex').map(async k => { images[k] = shrink(await getImage(meta.tex ? meta.tex[k] : `skies/${k}.webp`), max); }));
  return { meta, images };
}

export function createSkyKit(renderer, { meta, images }, sunDir) {
  const turn = Math.atan2(sunDir.z, sunDir.x) / (Math.PI * 2);
  const maps = {};
  for (const k of Object.keys(images)) {
    const t = new THREE.Texture(images[k]); t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
    maps[k] = t;
  }
  const uniforms = { uMap: { value: maps.day }, uOffset: { value: 0 }, uHorizon: { value: new THREE.Color() }, uGlow: { value: new THREE.Color(0, 0, 0) }, uCap: { value: 60 } };
  const material = new THREE.ShaderMaterial({ uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D uMap; uniform float uOffset, uCap; uniform vec3 uHorizon, uGlow; varying vec3 vD;
      void main(){ vec3 d = normalize(vD); float y = max(d.y, 0.006);
        vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + uOffset, asin(y) / 3.1415927 + 0.5);
        vec3 e = pow(texture2D(uMap, uv).rgb, vec3(2.2)); vec3 c = min(e / max(1.0 - e, vec3(0.0163)), vec3(uCap));
        c = mix(uHorizon, c, smoothstep(-0.01, 0.05, d.y));
        c += uGlow * exp(-max(d.y, 0.0) * 9.0);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(4500, 48, 24), material); mesh.renderOrder = -1; mesh.frustumCulled = false;
  const horizon = k => new THREE.Color().setRGB(...meta[k].horizon);
  const offset = k => meta[k].sunU - turn;
  function show(k) { uniforms.uMap.value = maps[k]; uniforms.uOffset.value = offset(k); uniforms.uHorizon.value.copy(horizon(k)); uniforms.uGlow.value.setRGB(...(k === 'night' ? [0.14, 0.075, 0.038] : [0, 0, 0])); }
  // the light each sky throws: the sun itself is left to the game's own sun, so shadows aren't lit twice
  const pmrem = new THREE.PMREMGenerator(renderer), env = {};
  for (const k of Object.keys(maps)) {
    show(k); uniforms.uCap.value = 5;
    const es = new THREE.Scene(), copy = new THREE.Mesh(mesh.geometry, material);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(4000, 32), new THREE.MeshBasicMaterial({ color: horizon(k).multiply(new THREE.Color(0.42, 0.34, 0.24)) }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -4; es.add(copy, ground);
    env[k] = pmrem.fromScene(es, 0, 1, 6000).texture;
  }
  uniforms.uCap.value = 60; show('day');
  let current = 'day';
  return { mesh, env, horizon, uniforms, use(k) { current = k; show(k); }, drift(t) { uniforms.uOffset.value = offset(current) + t * 0.00008; } };
}
