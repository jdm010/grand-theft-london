// Westminster Run: open-world Westminster in a clean stylised look.
// World: OpenStreetMap streets/footprints + Environment Agency LiDAR heights and trees (window.MAP_DATA).
// Vehicles and people: Kenney Car Kit and Mini Characters (CC0). Landmarks are modelled by hand in code.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { N8AOPass } from 'n8ao';

const $ = id => document.getElementById(id);
const rand = Math.random, PI = Math.PI, TAU = PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > PI) d -= TAU; if (d < -PI) d += TAU; return d; };
const pick = a => a[(rand() * a.length) | 0];
let WORLD = 1100, LAT0 = 51.5013, LON0 = -0.1308;
const assetURL = n => (window.ASSET_DATA && window.ASSET_DATA[n]) || 'assets/' + n;

const loadData = window.MAP_DATA ? Promise.resolve(window.MAP_DATA) : fetch('map.json').then(r => { if (!r.ok) throw new Error('map.json ' + r.status); return r.json(); });

// ---------- loading screen ----------
const go = $('go');
let loadDone = 0, loadTotal = 1;
const bump = () => { loadDone++; go.textContent = 'Loading ' + Math.round(100 * loadDone / loadTotal) + '%'; };

Promise.all([loadData, loadAssets()]).then(([data, A]) => { if (data.c) { LAT0 = data.c.lat; LON0 = data.c.lon; WORLD = data.c.half - 10; } init(data, A); })
  .catch(e => { console.error(e); go.textContent = 'Failed to load: ' + e.message; });

async function assetBytes(n) {
  if (window.ASSET_DATA && window.ASSET_DATA[n]) return (await fetch(window.ASSET_DATA[n])).arrayBuffer();
  try { const r = await fetch('assets/' + n + '.json'); if (r.ok) { const j = await r.json(); const bin = atob(j.b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; } } catch (e) {}
  const r = await fetch('assets/' + n); if (!r.ok) throw new Error(n + ' ' + r.status); return r.arrayBuffer();
}
const CAR_TYPES = ['taxi', 'sedan', 'sedan-sports', 'suv', 'suv-luxury', 'van', 'delivery', 'truck', 'hatchback-sports', 'police', 'ambulance', 'garbage-truck', 'wheel-default'];
const CHAR_TYPES = ['male-a', 'male-b', 'male-c', 'male-d', 'male-e', 'male-f', 'female-a', 'female-b', 'female-c', 'female-d', 'female-e', 'female-f', 'worker'];
async function loadAssets() {
  // Kenney models point at an external Textures/colormap.png; route that to the right kit's atlas
  const kitLoader = atlas => { const m = new THREE.LoadingManager(); m.setURLModifier(u => /colormap\.png/.test(u) ? assetURL(atlas) : u); return new GLTFLoader(m); };
  const carL = kitLoader('cars-colormap.png'), charL = kitLoader('chars-colormap.png');
  const glb = (loader, n) => assetBytes(n).then(buf => loader.parseAsync(buf, '')).then(g => (bump(), g));
  const jobs = {};
  for (const t of CAR_TYPES) jobs['car:' + t] = glb(carL, 'car-' + t + '.glb');
  for (const t of CHAR_TYPES) jobs['char:' + t] = glb(charL, 'character-' + t + '.glb');
  jobs.carAtlas = new THREE.ImageLoader().loadAsync(assetURL('cars-colormap.png')).then(i => (bump(), i));
  const keys = Object.keys(jobs); loadTotal = keys.length;
  const vals = await Promise.all(keys.map(k => jobs[k]));
  return Object.fromEntries(keys.map((k, i) => [k, vals[i]]));
}

