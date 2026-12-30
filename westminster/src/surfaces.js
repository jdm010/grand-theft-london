// Photo surfaces and leaf bunches (Poly Haven and ambientCG, both CC0), made by tools/surface_textures.py.
import * as THREE from 'three';
import { loadImage as getImage } from './retry.js';
import { shrink } from './shrink.js';

const LEAVES = ['leaf_plane', 'leaf_lime', 'leaf_small'];
const hasRough = (meta, k) => Boolean(meta[k] && (meta[k].rough || meta[k].hasRough));
const names = meta => [
  ...Object.keys(meta).filter(k => k !== 'tex').flatMap(k => hasRough(meta, k) ? [k, k + '_n', k + '_r'] : [k, k + '_n']),
  ...LEAVES,
];

export async function loadSurfaces(getJSON, max = 0) {
  const D = window.SURFACE_DATA || await getJSON('surfaces.json'), images = {};
  await Promise.all(names(D).map(async n => {
    if (D.tex && !D.tex[n]) return;
    images[n] = shrink(await getImage(D.tex ? D.tex[n] : `surfaces/${n}.webp`), max);
  }));
  return { meta: D, images };
}

export function createSurfaceKit({ meta, images }) {
  const cache = {};
  // a repeating picture; normal (_n) and roughness (_r) maps stay in plain linear numbers
  function pic(name, rx = 1, ry = rx) {
    const key = `${name}|${rx}|${ry}`; if (cache[key]) return cache[key];
    if (!images[name]) return null;
    const t = new THREE.Texture(images[name]); t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = name.endsWith('_r') ? 8 : 16; t.repeat.set(rx, ry);
    if (!name.endsWith('_n') && !name.endsWith('_r')) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true; return cache[key] = t;
  }
  const rough = (name, rx = 1, ry = rx) => pic(name.endsWith('_r') ? name : `${name}_r`, rx, ry);
  // the colour to multiply a photo by so that, on average, it comes out as the wanted colour
  const tint = (name, want) => { const m = meta[name].mean, c = want.isColor ? want : new THREE.Color(want); return new THREE.Color(c.r / m[0], c.g / m[1], c.b / m[2]); };
  const mean = name => 'vec3(' + meta[name].mean.map(v => v.toFixed(4)).join(', ') + ')';
  const lum = n => { const m = meta[n].mean; return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
  return { pic, rough, tint, mean, lum, size: n => meta[n].size, leaf: n => { const t = pic(LEAVES[n]); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t; } };
}
