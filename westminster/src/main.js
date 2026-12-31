// Grand Theft London: open-world Westminster in a clean stylised look.
// World: OpenStreetMap streets/footprints + Environment Agency LiDAR heights and trees (window.MAP_DATA).
// Vehicles, people and landmarks are all modelled in code.
import * as THREE from 'three';
import { paintShops } from './shopart.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { Water } from 'three/examples/jsm/objects/Water.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { N8AOPass } from 'n8ao';
import { CrispPass } from './crisp.js';
import { createDetailLevels, orderBySize, showBySize } from './lod.js';
import { loadPeople, createPeopleKit } from './people.js';
import { loadProps } from './props.js';
import { loadVehicles, createVehicleKit } from './vehicles.js';
import { createDetailKit } from './detail.js';
import { loadSkies, createSkyKit } from './skies.js';
import { loadSurfaces, createSurfaceKit } from './surfaces.js';
import { createLandmarkDetail } from './landmarks.js';
import { createMenu } from './menu.js';
import { createCityMap } from './citymap.js';
import { createCity } from './city.js';
import { withRetry } from './retry.js';
import { parseTile } from './tiles.js';
import { loadCityFromTiles, loadPilotFromTiles } from './tileAdapter.js';
import { TileStore } from './tileStore.js';
import { classifyBuilding, summarizeTypologies } from './typology.js';

const $ = id => document.getElementById(id);
const PI = Math.PI, TAU = PI * 2;
const escHtml = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));   // layer text into HUD hints
// the city is dealt from the same pack every time, so a building keeps its colour from one visit to the next
let seedState = 51501308;
const rand = () => { seedState = seedState + 0x6D2B79F5 | 0; let t = Math.imul(seedState ^ seedState >>> 15, 1 | seedState); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const hashAt = (a, b) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > PI) d -= TAU; if (d < -PI) d += TAU; return d; };
const pick = a => a[(rand() * a.length) | 0];
let WORLD = 1100, LAT0 = 51.5013, LON0 = -0.1308;

// phones and tablets: a smaller area and lighter graphics. ?phone=1 or ?phone=0 forces it either way
const asked = new URLSearchParams(location.search).get('phone');
const PHONE = asked ? asked === '1' : matchMedia('(pointer:coarse)').matches;
document.documentElement.classList.toggle('phone', PHONE);
// retries temporary failures (network errors, timeouts, 5xx/408/429) so one hiccup does not leave the loading screen stuck
const fetchURL = (f, attempt) => attempt === 0 ? f : f + (f.includes('?') ? '&' : '?') + 'retry=' + attempt;
const checkResponse = (r, f) => { if (r.ok) return r; const err = new Error(f + ' ' + r.status); if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) err.permanent = true; throw err; };
const getJSON = f => withRetry(async attempt => (await checkResponse(await fetch(fetchURL(f, attempt), { cache: 'no-store' }), f)).json());
const getBuffer = f => withRetry(async attempt => (await checkResponse(await fetch(fetchURL(f, attempt), { cache: 'no-store' }), f)).arrayBuffer());
// ?tiles=1 boots from the compiled gtl-tiles/1 output (tiles/manifest.json + spine.json + tile-*.ltl) through an
// adapter that rebuilds the legacy data object. Default stays on the split world-*.json while the runtime migrates.
const USE_TILES = !window.MAP_DATA && new URLSearchParams(location.search).get('tiles') === '1';
const PILOT = USE_TILES && new URLSearchParams(location.search).get('pilot') === '1';
let tileStore = null;
const loadCompiled = () => { const base = 'tiles/'; return Promise.all([getJSON(base + 'manifest.json'), getJSON(base + 'spine.json')]).then(([man, spine]) => {
  // Worker-backed tile store: decode and decompress in four workers, transfer terrain Int16 buffers, retry failures.
  tileStore = new TileStore({ manifest: man, base, workers: PHONE ? 2 : 4, cacheSize: man.tiles.length + 8 });
  window.__tileStore = tileStore;
  // ?pilot=1 loads only the 6×6 tiles around Whitehall (36 files) with a cropped terrain grid, instead of all 400.
  if (PILOT) return loadPilotFromTiles(man, spine, rec => tileStore.getTileRecord(rec), 900);
  return loadCityFromTiles(man, spine, rec => tileStore.getTileRecord(rec));
}); };
const loadData = window.MAP_DATA ? Promise.resolve(window.MAP_DATA) : USE_TILES ? loadCompiled() : getJSON(PHONE ? 'phone.json' : 'world.json').then(async m => {   // a manifest plus the map split into parts
  for (const part of await Promise.all((m.parts || []).map(getJSON))) for (const [k, v] of Object.entries(part)) {
    if (k === 'hgb') m.hg.b = (m.hg.b || '') + v; else if (Array.isArray(v)) m[k] = (m[k] || []).concat(v); else m[k] = Object.assign(m[k] || {}, v); }
  return m; });

// ---------- loading screen ----------
const go = $('go');
let loadDone = 0, loadTotal = 1;
const progress = (pct, what) => { $('bar').style.width = pct + '%'; go.textContent = what + ' ' + Math.round(pct) + '%'; };
// hands the page back to the browser now and then while the city is built, so the bar moves and nothing looks frozen
const turn = new MessageChannel(); let woke = null, rested = 0;
turn.port1.onmessage = () => woke();
async function breathe(pct, what) { progress(pct, what); if (performance.now() - rested < 90) return; await new Promise(r => { woke = r; turn.port2.postMessage(0); }); rested = performance.now(); }
progress(2, 'Downloading');

Promise.all([loadData, loadAssets()]).then(async ([data, A]) => { if (data.c) { LAT0 = data.c.lat; LON0 = data.c.lon; WORLD = data.c.half - 10; } await breathe(20, 'Surveying streets'); await init(data, A); })
  .catch(e => { console.error(e); $('prog').hidden = true;
    const err = $('err'); if (err) { err.hidden = false; err.textContent = 'The game could not load: ' + (e && e.message ? e.message : 'network error') + '. Check your connection, then try again.'; }
    go.disabled = false; go.textContent = 'Try again'; $('goW').disabled = true;
    go.onclick = () => location.reload(); });

async function loadLayer(name, embedded) {
  if (embedded) return embedded;
  try { return await getJSON('layers/' + name + '.json'); }
  catch (e) { console.warn('layer ' + name + ' unavailable, using built-in data for it', e); return null; }
}
async function loadLayers() {
  // Versioned semantic layers fetched by tools/fetch_*.py; offline pages embed them as window.BUS_ROUTES etc.
  const [bus, tube, busStops, cycles, listed, osmTags, groundAO, roadTags, crossings, uclDetail, localDetail] = await Promise.all([
    loadLayer('bus_routes', window.BUS_ROUTES), loadLayer('tube_entrances', window.TUBE_ENTRANCES), loadLayer('bus_stops', window.BUS_STOPS), loadLayer('cycle_hire', window.CYCLE_HIRE), loadLayer('listed_buildings', window.LISTED_BUILDINGS),
    PHONE ? Promise.resolve(null) : loadLayer('osm_building_tags', window.OSM_BUILDING_TAGS),
    loadLayer('ground_ao', window.GROUND_AO),
    loadLayer('osm_road_tags', window.OSM_ROAD_TAGS), loadLayer('osm_crossings', window.OSM_CROSSINGS),
    PHONE ? Promise.resolve(null) : loadLayer('ucl_detail', window.UCL_DETAIL),
    PHONE ? Promise.resolve(null) : loadLayer('local_detail', window.LOCAL_DETAIL),
  ]);
  return {
    bus: bus && Array.isArray(bus.routes) ? bus.routes : [],
    tube: tube && Array.isArray(tube.stations) ? tube.stations : [],
    stops: busStops && Array.isArray(busStops.stops) ? busStops.stops : [],
    cycles: cycles && Array.isArray(cycles.stops) ? cycles.stops : [],
    listed: listed && Array.isArray(listed.buildings) ? listed.buildings : [],
    osmTags: osmTags && Array.isArray(osmTags.buildings) ? osmTags.buildings : [],
    ao: groundAO && groundAO.data ? groundAO : null,
    roadTags: roadTags && roadTags.roads ? roadTags.roads : null,
    crossings: crossings && Array.isArray(crossings.crossings) ? crossings.crossings : [],
    uclDetail: uclDetail && Array.isArray(uclDetail.steps) ? uclDetail : null,
    localDetail: localDetail && Array.isArray(localDetail.steps) ? localDetail : null,
  };
}
async function loadBakedFacades() {
  // Precompiled facade cells for the pilot districts (baked by tools/bake_render_tiles.mjs). Only the manifest and
  // the Whitehall district load at boot; Soho/City are fetched lazily as the player approaches them.
  if (window.FACADE_TILES) return window.FACADE_TILES;
  const gunzip = async f => { const r = await fetch('render-tiles/' + f, { cache: 'no-store' }); if (!r.ok) throw new Error(f + ' ' + r.status); return JSON.parse(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).text());
  };
  try {
    const man = await (await fetch('render-tiles/manifest.json', { cache: 'no-store' })).json();
    const first = (man.districts || []).find(d => d.name === 'whitehall') || (man.districts || [])[0];
    const parts = first ? [await gunzip(first.file)] : [];
    return { format: 'gtl-render/manifest/1', districts: man.districts || [], cells: parts.flatMap(p => p.cells || []), loadedDistricts: first ? [first.name] : [] };
  }
  catch (e) { try { return await gunzip('whitehall-facades.json.gz'); } catch (e2) { return null; } }
}
async function loadAssets() { const [people, vehicles, surfaces, skies, layers, facades, props] = await Promise.all([loadPeople(getJSON, PHONE ? 512 : 0), loadVehicles(getJSON), loadSurfaces(getJSON, PHONE ? 512 : 0), loadSkies(getJSON, PHONE ? 1024 : 0), loadLayers(), loadBakedFacades(), (PHONE || window.MAP_DATA) ? Promise.resolve({ lamp: null, bench: null, cafe: null, bin: null, manhole: null, planter: null, shrub: null, pillarBox: null, blackCab: null, deliveryVan: null, compactVan: null, saloonCar: null, utilityBox: null, chalkboard: null, trashbag: null }) : loadProps('models')]); return { people, vehicles, surfaces, skies, layers, facades, props }; }

async function init(data, A) {
const surf = createSurfaceKit(A.surfaces);
// TfL bus stop layer (tools/fetch_bus_stops.py): real stop positions replace the un-named OSM bus nodes for flags and
// benches, and keep name/letter/routes for the nearby-stop HUD hint. The layer falls back to the map's own nodes.
const busStopInfo = [];
if (A.layers && A.layers.stops && A.layers.stops.length) {
  const kx = 111320 * Math.cos(LAT0 * PI / 180), ky = 110540, stops = [];
  for (const s of A.layers.stops) {
    const x = (s.lon - LON0) * kx, z = (LAT0 - s.lat) * ky;
    if (Math.abs(x) < WORLD - 30 && Math.abs(z) < WORLD - 30) { const q = [x, z]; q.label = s.letter || s.indicator || ''; stops.push(q); busStopInfo.push({ x, z, name: s.name || '', letter: s.letter || s.indicator || '', lines: s.lines || [] }); }
  }
  if (stops.length) { data.x = data.x || {}; data.x.bus = stops; }
}
// TfL Cycle Hire layer (tools/fetch_cycle_hire.py): docking stations with snapshot bike/dock counts.
const cycleInfo = [];
if (A.layers && A.layers.cycles && A.layers.cycles.length) {
  const kx = 111320 * Math.cos(LAT0 * PI / 180), ky = 110540;
  for (const s of A.layers.cycles) {
    const x = (s.lon - LON0) * kx, z = (LAT0 - s.lat) * ky;
    if (Math.abs(x) < WORLD - 40 && Math.abs(z) < WORLD - 40) cycleInfo.push({ x, z, name: s.name || '', bikes: s.bikes || 0, empty: s.empty || 0, docks: s.docks || 0 });
  }
}
// ---------- two-level sun shadows ----------
// the sun owns two shadow maps: light 0 is sharp and close, light 1 (no brightness of its own) covers the distance
{ const C = THREE.ShaderChunk, line = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;';
  if (!C.lights_fragment_begin.includes(line)) console.warn('shadow chunk changed');
  C.lights_fragment_begin = C.lights_fragment_begin.replace(line, `#if ( NUM_DIR_LIGHT_SHADOWS == 2 ) && ( UNROLLED_LOOP_INDEX == 0 )
		if ( directLight.visible && receiveShadow && dot( geometryNormal, directLight.direction ) > 0.0 ) {   // faces turned from the sun are dark already
			vec3 sq = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
			float wide = sq.z > 1.0 ? 1.0 : smoothstep( 0.42, 0.495, max( abs( sq.x - 0.5 ), abs( sq.y - 0.5 ) ) ), lit = 1.0;
			if ( wide < 1.0 ) lit = getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
			if ( wide > 0.0 ) lit = mix( lit, getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowIntensity, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] ), wide );
			directLight.color *= lit;
		}
		#elif NUM_DIR_LIGHT_SHADOWS != 2
		${line}
		#endif`);
  // light 1 only lends its shadow map: it shines on nothing, so no pixel works out its light
  const at = C.lights_fragment_begin.indexOf('getDirectionalLightInfo('), end = C.lights_fragment_begin.indexOf('#pragma unroll_loop_end', at), dir = C.lights_fragment_begin.slice(at, end), sum = dir.slice(dir.lastIndexOf('RE_Direct('), dir.indexOf(';', dir.lastIndexOf('RE_Direct(')) + 1);
  if (at < 0 || !sum) console.warn('light loop chunk changed'); else C.lights_fragment_begin = C.lights_fragment_begin.slice(0, at) + dir.replace(sum, '\n#if NUM_DIR_LIGHT_SHADOWS != 2 || UNROLLED_LOOP_INDEX == 0\n' + sum + '\n#endif\n') + C.lights_fragment_begin.slice(end);
}

// Where a point falls in the shadow maps is worked out per pixel, not carried on every one of nine million triangles' corners.
{ const C = THREE.ShaderChunk, off = '#if ! ( defined( STANDARD ) && NUM_DIR_LIGHT_SHADOWS == 2 )\n', V = 'varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];';
  C.shadowmap_pars_vertex = off + C.shadowmap_pars_vertex + '\n#endif'; C.shadowmap_vertex = off + C.shadowmap_vertex + '\n#endif';
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.replace(V, off + V + '\n#else\nuniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];\n#endif');
  C.lights_fragment_begin = C.lights_fragment_begin.replace('			vec3 sq = vDirectionalShadowCoord[ 0 ]', `			#ifdef STANDARD
			vec4 vDirectionalShadowCoord[ 2 ]; mat3 toWorld = transpose( mat3( viewMatrix ) ); vec3 shadowP = cameraPosition - toWorld * vViewPosition, shadowN = toWorld * nonPerturbedNormal;
			vDirectionalShadowCoord[ 0 ] = directionalShadowMatrix[ 0 ] * vec4( shadowP + shadowN * directionalLightShadows[ 0 ].shadowNormalBias, 1.0 );
			vDirectionalShadowCoord[ 1 ] = directionalShadowMatrix[ 1 ] * vec4( shadowP + shadowN * directionalLightShadows[ 1 ].shadowNormalBias, 1.0 );
			#endif
			vec3 sq = vDirectionalShadowCoord[ 0 ]`); }

// Shadow edges: a smooth ramp three texels wide instead of a scatter of samples. Eight looks come first, and most of the
// picture, plainly lit or plainly shaded, stops there; only real edges pay for the other eight.
{ const C = THREE.ShaderChunk, from = C.shadowmap_pars_fragment.search(/vec2 texelSize = vec2\( 1\.0 \) \/ shadowMapSize;\s+float dx0/), to = C.shadowmap_pars_fragment.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )');
  if (from < 0 || to < from) console.warn('shadow filter chunk changed');
  else C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.slice(0, from) + `vec2 st = shadowCoord.xy * shadowMapSize - 0.5, f = fract( st ); ivec2 b = ivec2( floor( st ) ), top = ivec2( shadowMapSize ) - 1;
			#define TAP( X, Y ) step( shadowCoord.z, unpackRGBAToDepth( texelFetch( shadowMap, clamp( b + ivec2( X, Y ), ivec2( 0 ), top ), 0 ) ) )
			float c0 = TAP( -1, -1 ), c1 = TAP( 2, -1 ), c2 = TAP( -1, 2 ), c3 = TAP( 2, 2 ), m0 = TAP( 0, 0 ), m1 = TAP( 1, 0 ), m2 = TAP( 0, 1 ), m3 = TAP( 1, 1 ), some = c0 + c1 + c2 + c3 + m0 + m1 + m2 + m3;
			if ( some < 0.5 || some > 7.5 ) shadow = some * 0.125;
			else {
				vec4 w = vec4( 1.0 - f.x, 1.0, 1.0, f.x );
				shadow = ( dot( w, vec4( c0, TAP( 0, -1 ), TAP( 1, -1 ), c1 ) ) * ( 1.0 - f.y ) + dot( w, vec4( TAP( -1, 0 ), m0, m1, TAP( 2, 0 ) ) )
					+ dot( w, vec4( TAP( -1, 1 ), m2, m3, TAP( 2, 1 ) ) ) + dot( w, vec4( c2, TAP( 0, 2 ), TAP( 1, 2 ), c3 ) ) * f.y ) / 9.0;
			}
			#undef TAP

		` + C.shadowmap_pars_fragment.slice(to); }

// ---------- renderer / post ----------
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
const PR = PHONE ? Math.min(devicePixelRatio, 1.5) : Math.min(devicePixelRatio, 2.0);   // native Retina sharpness without upscaled smear
renderer.setPixelRatio(PR);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
let frameNo = 0;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.92;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.4, 6000);
const composer = new EffectComposer(renderer);
const ao = new N8AOPass(scene, camera, innerWidth, innerHeight);
Object.assign(ao.configuration, { aoRadius: 3.0, distanceFalloff: 0.65, intensity: 1.45, halfRes: true, aoSamples: PHONE ? 8 : 12, denoiseSamples: PHONE ? 4 : 6 });   // soft shading, so half the pixels are plenty; edges follow the full-size depth
ao.configuration.gammaCorrection = false;
if (!PHONE) ao.beautyRenderTarget.samples = 4;   // thin railings and glazing bars need more than one look per pixel
ao.autoDetectTransparency = false; ao.configuration.transparencyAware = false;   // those extra passes redraw the whole city
// T switches between the original look and a softer model-village one, so the two can be compared
const styleU = { value: 0 }, softNormals = [];
const plainPass = new RenderPass(scene, camera); plainPass.enabled = false;
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.04, 0.25, 0.98);
const smaa = new SMAAPass(innerWidth * PR, innerHeight * PR);
composer.addPass(ao); composer.addPass(plainPass); composer.addPass(bloom); composer.addPass(new OutputPass());
// final colour grade. One read per pixel: it never mixes neighbours, so it cannot soften anything
const tilt = new ShaderPass({ uniforms: { uTrue: { value: 0 }, uSoft: { value: 0 }, tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform float uTrue; uniform float uSoft; uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb;
      c += (fract(sin(dot(vUv, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * mix(0.0, 1.4, uTrue * (1.0 - uSoft)) / 255.0;   // silky-crisp in Illustrated London mode
      float l = dot(c, vec3(0.299, 0.587, 0.114)); c = mix(vec3(l), c, mix(mix(1.12, 1.18, uSoft), 0.80, uTrue));  // vivid TfL crimson/yellow pop over muted cream/slate
      c = clamp(c, 0.0, 1.0); c = mix(c, c * c * (3.0 - 2.0 * c), mix(mix(0.28, 0.22, uSoft), 0.24, uTrue));          // crisp poster tonal curve
      c = mix(c, c * 0.96 + vec3(0.019, 0.020, 0.024), uSoft * 0.72);                  // cool indigo-lifted shadow floor
      c *= mix(mix(mix(vec3(0.95, 0.99, 1.07), vec3(0.96, 0.985, 1.03), uTrue), mix(vec3(1.05, 1.0, 0.94), vec3(1.01, 1.0, 0.97), uTrue), smoothstep(0.15, 0.75, l)), mix(vec3(0.965, 0.98, 1.02), vec3(1.05, 1.01, 0.935), smoothstep(0.18, 0.72, l)), uSoft);   // cool slate shadows, warm Portland cream highlights
      float v = smoothstep(0.98, 0.28, length(vUv - 0.5)); c *= mix(0.88, 1.01, v);
      c += vec3(0.034, 0.035, 0.041) * exp(-dot(c, vec3(0.299, 0.587, 0.114)) * 9.0);   // darkest darks keep their shape
      gl_FragColor = vec4(c, 1.0); }` });
if (PHONE) composer.addPass(smaa); composer.addPass(tilt);
composer.addPass(new CrispPass());
const levels = createDetailLevels(scene); levels.on = !PHONE;
function resize() { renderer.setSize(innerWidth, innerHeight, false); composer.setSize(innerWidth, innerHeight); if (PHONE) ao.setSize(innerWidth, innerHeight); /* elsewhere the scene is drawn at the full pixel ratio */ camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

// ---------- sky: soft painted gradient with a warm sun glow ----------
const skyU = { top: { value: new THREE.Color(0x2f6fc0) }, mid: { value: new THREE.Color(0x82b4e4) }, hor: { value: new THREE.Color(0xd9e3e8) }, sunC: { value: new THREE.Color(0xfff0cf) }, sunDir: { value: new THREE.Vector3() }, glow: { value: 1 }, uTime: { value: 0 }, uRain: { value: 0 } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(4500, 32, 16), new THREE.ShaderMaterial({ uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform vec3 top, mid, hor, sunC, sunDir; uniform float glow, uTime, uRain; varying vec3 vD;
    float hs(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hs(i), hs(i + vec2(1,0)), f.x), mix(hs(i + vec2(0,1)), hs(i + vec2(1,1)), f.x), f.y); }
    float fbm(vec2 p){ float a = 0.55, v = 0.0; for (int i = 0; i < 5; i++) { v += a * vn(p); p = p * 2.13 + 7.3; a *= 0.48; } return v; }
    void main(){ float h = clamp(vD.y, -0.2, 1.0);
      vec3 c = h > 0.18 ? mix(mid, top, smoothstep(0.18, 0.8, h)) : mix(hor, mid, smoothstep(-0.02, 0.18, h));
      float s = max(dot(normalize(vD), sunDir), 0.0);
      c += sunC * (pow(s, 900.0) * 4.0 + pow(s, 14.0) * 0.28) * glow * (1.0 - uRain);
      // drifting cumulus: layered value noise, lit from the sun side with greyer bellies
      vec2 p = vD.xz / (max(h, 0.0) + 0.14) * 1.35 + vec2(uTime * 0.006, uTime * 0.0023);
      float n = fbm(p), n2 = fbm(p + sunDir.xz * 0.16);
      float cover = mix(0.50, 0.30, uRain);
      float cl = smoothstep(cover - mix(0.13, 0.022, glow), cover + mix(0.34, 0.03, glow), n) * smoothstep(0.015, 0.10, h);
      float litStep = smoothstep(-0.03, 0.06, n - n2 + 0.01);
      float rimStep = smoothstep(0.03, 0.06, n - n2 + 0.025);
      vec3 cc = mix(vec3(0.58, 0.67, 0.78), vec3(0.95, 0.93, 0.87), litStep * 0.78 + rimStep * 0.22);
      vec3 storm = mix(vec3(0.24, 0.29, 0.37), vec3(0.54, 0.60, 0.67), litStep * 0.82 + rimStep * 0.18);
      cc = mix(cc, storm, uRain);
      cc = mix(mix(vec3(0.058, 0.070, 0.108), vec3(0.150, 0.118, 0.105), exp(-max(h, 0.0) * 3.2) * (0.75 + 0.25 * litStep)), cc, glow);
      c = mix(c, cc, cl * mix(0.72, 0.94, glow));
      c = mix(c, mix(vec3(0.11, 0.15, 0.24), vec3(0.58, 0.63, 0.69), glow), uRain * mix(0.26, 0.10, smoothstep(0.02, 0.35, h)));
      // a few stars on clear nights
      vec3 q = floor(vD * 260.0); float st = step(0.9975, fract(sin(dot(q, vec3(12.99, 78.23, 37.72))) * 43758.5));
      c += st * (1.0 - glow) * (1.0 - cl) * (1.0 - uRain) * smoothstep(0.05, 0.3, h) * 0.55;
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` }));
sky.renderOrder = -1; scene.add(sky);
const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(50), THREE.MathUtils.degToRad(255));   // an afternoon sun, near where it stands in the sky photo
skyU.sunDir.value.copy(sunDir);
{ const C = THREE.ShaderChunk, f = v => v.toFixed(4);
  C.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vFogRay;\n#endif';
  C.fog_vertex = '#ifdef USE_FOG\n vFogRay = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;\n#endif';
  C.fog_pars_fragment = '#ifdef USE_FOG\n uniform vec3 fogColor; varying vec3 vFogRay; uniform float fogNear; uniform float fogFar;\n#endif';
  C.fog_fragment = `#ifdef USE_FOG
  { float d = length(vFogRay), high = exp(-max(cameraPosition.y + vFogRay.y * 0.5 - 8.0, 0.0) / 140.0);
    float thick = 1.0 - exp(-max(d - 25.0, 0.0) * (1.05 / fogFar) * high);
    thick = max(thick * 0.92, smoothstep(fogFar * 0.8, fogFar * 1.15, d));
    float toSun = pow(max(dot(vFogRay / max(d, 0.001), vec3(${f(sunDir.x)}, ${f(sunDir.y)}, ${f(sunDir.z)})), 0.0), 5.0);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * mix(vec3(1.0), vec3(1.35, 1.12, 0.82), toSun), thick); }
#endif`; }
const pmrem = new THREE.PMREMGenerator(renderer);
{ const es = new THREE.Scene(); es.add(sky.clone()); const earth = new THREE.Mesh(new THREE.CircleGeometry(4000, 32), new THREE.MeshBasicMaterial({ color: 0x75695a })); earth.rotation.x = -PI / 2; earth.position.y = -4; es.add(earth);
  scene.environment = pmrem.fromScene(es, 0, 1, 6000).texture; scene.environmentIntensity = 0.7; }
const paintedEnv = scene.environment;
const photoSky = createSkyKit(renderer, A.skies, sunDir); scene.add(photoSky.mesh);
scene.fog = new THREE.Fog(0xdfe6ea, PHONE ? 250 : 450, PHONE ? 1100 : 2600);
const sun = new THREE.DirectionalLight(0xfff0d6, 2.7);
const SH = Math.min(PHONE ? 1024 : 2048, renderer.capabilities.maxTextureSize), SHF = PHONE ? 1024 : 2048, FARH = PHONE ? 220 : 250;
const sunFar = new THREE.DirectionalLight(0xffffff, 0);
for (const [l, size, half, nb, bias] of [[sun, SH, 40, 0.16, -0.00045], [sunFar, SHF, FARH, 0.85, -0.0008]]) {
  l.castShadow = true; l.shadow.mapSize.set(size, size); l.shadow.autoUpdate = false;
  Object.assign(l.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 200, far: 1050 });
  l.shadow.bias = bias; l.shadow.normalBias = nb; l.shadow.radius = l === sun ? 1.3 : 1.0;   // wider spreads the few samples apart and streaks along the ground
  scene.add(l, l.target);
}
// keep each shadow square snapped to its own texel grid, so edges don't crawl as you move
const sunSide = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), sunDir).normalize(), sunUp = new THREE.Vector3().crossVectors(sunDir, sunSide), snapV = new THREE.Vector3();
function aimShadow(l, x, y, z, half, size) {
  const t = 2 * half / size; snapV.set(x, y, z);
  const a = snapV.dot(sunSide), b = snapV.dot(sunUp); snapV.addScaledVector(sunSide, Math.round(a / t) * t - a).addScaledVector(sunUp, Math.round(b / t) * t - b);
  l.target.position.copy(snapV); l.position.copy(snapV).addScaledVector(sunDir, 600); l.target.updateMatrixWorld(); l.updateMatrixWorld();
  const c = l.shadow.camera; if (c.right !== half) { c.left = c.bottom = -half; c.right = c.top = half; c.updateProjectionMatrix(); }
}
let farAge = 999, farX = 1e9, farZ = 1e9;
const hemi = new THREE.HemisphereLight(0xd6e6ff, 0xb8a588, 1.2); scene.add(hemi);

// ---------- spatial grids ----------
const CELL = 25, OFF = WORLD + 100, GW = Math.ceil(2 * OFF / CELL), EMPTY = [];
const ci = v => Math.max(0, Math.min(GW - 1, Math.floor((v + OFF) / CELL)));
function gAdd(g, x0, z0, x1, z1, it) { for (let i = ci(x0); i <= ci(x1); i++) for (let j = ci(z0); j <= ci(z1); j++) { const k = i * GW + j; let a = g.get(k); if (!a) g.set(k, a = []); a.push(it); } }
const gGet = (g, x, z) => g.get(ci(x) * GW + ci(z)) || EMPTY;
const strips = new WeakMap();
function stripsOf(p) { let lo = 1e9, hi = -1e9; for (const q of p) { if (q[1] < lo) lo = q[1]; if (q[1] > hi) hi = q[1]; }
  const n = Math.min(512, p.length >> 2), h = (hi - lo) / n || 1, bands = Array.from({ length: n }, () => []);
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j]; for (let k = Math.floor((Math.min(a[1], b[1]) - lo) / h), e = Math.min(n - 1, Math.floor((Math.max(a[1], b[1]) - lo) / h)); k <= e; k++) bands[k].push(a, b); }
  return { lo, h, bands }; }
function pip(p, x, z) { let c = false;
  if (p.length > 48) { let S = strips.get(p); if (!S) strips.set(p, S = stripsOf(p)); const e = S.bands[Math.floor((z - S.lo) / S.h)]; if (e) for (let i = 0; i < e.length; i += 2) { const a = e[i], b = e[i + 1]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function bbox(p) { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const q of p) { if (q[0] < a) a = q[0]; if (q[1] < b) b = q[1]; if (q[0] > c) c = q[0]; if (q[1] > d) d = q[1]; } return [a, b, c, d]; }
function polyArea(p) { let a = 0; for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length]; a += u[0] * v[1] - v[0] * u[1]; } return Math.abs(a) / 2; }
function closestOnSeg(ax, az, bx, bz, x, z) { const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz; let t = l ? ((x - ax) * dx + (z - az) * dz) / l : 0; t = t < 0 ? 0 : t > 1 ? 1 : t; return [ax + dx * t, az + dz * t]; }

const buildings = data.b.map(([p, h, n]) => ({ p, h: Math.max(h, 4), n: n || '', bb: bbox(p), prisms: null }));
for (const [i, top, prisms] of (data.lb || [])) { const b = buildings[i]; if (!b) continue; b.h = Math.max(top, 3); b.prisms = prisms; }
const LM = Object.fromEntries((data.pts || []).map(p => [p[0], { x: p[1], z: p[2] }]));
let EYE = null;
{
  // London Eye: OSM maps the wheel, its boarding base and its A-frame as building ways (with many 3D parts).
  // The wheel itself is modelled by hand below; the base and A-frame become a low plinth, not 12 m blocks or towers.
  const eye = buildings.find(b => /^London Eye$/i.test(b.n));
  if (eye) {
    const p = eye.p; let best = 0, dx = 1, dz = 0;
    for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]); if (l > best) { best = l; dx = (c[0] - a[0]) / l; dz = (c[1] - a[1]) / l; } }
    if (dz > 0) { dx = -dx; dz = -dz; }   // longest edge points north; local +x of the wheel model follows it
    const x = p.reduce((q, a) => q + a[0], 0) / p.length, z = p.reduce((q, a) => q + a[1], 0) / p.length;
    EYE = { x, z, angle: Math.atan2(-dz, dx), len: best };
    const area = poly => { let a = 0; for (let i = 0; i < poly.length; i++) { const u = poly[i], v = poly[(i + 1) % poly.length]; a += u[0] * v[1] - v[0] * u[1]; } return Math.abs(a) / 2; };
    for (const b of buildings) {
      if (b === eye) { b.hand = true; b.prisms = null; b.p = []; b.bb = [1e9, 1e9, 1e9, 1e9]; continue; }
      if (!b.p.length) continue;
      const cx = b.p.reduce((q, a) => q + a[0], 0) / b.p.length, cz = b.p.reduce((q, a) => q + a[1], 0) / b.p.length;
      if (Math.hypot(cx - x, cz - z) < 32 && area(b.p) > 150) { b.eyeBase = true; b.prisms = null; b.h = 3.2; }   // Eye base building and A-frame plinth
    }
  }
  const ben = buildings.find(b => b.n === 'Elizabeth Tower'); if (ben) ben.hand = true;   // Big Ben is modelled by hand
  const et = LM['Elizabeth Tower'] || LM['Big Ben'];
  if (et) for (const b of buildings) if (!b.hand && b.prisms && Math.hypot((b.bb[0] + b.bb[2]) / 2 - et.x, (b.bb[1] + b.bb[3]) / 2 - et.z) < 40) {
    // Strip LiDAR bleed from Big Ben's shaft out of neighbouring Palace wings
    b.prisms = b.prisms.filter(([poly, y0, y1]) => {
      if (y1 <= 24) return true;
      const cx = poly.reduce((s, q) => s + q[0], 0) / poly.length, cz = poly.reduce((s, q) => s + q[1], 0) / poly.length;
      return Math.hypot(cx - et.x, cz - et.z) > 22;
    });
    b.h = b.prisms.reduce((m, [, , y1]) => Math.max(m, y1), 4);
  }
  for (const [name, rad] of [['Victoria Memorial', 26], ["Nelson's Column", 22]]) {
    const p = LM[name]; if (!p) continue;
    for (const b of buildings) if (Math.hypot((b.bb[0] + b.bb[2]) / 2 - p.x, (b.bb[1] + b.bb[3]) / 2 - p.z) < rad) b.hand = true;
  }
}
// ---------- mapped shapes: OpenStreetMap's 3D building parts give towers, domes, wings and true roof lines ----------
const ROOF_BY_SHAPE = { dome: '#8b9499', onion: '#6f9f8a', pyramidal: '#6a7076' };
function partRoof(poly, wt, top, shape, bearing, push, roofHex, wallHex) {
  const n = poly.length, rise = top - wt, cx = poly.reduce((s, q) => s + q[0], 0) / n, cz = poly.reduce((s, q) => s + q[1], 0) / n;
  const tri = (a, b, c, hex = roofHex) => push(a, b, c, hex), V = (q, y) => [q[0], y, q[1]];
  const rings = steps => { let prev = poly.map(q => V(q, wt)); for (const [s, h] of steps) { const next = poly.map(q => [cx + (q[0] - cx) * s, wt + rise * h, cz + (q[1] - cz) * s]);
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; tri(prev[i], prev[j], next[j]); if (s > 0) tri(prev[i], next[j], next[i]); } prev = next; } return prev; };
  const flat = (pts, y) => { for (const t of THREE.ShapeUtils.triangulateShape(pts.map(q => new THREE.Vector2(q[0], q[1])), [])) tri(...t.map(i => V(pts[i], y(pts[i])))); };
  if (shape === 'dome') return void rings([[0.966, 0.259], [0.866, 0.5], [0.707, 0.707], [0.5, 0.866], [0.259, 0.966], [0, 1]]);
  if (shape === 'onion') return void rings([[1.15, 0.18], [1.16, 0.34], [0.95, 0.52], [0.55, 0.68], [0.22, 0.8], [0, 1]]);
  if (shape === 'pyramidal' || shape === 'cone') return void rings([[0, 1]]);
  if (shape === 'mansard') { const lid = rings([[0.86, 0.75], [0.62, 1]]); return void flat(lid.map(v => [v[0], v[2]]), () => top); }
  // the rest follow the building's own long side
  let best = 0, ux = 1, uz = 0; poly.forEach((a, i) => { const b = poly[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > best) { best = l; ux = (b[0] - a[0]) / l; uz = (b[1] - a[1]) / l; } });
  const loc = poly.map(q => [(q[0] - cx) * ux + (q[1] - cz) * uz, (q[1] - cz) * ux - (q[0] - cx) * uz]), bb = bbox(loc), mu = (bb[0] + bb[2]) / 2, mv = (bb[1] + bb[3]) / 2, hl = (bb[2] - bb[0]) / 2, hw = (bb[3] - bb[1]) / 2 || 1;
  const world = (u, v) => [cx + u * ux - v * uz, cz + u * uz + v * ux];
  if (shape === 'hipped' || shape === 'half-hipped') { const rl = Math.max(0, hl - hw), ridge = i => V(world(mu + clamp(loc[i][0] - mu, -rl, rl), mv), top);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = V(poly[i], wt), b = V(poly[j], wt), pa = ridge(i), pb = ridge(j); tri(a, b, pb); tri(a, pb, pa); } return; }
  // a sloping top over each piece of the outline, with the wall carried up underneath it
  const lifted = (pts, h, skip) => { flat(pts, h); pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]; if (skip && skip(a, b)) return; const ha = h(a), hb = h(b); if (ha - wt < 0.05 && hb - wt < 0.05) return;
      tri(V(a, wt), V(b, wt), V(b, hb), wallHex); tri(V(a, wt), V(b, hb), V(a, ha), wallHex); }); };
  if (shape === 'skillion') { let dx = -uz, dz = ux; if (bearing >= 0) { dx = Math.sin(bearing * PI / 180); dz = -Math.cos(bearing * PI / 180); }
    const along = q => q[0] * dx + q[1] * dz, lo = Math.min(...poly.map(along)), hi = Math.max(...poly.map(along));
    return void lifted(poly, q => wt + rise * (hi - along(q)) / (hi - lo || 1)); }
  for (const side of [1, -1]) { const out = []; for (let i = 0; i < n; i++) { const a = loc[i], b = loc[(i + 1) % n], fa = (a[1] - mv) * side, fb = (b[1] - mv) * side;
      if (fa >= 0) out.push(a); if (fa * fb < 0) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, mv]); } }
    if (out.length < 3) continue; const vOf = q => (q[1] - cz) * ux - (q[0] - cx) * uz, pts = out.map(q => world(q[0], q[1]));
    lifted(pts, q => wt + rise * Math.max(0, 1 - Math.abs(vOf(q) - mv) / hw), (a, b) => Math.abs(vOf(a) - mv) < 0.01 && Math.abs(vOf(b) - mv) < 0.01); }
}
let mappedBuildings = 0;
for (const [i, whole, parts] of (data.bp || [])) { const b = buildings[i]; if (!b || b.hand || b.eyeBase) continue;
  // Whitehall's government fronts are dressed by hand to fit the surveyed shape, so that stretch keeps it
  if (b.bb[2] >= 150 && b.bb[0] <= 460 && b.bb[3] >= -700 && b.bb[1] <= 30) continue;
  const prisms = [], caps = [], soft = hex => { const c = new THREE.Color(hex), h = c.getHSL({}, THREE.SRGBColorSpace); return c.setHSL(h.h, Math.min(h.s, 0.55), clamp(h.l, 0.3, 0.87), THREE.SRGBColorSpace); };
  for (const [poly, y0, wt, top, shape, wall, roof, bearing] of parts) {
    if (wt - y0 > 0.3) { const q = [poly, y0, wt]; if (wall) q.c = '#' + soft(wall).getHexString(); prisms.push(q); }
    if (shape !== 'flat') caps.push([poly, wt, top, shape, bearing, wall, roof]); }
  if (!prisms.length && !caps.length) continue;
  const bpTop = Math.max(...parts.map(q => q[3]));
  // Guard against incomplete OSM building:part (whole=1) records overwriting a much taller EA LiDAR footprint
  // (e.g. UCL Cruciform 17.2 vs 28.3 m, Supreme Court 14.2 vs 31.8 m, [16172] 16 vs 33.3 m, [14834] 6 vs 66 m).
  if (whole && prisms.length) {
    if (b.prisms && b.h > 8 && bpTop < b.h * 0.72) continue;
    b.prisms = prisms; b.mapped = true;
  } else b.prisms = (b.prisms || [[b.p, 0, b.h]]).concat(prisms);
  b.h = Math.max(bpTop, whole ? 3 : b.h); b.capList = caps; b.soft = soft; mappedBuildings++;
}
// solid footprints for hand-built monuments so you can't drive through them
const monument = (name, s) => { const p = LM[name]; if (!p) return; buildings.push({ p: [[p.x - s, p.z - s], [p.x + s, p.z - s], [p.x + s, p.z + s], [p.x - s, p.z + s]], h: 40, n: name, bb: [p.x - s, p.z - s, p.x + s, p.z + s], prisms: null, hand: true }); };
monument("Nelson's Column", 5.5); monument('Victoria Memorial', 11);
const bGrid = new Map(), eGrid = new Map(), tGrid = new Map(), pGrid = new Map();
const standGrid = new Map();   // people standing about, solid to someone on foot
// per kind: speed a car needs to break it off (m/s), share of that car's speed it costs, damage it does,
// how wide it is, how tall, how much of the car's speed it flies off with, and how much it jumps
const BREAKS = { bin: [1.5, 0.05, 1, 0.3, 0.9, 0.9, 1], bench: [4, 0.12, 4, 0.42, 1, 0.5, 0.7], busStop: [6, 0.15, 5, 0.12, 3, 0.15, 0.15], bikeDock: [30, 0.7, 30, 0.8, 1.2, 0.02, 0.02], bollard: [7, 0.28, 8, 0.12, 0.95, 0.45, 0.8], signal: [9, 0.25, 9, 0.15, 3.8, 0.12, 0.1], lamp: [11, 0.35, 14, 0.22, 5.5, 0.08, 0.1], postBox: [15, 0.45, 18, 0.34, 1.5, 0.25, 0.3], phoneBox: [15, 0.5, 24, 0.62, 2.6, 0.2, 0.2] };
for (const b of buildings) {
  gAdd(bGrid, b.bb[0], b.bb[1], b.bb[2], b.bb[3], b);
  const p = b.p; for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length]; gAdd(eGrid, Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[0], c[0]), Math.max(a[1], c[1]), [a[0], a[1], c[0], c[1], !!b.hand]); }
}
function buildingAt(x, z) { for (const b of gGet(bGrid, x, z)) { if (x < b.bb[0] || x > b.bb[2] || z < b.bb[1] || z > b.bb[3]) continue; if (pip(b.p, x, z)) return b; } return null; }
// Historic England listed-building points layer (tools/fetch_listed_buildings.py): keep a spatial list for HUD hints and
// mark the nearest map building with its grade so low listed buildings are not randomly promoted to glass towers.
const listedInfo = []; let listedMatched = 0;
if (A.layers && A.layers.listed && A.layers.listed.length) {
  for (const r of A.layers.listed) {
    if (Math.abs(r.x) < WORLD - 30 && Math.abs(r.z) < WORLD - 30) listedInfo.push(r);
    let best = null, bd = 20;
    for (const b of gGet(bGrid, r.x, r.z)) { const d = pip(b.p, r.x, r.z) ? 0 : Math.hypot((b.bb[0] + b.bb[2]) / 2 - r.x, (b.bb[1] + b.bb[3]) / 2 - r.z); if (d < bd) { bd = d; best = b; } }
    if (!best) for (const dx of [-25, 0, 25]) for (const dz of [-25, 0, 25]) for (const b of gGet(bGrid, r.x + dx, r.z + dz)) { const d = Math.hypot((b.bb[0] + b.bb[2]) / 2 - r.x, (b.bb[1] + b.bb[3]) / 2 - r.z); if (d < bd) { bd = d; best = b; } }
    if (best) { if (!best.listed) best.listed = r.grade || 'II'; listedMatched++; }
  }
}
// Raw OSM building tags layer (tools/fetch_osm_building_tags.py): join by bbox centre (same basis as fetch stats),
// preferring the same building name when two footprints are close. Supplies building class, material, start date,
// listed status and use to the typology classifier.
let osmTagged = 0;
if (A.layers && A.layers.osmTags && A.layers.osmTags.length) {
  for (const r of A.layers.osmTags) {
    let best = null, bs = 1e9; const rn = r.tags && r.tags.name;
    for (const dx of [-25, 0, 25]) for (const dz of [-25, 0, 25]) for (const b of gGet(bGrid, r.x + dx, r.z + dz)) {
      const d = Math.hypot((b.bb[0] + b.bb[2]) / 2 - r.x, (b.bb[1] + b.bb[3]) / 2 - r.z); if (d > 12) continue;
      const s = d - (rn && b.n && rn === b.n ? 2 : 0);
      if (s < bs) { bs = s; best = b; }
    }
    if (best) { best.osm = r.tags; osmTagged++; }
  }
}
// Systemic LiDAR/OSM anomaly guard: remove zero-height phantom courtyard/air_shaft/memorial blocks and clamp
// EA LiDAR tower-bleed outliers measured against the 1 m DSM/DTM crops (tools/audit_lidar_heights.py).
const LIDAR_PHANTOMS = new Set([25344, 25346, 25345, 25343, 25342, 24716, 24960, 25376, 24824]);
const LIDAR_CLAMPS = { 14828: 15.5, 24731: 3.5, 15913: 4.3, 16158: 17.0, 24634: 4.3, 26477: 0.5, 30897: 1.4 };
for (let i = buildings.length - 1; i >= 0; i--) {
  const b = buildings[i], t = b.osm || {};
  if (LIDAR_PHANTOMS.has(i) || t.building === 'air_shaft' || (t.historic === 'memorial' && polyArea(b.p) < 25)) {
    b.h = 0.2; b.prisms = [[b.p, 0, 0.2]]; b.hand = true; b.skipDraw = true;
  } else if (LIDAR_CLAMPS[i] !== undefined) {
    const cap = LIDAR_CLAMPS[i]; b.h = Math.min(b.h, cap);
    b.prisms = b.prisms ? b.prisms.map(([p, y0, y1]) => [p, Math.min(y0, cap - 0.5), Math.min(y1, cap)]).filter(q => q[2] - q[1] > 0.2) : [[b.p, 0, cap]];
    if (!b.prisms.length) b.prisms = [[b.p, 0, cap]];
  }
}
const waters = data.w.map(p => ({ p, bb: bbox(p) })); const wGrid = new Map();
for (const w of waters) gAdd(wGrid, w.bb[0], w.bb[1], w.bb[2], w.bb[3], w);
const lightSpots = [], farLights = [0, 1].map(() => new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
const roads = data.r.map(([p, w], i) => ({ p, w, ow: (data.ow || {})[i] || 0 })); const rGrid = new Map();
// Real OSM road rules/lane metadata layer: lanes, one-way, bus lanes, maxspeed and surface/cycle tags.
const mappedCrossingsOn = !!(A.layers && A.layers.crossings && A.layers.crossings.length);
let roadTagged = 0, roadLaned = 0, roadBus = 0;
if (A.layers && A.layers.roadTags) for (const [k, t] of Object.entries(A.layers.roadTags)) {
  const r = roads[+k]; if (!r) continue; r.tags = t; roadTagged++;
  if (typeof t.l === 'number') r.lanes = t.l; else { const sum = (t.lf || 0) + (t.lb || 0); if (sum) r.lanes = sum; }
  if (r.lanes) roadLaned++;
  if (t.ow) r.ow = t.ow;
  if (t.bp || t.bl || t.bL || t.ba || t.bpl || t.bpr) {
    const sides = []; if (t.bpl) sides.push(-1); if (t.bpr) sides.push(1);
    if (t.ba) { const ps = String(t.ba).split('|'); if (/designated|yes|bus|psv/.test(ps[0] || '')) sides.push(-1); if (/designated|yes|bus|psv/.test(ps[ps.length - 1] || '')) sides.push(1); }
    if (!sides.length) sides.push(1);
    r.busSides = [...new Set(sides)]; roadBus++;
  }
}
function speedLimit(tags) {
  if (!tags || !tags.ms) return 0;
  const s = String(tags.ms).toLowerCase(), m = s.match(/(\d+(?:\.\d+)?)/); if (!m) return 0;
  const v = parseFloat(m[1]);
  if (/mph/.test(s)) return v * 0.44704;
  if (/km/.test(s)) return v / 3.6;
  return v > 20 ? v / 3.6 : v * 0.44704;   // bare UK values are mph
}
for (const r of roads) for (let i = 0; i < r.p.length - 1; i++) { const a = r.p[i], c = r.p[i + 1], h = r.w / 2 + 1; gAdd(rGrid, Math.min(a[0], c[0]) - h, Math.min(a[1], c[1]) - h, Math.max(a[0], c[0]) + h, Math.max(a[1], c[1]) + h, [a[0], a[1], c[0], c[1], r.w, r.ow || 0]); }
const inTraffic = (x, z) => gGet(rGrid, x, z).some(s => { if (s[4] < 7) return false; const c = closestOnSeg(s[0], s[1], s[2], s[3], x, z); return Math.hypot(c[0] - x, c[1] - z) < s[4] / 2 - 0.4; });
// the carriageway only: mapped footways run along the pavement itself
function onStreet(x, z, pad = 0) { const quad = Math.hypot(x + 212, z + 2576) < 52; for (const s of gGet(rGrid, x, z)) { if (s[4] < 5 || (quad && s[4] <= 7)) continue; const c = closestOnSeg(s[0], s[1], s[2], s[3], x, z); if (Math.hypot(c[0] - x, c[1] - z) < s[4] / 2 + pad) return true; } return false; }
// where three or more main streets run together the lanes are left unpainted, as they would only cross each other
const tangle = new Map();
function tangled(x, z) { const key = Math.round(x / 3) * 100003 + Math.round(z / 3); let v = tangle.get(key); if (v !== undefined) return v; const seen = [];
  for (const [ox, oz] of [[0, 0], [11, 0], [-11, 0], [0, 11], [0, -11]]) for (const s of gGet(rGrid, x + ox, z + oz)) { if (s[4] < 9) continue; const c = closestOnSeg(s[0], s[1], s[2], s[3], x, z); if (Math.hypot(c[0] - x, c[1] - z) > 18) continue; const a = Math.atan2(s[3] - s[1], s[2] - s[0]); if (!seen.some(b => Math.abs(Math.sin(a - b)) < 0.36)) seen.push(a); }
  tangle.set(key, v = seen.length > 2); return v; }
function onRoad(x, z, pad = 0.6) { for (const s of gGet(rGrid, x, z)) { const c = closestOnSeg(s[0], s[1], s[2], s[3], x, z); if (Math.hypot(c[0] - x, c[1] - z) < s[4] / 2 + pad) return true; } return false; }
function inWaterRaw(x, z) { for (const w of gGet(wGrid, x, z)) { if (x < w.bb[0] || x > w.bb[2] || z < w.bb[1] || z > w.bb[3]) continue; if (pip(w.p, x, z)) return true; } return false; }
// ---------- real ground heights (LiDAR), bridge decks and water surfaces ----------
const HG = (() => { const h = data.hg, bin = atob(h.b), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return { x0: h.x0, step: h.step, n: h.n, v: new Int16Array(u.buffer) }; })();
function hAt(x, z) { const n = HG.n, i = clamp((x - HG.x0) / HG.step, 0, n - 1.001), j = clamp((z - HG.x0) / HG.step, 0, n - 1.001), a = i | 0, b = j | 0, u = i - a, v = j - b, k = b * n + a, H = HG.v;
  return (u + v <= 1 ? H[k] + (H[k + 1] - H[k]) * u + (H[k + n] - H[k]) * v : H[k + n + 1] + (H[k + n] - H[k + n + 1]) * (1 - u) + (H[k + 1] - H[k + n + 1]) * (1 - v)) / 100; }
for (const [i, pr] of Object.entries(data.br || {})) if (roads[i]) roads[i].br = pr;
await breathe(24, 'Levelling streets');
// grade the ground under every street: the laser survey is lumpy at street scale, which tore holes in junctions
(function gradeRoads() {
  const { n, x0, step, v: H } = HG, sw = new Float32Array(n * n), sh = new Float32Array(n * n), top = new Float32Array(n * n);
  for (const r of roads) { if (r.w < 5 || r.br) continue; const pts = [];
    for (let i = 0; i < r.p.length - 1; i++) { const a = r.p[i], b = r.p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(l / 2)); for (let j = i ? 1 : 0; j <= k; j++) pts.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]); }
    const raw = pts.map(q => hAt(q[0], q[1])), hw = r.w / 2, full = hw + 2.2, reach = hw + 6;
    pts.forEach(([x, z], i) => { let a = 0, c = 0; for (let k = Math.max(0, i - 6); k <= Math.min(pts.length - 1, i + 6); k++) { const w = 7 - Math.abs(k - i); a += raw[k] * w; c += w; } const y = a / c * 100;
      for (let u = Math.max(0, Math.ceil((x - reach - x0) / step)); u <= Math.min(n - 1, Math.floor((x + reach - x0) / step)); u++) for (let t = Math.max(0, Math.ceil((z - reach - x0) / step)); t <= Math.min(n - 1, Math.floor((z + reach - x0) / step)); t++) {
        const d = Math.hypot(x0 + u * step - x, x0 + t * step - z); if (d >= reach) continue; const f = d <= full ? 1 : (reach - d) / (reach - full), w = f / (1 + d * d * 0.12), k = t * n + u; sw[k] += w; sh[k] += w * y; if (f > top[k]) top[k] = f; } }); }
  for (let k = 0; k < n * n; k++) if (sw[k] > 0) { if (inWaterRaw(x0 + (k % n) * step, x0 + Math.floor(k / n) * step)) continue; H[k] = Math.round(H[k] + clamp(sh[k] / sw[k] - H[k], -130, 130) * top[k]); }
})();
for (const r of roads) if (!r.br && r.p.some((q, i) => i && inWaterRaw((q[0] + r.p[i - 1][0]) / 2, (q[1] + r.p[i - 1][1]) / 2))) r.br = r.p.map(q => [q[0], q[1], hAt(q[0], q[1])]);
await breathe(30, 'Cutting archways');
// archways: where a street really runs through a building, cut a passage out of the lower storeys
const arches = [];
(function cutArches() {
  const area = p => { let a = 0; for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length]; a += u[0] * v[1] - v[0] * u[1]; } return Math.abs(a) / 2; };
  const clip = (poly, f) => { const out = []; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], fa = f(a), fb = f(b); if (fa >= 0) out.push(a); if (fa * fb < 0) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); } } return out.length > 2 && area(out) > 5 ? out : null; };
  const skip = b => b.hand || /Palace of Westminster|Abbey|Cathedral|Church|Station/.test(b.n) || (b.bb[0] > 345 && b.bb[2] < 500 && b.bb[1] > 45 && b.bb[3] < 360);
  for (const r of roads) { if (r.w < 5 || r.br) continue;
    const pts = [];
    for (let i = 0; i < r.p.length - 1; i++) { const a = r.p[i], c = r.p[i + 1], l = Math.hypot(c[0] - a[0], c[1] - a[1]), k = Math.max(1, Math.ceil(l)); for (let j = i ? 1 : 0; j <= k; j++) pts.push([a[0] + (c[0] - a[0]) * j / k, a[1] + (c[1] - a[1]) * j / k]); }
    const at = pts.map(q => buildingAt(q[0], q[1]));
    for (let i = 1; i < pts.length; i++) { const b = at[i]; if (!b || at[i - 1] === b) continue; let j = i; while (j < pts.length && at[j] === b) j++;
      if (j >= pts.length) break; const run = pts.slice(i - 1, j + 1), A = run[0], B = run[run.length - 1], L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (skip(b) || L < 5 || L > 70) continue;
      const dx = (B[0] - A[0]) / L, dz = (B[1] - A[1]) / L; let dev = 0; for (const q of run) dev = Math.max(dev, Math.abs((q[0] - A[0]) * -dz + (q[1] - A[1]) * dx)); if (dev > 2) continue;
      let base = 1e9; for (const q of b.p) base = Math.min(base, hAt(q[0], q[1]));
      const H = clamp(Math.max(hAt(A[0], A[1]), hAt(B[0], B[1])) - base + 5.2, 5, 8); if (b.h < H + 2) continue;
      const hw = Math.min(r.w, 11) / 2 + 0.7 + dev, side = q => (q[0] - A[0]) * -dz + (q[1] - A[1]) * dx, next = [], upper = [];
      for (const [poly, y0, y1] of (b.prisms || [[b.p, 0, b.h]])) { if (y0 >= H - 0.05) { upper.push([poly, y0, y1]); continue; }
        for (const f of [q => side(q) - hw, q => -side(q) - hw]) { const c = clip(poly, f); if (c) next.push([c, y0, Math.min(y1, H)]); }
        if (y1 > H + 0.3) { const up = [poly, H, y1]; up.arch = true; upper.push(up); } }
      b.prisms = next.concat(upper); if (!b.prisms.length) { b.prisms = null; continue; }
      // where the street meets the walls, for the stone surround
      for (const end of [[A, run[1]], [B, run[run.length - 2]]]) { const [o, n] = end; let lo = 0, hi = 1; for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2; pip(b.p, o[0] + (n[0] - o[0]) * m, o[1] + (n[1] - o[1]) * m) ? hi = m : lo = m; }
        const x = o[0] + (n[0] - o[0]) * hi, z = o[1] + (n[1] - o[1]) * hi; let e = null, bd = 1e9; for (let k = 0; k < b.p.length; k++) { const u = b.p[k], v = b.p[(k + 1) % b.p.length], c = closestOnSeg(u[0], u[1], v[0], v[1], x, z), d = Math.hypot(c[0] - x, c[1] - z); if (d < bd) { bd = d; e = [u, v]; } }
        const l = Math.hypot(e[1][0] - e[0][0], e[1][1] - e[0][1]) || 1, tx = (e[1][0] - e[0][0]) / l, tz = (e[1][1] - e[0][1]) / l; let nx = -tz, nz = tx; if (pip(b.p, x + nx * 0.4, z + nz * 0.4)) { nx = -nx; nz = -nz; }
        const cross = Math.abs(tx * -dz + tz * dx); if (cross < 0.5) continue;
        arches.push({ x, z, tx, tz, nx, nz, w: Math.min(hw / cross, 11), y: base, h: H }); }
      i = j; } }
})();
const dGrid = new Map(), decks = [];
for (const r of roads) if (r.br) decks.push({ pr: r.br, w: r.w, car: r.w >= 5 });
for (const d of decks) for (let i = 0; i < d.pr.length - 1; i++) { const a = d.pr[i], b = d.pr[i + 1], h = d.w / 2 + 3; gAdd(dGrid, Math.min(a[0], b[0]) - h, Math.min(a[1], b[1]) - h, Math.max(a[0], b[0]) + h, Math.max(a[1], b[1]) + h, [a, b, d.w, d]); }
function deckAt(x, z, pad = 2.2, skip) { let best = null, bd = 1e9; for (const [a, b, w, d] of gGet(dGrid, x, z)) { if (d === skip) continue; const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz; let t = l ? ((x - a[0]) * dx + (z - a[1]) * dz) / l : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const e = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) - w / 2; if (e < pad && e < bd) { bd = e; best = a[2] + (b[2] - a[2]) * t; } } return best; }
function profileH(pr, x, z) { let best = pr[0][2], bd = 1e18; for (let i = 0; i < pr.length - 1; i++) { const a = pr[i], b = pr[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz; let t = l ? ((x - a[0]) * dx + (z - a[1]) * dz) / l : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = (a[0] + dx * t - x) ** 2 + (a[1] + dz * t - z) ** 2; if (d < bd) { bd = d; best = a[2] + (b[2] - a[2]) * t; } } return best; }
function waterY(x, z) { for (const w of gGet(wGrid, x, z)) if (pip(w.p, x, z)) return w.y; return data.th; }
waters.forEach((w, i) => w.y = data.wl[i] === null ? data.th : data.wl[i]);
// Walkable raised platforms (landmark podiums, steps, landings, benches): oriented boxes with an absolute top height.
// They are climbable only when the next top is within a small step rise of your feet; taller sides act as solid walls.
function addPlatform(x, z, hw, hd, top, ry = 0, climb = 0.45) {
  const b = { x, z, hw, hd, top, c: Math.cos(ry), s: Math.sin(ry), climb };
  const ex = Math.abs(hw * b.c) + Math.abs(hd * b.s) + 0.05, ez = Math.abs(hw * b.s) + Math.abs(hd * b.c) + 0.05;
  gAdd(pGrid, x - ex, z - ez, x + ex, z + ez, b);
  return b;
}
function platformAt(x, z, ref = 99, climb = 0.45) {
  let best = null;
  for (const b of gGet(pGrid, x, z)) {
    const dx = x - b.x, dz = z - b.z, lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c;
    if (Math.abs(lx) > b.hw || Math.abs(lz) > b.hd) continue;
    if (ref !== 99 && b.top > ref + Math.min(climb, b.climb)) continue;
    if (best === null || b.top > best) best = b.top;
  }
  return best;
}
// height to stand on: a bridge deck or walkable platform if you're level with it (or arriving fresh), otherwise the ground
function groundAt(x, z, ref = 99, climb = 0.45) { const d = deckAt(x, z); const wet = inWaterRaw(x, z); const g = wet ? waterY(x, z) : hAt(x, z);
  let y = g; if (d !== null && d <= ref + 0.9 && d > g - 0.6) y = d;
  const p = platformAt(x, z, ref, climb); if (p !== null && p > y) y = p;
  return y; }
function inWater(x, z, y = 99) { if (!inWaterRaw(x, z)) return false; const d = deckAt(x, z); return d === null || y < d - 1.8; }
// houseboats, barges and low river structures mapped as buildings over water are not 12 m blocks
for (const b of buildings) { if (b.hand || b.eyeBase || !b.p.length) continue; let cx = 0, cz = 0; for (const q of b.p) { cx += q[0]; cz += q[1]; } cx /= b.p.length; cz /= b.p.length;
  if (inWaterRaw(cx, cz) && polyArea(b.p) < 900 && b.h > 4.5) { b.h = 3.8; b.prisms = null; b.capList = null; b.soft = null; } }
const wallGrid = new Map();   // river-wall segments, filled when the walls are built
// the nearest way back onto a road, if this spot is on one (negative distance) or close to one
function roadGap(x, z) { let d = 1e9, qx = x, qz = z; for (const s of gGet(rGrid, x, z)) { if (s[4] < 5) continue; const q = closestOnSeg(s[0], s[1], s[2], s[3], x, z), g = Math.hypot(q[0] - x, q[1] - z) - (s[4] / 2 - 0.2); if (g < d) { d = g; qx = q[0]; qz = q[1]; } } return [d, qx, qz]; }
function collide(o, r) {
  let nx = 0, nz = 0, hit = false;
  let b = solidAt(o.x, o.z);
  const gap = b && !b.hand ? roadGap(o.x, o.z) : null; if (gap && gap[0] <= 0) b = null;   // an archway or passage
  if (b) { let best = 1e9, bx = 0, bz = 0; const ps = b.solids && b.solids.length ? b.solids : [b.p];
    for (const p of ps) for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length]; const q = closestOnSeg(a[0], a[1], c[0], c[1], o.x, o.z); const d = Math.hypot(q[0] - o.x, q[1] - o.z); if (d < best) { best = d; bx = q[0]; bz = q[1]; } }
    if (gap && gap[0] < best) { const l = Math.hypot(gap[1] - o.x, gap[2] - o.z) || 1; bx = o.x + (gap[1] - o.x) / l * gap[0]; bz = o.z + (gap[2] - o.z) / l * gap[0]; best = Math.hypot(bx - o.x, bz - o.z); }
    const d = best || 1e-3; nx = (bx - o.x) / d; nz = (bz - o.z) / d; o.x = bx + nx * (r + 0.05); o.z = bz + nz * (r + 0.05); hit = true; }
  for (let i = ci(o.x - r); i <= ci(o.x + r); i++) for (let j = ci(o.z - r); j <= ci(o.z + r); j++) {
    const es = eGrid.get(i * GW + j); if (!es) continue;
    for (const e of es) { const q = closestOnSeg(e[0], e[1], e[2], e[3], o.x, o.z); const dx = o.x - q[0], dz = o.z - q[1], d2 = dx * dx + dz * dz;
      if (d2 < r * r && d2 > 1e-8) { if (!e[4] && roadGap(q[0], q[1])[0] < -0.2) continue; const d = Math.sqrt(d2); nx = dx / d; nz = dz / d; o.x = q[0] + nx * r; o.z = q[1] + nz * r; hit = true; } }
  }
  // raised platform sides: block anyone whose feet are below the top by more than a step, but leave tops walkable
  { const baseY = o.gy !== undefined ? o.gy : groundAt(o.x, o.z, 99, 0.45), climb = o.type ? 0.12 : 0.45, seen = new Set();
    for (let i = ci(o.x - r - 2); i <= ci(o.x + r + 2); i++) for (let j = ci(o.z - r - 2); j <= ci(o.z + r + 2); j++) {
      const list = pGrid.get(i * GW + j); if (!list) continue;
      for (const b of list) { if (seen.has(b)) continue; seen.add(b); if (b.top <= baseY + Math.min(climb, b.climb)) continue;
        const dx = o.x - b.x, dz = o.z - b.z, lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c, qx = clamp(lx, -b.hw, b.hw), qz = clamp(lz, -b.hd, b.hd), ex = lx - qx, ez = lz - qz, d2 = ex * ex + ez * ez;
        if (d2 >= r * r) continue;
        let nlx, nlz, pen; if (d2 > 1e-8) { const d = Math.sqrt(d2); nlx = ex / d; nlz = ez / d; pen = r - d; }
        else { const ax = b.hw - Math.abs(lx), az = b.hd - Math.abs(lz); if (ax < az) { nlx = lx >= 0 ? 1 : -1; nlz = 0; pen = ax + r; } else { nlx = 0; nlz = lz >= 0 ? 1 : -1; pen = az + r; } }
        const wnx = nlx * b.c + nlz * b.s, wnz = -nlx * b.s + nlz * b.c; o.x += wnx * pen; o.z += wnz * pen; nx = wnx; nz = wnz; hit = true;
      }
    }
  }
  for (const t of gGet(tGrid, o.x, o.z)) {
    const piece = t[3]; if (piece && piece.down) continue;
    const dx = o.x - t[0], dz = o.z - t[1], tr = r + t[2], d2 = dx * dx + dz * dz;
    if (d2 < tr * tr && d2 > 1e-8) { if (piece && o.car && knock(piece, o.car, -dx, -dz)) continue; const d = Math.sqrt(d2); nx = dx / d; nz = dz / d; o.x = t[0] + nx * tr; o.z = t[1] + nz * tr; hit = true; }
  }
  const fast = o.maxV !== undefined && Math.hypot(o.vx, o.vz) > 19;
  if (!o.swim && !fast && o.gy !== undefined) for (const e of gGet(wallGrid, o.x, o.z)) { if (o.gy < e[4] - 2.2 || o.gy > e[4] + 1.5) continue; const q = closestOnSeg(e[0], e[1], e[2], e[3], o.x, o.z); const dx = o.x - q[0], dz = o.z - q[1], d = Math.hypot(dx, dz), rr = Math.min(r, 1.3) + 0.25;
    if (d < rr && d > 1e-4) { nx = dx / d; nz = dz / d; o.x = q[0] + nx * rr; o.z = q[1] + nz * rr; hit = true; } }
  if (!o.swim && !fast && o.px !== undefined && o.gy !== undefined && inWater(o.x, o.z, o.gy) && !inWater(o.px, o.pz, o.gy) && Math.hypot(o.x - o.px, o.z - o.pz) < 4) {   // bridge parapet
    nx = o.px - o.x; nz = o.pz - o.z; const d = Math.hypot(nx, nz) || 1; nx /= d; nz /= d; o.x = o.px; o.z = o.pz; hit = true; }
  o.px = o.x; o.pz = o.z;
  o.x = clamp(o.x, -WORLD, WORLD); o.z = clamp(o.z, -WORLD, WORLD);
  return hit ? [nx, nz] : null;
}

// ---------- stylised London facades ----------
// Window grids are drawn in the shader from world position: punched sash windows with white frames on
// stone/brick/stucco, ribbon glazing on modern blocks, tall pointed gothic windows on Parliament and the Abbey.
// Per-vertex attributes: color = wall colour, aTop = this tier's top height (for cornices), aSeed = per building.
const facadeUniforms = { uNight: { value: 0 }, uHide: { value: null } };
// Real-time nearest-8 dynamic streetlamp shader uniform pool (zero extra draw calls / zero Three.js PointLights).
const MAX_LAMPS = 14, lampPosU = Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4(0, -999, 0, 0));
const lampPool = { uLamps: { value: lampPosU }, uLampNight: facadeUniforms.uNight };
// Landmarks floodlit after dark: up to eight boxes around the camera (centre x, z, half width, half depth) with (ground height, building height)
const floodU = Array.from({ length: 8 }, () => new THREE.Vector4()), floodG = Array.from({ length: 8 }, () => new THREE.Vector2(0, 1)), floodSites = [];
Object.assign(lampPool, { uFlood: { value: floodU }, uFloodG: { value: floodG } });
const allLampPts = []; let shopGlow = [];
// lets a plain material be lit by the street lamps too
const underLamps = m => { const was = m.onBeforeCompile, key = m.customProgramCacheKey ? m.customProgramCacheKey() : ''; m.onBeforeCompile = (sh, r) => { was.call(m, sh, r); Object.assign(sh.uniforms, lampPool);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLampP;').replace('#include <project_vertex>', '#include <project_vertex>\nvLampP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + LAMP_DECL + 'varying vec3 vLampP;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + LAMP_EVAL('vLampP', 'vec3(0.0, 1.0, 0.0)')); };
  m.customProgramCacheKey = () => 'lamps' + key; return m; };
const LAMP_DECL = `#define MAX_LAMPS ${MAX_LAMPS}\nuniform vec4 uLamps[MAX_LAMPS]; uniform vec4 uFlood[8]; uniform vec2 uFloodG[8]; uniform float uLampNight;\n`;
const LAMP_EVAL = (posExpr, nrmExpr) => `{ if (uLampNight > 0.05) { vec3 lSum = vec3(0.0); for (int li = 0; li < MAX_LAMPS; li++) { vec3 dL = uLamps[li].xyz - (${posExpr}); float dist2 = dot(dL, dL); float rad = uLamps[li].w; if (rad > 0.1 && dist2 < rad * rad) { float att = pow(max(0.0, 1.0 - sqrt(dist2) / rad), 1.7); float ndl = max(0.22, dot(normalize(${nrmExpr}), normalize(dL))); lSum += vec3(1.0, 0.72, 0.34) * att * ndl * 2.1; } } for (int fi = 0; fi < 8; fi++) { vec4 fb = uFlood[fi]; if (fb.z <= 0.0) continue; vec2 fd = ((${posExpr}) - vec3(fb.x, 0.0, fb.y)).xz; fd = abs(fd) - fb.zw; float fin = 1.0 - smoothstep(-0.5, 0.5, max(fd.x, fd.y)); if (fin <= 0.0) continue; float fh = max(0.0, (${posExpr}).y - uFloodG[fi].x); vec3 fn = normalize(${nrmExpr}); float up = smoothstep(0.75, 0.35, abs(fn.y)) * smoothstep(0.0, 0.8, fh), beam = 1.0, fall = 0.0;
  if (uFloodG[fi].y > 40.0) fall = 0.62 / (1.0 + fh * 0.028);   // a column or a tower, lit all the way up from its foot
  else { vec2 ft = normalize(vec2(fn.z, -fn.x) + 1e-5); float fa = (fract(dot((${posExpr}).xz, ft) / 6.6) - 0.5) * 6.6, sp = 0.55 + fh * 0.34; beam = 0.16 + exp(-fa * fa / (sp * sp)); fall = 0.95 / (1.0 + fh * fh * 0.022); }   // fans of light from lamps set along the foot of the wall
  lSum += vec3(1.0, 0.70, 0.38) * fin * up * beam * fall * 0.62; } totalEmissiveRadiance += diffuseColor.rgb * lSum * uLampNight; } }`;
const wetMats = [], wetU = { value: 0 };   // surfaces that darken and shine in the rain
// Real photographed 4×4 interior-mapping atlas shared across both far/mid facadeMat AND near fullFacades glassMat (surfaces/CREDITS.txt)
const interiorFallback = new THREE.DataTexture(new Uint8Array([18, 22, 26, 255]), 1, 1); interiorFallback.needsUpdate = true;
const interiorU = { value: interiorFallback };
new THREE.TextureLoader().load('surfaces/interiors.webp', tex => { tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = 8; interiorU.value = tex; }, undefined, () => {});
const bayCount = (L, cw) => L < 1.9 ? 0 : Math.max(1, Math.round(L / cw));
let facadeDepthMat = null;
const facadeDepth = () => facadeDepthMat || (facadeDepthMat = hiddenDepth('facadedepth', 'aId', 'int hid = int(aId + 0.5); if (texelFetch(uHide, ivec2(hid % 256, hid / 256), 0).r > 0.5) gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed - normal * 0.8, 1.0);'));   // a wall replaced by its detailed self still throws its shadow, from just behind the new windows
function facadeMaterial(style) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.85, metalness: 0 });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, facadeUniforms, lampPool, { uStyle: { value: style }, uSoft: styleU, uWet: wetU, uSky: photoSky.uniforms.uMap, uSkyTurn: photoSky.uniforms.uOffset, uInteriors: interiorU,
      uAsh: { value: surf.pic('river') }, uAshN: { value: surf.pic('river_n') }, uBrk: { value: surf.pic('brick') }, uBrkN: { value: surf.pic('brick_n') } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aTop; attribute float aSeed; attribute float aBase; attribute float aId; varying float vId; attribute vec2 aSpan; varying vec2 vSpan; varying float vBase; varying vec3 vWPos; varying vec3 vWNrm; varying float vTop; varying float vSeed;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal); vTop = aTop; vSeed = aSeed; vBase = aBase; vId = aId; vSpan = aSpan;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWPos; varying vec3 vWNrm; varying float vTop; varying float vSeed; varying float vBase; uniform float uStyle, uNight, uSoft, uWet; varying float vId; varying vec2 vSpan; uniform sampler2D uHide;
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float gWin = 0.0; float gLit = 0.0; float gDim = 1.0;
float cov(float x, float a, float b, float w){ w = max(w, 1e-4); return max(0.0, min(x + 0.5 * w, b) - max(x - 0.5 * w, a)) / w; }   // how much of this pixel lies between a and b
` + LAMP_DECL + `uniform sampler2D uSky, uAsh, uAshN, uBrk, uBrkN, uInteriors; uniform float uSkyTurn; vec2 gNm = vec2(0.0); vec3 gInt = vec3(0.0);`)
      .replace('#include <color_fragment>', `#include <color_fragment>
if (texture2D(uHide, (vec2(mod(floor(vId + 0.5), 256.0), floor(floor(vId + 0.5) / 256.0)) + 0.5) / 256.0).r > 0.5) discard;
{
  vec3 N = normalize(vWNrm); float wall = step(abs(N.y), 0.4);
  vec3 T = normalize(vec3(N.z, 0.0, -N.x));
  float u = dot(vWPos, T), y = vWPos.y - vBase;
  vec3 wallC = diffuseColor.rgb;
  vec2 cellS = uStyle < 0.5 ? vec2(3.3, 3.5) : uStyle < 1.5 ? vec2(1.6, 3.6) : vec2(2.4, 7.0);
  float blank = step(vSpan.y, 0.1); if (blank < 0.5) cellS.x = vSpan.y;
  vec2 cell = vec2((u - vSpan.x) / cellS.x, (y - 0.4) / cellS.y), id = floor(cell), f = fract(cell);
  vec2 fw = fwidth(cell); float aa = smoothstep(0.12, 0.45, max(fw.x, fw.y)), aw = smoothstep(0.35, 0.9, max(fw.x, fw.y));
  float ground = step(y, 4.2) * step(uStyle, 0.5) * step(vSeed, 998.0);
  float win = 0.0, frame = 0.0;
  if (uStyle < 0.5) {          // classic: sash windows, white frames, shopfronts at street level
    vec2 lo = ground > 0.5 ? vec2(0.08, 0.05) : vec2(0.3, 0.3), hi = ground > 0.5 ? vec2(0.92, 0.82) : vec2(0.7, 0.86);
    float inner = cov(f.x, lo.x, hi.x, fw.x) * cov(f.y, lo.y, hi.y, fw.y);
    float outer = cov(f.x, lo.x - 0.045, hi.x + 0.045, fw.x) * cov(f.y, lo.y - 0.04, hi.y + 0.03, fw.y);
    float midY = (lo.y + hi.y) * 0.5, bar = cov(f.y, midY - 0.012, midY + 0.012, fw.y) * inner * (1.0 - ground);   // sash bar
    win = inner - bar; frame = outer - inner + bar;
  } else if (uStyle < 1.5) {   // modern: continuous ribbon glazing with thin mullions
    float band = cov(f.y, 0.28, 0.92, fw.y), mull = cov(f.x, 0.94, 1.0, fw.x);
    win = band * (1.0 - mull); frame = band * mull;
  } else {                      // gothic: tall pointed windows between buttress ribs (anti-aliased for clean riverfront reads)
    float px = abs(f.x - 0.5);
    float tipW = 0.22 * clamp(1.0 - (f.y - 0.76) / 0.16, 0.0, 1.0);
    float halfW = mix(0.22, tipW, step(0.76, f.y));
    float fwX = max(fw.x * 1.15, 0.018), fwY = max(fw.y * 1.15, 0.018);
    win = (1.0 - smoothstep(halfW - fwX, halfW + fwX, px)) * smoothstep(0.11 - fwY, 0.11 + fwY, f.y) * (1.0 - smoothstep(0.92 - fwY, 0.92 + fwY, f.y));
    float rib = smoothstep(0.88, 0.98, f.x) + (1.0 - smoothstep(0.02, 0.12, f.x));
    wallC *= 1.0 - rib * 0.055;
    wallC *= 0.975 + 0.03 * smoothstep(0.40, 0.60, fract(y * 0.5));   // clean ashlar stone courses
  }
  // Exposed blank party walls (e.g. Soho side gables): subtle brick string courses & recessed blind arches so they never read as flat slabs
  if (blank > 0.5 && wall > 0.5) {
    float course = (1.0 - smoothstep(0.0, 0.06, abs(fract(y / 3.5) - 0.96))) * 0.14;
    float bx = abs(fract(u / 3.2) - 0.5), by = fract(y / 3.5);
    float archTop = 0.70 + 0.12 * sqrt(max(0.0, 1.0 - pow(bx / 0.24, 2.0)));
    float blindArch = (1.0 - smoothstep(0.22, 0.25, bx)) * step(0.18, by) * (1.0 - smoothstep(archTop - 0.03, archTop + 0.03, by));
    float blindSill = (1.0 - smoothstep(0.24, 0.27, bx)) * step(0.14, by) * step(by, 0.19);
    wallC *= 1.0 - course - blindArch * 0.22 * (1.0 - aa * 0.5);
    wallC = mix(wallC, vec3(0.84, 0.79, 0.70), blindSill * 0.35 * (1.0 - aa * 0.5));
  }
  win *= wall * (1.0 - blank); frame *= wall * (1.0 - blank);
  // cornice: a pale band and a dark shadow line just under each roofline
  float dTop = vTop - vWPos.y;
  float cornice = wall * step(dTop, 0.9) * step(0.0, dTop);
  float shade = wall * step(0.9, dTop) * step(dTop, 1.15);
  // shopfront fascia: a painted band above ground-floor windows, colour picked per building
  float fascia = ground * wall * step(3.45, y) * step(y, 4.05);
  vec3 fasciaC = h21(vec2(vSeed, 3.0)) < 0.33 ? vec3(0.08, 0.16, 0.28) : h21(vec2(vSeed, 4.0)) < 0.5 ? vec3(0.12, 0.25, 0.16) : vec3(0.35, 0.07, 0.08);
  float r = h21(id + vSeed);
  gLit = step(0.52, h21(id * 1.7 + vSeed)) * (0.35 + 0.85 * h21(id * 2.9 + vSeed + 4.1));
  vec3 glass = mix(vec3(0.18, 0.24, 0.28), vec3(0.28, 0.35, 0.40), r);
  if (uStyle > 0.5 && uStyle < 1.5) glass = mix(vec3(0.28, 0.40, 0.46), vec3(0.38, 0.50, 0.56), r);
  float tracery = 0.0;
  if (uStyle > 1.5) {
    glass = mix(vec3(0.14, 0.20, 0.29), vec3(0.21, 0.27, 0.37), r);
    glass = mix(glass, mix(vec3(0.10, 0.13, 0.17), vec3(0.17, 0.20, 0.25), r), uSoft * 0.92);
    float px = abs(f.x - 0.5);
    float barFade = (1.0 - smoothstep(0.008, 0.022, max(fw.x, fw.y))) * (1.0 - uSoft * 0.85);
    float bars = max(max(step(px, 0.014), step(abs(px - 0.082), 0.010)), max(step(abs(f.y - 0.37), 0.012), step(abs(f.y - 0.60), 0.012)));
    float lead = step(0.82, fract((f.x * cellS.x + f.y * cellS.y) * 5.0)) + step(0.82, fract((f.x * cellS.x - f.y * cellS.y) * 5.0));
    glass *= 1.0 + 0.12 * min(lead, 1.0) * barFade * (1.0 - uSoft);
    tracery = bars * win * barFade * 0.25;
    float reveal = step(px, 0.205) * step(0.095, f.y) * step(f.y, 0.945) * (1.0 - win) * wall * (1.0 - blank);
    wallC *= 1.0 + reveal * (step(0.5, f.x) * 0.05 - 0.025) * barFade;
  }
  vec3 c = wallC;
  c = mix(c, vec3(0.95, 0.94, 0.9), frame * (1.0 - aw) * 0.8);
  c = mix(c, glass, win * (1.0 - aw * 0.6));
  c = mix(c, mix(wallC * 0.84, glass, 0.24), aa * 0.38 * wall);
  c = mix(c, min(wallC * 1.12, vec3(1.0)), cornice); c *= 1.0 - shade * 0.35;
  c = mix(c, fasciaC, fascia);
  // masonry: brick courses on warm red walls, ashlar blocks on stone and stucco, panel joints on modern fronts
  float solid = wall * (1.0 - win) * (1.0 - frame) * (1.0 - fascia) * (1.0 - cornice);
  float brickish = step(wallC.g * 2.0, wallC.r) * step(uStyle, 0.5);
  vec2 asUv = vec2(u, y) / ${surf.size('river').toFixed(2)} + vSeed * 0.137, brUv = vec2(u, y) / ${surf.size('brick').toFixed(2)} + vSeed * 0.071;
  vec3 asT = texture2D(uAsh, asUv).rgb / ${surf.mean('river')}, brT = texture2D(uBrk, brUv).rgb / ${surf.mean('brick')};
  vec2 asN = texture2D(uAshN, asUv).xy * 2.0 - 1.0, brN = texture2D(uBrkN, brUv).xy * 2.0 - 1.0;
  float photo = solid * (1.0 - uSoft);
  if (uStyle < 0.5 || uStyle > 1.5) {
    vec3 grain = mix(mix(vec3(1.0), clamp(asT, 0.68, 1.32), 0.45), brT, brickish);
    grain = mix(vec3(dot(grain, vec3(0.2126, 0.7152, 0.0722))), grain, 0.55 + 0.35 * brickish);
    c *= mix(vec3(1.0), clamp(grain, 0.42, 1.65), photo * (uStyle > 1.5 ? 0.72 : 0.88));
    gNm = mix(asN, brN, brickish) * photo * 0.9;
    float hood = step(0.9, f.y) * step(f.y, 0.965) * step(0.27, f.x) * step(f.x, 0.73) * (1.0 - ground) * brickish;
    c = mix(c, vec3(0.78, 0.72, 0.6), hood * wall * (1.0 - aa));
  } else {
    vec2 bq = vec2(u / 1.25, y / 0.58); bq.x += 0.5 * mod(floor(bq.y), 2.0); vec2 bf = fract(bq), bw = fwidth(bq);
    float far = smoothstep(0.2, 0.6, max(bw.x, bw.y)), joint = max(step(bf.y, 0.045), step(bf.x, 0.022)), tone = 0.93 + 0.13 * h21(floor(bq) + vSeed);
    c = mix(c, c * tone * (1.0 - joint * 0.22), solid * (1.0 - far));
  }
  // frames stand a little proud of the glass, so their edges catch the light
  gNm += vec2(sign(f.x - 0.5), sign(f.y - 0.55)) * frame * (1.0 - aa) * 0.35;
  // glazing: shaded reveals, blinds and curtains, a slanting reflection
  float near = (1.0 - aa) * win * (1.0 - ground);
  if (uStyle < 0.5) {
    float pick = h21(id * 2.3 + vSeed), drop = 0.45 + 0.35 * h21(id.yx + vSeed);
    float blind = step(pick, 0.3) * step(drop, f.y), curtain = step(0.3, pick) * step(pick, 0.52) * step(0.11, abs(f.x - 0.5));
    c = mix(c, vec3(0.82, 0.76, 0.62), near * blind * 0.85);
    c = mix(c, h21(id + 4.0) < 0.5 ? vec3(0.62, 0.52, 0.42) : vec3(0.75, 0.74, 0.72), near * curtain * 0.75);
    c *= 1.0 - near * step(0.78, f.y) * 0.38; c *= 1.0 - near * step(f.x, 0.34) * 0.22;
  }
  // Fast 1-tap parallax real photographic interiors inside mid/far facade windows (no aa cliff, no dead black holes)
  if (win > 0.001 && uStyle < 1.5) {
    vec3 Vd = normalize(vWPos - cameraPosition);
    vec2 par = vec2(dot(Vd, T), Vd.y) / max(dot(Vd, -N), 0.18) * 0.28;
    float rk = h21(id + vSeed * 1.13), rk2 = h21(id.yx + vSeed * 0.71);
    float rowI = ground > 0.5 ? 1.0 : (rk < 0.28 ? 0.0 : (rk < 0.64 ? 2.0 : 3.0));
    float colI = floor(clamp(rk2, 0.0, 0.999) * 4.0);
    vec2 iUv = (vec2(colI, rowI) + clamp(f + par, 0.08, 0.92)) * 0.25;
    vec3 roomC = texture2D(uInteriors, iUv).rgb;
    float rl = dot(roomC, vec3(0.299, 0.587, 0.114));
    gInt = min(mix(vec3(rl), roomC, 0.58), vec3(0.85));
    vec3 farGlass = mix(vec3(0.28, 0.31, 0.34), gInt * mix(0.58, 0.74, ground), 1.0 - aa * 0.72);
    c = mix(c, farGlass, win * (1.0 - uSoft * 0.75));
  }
  c = mix(c, mix(vec3(0.20, 0.26, 0.35), vec3(0.34, 0.42, 0.52), clamp(f.y * 0.75 + 0.15, 0.0, 1.0)), win * uSoft * 0.68 * (1.0 - uNight * 0.85));
  c += vec3(0.10, 0.13, 0.16) * win * (1.0 - aa) * smoothstep(0.06, 0.0, abs(fract((u + y * 1.1) * 0.20) - 0.15));
  if (ground > 0.5 && h21(vec2(id.x, vSeed + 11.0)) < 0.22 && abs(f.x - 0.5) < 0.17 && y < 2.9) c = mix(c, fasciaC * 0.8 + 0.02, wall * (1.0 - aa));
  c *= 1.0 - wall * 0.2 * smoothstep(2.2, 0.0, y) * (1.0 - win) * (1.0 - uSoft * 0.5);
  // weather: rain streaks running down from the roofline, soot patches, and a slightly different tone for every building
  { float col2 = floor(u / 0.34), st = smoothstep(0.55, 1.0, h21(vec2(col2, vSeed + 5.0))) * exp(-max(dTop - 1.0, 0.0) / (1.5 + 4.0 * h21(vec2(col2, 2.0))));
    vec2 bp = vec2(u, y) / 3.7, bi = floor(bp), bq = fract(bp); bq = bq * bq * (3.0 - 2.0 * bq);
    float blot = mix(mix(h21(bi + vSeed), h21(bi + vec2(1, 0) + vSeed), bq.x), mix(h21(bi + vec2(0, 1) + vSeed), h21(bi + 1.0 + vSeed), bq.x), bq.y);
    c *= 1.0 - wall * (1.0 - win) * (st * 0.2 * (1.0 - aa) + (blot - 0.5) * 0.13) * (1.0 - uSoft * 0.72);
    c *= 0.95 + 0.1 * h21(vec2(vSeed, 8.0)); }
  float ochre = smoothstep(0.32, 0.58, wallC.r - wallC.b * 1.65) * smoothstep(0.20, 0.42, wallC.g - wallC.b * 1.15);
  vec3 softWallC = mix(wallC, vec3(0.74, 0.69, 0.59) * clamp(dot(wallC, vec3(0.3, 0.59, 0.11)) / 0.55, 0.72, 1.12), ochre * 0.52 * uSoft);
  c = mix(c, softWallC * 0.97, solid * 0.58 * uSoft); c *= mix(vec3(1.0), vec3(1.0, 0.965, 0.9), uSoft * wall * (1.0 - win));
  c = mix(c, wallC * 0.9, tracery); win *= 1.0 - tracery;
  gWin = win * (1.0 - aa * 0.5); gDim = 1.0 - ground * 0.38;
  diffuseColor.rgb = c;
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(roughnessFactor, 0.46, uWet * 0.55 * (1.0 - gWin)), 0.12, gWin);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{ vec3 Nw = normalize(vWNrm); if (abs(Nw.y) < 0.4) { vec3 Tw = normalize(vec3(Nw.z, 0.0, -Nw.x)); normal = normalize(normal + mat3(viewMatrix) * (Tw * gNm.x + vec3(0.0, 1.0, 0.0) * gNm.y)); } }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += mix(vec3(1.0, 0.82, 0.55) * 0.40, gInt * vec3(1.16, 0.90, 0.62) * 0.95, step(0.001, gInt.r + gInt.g + gInt.b)) * gWin * gLit * uNight * gDim;
{ vec3 Nb = normalize(vWNrm);
  // Real London urban soot, damp splash grime & rain darkening along walls
  float baseGrime = mix(0.66, 1.0, smoothstep(0.0, 2.8, max(vWPos.y - vBase, 0.0)));
  diffuseColor.rgb *= mix(1.0, baseGrime, step(abs(Nb.y), 0.4) * (1.0 - uSoft)) * mix(1.0, 0.80, uWet * 0.55 * (1.0 - gWin));
  totalEmissiveRadiance += diffuseColor.rgb * vec3(0.95, 0.74, 0.5) * 0.10 * exp(-max(vWPos.y - vBase, 0.0) / 7.0) * step(abs(Nb.y), 0.4) * (1.0 - uNight) * (1.0 - uSoft); }
` + LAMP_EVAL('vWPos', 'vWNrm') + `
if (gWin > 0.001) { vec3 N = normalize(vWNrm), V = normalize(vWPos - cameraPosition);
  // no two old panes sit quite flat, so each one catches a slightly different bit of sky
  vec2 pane = vec2(floor(dot(vWPos.xz, vec2(N.z, -N.x)) / 1.65), floor(vWPos.y / 1.75));
  vec3 R = reflect(V, normalize(N + 0.035 * vec3(h21(pane) - 0.5, h21(pane + 7.0) - 0.5, h21(pane + 13.0) - 0.5)));
  float fres = 0.22 + 0.68 * pow(1.0 - clamp(dot(-V, N), 0.0, 1.0), 2.8);
  // the same photographed sky that hangs overhead, clouds and all
  vec3 es = pow(texture2D(uSky, vec2(atan(R.z, R.x) / 6.2831853 + uSkyTurn, asin(clamp(R.y, 0.02, 1.0)) / 3.1415927 + 0.5)).rgb, vec3(2.2));
  vec3 seen = min(es / max(1.0 - es, vec3(0.0163)), vec3(3.0));
  float along = atan(R.z, R.x) * 9.0 + dot(vWPos.xz, vec2(N.z, -N.x)) * 0.06, roof = 0.16 + 0.2 * h21(vec2(floor(along), 4.0));
  seen = mix(seen, mix(vec3(0.20, 0.17, 0.13), vec3(0.05, 0.06, 0.07), step(0.45, fract(along * 7.0)) * step(0.4, fract(R.y * 38.0))), 1.0 - smoothstep(roof - 0.01, roof + 0.01, R.y));
  totalEmissiveRadiance += seen * fres * gWin * (uStyle > 1.5 ? 0.35 : 1.0) * (1.0 - uNight * 0.93) * (1.0 - uSoft); }`)
      .replace('diffuseColor.rgb = c;\n}', 'diffuseColor.rgb = c * (1.0 - win * 0.14 * (1.0 - aa * 0.5) * (1.0 - uSoft));\n}');
  };
  return m;
}
const PAL = {
  classic: ['#b4644a', '#a8583f', '#b85c44', '#c0704f', '#d8c19b', '#cdb48a', '#e0cfae', '#d4bd96', '#b4644a', '#c9a87a', '#ece5d3', '#9f5640'],
  modern: ['#dde1e3', '#eef0f0', '#cfc9be', '#c4ccd1', '#e3ded4'],
  gothic: ['#c6b391', '#bda985'],
};
const isGothic = b => /Palace of Westminster|Westminster Abbey|Houses of Parliament|Victoria Tower|Westminster Hall|St\.? Stephen|St Margaret/.test(b.n) || (b.bb[0] > 345 && b.bb[2] < 500 && b.bb[1] > 45 && b.bb[3] < 360);
// Robust building grounding: use 25th percentile of perimeter ground heights (ignores subterranean lightwells/pits
// such as British Museum's -9.4 m excavation while keeping sloped sites anchored; lowest tier sinks 5 m into ground).
const baseOf = b => { const ys = b.p.map(q => hAt(q[0], q[1])).sort((a, c) => a - c); return ys.length ? ys[Math.min(ys.length - 1, Math.floor(ys.length * 0.25))] : 0; };
for (const b of buildings) { b.base = baseOf(b); }
// ---------- streaming: detail is built around the player and thrown away behind them ----------
const CHUNK = 400, lazy = [], culls = [];
const REACH = PHONE ? 0.7 : 1;   // how far out full detail is built
const VIEW = (near, far) => PHONE ? near : far;   // computers see detail much further than phones
const CULL = PHONE ? 0.7 : 1.7;   // how far out small and middle-sized things are still drawn
const addLazy = (x, z, half, range, build, far) => lazy.push({ x, z, half, range: range * REACH, build, far, objs: null });
const cellMap = (list, centre, size = CHUNK) => { const m = new Map(); for (const it of list) { const c = centre(it), k = Math.floor(c[0] / size) + ',' + Math.floor(c[1] / size); let a = m.get(k); if (!a) m.set(k, a = { x: (Math.floor(c[0] / size) + 0.5) * size, z: (Math.floor(c[1] / size) + 0.5) * size, list: [] }); a.list.push(it); } return [...m.values()]; };
const freeze = o => { o.updateMatrixWorld(true); o.traverse(m => { m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; }); };
// fold many small still meshes that share a material into a few big ones
function mergeMeshes(parent, meshes, cell = 0) {
  const groups = new Map(), inv = new THREE.Matrix4().copy(parent.matrixWorld).invert(), m4 = new THREE.Matrix4(), at = new THREE.Vector3();
  for (const m of meshes) { m4.multiplyMatrices(inv, m.matrixWorld); if (m4.determinant() <= 0 || Array.isArray(m.material) || m.geometry.morphAttributes.position || m.children.length) continue;
    at.setFromMatrixPosition(m.matrixWorld); if (cell) { if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere(); at.copy(m.geometry.boundingSphere.center).applyMatrix4(m.matrixWorld); }
    const k = [m.material.uuid, m.castShadow, m.receiveShadow, m.renderOrder, Object.keys(m.geometry.attributes).sort(), cell ? Math.floor(at.x / cell) + ',' + Math.floor(at.z / cell) : ''].join('|');
    let g = groups.get(k); if (!g) groups.set(k, g = []); g.push([m, m4.clone()]); }
  for (const g of groups.values()) { if (g.length < 2) continue;
    const parts = g.map(([m, mat]) => (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(mat)), out = new THREE.BufferGeometry();
    for (const name in parts[0].attributes) { const a0 = parts[0].attributes[name], plain = parts.every(q => !q.attributes[name].isInterleavedBufferAttribute && q.attributes[name].array.constructor === a0.array.constructor && q.attributes[name].normalized === a0.normalized);
      let total = 0; for (const q of parts) total += q.attributes[name].count; const Arr = plain ? a0.array.constructor : Float32Array, data = new Arr(total * a0.itemSize); let o = 0;
      for (const q of parts) { const a = q.attributes[name]; if (plain) data.set(a.array.subarray(0, a.count * a.itemSize), o); else for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) data[o + i * a.itemSize + c] = a.getComponent(i, c); o += a.count * a.itemSize; }
      out.setAttribute(name, new THREE.BufferAttribute(data, a0.itemSize, plain && a0.normalized)); }
    const first = g[0][0], mesh = new THREE.Mesh(out, first.material); mesh.castShadow = first.castShadow; mesh.receiveShadow = first.receiveShadow; mesh.renderOrder = first.renderOrder;
    for (const [m] of g) m.removeFromParent(); parts.forEach(q => q.dispose()); parent.add(mesh); mesh.updateMatrixWorld(true); }
}
// a mesh that spans the whole map is always partly in view, so all of it is always drawn. Cut it into tiles that share
// its vertices: the picture is the same, and tiles out of sight (or outside a shadow's reach) are skipped
function splitWide(parent, meshes, cell = 400) {
  for (const m of meshes) { const g = m.geometry, pos = g.attributes.position; if (m.parent !== parent || !pos || !pos.array || Array.isArray(m.material) || m.children.length || g.groups.length > 1 || g.drawRange.count !== Infinity || g.morphAttributes.position || m.userData.farTerrain || g.userData.noSplit) continue;
    const idx = g.index ? g.index.array : null, n = idx ? idx.length : pos.count; if (n < 60000) continue;
    if (!g.boundingSphere) g.computeBoundingSphere(); if (g.boundingSphere.radius < cell * 1.5) continue;
    const tiles = new Map(), v = new THREE.Vector3();
    for (let i = 0; i + 2 < n; i += 3) { const a = idx ? idx[i] : i, b = idx ? idx[i + 1] : i + 1, c = idx ? idx[i + 2] : i + 2, k = Math.floor((pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3 / cell) + ',' + Math.floor((pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3 / cell);
      let t = tiles.get(k); if (!t) tiles.set(k, t = []); t.push(a, b, c); }
    for (const list of tiles.values()) { const q = new THREE.BufferGeometry(); for (const name in g.attributes) q.setAttribute(name, g.attributes[name]); q.setIndex(new THREE.BufferAttribute(new Uint32Array(list), 1));
      const box = new THREE.Box3(); for (const i of list) box.expandByPoint(v.fromBufferAttribute(pos, i)); q.boundingBox = box; q.boundingSphere = box.getBoundingSphere(new THREE.Sphere()); q.boundingSphere.radius += 2; /* the river reflections ripple a little */ q.userData.freed = g.userData.freed;
      const part = m.clone(false); part.geometry = q; part.onBeforeRender = m.onBeforeRender; part.customDepthMaterial = m.customDepthMaterial; parent.add(part); part.updateMatrixWorld(true); }
    m.removeFromParent(); }
}
function optimiseScene() {
  scene.updateMatrixWorld(true);
  const moving = new Set([sky, photoSky.mesh, water, headlight, headlight.target, sun, sun.target, sunFar, sunFar.target, ...cars.map(c => c.m), ...peds.map(q => q.m), player.m, ...boats.map(b => b.m)]);
  for (const l of lazy) { if (l.far) moving.add(l.far); if (l.objs) l.objs.forEach(o => moving.add(o)); }
  for (const c of culls) moving.add(c.o);
  const still = [], walk = o => { if (moving.has(o) || o === eyeWheel || !o.visible) return; if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh) still.push(o); for (const ch of o.children) walk(ch); };
  for (const o of scene.children) walk(o);
  mergeMeshes(scene, still, 400);
  { const wide = []; for (const o of scene.children) if (!moving.has(o)) o.traverse(q => { if (q.isMesh && !q.isInstancedMesh && !q.isSkinnedMesh && q.visible && q !== eyeWheel) wide.push(q); }); for (const q of wide) splitWide(q.parent, [q]); }
  for (const b of boats) { const list = []; b.m.traverse(o => { if (o.isMesh && o !== b.m.userData.wake && o.visible) list.push(o); }); mergeMeshes(b.m, list); }
  const culled = new Set(culls.map(c => c.o));
  culled.forEach(freeze);
  scene.children = scene.children.filter(o => { if (!culled.has(o)) return true; o.parent = null; return false; });
  for (const o of scene.children) if (!moving.has(o)) { let live = false; o.traverse(m => { if (m === eyeWheel) live = true; }); if (!live) freeze(o); }
  for (const l of lazy) { if (l.far) freeze(l.far); if (l.objs) l.objs.forEach(freeze); }
}
// memory: once a still mesh's data is on the graphics card the browser's own copy is thrown away
const freed = function () { this.array = null; };
function release(g) { if (g.userData.freed) return; g.userData.freed = true; if (!g.boundingSphere) g.computeBoundingSphere(); if (!g.boundingBox) g.computeBoundingBox();
  for (const a of Object.values(g.attributes)) if (a.isBufferAttribute && !a.isInstancedBufferAttribute && a.usage === THREE.StaticDrawUsage) a.onUpload(freed);
  if (g.index) g.index.onUpload(freed); }
const releasable = o => o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && !o.geometry.userData.keep;
let travelled = 0, lastAt = null, leapt = true;
function stream(px, pz, budget) {
  const todo = [];
  // each block remembers how far you'd have to travel before it could matter again, so the long list is cheap to walk
  if (lastAt) travelled += Math.hypot(px - lastAt[0], pz - lastAt[1]); lastAt = [px, pz];
  for (const l of lazy) { if (l.it) { todo.push([-1, l]); continue; } if (l.wake > travelled) continue; const d = Math.hypot(Math.max(0, Math.abs(px - l.x) - l.half), Math.max(0, Math.abs(pz - l.z) - l.half));
    if (!l.objs) { if (d < l.range) todo.push([d, l]); }
    if (l.objs && d <= l.range + (l.slack || 220)) l.wake = travelled + (l.range + (l.slack || 220) - d);
    else if (!l.objs) { if (d >= l.range) l.wake = travelled + (d - l.range); }
    else { l.wake = 0; for (const o of l.objs) { scene.remove(o); if (o.userData.shared) o.dispose(); else o.geometry.dispose(); if (o.userData.ownTex) { o.userData.ownTex.dispose(); o.material.dispose(); } } l.objs = null; if (l.far) l.far.visible = true; if (l.drop) l.drop(); } }
  todo.sort((a, b) => a[0] - b[0]);
  const t0 = performance.now();
  let built = 0;
  for (const [, l] of todo) {
    if ((built || l.it) && performance.now() - t0 > budget) break;   // check before starting, so one slow cell cannot drag in another
    if (!l.it) l.mark = new THREE.BufferGeometry().id;
    if (l.gen) {
      let r;
      try {
        if (!l.it) l.it = l.gen();
        do { r = l.it.next(); } while (!r.done && performance.now() - t0 < budget);
      } catch (e) { console.error('stream build failed', (e && e.stack) || e, l.kind || 'terrain', l.x, l.z); l.it = null; l.failed = true; l.objs = []; l.gen = null; l.build = () => []; continue; }
      if (!r.done) break;   // budget spent mid-build; resume this generator next frame
      l.it = null; l.objs = r.value;
    } else {
      try { l.objs = l.build(); } catch (e) { console.error('stream build failed', (e && e.stack) || e, l.kind || 'terrain', l.x, l.z); l.failed = true; l.objs = []; l.build = () => []; }
    }
    if (!l.failed) {
      l.objs.forEach(freeze); if (l.kind !== 'terrain') l.objs.forEach(orderBySize); l.objs.forEach(o => o.traverse(m => { if (releasable(m) && m.geometry.id > l.mark) release(m.geometry); }));
      if (l.far) l.far.visible = false;
    }
    built++;
  }
  for (const c of culls) { if (c.wake > travelled) continue; const d = Math.hypot(px - c.x, pz - c.z), range = c.range * CULL, want = d < range && !(c.near && c.near.objs); if (d >= range) c.wake = travelled + (d - range); if (want !== (c.o.parent !== null)) want ? scene.add(c.o) : scene.remove(c.o); }
  return todo.length;
}

const waterU = { value: 0 };
// reflections: copies of whatever stands beside the Thames, turned upside down beneath its surface and set rippling
const mirrorMats = new Map();
function mirrorMat(src) { return src; }
// The old upside-down geometry mirror produced jagged barcode artifacts beneath the Thames; waterMat now uses
// real photoSky Fresnel reflections and multi-octave animated normal ripples instead.
function mirror(mesh) { const dummy = new THREE.Group(); dummy.visible = false; return dummy; }
const byThames = (x, z, r) => { if (inWaterRaw(x, z)) return true; for (let a = 0; a < 8; a++) for (const f of [0.35, 0.7, 1]) if (inWaterRaw(x + Math.cos(a / 8 * TAU) * r * f, z + Math.sin(a / 8 * TAU) * r * f) && waterY(x + Math.cos(a / 8 * TAU) * r * f, z + Math.sin(a / 8 * TAU) * r * f) === data.th) return true; return false; };

// ---------- roofs: the survey's stacked steps near the top of a building are really its pitched roof ----------
const ringArea = p => { let a = 0; for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length]; a += u[0] * v[1] - v[0] * u[1]; } return a / 2; };
// the direction each corner moves when the outline grows outwards
function ringOut(p) { const sg = ringArea(p) > 0 ? 1 : -1, n = p.length, e = p.map((a, i) => { const c = p[(i + 1) % n], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; return [sg * (c[1] - a[1]) / l, -sg * (c[0] - a[0]) / l]; });
  return p.map((q, i) => { const a = e[(i + n - 1) % n], b = e[i]; let x = a[0] + b[0], z = a[1] + b[1]; const l = Math.hypot(x, z) || 1; x /= l; z /= l; const k = 1 / Math.max(0.45, x * b[0] + z * b[1]); return [x * k, z * k]; }); }
const edgeDist = (p, x, z) => { let d = 1e9; for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length], q = closestOnSeg(a[0], a[1], c[0], c[1], x, z); d = Math.min(d, Math.hypot(q[0] - x, q[1] - z)); } return d; };
const dedupe = p => p.filter((q, i) => { const a = p[(i + p.length - 1) % p.length]; return Math.hypot(q[0] - a[0], q[1] - a[1]) > 0.35; });
// a sloped roof standing on outline q: eaves pushed out towards the walls, ridge drawn in
function roofPiece(foot, q, y0, y1) {
  q = dedupe(q); if (q.length < 3 || Math.abs(ringArea(q)) < 12) return null;
  const o = ringOut(q), run = Math.min(3.4, Math.max(1.4, (y1 - y0) * 0.85));
  const lo = q.map((v, i) => { for (let d = run; d > 0.12; d *= 0.6) { const x = v[0] + o[i][0] * d, z = v[1] + o[i][1] * d; if (pip(foot, x, z) && edgeDist(foot, x, z) > 0.45) return [x, z, d]; }
    if (pip(foot, v[0], v[1]) && edgeDist(foot, v[0], v[1]) > 0.45) return [v[0], v[1], 0];
    for (let d = 0.6; d < 2; d += 0.5) { const x = v[0] - o[i][0] * d, z = v[1] - o[i][1] * d; if (pip(foot, x, z)) return [x, z, -d]; } return [v[0], v[1], 0]; });
  const hi = q.map((v, i) => { for (let d = Math.max(0.15, run - Math.max(0, lo[i][2]) + Math.max(0, -lo[i][2])); d > 0.12; d *= 0.6) { const x = v[0] - o[i][0] * d, z = v[1] - o[i][1] * d; if (pip(q, x, z)) return [x, z]; } return [v[0], v[1]]; });
  return { q, lo: lo.map(v => [v[0], v[1]]), hi, y0, y1 };
}
for (const b of buildings) {
  if (b.hand || b.mapped || isGothic(b) || b.h >= 32 || /Cathedral|Church|Abbey|Chapel|Station/.test(b.n)) continue;
  const prisms = b.prisms || [[b.p, 0, b.h]], H = prisms.reduce((m, q) => Math.max(m, q[2]), 0);
  if (!prisms.some(q => q[1] < 0.1 && q[2] >= 5.5)) continue;
  const roofish = q => !q.arch && q[1] >= 5.5 && q[1] >= H * 0.55 - 0.1 && H - q[1] <= 8.1 && q[2] - q[1] <= 7.5;
  const tiers = prisms.filter(roofish), walls = prisms.filter(q => !roofish(q));
  if (tiers.length && walls.length) { const roofs = tiers.map(t => roofPiece(b.p, t[0], t[1], t[2])).filter(Boolean); b.allPrisms = b.prisms; b.prisms = walls; b.roofs = roofs.length ? roofs : null; }
}
// where a roof stands over (x, z), how high it reaches
const roofAt = (b, x, z) => { let y = 0; if (b.roofs) for (const r of b.roofs) if (pip(r.lo, x, z)) y = Math.max(y, r.y1); return y; };
// Ground-level building solids for collision: use the actual ground-floor prism footprints (after archways were cut,
// roofs split off and mapped parts added) instead of the full OSM outline. Passages stay walkable, overhanging upper
// floors no longer block the pavement, and buildings without LiDAR fall back to their footprint.
eGrid.clear();
for (const b of buildings) {
  const prisms = b.prisms && b.prisms.length ? b.prisms : (b.p && b.p.length >= 3 ? [[b.p, 0, b.h]] : []);
  b.solids = prisms.filter(([poly, y0, y1]) => poly && poly.length >= 3 && y0 <= 1.4 && y1 > 1.0).map(([poly]) => poly);
  for (const poly of b.solids) for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; gAdd(eGrid, Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[0], c[0]), Math.max(a[1], c[1]), [a[0], a[1], c[0], c[1], !!b.hand]); }
}
function solidAt(x, z) { for (const b of gGet(bGrid, x, z)) { if (x < b.bb[0] || x > b.bb[2] || z < b.bb[1] || z > b.bb[3]) continue; const ps = b.solids || EMPTY; for (let i = 0; i < ps.length; i++) if (pip(ps[i], x, z)) return b; } return null; }

// which walls look onto Whitehall, so they can be given proper government fronts
const whitehallWalls = [], statueSites = buildings.filter(b => b.n === 'Earl Roberts' || b.n === 'Viscount Wolseley');
for (const b of statueSites) b.hand = true;
{ const line = []; for (const [k, v] of Object.entries(data.rn || {})) if (v === 'Whitehall' || v === 'Parliament Street') { const p = data.r[k][0]; for (let i = 1; i < p.length; i++) line.push([p[i - 1], p[i]]); }
  const nearest = (x, z) => { let best = null, bd = 1e9; for (const [a, c] of line) { const q = closestOnSeg(a[0], a[1], c[0], c[1], x, z), d = Math.hypot(q[0] - x, q[1] - z); if (d < bd) { bd = d; best = q; } } return [bd, best]; };
  for (const b of buildings) { if (b.hand || b.bb[2] < 150 || b.bb[0] > 460 || b.bb[3] < -700 || b.bb[1] > 30) continue;
    if (/Red Lion|Clarence|Sherlock|Old Shades|Downing Street|Portcullis|Café|Britannia|Momento|Women of/.test(b.n)) continue;
    const found = [];
    for (const [poly, y0, y1] of (b.prisms || [[b.p, 0, b.h]])) { if (y1 - y0 < 2 || y1 < 6) continue;
      let area = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; area += a[0] * c[1] - c[0] * a[1]; } const sg = area > 0 ? 1 : -1;
      for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 4) continue;
        const nx = sg * (c[1] - a[1]) / L, nz = -sg * (c[0] - a[0]) / L, mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2, [d, q] = nearest(mx, mz); if (d < 4 || d > 46 || (nx * (q[0] - mx) + nz * (q[1] - mz)) / d < 0.7) continue;
        let hidden = false; for (let t = 1; t < d - 7; t += 1.5) { const o = buildingAt(mx + nx * t, mz + nz * t); if (o && (o !== b || y0 < 0.1)) { hidden = true; break; } } if (hidden) continue;
        found.push({ a, c, nx, nz, L, y0, y1, b }); } }
    if (!found.length) continue; b.civic = true;
    // the top of each wall gets a balustrade only where nothing sits above it
    for (const w of found) w.top = !found.some(o => o !== w && Math.abs(o.y0 - w.y1) < 0.1 && Math.hypot((o.a[0] + o.c[0] - w.a[0] - w.c[0]) / 2, (o.a[1] + o.c[1] - w.a[1] - w.c[1]) / 2) < 1.5);
    const front = found.filter(w => w.y0 < 0.1 && w.L > 9).sort((u, v) => v.L - u.L)[0]; if (front) front.door = true;
    whitehallWalls.push(...found); }
}
for (const b of buildings) { b.base = baseOf(b); }
for (const w of whitehallWalls) { w.base = w.b.base; w.banq = w.b.n === 'Banqueting House'; }
// the first stretch of Whitehall built to the detailed standard
const HQ = /^(Banqueting House|Royal United Service|Office of the Secretary of State for Wales|Horse Guards$)/, hqSites = buildings.filter(b => HQ.test(b.n) && !b.hand);
for (const b of hqSites) b.hq = true;
await breathe(34, 'Raising buildings');
let typologySummary = null, typologyGrammar = null, tagStats = { material: 0, colour: 0, roof: 0 };
await (async function buildCity() {
  const col = new THREE.Color();
  let seed = 0, nid = 0;
  for (const b of buildings) { b.style = isGothic(b) ? 2 : (b.h >= 40 || (b.h >= 24 && rand() < 0.12)) ? 1 : 0; b.col = pick(b.style === 2 ? PAL.gothic : b.style === 1 ? PAL.modern : PAL.classic); b.seed = seed = (seed + 1) % 997; b.id = nid++;
    if (b.style === 1 && /Cathedral|Church|Abbey|Palace|Museum|Gallery|St Martin|Royal Courts/.test(b.n)) { b.style = 0; b.col = '#ded3bb'; } }
  // Listed buildings under 40 m keep the stone/brick palette instead of the random modern promotion above; tall listed
  // towers (40 m+) keep the height-driven modern style.
  for (const b of buildings) if (b.listed && b.style === 1 && b.h < 40) { b.style = 0; b.col = PAL.classic[b.id % PAL.classic.length]; b.brick = false; }
  // London typology pass (westminster/src/typology.js): classify every building from raw OSM tags, existing map tags,
  // listed status, height, footprint and name, then let strong calls steer modern/classic style and brick walls.
  const grammarCounts = {};
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i], t = b.osm || {}, old = (data.bt || {})[i] || {}, tags = Object.assign({}, t);
    if (old.m && !tags['building:material']) tags['building:material'] = old.m;
    if (old.c && !tags['building:colour']) tags['building:colour'] = old.c;
    if (old.rs && !tags['roof:shape']) tags['roof:shape'] = old.rs;
    if (old.l && !tags['building:levels']) tags['building:levels'] = old.l;
    b.typo = classifyBuilding({ name: b.n, height: b.h, footprintArea: polyArea(b.p), bbox: b.bb, tags, listed: b.listed || tags.listed_status || tags.heritage, styleHint: b.style === 1 ? 'modern' : 'classic' });
    if (b.hand || b.style === 2) continue;
    const ty = b.typo, id = ty.id, strong = ty.confidence >= 0.55, keepClassic = !!(b.listed && b.h < 40);
    if (!strong) continue;
    if (id === 'place-of-worship' || id === 'gothic-revival') { if (b.style !== 0) { b.style = 0; b.col = b.listed ? b.col : ['#d9ceb4', '#d2c6aa', '#e0d6bf'][b.id % 3]; } b.brick = false; }
    else if (id === 'city-tower' || id === 'modern-office' || id === 'postwar-estate') { if (b.style !== 1 && !keepClassic) { b.style = 1; b.col = PAL.modern[b.id % PAL.modern.length]; b.brick = false; } }
    else if (id === 'civic-classical' || id === 'georgian' || id === 'victorian' || id === 'edwardian' || id === 'mews') { if (b.style === 1 && !keepClassic && b.h < 40) { b.style = 0; b.col = PAL.classic[b.id % PAL.classic.length]; } if (ty.wall === 'brick' && b.style === 0) b.brick = true; }
    b.treat = { id, bay: ty.facade.bay, ornament: ty.facade.ornament, groundFloor: ty.facade.groundFloor, wall: ty.wall, roof: ty.roof, confidence: ty.confidence };
    grammarCounts[id] = (grammarCounts[id] || 0) + 1;
  }
  typologySummary = summarizeTypologies(buildings.map(b => b.typo));
  typologyGrammar = grammarCounts;
  const NAMED = { white: '#e8e4da', cream: '#e2d6b8', beige: '#d6c4a0', brown: '#8f5e45', red: '#a9503c', orange: '#bd6f48', yellow: '#d9bf80', grey: '#b3b2ac', gray: '#b3b2ac', lightgrey: '#cfcec8', lightgray: '#cfcec8', darkgrey: '#76777a', black: '#57575a', blue: '#8aa0b4', green: '#8aa58a', pink: '#d9b0a4', tan: '#c9ab7c', silver: '#c8cdd0' };
  const MAT = { brick: ['#a8583f', '#b4644a', '#9f5640', '#c0704f'], stone: ['#d8cdb2', '#d0c4a6'], limestone: ['#ddd5bf'], sandstone: ['#d2b98a'], concrete: ['#bdbab2'], plaster: ['#e8e3d4'], stucco: ['#e8e3d4'], glass: ['#c4ccd1'], metal: ['#c1c6c8'] };
  buildings.forEach((b, i) => {
    const old = (data.bt || {})[i] || {}, osm = b.osm || {}, ty = b.treat || {}, tyStrong = ty.confidence >= 0.55;
    const mat = String(osm['building:material'] || old.m || '').toLowerCase(), raw = String(osm['building:colour'] || old.c || '').toLowerCase().replace(/[ _-]/g, ''), rs = osm['roof:shape'] || old.rs;
    if (mat) tagStats.material++; if (raw) tagStats.colour++; if (rs) tagStats.roof++;
    b.brick = b.style === 0 && /^#(b|a|9|c0)/i.test(b.col) && !/^#c9/i.test(b.col);
    if (rs) b.roof = rs;
    if (b.style === 2 || b.hand) return;
    const listedLow = !!(b.listed && b.h < 40);
    if (b.style === 0) {
      if ((mat === 'glass' || mat === 'metal') && !listedLow) { b.style = 1; b.brick = false; }
      else if (mat === 'brick') { b.style = 0; b.brick = true; }
      else if (/stone|limestone|sandstone|granite/.test(mat)) b.brick = false;
      else if (!mat && tyStrong && ty.wall === 'brick') b.brick = true;
      else if (!mat && tyStrong && (ty.wall === 'stone' || ty.wall === 'stucco')) b.brick = false;
    }
    let hex = /^#[0-9a-f]{6}$/.test(raw) ? raw : NAMED[raw];
    if (!hex && MAT[mat]) hex = MAT[mat][b.seed % MAT[mat].length];
    if (hex) {
      col.set(hex); const hsl = col.getHSL({}, THREE.SRGBColorSpace); col.setHSL(hsl.h, Math.min(hsl.s, 0.55), clamp(hsl.l, 0.34, 0.87), THREE.SRGBColorSpace); b.col = '#' + col.getHexString();
      const warm = hsl.s > 0.25 && (hsl.h < 0.06 || hsl.h > 0.95);
      if (b.style === 0) b.brick = mat === 'brick' || (mat === '' ? (warm && !tyStrong) || ty.wall === 'brick' : b.brick);
      if (mat === 'brick') b.style = 0;
    } else if (b.style === 0) {
      if (mat === 'brick') b.brick = true; else if (tyStrong) b.brick = ty.wall === 'brick';
    }
  });
  for (const b of buildings) { if (b.civic && b.style !== 2) { b.style = 0; b.brick = false; b.col = b.n === 'Banqueting House' ? '#e6dfca' : ['#ddd3bb', '#d5ccb6', '#e3dac4', '#cfc6b0'][b.seed % 4]; b.seed = 999; }
    if (/^1[012] Downing Street|^9 Downing Street/.test(b.n)) { b.style = 0; b.brick = true; b.col = '#4e4541'; b.seed = 999; } }
  for (const b of buildings) {
    if (b.style === 1 && b.allPrisms) { b.prisms = b.allPrisms; b.roofs = null; }
    // older houses the survey saw as a single block get a pitched roof behind their parapet
    if (!b.hand && !b.mapped && b.style === 0 && !b.civic && !b.roofs && !b.allPrisms && b.seed < 998 && b.seed % 4 !== 3 && !/flat/.test(b.roof || '') && !/Cathedral|Church|Abbey|Chapel|Station/.test(b.n)) {
      const pr = b.prisms || [[b.p, 0, b.h]], a = Math.abs(ringArea(b.p));
      if (pr.length === 1 && pr[0][2] >= 6 && pr[0][2] < 26 && a > 35 && a < 1400) { const o = ringOut(b.p), inner = b.p.map((v, i) => { for (let d = 1.9; d > 0.2; d *= 0.6) { const x = v[0] - o[i][0] * d, z = v[1] - o[i][1] * d; if (pip(b.p, x, z)) return [x, z]; } return v; });
        const r = roofPiece(b.p, inner, pr[0][2], pr[0][2] + 1.8 + (b.seed % 5) * 0.25); if (r) b.roofs = [r]; }
    }
  }
  const ROOFS = ['#535c67', '#5d636b', '#474f5a', '#686660', '#4f5a60'], CLAY = ['#8a5a48', '#7b4d40', '#936a52'];
  const roofColour = b => /Ministry of Defence|War Office|Admiralty|Treasury/.test(b.n) ? '#648578' : b.civic ? ['#6c747b', '#7b8388', '#5d6870'][b.id % 3] : b.brick && b.id % 3 === 0 ? CLAY[b.id % 9 / 3 | 0] : ROOFS[b.id % 5];
  function roofTris(b, push) {
    for (const [poly, wt, top, shape, bearing, wall, roof] of b.capList || []) {
      const wallC = wall && b.style !== 2 ? b.soft(wall) : new THREE.Color(b.col), roofC = roof ? b.soft(roof) : new THREE.Color(ROOF_BY_SHAPE[shape] || (b.style === 2 ? '#6d7378' : roofColour(b)));
      partRoof(poly, b.base + wt, b.base + top, shape, bearing, (a, q, c, k) => push(a, q, c, k), roofC, wallC); }
    for (const r of b.roofs || []) { const n = r.q.length, y0 = b.base + r.y0, y1 = b.base + r.y1, side = new THREE.Color(roofColour(b)), top = side.clone().lerp(new THREE.Color(0x9a9ea0), 0.45);
      for (let i = 0; i < n; i++) { const j = (i + 1) % n, A = [r.lo[i][0], y0, r.lo[i][1]], B = [r.lo[j][0], y0, r.lo[j][1]], C = [r.hi[j][0], y1, r.hi[j][1]], E = [r.hi[i][0], y1, r.hi[i][1]];
        push(A, B, C, side); push(A, C, E, side);
        // the gable of wall left under the eaves where the roof starts above a lower step
        push([A[0], y0 - 0.5, A[2]], [B[0], y0 - 0.5, B[2]], B, top); push([A[0], y0 - 0.5, A[2]], B, A, top); }
      if (Math.abs(ringArea(r.hi)) > 900) roofRanges(b, r, y1, side, push);
      for (const t of THREE.ShapeUtils.triangulateShape(r.hi.map(v => new THREE.Vector2(v[0], v[1])), [])) { const [u, v, w] = t.map(i => r.hi[i]), up = (v[1] - u[1]) * (w[0] - u[0]) - (v[0] - u[0]) * (w[1] - u[1]) >= 0; push(...(up ? [u, v, w] : [u, w, v]).map(q => [q[0], y1, q[1]]), top, true); } }
  }
  function roofRanges(b, r, y, slate, push) {
    let best = 0, ang = 0; r.hi.forEach((v, i) => { const w = r.hi[(i + 1) % r.hi.length], l = Math.hypot(w[0] - v[0], w[1] - v[1]); if (l > best) { best = l; ang = Math.atan2(w[1] - v[1], w[0] - v[0]); } });
    const cs = Math.cos(ang), sn = Math.sin(ang), loc = r.hi.map(v => [v[0] * cs + v[1] * sn, v[1] * cs - v[0] * sn]), bb = bbox(loc), W = (u, v) => [u * cs - v * sn, u * sn + v * cs];
    const lead = new THREE.Color(0x8b9092), glass = new THREE.Color(0x344a55), stone = new THREE.Color(b.col).multiplyScalar(0.8);
    const tri = (a, c, d, k, out) => { const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2], f = (uy * vz - uz * vy) * out[0] + (uz * vx - ux * vz) * out[1] + (ux * vy - uy * vx) * out[2] < 0; push(a, f ? d : c, f ? c : d, k); };
    const quad = (a, c, d, e, k, out) => { tri(a, c, d, k, out); tri(a, d, e, k, out); };
    let row = 0;
    for (let v = bb[1] + 7.5; v < bb[3] - 6; v += 12.5, row++) { let from = null;
      for (let u = bb[0] + 5; u <= bb[2] + 3; u += 3) { const ok = u < bb[2] - 4 && [[0, -4.8], [0, 4.8], [0, 0], [-2.6, 0], [2.6, 0]].every(([du, dv]) => pip(loc, u + du, v + dv));
        if (ok && from === null) from = u;
        if (from !== null && (!ok || u - from > 30)) { const to = u - 3; from = [from, to]; if (to - from[0] > 7) { const [u0, u1] = from, glazed = (row + b.id) % 3 === 0, hw = glazed ? 2.1 : 3.9, e = y + (glazed ? 0.8 : 0.7), top = e + (glazed ? 1.3 : 2.3 + (b.id + row) % 2 * 0.5), inset = Math.min(2.4, (u1 - u0) / 3);
            const P = (u, dv, h) => { const q = W(u, v + dv); return [q[0], h, q[1]]; }, up = k => { const q = [-sn * k, cs * k]; return [q[0], 0.7, q[1]]; }, end = k => [cs * k, 0.7, sn * k];
            for (const k of [-1, 1]) { const n = [-sn * k, 0, cs * k]; quad(P(u0, hw * k, y), P(u1, hw * k, y), P(u1, hw * k, e), P(u0, hw * k, e), stone, n); quad(P(u0, hw * k, e), P(u1, hw * k, e), P(u1 - inset, 0, top), P(u0 + inset, 0, top), glazed ? glass : slate, up(k)); }
            for (const [uu, k, ui] of [[u0, -1, u0 + inset], [u1, 1, u1 - inset]]) { quad(P(uu, -hw, y), P(uu, hw, y), P(uu, hw, e), P(uu, -hw, e), stone, [cs * k, 0, sn * k]); tri(P(uu, -hw, e), P(uu, hw, e), P(ui, 0, top), glazed ? glass : slate, end(k)); }
            quad(P(u0 + inset, -0.13, top + 0.07), P(u1 - inset, -0.13, top + 0.07), P(u1 - inset, 0.13, top + 0.07), P(u0 + inset, 0.13, top + 0.07), lead, [0, 1, 0]);
            if (glazed) for (let g = u0 + inset; g < u1 - inset; g += 1.5) for (const k of [-1, 1]) { const t = 0.96, A = P(g, hw * k, e + 0.05), B = P(g + 0.12, hw * k, e + 0.05), C = P(g + 0.12, hw * k * (1 - t), e + (top - e) * t + 0.05), D = P(g, hw * k * (1 - t), e + (top - e) * t + 0.05); quad(A, B, C, D, lead, up(k)); } }
          from = ok ? to + 3 : null; } } }
  }
  const slateMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughnessMap: surf.rough('slate'), roughness: 1.0, side: THREE.DoubleSide });
  slateMat.onBeforeCompile = sh => { sh.uniforms.uSlate = { value: surf.pic('slate') }; sh.uniforms.uSoft = styleU; sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSl;').replace('#include <project_vertex>', '#include <project_vertex>\nvSl = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vSl; uniform sampler2D uSlate; uniform float uSoft;').replace('#include <color_fragment>', `#include <color_fragment>
{ vec3 fn = normalize(cross(dFdx(vSl), dFdy(vSl))); vec2 al = normalize(vec2(fn.z, -fn.x) + vec2(1e-5));
  float sAlong = dot(vSl.xz, al), fw = fwidth(sAlong) + fwidth(vSl.y), near = 1.0 - smoothstep(0.18, 0.75, fw);
  vec2 ruv = vec2(sAlong, vSl.y / max(length(fn.xz), 0.35)) / ${surf.size('slate').toFixed(1)};
  vec3 photoSl = diffuseColor.rgb * texture2D(uSlate, ruv).rgb / ${surf.mean('slate')};
  // Jewel-toned deep London blue-slate (linear RGB) with crisp painted tile courses & subtle standing seams
  float row = floor(vSl.y * 2.1), stagger = mod(row, 2.0) * 0.5;
  float course = smoothstep(0.84, 0.96, fract(vSl.y * 2.1)) * near;
  float joint = smoothstep(0.90, 0.98, fract(sAlong * 1.45 + stagger)) * near;
  float tileTone = fract(sin(dot(vec2(floor(sAlong * 1.45 + stagger), row), vec2(41.3, 17.7))) * 9631.7);
  vec3 gouacheSl = mix(vec3(0.085, 0.115, 0.165), vec3(0.145, 0.185, 0.245), tileTone * 0.45 + 0.25);
  gouacheSl *= 1.0 - course * 0.28 - joint * 0.16;
  diffuseColor.rgb = mix(photoSl * (0.96 + 0.08 * tileTone), gouacheSl, uSoft * 0.94); }`); };
  const mats = [0, 1, 2].map(s => facadeMaterial(s));
  const roofMats = [new THREE.MeshStandardMaterial({ color: 0x77746d, roughness: 0.95 }), new THREE.MeshStandardMaterial({ color: 0xb4b2a9, roughness: 0.95 }), new THREE.MeshStandardMaterial({ color: 0x74767a, roughness: 0.9 })];
  // flat roofs: sheets of lead and felt with raised seams, patches and standing-water stains
  for (const m of roofMats) { m.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFr;').replace('#include <project_vertex>', '#include <project_vertex>\nvFr = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vFr; float frh(vec2 p){ return fract(sin(dot(p, vec2(27.17, 91.53))) * 15731.7); }
float frn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(frh(i), frh(i + vec2(1.0, 0.0)), f.x), mix(frh(i + vec2(0.0, 1.0)), frh(i + vec2(1.0)), f.x), f.y); }`).replace('#include <color_fragment>', `#include <color_fragment>
{ vec2 p = vFr.xz; float fw = fwidth(p.x) + fwidth(p.y), near = 1.0 - smoothstep(0.3, 1.2, fw);
  vec2 cell = floor(p / vec2(2.4, 5.5)), q = fract(p / vec2(2.4, 5.5)); float seam = (1.0 - smoothstep(0.015, 0.04, min(q.x, q.y * 2.3))) * near;
  diffuseColor.rgb *= 0.9 + 0.2 * frh(cell) * near + 0.1 * (1.0 - near); diffuseColor.rgb *= 0.8 + 0.28 * frn(p * 0.23) + 0.14 * frn(p * 1.7); diffuseColor.rgb *= 1.0 - 0.35 * seam; }`); }; m.customProgramCacheKey = () => 'flatroof'; }
  function* detailGen(list) {
    const acc = new Map(), out = [];
    for (const b of list) {
      if (b.skipDraw) continue;
      let A2 = acc.get(b.style); if (!A2) acc.set(b.style, A2 = { style: b.style, p: [], c: [], t: [], s: [], bs: [], id: [], sp: [], rp: [] });
      col.set(b.col);
    for (const pr of (b.prisms || [[b.p, 0, b.h]])) { const [poly, y0, y1] = pr;
      col.set(pr.c && b.style !== 2 ? pr.c : b.col);
      if (y1 - y0 < 0.3) continue;
      const sink = y0 < 0.1 ? 5 : 0;   // run the lowest tier 5 m into the ground so slopes leave no gaps
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(poly.map(q => new THREE.Vector2(q[0], -q[1]))), { depth: y1 - y0 + sink, bevelEnabled: false });
      g.rotateX(-PI / 2); g.translate(0, y0 + b.base - sink, 0);
      const pos = g.attributes.position.array;
      for (const gr of g.groups) for (let i = gr.start; i < gr.start + gr.count; i++) {
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        if (gr.materialIndex === 0) { if (y > y0 + b.base + 0.05 || y0 > 0.5) A2.rp.push(x, y, z); }
        else { A2.p.push(x, y, z); A2.c.push(col.r, col.g, col.b); A2.t.push(y1 + b.base); A2.s.push(b.seed); A2.bs.push(b.base); A2.id.push(b.id); }
      }
      for (const gr of g.groups) if (gr.materialIndex === 1) for (let i = gr.start; i < gr.start + gr.count; i += 3) {
        const ax = pos[i * 3], az = pos[i * 3 + 2]; let ex = 0, ez = 0, ay = pos[i * 3 + 1];
        for (let j = 1; j < 3; j++) { const dx = pos[(i + j) * 3] - ax, dz = pos[(i + j) * 3 + 2] - az; if (dx * dx + dz * dz > ex * ex + ez * ez) { ex = dx; ez = dz; } }
        const p1 = [pos[i * 3 + 3] - ax, pos[i * 3 + 4] - ay, pos[i * 3 + 5] - az], p2 = [pos[i * 3 + 6] - ax, pos[i * 3 + 7] - ay, pos[i * 3 + 8] - az];
        const nx = p1[1] * p2[2] - p1[2] * p2[1], nz = p1[0] * p2[1] - p1[1] * p2[0], l = Math.hypot(nx, nz) || 1, tx = nz / l, tz = -nx / l;
        const u0 = ax * tx + az * tz, u1 = (ax + ex) * tx + (az + ez) * tz, lo = Math.min(u0, u1), L = Math.abs(u1 - u0), n = b.n === 'National Gallery' ? 0 : bayCount(L, b.style === 1 ? 1.6 : 3.3);
        for (let j = 0; j < 3; j++) A2.sp.push(b.style === 2 ? 0 : lo, b.style === 2 ? 2.4 : n ? L / n : 0);
      }
      g.dispose();
    }
    yield;
  }
  acc.forEach(A2 => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(A2.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(A2.c, 3));
    g.setAttribute('aTop', new THREE.Float32BufferAttribute(A2.t, 1)); g.setAttribute('aSeed', new THREE.Float32BufferAttribute(A2.s, 1)); g.setAttribute('aBase', new THREE.Float32BufferAttribute(A2.bs, 1));
    g.setAttribute('aId', new THREE.Float32BufferAttribute(A2.id, 1)); g.setAttribute('aSpan', new THREE.Float32BufferAttribute(A2.sp, 2));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mats[A2.style]); mesh.customDepthMaterial = facadeDepth(); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); out.push(mesh);
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(A2.rp, 3)); rg.computeVertexNormals();
    const roof = new THREE.Mesh(rg, roofMats[A2.style]); roof.castShadow = roof.receiveShadow = true; scene.add(roof); out.push(roof);
  });
    { const P = [], C = [], F = [];
      for (const b of list) if (b.roofs || b.capList) roofTris(b, (a, q, c, k, flat) => { if (flat) { F.push(...a, ...q, ...c); return; } P.push(...a, ...q, ...c); for (let i = 0; i < 3; i++) C.push(k.r, k.g, k.b); });
      if (F.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(F, 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, roofMats[0]); m.castShadow = m.receiveShadow = true; scene.add(m); out.push(m); }
      if (P.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, slateMat); m.castShadow = m.receiveShadow = true; scene.add(m); out.push(m); } }
    return out;
  }
  function detail(list) { const it = detailGen(list); let r; do { r = it.next(); } while (!r.done); return r.value; }
  // the far version of each cell: footprints pulled up to roof height, one flat colour, no windows
  const farMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), glass = new THREE.Color(0x6a7880), roofC = new THREE.Color(0x77767a);
  farMat.onBeforeCompile = sh => { sh.uniforms.uNight = facadeUniforms.uNight; sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFw; varying vec3 vFn;').replace('#include <project_vertex>', '#include <project_vertex>\nvFw = (modelMatrix * vec4(transformed, 1.0)).xyz; vFn = objectNormal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vFw; varying vec3 vFn; uniform float uNight; float fh(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`).replace('#include <color_fragment>', `#include <color_fragment>
float farLit = 0.0;
{ vec3 n = normalize(vFn);
  if (abs(n.y) < 0.3) { vec2 t = normalize(vec2(n.z, -n.x)); float along = dot(vFw.xz, t); vec2 g = vec2(along / 3.3, (vFw.y - 0.4) / 3.5), f = fract(g), w = fwidth(g);
    float wx = smoothstep(0.3 - w.x, 0.3 + w.x, f.x) - smoothstep(0.7 - w.x, 0.7 + w.x, f.x), wy = smoothstep(0.3 - w.y, 0.3 + w.y, f.y) - smoothstep(0.84 - w.y, 0.84 + w.y, f.y);
    float far = smoothstep(0.35, 0.9, max(w.x, w.y)), win = mix(wx * wy, 0.22, far), tone = fh(floor(g) + floor(dot(vFw.xz, n.xz) * 0.2));
    // Slight bay-to-bay wall variation + floor string courses keep large far blocks from reading as flat slabs.
    diffuseColor.rgb *= 0.94 + 0.10 * fh(vec2(floor(along / 3.3), 2.0));
    diffuseColor.rgb *= 1.0 - 0.10 * (1.0 - smoothstep(0.0, 0.08, fract(vFw.y / 3.5)));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.085, 0.11) * (0.7 + tone), win * 0.82);
    diffuseColor.rgb *= 1.0 + (1.0 - far) * 0.16 * (smoothstep(0.9 - w.y, 0.9 + w.y, f.y) - 0.1);
    // Shopfront band near street level: glazing, doorway gaps and a coloured fascia strip.
    float base = 1.0 - smoothstep(3.55, 3.85, vFw.y), shop = base * step(0.08, vFw.y);
    if (shop > 0.01) {
      float bay = floor(along / 4.4), sf = fract(along / 4.4), sg = fh(vec2(bay, 7.0));
      float pane = smoothstep(0.10, 0.18, sf) * (1.0 - smoothstep(0.78, 0.86, sf)) * step(0.20, vFw.y) * (1.0 - smoothstep(2.35 + 0.2 * sg, 2.55 + 0.2 * sg, vFw.y));
      vec3 fascia = mix(vec3(0.10, 0.12, 0.14), vec3(0.36 + 0.24 * sg, 0.16 + 0.15 * step(0.5, sg), 0.10 + 0.16 * step(0.7, sg)), 0.7);
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.05, 0.065, 0.08), vec3(0.18, 0.20, 0.21), sg * 0.6), shop * (0.55 + 0.25 * pane));
      diffuseColor.rgb = mix(diffuseColor.rgb, fascia, shop * smoothstep(2.62, 2.75, vFw.y) * (1.0 - smoothstep(3.18, 3.32, vFw.y)));
    }
    farLit = win * step(0.8, tone) * (0.4 + 3.0 * (tone - 0.8)) * uNight * exp(-length(vFw - cameraPosition) / 480.0); }
  else diffuseColor.rgb *= 0.86 + 0.28 * fh(floor(vFw.xz / 4.0)) * (1.0 - smoothstep(1.5, 4.0, fwidth(vFw.x) + fwidth(vFw.z))) + 0.12; }`).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.78, 0.46) * farLit * 0.9;'); };
  function simple(list) {
    const P = [], N = [], C = [];
    const push = (x, y, z, nx, ny, nz, c) => { P.push(x, y, z); N.push(nx * 127, ny * 127, nz * 127); C.push(c.r * 255, c.g * 255, c.b * 255); };
    let tall = 0; list = [...list].sort((a, b) => (b.h > 24) - (a.h > 24));
    for (const b of list) { if (b.h > 24) tall = -1; else if (tall < 0) tall = P.length / 3; const base = b.prisms && b.prisms[0][2] > b.h * 0.4 ? b.prisms[0][2] : b.h * (b.prisms ? 0.75 : 1);
      // a mapped building keeps its separate masses far off; anything else is its outline pulled up
      const masses = b.mapped ? b.prisms.filter(q => Math.abs(ringArea(q[0])) > 12).map(q => [q[0], q[2], q[1], q.c]) : [[b.p, base, 0]];
      for (const [p, top, from, own] of masses) { const y0 = b.base + (from > 0.5 ? from : -2), y1 = b.base + top;
      const wc = col.set(own && b.style !== 2 ? own : b.col).clone().lerp(glass, 0.06);
      let area = 0; for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length]; area += a[0] * c[1] - c[0] * a[1]; }
      const sg = area > 0 ? 1 : -1;
      for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, nx = sg * (c[1] - a[1]) / l, nz = -sg * (c[0] - a[0]) / l;
        for (const [q, y] of sg > 0 ? [[a, y0], [a, y1], [c, y0], [a, y1], [c, y1], [c, y0]] : [[a, y0], [c, y0], [a, y1], [a, y1], [c, y0], [c, y1]]) push(q[0], y, q[1], nx, 0, nz, wc); }
      for (const t of THREE.ShapeUtils.triangulateShape(p.map(q => new THREE.Vector2(q[0], q[1])), [])) for (const i of (p[t[1]][1] - p[t[0]][1]) * (p[t[2]][0] - p[t[0]][0]) - (p[t[1]][0] - p[t[0]][0]) * (p[t[2]][1] - p[t[0]][1]) < 0 ? [t[0], t[2], t[1]] : t) push(p[i][0], y1, p[i][1], 0, 1, 0, roofC); }
      if (b.roofs || b.capList) roofTris(b, (a, q, c, k) => { const ux = q[0] - a[0], uy = q[1] - a[1], uz = q[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; const flip = ny < 0; if (flip) { nx = -nx; ny = -ny; nz = -nz; } for (const v of flip ? [a, c, q] : [a, q, c]) push(v[0], v[1], v[2], nx / l, ny / l, nz / l, k); });
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(N), 3, true)); g.setAttribute('color', new THREE.BufferAttribute(Uint8Array.from(C), 3, true));
    const m = new THREE.Mesh(g, farMat); m.userData.tall = tall < 0 ? Infinity : tall; scene.add(m); return m;
  }
  for (const c of cellMap(buildings.filter(b => !b.hand && byThames((b.bb[0] + b.bb[2]) / 2, (b.bb[1] + b.bb[3]) / 2, 110)), b => [(b.bb[0] + b.bb[2]) / 2, (b.bb[1] + b.bb[3]) / 2], 300)) { await breathe(38, 'Raising buildings'); { const m = simple(c.list); scene.remove(m); culls.push({ o: mirror(m), x: c.x, z: c.z, range: 1100 }); } }
  for (const c of cellMap(buildings.filter(b => !b.hand), b => [(b.bb[0] + b.bb[2]) / 2, (b.bb[1] + b.bb[3]) / 2], 400)) { await breathe(46, 'Raising buildings'); { addLazy(c.x, c.z, 200, VIEW(360, 720), null, simple(c.list)); const l = lazy[lazy.length - 1]; l.gen = () => detailGen(c.list); } }
})();

await breathe(54, 'Building landmarks');
// ---------- hand-built landmarks ----------
const std = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.8 }, o));
const applyWorldUV = (mat, scale = 3.2, softenStone = false) => {
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, lampPool);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPosM; varying vec3 vWNrmM;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
{ vec4 wqM = vec4(position, 1.0); vec3 nqM = normal;
  #ifdef USE_INSTANCING
  wqM = instanceMatrix * wqM; nqM = mat3(instanceMatrix) * nqM;
  #endif
  wqM = modelMatrix * wqM; nqM = normalize(mat3(modelMatrix) * nqM);
  vec2 qM = (abs(nqM.y) > 0.72 ? wqM.xz : vec2(dot(wqM.xz, normalize(vec2(nqM.z, -nqM.x) + vec2(1e-5))), wqM.y)) / ${scale.toFixed(2)};
  #ifdef USE_MAP
  vMapUv = qM;
  #endif
  #ifdef USE_NORMALMAP
  vNormalMapUv = qM;
  #endif
  #ifdef USE_ROUGHNESSMAP
  vRoughnessMapUv = qM;
  #endif
}`)
      .replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 wpM = modelMatrix * vec4(transformed, 1.0); vWPosM = wpM.xyz; vWNrmM = normalize(mat3(modelMatrix) * objectNormal); }');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + LAMP_DECL + 'varying vec3 vWPosM; varying vec3 vWNrmM;')
      .replace('#include <map_fragment>', '#include <map_fragment>' + (softenStone ? '\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.79, 0.75, 0.67), 0.80);' : ''))
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + LAMP_EVAL('vWPosM', 'vWNrmM'));
  };
  wetMats.push(mat);
  return mat;
};
const M_STONE = applyWorldUV(new THREE.MeshStandardMaterial({ map: surf.pic('ashlar'), normalMap: surf.pic('ashlar_n'), roughnessMap: surf.rough('ashlar'), color: surf.tint('ashlar', new THREE.Color(0xeae0cc)), roughness: 1.0, normalScale: new THREE.Vector2(0.24, 0.24) }), 3.6, true); softNormals.push(M_STONE);
const M_STONE2 = applyWorldUV(new THREE.MeshStandardMaterial({ map: surf.pic('ashlar'), normalMap: surf.pic('ashlar_n'), roughnessMap: surf.rough('ashlar'), color: surf.tint('ashlar', new THREE.Color(0xddd0b8)), roughness: 1.0, normalScale: new THREE.Vector2(0.26, 0.26) }), 3.6, true); softNormals.push(M_STONE2);
const M_SLATE = new THREE.MeshStandardMaterial({ map: surf.pic('slate', 0.3, 0.3), normalMap: surf.pic('slate_n', 0.3, 0.3), roughnessMap: surf.rough('slate', 0.3, 0.3), color: 0x627384, roughness: 1.0, normalScale: new THREE.Vector2(0.55, 0.55) }); softNormals.push(M_SLATE);
M_SLATE.onBeforeCompile = sh => { sh.uniforms.uSoft = styleU; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSoft;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.105, 0.14, 0.195), uSoft * 0.92);'); };
const M_GOLD = std(0xd8b04a, { metalness: 0.9, roughness: 0.3 }), M_WHITE = std(0xf4f2ec), M_BRONZE = std(0x3a3b33, { metalness: 0.5, roughness: 0.5 });
const M_GRANITE = applyWorldUV(new THREE.MeshStandardMaterial({ map: surf.pic('pave'), normalMap: surf.pic('pave_n'), roughnessMap: surf.rough('pave'), color: surf.tint('pave', new THREE.Color(0xa7a49c)), roughness: 1.0, normalScale: new THREE.Vector2(0.45, 0.45) }), 2.8); softNormals.push(M_GRANITE);
function add(parent, geo, mat, x, y, z, sh = true) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = sh; m.receiveShadow = true; parent.add(m); return m; }
const clockTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d'), M2 = 512;
  g.fillStyle = '#f5efdb'; g.beginPath(); g.arc(M2, M2, 508, 0, TAU); g.fill();
  const ring = (r, w, col) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(M2, M2, r, 0, TAU); g.stroke(); };
  ring(494, 26, '#1d2438'); ring(474, 7, '#c9a54a'); ring(458, 4, '#1d2438'); ring(420, 4, '#1d2438'); ring(292, 8, '#1d2438'); ring(276, 3, '#c9a54a'); ring(120, 5, '#1d2438');
  g.strokeStyle = '#2a3048'; for (let i = 0; i < 60; i++) { const a = i / 60 * TAU; g.lineWidth = i % 5 ? 5 : 13; g.beginPath(); g.moveTo(M2 + Math.sin(a) * 424, M2 - Math.cos(a) * 424); g.lineTo(M2 + Math.sin(a) * 456, M2 - Math.cos(a) * 456); g.stroke(); }
  // the cast-iron tracery that holds the panes of opal glass
  g.lineWidth = 4; for (let i = 0; i < 24; i++) { const a = i / 24 * TAU; g.beginPath(); g.moveTo(M2 + Math.sin(a) * 122, M2 - Math.cos(a) * 122); g.lineTo(M2 + Math.sin(a) * 290, M2 - Math.cos(a) * 290); g.stroke(); }
  for (let i = 0; i < 12; i++) { const a = (i + 0.5) / 12 * TAU; g.beginPath(); g.arc(M2 + Math.sin(a) * 206, M2 - Math.cos(a) * 206, 50, 0, TAU); g.stroke(); g.beginPath(); g.arc(M2 + Math.sin(a) * 62, M2 - Math.cos(a) * 62, 56, 0, TAU); g.stroke(); }
  g.fillStyle = '#171d30'; g.font = '700 86px "Times New Roman", Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((n, i) => { const a = i / 12 * TAU; g.save(); g.translate(M2 + Math.sin(a) * 356, M2 - Math.cos(a) * 356); g.rotate(a); g.scale(0.82, 1.18); g.fillText(n, 0, 3); g.restore(); });
  const hand = (a, l, w) => { g.save(); g.translate(M2, M2); g.rotate(a); g.fillRect(-w / 2, -l, w, l + 60); g.restore(); };
  g.fillStyle = '#10131c'; hand(TAU * (10 / 12), 270, 26); hand(TAU * (10 / 60), 420, 17); g.beginPath(); g.arc(M2, M2, 28, 0, TAU); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t; })();
const footprintAngle = b => { if (!b) return 0; let best = 0, ang = 0; const p = b.p; for (let i = 0; i < p.length; i++) { const a = p[i], q = p[(i + 1) % p.length], l = Math.hypot(q[0] - a[0], q[1] - a[1]); if (l > best) { best = l; ang = Math.atan2(q[1] - a[1], q[0] - a[0]); } } return ang; };
const LANDMARK_NAMES = [];
// where each hand-built landmark stands, so its carved detail can be laid over it later
const sites = { porticos: [], shafts: [], arches: [], abbey: [], domes: [], fountains: [] }, bridgeEdges = [], bridgeLamps = [];
(function bigBen() {
  const b = buildings.find(q => q.n === 'Elizabeth Tower'), p = LM['Elizabeth Tower'] || LM['Big Ben']; if (!p) return;
  const base = hAt(p.x, p.z); const g = new THREE.Group(); g.position.set(p.x, base, p.z); g.rotation.y = -footprintAngle(b);
  const shaft = add(g, new THREE.BoxGeometry(12, 56, 12), facadeMaterial(2), 0, 28, 0);
  const sg = shaft.geometry, n = sg.attributes.position.count; sg.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n).fill(0).flatMap(() => [0.85, 0.77, 0.58]), 3));
  sg.setAttribute('aTop', new THREE.Float32BufferAttribute(new Array(n).fill(56 + base), 1)); sg.setAttribute('aBase', new THREE.Float32BufferAttribute(new Array(n).fill(base), 1)); sg.setAttribute('aSeed', new THREE.Float32BufferAttribute(new Array(n).fill(7), 1));
  add(g, new THREE.BoxGeometry(13.4, 1.2, 13.4), M_STONE2, 0, 56.4, 0);
  // the tower's carved faces: corner buttresses, slender ribs, string courses and a corbelled stage under the clocks
  { const bx = (w, h, d, mat, x, y, z) => add(g, new THREE.BoxGeometry(w, h, d), mat, x, y, z);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { add(g, new THREE.CylinderGeometry(1.15, 1.35, 56, 8), M_STONE, sx * 6, 28, sz * 6); add(g, new THREE.CylinderGeometry(0.75, 0.75, 17, 8), M_STONE2, sx * 7, 64, sz * 7); add(g, new THREE.ConeGeometry(0.95, 5.5, 8), M_SLATE, sx * 7, 75.2, sz * 7); add(g, new THREE.SphereGeometry(0.28, 8, 6), M_GOLD, sx * 7, 78.2, sz * 7, false); }
    for (let i = 0; i < 4; i++) { const f = new THREE.Group(); f.rotation.y = i * PI / 2; g.add(f); const put = (w, h, d, mat, x, y, z) => add(f, new THREE.BoxGeometry(w, h, d), mat, x, y, z);
      for (const u of [-3.6, -1.2, 1.2, 3.6]) put(0.34, 55, 0.5, M_STONE, u, 27.5, 6.1);
      for (let y = 7.4; y < 56; y += 7) put(11.4, 0.34, 0.62, M_STONE2, 0, y, 6.1);
      for (let u = -6; u <= 6.01; u += 1.5) put(0.6, 1.1, 1.1, M_STONE2, u, 55.4, 6.5);
      for (const u of [-6, 6]) put(0.5, 13.4, 0.4, M_GOLD, u, 64.5, 7.05); put(12.4, 0.5, 0.4, M_GOLD, 0, 70.6, 7.05); put(12.4, 0.5, 0.4, M_GOLD, 0, 58.2, 7.05);
      for (const u of [-3.3, -1.1, 1.1, 3.3]) { put(1.2, 4.4, 0.2, M_SLATE, u, 75.5, 5.52); put(0.3, 5.6, 0.4, M_STONE2, u + 1.1, 75.5, 5.6); } } }
  add(g, new THREE.BoxGeometry(14, 15, 14), M_STONE, 0, 64, 0);
  const faceMat = new THREE.MeshStandardMaterial({ map: clockTex, roughness: 0.5, emissive: 0xfff3d0, emissiveMap: clockTex, emissiveIntensity: 0 });
  faceMat.userData.nightGlow = 0.9;
  for (let i = 0; i < 4; i++) { const f = new THREE.Mesh(new THREE.CircleGeometry(5.2, 40), faceMat); const a = i * PI / 2; f.position.set(Math.sin(a) * 7.05, 64.5, Math.cos(a) * 7.05); f.rotation.y = a; g.add(f);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(5.4, 0.35, 8, 40), M_GOLD); ring.position.copy(f.position); ring.rotation.y = a; g.add(ring); }
  add(g, new THREE.BoxGeometry(14.6, 1, 14.6), M_GOLD, 0, 71.8, 0);
  add(g, new THREE.BoxGeometry(11, 7, 11), M_STONE, 0, 75.5, 0);
  for (const [x, z] of [[-5.5, -5.5], [5.5, -5.5], [-5.5, 5.5], [5.5, 5.5]]) add(g, new THREE.ConeGeometry(0.9, 6, 4), M_SLATE, x, 82, z);
  const spire = add(g, new THREE.ConeGeometry(7.6, 13, 4), M_SLATE, 0, 85.5, 0); spire.rotation.y = PI / 4;
  add(g, new THREE.BoxGeometry(2.6, 3, 2.6), M_GOLD, 0, 93.2, 0);
  add(g, new THREE.ConeGeometry(0.9, 4, 8), M_GOLD, 0, 96.6, 0);
  scene.add(g); LANDMARK_NAMES.push('Big Ben'); sites.ben = { x: p.x, y: base, z: p.z, ry: g.rotation.y };
})();
let eyeWheel = null, eyePods = [];
(function londonEye() {
  if (!EYE) return;
  const R = 60, H = 69, g = new THREE.Group(); g.position.set(EYE.x, hAt(EYE.x, EYE.z), EYE.z); g.rotation.y = EYE.angle;
  const wheel = new THREE.Group(); wheel.position.y = H; g.add(wheel);
  const white = std(0xdfe4e8, { roughness: 0.4, metalness: 0.3 });
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(R, 1.35, 8, 96), white));
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(R - 4, 0.75, 6, 96), white));
  for (let i = 0; i < 32; i++) { const a = i / 32 * TAU; const s = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, R, 4), white); s.position.set(Math.cos(a) * R / 2, Math.sin(a) * R / 2, 0); s.rotation.z = a + PI / 2; wheel.add(s); }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 6, 16), white); hub.rotation.x = PI / 2; wheel.add(hub);
  // each capsule: tinted glass in a white cage, a floor, benches and a few passengers
  const podGeo = new THREE.CapsuleGeometry(1.5, 4.6, 6, 20), podMat = new THREE.MeshStandardMaterial({ color: 0xbfdbe8, roughness: 0.03, metalness: 0.55, transparent: true, opacity: 0.42, depthWrite: false });
  const weld = (parts) => { const P = [], N = [], C = [], col = new THREE.Color(); for (const [q, hex] of parts) { const n = q.index ? q.toNonIndexed() : q; col.set(hex); P.push(...n.attributes.position.array); N.push(...n.attributes.normal.array); for (let i = 0; i < n.attributes.position.count; i++) C.push(col.r, col.g, col.b); } const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); out.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); return out; };
  const paintMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xe3e8ee, roughness: 0.4, metalness: 0.3 });
  const cage = (() => { const q = [];
    for (const x of [-2.3, -1.15, 0, 1.15, 2.3]) q.push([new THREE.TorusGeometry(1.52, x ? 0.05 : 0.11, 6, 32).rotateY(PI / 2).translate(x, 0, 0), '#eef1f2']);
    for (const x of [-3.2, 3.2]) q.push([new THREE.TorusGeometry(1.22, 0.05, 6, 28).rotateY(PI / 2).translate(x, 0, 0), '#eef1f2']);
    for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; q.push([new THREE.CylinderGeometry(0.035, 0.035, 4.7, 5).rotateZ(PI / 2).translate(0, Math.sin(a) * 1.52, Math.cos(a) * 1.52), '#eef1f2']); for (const e of [-1, 1]) q.push([new THREE.TorusGeometry(1.52, 0.03, 5, 14, PI / 2).rotateY(e > 0 ? 0 : PI).rotateX(a).translate(e * 2.3, 0, 0), '#eef1f2']); }
    q.push([new THREE.BoxGeometry(5.9, 0.16, 2.1).translate(0, -1.02, 0), '#7d8287'], [new THREE.BoxGeometry(1.8, 0.16, 0.55).translate(0, -0.55, 0), '#8a5f3c'], [new THREE.BoxGeometry(1.7, 0.4, 0.12).translate(0, -0.78, 0), '#40454a']);
    for (const [x, z, hex] of [[-2.2, 0.5, '#232a38'], [-1.5, -0.55, '#a9442c'], [1.45, 0.55, '#2f4a39'], [2.15, -0.35, '#b08d62'], [0.35, 0.6, '#34547a']]) q.push([new THREE.CapsuleGeometry(0.2, 0.62, 3, 8).translate(x, -0.42, z), hex], [new THREE.SphereGeometry(0.16, 8, 6).translate(x, 0.28, z), '#c08e6c']);
    for (const x of [-1.9, 1.9]) q.push([new THREE.BoxGeometry(0.3, 1.1, 0.3).translate(x, 1.95, 0), '#d5d9dc']);
    return weld(q); })();
  for (let i = 0; i < 32; i++) { const a = i / 32 * TAU, pod = new THREE.Mesh(podGeo, podMat); pod.rotation.z = PI / 2; const holder = new THREE.Group(); holder.position.set(Math.cos(a) * (R + 2.5), Math.sin(a) * (R + 2.5), 0); holder.add(new THREE.Mesh(cage, paintMat), pod); wheel.add(holder); eyePods.push(holder); }
  // the rim is a triangulated truss, and the whole wheel hangs from crossed cables
  const up = new THREE.Vector3(0, 1, 0), beam = (list, A, B, r, sides = 5, hex = '#eef1f2') => { r *= 1.55; const a = new THREE.Vector3(...A), d = new THREE.Vector3(...B).sub(a), q = new THREE.CylinderGeometry(r, r, d.length(), sides, 1, true); q.translate(0, d.length() / 2, 0); q.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, d.normalize())); q.translate(...A); list.push([q, hex]); };
  { const q = [], N = 96, at = (i, r, z) => [Math.cos(i / N * TAU) * r, Math.sin(i / N * TAU) * r, z];
    for (let i = 0; i < N; i++) { for (const z of [-1.7, 1.7]) { beam(q, at(i, R - 2.2, z), at(i + 1, R - 2.2, z), 0.2, 6); beam(q, at(i, R, 0), at(i, R - 2.2, z), 0.09); beam(q, at(i, R - 2.2, z), at(i + 1, R, 0), 0.07); beam(q, at(i, R - 2.2, z), at(i, R - 4, 0), 0.08); beam(q, at(i, R - 4, 0), at(i + 1, R - 2.2, z), 0.06); } beam(q, at(i, R - 2.2, -1.7), at(i, R - 2.2, 1.7), 0.07); }
    for (let i = 0; i < 64; i++) { const z = i % 2 ? 2.9 : -2.9, a = i / 64 * TAU, b = a + (i % 4 < 2 ? 0.5 : -0.5); beam(q, [Math.cos(b) * 2.8, Math.sin(b) * 2.8, z], [Math.cos(a) * (R - 4), Math.sin(a) * (R - 4), 0], 0.045, 3, '#c9cfd4'); }
    for (const z of [-3.1, 3.1]) { q.push([new THREE.TorusGeometry(2.9, 0.35, 8, 36).translate(0, 0, z), '#eef1f2']); for (let i = 0; i < 24; i++) { const a = i / 24 * TAU; q.push([new THREE.SphereGeometry(0.24, 8, 6).translate(Math.cos(a) * 2.2, Math.sin(a) * 2.2, z * 1.06), '#9aa2a8']); } }
    q.push([new THREE.CylinderGeometry(1.5, 1.5, 9, 24).rotateX(PI / 2), '#b9c0c5']);
    wheel.add(new THREE.Mesh(weld(q), paintMat)); }
  { const q = [];   // braces between the two legs, backstay cables, the axle collar and the boarding deck
    const foot = s => [-H * 0.32 - Math.sin(0.62) * H * 0.625, H / 2 - Math.cos(0.62) * H * 0.625, s * 7], head = s => [-H * 0.32 + Math.sin(0.62) * H * 0.625, H / 2 + Math.cos(0.62) * H * 0.625, s * 7], mix = (s, t) => foot(s).map((v, i) => v + (head(s)[i] - v) * t);
    for (let k = 1; k < 9; k++) { beam(q, mix(-1, k / 9), mix(1, k / 9), 0.32, 8); beam(q, mix(-1, k / 9), mix(1, (k + 1) / 9), 0.14); beam(q, mix(1, k / 9), mix(-1, (k + 1) / 9), 0.14); }
    for (const s of [-1, 1]) { beam(q, head(s), [0, H, s * 5], 1.1, 12); for (let k = 0; k < 3; k++) beam(q, head(s), [-H * 1.12 - k * 1.5, 0.5, s * (9 + k * 3)], 0.16, 5, '#c9cfd4'); q.push([new THREE.CylinderGeometry(2.6, 3, 1.6, 16).translate(foot(s)[0], Math.max(0.8, foot(s)[1]), foot(s)[2]), '#a7a49c']); }
    beam(q, [0, H, -5.4], [0, H, 5.4], 1.7, 18, '#d9dde0');
    q.push([new THREE.BoxGeometry(34, 0.5, 9).translate(0, H - R - 5.2, 0), '#8d9296']);
    for (let x = -17; x <= 17; x += 1.1) for (const z of [-4.4, 4.4]) q.push([new THREE.BoxGeometry(0.07, 1.1, 0.07).translate(x, H - R - 4.4, z), '#d9dde0']);
    for (const z of [-4.4, 4.4]) q.push([new THREE.BoxGeometry(34, 0.09, 0.12).translate(0, H - R - 3.85, z), '#eef1f2']);
    for (let x = -16; x <= 16; x += 5.3) { for (const z of [-4, 4]) beam(q, [x, H - R - 5, z], [x, H - R - 2, z], 0.12); beam(q, [x, H - R - 8.8, 0], [x, H - R - 5.2, 0], 0.45, 8, '#6d7276'); }
    const frameMesh = new THREE.Mesh(weld(q), paintMat); frameMesh.castShadow = frameMesh.receiveShadow = true; g.add(frameMesh); }
  wheel.traverse(o => { if (o.isMesh) o.castShadow = true; });
  scene.add(g); eyeWheel = wheel; LANDMARK_NAMES.push('London Eye');
})();
(function stPauls() {
  const b = buildings.find(q => q.n === "St Paul's Cathedral"); if (!b || !b.prisms) return;
  const top = b.prisms.reduce((m, q) => q[2] > m[2] ? q : m, b.prisms[0]), cx = top[0].reduce((a, q) => a + q[0], 0) / top[0].length, cz = top[0].reduce((a, q) => a + q[1], 0) / top[0].length;
  // Preserve the real ~65 m Baroque west towers and ~35 m nave while trimming only the central crossing under the
  // hand-built dome, and ground any floating upper apse/transept prisms outside the drum so nothing hangs in mid-air.
  const WALL = 32;
  b.prisms = b.prisms.filter(([poly, y0]) => {
    const px = poly.reduce((a, q) => a + q[0], 0) / poly.length, pz = poly.reduce((a, q) => a + q[1], 0) / poly.length;
    return Math.hypot(px - cx, pz - cz) >= 27 || y0 < WALL;
  }).map(([poly, y0, y1]) => {
    const px = poly.reduce((a, q) => a + q[0], 0) / poly.length, pz = poly.reduce((a, q) => a + q[1], 0) / poly.length;
    if (Math.hypot(px - cx, pz - cz) < 27) return [poly, y0, Math.min(y1, WALL)];
    return [poly, y0 > 0 && y0 < 24 ? 0 : y0, y1];
  });
  b.h = Math.max(WALL, ...b.prisms.map(q => q[2]));
  // Dress St Paul's as monumental Portland stone cathedral masonry (no residential sash windows or flower boxes).
  b.style = 0; b.brick = false; b.col = '#dfd5be'; b.seed = 999; b.civic = false; b.cathedral = true; b.capList = null; b.roofs = null; b.cleanRoof = true;
  const g = new THREE.Group(); g.position.set(cx, hAt(cx, cz), cz);
  const stone = M_STONE, lead = std(0x6e777d, { roughness: 0.48, metalness: 0.32 });
  add(g, new THREE.CylinderGeometry(21, 21, 6, 40), stone, 0, 34, 0);
  add(g, new THREE.CylinderGeometry(15.5, 15.5, 17, 40), stone, 0, 45, 0);
  for (let i = 0; i < 32; i++) { const a = i / 32 * TAU; add(g, new THREE.CylinderGeometry(0.7, 0.7, 13, 10), stone, Math.cos(a) * 18.6, 43.5, Math.sin(a) * 18.6); }
  add(g, new THREE.CylinderGeometry(19.8, 19.8, 2, 40), stone, 0, 51, 0);
  add(g, new THREE.CylinderGeometry(16, 16.5, 7, 40), stone, 0, 56.5, 0);
  add(g, new THREE.SphereGeometry(16.6, 40, 20, 0, TAU, 0, PI / 2), lead, 0, 60, 0).scale.y = 1.3;
  for (let i = 0; i < 24; i++) { const r = add(g, new THREE.TorusGeometry(16.7, 0.22, 5, 24, PI / 2), stone, 0, 60, 0, false); r.rotation.y = i / 24 * TAU; r.scale.y = 1.3; }
  add(g, new THREE.CylinderGeometry(5, 5.5, 3, 24), stone, 0, 83, 0);
  add(g, new THREE.CylinderGeometry(3.2, 3.2, 10, 16), stone, 0, 89, 0);
  add(g, new THREE.SphereGeometry(3.4, 20, 10, 0, TAU, 0, PI / 2), lead, 0, 94, 0);
  add(g, new THREE.SphereGeometry(1.4, 16, 10), M_GOLD, 0, 99, 0); add(g, new THREE.BoxGeometry(0.4, 4.5, 0.4), M_GOLD, 0, 102, 0); add(g, new THREE.BoxGeometry(2.2, 0.4, 0.4), M_GOLD, 0, 102.8, 0);
  scene.add(g); LANDMARK_NAMES.push("St Paul's Cathedral"); sites.paul = { x: cx, y: g.position.y, z: cz };
})();
(function nelson() {
  const p = LM["Nelson's Column"]; if (!p) return;
  const g = new THREE.Group(); g.position.set(p.x, hAt(p.x, p.z), p.z);
  add(g, new THREE.BoxGeometry(15, 1.2, 15), M_GRANITE, 0, 0.6, 0); add(g, new THREE.BoxGeometry(11, 1.2, 11), M_GRANITE, 0, 1.8, 0);
  add(g, new THREE.BoxGeometry(6, 8, 6), M_GRANITE, 0, 6.4, 0);
  add(g, new THREE.CylinderGeometry(1.08, 1.3, 36, 20), M_GRANITE, 0, 28.4, 0);
  add(g, new THREE.BoxGeometry(3.6, 2.2, 3.6), M_BRONZE, 0, 47.5, 0);
  scene.add(g); LANDMARK_NAMES.push("Nelson's Column"); sites.nelson = { x: p.x, y: g.position.y, z: p.z };
})();
(function victoriaMemorial() {
  const p = LM['Victoria Memorial']; if (!p) return;
  const g = new THREE.Group(); g.position.set(p.x, hAt(p.x, p.z), p.z);
  add(g, new THREE.CylinderGeometry(14, 15, 1.2, 40), M_WHITE, 0, 0.6, 0); add(g, new THREE.CylinderGeometry(10, 11, 1.4, 32), M_WHITE, 0, 1.9, 0);
  add(g, new THREE.BoxGeometry(7, 9, 7), M_WHITE, 0, 7, 0); add(g, new THREE.BoxGeometry(4.2, 5, 4.2), M_WHITE, 0, 14, 0);
  add(g, new THREE.ConeGeometry(1.1, 2, 10), M_GOLD, 0, 17.5, 0); sites.victoria = { x: p.x, y: g.position.y, z: p.z };
  scene.add(g); LANDMARK_NAMES.push('Victoria Memorial');
})();

await breathe(58, 'Laying ground and river');
// ---------- ground, parks, the Thames, streets ----------
const canvasTex = (S, draw, rep, srgb = true) => { const c = document.createElement('canvas'); c.width = c.height = S; draw(c.getContext('2d'), S); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = 16; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
const speckle = (g, S, n, a) => { for (let i = 0; i < n; i++) { const v = rand() < 0.5 ? 0 : 255; g.fillStyle = `rgba(${v},${v},${v},${a * rand()})`; g.fillRect(rand() * S, rand() * S, 1 + rand() * 2, 1 + rand() * 2); } };
const surfTex = (W, H, paint) => { const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; }, col = mk(), hgt = mk(), g = col.getContext('2d'), h = hgt.getContext('2d'); paint(g, h);
  const src = h.getImageData(0, 0, W, H).data, nc = mk(), n = nc.getContext('2d'), img = n.createImageData(W, H), at = (x, y) => src[(((y + H) % H) * W + (x + W) % W) * 4] / 255;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const dx = (at(x - 1, y) - at(x + 1, y)) * 2.2, dy = (at(x, y + 1) - at(x, y - 1)) * 2.2, l = Math.hypot(dx, dy, 1), i = (y * W + x) * 4; img.data[i] = 127.5 + 127.5 * dx / l; img.data[i + 1] = 127.5 + 127.5 * dy / l; img.data[i + 2] = 127.5 + 127.5 / l; img.data[i + 3] = 255; }
  n.putImageData(img, 0, 0);
  return [col, nc].map(c => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16; return t; }); };
// pavement: big pale York-stone slabs
const paveTex = canvasTex(512, (g, S) => { g.fillStyle = '#6f6a62'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < 8; y++) for (let x = -1; x < 6; x++) { const w = S / 6, o = (y % 2) * w / 2 + (y % 3) * 11, px = x * w + o, t = rand(); g.fillStyle = `hsl(${32 + rand() * 16}, ${6 + rand() * 7}%, ${57 + t * 11}%)`; g.fillRect(px + 1.5, y * 64 + 1.5, w - 3, 61); g.fillStyle = 'rgba(255,250,235,0.14)'; g.fillRect(px + 2, y * 64 + 2, w - 4, 2);
    if (rand() < 0.12) { g.strokeStyle = 'rgba(40,36,30,0.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(px + rand() * w, y * 64); g.lineTo(px + rand() * w, y * 64 + 32); g.lineTo(px + rand() * w, y * 64 + 64); g.stroke(); } }
  for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(45,40,35,${0.1 + rand() * 0.25})`; g.beginPath(); g.arc(rand() * S, rand() * S, 1 + rand() * 3, 0, TAU); g.fill(); }
  speckle(g, S, 9000, 0.12); }, 4000 / 4.8);
function shapeGeo(polys) { return new THREE.ShapeGeometry(polys.map(p => new THREE.Shape(p.map(q => new THREE.Vector2(q[0], -q[1]))))); }
// parks: mown-stripe lawns, painted straight onto the terrain through a mask (red = grass, green = water)
const lawnTex = canvasTex(512, (g, S) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#4d6838' : '#455f32'; g.fillRect(0, i * 64, S, 64); }
  for (let i = 0; i < 240; i++) { const x = rand() * S, y = rand() * S, r = 8 + rand() * 28, gr = g.createRadialGradient(x, y, 0, x, y, r), c = rand() < 0.55 ? '38,66,26' : rand() < 0.8 ? '86,108,52' : '98,90,58'; gr.addColorStop(0, `rgba(${c},0.18)`); gr.addColorStop(1, `rgba(${c},0)`); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
  for (let i = 0; i < 7000; i++) { const x = rand() * S, y = rand() * S; g.strokeStyle = rand() < 0.5 ? 'rgba(90,114,54,0.20)' : 'rgba(38,62,26,0.22)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + rand() * 2.5 - 1.25, y - 2 - rand() * 3); g.stroke(); }
  speckle(g, S, 4000, 0.05); }, 1);
const PUDDLE_FN = `
uniform float uWet; float ph(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); } float pn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(ph(i), ph(i+vec2(1,0)), f.x), mix(ph(i+vec2(0,1)), ph(i+vec2(1,1)), f.x), f.y); }`;
// standing water mirrors the real photographed sky with Schlick Fresnel and animated raindrop ripple rings
const PUDDLE = (xz, mask) => `#include <emissivemap_fragment>
  if (uWet > 0.5) {
    float pudN = pn(${xz} * vec2(0.21, 0.27)) * 0.56 + pn(${xz} * 0.74) * 0.28 + pn(${xz} * 2.3) * 0.16, pud = smoothstep(0.53, 0.68, pudN) * ${mask};   // the ground turns from damp to standing water by degrees
    vec3 Vw = normalize(vec3((${xz}).x - cameraPosition.x, max(1.8, abs(cameraPosition.y) * 0.65), (${xz}).y - cameraPosition.z));
    float graze = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 4.0);
    // Animated raindrop ripple rings across puddles
    vec2 rp = ${xz} * 0.95, rc = floor(rp), rf = fract(rp) - 0.5;
    float rt = fract(uTime * 0.9 + ph(rc) * 3.7);
    float rd = length(rf - (vec2(ph(rc + 1.3), ph(rc + 7.1)) - 0.5) * 0.5);
    float ring = sin((rd - rt * 0.45) * 52.0) * exp(-abs(rd - rt * 0.45) * 20.0) * (1.0 - rt) * step(rd, 0.48);
    vec2 skyUv = vec2(atan(Vw.z, Vw.x) / 6.2831853 + uSkyTurn, clamp(asin(clamp(Vw.y, 0.05, 0.98)) / 3.1415927 + 0.5 + ring * 0.025, 0.0, 1.0));
    vec3 skyE = pow(texture2D(uSky, skyUv).rgb, vec3(2.2));
    vec3 skyRef = min(skyE / max(1.0 - skyE, vec3(0.0163)), vec3(1.15));
    skyRef = mix(skyRef, vec3(0.30, 0.36, 0.44), uSoft);   // illustrated style: one flat overcast tone, not a blurry photo of clouds
    skyRef = mix(skyRef, vec3(0.055, 0.088, 0.165), uLampNight * 0.88);
  float dayClamp = mix(0.26, 1.0, uLampNight);
  diffuseColor.rgb *= 1.0 - (0.36 * ${mask} + pud * 0.16);
  roughnessFactor = mix(roughnessFactor, mix(0.50, mix(0.09, 0.42, uSoft * (1.0 - uLampNight)), pud), ${mask});
  totalEmissiveRadiance += skyRef * (graze * (0.09 + pud * 0.10) + pud * 0.03 + max(0.0, ring) * pud * 0.03) * dayClamp;
  }`;
let terrainMask = null, terrainSpan = 0;
(function terrain() {
  const span = (HG.n - 1) * HG.step, S = PHONE ? 2048 : 4096, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), k = S / span;
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  const fill = (polys, col) => { g.fillStyle = col; for (const p of polys) { g.beginPath(); p.forEach((q, i) => g[i ? 'lineTo' : 'moveTo']((q[0] - HG.x0) * k, (q[1] - HG.x0) * k)); g.closePath(); g.fill(); } };
  fill(data.g, '#f00');
  g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#00f';            // roads, so distant streets still read
  for (const r of roads) { if (r.w < 5 || r.br) continue; const mid = r.p[r.p.length >> 1]; if (r.w <= 7 && Math.hypot(mid[0] + 212, mid[1] + 2576) < 52) continue; g.lineWidth = r.w * 0.85 * k; g.beginPath(); r.p.forEach((q, i) => g[i ? 'lineTo' : 'moveTo']((q[0] - HG.x0) * k, (q[1] - HG.x0) * k)); g.stroke(); }
  fill(data.w, '#0f0');
  const mask = new THREE.CanvasTexture(c); mask.flipY = false; mask.anisotropy = 4;
  terrainMask = mask; terrainSpan = span;
  // Baked ground ambient occlusion + sky visibility (tools/bake_ground_ao.py): 8 m byte grid, sampled once per fragment.
  const aoL = A.layers && A.layers.ao; let aoTex;
  if (aoL && aoL.data) { const bin = atob(aoL.data), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); aoTex = new THREE.DataTexture(bytes, aoL.n, aoL.n, (aoL.channels || 1) >= 2 ? THREE.RGFormat : THREE.RedFormat, THREE.UnsignedByteType); aoTex.unpackAlignment = 1; }
  else aoTex = new THREE.DataTexture(new Uint8Array([255, 255]), 1, 1, THREE.RGFormat, THREE.UnsignedByteType);
  aoTex.minFilter = aoTex.magFilter = THREE.LinearFilter; aoTex.needsUpdate = true;
  const aoX0 = aoL ? aoL.x0 : -3000, aoSpan = aoL ? (aoL.n - 1) * aoL.step : 6000;
  paveTex.repeat.set(1, 1);
  const mat = new THREE.MeshStandardMaterial({ map: paveTex, normalMap: surf.pic('pave_n'), roughnessMap: surf.rough('pave'), roughness: 1.0 }); wetMats.push(mat);
  // the river bed really is lower than the banks: inside water polygons the terrain floor drops below the water surface
  const floorH = (x, z) => inWaterRaw(x, z) ? Math.min(hAt(x, z), waterY(x, z) - 3.5)  : hAt(x, z) - (gGet(rGrid, x, z).some(s => { if (s[4] < 5) return false; const c = closestOnSeg(s[0], s[1], s[2], s[3], x, z); return Math.hypot(c[0] - x, c[1] - z) < s[4] / 2 - 1.2; }) ? 0.14 : 0);   // and it dips under the tarmac, so paving never breaks through a road
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, lampPool, { uMask: { value: mask }, uLawn: { value: lawnTex }, uWet: wetU, uTime: waterU, uSky: photoSky.uniforms.uMap, uSkyTurn: photoSky.uniforms.uOffset, uSoft: styleU, uPave: { value: surf.pic('pave') }, uGrass: { value: surf.pic('grass') }, uGrassN: { value: surf.pic('grass_n') }, uAO: { value: aoTex }, uAOX0: { value: aoX0 }, uAOSpan: { value: aoSpan } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vXZ; varying float vWY;').replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 wpT = modelMatrix * vec4(transformed, 1.0); vXZ = wpT.xz; vWY = wpT.y; }');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + LAMP_DECL + 'varying vec2 vXZ; varying float vWY; uniform sampler2D uMask, uLawn, uPave, uGrass, uGrassN, uAO, uSky; uniform float uSoft, uAOX0, uAOSpan, uTime, uSkyTurn;' + PUDDLE_FN)
      .replace('#include <emissivemap_fragment>', PUDDLE('vXZ', '(1.0 - smoothstep(0.2, 0.5, texture2D(uMask, (vXZ - (' + HG.x0.toFixed(1) + ')) / ' + span.toFixed(1) + ').r))') + '\n' + LAMP_EVAL('vec3(vXZ.x, vWY, vXZ.y)', 'vec3(0.0, 1.0, 0.0)'))
      .replace('#include <map_fragment>', `#include <map_fragment>
  { vec4 mk = texture2D(uMask, (vXZ - (${HG.x0.toFixed(1)})) / ${span.toFixed(1)});
    if (mk.g > 0.5) discard;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.96, 0.92, 0.85), uSoft * 0.65);
    { float zone = 1.0;
      { vec2 s = mat2(0.981, 0.193, -0.193, 0.981) * vXZ; s = s.yx;
        vec3 york = vec3(0.34, 0.305, 0.25) * (texture2D(uPave, s / ${surf.size('pave').toFixed(1)}).rgb / ${surf.mean('pave')});
        york *= 0.82 + 0.2 * (pn(vXZ * 1.3) * 0.5 + pn(vXZ * 0.23) * 0.5) * 1.8;
        york *= 1.0 - 0.24 * smoothstep(0.62, 0.86, pn(vXZ * 0.55) * 0.6 + pn(vXZ * 2.3) * 0.4) * (1.0 - uSoft * 0.72);
        vec2 gc = floor(vXZ * 3.2), gp = fract(vXZ * 3.2) - 0.5 - (vec2(ph(gc), ph(gc + 7.0)) - 0.5) * 0.6; york *= 1.0 - 0.45 * step(0.9, ph(gc + 3.0)) * (1.0 - smoothstep(0.07, 0.1, length(gp))) * (1.0 - uSoft);
        york *= mix(vec3(1.0), vec3(0.8, 0.74, 0.65), smoothstep(0.5, 0.8, pn(vXZ * 0.11 + 7.0) * 0.7 + pn(vXZ * 0.75) * 0.3) * (1.0 - uSoft));
        york *= 1.0 - 0.22 * smoothstep(0.66, 0.9, pn(vXZ * 4.6 + 3.0)) * (1.0 - uSoft);
        { vec2 fl = s / vec2(1.2, 0.9); float row = floor(fl.y); vec2 fg = vec2(fl.x + mod(row, 2.0) * 0.5, fl.y); vec2 fc = floor(fg), ff = fract(fg);
          float seam = 1.0 - smoothstep(0.0, 0.032, min(min(ff.x, 1.0 - ff.x), min(ff.y, 1.0 - ff.y)));
          float tone = (ph(fc + 13.7) - 0.5) * 0.14;
          float damp = smoothstep(0.58, 0.82, pn(vXZ * 0.38 + 11.0)) * 0.14;
          york *= (1.0 + tone - damp) * 1.0; york = mix(york, mix(vec3(0.32, 0.295, 0.25), vec3(0.38, 0.35, 0.30), pn(vXZ * 0.25)), uSoft * 0.70);
          float px = fwidth(fg.x) + fwidth(fg.y); york *= (1.0 + tone * uSoft * 0.6) * (1.0 - seam * mix(0.18, 0.20, uSoft) * (1.0 - smoothstep(0.03, 0.14, px))); }
        diffuseColor.rgb = mix(diffuseColor.rgb, york, zone); } }
    vec3 grassRaw = texture2D(uLawn, vXZ / 14.0).rgb;
    float mow = 1.0 + 0.035 * sin(dot(vXZ, vec2(0.19, 0.07)) * 6.2832);
    vec3 grass = mix(grassRaw, mix(vec3(0.135, 0.225, 0.075), vec3(0.195, 0.295, 0.105), pn(vXZ * 0.16)) * mow, uSoft * 0.96);
    { vec3 blades = texture2D(uGrass, vXZ / ${surf.size('grass').toFixed(1)}).rgb / ${surf.mean('grass')}, fine = texture2D(uGrass, vec2(-vXZ.y, vXZ.x) / ${(surf.size('grass') * 0.55).toFixed(2)}).rgb / ${surf.mean('grass')}; float broad = 0.80 + 0.40 * (pn(vXZ * 0.7) * 0.6 + pn(vXZ * 2.7) * 0.4);
      grass *= mix(vec3(1.0), clamp(blades, 0.68, 1.24), mix(0.32, 0.16, uSoft)) * mix(vec3(1.0), clamp(fine, 0.5, 1.5), 0.75) * mix(1.0, broad, 0.6); }
    diffuseColor.rgb = mix(diffuseColor.rgb, grass * 0.86, smoothstep(0.35, 0.65, mk.r));
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.075, 0.082, 0.095), vec3(0.15, 0.145, 0.142), uSoft), smoothstep(0.35, 0.65, mk.b));
    { vec2 ao = texture2D(uAO, (vXZ - uAOX0) / uAOSpan).rg; diffuseColor.rgb *= mix(0.50, 1.0, ao.r) * mix(0.74, 1.0, ao.g); } }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n{ float gM = smoothstep(0.35, 0.65, texture2D(uMask, (vXZ - (' + HG.x0.toFixed(1) + ')) / ' + span.toFixed(1) + ').r); roughnessFactor = mix(roughnessFactor, 0.94, gM); }')
      .replace('#include <normal_fragment_maps>', `{ vec4 mk = texture2D(uMask, (vXZ - (${HG.x0.toFixed(1)})) / ${span.toFixed(1)});
    vec2 s = mat2(0.981, 0.193, -0.193, 0.981) * vXZ; s = s.yx;
    vec2 n = texture2D(normalMap, s / ${surf.size('pave').toFixed(1)}).xy * 2.0 - 1.0, slope = vec2(0.193 * n.x + 0.981 * n.y, 0.981 * n.x - 0.193 * n.y);
    slope *= 1.0 - uSoft * 0.7; slope = mix(slope, (texture2D(uGrassN, vXZ / ${surf.size('grass').toFixed(1)}).xy * 2.0 - 1.0) * mix(0.24, 0.05, uSoft), smoothstep(0.35, 0.65, mk.r)) * (1.0 - smoothstep(0.35, 0.65, mk.b));
    normal = normalize(tbn * vec3(slope * normalScale, 1.0)); }`);
  };
  function chunk(xs, zs) {
    const w = xs.length, h = zs.length, P = [], Nn = [], U = [], I = [];
    const vert = (x, z, drop) => { P.push(x, floorH(x, z) - drop, z); U.push(x / 4.8, z / 4.8); const nx = floorH(x - 4, z) - floorH(x + 4, z), nz = floorH(x, z - 4) - floorH(x, z + 4), l = Math.hypot(nx, 8, nz); Nn.push(nx / l, 8 / l, nz / l); };
    for (const z of zs) for (const x of xs) vert(x, z, 0);
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) { const a = j * w + i; I.push(a, a + w, a + 1, a + 1, a + w, a + w + 1); }
    const edge = (pts, flip) => { const first = P.length / 3; for (const [x, z] of pts) vert(x, z, 0), vert(x, z, 2.5); for (let i = 0; i < pts.length - 1; i++) { const a = first + i * 2; flip ? I.push(a, a + 2, a + 1, a + 1, a + 2, a + 3) : I.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); } };   // skirts hide seams
    edge(xs.map(x => [x, zs[0]]), true); edge(xs.map(x => [x, zs[h - 1]]), false); edge(zs.map(z => [xs[0], z]), false); edge(zs.map(z => [xs[w - 1], z]), true);
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); geo.setIndex(I);
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; scene.add(m); return m;
  }
  const CH = 128, last = HG.n - 1, at = i => HG.x0 + i * HG.step, OUT = 3000;
  const steps = (a, b, d) => { const r = []; for (let i = a; i < b; i += d) r.push(at(i)); r.push(at(b)); return r; };
  // One global low-resolution terrain fallback (one draw call) sits slightly below the detailed chunks; it keeps far
  // ground continuous across the whole map without hundreds of per-cell coarse meshes.
  { const xs = [at(0) - OUT, ...steps(0, last, 8), at(last) + OUT], zs = [at(0) - OUT, ...steps(0, last, 8), at(last) + OUT];
    const coarse = chunk(xs, zs); coarse.userData.farTerrain = true; coarse.position.y = -0.35; coarse.castShadow = false; }
  for (let j = 0; j < last; j += CH) for (let i = 0; i < last; i += CH) {
    const i1 = Math.min(i + CH, last), j1 = Math.min(j + CH, last), half = (at(i1) - at(i)) / 2;
    addLazy(at(i) + half, at(j) + (at(j1) - at(j)) / 2, half, 600, () => [chunk(steps(i, i1, 1), steps(j, j1, 1))]);
  }
})();
// water: silky hand-painted Thames ripple normal map (broad multi-directional wave bands, zero cellular stipple or zebra stripes)
const waterNormals = (() => { const S = 512, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), img = g.createImageData(S, S), waves = [];
  for (let i = 0; i < 28; i++) { const ang = (rand() - 0.5) * 1.35 + (i % 2 ? 0 : PI), kx = Math.round(Math.cos(ang) * (1 + (i % 4))) || 1, ky = Math.round(Math.sin(ang) * (2 + (i % 7))) || 1; waves.push([kx, ky, rand() * TAU, 1 / (1.5 + Math.hypot(kx, ky) * 0.45)]); }
  const h = (x, y) => { let s = 0; for (let i = 0; i < waves.length; i++) { const w = waves[i]; s += Math.sin(TAU * (w[0] * x + w[1] * y) / S + w[2]) * w[3]; } return s; };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const dx = h(x + 1, y) - h(x - 1, y), dy = h(x, y + 1) - h(x, y - 1), l = Math.hypot(dx * 0.58, dy * 0.62, 1), i = (y * S + x) * 4;
    img.data[i] = (-dx * 0.58 / l * .5 + .5) * 255; img.data[i + 1] = (-dy * 0.62 / l * .5 + .5) * 255; img.data[i + 2] = (1 / l * .5 + .5) * 255; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 24, 1 / 19); return t; })();
// the murky silt bed under the Thames
{ const bed = new THREE.Mesh(new THREE.PlaneGeometry(14000, 14000), new THREE.MeshBasicMaterial({ color: 0x1b2321 })); bed.rotation.x = -PI / 2; bed.position.y = data.th - 230; scene.add(bed); }
// Lakes, ponds & fountains use a lightweight sky-Fresnel olive-slate water material; the River Thames uses THREE.Water below.
const waterMat = new THREE.MeshStandardMaterial({ color: 0x22302d, roughness: 0.08, metalness: 0.16, normalMap: waterNormals, normalScale: new THREE.Vector2(0.28, 0.28), side: THREE.DoubleSide, transparent: true, opacity: 0.88 });
// Real oblique-clipped half-res planar Thames reflection (THREE.Water) so the Thames literally reflects the real
// Houses of Parliament, Elizabeth Tower, Victoria Tower, Westminster Bridge, red buses, clouds, and night lamps.
const water = new Water(new THREE.PlaneGeometry(14000, 14000), {
  textureWidth: PHONE ? 384 : 1536,
  textureHeight: PHONE ? 256 : 960,
  waterNormals,
  sunDirection: sunDir.clone(),
  sunColor: 0xffecd2,
  waterColor: 0x162220,
  distortionScale: 0.08,
  fog: true,
  clipBias: 0.004,
});
water.rotation.x = -PI / 2; water.position.y = data.th;
water.material.uniforms.size.value = 5.4;
// Retune THREE.Water from liquid-chrome to realistic murky tidal Thames olive-brown with soft 5-tap reflections
water.material.fragmentShader = water.material.fragmentShader
  .replace('vec3 reflectionSample = vec3( texture2D( mirrorSampler, mirrorCoord.xy / mirrorCoord.w + distortion ) );',
    `vec2 wp = worldPosition.xz + 0.7 * sin(worldPosition.zx * vec2(0.31, 0.23) + time * 0.4); vec2 chopN = vec2(0.0);
     { vec2 dr = vec2(0.86, 0.51); float fq = 1.1, am = 0.36; for (int i = 0; i < 6; i++) { float ph_ = dot(wp, dr) * fq + time * (1.0 + 0.35 * float(i)) + sin(dot(wp, dr.yx) * fq * 0.37 + float(i) * 1.7) * 1.4; chopN += dr * cos(ph_) * am * (1.0 - smoothstep(0.6, 2.2, fwidth(ph_))); dr = mat2(0.32, 0.95, -0.95, 0.32) * dr; fq *= 1.58; am *= 0.80; } chopN /= 1.0 + distance * 0.012; }
     vec2 rUv = mirrorCoord.xy / mirrorCoord.w + distortion + chopN * vec2(0.010, 0.042);
     rUv.x += sin(worldPosition.x * 1.7 + worldPosition.z * 0.6 + time * 1.4) * 0.0022 / (1.0 + distance * 0.03); rUv.y += surfaceNormal.x * 0.012; vec2 rOff = vec2(0.0007, 0.0024);
     vec3 reflectionSample = (texture2D(mirrorSampler, rUv).rgb * 0.36 + texture2D(mirrorSampler, rUv + vec2(rOff.x, 0.0)).rgb * 0.16 + texture2D(mirrorSampler, rUv - vec2(rOff.x, 0.0)).rgb * 0.16 + texture2D(mirrorSampler, rUv + vec2(0.0, rOff.y)).rgb * 0.16 + texture2D(mirrorSampler, rUv - vec2(0.0, rOff.y)).rgb * 0.16);`)
  .replace('uniform vec3 waterColor;', 'uniform vec3 waterColor; uniform vec4 uSwim; uniform vec2 uSwimDir; float wh2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); } float wn2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(wh2(i), wh2(i + vec2(1.0, 0.0)), f.x), mix(wh2(i + vec2(0.0, 1.0)), wh2(i + vec2(1.0, 1.0)), f.x), f.y); }')
  // rings spread from anyone in the water
  .replace('vec3 diffuseLight = vec3(0.0);', `vec2 sw = worldPosition.xz - uSwim.xy; float swD = length(sw), swA = uSwim.z * smoothstep(0.25, 0.7, swD) * exp(-swD * 0.95), swW = sin(swD * 8.5 - time * 7.0); surfaceNormal = normalize(surfaceNormal + vec3(sw.x, 0.0, sw.y) / max(swD, 0.01) * swW * swA * 0.22); vec3 diffuseLight = vec3(0.0);`)
  .replace('vec3 outgoingLight = albedo;', `float chop = chopN.x * 0.55 + chopN.y * 0.8; albedo *= 1.0 + clamp(chop * 0.9, -0.24, 0.30); albedo += vec3(0.06, 0.07, 0.07) * smoothstep(0.34, 0.52, chop) * (uSwim.w > 0.5 ? 0.2 : 1.0); vec3 outgoingLight = albedo + vec3(0.014, 0.017, 0.017) * smoothstep(0.4, 1.0, swW) * swA * (uSwim.w > 0.5 ? 0.25 : 1.0);
    if (uSwim.z > 0.01 && swD < 9.0) {   // white water along the body, off the kicking feet and out along the wake
      float al = dot(sw, uSwimDir), ac = abs(dot(sw, vec2(-uSwimDir.y, uSwimDir.x))) * 1.25, back = max(0.0, -al - 0.5);
      float fz = wn2(sw * 11.0 + vec2(time * 1.3, -time)) * 0.45 + wn2(sw * 27.0 - time * 1.7) * 0.55;
      float body = length(vec2(max(0.0, abs(al + 0.1) - 0.75), ac)), rim = smoothstep(0.16, 0.26, body) * (1.0 - smoothstep(0.30, 0.62, body));
      float kick = (1.0 - smoothstep(0.1, 0.75, length(vec2(al + 1.15, ac * 1.3))));
      float arms = exp(-pow((ac - 0.24 - back * 0.30) / (0.07 + back * 0.05), 2.0)) * smoothstep(0.0, 0.3, back) * exp(-back * 0.95), trail = (1.0 - smoothstep(0.1, 0.35 + back * 0.12, ac)) * smoothstep(0.2, 0.9, back) * exp(-back * 0.6);
      float foam = smoothstep(0.55, 1.05, fz * 0.80 + max(max(rim * 0.36, kick * 0.42), max(arms * 0.36, trail * 0.16))) * smoothstep(0.02, 0.2, rim + kick + arms + trail);
      outgoingLight = mix(outgoingLight, vec3(0.50, 0.57, 0.58) * (uSwim.w > 0.5 ? 0.14 : 1.0), foam * uSwim.z * 0.62); }`)
  .replace('float rf0 = 0.3;', 'float rf0 = 0.028;')
  .replace('float reflectance = rf0 + ( 1.0 - rf0 ) * pow( ( 1.0 - theta ), 5.0 );', 'float reflectance = min(0.42, rf0 + (1.0 - rf0) * pow((1.0 - theta), 4.2));')
  .replace('vec3 scatter = max( 0.0, dot( surfaceNormal, eyeDirection ) ) * waterColor;', 'vec3 scatter = (0.68 + 0.32 * max(0.0, dot(surfaceNormal, eyeDirection))) * waterColor;')
  .replace('( vec3( 0.1 ) + reflectionSample * 0.9 + reflectionSample * specularLight )', '(reflectionSample * 0.56 + waterColor * 0.20 + specularLight * 0.26)');
water.material.uniforms.uSwim = { value: new THREE.Vector4() }; water.material.uniforms.uSwimDir = { value: new THREE.Vector2(0, 1) };
water.material.needsUpdate = true;
let wetRefl = null;
const origWaterBefore = water.onBeforeRender; let mirrorAge = 0;
water.onBeforeRender = function(r, s, cam, g, m, grp) {
  // Only render the planar reflection pass when the river is close or visible from elevation (skips hidden inland passes)
  if (Math.abs(cam.position.y - data.th) > 260) return;
  const cx = cam.position.x, cz = cam.position.z;
  const nearRiver = inWaterRaw(cx, cz) || byThames(cx, cz, 105) || (byThames(cx, cz, 240) && cam.position.y - hAt(cx, cz) > 16);
  if (!nearRiver) return;
  if (mirrorAge++ % 2 && this.lastFrom && this.lastFrom.distanceTo(cam.position) < 1.5) return;   // every other frame: the ripples move by themselves, and the picture stays matched to the view it was drawn from
  (this.lastFrom || (this.lastFrom = new THREE.Vector3())).copy(cam.position);
  const wetWas = wetRefl && wetRefl.visible; if (wetRefl) wetRefl.visible = false;
  // Hide tiny street-level props, inland facade mullions, parked cars, pedestrians, hero prop pools & high-poly leaf trees during the
  // rippled 512×512 Thames reflection pass; Parliament, towers, bridges, buses, South Bank & sky stay fully reflected.
  const hidden = [];
  for (let i = 0; i < culls.length; i++) { const c = culls[i]; if (c.o && c.o.visible && (c.range || 0) < 900) { c.o.visible = false; hidden.push(c.o); } }
  for (let i = 0; i < lazy.length; i++) { const l = lazy[i]; if (l.objs && l.kind !== 'terrain' && (l.kind === 'fullfacade' || l.kind === 'parked' || l.kind === 'decorate' || (l.range < 900 && Math.hypot(l.x - cx, l.z - cz) > 380))) for (let j = 0; j < l.objs.length; j++) { const o = l.objs[j]; if (o && o.visible) { o.visible = false; hidden.push(o); } } }
  if (window.__heroLampPool) for (const p of window.__heroLampPool.parts) if (p.im.visible) { p.im.visible = false; hidden.push(p.im); }
  for (let i = 0; i < treeChunks.length; i++) { const t = treeChunks[i]; if (t.visible) { t.visible = false; hidden.push(t); } }
  for (let i = 0; i < peds.length; i++) { const pm = peds[i] && peds[i].m; if (pm && pm.visible) { pm.visible = false; hidden.push(pm); } }
  for (let i = 0; i < cars.length; i++) { const c = cars[i]; if (c && c.type !== 'bus' && c.m && c.m.visible) { c.m.visible = false; hidden.push(c.m); } }
  // Disable toneMapping during planar reflection render so HalfFloat target stores raw linear HDR values
  const oldTM = r.toneMapping; r.toneMapping = THREE.NoToneMapping;
  origWaterBefore.call(this, r, s, cam, g, m, grp);
  r.toneMapping = oldTM;
  for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;
  if (wetRefl) wetRefl.visible = wetWas;
};
scene.add(water);
// Half-res wet-road planar reflection pass (rain only): follows the camera on a 160x160 m plane just over asphalt,
// masked by terrain road/pavement map and local height-deviation texture so wet Whitehall/Soho streets mirror real
// red double-decker buses, lit shopfronts, golden streetlamps, and facades with zero dry-weather cost.
const WET_SIZE = 160, WET_HN = 33, wetHData = new Uint8Array(WET_HN * WET_HN * 4);
const wetHTex = new THREE.DataTexture(wetHData, WET_HN, WET_HN, THREE.RGBAFormat, THREE.UnsignedByteType);
wetHTex.minFilter = wetHTex.magFilter = THREE.LinearFilter; wetHTex.needsUpdate = true;
const wetReflState = { x: 1e9, z: 1e9, y: 1e9 };
const wetRoadShader = {
  name: 'WetRoadReflectorShader',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uMask: { value: terrainMask },
    uMaskX0: { value: HG.x0 },
    uMaskSpan: { value: terrainSpan || 1 },
    uHDiff: { value: wetHTex },
    uCenter: { value: new THREE.Vector2(0, 0) },
    uSize: { value: WET_SIZE },
    uPlaneY: { value: 0 },
    uTime: { value: 0 },
    uWet: wetU,
    uNight: { value: 0 },
  },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWPos;
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, uMask, uHDiff;
    uniform float uMaskX0, uMaskSpan, uSize, uPlaneY, uTime, uWet, uNight;
    uniform vec2 uCenter;
    varying vec4 vUv;
    varying vec3 vWPos;
    float wph(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
    float wpn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(wph(i), wph(i+vec2(1,0)), f.x), mix(wph(i+vec2(0,1)), wph(i+vec2(1,1)), f.x), f.y); }
    void main() {
      if (uWet < 0.05) discard;
      vec2 rel = vWPos.xz - uCenter;
      float dist = length(rel);
      float radFade = 1.0 - smoothstep(uSize * 0.24, uSize * 0.47, dist);
      if (radFade <= 0.005) discard;
      vec4 mk = texture2D(uMask, (vWPos.xz - uMaskX0) / uMaskSpan);
      float notParkWater = 1.0 - max(smoothstep(0.18, 0.42, mk.r), smoothstep(0.15, 0.35, mk.g));
      if (notParkWater <= 0.02) discard;
      float dh = (texture2D(uHDiff, rel / uSize + 0.5).r - 0.5);
      float slopeFade = smoothstep(0.32, 0.04, abs(dh));
      if (slopeFade <= 0.01) discard;
      float road = smoothstep(0.20, 0.58, mk.b);
      float pudN = wpn(vWPos.xz * vec2(0.21, 0.27)) * 0.56 + wpn(vWPos.xz * 0.74) * 0.28 + wpn(vWPos.xz * 2.3) * 0.16, pud = smoothstep(0.53, 0.68, pudN);   // same puddles as PUDDLE
      // Raindrop ripple rings inside puddles
      vec2 rp = vWPos.xz * 1.35, rc = floor(rp), rf = fract(rp) - 0.5;
      float rt = fract(uTime * 1.05 + wph(rc) * 3.7);
      float rd = length(rf - (vec2(wph(rc + 1.3), wph(rc + 7.1)) - 0.5) * 0.5);
      float ring = sin((rd - rt * 0.44) * 52.0) * exp(-abs(rd - rt * 0.44) * 20.0) * (1.0 - rt) * step(rd, 0.48) * pud;
      // Outside puddles: heavily smeared vertical wet-tarmac streaks (Watch Dogs style). Inside puddles: crisp mirror.
      float invW = 1.0 / max(0.001, vUv.w);
      vec2 uv = vUv.xy * invW;
      vec2 jit = vec2(ring * 0.003, ring * 0.005);
      // Single crisp tap (ZERO smeared 5-tap blur!) with subtle raindrop ripple distortion
      vec3 refl = min(texture2D(tDiffuse, clamp(uv + jit, 0.001, 0.999)).rgb, vec3(2.8));
      vec3 V = normalize(cameraPosition - vWPos);
      float fres = mix(0.08, 0.78, pow(1.0 - clamp(V.y, 0.0, 1.0), 3.0));
      // Restrained crisp illustrated rain sheen (no blurry CG mirror smear or harsh puddle rectangles)
      float strength = mix(mix(0.15, 0.36, pud), mix(0.06, 0.40, pud), road);
      float alpha = clamp(strength * fres * mix(0.95, 1.25, uNight) * notParkWater * radFade * slopeFade * uWet, 0.0, 0.52);
      if (alpha < 0.01) discard;
      gl_FragColor = vec4(refl * mix(0.76, 1.08, pud), alpha);
    }`
};
wetRefl = new Reflector(new THREE.PlaneGeometry(WET_SIZE, WET_SIZE), {
  textureWidth: PHONE ? 320 : 640,
  textureHeight: PHONE ? 180 : 360,
  clipBias: 0.004,
  multisample: 0,
  shader: wetRoadShader,
});
wetRefl.rotation.x = -PI / 2;
wetRefl.geometry.userData.noSplit = true;
wetRefl.renderOrder = 1;
wetRefl.frustumCulled = false;
wetRefl.visible = false;
wetRefl.matrixAutoUpdate = true;
wetRefl.matrixWorldAutoUpdate = true;
wetRefl.material.transparent = true;
wetRefl.material.depthWrite = false;
wetRefl.material.polygonOffset = true;
wetRefl.material.polygonOffsetFactor = -3;
wetRefl.material.polygonOffsetUnits = -3;
// Reflector clones shader uniforms via UniformsUtils.clone(), breaking shared texture/value refs — re-bind them directly.
wetRefl.material.uniforms.uWet = wetU;
wetRefl.material.uniforms.uMask.value = terrainMask;
wetRefl.material.uniforms.uHDiff.value = wetHTex;
const origWetBefore = wetRefl.onBeforeRender;
wetRefl.onBeforeRender = function(r, s, cam, g, m, grp) {
  if (wetU.value < 0.05 || cam.position.y < wetRefl.position.y + 0.12 || cam.position.y > wetRefl.position.y + 85) return;
  if (frameNo % 2) return;   // the mirror redraws the street, so do it every other frame; picture and projection stay matched
  const oldTM = r.toneMapping; r.toneMapping = THREE.NoToneMapping;
  const wWas = water.visible; water.visible = false;
  const rnWas = rainMesh && rainMesh.visible; if (rainMesh) rainMesh.visible = false;
  // Cull tiny street-level props, pedestrians, hero pools & distant trees during wet-road reflection for major FPS win
  const hidden = [];
  for (let i = 0; i < culls.length; i++) { const c = culls[i]; if (c.o && c.o.visible && (c.range || 0) < 360) { c.o.visible = false; hidden.push(c.o); } }
  for (let i = 0; i < peds.length; i++) { const pm = peds[i] && peds[i].m; if (pm && pm.visible) { pm.visible = false; hidden.push(pm); } }
  if (window.__heroLampPool) for (const p of window.__heroLampPool.parts) if (p.im.visible) { p.im.visible = false; hidden.push(p.im); }
  for (let i = 0; i < treeChunks.length; i++) { const t = treeChunks[i]; if (t.visible && t.boundingSphere && t.boundingSphere.center.distanceTo(cam.position) - t.boundingSphere.radius > 160) { t.visible = false; hidden.push(t); } }
  origWetBefore.call(this, r, s, cam, g, m, grp);
  for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;
  if (rainMesh) rainMesh.visible = rnWas;
  water.visible = wWas;
  r.toneMapping = oldTM;
};
scene.add(wetRefl);
function updateWetRefl(eye, fx, fz, now) {
  if (!wetRefl) return;
  const active = raining && !town.inside && !inWaterRaw(eye.x, eye.z) && wetU.value > 0.05;
  wetRefl.visible = active;
  if (!active) return;
  const rx = eye.x + fx * 22, rz = eye.z + fz * 22;
  const ry = Math.max(hAt(eye.x + fx * 8, eye.z + fz * 8), hAt(rx, rz));
  wetRefl.position.set(rx, ry + 0.115, rz);
  wetRefl.matrixAutoUpdate = true;
  wetRefl.matrixWorldAutoUpdate = true;
  wetRefl.updateMatrixWorld(true);
  const u = wetRefl.material.uniforms;
  u.uCenter.value.set(rx, rz);
  u.uPlaneY.value = ry + 0.115;
  u.uTime.value = now;
  u.uNight.value = night ? 1 : 0;
  u.uWet.value = wetU.value;
  if (Math.hypot(rx - wetReflState.x, rz - wetReflState.z) > 6 || Math.abs(ry - wetReflState.y) > 0.08) {
    wetReflState.x = rx; wetReflState.z = rz; wetReflState.y = ry;
    const step = WET_SIZE / (WET_HN - 1);
    for (let j = 0; j < WET_HN; j++) for (let i = 0; i < WET_HN; i++) {
      const wx = rx - WET_SIZE / 2 + i * step, wz = rz - WET_SIZE / 2 + j * step;
      const v = Math.round(clamp((hAt(wx, wz) - ry) + 0.5, 0, 1) * 255);
      const o = (j * WET_HN + i) * 4;
      wetHData[o] = wetHData[o + 1] = wetHData[o + 2] = v; wetHData[o + 3] = 255;
    }
    wetHTex.needsUpdate = true;
  }
}
// Sync water shader sun & deep Thames tone whenever atmosphere changes
function syncWater() {
  if (!water || !water.material || !water.material.uniforms) return;
  const u = water.material.uniforms;
  u.sunDirection.value.copy(sunDir);
  u.sunColor.value.copy(sun.color).multiplyScalar(night ? 0.12 : raining ? 0.18 : 0.34);
  u.waterColor.value.setHex(night ? 0x060a09 : raining ? 0x36423f : 0x595f4c);
  u.distortionScale.value = raining ? 0.14 : 0.065;
}
{ const uv = water.geometry.attributes.uv, pos = water.geometry.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i), pos.getY(i)); }
waters.forEach(w => { if (w.y === data.th) return; const m = new THREE.Mesh(shapeGeo([w.p]), waterMat); m.rotation.x = -PI / 2; m.position.y = w.y; m.receiveShadow = true; scene.add(m); });
// Non-river water bodies share one geometry/material draw instead of one mesh per pond/dock (all carry their own height).
{ const W = waters.filter(w => w.y !== data.th); if (W.length > 1) {
  const P = [], N = [], U = []; let anyUv = true;
  for (const w of W) { const g = shapeGeo([w.p]); g.rotateX(-PI / 2); g.translate(0, w.y, 0); const q = g.index ? g.toNonIndexed() : g; P.push(...q.attributes.position.array); N.push(...q.attributes.normal.array); if (q.attributes.uv) U.push(...q.attributes.uv.array); else anyUv = false; q.dispose(); g.dispose(); }
  const merged = new THREE.BufferGeometry(); merged.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); merged.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); if (anyUv) merged.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  const mesh = new THREE.Mesh(merged, waterMat); mesh.receiveShadow = true; scene.add(mesh);
  for (let i = scene.children.length - 1; i >= 0; i--) { const o = scene.children[i]; if (!o.isMesh || o.material !== waterMat || o === water || o === mesh) continue; scene.remove(o); o.geometry.dispose(); }
} }
// stone river walls from below the waterline up to the street, with a parapet along the Thames
const riverStone = () => { const m = new THREE.MeshStandardMaterial({ map: surf.pic('river', 2, 1), normalMap: surf.pic('river_n', 2, 1), color: surf.tint('river', new THREE.Color().setRGB(0.46, 0.42, 0.36)), vertexColors: true, roughness: 0.90, side: THREE.DoubleSide }); softNormals.push(m); m.onBeforeCompile = sh => { sh.uniforms.uSoft = styleU; sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRS;').replace('#include <project_vertex>', '#include <project_vertex>\nvRS = (modelMatrix * vec4(transformed, 1.0)).xyz;'); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSoft; varying vec3 vRS;').replace('#include <map_fragment>', `#include <map_fragment>
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.50, 0.46, 0.38), uSoft * 0.82);
{ vec3 rn = normalize(cross(dFdx(vRS), dFdy(vRS))); float upright = 1.0 - smoothstep(0.3, 0.6, abs(rn.y)); vec2 t = normalize(vec2(-rn.z, rn.x) + 1e-5); float row = floor(vRS.y / 0.62); vec2 q = vec2(abs(rn.x) > abs(rn.z) ? vRS.z : vRS.x, vRS.y / 0.62); q.x = q.x / 1.5 + mod(row, 2.0) * 0.5;
  vec2 w = fwidth(q) + 0.001, f = abs(fract(q - 0.5) - 0.5); float joint = max(1.0 - smoothstep(0.03, 0.03 + w.y * 1.5, f.y), 1.0 - smoothstep(0.012, 0.012 + w.x * 1.5, f.x)) * (1.0 - smoothstep(0.25, 0.6, max(w.x, w.y)));
  float tone = fract(sin(dot(floor(q), vec2(12.99, 78.23))) * 43758.5); diffuseColor.rgb *= 1.0 + upright * ((tone - 0.5) * 0.12 * (1.0 - smoothstep(0.3, 0.8, w.x)) - joint * 0.26); }`); }; return m; };
const quadPush = (O, a, b, c, d, ua, ub, uc, ud, col) => { for (const [v, u] of [[a, ua], [b, ub], [c, uc], [c, uc], [b, ub], [d, ud]]) { O.p.push(...v); O.u.push(...u); O.c.push(col, col, col); } };
const soup = (O, mat, noSplit = true) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(O.p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(O.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(O.c, 3)); g.computeVertexNormals(); g.userData.noSplit = noSplit; const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
(function riverWalls() {
  const O = { p: [], u: [], c: [] };
  for (const w of waters) { const river = w.y === data.th;
    for (let i = 0; i < w.p.length; i++) { const A0 = w.p[i], B0 = w.p[(i + 1) % w.p.length], L = Math.hypot(B0[0] - A0[0], B0[1] - A0[1]); if (L < 0.5) continue;
      if (Math.max(Math.abs(A0[0]), Math.abs(B0[0])) > WORLD + 8 && Math.abs(A0[0] - B0[0]) < 1) continue;
      if (Math.max(Math.abs(A0[1]), Math.abs(B0[1])) > WORLD + 8 && Math.abs(A0[1] - B0[1]) < 1) continue;
      const k = Math.ceil(L / 4), tx = (B0[0] - A0[0]) / L, tz = (B0[1] - A0[1]) / L; let nx = tz, nz = -tx;
      const mx = (A0[0] + B0[0]) / 2, mz = (A0[1] + B0[1]) / 2; const s1 = inWaterRaw(mx + nx * 1.2, mz + nz * 1.2), s2 = inWaterRaw(mx - nx * 1.2, mz - nz * 1.2);
      if (s1 && s2) continue; if (s1) { nx = -nx; nz = -nz; }      // n points to land
      for (let s = 0; s < k; s++) { const a = [A0[0] + (B0[0] - A0[0]) * s / k, A0[1] + (B0[1] - A0[1]) * s / k], b = [A0[0] + (B0[0] - A0[0]) * (s + 1) / k, A0[1] + (B0[1] - A0[1]) * (s + 1) / k];
        const ga = hAt(a[0] + nx * 1.5, a[1] + nz * 1.5), gb = hAt(b[0] + nx * 1.5, b[1] + nz * 1.5), cx = (a[0] + b[0]) / 2, cz = (a[1] + b[1]) / 2;
        const bridge = deckAt(cx, cz, 0.8) !== null, par = river && !bridge ? 1.05 : 0.08, lo = w.y - 1.5, mid = w.y + 0.9, u0 = s * L / k / 4 + i, u1 = u0 + L / k / 4;
        const V = (q, y, off = 0) => { const j = off >= 0 ? 0 : q === a && s === 0 ? off : q === b && s === k - 1 ? -off : 0; return [q[0] + nx * off + tx * j, y, q[1] + nz * off + tz * j]; };
        quadPush(O, V(a, lo, -0.35), V(b, lo, -0.35), V(a, mid, -0.35), V(b, mid, -0.35), [u0, lo / 2], [u1, lo / 2], [u0, mid / 2], [u1, mid / 2], 0.45);      // tide-stained foot
        quadPush(O, V(a, mid, -0.35), V(b, mid, -0.35), V(a, ga + par, -0.35), V(b, gb + par, -0.35), [u0, mid / 2], [u1, mid / 2], [u0, (ga + par) / 2], [u1, (gb + par) / 2], 1);
        quadPush(O, V(a, ga + par, -0.45), V(b, gb + par, -0.45), V(a, ga + par, 0.55), V(b, gb + par, 0.55), [u0, 0], [u1, 0], [u0, .25], [u1, .25], 1.15);      // coping
        if (par > 0.5) { quadPush(O, V(b, gb, 0.55), V(a, ga, 0.55), V(b, gb + par, 0.55), V(a, ga + par, 0.55), [u1, gb / 2], [u0, ga / 2], [u1, (gb + par) / 2], [u0, (ga + par) / 2], 1);
          gAdd(wallGrid, Math.min(a[0], b[0]) - 2, Math.min(a[1], b[1]) - 2, Math.max(a[0], b[0]) + 2, Math.max(a[1], b[1]) + 2, [a[0], a[1], b[0], b[1], (ga + gb) / 2]); } } } }
  mirror(soup(O, riverStone()));
})();
// bridges: deck slab, arched side girders, parapets and piers
(function buildBridges() {
  const groups = new Map(); const grp = hex => { let o = groups.get(hex); if (!o) groups.set(hex, o = { p: [], u: [], c: [] }); return o; };
  const stone = { p: [], u: [], c: [] };
  const list = decks.map(d => ({ pr: d.pr, w: d.w + (d.w >= 5 ? 5 : 0.8), d, rail: false })).concat((data.rb || []).map(([pr, w]) => ({ pr, w, d: null, rail: true })));
  // a bridge is mapped as several decks side by side: all of them count their arches from the longest one
  const ends = B => { const a = B.pr[0], b = B.pr[B.pr.length - 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return { a, L, x: (b[0] - a[0]) / L, z: (b[1] - a[1]) / L }; };
  for (const B of list) B.e = ends(B);
  const beat = B => { let best = B.e; const mx = B.e.a[0] + B.e.x * B.e.L / 2, mz = B.e.a[1] + B.e.z * B.e.L / 2; for (const C of list) { const e = C.e; if (C.rail !== B.rail || e.L <= best.L || Math.abs(e.x * B.e.x + e.z * B.e.z) < 0.96) continue; const c = closestOnSeg(e.a[0], e.a[1], e.a[0] + e.x * e.L, e.a[1] + e.z * e.L, mx, mz); if (Math.hypot(c[0] - mx, c[1] - mz) < 34) best = e; } return best; };
  for (const B of list) { const ref = beat(B), along = (x, z) => (x - ref.a[0]) * ref.x + (z - ref.a[1]) * ref.z + 3400; const pr = B.pr, hw = B.w / 2, subs = [];
    for (let i = 0; i < pr.length - 1; i++) { const a = pr[i], b = pr[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.2) continue;
      const k = Math.ceil(L / 3), tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L, nx = -tz, nz = tx;
      for (let s = 0; s < k; s++) { const t0 = s / k, t1 = (s + 1) / k, P = t => [a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t, a[1] + (b[1] - a[1]) * t];
        const p = P(t0), q = P(t1), cx = (p[0] + q[0]) / 2, cz = (p[2] + q[2]) / 2, over = inWaterRaw(cx, cz), hy = (p[1] + q[1]) / 2, g = over ? waterY(cx, cz) : hAt(cx, cz), clear = hy - g;
        const r0 = along(p[0], p[2]), r1 = along(q[0], q[2]); subs.push({ p, q, cx, cz, over, g, clear, r0, r1, tx, tz, nx, nz }); } }
    let first = -1, last = -1; for (let i = 0; i < subs.length; i++) if (subs[i].clear >= 0.45) { if (first < 0) first = i; last = i; }
    if (first < 0) continue;
    const SPAN = 34;
    for (let i = first; i <= last; i++) { const { p, q, cx, cz, over, g, clear, r0, r1, tx, tz, nx, nz } = subs[i];
      if (clear < 0.3 && i !== first && i !== last && Math.floor(r0 / SPAN) === Math.floor(r1 / SPAN)) continue;
      const col = B.rail ? 0x6d6f72 : over && Math.abs(cz - 49) < 90 && cx > 430 ? 0x456e56 : over && cz > 600 ? 0xa4463c : over ? 0xb6b2a6 : 0xa9a291;
      const O = groups.get(col) || (groups.set(col, { p: [], u: [], c: [] }), groups.get(col));
      const depth = r => Math.max(0.35, !over ? clear + 0.5 : Math.min(Math.max(clear - 0.35, 0.4), 0.8 + (Math.max(clear, 1.1) - 1.1) * Math.pow(Math.abs(((r / SPAN) % 1) * 2 - 1), 4)));
      const V = (v, off, dy) => [v[0] + nx * off, v[1] + dy, v[2] + nz * off];
      quadPush(stone, V(p, hw, 0.02), V(q, hw, 0.02), V(p, -hw, 0.02), V(q, -hw, 0.02), [r0 / 5, 0], [r1 / 5, 0], [r0 / 5, B.w / 5], [r1 / 5, B.w / 5], B.rail ? 0.55 : 0.95);
      for (const side of [1, -1]) { const ex = cx + nx * side * (hw + 0.2), ez = cz + nz * side * (hw + 0.2);
        if (!B.rail && deckAt(ex, ez, B.d.w >= 5 ? 0.6 : 1.6, B.d) !== null) continue;   // an inner edge shared with the next carriageway
        quadPush(O, V(p, side * hw, -depth(r0)), V(q, side * hw, -depth(r1)), V(p, side * hw, 0.15), V(q, side * hw, 0.15), [0, 0], [1, 0], [0, 1], [1, 1], 1);
        const rail = clear > 1.2 ? 1.05 : 0;
        if (!B.rail) bridgeEdges.push({ p: [p[0] + nx * side * hw, p[1], p[2] + nz * side * hw], q: [q[0] + nx * side * hw, q[1], q[2] + nz * side * hw], nx: nx * side, nz: nz * side, d0: depth(r0), d1: depth(r1), col, over, rail: rail > 0, pier: over && Math.floor(r0 / SPAN) !== Math.floor(r1 / SPAN) });
        if (rail) { quadPush(O, V(p, side * hw, 0.85), V(q, side * hw, 0.85), V(p, side * hw, rail + 0.12), V(q, side * hw, rail + 0.12), [0, 0], [1, 0], [0, 1], [1, 1], 1.15);
          quadPush(O, V(p, side * hw, 0.15), V([p[0] + tx * 0.22, p[1], p[2] + tz * 0.22], side * hw, 0.15), V(p, side * hw, 0.9), V([p[0] + tx * 0.22, p[1], p[2] + tz * 0.22], side * hw, 0.9), [0, 0], [1, 0], [0, 1], [1, 1], 0.9);
          quadPush(O, V([p[0] + tx * 1.5, p[1], p[2] + tz * 1.5], side * hw, 0.15), V([p[0] + tx * 1.72, p[1], p[2] + tz * 1.72], side * hw, 0.15), V([p[0] + tx * 1.5, p[1], p[2] + tz * 1.5], side * hw, 0.9), V([p[0] + tx * 1.72, p[1], p[2] + tz * 1.72], side * hw, 0.9), [0, 0], [1, 0], [0, 1], [1, 1], 0.9); } }
      if (over && Math.floor(r0 / SPAN) !== Math.floor(r1 / SPAN)) {       // pier with a pointed cutwater proud of the iron arch
        const y0 = g - 2, y1 = p[1] + 0.14, w2 = hw + 0.72, T = 2.1, c4 = (o, f) => [p[0] + nx * o + tx * f, p[2] + nz * o + tz * f];
        const ring = [c4(-w2, -T), c4(w2, -T), c4(w2 + 2.2, 0), c4(w2, T), c4(-w2, T), c4(-w2 - 2.2, 0)];
        ring.forEach((c, j) => { const d = ring[(j + 1) % 6]; quadPush(stone, [c[0], y0, c[1]], [d[0], y0, d[1]], [c[0], y1, c[1]], [d[0], y1, d[1]], [0, y0 / 2], [1, y0 / 2], [0, y1 / 2], [1, y1 / 2], 0.85); }); }
    }
    // closed abutment ends so the bridge body meets the ground cleanly, with a short wing wall either side
    for (const [fi, dir] of [[first, -1], [last, 1]]) { const { p, q, over, clear, nx, nz, tx, tz } = subs[fi], v = dir < 0 ? p : q, d = Math.max(0.4, !over ? clear + 0.5 : 0.8);
      quadPush(stone, [v[0] + nx * hw, v[1] - d, v[2] + nz * hw], [v[0] - nx * hw, v[1] - d, v[2] - nz * hw], [v[0] + nx * hw, v[1] + 0.12, v[2] + nz * hw], [v[0] - nx * hw, v[1] + 0.12, v[2] - nz * hw], [0, 0], [B.w / 5, 0], [0, d / 5], [B.w / 5, d / 5], 0.9);
      const O = groups.get(0xa9a291) || (groups.set(0xa9a291, { p: [], u: [], c: [] }), groups.get(0xa9a291));
      for (const side of [1, -1]) { const a = [v[0] + nx * side * hw, v[1], v[2] + nz * side * hw], b = [a[0] + tx * dir * 2.8, v[1] - 0.05, a[2] + tz * dir * 2.8], gEnd = hAt(b[0], b[2]);
        quadPush(O, [a[0], gEnd - 0.2, a[2]], [b[0], gEnd - 0.2, b[2]], [a[0], a[1] + 0.9, a[2]], [b[0], a[1] - 0.05, b[2]], [0, 0], [1, 0], [0, 1], [1, 1], 0.82); } }
  }
  mirror(soup(stone, riverStone()));
  groups.forEach((O, hex) => mirror(soup(O, new THREE.MeshStandardMaterial({ color: hex, vertexColors: true, roughness: 0.65, side: THREE.DoubleSide }), false)));
  // lamp standards along both parapets of the road bridges
  const posts = [], globes = [];
  for (const B of list) { if (B.rail || !B.d.car) continue; let run = 6;
    for (let i = 0; i < B.pr.length - 1; i++) { const a = B.pr[i], b = B.pr[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.2) continue; const tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L;
      for (; run < L; run += 19) { const x = a[0] + tx * run, z = a[1] + tz * run, y = a[2] + (b[2] - a[2]) * run / L; if (!inWaterRaw(x, z)) continue;
        for (const e of [1, -1]) { const px = x - tz * e * (B.w / 2 - 0.1), pz = z + tx * e * (B.w / 2 - 0.1); if (deckAt(x - tz * e * (B.w / 2 + 0.4), z + tx * e * (B.w / 2 + 0.4), 0.5, B.d) !== null) continue; posts.push([px, y, pz, tx, tz]); bridgeLamps.push([px, y, pz, tx, tz]); globes.push([px, y + 3.85, pz], [px + tx * 0.52, y + 3.28, pz + tz * 0.52], [px - tx * 0.52, y + 3.28, pz - tz * 0.52]); } }
      run -= L; } }
  const dm = new THREE.Object3D(), inst = (geo, mat, items, set) => { for (const c of cellMap(items, q => [q[0], q[2]], 160)) { const im = new THREE.InstancedMesh(geo, mat, c.list.length); c.list.forEach((q, i) => { dm.rotation.set(0, 0, 0); set(q); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); }); im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: 520 }); } };
  const iron = new THREE.MeshStandardMaterial({ color: 0x262f2b, roughness: 0.38, metalness: 0.58 }), at = dy => q => { dm.position.set(q[0], q[1] + dy, q[2]); dm.rotation.y = Math.atan2(q[3] || 0, q[4] || 1); };
  inst(new THREE.CylinderGeometry(0.07, 0.16, 3.7, 8), iron, posts, at(1.85)); inst(new THREE.CylinderGeometry(0.26, 0.3, 0.6, 8), iron, posts, at(0.3)); inst(new THREE.BoxGeometry(0.06, 0.06, 1.1), iron, posts, at(3.08));
  inst(new THREE.SphereGeometry(0.2, 10, 8).scale(1, 1.25, 1), new THREE.MeshStandardMaterial({ color: 0xfff3d2, emissive: 0xffd98a, emissiveIntensity: 0.75, roughness: 0.3 }), globes, q => dm.position.set(q[0], q[1], q[2]));
})();
(function buildRoads() {
  const greens = data.g.map(p => ({ p, bb: bbox(p) })), gGrid = new Map(); for (const g of greens) gAdd(gGrid, g.bb[0], g.bb[1], g.bb[2], g.bb[3], g);
  const off = n => ({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n });
  const setts = surfTex(256, 64, (g, h) => { g.fillStyle = '#34322f'; g.fillRect(0, 0, 256, 64); h.fillStyle = '#202020'; h.fillRect(0, 0, 256, 64); for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) { const t = 88 + rand() * 46 | 0; g.fillStyle = `rgb(${t + 5},${t + 3},${t})`; g.fillRect(i * 32 + j * 16 + 2, j * 32 + 2, 28, 28); h.fillStyle = '#c8c8c8'; h.fillRect(i * 32 + j * 16 + 3, j * 32 + 3, 26, 26); } });
  setts[0].colorSpace = THREE.SRGBColorSpace;
  const roadMat = new THREE.MeshStandardMaterial(Object.assign({ map: surf.pic('road', 8 / surf.size('road')), normalMap: surf.pic('road_n', 8 / surf.size('road')), roughnessMap: surf.rough('road', 8 / surf.size('road')), roughness: 1.0 }, off(2)));
  // wheel tracks polished dark, grit and damp collecting along the gutters
  roadMat.onBeforeCompile = sh => { Object.assign(sh.uniforms, lampPool, { uWet: wetU, uSoft: styleU, uTime: waterU, uSky: photoSky.uniforms.uMap, uSkyTurn: photoSky.uniforms.uOffset }); sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aAcross; varying vec2 vAc; varying vec2 vRXZ; varying float vRWY;').replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 wpR = modelMatrix * vec4(transformed, 1.0); vAc = aAcross; vRXZ = wpR.xz; vRWY = wpR.y; }');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + LAMP_DECL + 'varying vec2 vAc; varying vec2 vRXZ; varying float vRWY; uniform float uSoft, uTime, uSkyTurn; uniform sampler2D uSky;' + PUDDLE_FN).replace('#include <emissivemap_fragment>', PUDDLE('vRXZ', '1.0') + '\n' + LAMP_EVAL('vec3(vRXZ.x, vRWY, vRXZ.y)', 'vec3(0.0, 1.0, 0.0)')).replace('#include <map_fragment>', `#include <map_fragment>
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuse * texture2D(map, vMapUv).rgb * vec3(1.22, 1.20, 1.18), vec3(0.122, 0.121, 0.122) * (0.97 + 0.06 * pn(vRXZ * 3.1)), 0.985), uSoft);
  diffuseColor.rgb *= mix(0.86 + 0.28 * (pn(vRXZ * 0.17) * 0.65 + pn(vRXZ * 0.9) * 0.35), 0.95 + 0.09 * pn(vRXZ * 0.12), uSoft) * (1.0 - 0.13 * (1.0 - uSoft * 0.85) * step(0.78, pn(floor(vRXZ / vec2(2.3, 3.7)) * 0.71)));
  if (vAc.y > 2.4) { float a = abs(vAc.x), lane = vAc.y * 0.5, tr = exp(-pow((abs(a - lane) - 0.8) / 0.28, 2.0)), worn = 1.0 - uSoft; diffuseColor.rgb *= 1.0 - 0.22 * tr * worn; diffuseColor.rgb *= 1.0 - 0.25 * worn * smoothstep(vAc.y - 0.9, vAc.y - 0.15, a);
    diffuseColor.rgb *= 1.0 - 0.1 * worn * exp(-pow((a - lane) / 0.2, 2.0)); }
  float close_ = 1.0 - smoothstep(0.02, 0.10, fwidth(vRXZ.x) + fwidth(vRXZ.y)), mid_ = 1.0 - smoothstep(0.12, 0.9, fwidth(vRXZ.x) + fwidth(vRXZ.y));
  if (uSoft > 0.5) {
    // drawn tarmac: broad weathering, darker and paler blots, chippings underfoot, and a wheel-polished sheen down each lane
    diffuseColor.rgb *= 0.90 + 0.20 * (pn(vRXZ * 0.23) * 0.6 + pn(vRXZ * 0.71 + 9.0) * 0.4);
    float blot = pn(vRXZ * 1.7) * 0.62 + pn(vRXZ * 4.9) * 0.38; diffuseColor.rgb *= 1.0 + mid_ * (0.05 * smoothstep(0.50, 0.80, blot) - 0.05 * smoothstep(0.50, 0.20, blot));
    vec2 cp = mat2(0.8, 0.6, -0.6, 0.8) * mod(vRXZ, 64.0) * 27.0, ci = floor(cp); vec3 h3 = fract(vec3(ci.xyx) * vec3(0.1031, 0.1030, 0.0973)); h3 += dot(h3, h3.yxz + 33.33); h3 = fract((h3.xxy + h3.yzz) * h3.zyx); float chip = h3.x, dotc = 1.0 - smoothstep(0.12, 0.36, length(fract(cp) - 0.5 - (h3.yz - 0.5) * 0.5));
    diffuseColor.rgb *= 1.0 + close_ * dotc * (chip > 0.88 ? 0.20 : chip < 0.14 ? -0.15 : 0.0);
    if (vAc.y > 2.4) { float a = abs(vAc.x); diffuseColor.rgb *= 1.0 + 0.07 * exp(-pow((abs(a - vAc.y * 0.5) - 0.8) / 0.32, 2.0)); }
    float cn = pn(vRXZ * 0.62) * 0.7 + pn(vRXZ * 2.9) * 0.22 + pn(vRXZ * 11.0) * 0.08, cl = 1.0 - smoothstep(0.003, 0.012, abs(cn - 0.5));
    diffuseColor.rgb *= 1.0 - 0.20 * cl * (1.0 - smoothstep(0.04, 0.16, fwidth(vRXZ.x) + fwidth(vRXZ.y))) * smoothstep(0.62, 0.74, pn(vRXZ * 0.09 + 4.0));
  }
  float sharp = (1.0 - uSoft) * (1.0 - smoothstep(0.04, 0.22, fwidth(vRXZ.x) + fwidth(vRXZ.y)));
  // trenches dug up and filled again: squarer patches of newer or older tar, sealed round the edge
  { vec2 q = mat2(0.94, 0.342, -0.342, 0.94) * vRXZ / vec2(6.5, 4.2), id = floor(q), f = fract(q) - 0.5;
    if (ph(id + 31.0) > 0.8) { vec2 half_ = vec2(0.16 + 0.3 * ph(id + 3.0), 0.1 + 0.26 * ph(id + 9.0)), d = (abs(f - (vec2(ph(id), ph(id + 5.0)) - 0.5) * (0.9 - 2.0 * half_)) - half_) * vec2(6.5, 4.2);
      d += (pn(vRXZ * 2.6) - 0.5) * 0.16 * uSoft; float e = max(d.x, d.y), w = fwidth(e) + 0.004, in_ = 1.0 - smoothstep(-w, w, e);
      diffuseColor.rgb *= mix(1.0, ph(id + 13.0) > 0.5 ? 0.74 : 1.2, in_ * (1.0 - 0.45 * uSoft));
      diffuseColor.rgb *= 1.0 - 0.16 * uSoft * (1.0 - smoothstep(0.10, 0.45, w)) * (1.0 - smoothstep(0.02, 0.05 + w, abs(e)));
      diffuseColor.rgb *= 1.0 - 0.45 * sharp * (1.0 - smoothstep(0.012, 0.035 + w, abs(e))); } }
  // wandering cracks, only in some stretches
  { float n = pn(vRXZ * 0.62) * 0.7 + pn(vRXZ * 2.9) * 0.22 + pn(vRXZ * 11.0) * 0.08, line = 1.0 - smoothstep(0.003, 0.011, abs(n - 0.5));
    diffuseColor.rgb *= 1.0 - 0.5 * line * sharp * smoothstep(0.52, 0.7, pn(vRXZ * 0.09 + 4.0)); }
  float oil = 0.0;
  if (vAc.y > 2.4) { float a = abs(vAc.x), mid = exp(-pow((a - vAc.y * 0.5) / 0.42, 2.0));
    oil = mid * smoothstep(0.6, 0.86, pn(vRXZ * 2.2) * 0.65 + pn(vRXZ * 7.0) * 0.35) * (1.0 - uSoft); diffuseColor.rgb *= 1.0 - 0.38 * oil;
    float edge_ = smoothstep(vAc.y - 0.75, vAc.y - 0.06, a) * (1.0 - uSoft);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.075, 0.06, 0.042), edge_ * (0.25 + 0.45 * pn(vRXZ * 1.9)));
    vec2 lc = floor(vRXZ * 9.0), lp = fract(vRXZ * 9.0) - 0.5; float leaf = step(0.955, ph(lc)) * (1.0 - smoothstep(0.2, 0.42, length(lp * vec2(1.0, 1.7)))) * edge_ * sharp;
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.22, 0.14, 0.04), vec3(0.3, 0.26, 0.17), ph(lc + 2.0)), leaf); }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  { float a = abs(vAc.x), tr = vAc.y > 2.4 ? exp(-pow((abs(a - vAc.y * 0.5) - 0.8) / 0.3, 2.0)) : 0.0; roughnessFactor = clamp(roughnessFactor - (0.2 * tr + 0.28 * smoothstep(0.6, 0.85, pn(vRXZ * 0.31 + 11.0))) * (1.0 - uSoft), 0.35, 1.0); roughnessFactor = mix(roughnessFactor, max(roughnessFactor, 0.94), uSoft); }`).replace('#include <normal_fragment_maps>', `vec3 flatN = normal;\n#include <normal_fragment_maps>\nnormal = normalize(mix(normal, flatN, uSoft));`); };
  roadMat.color.copy(surf.tint('road', new THREE.Color().setRGB(0.148, 0.153, 0.164))); wetMats.push(roadMat); softNormals.push(roadMat);
  const pathMat = new THREE.MeshStandardMaterial(Object.assign({ map: surf.pic('gravel'), normalMap: surf.pic('gravel_n'), color: surf.tint('gravel', new THREE.Color(0xd6c7a4)), roughness: 1 }, off(1)));
  pathMat.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = position.xz / ${surf.size('gravel').toFixed(1)}; vNormalMapUv = vMapUv;`); };
  const mats = { path: pathMat, road: roadMat, gutter: new THREE.MeshStandardMaterial(Object.assign({ map: setts[0], normalMap: setts[1], roughness: 0.85 }, off(3))),
    white: new THREE.MeshStandardMaterial(Object.assign({ color: 0xdad7ce, roughness: 0.86, envMapIntensity: 0.16 }, off(3))), yellow: new THREE.MeshStandardMaterial(Object.assign({ color: 0xd4a432, roughness: 0.86, envMapIntensity: 0.16 }, off(3))), kerb: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8, side: THREE.DoubleSide }) };
  // road paint scuffed thin by tyres, with grit worked into it
  for (const m of [mats.white, mats.yellow]) { m.onBeforeCompile = sh => { sh.uniforms.uSoft = styleU;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vPt; attribute vec2 aOut;').replace('#include <begin_vertex>', `#include <begin_vertex>
  // far off, a painted line is kept about a pixel wide so it stays a line and not a row of dots
  { vec3 toP = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition; float d = length(toP), px = d * 0.0011; vec2 vh = normalize(toP.xz + 1e-4); px *= mix(1.0, min(d / max(1.0, -toP.y), 40.0), abs(dot(vh, aOut))); transformed.xz += aOut * clamp(px * 0.55 - 0.05, 0.0, 0.2); }`).replace('#include <project_vertex>', '#include <project_vertex>\nvPt = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vPt; uniform float uSoft;' + PUDDLE_FN).replace('#include <color_fragment>', `#include <color_fragment>
  { float wear = smoothstep(0.5, 0.82, pn(vPt * 1.7) * 0.55 + pn(vPt * 8.0) * 0.3 + pn(vPt * 27.0) * 0.15), grime = 0.74 + 0.3 * pn(vPt * 0.45);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * grime, vec3(0.13, 0.13, 0.135), wear * 0.85), 1.0 - uSoft); }`); };
    m.customProgramCacheKey = () => 'paint'; }
  softNormals.push(mats.gutter);
  mats.gutter.customProgramCacheKey = () => 'gutter'; mats.gutter.onBeforeCompile = sh => { sh.uniforms.uSoft = styleU; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSoft;').replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.18, 1.15, 1.09), uSoft * 0.75);'); };
  for (const m of [mats.white, mats.yellow, mats.gutter, mats.kerb]) underLamps(m);
  // Where several roads meet there can be a hole in the middle that no road's own tarmac covers. Fill any spot
  // that is off every road but has road close by nearly all round it.
  const junctionHoles = (list, add) => { const done = new Set(), on = (x, z) => gGet(rGrid, x, z).some(s => s[4] >= 7 && (() => { const c = closestOnSeg(s[0], s[1], s[2], s[3], x, z); return Math.hypot(c[0] - x, c[1] - z) < s[4] / 2 - 0.05; })());
    for (const r of list) { if (r.w < 9 || r.br) continue; for (const q of [r.p[0], r.p[r.p.length - 1]]) { const cx = Math.round(q[0]), cz = Math.round(q[1]);
      const k0 = Math.round(cx / 8) + '|' + Math.round(cz / 8); if (done.has(k0)) continue; done.add(k0);
      for (let i = -9; i <= 9; i++) for (let j = -9; j <= 9; j++) { const x = cx + i, z = cz + j, k = x + ',' + z; if (done.has(k)) continue; done.add(k); if (on(x, z)) continue;
        let n = 0; for (let a = 0; a < 8; a++) { const c = Math.cos(a * PI / 4), s = Math.sin(a * PI / 4); if (on(x + c * 1.6, z + s * 1.6) || on(x + c * 3.4, z + s * 3.4)) n++; } if (n >= 7) add(x, z); } } } };
  function* buildCellGen(list) {
  const P = [], U = [], Ac = [], Pp = [], Pw = [], Py = [], K = [], KN = [], KC = [], Gt = [], GtU = [], Z = [], out = [], boxes = [];
  const stones = [];
  for (const a of [Pw, Py, Z]) a.out = [];     // which way is outwards at each corner of a painted line
  let surf = hAt;     // height of the surface the current road lies on
  const quad = (arr, ax, az, bx, bz, hw, y, uv) => { const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l, m = Math.max(1, Math.ceil(l / 3)), c = Math.max(1, Math.ceil(hw * 2 / 3.5));
    const v = (i, j) => { const t = i / m, o = hw - 2 * hw * j / c; return [ax + dx * t + nx * o, az + dz * t + nz * o]; };
    for (let i = 0; i < m; i++) for (let j = 0; j < c; j++) for (const p of [v(i, j), v(i, j + 1), v(i + 1, j), v(i + 1, j), v(i, j + 1), v(i + 1, j + 1)]) { if (arr.out) { const e = Math.sign((p[0] - ax) * nx + (p[1] - az) * nz); arr.out.push(nx * e, nz * e); } arr.push(p[0], surf(p[0], p[1]) + y, p[1]); if (uv) { uv.push(p[0] / 8, p[1] / 8); Ac.push((p[0] - ax) * nx + (p[1] - az) * nz, hw); } } };
  const disc = (arr, q, hw, y, uv) => { const rings = Math.max(1, Math.ceil(hw / 2.5)); const N = hw > 4 ? 24 : 12; for (let k = 0; k < N; k++) for (let r = 0; r < rings; r++) { const a0 = k / N * TAU, a1 = (k + 1) / N * TAU, r0 = hw * r / rings, r1 = hw * (r + 1) / rings, v = (a, d) => [q[0] + Math.cos(a) * d, q[1] + Math.sin(a) * d];
    for (const p of [v(a0, r0), v(a0, r1), v(a1, r1), v(a0, r0), v(a1, r1), v(a1, r0)]) { arr.push(p[0], surf(p[0], p[1]) + y - 0.004, p[1]); if (uv) { uv.push(p[0] / 8, p[1] / 8); Ac.push(0, 0); } } } };
  const offLine = (arr, p, off, y, w, dash) => { for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < .5) continue; const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l, ox = dz * off, oz = -dx * off;
    if (dash) { for (let s = 2; s + 3 < l; s += 9) quad(arr, a[0] + dx * s + ox, a[1] + dz * s + oz, a[0] + dx * (s + 3) + ox, a[1] + dz * (s + 3) + oz, w, y); } else quad(arr, a[0] + ox + dx * .6, a[1] + oz + dz * .6, b[0] + ox - dx * .6, b[1] + oz - dz * .6, w, y); } };
  // granite kerbstones, laid one by one, with a channel of setts at their foot
  // is this spot out on a road that crosses ours? kerbs and parking lines stop there
  const crossing = (x, z, dx, dz, lanes) => { if (lanes && tangled(x, z)) return true; for (const s of gGet(rGrid, x, z)) { if (s[4] < 5) continue; const sx = s[2] - s[0], sz = s[3] - s[1], l = Math.hypot(sx, sz) || 1; const c = closestOnSeg(s[0], s[1], s[2], s[3], x, z), alike = Math.abs(sx * dx + sz * dz) / l > 0.93; if (alike && lanes && (Math.abs(sx * dx + sz * dz) / l > 0.995 || Math.hypot(c[0] - s[0], c[1] - s[1]) < 0.5 || Math.hypot(c[0] - s[2], c[1] - s[3]) < 0.5)) continue; if (Math.hypot(c[0] - x, c[1] - z) < s[4] / 2 + (alike ? -0.7 : 0.25)) return true; } return false; };
  // a narrow reservation between two halves of one street: nobody could park there, so no yellow lines
  const reservation = (x, z, dx, dz, ox, oz) => { const px = x + ox * 2, pz = z + oz * 2; for (const s of gGet(rGrid, px, pz)) { if (s[4] < 5) continue; const sx = s[2] - s[0], sz = s[3] - s[1], l = Math.hypot(sx, sz) || 1; if (Math.abs(sx * dx + sz * dz) / l < 0.8) continue; const c = closestOnSeg(s[0], s[1], s[2], s[3], x, z); if ((c[0] - x) * ox + (c[1] - z) * oz > 0.5 && Math.hypot(c[0] - x, c[1] - z) < s[4] / 2 + 7) return true; } return false; };
  // clear width between our edge and the matching edge of a street alongside
  const gapTo = (x, z, dx, dz, ox, oz) => { let g = 9; for (const s of gGet(rGrid, x + ox * 1.5, z + oz * 1.5)) { if (s[4] < 5) continue; const sx = s[2] - s[0], sz = s[3] - s[1], l = Math.hypot(sx, sz) || 1; if (Math.abs(sx * dx + sz * dz) / l < 0.93) continue; const c = closestOnSeg(s[0], s[1], s[2], s[3], x, z); if ((c[0] - x) * ox + (c[1] - z) * oz > 0.5) g = Math.min(g, Math.hypot(c[0] - x, c[1] - z) - s[4] / 2); } return g; };
  // how far, and which way, to step out from a corner so that two edges meet exactly there
  const gentle = (q0, q1, q2) => { if (!q0 || !q2) return true; const ax = q1[0] - q0[0], az = q1[1] - q0[1], bx = q2[0] - q1[0], bz = q2[1] - q1[1]; return (ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) || 1) > 0.7; };
  const mitre = (q0, q1, q2, nx, nz, sg) => { if (!q0 || !q2 || !gentle(q0, q1, q2)) return [nx, nz]; const n = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [dz / l * sg, -dx / l * sg]; }, a = n(q0, q1), b = n(q1, q2), k = 1 + a[0] * b[0] + a[1] * b[1]; return [(a[0] + b[0]) / k, (a[1] + b[1]) / k]; };
  const parkLine = (p, off) => { for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < .5) continue; const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l, ox = dz * off, oz = -dx * off, n = Math.max(1, Math.round(l / 1.5)), sg = Math.sign(off), o = Math.abs(off), mA = mitre(p[i - 1], a, b, dz * sg, -dx * sg, sg), mB = mitre(a, b, p[i + 2], dz * sg, -dx * sg, sg), at = s => { const t = s / l; return [a[0] + dx * s + (mA[0] + (mB[0] - mA[0]) * t) * o, a[1] + dz * s + (mA[1] + (mB[1] - mA[1]) * t) * o]; };
    const clear = Array.from({ length: n }, (_, k) => { const x = a[0] + dx * l * (k + 0.5) / n + ox, z = a[1] + dz * l * (k + 0.5) / n + oz; return !crossing(x, z, dx, dz) && !reservation(x, z, dx, dz, ox / o, oz / o); });
    for (let k = 1; k < n - 1; k++) if (!clear[k] && clear[k - 1] && clear[k + 1]) clear[k] = true;
    for (let k = 0; k < n; k++) { const s0 = l * k / n, s1 = l * (k + 1) / n; if (!clear[k]) continue; const u = at(s0), v = at(s1); quad(Py, u[0], u[1], v[0], v[1], 0.068, 0.125); } } };
  const kerb = (p, off, cutStart, cutEnd) => { for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 0.6) continue; const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l, nx = dz * Math.sign(off), nz = -dx * Math.sign(off);
    const o = Math.abs(off), sg = Math.sign(off), mA = mitre(p[i - 1], a, b, nx, nz, sg), mB = mitre(a, b, p[i + 2], nx, nz, sg), pt = (s, w) => { const t = s / l; return [a[0] + dx * s + (mA[0] + (mB[0] - mA[0]) * t) * (o + w), a[1] + dz * s + (mA[1] + (mB[1] - mA[1]) * t) * (o + w)]; };
    const gentle = (q0, q1, q2) => { if (!q0 || !q2) return true; const ax = q1[0] - q0[0], az = q1[1] - q0[1], bx = q2[0] - q1[0], bz = q2[1] - q1[1]; return (ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) || 1) > 0.7; };
    const sA = gentle(p[i - 1], a, b) ? 0.03 : 1.5, sB = l - (gentle(a, b, p[i + 2]) ? 0.03 : 1.5), span = sB - sA; if (span < 0.5) continue; const m = Math.max(1, Math.ceil(span / 0.95));
    const open = Array.from({ length: m }, (_, k) => { const s0 = sA + span * k / m, s1 = sA + span * (k + 1) / m - 0.02; return [pt((s0 + s1) / 2, 0.2), pt(s0, 0), pt(s1, 0)].some(q => crossing(q[0], q[1], dx, dz)); });
    for (let k = 1; k < m - 1; k++) if (open[k] && !open[k - 1] && (!open[k + 1] || (k + 2 < m && !open[k + 2]))) { open[k] = open[k + 1] = false; }   // one or two stones missing from a straight run
    // three or four stones marooned between two openings are not a kerb
    for (let k = 0; k < m;) { if (open[k]) { k++; continue; } let e = k; while (e < m && !open[e]) e++; if (e - k < 3 && m > 4 && (k > 0 || e < m)) open.fill(true, k, e); else if (e - k < 8 && (k > 0 || e < m) && (k > 0 || crossing(...pt(sA - 0.6, 0.2), dx, dz)) && (e < m || crossing(...pt(sB + 0.6, 0.2), dx, dz))) open.fill(true, k, e); k = e; }
    for (let k = 0; k < m; k++) { if (open[k]) continue; const s0 = sA + span * k / m, s1 = sA + span * (k + 1) / m - 0.02;
      const m0 = pt((s0 + s1) / 2, 0), gap = gapTo(m0[0], m0[1], dx, dz, nx, nz), deep = gap < 3.6 ? Math.max(0.02, gap / 2 + 0.03) : 0.3; if (gap < 0.25) continue;   // a slim reservation is paved right across
      const p0 = pt(s0, 0), p1 = pt(s1, 0), q0 = pt(s0, deep), q1 = pt(s1, deep), t = 0.27 + hashAt(p0[0], p0[1]) * 0.12;
      const ground = surf; stones.push({ a: p0, b: p1, qa: q0, qb: q1, ground, lay: () => {
      const V = (v, y) => [v[0], ground(v[0], v[1]) + y, v[1]], tri = (vs, n, f) => { for (const v of vs) { K.push(...v); KN.push(...n); KC.push(t * f * 1.03, t * f, t * f * 0.95); } };
      tri([V(p0, .17), V(q0, .17), V(p1, .17), V(p1, .17), V(q0, .17), V(q1, .17)], [0, 1, 0], 1.2);
      tri([V(p0, .06), V(p0, .17), V(p1, .06), V(p1, .06), V(p0, .17), V(p1, .17)], [-nx, 0, -nz], 0.85);
      tri([V(q0, -.2), V(q0, .17), V(q1, -.2), V(q1, -.2), V(q0, .17), V(q1, .17)], [nx, 0, nz], 0.8);
      if (k === 0 || open[k - 1]) tri([V(p0, -.02), V(q0, -.02), V(p0, .17), V(p0, .17), V(q0, -.02), V(q0, .17)], [-dx, 0, -dz], 0.8);
      if (k === m - 1 || open[k + 1]) tri([V(p1, -.02), V(p1, .17), V(q1, -.02), V(q1, -.02), V(p1, .17), V(q1, .17)], [dx, 0, dz], 0.8);
      const g0 = pt(s0, -0.32), g1 = pt(s1 + 0.02, -0.32), e1 = pt(s1 + 0.02, 0);
      for (const [v, u, w] of [[p0, s0, 0], [g0, s0, 1], [e1, s1 + .02, 0], [e1, s1 + .02, 0], [g0, s0, 1], [g1, s1 + .02, 1]]) { Gt.push(...V(v, 0.098)); GtU.push(u / 1.2, w); } } }); } } };
  // Kerbs are only laid where they add up to something: a few stones joined to nothing else are left out.
  const layKerbs = () => { const by = new Map(), key = (x, z) => Math.floor(x / 1.5) * 100003 + Math.floor(z / 1.5), up = stones.map((_, i) => i), top = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
    stones.forEach((s, i) => { for (const q of [s.a, s.b]) { for (let gx = -1; gx <= 1; gx++) for (let gz = -1; gz <= 1; gz++) for (const [j, o] of by.get(key(q[0] + gx * 1.5, q[1] + gz * 1.5)) || []) if (Math.hypot(o[0] - q[0], o[1] - q[1]) < 1.4) up[top(i)] = top(j); }
      for (const q of [s.a, s.b]) { const k = key(q[0], q[1]); let l = by.get(k); if (!l) by.set(k, l = []); l.push([i, q]); } });
    const long = new Map(); stones.forEach((s, i) => { const t = top(i); long.set(t, (long.get(t) || 0) + Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1])); });
    const laid = stones.filter((s, i) => long.get(top(i)) > 7), ends = []; for (const s of laid) s.lay();
    // the last stone of one street and the first of the next: a cut stone closes the corner between them
    for (const s of laid) for (const [e, q] of [[s.a, s.qa], [s.b, s.qb]]) { let joined = false; for (let gx = -1; gx <= 1 && !joined; gx++) for (let gz = -1; gz <= 1 && !joined; gz++) for (const [j, o] of by.get(key(e[0] + gx * 1.5, e[1] + gz * 1.5)) || []) if (stones[j] !== s && Math.hypot(o[0] - e[0], o[1] - e[1]) < 0.12) { joined = true; break; } if (!joined) ends.push({ s, e, q }); }
    const used = new Set(); for (const u of ends) { if (used.has(u)) continue; let best = null, bd = 2.4; for (const v of ends) { if (v === u || used.has(v) || v.s === u.s) continue; const d = Math.hypot(v.e[0] - u.e[0], v.e[1] - u.e[1]); if (d < bd && d > 0.12) { bd = d; best = v; } } if (!best) continue;
      const mx = (u.e[0] + best.e[0]) / 2, mz = (u.e[1] + best.e[1]) / 2, dx = (best.e[0] - u.e[0]) / bd, dz = (best.e[1] - u.e[1]) / bd; let nx = dz, nz = -dx; const back = (u.q[0] + best.q[0]) / 2 - mx, bk = (u.q[1] + best.q[1]) / 2 - mz; if (back * nx + bk * nz < 0) { nx = -nx; nz = -nz; }
      if ((u.q[0] - u.e[0]) * (best.q[0] - best.e[0]) + (u.q[1] - u.e[1]) * (best.q[1] - best.e[1]) < 0 || gGet(rGrid, mx, mz).some(r => { if (r[4] < 5) return false; const c = closestOnSeg(r[0], r[1], r[2], r[3], mx, mz); return Math.hypot(c[0] - mx, c[1] - mz) < r[4] / 2 - 0.5; })) continue;
      used.add(u); used.add(best); const f = u.s.ground, V = (v, y) => [v[0], f(v[0], v[1]) + y, v[1]], tri = (vs, n, c) => { for (const v of vs) { K.push(...v); KN.push(...n); KC.push(0.33 * c * 1.03, 0.33 * c, 0.33 * c * 0.95); } };
      let [A, B, C, D] = [u.e, best.e, best.q, u.q]; if ((B[0] - A[0]) * (D[1] - A[1]) - (B[1] - A[1]) * (D[0] - A[0]) > 0) [A, B, C, D] = [B, A, D, C];
      tri([V(A, .17), V(B, .17), V(D, .17), V(B, .17), V(C, .17), V(D, .17)], [0, 1, 0], 1.2); tri([V(A, -.02), V(B, -.02), V(A, .17), V(A, .17), V(B, -.02), V(B, .17)], [-nx, 0, -nz], 0.85); } };
  for (const r of list) { const p = r.p, hw = r.w / 2; surf = r.br ? (x, z) => profileH(r.br, x, z) : hAt;
    const mq = p[p.length >> 1], mq0 = p[(p.length >> 1) - 1] || mq, quad_ = r.w <= 7 && !r.br && Math.hypot(mq[0] + 212, mq[1] + 2576) < 52, inPark = r.w <= 6 && !r.br && gGet(gGrid, mq[0], mq[1]).some(g => pip(g.p, (mq[0] + mq0[0]) / 2, (mq[1] + mq0[1]) / 2));
    if (quad_) continue;   // the front quad at UCL is paved right across
    if (inPark && r.w > 3) { for (let i = 0; i < p.length - 1; i++) quad(Pp, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1], hw * 0.75, 0.06); for (const q of p) disc(Pp, q, hw * 0.75, 0.06); continue; }
    if (r.w <= 3) { if (!(inPark || gGet(gGrid, mq[0], mq[1]).some(g => pip(g.p, mq[0], mq[1])))) continue; for (let i = 0; i < p.length - 1; i++) quad(Pp, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1], 1.4, 0.06); for (const q of p) disc(Pp, q, 1.4, 0.06); continue; }   // park paths
    const lay = 0.085 + Math.min(r.w, 24) * 0.0006;
    for (let i = 0; i < p.length - 1; i++) { const l = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) || 1, from = Ac.length; quad(P, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1], hw, lay, U);
      for (let k = from, v = P.length - (Ac.length - from) / 2 * 3; k < Ac.length; k += 2, v += 3) if (crossing(P[v], P[v + 2], (p[i + 1][0] - p[i][0]) / l, (p[i + 1][1] - p[i][1]) / l)) Ac[k + 1] = 0; }
    for (const q of p) disc(P, q, hw, lay - 0.003, U);
    // yellow box junctions where two main roads cross
    if (r.w >= 9 && !r.br) for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
      for (const s of gGet(rGrid, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) { if (s[4] < 9 || s[4] > r.w) continue; const ex = s[2] - s[0], ez = s[3] - s[1], el = Math.hypot(ex, ez) || 1, cr = (dx * ez - dz * ex) / el; if (Math.abs(cr) < 0.8 || (s[4] === r.w && cr < 0)) continue;
        const t = ((s[0] - a[0]) * ez - (s[1] - a[1]) * ex) / (dx * ez - dz * ex), u = ((s[0] - a[0]) * dz - (s[1] - a[1]) * dx) / (dx * ez - dz * ex) / el; if (t < 0 || t >= l || u < 0 || u >= 1) continue;
        const cx = a[0] + dx * t, cz = a[1] + dz * t, A = s[4] / 2 - 0.7, B = hw - 0.7; if (boxes.some(q => Math.hypot(q[0] - cx, q[1] - cz) < 28) || hashAt(Math.round(cx), Math.round(cz)) < 0.35) continue; boxes.push([cx, cz]);
        const at = (u2, v) => [cx + dx * u2 - dz * v, cz + dz * u2 + dx * v], line = (u0, v0, u1, v1, w) => { const p0 = at(u0, v0), p1 = at(u1, v1); quad(Py, p0[0], p0[1], p1[0], p1[1], w, 0.127); };
        line(-A, -B, A, -B, 0.09); line(-A, B, A, B, 0.09); line(-A, -B, -A, B, 0.09); line(A, -B, A, B, 0.09);
        for (const m of [1, -1]) for (let c = -A - B + 1.1; c < A + B; c += 2.2) { const u0 = Math.max(-A, c - B), u1 = Math.min(A, c + B); if (u1 - u0 > 0.5) line(u0, (u0 - c) * m, u1, (u1 - c) * m, 0.055); } } }
    // lane dividers from real OSM lane counts where present; otherwise dashed centre lines on wide roads
    const laneN = r.lanes || 0, canLanes = laneN >= 2 && laneN <= 6 && !r.br && r.w >= laneN * 2.1;
    if (canLanes) {
      for (let li = 1; li < laneN; li++) {
        const off = -hw + 2 * hw * li / laneN;
        for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l, ox = -dz * off, oz = dx * off;
          for (let t = 2; t + 3 < l; t += 9) { const x = a[0] + dx * t + ox, z = a[1] + dz * t + oz; if (!crossing(x + dx * 1.5, z + dz * 1.5, dx, dz, true)) quad(Pw, x, z, x + dx * 3, z + dz * 3, 0.07, 0.115); } }
      }
    } else if (r.w >= 9) for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < .5) continue; const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l; for (let t = 2; t + 3 < l; t += 9) { const x = a[0] + dx * t, z = a[1] + dz * t; if (!crossing(x + dx * 1.5, z + dz * 1.5, dx, dz, true)) quad(Pw, x, z, x + dx * 3, z + dz * 3, 0.08, 0.115); } }
    if (r.w >= 7 && !r.br) { for (const s of [-1, 1]) { parkLine(p, s * (hw - 0.42)); parkLine(p, s * (hw - 0.6)); } }
    if (r.w >= 5 && !r.br) for (const s of [-1, 1]) kerb(p, s * hw, r.cutStart, r.cutEnd);
    // zebra crossings near the ends of long main-road segments
    if (r.zebra && r.w >= 9 && !r.br && p.length >= 2) { const a = p[0], b = p[1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > 25) { const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l, cx = a[0] + dx * 9, cz = a[1] + dz * 9;
      for (let k = -hw + 0.6; k < hw - 0.4; k += 1.0) { const x = cx + dz * k, z = cz - dx * k; quad(Z, x - dx * 1.6, z - dz * 1.6, x + dx * 1.6, z + dz * 1.6, 0.25, 0.115); } } }
    yield;
  }
  const mk = (arr, uv, mat, nrm, extra) => { if (!arr.length) return null;
    for (let i = 0; i < arr.length; i += 9) { const ux = arr[i + 3] - arr[i], uy = arr[i + 4] - arr[i + 1], uz = arr[i + 5] - arr[i + 2], vx = arr[i + 6] - arr[i], vy = arr[i + 7] - arr[i + 1], vz = arr[i + 8] - arr[i + 2];
      const dot = nrm ? (uy * vz - uz * vy) * nrm[i] + (uz * vx - ux * vz) * nrm[i + 1] + (ux * vy - uy * vx) * nrm[i + 2] : uz * vx - ux * vz; if (dot >= 0) continue;
      const swap = (a, w) => { const o = i / 9 * 3 * w; for (let k = 0; k < w; k++) { const t = a[o + w + k]; a[o + w + k] = a[o + 2 * w + k]; a[o + 2 * w + k] = t; } };
      swap(arr, 3); if (nrm) swap(nrm, 3); if (uv) swap(uv, 2); if (extra) swap(extra, 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); if (nrm) g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); else { const n = new Float32Array(arr.length); for (let i = 1; i < n.length; i += 3) n[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); }
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; scene.add(m); out.push(m); return m; };
  layKerbs(); surf = hAt; junctionHoles(list, (x, z) => quad(P, x - 0.75, z, x + 0.75, z, 0.75, 0.088, U));
  mk(Pp, null, mats.path); const rd = mk(P, U, mats.road, null, Ac); if (rd) rd.geometry.setAttribute('aAcross', new THREE.Float32BufferAttribute(Ac, 2)); mk(Gt, GtU, mats.gutter); for (const [a, m] of [[Pw, mats.white], [Z, mats.white], [Py, mats.yellow]]) { while (a.out.length < a.length / 3 * 2) a.out.push(0, 0); const g = mk(a, null, m, null, a.out); if (g) { g.geometry.setAttribute('aOut', new THREE.Float32BufferAttribute(a.out, 2)); } } const k = mk(K, null, mats.kerb, KN); if (k) { k.castShadow = true; k.geometry.setAttribute('color', new THREE.Float32BufferAttribute(KC, 3)); }
  return out;
  }
  function buildCell(list) { const it = buildCellGen(list); let r; do { r = it.next(); } while (!r.done); return r.value; }
  // long ways are split into <=110 m drawing chunks so every stretch streams in on its own instead of waiting for the way's midpoint
  const drawRoads = [], boundary = data.c ? data.c.half : 3000;
  const extendEnd = (pts, atStart) => {
    const ex = atStart ? pts[0] : pts[pts.length - 1];
    if (Math.max(Math.abs(ex[0]), Math.abs(ex[1])) < boundary - 8) return pts;
    const pv = atStart ? pts[1] : pts[pts.length - 2], dx = ex[0] - pv[0], dz = ex[1] - pv[1], l = Math.hypot(dx, dz); if (l < 0.1) return pts;
    const out = pts.slice();
    for (const d of [30, 70, 120, 180, 250, 330, 420]) { const q = [ex[0] + dx / l * d, ex[1] + dz / l * d]; atStart ? out.unshift(q) : out.push(q); }
    return out;
  };
  for (const r of roads) {
    const p = r.p, z0 = p.length > 1 && Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) > 25;
    const chunks = []; let cur = [p[0]], curLen = 0, cutStart = false;
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 1e-6) continue;
      let pos = 0;
      while (pos < l - 1e-9) {
        const step = Math.min(110 - curLen, l - pos), t = (pos + step) / l;
        const ep = t >= 1 - 1e-9 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        cur.push(ep); curLen += step; pos += step;
        const last = i === p.length - 2 && pos >= l - 1e-9;
        if (curLen >= 109.999 || last) { chunks.push({ p: cur.slice(), cs: cutStart, ce: !last }); cur = [ep]; curLen = 0; cutStart = true; }
      }
    }
    if (!chunks.length) chunks.push({ p: p.slice(), cs: false, ce: false });
    chunks.forEach((c, idx) => {
      let pts = c.p.slice(); if (idx === 0) pts = extendEnd(pts, true); if (idx === chunks.length - 1) pts = extendEnd(pts, false);
      const nbr = r.br ? pts.map(q => [q[0], q[1], profileH(r.br, q[0], q[1])]) : null;
      drawRoads.push({ p: pts, w: r.w, ow: r.ow, lanes: r.lanes || 0, br: nbr, cutStart: c.cs, cutEnd: c.ce, zebra: !mappedCrossingsOn && idx === 0 && z0 });
    });
  }
  for (const c of cellMap(drawRoads, r => r.p[r.p.length >> 1], 300)) { addLazy(c.x, c.z, 150, 520, null); const l = lazy[lazy.length - 1]; l.gen = () => buildCellGen(c.list); }
})();


// ---------- tunnel portals: real mouths where surface roads enter London's underpasses ----------
const tunnelPortals = [];
(function buildTunnels() {
  const R = data.rt || []; if (!R.length) return;
  const segDist = (px, pz, s) => { const q = closestOnSeg(s[0], s[1], s[2], s[3], px, pz); return Math.hypot(px - q[0], pz - q[1]); };
  // is there a surface road next to this tunnel endpoint?
  const atRoad = (x, z) => { for (const s of gGet(rGrid, x, z)) if (Math.hypot(s[0] - x, s[1] - z) < 16 || Math.hypot(s[2] - x, s[3] - z) < 16 || segDist(x, z, s) < 15) return true; return false; };
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xb4ae9f, roughness: 0.9 }), trimMat = new THREE.MeshStandardMaterial({ color: 0x9e988a, roughness: 0.85 });
  const asphaltMat = new THREE.MeshStandardMaterial({ color: 0x222426, roughness: 0.95 }), wallMat = new THREE.MeshStandardMaterial({ color: 0x4a4b48, roughness: 0.95, side: THREE.DoubleSide });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1c1d1f, roughness: 0.95, side: THREE.DoubleSide }), blackMat = new THREE.MeshBasicMaterial({ color: 0x030405 }), lightMat = new THREE.MeshBasicMaterial({ color: 0xffefc0 });
  const signCache = new Map();
  const signMat = txt => { let m = signCache.get(txt); if (m) return m; const c = document.createElement('canvas'); c.width = 512; c.height = 96; const g = c.getContext('2d'); g.fillStyle = '#14181d'; g.fillRect(0, 0, 512, 96); g.strokeStyle = '#d7d2c4'; g.lineWidth = 4; g.strokeRect(5, 5, 502, 86); g.fillStyle = '#f2efe6'; g.font = '700 46px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 256, 51, 462);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; m = new THREE.MeshBasicMaterial({ map: t, fog: false }); signCache.set(txt, m); return m; };
  const placed = [];
  for (const [line, w, name, kind, layer] of R) {
    if (!line || line.length < 2) continue;
    let L = 0; for (let i = 0; i < line.length - 1; i++) L += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
    const neg = String(layer == null ? '' : layer).startsWith('-');
    const show = (name && L >= 34 && neg) || (!name && L >= 95 && neg);
    if (!show) continue;
    const ends = [[line[0], line[1]], [line[line.length - 1], line[line.length - 2]]];
    for (const [q, nxt] of ends) {
      if (!atRoad(q[0], q[1])) continue;
      const nmKey = name || ''; if (placed.some(p => p.n === nmKey && Math.hypot(p.x - q[0], p.z - q[1]) < 30)) continue; placed.push({ n: nmKey, x: q[0], z: q[1] });
      let dx = nxt[0] - q[0], dz = nxt[1] - q[1]; const dl = Math.hypot(dx, dz); if (dl < 0.2) continue; dx /= dl; dz /= dl;
      const ry = Math.atan2(-dx, -dz);   // local -z points into the tunnel
      const base = hAt(q[0], q[1]);
      const g = new THREE.Group(); g.position.set(q[0], base, q[1]); g.rotation.y = ry; scene.add(g);
      const wo = w + 0.8, hw = wo / 2, topY = Math.max(4.4, 4.2 + w * 0.03), crown = topY + 1.0, W = wo + 3.0, H = crown + 1.0;
      // portal facade: stone wall with the tunnel opening cut out
      const shp = new THREE.Shape([new THREE.Vector2(-W / 2, 0), new THREE.Vector2(W / 2, 0), new THREE.Vector2(W / 2, H), new THREE.Vector2(-W / 2, H)]);
      const hole = new THREE.Path(); hole.moveTo(-hw, 0.02); hole.lineTo(hw, 0.02); hole.lineTo(hw, topY); hole.lineTo(hw - 1.1, crown); hole.lineTo(-hw + 1.1, crown); hole.lineTo(-hw, topY); hole.closePath(); shp.holes.push(hole);
      const facade = new THREE.Mesh(new THREE.ExtrudeGeometry(shp, { depth: 0.9, bevelEnabled: false }), stoneMat); facade.position.z = -0.35; facade.castShadow = true; facade.receiveShadow = true; g.add(facade);
      // cornice and plinth band
      const corn = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 0.42, 1.35), trimMat); corn.position.set(0, H + 0.16, 0.05); corn.castShadow = true; g.add(corn);
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, 0.55, 1.2), trimMat); plinth.position.set(0, 0.275, 0.08); g.add(plinth);
      // wing walls splayed out on both sides of the mouth
      for (const s of [-1, 1]) { const wing = new THREE.Mesh(new THREE.BoxGeometry(0.55, 2.35, 4.2), stoneMat); wing.position.set(s * (W / 2 + 1.35), 1.15, 1.2); wing.rotation.y = -s * 0.48; wing.castShadow = true; wing.receiveShadow = true; g.add(wing); }
      // covered continuation: road, walls, ceiling, far dark cap
      const depth = Math.min(34, Math.max(16, L * 0.95));
      const roadP = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.1, depth), asphaltMat); roadP.rotation.x = -PI / 2; roadP.position.set(0, 0.085, -depth / 2 - 0.3); roadP.receiveShadow = true; g.add(roadP);
      const lineP = new THREE.Mesh(new THREE.PlaneGeometry(0.14, depth * 0.86), new THREE.MeshBasicMaterial({ color: 0xd9d4c5 })); lineP.rotation.x = -PI / 2; lineP.position.set(0, 0.092, -depth / 2 - 0.3); g.add(lineP);
      for (const s of [-1, 1]) { const wall = new THREE.Mesh(new THREE.PlaneGeometry(depth, topY), wallMat); wall.rotation.y = s * PI / 2; wall.position.set(s * hw, topY / 2, -depth / 2 - 0.3); g.add(wall); }
      const ceil = new THREE.Mesh(new THREE.PlaneGeometry(wo, depth), darkMat); ceil.rotation.x = PI / 2; ceil.position.set(0, topY, -depth / 2 - 0.3); g.add(ceil);
      const cap = new THREE.Mesh(new THREE.PlaneGeometry(wo, topY), blackMat); cap.position.set(0, topY / 2, -depth - 0.3); g.add(cap);
      for (let z = 2.2; z < depth - 1; z += 5.2) { const lamp = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(2.0, w * 0.2), 0.28), lightMat); lamp.rotation.x = PI / 2; lamp.position.set(0, topY - 0.025, -z - 0.3); g.add(lamp); }
      if (name) { const sg = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(wo * 0.8, 8.4), Math.min(wo * 0.8, 8.4) * 96 / 512), signMat(name)); sg.position.set(0, (crown + H) / 2, 0.565); g.add(sg); }
      // solid piers so you cannot walk through the portal walls
      for (const s of [-1, 1]) { const lx = s * (hw + 0.85), wx = q[0] + lx * Math.cos(ry), wz = q[1] - lx * Math.sin(ry); gAdd(tGrid, wx - 1.2, wz - 1.2, wx + 1.2, wz + 1.2, [wx, wz, 0.9]); }
      tunnelPortals.push({ x: Math.round(q[0]), z: Math.round(q[1]), name: name || '' });
    }
  }
})();

await breathe(66, 'Planting trees');
// ---------- trees (at LiDAR-measured positions), lamps, red phone and post boxes ----------
const lampHeadMat = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xffd38a, emissiveIntensity: 0, roughness: 0.4 });
const treeChunks = [];
// warm pools of lamplight on the ground after dark
const poolMat = new THREE.MeshBasicMaterial({ color: 0xffb35c, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: true, visible: false });
{ const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); for (const [t, a] of [[0, 0.85], [0.18, 0.6], [0.42, 0.24], [0.7, 0.07], [1, 0]]) gr.addColorStop(t, `rgba(255,255,255,${a})`); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); poolMat.map = new THREE.CanvasTexture(c); }
await (async function buildStreet() {
  const pts = [];
  for (const [x, z, h, kind = 0, recorded] of (data.t || [])) if (!buildingAt(x, z) && !inWaterRaw(x, z) && !onRoad(x, z, 0.2)) {
    let s = clamp(h / 12, recorded ? 0.42 : 0.55, 1.5);
    for (let k = 0; k < 8; k++) if (buildingAt(x + Math.cos(k / 8 * TAU) * 3.6 * s, z + Math.sin(k / 8 * TAU) * 3.6 * s)) { s *= 0.78; break; }
    pts.push([x, z, s, kind]); gAdd(tGrid, x - 1.7, z - 1.7, x + 1.7, z + 1.7, [x, z, 0.32 * s]);
  }
  const dm = new THREE.Object3D(), c = new THREE.Color();
  // four shapes of tree: close by, a forked trunk and hundreds of leaf cards; far off, a few big clusters
  const crown = (() => { const parts = [[0, 6.6, 0, 3.4], [1.9, 5.8, 0.8, 2.5], [-1.6, 6.0, -1.0, 2.6]].map(([x, y, z, r]) => new THREE.IcosahedronGeometry(r, 1).translate(x, y, z));
    const pos = [], nrm = []; for (const g of parts) { const n = g.index ? g.toNonIndexed() : g; pos.push(...n.attributes.position.array); nrm.push(...n.attributes.normal.array); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); return g; })();
  const stretch = (g, u, v) => { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v); };
  // plane or maple, tall broadleaf, small round tree, narrow light tree
  const SHAPES = [
    { lobes: [[0, 6.9, 0, 2.9], [2.1, 5.9, 0.9, 2.0], [-1.9, 6.1, -1.1, 2.1], [0.4, 5.4, -2.0, 1.7], [-0.9, 5.5, 1.9, 1.7], [0.3, 8.7, 0.3, 1.8]], cy: 5.6, ty: 1, card: 1, leaf: 0, bark: [0.28, 0.245, 0.17], hue: [0.23, 0.05, 0.32, 0.36] },
    { lobes: [[0, 6.5, 0, 2.5], [1.1, 4.9, 0.6, 1.8], [-1.2, 5.2, -0.7, 1.9], [0.2, 8.4, 0.1, 2.1], [0.7, 6.9, -1.2, 1.6], [-0.2, 10.0, 0.2, 1.3]], cy: 6.0, ty: 1.08, card: 1, leaf: 1, bark: [0.13, 0.105, 0.075], hue: [0.24, 0.045, 0.34, 0.33] },
    { lobes: [[0, 4.5, 0, 2.3], [1.8, 4.0, 0.6, 1.7], [-1.7, 4.1, -0.8, 1.8], [0.3, 3.9, -1.8, 1.4], [-0.5, 3.9, 1.7, 1.4], [0.2, 5.8, 0.1, 1.6]], cy: 3.6, ty: 0.66, card: 0.9, leaf: 2, bark: [0.13, 0.075, 0.055], hue: [0.22, 0.055, 0.30, 0.35] },
    { lobes: [[0, 6.2, 0, 1.7], [0.5, 4.7, 0.3, 1.25], [-0.4, 7.7, -0.2, 1.45], [0.2, 9.2, 0.1, 1.1], [-0.6, 5.4, -0.5, 1.15], [0.2, 10.4, 0, 0.75]], cy: 5.8, ty: 1.15, girth: 0.62, card: 0.8, leaf: 2, bark: [0.32, 0.31, 0.27], hue: [0.22, 0.045, 0.36, 0.38] }];
  const LEAF_SHADER = sh => { Object.assign(sh.uniforms, { uNight: facadeUniforms.uNight });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTreeP; varying vec3 vTreeN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTreeP = position; vTreeN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; varying vec3 vTreeP; varying vec3 vTreeN;')
      .replace('#include <color_fragment>', `#include <color_fragment>
{ // Sunlit 3-step Illustrated London foliage shading over dense scalloped leaf clusters
  float v = clamp(smoothstep(-0.45, 0.88, vTreeN.y), 0.0, 1.0);
  vec3 band = mix(mix(vec3(0.70, 0.82, 0.78), vec3(1.0, 1.05, 0.95), smoothstep(0.12, 0.56, v)), vec3(1.24, 1.22, 0.98), smoothstep(0.52, 0.92, v));
  diffuseColor.rgb *= band; }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += mix(diffuseColor.rgb * 0.12, vec3(0.016, 0.025, 0.034), uNight);'); };
  // Hand-painted dense gouache leaf-sprig cluster texture (bright sage-cream for clean tinting, solid scalloped mass)
  const leafClusterTex = (() => {
    const S = 512, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
    // a plane leaf: five pointed lobes on rounded shoulders
    const drawLeaf = (cx, cy, r, ang, col) => {
      g.save(); g.translate(cx, cy); g.rotate(ang); g.fillStyle = col; g.beginPath();
      for (let i = 0; i <= 5; i++) { const a = (i / 5) * TAU, b = a - TAU / 10; if (!i) g.moveTo(Math.cos(a) * r, Math.sin(a) * r); else g.quadraticCurveTo(Math.cos(b) * r * 0.62, Math.sin(b) * r * 0.62, Math.cos(a) * r, Math.sin(a) * r); }
      g.closePath(); g.fill(); g.restore();
    };
    // a shaded solid heart, so mipmaps never bleed hollow gaps, under layers of leaves that get lighter as they come forward
    g.fillStyle = '#93ad83'; g.beginPath(); for (let i = 0; i < 40; i++) { const a = i / 40 * TAU, d = 150 + rand() * 34; g[i ? 'lineTo' : 'moveTo'](256 + Math.cos(a) * d, 256 + Math.sin(a) * d); } g.closePath(); g.fill();
    const layers = [['#8ca67d', '#98b388'], ['#a5bf92', '#adc698'], ['#b9d1a2', '#c3d9a9'], ['#cfe2b4', '#d8e8bb']];
    layers.forEach((cols, l) => { for (let i = 0; i < 210 - l * 40; i++) { const a = rand() * TAU, d = Math.sqrt(rand()) * (228 - l * 14); drawLeaf(256 + Math.cos(a) * d, 256 + Math.sin(a) * d, 13 + rand() * 9, rand() * TAU, cols[i % 2]); } });
    const im = g.getImageData(0, 0, S, S), px = im.data; for (let i = 0; i < px.length; i += 4) if (px[i + 3] < 250) { px[i] = 172; px[i + 1] = 196; px[i + 2] = 150; }
    const t = new THREE.DataTexture(new Uint8Array(px.buffer), S, S); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;   // leaf colour carries on under the clear parts, so the edges do not turn black
  })();
  // Subtle vertical fibrous London-plane bark (zero giraffe spots)
  const planeBarkTex = canvasTex(128, (g, S) => {
    g.fillStyle = '#736c62'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 64; i++) {
      const x = rand() * S, w = 2 + rand() * 5;
      g.fillStyle = ['#625c53', '#81796c', '#5b564e', '#8b8374'][i % 4];
      g.globalAlpha = 0.45 + rand() * 0.35;
      g.fillRect(x, 0, w, S);
    }
    g.globalAlpha = 0.22;
    for (let i = 0; i < 18; i++) {
      g.fillStyle = '#999283';
      g.beginPath(); g.ellipse(rand() * S, rand() * S, 4 + rand() * 7, 16 + rand() * 28, 0, 0, TAU); g.fill();
    }
    g.globalAlpha = 1;
  }, 1);
  planeBarkTex.wrapS = planeBarkTex.wrapT = THREE.RepeatWrapping; planeBarkTex.repeat.set(1, 2);
  const KINDS = SHAPES.map(({ lobes: LOBES, cy, ty, girth = 1, card, leaf, bark, hue }) => {
    const leafMat = new THREE.MeshStandardMaterial({ map: leafClusterTex, alphaTest: 0.46, side: THREE.DoubleSide, vertexColors: true, roughness: 0.90, metalness: 0.0, envMapIntensity: 0.18 });
    leafMat.onBeforeCompile = LEAF_SHADER;
    const barkMat = new THREE.MeshStandardMaterial({ map: planeBarkTex, color: new THREE.Color().setRGB(...bark).lerp(new THREE.Color(0xd2cab8), 0.76), roughness: 0.94, metalness: 0.0 });
    barkMat.onBeforeCompile = sh => { sh.uniforms.uNight = facadeUniforms.uNight; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * mix(0.08, 0.18, uNight);'); };
    // Layered curved leaf-sprig cluster crowns with bent outward spherical normals (~5x FEWER triangles than pass 31!)
    const buildCrown = (detail) => {
      const P = [], N = [], U = [], C = [], v = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Quaternion(), eu = new THREE.Euler();
      const baseTop = new THREE.Color(0xf8fae9), baseBot = new THREE.Color(0x9ab492), colTmp = new THREE.Color();
      const addCard = (cx, cy2, cz, size, rx, ry, rz) => {
        eu.set(rx, ry, rz); q.setFromEuler(eu);
        const seg = detail > 0 ? 2 : 1;
        const g0 = new THREE.PlaneGeometry(size, size, seg, seg);
        const gp = g0.attributes.position, gu = g0.attributes.uv;
        for (let i = 0; i < gp.count; i++) {
          const lx = gp.getX(i), ly = gp.getY(i);
          const bend = -0.26 * size * ((lx * lx + ly * ly) / (size * size * 0.5 + 1e-4));
          gp.setZ(i, bend);
        }
        const nn = g0.toNonIndexed(), np = nn.attributes.position, nu = nn.attributes.uv;
        for (let i = 0; i < np.count; i++) {
          v.fromBufferAttribute(np, i).applyQuaternion(q);
          const wx = v.x + cx, wy = v.y + cy2, wz = v.z + cz;
          P.push(wx, wy, wz);
          U.push(nu.getX(i), nu.getY(i));
          n.set(wx, (wy - cy) * 1.25, wz).normalize();
          N.push(n.x, n.y, n.z);
          const ht = clamp((wy - (cy - 2.6)) / 6.2, 0, 1);
          colTmp.copy(baseBot).lerp(baseTop, ht * ht * (3 - 2 * ht));
          C.push(colTmp.r, colTmp.g, colTmp.b);
        }
        g0.dispose(); nn.dispose();
      };
      const angles = detail > 0
        ? [[0, 0, 0], [0.55, 0.72, 0.2], [-0.48, 1.48, -0.18], [0.35, 2.25, 0.42], [-0.52, 3.05, 0.15], [1.18, 0.4, 0.25], [1.05, 1.95, -0.35]]
        : [[0, 0, 0], [0.45, 1.05, 0.2], [1.22, 0.5, -0.15]];
      for (const [lx, ly, lz, R] of LOBES) {
        const s = R * (detail > 0 ? 1.56 : 1.78);
        for (const [rx, ry, rz] of angles) {
          const jx = Math.sin(ry * 2.1 + lx) * R * 0.18, jy = Math.cos(rx * 1.9 + ly) * R * 0.14, jz = Math.sin(ry * 1.5 + lz) * R * 0.18;
          addCard(lx + jx, ly + jy, lz + jz, s * (0.86 + 0.16 * Math.sin(rx * 3 + ry)), rx, ry + lx * 0.4, rz);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
      g.userData.keep = true;
      return g;
    };
    const leafCrown = buildCrown(1);
    const trunk = new THREE.CylinderGeometry(0.15 * girth, 0.22 * girth, 5 * ty, 7).translate(0, 2.5 * ty, 0); stretch(trunk, 1, 5 * ty / 1.5);
    const limbs = (() => { const P = [], N = [], U = [], up = new THREE.Vector3(0, 1, 0);
      const limb = (a, b, r0, r1) => { r0 *= 0.72 * girth; r1 *= 0.72 * girth; const A3 = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A3), len = d.length(); const g = new THREE.CylinderGeometry(r1, r0, len, 8, 1, true); stretch(g, Math.max(1, Math.round(r0 * 4)), len / 1.5); g.translate(0, len / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, d.normalize())); g.translate(...a); const n = g.index ? g.toNonIndexed() : g; P.push(...n.attributes.position.array); N.push(...n.attributes.normal.array); U.push(...n.attributes.uv.array); };
      limb([0, 0, 0], [0, 0.35, 0], 0.46, 0.31); limb([0, 0.35, 0], [0.05, 3.3 * ty, 0], 0.31, 0.24); limb([0.05, 3.3 * ty, 0], [0, 6.4 * ty, 0.1], 0.23, 0.12); limb([0, 6.4 * ty, 0.1], [0.3, 8.6 * ty, 0.2], 0.12, 0.04);
      for (const [x, y, z] of LOBES.slice(1, 5)) { const mid = [x * 0.45, y - 1.35, z * 0.45]; limb([0.03, (3.1 + hashAt(x, z) * 0.9) * ty, 0], mid, 0.15, 0.1); limb(mid, [x, y + 0.2, z], 0.1, 0.03); limb(mid, [x * 0.7 - z * 0.4, y + 0.5, z * 0.7 + x * 0.4], 0.06, 0.02); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); return g; })();
    const farCrown = buildCrown(0);
    const leafShade = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafClusterTex, alphaTest: 0.46 });
    const farLeafMat = leafMat;
    return { leafCrown, limbs, farCrown, trunk, leafMat, farLeafMat, leafShade, barkMat, hue };
  });
  const fallGeo = new THREE.PlaneGeometry(0.17, 0.17).rotateX(-PI / 2); fallGeo.userData.keep = true;
  const oneLeaf = canvasTex(64, (g) => { g.translate(32, 34); g.fillStyle = '#e8d9a8'; g.beginPath(); [[0, -30], [8, -17], [20, -20], [18, -6], [30, -2], [17, 6], [21, 20], [4, 13], [0, 28], [-4, 13], [-21, 20], [-17, 6], [-30, -2], [-18, -6], [-20, -20], [-8, -17]].forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p[0], p[1])); g.fill(); g.strokeStyle = 'rgba(110,80,35,0.7)'; g.lineWidth = 1.5; for (const p of [[0, -26], [24, -3], [-24, -3], [17, 16], [-17, 16]]) { g.beginPath(); g.moveTo(0, 6); g.lineTo(p[0], p[1]); g.stroke(); } }, 1);
  const fallMat = new THREE.MeshStandardMaterial({ map: oneLeaf, alphaTest: 0.5, roughness: 0.9, side: THREE.DoubleSide });
  // Trees are batched in 210 m super-cells, not 70 m: a whole park's trees become one draw per species instead of
  // a dozen tiny ones. Near detail and far proxies share the cell, so swaps stay aligned when the player moves.
  const pitGeo = new THREE.RingGeometry(0.24, 0.78, 8).rotateX(-PI / 2), pitMat = new THREE.MeshStandardMaterial({ color: 0x2c2e2b, roughness: 0.94, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const greenGrid = new Map(); for (const gp of data.g) { const bb = bbox(gp); gAdd(greenGrid, bb[0], bb[1], bb[2], bb[3], gp); }
  const TREE_CELL = 210;
  const chunks = new Map(); for (const q of pts) { const k = Math.floor(q[0] / TREE_CELL) + '_' + Math.floor(q[1] / TREE_CELL); let a = chunks.get(k); if (!a) chunks.set(k, a = []); a.push(q); }
  for (const mine of chunks.values()) {
    await breathe(70, 'Planting trees');
    let sx = 0, sz = 0; for (const [x, z] of mine) { sx += x; sz += z; } sx /= mine.length; sz /= mine.length;
    const byKind = KINDS.map((K, k) => [K, mine.filter(q => q[3] === k)]).filter(g => g[1].length);
    const paint = (q, K, lift) => c.setHSL(K.hue[0] + hashAt(q[0], q[1]) * K.hue[1], K.hue[2] - lift * 0.08, K.hue[3] + hashAt(q[1], q[0]) * 0.11);
    addLazy(sx, sz, 0, VIEW(105, 160), () => {
      const near = [];
      for (const [K, list] of byKind) {
        const Lf = new THREE.InstancedMesh(K.leafCrown, K.leafMat, list.length), Lm = new THREE.InstancedMesh(K.limbs, K.barkMat, list.length);
        list.forEach((q, i) => { treeMatrix(q); Lf.setMatrixAt(i, dm.matrix); Lm.setMatrixAt(i, dm.matrix); Lf.setColorAt(i, paint(q, K, 0)); });
        for (const m of [Lf, Lm]) { m.castShadow = m.receiveShadow = true; m.computeBoundingSphere(); m.userData.shared = true; scene.add(m); near.push(m); }
        Lf.customDepthMaterial = K.leafShade;
      }
      const per = 90, Ll = new THREE.InstancedMesh(fallGeo, fallMat, mine.length * per);
      mine.forEach(([x, z, s], i) => { for (let k = 0; k < per; k++) { const a = hashAt(x + k, z) * TAU, d = 0.25 + hashAt(z + k * 1.7, x) ** 1.3 * 4.6 * s, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d, hid = buildingAt(px, pz) || onRoad(px, pz, -0.1);
        dm.position.set(px, hid ? -50 : hAt(px, pz) + 0.018 + hashAt(px, pz) * 0.012, pz); dm.rotation.set((hashAt(k, x) - 0.5) * 0.3, hashAt(k, z) * TAU, (hashAt(z, k) - 0.5) * 0.3); dm.scale.setScalar(0.55 + hashAt(pz, px) * 0.8); dm.updateMatrix(); Ll.setMatrixAt(i * per + k, dm.matrix); c.setHSL(0.065 + hashAt(px, k) * 0.1, 0.55, 0.3 + hashAt(pz, k) * 0.22); Ll.setColorAt(i * per + k, c); } });
      dm.scale.set(1, 1, 1); Ll.receiveShadow = true; Ll.computeBoundingSphere(); Ll.userData.shared = true; scene.add(Ll);
      return [...near, Ll];
    });
    const near = lazy[lazy.length - 1]; near.slack = 40;
    // Far trees use one shared far-crown/trunk geometry per super-cell with per-instance species colour; near trees
    // keep their four distinct species. Cuts distant tree draw calls from 8 per cell to 2.
    { const K0 = KINDS[0], Cr = new THREE.InstancedMesh(K0.farCrown, K0.farLeafMat, mine.length), Tr = new THREE.InstancedMesh(K0.trunk, K0.barkMat, mine.length);
      mine.forEach((q, i) => { treeMatrix(q); Cr.setMatrixAt(i, dm.matrix); Tr.setMatrixAt(i, dm.matrix); Cr.setColorAt(i, paint(q, KINDS[q[3]], 1)); });
      Cr.castShadow = Tr.castShadow = true; Cr.receiveShadow = true; Cr.computeBoundingSphere(); Tr.computeBoundingSphere(); scene.add(Cr, Tr); treeChunks.push(Cr, Tr);
      culls.push({ o: Cr, x: sx, z: sz, range: 900, near }, { o: Tr, x: sx, z: sz, range: 500, near }); }
    // Subtle dark cast-iron/soil tree-pit ring on street trees (skip park lawns)
    { const streetTrees = mine.filter(q => !gGet(greenGrid, q[0], q[1]).some(gp => pip(gp, q[0], q[1])));
      if (streetTrees.length) {
        const Pm = new THREE.InstancedMesh(pitGeo, pitMat, streetTrees.length);
        streetTrees.forEach(([x, z, s], i) => { dm.position.set(x, hAt(x, z) + 0.035, z); dm.rotation.set(0, 0, 0); dm.scale.setScalar(Math.max(0.75, Math.min(1.2, s))); dm.updateMatrix(); Pm.setMatrixAt(i, dm.matrix); });
        dm.scale.set(1, 1, 1); Pm.receiveShadow = true; Pm.computeBoundingSphere(); scene.add(Pm); culls.push({ o: Pm, x: sx, z: sz, range: 140 });
      } }
  }
  function treeMatrix([x, z, s]) { const h = hashAt(x * 0.13, z * 0.17); dm.position.set(x, hAt(x, z) - 0.15, z); dm.rotation.set(0, h * TAU, 0); dm.scale.set(s, s * (0.9 + hashAt(z, x) * 0.25), s); dm.updateMatrix(); }
  await breathe(74, 'Furnishing streets');
  // Victorian lamp posts along main roads; phone boxes and post boxes on the pavement now and then
  const lamps = [], boxes = [], posts = [];
  for (const r of roads) { if (r.w < 7) continue; const p = r.p, hw = r.w / 2; let lacc = rand() * 28, bacc = rand() * 200, side = 1;
    for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 1) continue; const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
      for (let s = 0; s < l; s++) { const ok = (x, z) => !buildingAt(x, z) && !inWaterRaw(x, z) && !onRoad(x, z, -0.2);
        if (++lacc > 28 && r.w >= 9) { lacc = 0; side = -side; const x = a[0] + dx * s + dz * side * (hw + 0.8), z = a[1] + dz * s - dx * side * (hw + 0.8); if (ok(x, z)) lamps.push([x, z]); }
        if (++bacc > 230) { bacc = rand() * 60; const sd = rand() < 0.5 ? -1 : 1, x = a[0] + dx * s + dz * sd * (hw + 1.6), z = a[1] + dz * s - dx * sd * (hw + 1.6); if (ok(x, z)) (rand() < 0.5 ? boxes : posts).push([x, z, Math.atan2(dx, dz)]); } } } }
  const X = data.x || {};
  // the map often marks a stop or a post on the carriageway itself: move such pieces to the kerb, or leave them out
  const kerbside = (q, spare = 0.35) => { for (let n = 0; n < 4; n++) { const [d, cx, cz] = roadGap(q[0], q[1]); if (d >= spare) return true; const dx = q[0] - cx, dz = q[1] - cz, l = Math.hypot(dx, dz); if (l < 0.15) { q[0] += 0.4; q[1] += 0.4; continue; } const out = l + (spare + 0.3 - d); q[0] = cx + dx / l * out; q[1] = cz + dz / l * out; } return roadGap(q[0], q[1])[0] >= spare; };
  for (const k of ['lamp', 'bus', 'bench', 'bin']) if (X[k]) X[k] = X[k].filter(q => kerbside(q));
  if (X.bollard) X.bollard = X.bollard.filter(q => roadGap(q[0], q[1])[0] >= 0.15);
  for (let i = lamps.length - 1; i >= 0; i--) if (!kerbside(lamps[i])) lamps.splice(i, 1);
  for (const [x, z] of (X.lamp || [])) if (!buildingAt(x, z) && !inWaterRaw(x, z) && !lamps.some(q => Math.abs(q[0] - x) < 6 && Math.abs(q[1] - z) < 6)) lamps.push([x, z]);
  for (const q of lamps) allLampPts.push([q[0], hAt(q[0], q[1]) + 5.2, q[1]]);
  // Single-draw-call additive volumetric streetlamp halo sprites across London during night & rain
  const haloPts = new Float32Array(allLampPts.length * 3);
  for (let i = 0; i < allLampPts.length; i++) { haloPts[i * 3] = allLampPts[i][0]; haloPts[i * 3 + 1] = allLampPts[i][1]; haloPts[i * 3 + 2] = allLampPts[i][2]; }
  const hGeo = new THREE.BufferGeometry(); hGeo.setAttribute('position', new THREE.BufferAttribute(haloPts, 3));
  const hCan = document.createElement('canvas'); hCan.width = hCan.height = 64; const hg = hCan.getContext('2d');
  const hgr = hg.createRadialGradient(32, 32, 1, 32, 32, 31); hgr.addColorStop(0, 'rgba(255,235,190,0.95)'); hgr.addColorStop(0.28, 'rgba(255,190,95,0.42)'); hgr.addColorStop(0.65, 'rgba(255,150,55,0.10)'); hgr.addColorStop(1, 'rgba(255,120,30,0)');
  hg.fillStyle = hgr; hg.fillRect(0, 0, 64, 64);
  const lampHaloMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: new THREE.CanvasTexture(hCan) }, uAmt: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'varying float vFade; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); float d = -mv.z; vFade = smoothstep(5.0, 16.0, d); gl_PointSize = clamp(1550.0 / max(1.0, d), 0.0, 68.0); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform sampler2D uMap; uniform float uAmt; varying float vFade; void main(){ vec4 t = texture2D(uMap, gl_PointCoord); float a = uAmt * vFade; gl_FragColor = vec4(t.rgb * a, t.a * a); }'
  });
  const lampHalos = new THREE.Points(hGeo, lampHaloMat); lampHalos.frustumCulled = false; lampHalos.visible = false; scene.add(lampHalos);
  window.__lampHalos = { mesh: lampHalos, mat: lampHaloMat };
  const iron = new THREE.MeshStandardMaterial({ color: 0x262b30, roughness: 0.36, metalness: 0.58 });
  const mkInst = (geo, mat, list, fn, shadow = true, range = 420) => { for (const c of cellMap(list, q => Array.isArray(q[0]) ? q[0] : q, 500)) { const im = new THREE.InstancedMesh(geo, mat, c.list.length); c.list.forEach((q, i) => { fn(q); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); if (q.prop) q.prop.sims.push([im, i]); }); im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: range + 125 }); } };
  dm.scale.set(1, 1, 1); dm.rotation.set(0, 0, 0);
  // far off each piece is a couple of plain shapes; near you they are swapped for the modelled one
  // every piece can be walked into and knocked over, so each remembers how it is drawn
  const register = (part, q, block) => { const [x, z] = q, piece = q.prop = { kind: part.kind, part, q, x, z, block, sims: [], down: false };
    const h = part.kind === 'bench' ? facing(q) : 0, at = part.kind === 'bench' ? [[x + Math.cos(h) * 0.55, z - Math.sin(h) * 0.55], [x - Math.cos(h) * 0.55, z + Math.sin(h) * 0.55]] : [[x, z]];
    for (const [px, pz] of at) gAdd(tGrid, px - 1.8, pz - 1.8, px + 1.8, pz + 1.8, [px, pz, BREAKS[part.kind][3], piece]); };
  const swapped = (list, part, simples, range = 180) => { for (const c of cellMap(list, q => q, 250)) {
    addLazy(c.x, c.z, 125, VIEW(34, 70), () => { const K = kit.city.collector(), mod = part(); for (const q of c.list) { if (q.prop.down) continue; const [x, y, z, h] = mod.at(q); K.place(mod.m, [x, y, z], Math.cos(h), -Math.sin(h), 1, 1, 1, {}); } return K.finish(scene, true); });
    const near = lazy[lazy.length - 1]; near.slack = 35;
    for (const q of c.list) register(part, q, near);
    for (const [geo, mat, fn, shadow = true] of simples) { const im = new THREE.InstancedMesh(geo, mat, c.list.length); c.list.forEach((q, i) => { dm.position.set(0, 0, 0); dm.rotation.set(0, 0, 0); fn(q); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); q.prop.sims.push([im, i]); }); im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: range + 50, near }); } } };
  const stand = (key, h = () => 0, ground = hAt) => Object.assign(() => ({ m: kit.street[key](lampHeadMat), at: q => [q[0], ground(q[0], q[1]), q[1], h(q)] }), { kind: key });
  const CC0 = (A && A.props) || {};
  const extractModelParts = root => {
    const parts = []; root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    root.traverse(o => { if (!o.isMesh || !o.geometry) return; parts.push({ geo: o.geometry, mat: o.material, local: inv.clone().multiply(o.matrixWorld), name: (o.material && o.material.name) || o.name || '' }); });
    return parts;
  };
  let heroLampPool = null;
  if (CC0.lamp) {
    const parts = extractModelParts(CC0.lamp).map(p => {
      const m = /bulb/i.test(p.name) ? lampHeadMat : p.mat;
      if (/glass/i.test(p.name) && m && m.isMeshStandardMaterial) { m.transparent = true; m.opacity = 0.32; m.roughness = 0.08; m.metalness = 0.1; m.depthWrite = false; m.emissive = new THREE.Color(0xffc873); m.emissiveIntensity = 0; m.userData.nightGlow = 1.5; }
      const im = new THREE.InstancedMesh(p.geo, m, 10);
      im.count = 0; im.castShadow = !/bulb|glass/i.test(p.name); im.receiveShadow = !/bulb/i.test(p.name); im.frustumCulled = false;
      scene.add(im);
      return { im, local: p.local };
    });
    const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0), tmpM = new THREE.Matrix4(), instM = new THREE.Matrix4();
    const lampEntries = lamps.map(q => ({ q, x: q[0], y: hAt(q[0], q[1]), z: q[1], saved: null }));
    let prevActive = new Set(), lastCamX = 1e9, lastCamZ = 1e9;
    heroLampPool = {
      parts, entries: lampEntries,
      update(cx, cz) {
        if (Math.hypot(cx - lastCamX, cz - lastCamZ) < 1.5 && prevActive.size > 0) return;
        lastCamX = cx; lastCamZ = cz;
        const near = [];
        for (let i = 0; i < lampEntries.length; i++) {
          const e = lampEntries[i]; if (!e.q.prop || e.q.prop.down) continue;
          const d2 = (e.x - cx) ** 2 + (e.z - cz) ** 2; if (d2 < 5625) near.push([d2, e]);
        }
        near.sort((a, b) => a[0] - b[0]);
        const active = near.slice(0, 10).map(a => a[1]);
        const nextSet = new Set(active);
        const dirty = new Set();
        // Restore procedural simple instances for lamps leaving the hero pool
        for (const e of prevActive) {
          if (nextSet.has(e) || !e.q.prop || e.q.prop.down || !e.saved) continue;
          for (let k = 0; k < e.q.prop.sims.length; k++) { const [sim, idx] = e.q.prop.sims[k]; sim.setMatrixAt(idx, e.saved[k]); dirty.add(sim); }
        }
        // Hide procedural simple instances for lamps entering the hero pool
        active.forEach((e, i) => {
          if (!e.saved) e.saved = e.q.prop.sims.map(([sim, idx]) => { const mm = new THREE.Matrix4(); sim.getMatrixAt(idx, mm); return mm; });
          if (!prevActive.has(e)) {
            for (const [sim, idx] of e.q.prop.sims) { sim.setMatrixAt(idx, ZERO_M); dirty.add(sim); }
          }
          // Scale 1.35x: 3.871 m native -> 5.23 m classic Westminster streetlamp height
          dm.position.set(e.x, e.y, e.z); dm.rotation.set(0, 0, 0); dm.scale.setScalar(1.35); dm.updateMatrix();
          for (const p of parts) { tmpM.multiplyMatrices(dm.matrix, p.local); p.im.setMatrixAt(i, tmpM); }
        });
        for (const sim of dirty) sim.instanceMatrix.needsUpdate = true;
        for (const p of parts) { p.im.count = active.length; p.im.instanceMatrix.needsUpdate = true; }
        prevActive = nextSet;
      },
    };
    window.__heroLampPool = heroLampPool;
    // Register lamp collision & far simple geometry (skip building heavy procedural near-lamp when CC0 hero pool is active)
    for (const c of cellMap(lamps, q => q, 250)) {
      const part = stand('lamp');
      for (const q of c.list) register(part, q, null);
      const simples = [[new THREE.CylinderGeometry(0.07, 0.12, 5, 6), iron, ([x, z]) => dm.position.set(x, hAt(x, z) + 2.5, z)], [new THREE.CylinderGeometry(0.33, 0.17, 0.62, 6), lampHeadMat, ([x, z]) => dm.position.set(x, hAt(x, z) + 5.2, z), false], [new THREE.ConeGeometry(0.4, 0.4, 6), iron, ([x, z]) => dm.position.set(x, hAt(x, z) + 5.7, z)]];
      for (const [geo, mat, fn, shadow = true] of simples) { const im = new THREE.InstancedMesh(geo, mat, c.list.length); c.list.forEach((q, i) => { dm.position.set(0, 0, 0); dm.rotation.set(0, 0, 0); dm.scale.set(1, 1, 1); fn(q); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); q.prop.sims.push([im, i]); }); im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: 230 }); }
    }
  } else {
    swapped(lamps, stand('lamp'), [[new THREE.CylinderGeometry(0.07, 0.12, 5, 6), iron, ([x, z]) => dm.position.set(x, hAt(x, z) + 2.5, z)], [new THREE.CylinderGeometry(0.33, 0.17, 0.62, 6), lampHeadMat, ([x, z]) => dm.position.set(x, hAt(x, z) + 5.2, z), false], [new THREE.ConeGeometry(0.4, 0.4, 6), iron, ([x, z]) => dm.position.set(x, hAt(x, z) + 5.7, z)]]);
  }
  mkInst(new THREE.PlaneGeometry(13, 13).rotateX(-PI / 2), poolMat, lamps, ([x, z]) => dm.position.set(x, groundAt(x, z) + 0.2, z), false);
  const red = new THREE.MeshStandardMaterial({ color: 0xc8202b, roughness: 0.45 });
  const boxGlass = new THREE.MeshStandardMaterial({ color: 0x2c3a40, roughness: 0.2 });
  const turned = y => ([x, z, h]) => { dm.position.set(x, hAt(x, z) + y, z); dm.rotation.set(0, h || 0, 0); };
  swapped(boxes, stand('phoneBox', q => q[2]), [[new RoundedBoxGeometry(1.05, 2.55, 1.05, 2, 0.08), red, turned(1.28)], [new THREE.BoxGeometry(1.08, 1.5, 0.9), boxGlass, turned(1.45), false], [new THREE.BoxGeometry(0.85, 1.5, 1.08), boxGlass, turned(1.45), false], [new THREE.SphereGeometry(0.72, 12, 6, 0, TAU, 0, PI / 2).scale(1, 0.34, 1), red, turned(2.55)]]);
  if (CC0.pillarBox && posts.length) {
    // Use real scanned CC0 red Royal Mail pillar box across London (1 instanced draw call)
    const boxParts = []; CC0.pillarBox.updateMatrixWorld(true);
    CC0.pillarBox.traverse(o => { if (!o.isMesh) return; const m = o.material.clone(); m.roughness = Math.max(0.32, m.roughness ?? 0.5); boxParts.push({ geo: o.geometry, mat: m, local: o.matrixWorld.clone() }); });
    const pbScale = 1.68 / 1.908, tmpPB = new THREE.Matrix4();
    for (const c of cellMap(posts, q => q, 500)) {
      const part = stand('postBox', q => q[2] + PI / 2);
      for (const q of c.list) register(part, q, null);
      for (const bp of boxParts) {
        const im = new THREE.InstancedMesh(bp.geo, bp.mat, c.list.length);
        c.list.forEach((q, i) => { dm.position.set(q[0], hAt(q[0], q[1]), q[1]); dm.rotation.set(0, q[2] + PI / 2, 0); dm.scale.setScalar(pbScale); dm.updateMatrix(); tmpPB.multiplyMatrices(dm.matrix, bp.local); im.setMatrixAt(i, tmpPB); q.prop.sims.push([im, i]); });
        im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: 115 });
      }
    }
  } else {
    swapped(posts, stand('postBox', q => q[2] + PI / 2), [[new THREE.CylinderGeometry(0.3, 0.32, 1.35, 10), red, turned(0.68)], [new THREE.SphereGeometry(0.31, 10, 6, 0, TAU, 0, PI / 2), red, turned(1.35)]]);
  }
  // nearest road segment: used to turn benches toward the street and to move signals to the kerb
  const nearRoad = (x, z) => { let best = null, bd = 1e9; for (const s of gGet(rGrid, x, z)) { if (s[4] < 5) continue; const c = closestOnSeg(s[0], s[1], s[2], s[3], x, z), d = Math.hypot(c[0] - x, c[1] - z); if (d < bd) { bd = d; best = { c, d, w: s[4], a: Math.atan2(s[2] - s[0], s[3] - s[1]) }; } } return best; };
  const clear = ([x, z]) => !buildingAt(x, z) && !inWaterRaw(x, z);
  const at = (y, face) => ([x, z]) => { const r = face ? nearRoad(x, z) : null; dm.position.set(x, groundAt(x, z) + y, z); let h = r ? Math.atan2(r.c[0] - x, r.c[1] - z) : 0; if (face && buildingAt(x + Math.sin(h) * 1.8, z + Math.cos(h) * 1.8)) h += PI; dm.rotation.set(0, h, 0); };
  const wood = new THREE.MeshStandardMaterial({ color: 0x8a5f3c, roughness: 0.8 });
  const benches = (X.bench || []).filter(clear);
  const facing = q => { const r = nearRoad(q[0], q[1]); let h = r ? Math.atan2(r.c[0] - q[0], r.c[1] - q[1]) : 0; if (buildingAt(q[0] + Math.sin(h) * 1.8, q[1] + Math.cos(h) * 1.8)) h += PI; return h; };
  if (CC0.bench) {
    const bParts = extractModelParts(CC0.bench), part = stand('bench', facing, groundAt), tmpM = new THREE.Matrix4();
    for (const c of cellMap(benches, q => q, 250)) {
      for (const q of c.list) register(part, q, null);
      for (const p of bParts) {
        const im = new THREE.InstancedMesh(p.geo, p.mat, c.list.length);
        c.list.forEach((q, i) => {
          const [x, z] = q, h = facing(q);
          dm.position.set(x, groundAt(x, z), z); dm.rotation.set(0, h, 0); dm.scale.set(1.45, 1.0, 1.05); dm.updateMatrix();
          tmpM.multiplyMatrices(dm.matrix, p.local); im.setMatrixAt(i, tmpM); q.prop.sims.push([im, i]);
        });
        im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: 230 });
      }
    }
  } else {
    swapped(benches, stand('bench', facing, groundAt), [[new THREE.BoxGeometry(1.8, 0.1, 0.5).translate(0, 0.48, 0), wood, at(0, true)], [new THREE.BoxGeometry(1.8, 0.45, 0.08).translate(0, 0.85, -0.26), wood, at(0, true)], [new THREE.BoxGeometry(1.6, 0.45, 0.4).translate(0, 0.22, 0), iron, at(0, true)]]);
  }
  const bins = (X.bin || []).filter(clear);
  let heroBinPool = null;
  if (CC0.bin) {
    // metal_trash_can ships clean + rust variants side by side; extract only the 4 clean meshes and re-centre them
    const rawBin = extractModelParts(CC0.bin).filter(p => !/rust/i.test(p.geo.name || '') && !/rust/i.test(p.name || ''));
    // Fallback filter by mesh node name directly from CC0.bin
    const cleanBin = []; CC0.bin.updateMatrixWorld(true);
    const bInv = CC0.bin.matrixWorld.clone().invert();
    const bBox = new THREE.Box3();
    CC0.bin.traverse(o => { if (!o.isMesh || !o.geometry || /rust/i.test(o.name)) return; const lm = bInv.clone().multiply(o.matrixWorld); cleanBin.push({ geo: o.geometry, mat: o.material, local: lm }); o.geometry.computeBoundingBox(); bBox.union(o.geometry.boundingBox.clone().applyMatrix4(lm)); });
    const bParts = cleanBin.length ? cleanBin : rawBin;
    if (bParts.length) {
      const bc = bBox.getCenter(new THREE.Vector3()), bOff = new THREE.Matrix4().makeTranslation(-bc.x, -bBox.min.y, -bc.z);
      const ims = bParts.map(p => { const im = new THREE.InstancedMesh(p.geo, p.mat, 8); im.count = 0; im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; scene.add(im); return { im, local: bOff.clone().multiply(p.local) }; });
      const bEntries = bins.map(q => ({ q, x: q[0], y: groundAt(q[0], q[1]), z: q[1], saved: null }));
      const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0), tmpM = new THREE.Matrix4();
      let prevB = new Set(), lastBX = 1e9, lastBZ = 1e9;
      heroBinPool = {
        update(cx, cz) {
          if (Math.hypot(cx - lastBX, cz - lastBZ) < 1.5 && prevB.size > 0) return;
          lastBX = cx; lastBZ = cz;
          const near = []; for (let i = 0; i < bEntries.length; i++) { const e = bEntries[i]; if (!e.q.prop || e.q.prop.down) continue; const d2 = (e.x - cx) ** 2 + (e.z - cz) ** 2; if (d2 < 4225) near.push([d2, e]); }
          near.sort((a, b) => a[0] - b[0]);
          const active = near.slice(0, 8).map(a => a[1]), nextSet = new Set(active), dirty = new Set();
          for (const e of prevB) { if (nextSet.has(e) || !e.q.prop || e.q.prop.down || !e.saved) continue; for (let k = 0; k < e.q.prop.sims.length; k++) { const [sim, idx] = e.q.prop.sims[k]; sim.setMatrixAt(idx, e.saved[k]); dirty.add(sim); } }
          active.forEach((e, i) => {
            if (!e.saved) e.saved = e.q.prop.sims.map(([sim, idx]) => { const mm = new THREE.Matrix4(); sim.getMatrixAt(idx, mm); return mm; });
            if (!prevB.has(e)) for (const [sim, idx] of e.q.prop.sims) { sim.setMatrixAt(idx, ZERO_M); dirty.add(sim); }
            dm.position.set(e.x, e.y, e.z); dm.rotation.set(0, 0, 0); dm.scale.setScalar(1.0); dm.updateMatrix();
            for (const p of ims) { tmpM.multiplyMatrices(dm.matrix, p.local); p.im.setMatrixAt(i, tmpM); }
          });
          for (const sim of dirty) sim.instanceMatrix.needsUpdate = true;
          for (const p of ims) { p.im.count = active.length; p.im.instanceMatrix.needsUpdate = true; }
          prevB = nextSet;
        },
      };
      for (const c of cellMap(bins, q => q, 250)) {
        const part = stand('bin', () => 0, groundAt); for (const q of c.list) register(part, q, null);
        const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.24, 0.95, 8), iron, c.list.length);
        c.list.forEach((q, i) => { dm.position.set(0, 0, 0); dm.rotation.set(0, 0, 0); dm.scale.set(1, 1, 1); at(0.48)(q); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); q.prop.sims.push([im, i]); });
        im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: 230 });
      }
    }
  }
  if (!heroBinPool) swapped(bins, stand('bin', () => 0, groundAt), [[new THREE.CylinderGeometry(0.28, 0.24, 0.95, 8), iron, at(0.48)]]);
  // Street-level grit: CC0 roadside utility cabinets along kerbs & glossy black bin bags beside litter bins
  if (CC0.utilityBox && lamps.length) {
    const ubSpots = lamps.filter((q, i) => i % 9 === 3 && clear(q) && !onRoad(q[0], q[1], 0.35)).map(q => { const r = nearRoad(q[0], q[1]); const h = r ? Math.atan2(r.c[0] - q[0], r.c[1] - q[1]) : 0; const ox = -Math.cos(h) * 1.15, oz = Math.sin(h) * 1.15; return [q[0] + ox, q[1] + oz, h]; }).filter(q => clear(q) && !onRoad(q[0], q[1], 0.3));
    const uParts = []; CC0.utilityBox.updateMatrixWorld(true);
    CC0.utilityBox.traverse(o => { if (!o.isMesh || !o.geometry) return; const m = o.material.clone(); m.roughness = Math.max(0.42, m.roughness ?? 0.65); uParts.push({ geo: o.geometry, mat: m, local: o.matrixWorld.clone() }); });
    const tmpU = new THREE.Matrix4();
    for (const c of cellMap(ubSpots, q => q, 250)) for (const p of uParts) {
      const im = new THREE.InstancedMesh(p.geo, p.mat, c.list.length);
      c.list.forEach((q, i) => { dm.position.set(q[0], groundAt(q[0], q[1]), q[1]); dm.rotation.set(0, q[2], 0); dm.scale.setScalar(1.0); dm.updateMatrix(); tmpU.multiplyMatrices(dm.matrix, p.local); im.setMatrixAt(i, tmpU); });
      im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: 120 });
    }
  }
  if (CC0.trashbag && bins.length) {
    const tbSpots = [];
    for (const q of bins) {
      const r0 = hashAt(q[0] * 1.37, q[1] * 2.19); if (r0 > 0.38) continue;
      const n = r0 < 0.14 ? 2 : 1;
      for (let k = 0; k < n; k++) { const a = hashAt(q[0] + k * 7.1, q[1] - k * 3.9) * TAU, d = 0.42 + k * 0.28; tbSpots.push([q[0] + Math.cos(a) * d, q[1] + Math.sin(a) * d, a, 0.85 + 0.32 * hashAt(q[1] + k, q[0])]); }
    }
    const tParts = []; CC0.trashbag.updateMatrixWorld(true);
    CC0.trashbag.traverse(o => { if (!o.isMesh || !o.geometry) return; const m = o.material.clone(); m.roughness = Math.min(0.45, m.roughness ?? 0.35); tParts.push({ geo: o.geometry, mat: m, local: o.matrixWorld.clone() }); });
    const tmpT = new THREE.Matrix4();
    for (const c of cellMap(tbSpots, q => q, 250)) for (const p of tParts) {
      const im = new THREE.InstancedMesh(p.geo, p.mat, c.list.length);
      c.list.forEach((q, i) => { dm.position.set(q[0], groundAt(q[0], q[1]), q[1]); dm.rotation.set(0, q[2], 0); dm.scale.setScalar(q[3]); dm.updateMatrix(); tmpT.multiplyMatrices(dm.matrix, p.local); im.setMatrixAt(i, tmpT); });
      im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: 90 });
    }
  }
  window.__heroProps = { lamp: !!heroLampPool, bench: !!CC0.bench, cafe: !!CC0.cafe, bin: !!heroBinPool, manhole: !!CC0.manhole, planter: !!CC0.planter, shrub: !!CC0.shrub, utilityBox: !!CC0.utilityBox, trashbag: !!CC0.trashbag, chalkboard: !!CC0.chalkboard, updateLamps: (x, z) => { if (heroLampPool) heroLampPool.update(x, z); }, updateBins: (x, z) => { if (heroBinPool) heroBinPool.update(x, z); }, updateCafes: null, updatePlanters: null, updateManholes: null };
  const bollards = (X.bollard || []).filter(clear);
  for (const [ri, r] of roads.entries()) { if (r.br || r.w < 7 || !/^(Whitehall|Parliament Street|Parliament Square|Great George Street|Bridge Street|Millbank|The Mall|Horse Guards|Victoria Street|Broad Sanctuary)/.test((data.rn || {})[ri] || '')) continue; let run = 1.2;
    for (let i = 0; i < r.p.length - 1; i++) { const a = r.p[i], b = r.p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 0.1) continue; const tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l;
      for (; run < l; run += 2.5) for (const side of [1, -1]) { let o = r.w / 2 + 0.52, x, z, found = false; for (; o < r.w / 2 + 13 && !found; o += 0.35) { x = a[0] + tx * run - tz * o * side; z = a[1] + tz * run + tx * o * side; found = !onRoad(x, z, 0.4); }
        const junction = found && gGet(rGrid, x, z).some(q => { const dx = q[2] - q[0], dz = q[3] - q[1], d = Math.hypot(dx, dz) || 1; if (Math.abs(dx * tx + dz * tz) / d > 0.92) return false; const k = closestOnSeg(q[0], q[1], q[2], q[3], x, z); return Math.hypot(k[0] - x, k[1] - z) < q[4] / 2 + 3.5; });
        if (found && !junction && clear([x, z]) && !onRoad(x, z, 0.3) && deckAt(x, z) === null && hashAt(Math.floor(x / 21), Math.floor(z / 21)) > 0.14 && !lamps.some(q => Math.hypot(q[0] - x, q[1] - z) < 1.1) && !bollards.some(q => Math.hypot(q[0] - x, q[1] - z) < 1.4)) bollards.push([x, z]); }
      run -= l; } } swapped(bollards, stand('bollard', () => 0, groundAt), [[new THREE.CylinderGeometry(0.08, 0.11, 0.9, 6), iron, at(0.45)]]);
  // traffic lights. Each junction's widest road is one phase and whatever crosses it is the other.
  const marked = (X.signal || []).map(([x, z]) => ({ x, z, r: nearRoad(x, z) })).filter(e => e.r);
  const phaseOf = (x, z, a) => { let ref = null; for (const e of marked) if (Math.hypot(e.x - x, e.z - z) < 32 && (!ref || e.r.w > ref.r.w || (e.r.w === ref.r.w && e.x + e.z * 1e-4 < ref.x + ref.z * 1e-4))) ref = e; return !ref || Math.abs(Math.cos(a - ref.r.a)) > 0.707 ? 0 : 1; };
  const sig = [[], []]; for (const { x, z, r } of marked) { const o = r.w / 2 + 0.5, q = [r.c[0] + Math.cos(r.a) * o, r.c[1] - Math.sin(r.a) * o, r.a]; lightSpots.push({ x, z, phaseOf }); if (clear(q) && !onRoad(q[0], q[1], -0.3)) sig[phaseOf(x, z, r.a)].push(q); }
  // signal-controlled crossings get a pair of the same signals, and stop the traffic, unless a junction already does both
  for (const c of (A.layers && A.layers.crossings) || []) { if (!/^(pelican|toucan|signal|pegasus)$/.test(c.k)) continue; const r = nearRoad(c.x, c.z); if (!r || r.d > Math.max(9, r.w / 2 + 4)) continue;
    const [x, z] = r.c; if (!lightSpots.some(e => Math.hypot(e.x - x, e.z - z) < 20)) lightSpots.push({ x, z, phaseOf });
    for (const e of [1, -1]) { const o = (r.w / 2 + 0.6) * e, q = [x + Math.cos(r.a) * o, z - Math.sin(r.a) * o, r.a]; if (!sig.some(l => l.some(p => Math.hypot(p[0] - q[0], p[1] - q[1]) < 7)) && clear(q) && !onRoad(q[0], q[1], -0.3)) sig[phaseOf(x, z, r.a)].push(q); } }
  const sAt = y => ([x, z, a]) => { dm.position.set(x, groundAt(x, z) + y, z); dm.rotation.set(0, a, 0); };
  sig.forEach((list, phase) => swapped(list, Object.assign(() => ({ m: kit.street.signal(phase), at: q => [q[0], groundAt(q[0], q[1]), q[1], q[2]] }), { kind: 'signal' }), [[new THREE.CylinderGeometry(0.07, 0.07, 3, 6), iron, sAt(1.5)], [new THREE.BoxGeometry(0.34, 0.95, 0.34), iron, sAt(3.4)], [new THREE.BoxGeometry(0.2, 0.2, 0.38), farLights[phase], sAt(3.7), false]]));
  const stops = (X.bus || []).filter(clear);
  swapped(stops, stand('busStop', facing, groundAt), [[new THREE.CylinderGeometry(0.05, 0.05, 2.8, 5), iron, at(1.4)], [new THREE.CylinderGeometry(0.34, 0.34, 0.07, 14).rotateX(PI / 2), red, at(3.1, true)]]);
  // Real TfL stop letters/indicators on the flags: one small merged quad mesh per 200 m cell, all sharing a 1024² atlas
  // (16×16 cells of 64 px). The 3D flag module stays instanced while each stop gets its published code on both faces.
  { const labelled = stops.filter(q => q.label), labels = [...new Set(labelled.map(q => q.label))].slice(0, 256);
    if (labels.length) {
      const grid = 16, cell = 64, S = grid * cell, atlas = document.createElement('canvas'); atlas.width = atlas.height = S; const g = atlas.getContext('2d');
      g.fillStyle = '#151515'; g.fillRect(0, 0, S, S); g.fillStyle = '#f3efe4'; g.textAlign = 'center'; g.textBaseline = 'middle';
      labels.forEach((t, i) => { const cx = (i % grid + 0.5) * cell, cy = (Math.floor(i / grid) + 0.5) * cell; g.font = `700 ${t.length <= 2 ? 38 : t.length <= 4 ? 27 : 18}px Arial, sans-serif`; g.fillText(t, cx, cy + 2, cell - 8); });
      const tex = new THREE.CanvasTexture(atlas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide });   // basic: stop codes stay readable at night
      const idx = new Map(labels.map((t, i) => [t, i]));
      for (const c of cellMap(labelled, q => q, 400)) {
        const P = [], U = [];
        for (const q of c.list) {
          const [x, z] = q, h = facing(q), i = idx.get(q.label), u0 = (i % grid) / grid, u1 = u0 + 1 / grid, v1 = 1 - Math.floor(i / grid) / grid, v0 = v1 - 1 / grid;
          const y = groundAt(x, z) + 2.72, e = 0.16;
          for (const side of [1, -1]) {
            const fx = side * Math.sin(h), fz = side * Math.cos(h), tx = side * Math.cos(h), tz = -side * Math.sin(h), cx = x + fx * 0.065, cz = z + fz * 0.065;
            for (const [sx, sy, u, v] of [[-e, -e, u0, v0], [e, -e, u1, v0], [e, e, u1, v1], [-e, -e, u0, v0], [e, e, u1, v1], [-e, e, u0, v1]]) { P.push(cx + tx * sx, y + sy, cz + tz * sx); U.push(u, v); }
          }
        }
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); geo.computeBoundingSphere();
        const mesh = new THREE.Mesh(geo, mat); scene.add(mesh); culls.push({ o: mesh, x: c.x, z: c.z, range: 260 });
      }
    }
  }
  // Santander Cycles docking stations from the TfL layer (layers/cycle_hire.json): a short row of bikes oriented along
  // the nearest road. Detailed near, two boxes far; the HUD reports the snapshot station name and live bike/dock counts.
  { const cycleDocks = [];
    for (const cy of cycleInfo) {
      const r = nearRoad(cy.x, cy.z); if (!r) continue;
      let x = cy.x, z = cy.z;
      if (r.d < r.w / 2 + 1.0) { const dx = x - r.c[0], dz = z - r.c[1], l = Math.hypot(dx, dz) || 1, off = r.w / 2 + 1.25 - r.d; x += dx / l * off; z += dz / l * off; }
      if (clear([x, z]) && !onRoad(x, z, 0.25)) cycleDocks.push([x, z, r.a - PI / 2]);   // local +x follows the kerb
    }
    const bikeAlong = y => ([x, z, h]) => { dm.position.set(x, groundAt(x, z) + y, z); dm.rotation.set(0, h, 0); };
    if (cycleDocks.length) swapped(cycleDocks, Object.assign(() => ({ m: kit.street.bikeDock(), at: q => [q[0], groundAt(q[0], q[1]), q[1], q[2]] }), { kind: 'bikeDock' }), [
      [new THREE.BoxGeometry(6.6, 0.3, 0.78), iron, bikeAlong(0.17)],
      [new THREE.BoxGeometry(5.9, 0.55, 0.34), red, bikeAlong(0.72)],
    ], 160);
  }
  // railings, garden walls and hedges
  const along = (lines, step, fn) => { for (const p of lines) for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 0.2) continue; const k = Math.ceil(l / step);
    for (let j = 0; j < k; j++) { const s = [a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k], t = [a[0] + (b[0] - a[0]) * (j + 1) / k, a[1] + (b[1] - a[1]) * (j + 1) / k], mx = (s[0] + t[0]) / 2, mz = (s[1] + t[1]) / 2;
      if (onRoad(mx, mz, 0.2) || inWaterRaw(mx, mz) || buildingAt(mx, mz)) continue; fn(s, t, l / k); } } };
  const rails = [], walls = [], hedges = [];
  const solid = (s, t) => gAdd(eGrid, Math.min(s[0], t[0]), Math.min(s[1], t[1]), Math.max(s[0], t[0]), Math.max(s[1], t[1]), [s[0], s[1], t[0], t[1]]);
  along(X.fence || [], 2.5, (s, t, l) => { rails.push([s, t, l]); solid(s, t); });
  along(X.wall || [], 3, (s, t, l) => { walls.push([s, t, l]); solid(s, t); });
  along(X.hedge || [], 3, (s, t, l) => { hedges.push([s, t, l]); solid(s, t); });
  const span = (y, sy = 1) => ([s, t, l]) => { const g0 = hAt(s[0], s[1]), g1 = hAt(t[0], t[1]); dm.position.set((s[0] + t[0]) / 2, (g0 + g1) / 2 + y, (s[1] + t[1]) / 2); dm.rotation.set(0, Math.atan2(t[0] - s[0], t[1] - s[1]), Math.atan2(0, 1)); dm.rotation.order = 'YXZ'; dm.rotation.x = -Math.atan2(g1 - g0, l); dm.scale.set(1, sy, l); };
  mkInst(new THREE.BoxGeometry(0.06, 0.07, 1), iron, rails, span(1.15), false);
  mkInst(new THREE.BoxGeometry(0.05, 0.05, 1), iron, rails, span(0.35), false);
  const bars = []; for (const [s, t, l] of rails) { const k = Math.max(1, Math.round(l / 0.42)); for (let j = 0; j < k; j++) bars.push([s[0] + (t[0] - s[0]) * j / k, s[1] + (t[1] - s[1]) * j / k]); }
  dm.scale.set(1, 1, 1); mkInst(new THREE.BoxGeometry(0.045, 1.25, 0.045), iron, bars, ([x, z]) => { dm.rotation.set(0, 0, 0); dm.position.set(x, hAt(x, z) + 0.62, z); }, false);
  const wallTex = canvasTex(256, (g, S) => { g.fillStyle = '#b9ab94'; g.fillRect(0, 0, S, S); for (let r = 0; r < 16; r++) for (let c = -1; c < 11; c++) { g.fillStyle = `hsl(${18 + rand() * 12}, ${24 + rand() * 14}%, ${40 + rand() * 14}%)`; g.fillRect((c + (r % 2) * 0.5) * 25.6 + 1.2, r * 16 + 1.2, 23.4, 13.8); } speckle(g, S, 2500, 0.14); }, 1);
  mkInst(new THREE.BoxGeometry(0.36, 1.42, 1), new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.95 }), walls, span(0.66));
  mkInst(new THREE.BoxGeometry(0.48, 0.13, 1.01), new THREE.MeshStandardMaterial({ color: 0xcfc6b2, roughness: 0.9 }), walls, span(1.43));
  mkInst(new THREE.BoxGeometry(0.8, 1.15, 1), new THREE.MeshStandardMaterial({ color: 0x4f7d3a, roughness: 1 }), hedges, span(0.55));
  dm.scale.set(1, 1, 1); dm.rotation.order = 'XYZ';
})();

await breathe(78, 'Carving stonework');
// ---------- more landmark detail: pinnacles, towers, porticos, arches ----------
(function landmarkDetail() {
  const find = (name, near) => { let best = null, bd = 1e9; for (const b of buildings) if (b.n === name) { const d = near ? Math.hypot((b.bb[0] + b.bb[2]) / 2 - near[0], (b.bb[1] + b.bb[3]) / 2 - near[1]) : 0; if (d < bd) { bd = d; best = b; } } return best; };
  const group = (x, z, ry = 0) => { const g = new THREE.Group(); g.position.set(x, hAt(x, z), z); g.rotation.y = ry; scene.add(g); return g; };
  // Reuse real scanned CC0 Portland ashlar / brick PBR materials with worldUV scaling on all hand-built landmarks (no stretching or untextured clay!)
  const sand = M_STONE2, pale = M_STONE, cream = applyWorldUV(new THREE.MeshStandardMaterial({ map: surf.pic('ashlar'), normalMap: surf.pic('ashlar_n'), roughnessMap: surf.rough('ashlar'), color: surf.tint('ashlar', new THREE.Color(0xe9dfc9)), roughness: 1.0, normalScale: new THREE.Vector2(0.36, 0.36) }), 3.6);
  const brick = applyWorldUV(new THREE.MeshStandardMaterial({ map: surf.pic('brick'), normalMap: surf.pic('brick_n'), roughnessMap: surf.rough('brick'), color: surf.tint('brick', new THREE.Color(0x9c4f3a)), roughness: 1.0, normalScale: new THREE.Vector2(0.5, 0.5) }), 2.4);
  const dark = std(0x2b2f33, { roughness: 0.7 }), lead = std(0x7c868c, { roughness: 0.52, metalness: 0.28 }), green = std(0x5b8274, { roughness: 0.58, metalness: 0.2 });
  const box = (g, w, h, d, mat, x, y, z) => add(g, new THREE.BoxGeometry(w, h, d), mat, x, y, z);
  const spire = (g, r, h, mat, x, y, z, sides = 8) => add(g, new THREE.ConeGeometry(r, h, sides), mat, x, y + h / 2, z);
  const turret = (g, x, z, y0, y1, r, mat, cap) => { add(g, new THREE.CylinderGeometry(r, r, y1 - y0, 8), mat, x, (y0 + y1) / 2, z); spire(g, r * 1.25, r * 4.5, cap, x, y1, z); add(g, new THREE.SphereGeometry(r * 0.28, 8, 6), M_GOLD, x, y1 + r * 4.6, z, false); };

  // gothic skyline: rows of pinnacles along every roof edge
  const pins = [];
  for (const b of buildings) { if (b.hand || !(isGothic(b) || b.n === 'Southwark Cathedral')) continue;
    for (const [poly, , y1] of (b.prisms || [[b.p, 0, b.h]])) { if (y1 < 10) continue;
      for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]); if (l < 2.5) continue;
        pins.push([a[0], b.base + y1, a[1], 1.35]); const k = Math.floor(l / 5.5); for (let j = 1; j < k; j++) pins.push([a[0] + (c[0] - a[0]) * j / k, b.base + y1, a[1] + (c[1] - a[1]) * j / k, 0.85]); } } }
  const pinGeo = (() => { const parts = [new THREE.BoxGeometry(0.62, 2.2, 0.62).translate(0, 0.7, 0), new THREE.ConeGeometry(0.58, 2.6, 4).translate(0, 3.1, 0)].map(g => g.toNonIndexed()), P = [], N = []; for (const g of parts) { P.push(...g.attributes.position.array); N.push(...g.attributes.normal.array); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); return g; })();
  { const dm = new THREE.Object3D(); for (const c of cellMap(pins, q => [q[0], q[2]], 250)) { const im = new THREE.InstancedMesh(pinGeo, sand, c.list.length); c.list.forEach(([x, y, z, s], i) => { dm.position.set(x, y, z); dm.scale.setScalar(s); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); }); im.castShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: 900 }); } }

  const unionFlagMat = (() => {
    const uc = document.createElement('canvas'); uc.width = 360; uc.height = 180; const ug = uc.getContext('2d');
    ug.fillStyle = '#012169'; ug.fillRect(0, 0, 360, 180);
    ug.strokeStyle = '#ffffff'; ug.lineWidth = 36; ug.beginPath(); ug.moveTo(0, 0); ug.lineTo(360, 180); ug.moveTo(360, 0); ug.lineTo(0, 180); ug.stroke();
    ug.strokeStyle = '#c8102e'; ug.lineWidth = 14; ug.beginPath(); ug.moveTo(0, 0); ug.lineTo(360, 180); ug.moveTo(360, 0); ug.lineTo(0, 180); ug.stroke();
    ug.fillStyle = '#ffffff'; ug.fillRect(0, 60, 360, 60); ug.fillRect(150, 0, 60, 180);
    ug.fillStyle = '#c8102e'; ug.fillRect(0, 72, 360, 36); ug.fillRect(162, 0, 36, 180);
    const ut = new THREE.CanvasTexture(uc); ut.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: ut, side: THREE.DoubleSide, roughness: 0.82 });
  })();
  // Victoria Tower: corner turrets, iron roof, flagpole and Union Flag
  { const b = find('Victoria Tower'); if (b) { const cx = 376, cz = 328, g = group(cx, cz, -footprintAngle(b)); g.position.y = b.base;
    for (const [x, z] of [[-10.5, -10.5], [10.5, -10.5], [-10.5, 10.5], [10.5, 10.5]]) turret(g, x, z, 0, 88, 2.1, sand, M_SLATE);
    spire(g, 9, 9, M_SLATE, 0, 79, 0, 4).rotation.y = PI / 4; add(g, new THREE.CylinderGeometry(0.22, 0.3, 24, 8), dark, 0, 98, 0);
    sites.victoriaTower = { x: cx, y: b.base, z: cz, ry: g.rotation.y };
    const vf = add(g, new THREE.PlaneGeometry(9.2, 4.8), unionFlagMat, 4.7, 107.2, 0, false); vf.userData.keep = true; } }
  // Central Tower of the Palace: the octagonal lantern and spire above the middle lobby
  { const b = find('Palace of Westminster'); if (b) { const g = group(423, 210); g.position.y = b.base; sites.central = { x: 423, y: b.base, z: 210 };
    add(g, new THREE.CylinderGeometry(10, 11, 18, 8), sand, 0, 38, 0); for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * TAU; turret(g, Math.cos(a) * 10.6, Math.sin(a) * 10.6, 30, 51, 0.9, sand, sand); }
    add(g, new THREE.CylinderGeometry(6, 7, 13, 8), sand, 0, 53.5, 0); for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; box(g, 1.5, 8, 1.5, dark, Math.cos(a) * 5.7, 53.5, Math.sin(a) * 5.7); }
    spire(g, 6.2, 30.8, M_SLATE, 0, 60, 0); add(g, new THREE.SphereGeometry(0.85, 10, 8), M_GOLD, 0, 91.2, 0); } }
  // Westminster Abbey: the two square west towers
  { const b = find('Westminster Abbey'); if (b) for (const [x, z] of [[165, 193], [163, 213]]) { const g = group(x, z, -footprintAngle(b)); g.position.y = b.base; sites.abbey.push({ x, y: b.base, z, ry: g.rotation.y });
    box(g, 11, 62, 11, pale, 0, 31, 0); box(g, 12.2, 1, 12.2, sand, 0, 43, 0); box(g, 12.2, 1.2, 12.2, sand, 0, 62.4, 0);
    for (const s of [-1, 1]) { box(g, 0.2, 12, 4, dark, s * 5.55, 52, 0); box(g, 4, 12, 0.2, dark, 0, 52, s * 5.55); }
    for (const [px, pz] of [[-5.4, -5.4], [5.4, -5.4], [-5.4, 5.4], [5.4, 5.4]]) turret(g, px, pz, 40, 66, 1.05, pale, pale); } }
  // Westminster Cathedral: the tall striped campanile
  { const g = group(-636, 568, -0.55); sites.cathedral = { x: -636, y: g.position.y, z: 568, ry: -0.55 };
    box(g, 11, 64, 11, brick, 0, 32, 0); for (let y = 6; y < 64; y += 5.2) box(g, 11.15, 1.1, 11.15, cream, 0, y, 0);
    box(g, 12.4, 1.4, 12.4, cream, 0, 64.5, 0); box(g, 8.6, 9, 8.6, brick, 0, 69.5, 0); for (const s of [-1, 1]) { box(g, 0.2, 6, 4.6, dark, s * 4.35, 69.5, 0); box(g, 4.6, 6, 0.2, dark, 0, 69.5, s * 4.35); }
    add(g, new THREE.CylinderGeometry(3.6, 3.9, 4, 16), cream, 0, 76, 0); add(g, new THREE.SphereGeometry(3.7, 20, 10, 0, TAU, 0, PI / 2), green, 0, 78, 0); box(g, 0.3, 3, 0.3, M_GOLD, 0, 83, 0); box(g, 1.5, 0.3, 0.3, M_GOLD, 0, 83.5, 0);
    gAdd(tGrid, -640, 564, -632, 572, [-636, 568, 7]); }

  // porticos: columns and a pediment on the face of a building that looks toward a given point
  function frontage(b, tx, tz) { let best = null, bs = -1e9; const p = b.p; let area = 0; for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length]; area += a[0] * c[1] - c[0] * a[1]; }
    for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]); if (l < 7) continue; const sg = area > 0 ? 1 : -1, nx = sg * (c[1] - a[1]) / l, nz = -sg * (c[0] - a[0]) / l, mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2, d = Math.hypot(tx - mx, tz - mz) || 1;
      const face = (nx * (tx - mx) + nz * (tz - mz)) / d; if (face < 0.6) continue; const s = Math.min(l, 80) * face - d * 0.8; if (s > bs) { bs = s; best = { x: mx, z: mz, nx, nz, l }; } }
    return best; }
  function portico(b, tx, tz, width, h, cols, opt = {}) { if (!b) return null; const f = opt.at ? { x: opt.at[0], z: opt.at[1], nx: opt.at[2], nz: opt.at[3], l: opt.at[4] } : frontage(b, tx, tz); if (!f) return null; const w = Math.min(width, opt.free ? width : f.l + 4), depth = opt.depth || 4;
    const g = group(f.x, f.z, Math.atan2(f.nx, f.nz)); g.position.y = opt.y !== undefined ? opt.y : b.base; const base = opt.base || 3.5;
    box(g, w + 2, base, depth + 2, pale, 0, base / 2, depth / 2);
    // generic landmark portico collision for the whole game: podium is a solid raised platform, columns are obstacles
    { const ry = g.rotation.y, c = Math.cos(ry), s = Math.sin(ry), toW = (lx, lz) => [f.x + lx * c + lz * s, f.z - lx * s + lz * c];
      const [px, pz] = toW(0, depth / 2); addPlatform(px, pz, (w + 2) / 2, (depth + 2) / 2, g.position.y + base, ry, 0.45);
      for (let i = 0; i < cols; i++) { const [cx, cz] = toW(-w / 2 + 1 + (w - 2) * i / (cols - 1), depth); gAdd(tGrid, cx - 1.1, cz - 1.1, cx + 1.1, cz + 1.1, [cx, cz, 0.85]); } }
    for (let i = 0; i < cols; i++) { const x = -w / 2 + 1 + (w - 2) * i / (cols - 1); add(g, new THREE.CylinderGeometry(0.54, 0.65, h, 12), pale, x, base + h / 2, depth); box(g, 1.7, 0.6, 1.7, pale, x, base + h + 0.3, depth); }
    sites.porticos.push({ x: f.x, y: g.position.y, z: f.z, ry: g.rotation.y, w, h, cols, base, depth, plain: !!opt.plain });
    box(g, w + 1.4, 2, depth + 1.6, pale, 0, base + h + 1.6, depth / 2 + 0.2);
    // Extend a solid coffered stone soffit/roof slab back into the parent building so sky never shows behind the pediment.
    const backLen = opt.backDepth || 10;
    box(g, w + 1.6, 1.6, backLen, pale, 0, base + h + 1.7, -backLen / 2 + 0.4);
    const tri = new THREE.Shape([new THREE.Vector2(-(w + 1.4) / 2, 0), new THREE.Vector2((w + 1.4) / 2, 0), new THREE.Vector2(0, w * (opt.pedRatio || 0.16))]);
    add(g, new THREE.ExtrudeGeometry(tri, { depth: depth + 1.2 + Math.min(4, backLen * 0.4), bevelEnabled: false }), pale, 0, base + h + 2.6, -Math.min(4, backLen * 0.4));
    return { g, f, w, top: base + h + 2.6 + w * (opt.pedRatio || 0.16), depth }; }
  const stone = (b, col = '#e2d8c2') => { if (b) { b.style = 0; b.col = col; b.seed = 999; } };
  // Neoclassical stone front with rusticated ground floor, pilasters and cornice (keeps a real seed so grammar runs).
  const classical = (b, col, bay = 'regular', ornament = 'high', opt = {}) => { if (!b) return; b.style = 0; b.brick = false; b.col = col; b.seed = (b.seed % 7) + 1; b.roofs = null; b.roof = 'parapet'; b.cleanRoof = true; b.treat = { id: 'civic-classical', bay, ornament, groundFloor: 'civic', wall: 'stone', roof: 'parapet', sur: opt.sur || 'hood', confidence: 1 }; };
  // Buckingham Palace: Portland stone front, central columns, balcony and the flag
  { const b = find('Buckingham Palace'), v = LM['Victoria Memorial']; if (b && v) { classical(b, '#ded6c3', 'regular', 'high', { sur: 'hood' }); const P = portico(b, v.x, v.z, 30, 13, 8, { base: 7, depth: 2.6 });
    if (P) { box(P.g, 17, 0.5, 2.4, pale, 0, 8.2, P.depth + 1.4); box(P.g, 17, 1, 0.15, dark, 0, 9, P.depth + 2.55);
      add(P.g, new THREE.CylinderGeometry(0.14, 0.18, 11, 8), dark, 0, P.top + 6, -3); box(P.g, 5, 3.2, 0.12, std(0xb3122f), 2.6, P.top + 9.6, -3); box(P.g, 2.5, 1.6, 0.16, std(0xe8b52a), 1.35, P.top + 10.4, -3); box(P.g, 2.5, 1.6, 0.16, std(0x1f3f8f), 3.85, P.top + 8.8, -3);
      for (const s of [-1, 1]) { const w = P.f.l / 2 - 5; if (w > 20) for (let x = 20; x < w; x += 5) { add(P.g, new THREE.CylinderGeometry(0.34, 0.4, 11, 10), pale, s * x, 13, 0.5); const c2 = Math.cos(P.g.rotation.y), s2 = Math.sin(P.g.rotation.y); sites.shafts.push({ x: P.g.position.x + s * x * c2 + 0.5 * s2, y: P.g.position.y + 7.5, z: P.g.position.z - s * x * s2 + 0.5 * c2, ry: P.g.rotation.y, h: 11, r: 0.5 }); } box(P.g, Math.max(2, P.f.l / 2 - 16), 1.2, 1.4, pale, s * (16 + Math.max(2, P.f.l / 2 - 16) / 2), 19, 0.4); } } } }
  // National Gallery: portico, little dome and signature crimson flanking banners overlooking Trafalgar Square
  { const b = buildings.find(q => !q.n && q.bb[2] - q.bb[0] > 100 && q.bb[0] < 132 && q.bb[2] > 132 && q.bb[1] < -831 && q.bb[3] > -831); if (b) { b.n = 'National Gallery'; if (b.h < 16) { b.h = 16; b.prisms = null; } } const n = LM["Nelson's Column"]; if (b && n) { classical(b, '#e2d8c2', 'regular', 'high', { sur: 'tri' }); const P = portico(b, n.x, n.z, 26, 11, 8, { base: 5, backDepth: 12 });
    if (P) {
      // Solid masonry drum base so the central dome sits firmly behind the pediment with zero sky gap
      box(P.g, 14.5, P.top + 0.5, 11, pale, 0, (P.top + 0.5) / 2, -6);
      // Iconic twin crimson National Gallery vertical banners between outer portico columns (confirmed in Wikimedia ref)
      const bannerRed = std(0x9b1822, { roughness: 0.78 });
      for (const s of [-1, 1]) box(P.g, 1.55, 6.8, 0.08, bannerRed, s * 8.2, 5 + 6.3, P.depth + 0.72);
      // the long wings: a rusticated base, tall pilasters and a deep cornice
      for (const [poly, y0, y1] of b.prisms || [[b.p, 0, b.h]]) { if (y0 > 1 || y1 < 9) continue; let cx = 0, cz = 0; for (const q of poly) { cx += q[0] / poly.length; cz += q[1] / poly.length; }
        poly.forEach((p0, i) => { const p1 = poly[(i + 1) % poly.length], L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]); if (L < 12) return; const mx = (p0[0] + p1[0]) / 2, mz = (p0[1] + p1[1]) / 2; let nx = (p1[1] - p0[1]) / L, nz = -(p1[0] - p0[0]) / L; if (nx * (mx - cx) + nz * (mz - cz) < 0) { nx = -nx; nz = -nz; }
          const dx = n.x - mx, dz = n.z - mz; if ((nx * dx + nz * dz) / Math.hypot(dx, dz) < 0.45) return; const w = group(mx, mz, Math.atan2(nx, nz)), bay = L / Math.max(1, Math.round(L / 3.3)), px = P.g.position.x - mx, pz = P.g.position.z - mz, pu = px * nz - pz * nx; w.position.y = b.base;
          for (let u = -L / 2 + bay; u < L / 2 - 0.5; u += bay * 2) if (Math.abs(u - pu) > 14.5) { box(w, 0.9, y1 - 6.2, 0.34, pale, u, 5.2 + (y1 - 6.2) / 2 - 0.6, 0.17); box(w, 1.15, 0.45, 0.5, pale, u, y1 - 1.6, 0.25); box(w, 1.15, 0.4, 0.5, pale, u, 4.7, 0.25); } }); }
      sites.domes.push({ x: P.g.position.x - 6 * Math.sin(P.g.rotation.y), y: P.g.position.y, z: P.g.position.z - 6 * Math.cos(P.g.rotation.y), r: 6.6, drum0: P.top - 2.3, drum1: P.top + 4.5, tall: 1.15 }); add(P.g, new THREE.CylinderGeometry(6.5, 6.8, 7, 20), pale, 0, P.top + 1, -6); add(P.g, new THREE.SphereGeometry(6.6, 24, 12, 0, TAU, 0, PI / 2), lead, 0, P.top + 4.5, -6).scale.y = 1.15; box(P.g, 0.8, 4, 0.8, pale, 0, P.top + 13, -6); } } }
  // St Martin-in-the-Fields: west portico and white steeple
  { const b = find('St Martin-in-the-Fields'); if (b) { stone(b, '#ece6d6'); portico(b, 215, -835, 20, 10, 6, { base: 2.5 });
    const g = group(270, -832, -footprintAngle(b)); g.position.y = b.base; sites.martin = { x: 270, y: b.base, z: -832, ry: g.rotation.y }; box(g, 7.5, 34, 7.5, pale, 0, 17, 0); for (const s of [-1, 1]) { const c = add(g, new THREE.CircleGeometry(1.7, 32), new THREE.MeshStandardMaterial({ map: clockTex, roughness: 0.5 }), s * 3.82, 29, 0, false); c.rotation.y = s * PI / 2; const d = add(g, new THREE.CircleGeometry(1.7, 24), c.material, 0, 29, s * 3.82, false); d.rotation.y = s > 0 ? 0 : PI; }
    add(g, new THREE.CylinderGeometry(3.4, 3.8, 7, 8), pale, 0, 37.5, 0); add(g, new THREE.CylinderGeometry(2.4, 2.8, 6, 8), pale, 0, 44, 0); spire(g, 2.4, 14, pale, 0, 47, 0); add(g, new THREE.SphereGeometry(0.55, 10, 8), M_GOLD, 0, 61.5, 0); } }
  // British Museum: the great colonnaded south front with closed soffit and exhibition banners
  { const b = find('British Museum'); if (b) { classical(b, '#e2d8c2', 'regular', 'high', { sur: 'hood' }); const c = [(b.bb[0] + b.bb[2]) / 2, b.bb[3] + 60]; const P = portico(b, c[0], c[1], 44, 13, 12, { base: 3, depth: 5, backDepth: 12 });
    if (P) { box(P.g, 2.3, 6.2, 0.08, std(0x1b3650, { roughness: 0.78 }), -12.5, 3 + 5.2, P.depth + 0.75); box(P.g, 2.3, 6.2, 0.08, std(0x3a1c28, { roughness: 0.78 }), 12.5, 3 + 5.2, P.depth + 0.75); } } }
  // Somerset House: Portland-stone river front rather than red brick
  { const b = find('Somerset House'); if (b) classical(b, '#e2d9c4', 'regular', 'high', { sur: 'tri' }); }
  // Tate Britain: stone front, river-facing portico and dome
  { const b = find('Tate Britain'); if (b) { classical(b, '#ddd5c1', 'regular', 'high', { sur: 'hood' }); const P = portico(b, b.bb[2] + 40, (b.bb[1] + b.bb[3]) / 2, 24, 11, 8, { base: 3, depth: 4 });
      if (P) { add(P.g, new THREE.CylinderGeometry(6.4, 6.8, 6, 20), pale, 0, P.top + 0.5, -8); add(P.g, new THREE.SphereGeometry(6.5, 24, 12, 0, TAU, 0, PI / 2), lead, 0, P.top + 3.5, -8).scale.y = 1.05; box(P.g, 0.7, 3.5, 0.7, pale, 0, P.top + 11, -8); sites.domes.push({ x: P.g.position.x - 8 * Math.sin(P.g.rotation.y), y: P.g.position.y, z: P.g.position.z - 8 * Math.cos(P.g.rotation.y), r: 6.5, drum0: P.top - 2.5, drum1: P.top + 3.5, tall: 1.05 }); } } }
  // Imperial War Museum: Portland-stone front, portico and dome (the former Bethlem Hospital)
  { const b = find('Imperial War Museum London'); if (b) { classical(b, '#ded7c4', 'regular', 'high', { sur: 'hood' }); const cx = (b.bb[0] + b.bb[2]) / 2, P = portico(b, cx, b.bb[1] - 30, 24, 11, 6, { base: 3, depth: 4 });
      if (P) { add(P.g, new THREE.CylinderGeometry(6.2, 6.6, 5.5, 20), pale, 0, P.top + 0.4, -7); add(P.g, new THREE.SphereGeometry(6.3, 24, 12, 0, TAU, 0, PI / 2), lead, 0, P.top + 3.2, -7).scale.y = 1.0; box(P.g, 0.7, 3.5, 0.7, pale, 0, P.top + 10.5, -7); sites.domes.push({ x: P.g.position.x - 7 * Math.sin(P.g.rotation.y), y: P.g.position.y, z: P.g.position.z - 7 * Math.cos(P.g.rotation.y), r: 6.3, drum0: P.top - 2.5, drum1: P.top + 3.2, tall: 1.0 }); } } }
  // County Hall and Burlington House: Portland stone
  { for (const b of buildings) if (/^(County Hall|The County Hall (North|East) Block|Burlington House)$/.test(b.n || '')) classical(b, '#e0d7c2', 'regular', 'high', { sur: 'hood' }); }
  // UCL Main Building (Grade I, Historic England 1113056): Portland-stone quadrangle around the Front Quad.
  // Wilkins central block: plain pedimented decastyle Corinthian portico on a high podium with imperial steps,
  // rusticated ground floor, console-bracketed sash windows and the octagonal drum + ribbed copper dome behind.
  {
    const copper = std(0x697c74, { roughness: 0.62, metalness: 0.24 }), copperRib = std(0x4e5f58, { roughness: 0.56, metalness: 0.28 });
    // Real Wilkins dome is weathered dark pewter-lead zinc with crisp standing seams (confirmed by Wikimedia ref photo).
    const domeMat = std(0x5b6163, { roughness: 0.55, metalness: 0.34 }), domeRib = std(0x3f4446, { roughness: 0.48, metalness: 0.4 });
    const darkIron = std(0x1b1e20, { roughness: 0.55, metalness: 0.45 }), globe = std(0xf5efdf, { roughness: 0.3, emissive: 0xfff0cc, emissiveIntensity: 0.35 }), wood = std(0x2a211a, { roughness: 0.7 }), glass = std(0x1e282d, { roughness: 0.15, metalness: 0.2 });
    const uclCenter = [-212, -2576];
    for (const b of buildings) {
      if (Math.hypot((b.bb[0] + b.bb[2]) / 2 - uclCenter[0], (b.bb[1] + b.bb[3]) / 2 - uclCenter[1]) > 185) continue;
      if (/^(Wilkins Building|North Wing|South Wing|Chadwick Building|North-West Wing|Physics Building)$/.test(b.n)) classical(b, b.n === 'Physics Building' ? '#dbd4c0' : '#e3dcc8', b.n === 'Wilkins Building' ? 'wide' : 'regular', 'high', { sur: 'hood' });
      else if (/^(North Observatory|South Observatory)$/.test(b.n)) { b.hand = true; b.style = 0; b.brick = false; b.col = '#d9d0ba'; b.seed = 999; b.cleanRoof = true; b.roofs = null; b.roof = 'dome'; b.skipDraw = true; }
    }
    // the two small listed entrance lodges framing the Gower Street gate are Portland stone too
    for (const b of buildings) {
      if (b.n) continue;
      const mx = (b.bb[0] + b.bb[2]) / 2, mz = (b.bb[1] + b.bb[3]) / 2;
      if (b.h <= 6 && Math.hypot(mx + 253.5, mz + 2547) < 16) { b.style = 0; b.brick = false; b.col = '#e3dcc8'; b.cleanRoof = false; }
    }
    // Cruciform Building opposite the quad: Alfred Waterhouse's warm terracotta red-brick Gothic revival block
    { const b = find('Cruciform Building'); if (b) { b.style = 0; b.brick = true; b.col = '#ae5239'; b.seed = 4; b.roof = 'parapet'; b.treat = { id: 'gothic-revival', bay: 'regular', ornament: 'high', groundFloor: 'civic', wall: 'brick', roof: 'parapet', confidence: 1 }; } }
    const b = find('Wilkins Building');
    if (b) {
      // Explicit central portico facing down the Front Quad; plain pediment (no sculpture group).
      // Pediment top ~19.2 m above quadGround matches EA 1 m LiDAR (p95 18.79 m, max 19.46 m).
      const quadGround = Math.max(hAt(-209, -2574), hAt(-213, -2571), hAt(-217, -2568));
      const P = portico(b, 0, 0, 26, 9.6, 10, { base: 3.9, depth: 5.2, backDepth: 14, pedRatio: 0.12, free: true, plain: true, y: quadGround, at: [-204.1, -2577.9, -0.832, 0.555, 16] });
      if (P) {
        const g = P.g, ry = g.rotation.y, base = 3.9, frontZ = 5.2 + 1;
        const cR = Math.cos(ry), sR = Math.sin(ry), gy0 = g.position.y, plat = (lx, lz, hw, hd, top, climb = 0.5) => { const wx = g.position.x + lx * cR + lz * sR, wz = g.position.z - lx * sR + lz * cR; addPlatform(wx, wz, hw, hd, gy0 + top, ry, climb); };
        // Authentic Wilkins Imperial Steps (confirmed against Wikimedia ref photo):
        // 1) Wide FULL-WIDTH upper flight descending from podium (3.9 m) to half-landing (1.95 m).
        const rise = 0.195, tread = 0.34, upper = 10, lower = 10, W = 28.0, landD = 2.4;
        for (let i = 0; i < upper; i++) {
          const top = base - (i + 1) * rise, zc = frontZ + i * tread + tread / 2;
          add(g, new THREE.BoxGeometry(W, Math.max(0.12, top), tread + 0.02), pale, 0, top / 2, zc);
          plat(0, zc, W / 2, tread / 2 + 0.01, Math.max(0.1, top), 0.5);
        }
        // 2) Wide stone terrace landing supported by the iconic SOLID BLANK CENTRAL RETAINING WALL (inscribed plaque)
        //    facing straight out into the quad (NO central lower flight!).
        const landY = 1.95, landZ = frontZ + upper * tread;
        const wallW = 19.6;
        add(g, new THREE.BoxGeometry(W + 0.8, landY, landD), pale, 0, landY / 2, landZ + landD / 2);
        plat(0, landZ + landD / 2, (W + 0.8) / 2, landD / 2, landY, 0.5);
        // Solid stone parapet + recessed inscribed plaque along the centre of the terrace front
        add(g, new THREE.BoxGeometry(wallW, 1.05, 0.48), pale, 0, landY + 0.52, landZ + landD - 0.24, true);
        plat(0, landZ + landD - 0.24, wallW / 2, 0.24, landY + 1.05, 0.45);
        add(g, new THREE.BoxGeometry(wallW + 0.2, 0.16, 0.62), pale, 0, landY + 1.12, landZ + landD - 0.24, true);
        // Recessed inscribed stone tablet along the centre of the terrace retaining wall
        { const tc = document.createElement('canvas'); tc.width = 512; tc.height = 96; const tx = tc.getContext('2d');
          tx.fillStyle = '#c8bfa6'; tx.fillRect(0, 0, 512, 96);
          tx.strokeStyle = '#9e947d'; tx.lineWidth = 5; tx.strokeRect(8, 8, 496, 80);
          tx.fillStyle = '#5c5342'; tx.font = '700 28px Georgia, serif'; tx.textAlign = 'center'; tx.textBaseline = 'middle';
          tx.fillText('UNIVERSITY COLLEGE LONDON', 256, 40);
          tx.font = '600 18px Georgia, serif'; tx.fillStyle = '#6f6552'; tx.fillText('FOUNDED MDCCCXXVI', 256, 68);
          const tt = new THREE.CanvasTexture(tc); tt.colorSpace = THREE.SRGBColorSpace;
          add(g, new THREE.BoxGeometry(8.5, 1.05, 0.08), std(0xffffff, { map: tt, roughness: 0.88 }), 0, landY * 0.55, landZ + landD + 0.02, false); }
        // the great doorway behind the columns, with a tall window on each side
        { const oak = std(0x3b2a20, { roughness: 0.7 }), pane = std(0x33414e, { roughness: 0.35 }), z = 0.55;
          add(g, new THREE.BoxGeometry(4.0, 6.3, 0.5), pale, 0, base + 3.15, z); add(g, new THREE.BoxGeometry(4.7, 0.5, 0.9), pale, 0, base + 6.5, z + 0.1); add(g, new THREE.BoxGeometry(2.9, 5.5, 0.12), oak, 0, base + 2.75, z + 0.26);
          for (const e of [-1, 1]) { for (const [y, h] of [[1.0, 1.4], [2.9, 1.8], [4.75, 1.1]]) add(g, new THREE.BoxGeometry(0.95, h, 0.08), std(0x4c382b, { roughness: 0.7 }), e * 0.7, base + y, z + 0.33); add(g, new THREE.SphereGeometry(0.07, 8, 6), M_GOLD, e * 0.13, base + 2.0, z + 0.42);
            for (const wx of [6.2, 10.4]) { add(g, new THREE.BoxGeometry(2.5, 4.8, 0.36), pale, e * wx, base + 3.4, z - 0.1); add(g, new THREE.BoxGeometry(2.9, 0.34, 0.7), pale, e * wx, base + 5.95, z); add(g, new THREE.BoxGeometry(1.8, 4.1, 0.1), pane, e * wx, base + 3.35, z + 0.08);
              add(g, new THREE.BoxGeometry(0.09, 4.1, 0.08), M_WHITE, e * wx, base + 3.35, z + 0.14); for (let k = 1; k < 5; k++) add(g, new THREE.BoxGeometry(1.8, 0.08, 0.08), M_WHITE, e * wx, base + 1.3 + k * 0.82, z + 0.14); } } }
        // 3) Twin FLANKING RETURN FLIGHTS descending LEFT and RIGHT alongside the podium face!
        const retW = 3.2;
        for (const e of [-1, 1]) {
          const rx0 = e * (wallW / 2 + retW / 2);
          // Cheek wall flanking the upper terrace return
          add(g, new THREE.BoxGeometry(0.55, 1.15, landD + 0.3), pale, e * (W / 2 + 0.15), landY + 0.55, landZ + landD / 2, true);
          plat(e * (W / 2 + 0.15), landZ + landD / 2, 0.275, (landD + 0.3) / 2, landY + 1.12, 0.45);
          for (let i = 0; i < lower; i++) {
            const top = landY - (i + 1) * rise, zc = landZ + landD + i * tread + tread / 2;
            add(g, new THREE.BoxGeometry(retW, Math.max(0.12, top), tread + 0.02), pale, rx0, top / 2, zc);
            plat(rx0, zc, retW / 2, tread / 2 + 0.01, Math.max(0.08, top), 0.5);
          }
          const lowEndZ = landZ + landD + lower * tread;
          // Outer cheek wall & end pier with globe lamp standard
          add(g, new THREE.BoxGeometry(0.5, 1.05, lower * tread + 0.4), pale, e * (W / 2 - 0.1), 0.9 + 0.35, landZ + landD + lower * tread / 2, true);
          plat(e * (W / 2 - 0.1), landZ + landD + lower * tread / 2, 0.25, lower * tread / 2 + 0.2, 1.78, 0.45);
          add(g, new THREE.BoxGeometry(0.9, 1.45, 0.9), pale, e * (wallW / 2), 0.72, landZ + landD + 0.45, true);
          plat(e * (wallW / 2), landZ + landD + 0.45, 0.45, 0.45, 1.45, 0.45);
          add(g, new THREE.BoxGeometry(0.85, 1.25, 0.85), pale, e * (W / 2 - 0.15), 0.62, lowEndZ + 0.35, true);
          plat(e * (W / 2 - 0.15), lowEndZ + 0.35, 0.425, 0.425, 1.25, 0.45);
          for (const [lx, lz, by] of [[e * (W / 2 - 0.15), lowEndZ + 0.35, 1.25], [e * (wallW / 2), landZ + landD + 0.45, 1.45], [e * (wallW / 2 - 0.1), frontZ + 0.3, base]]) {
            add(g, new THREE.CylinderGeometry(0.055, 0.08, 2.3, 8), darkIron, lx, by + 1.15, lz, true);
            add(g, new THREE.SphereGeometry(0.18, 10, 8), globe, lx, by + 2.42, lz, false);
            add(g, new THREE.BoxGeometry(0.32, 0.08, 0.32), darkIron, lx, by + 0.06, lz, true);
          }
        }
        // Big panelled double door on the podium behind the columns, with stone surround, brass hardware and lit fanlight
        const doorY = base;
        add(g, new THREE.BoxGeometry(4.0, 4.5, 0.3), std(0xd8cfb8, { roughness: 0.85 }), 0, doorY + 2.25, 0.12, false);
        add(g, new THREE.BoxGeometry(2.7, 3.55, 0.22), std(0x463528, { roughness: 0.66 }), 0, doorY + 1.78, 0.28, false);
        add(g, new THREE.BoxGeometry(0.08, 3.55, 0.24), std(0x281e17, { roughness: 0.7 }), 0, doorY + 1.78, 0.3, false);
        add(g, new THREE.BoxGeometry(2.7, 0.68, 0.20), std(0x4e6478, { roughness: 0.16, metalness: 0.35 }), 0, doorY + 3.88, 0.26, false);
        for (const e of [-1, 1]) { for (const yy of [0.85, 1.85, 2.85]) add(g, new THREE.BoxGeometry(1.05, 0.12, 0.08), std(0x5d4836, { roughness: 0.6 }), e * 0.72, doorY + yy, 0.32, false); add(g, new THREE.BoxGeometry(0.14, 0.14, 0.06), M_GOLD, e * 0.26, doorY + 1.45, 0.42, false); }
        add(g, new THREE.BoxGeometry(2.7, 0.26, 0.24), M_GOLD, 0, doorY + 0.13, 0.31, false);
        add(g, new THREE.BoxGeometry(3.1, 0.32, 0.42), pale, 0, doorY + 4.26, 0.28, true);
        add(g, new THREE.BoxGeometry(0.32, 4.1, 0.38), pale, -1.55, doorY + 2.05, 0.24, true);
        add(g, new THREE.BoxGeometry(0.32, 4.1, 0.38), pale, 1.55, doorY + 2.05, 0.24, true);
        // Solid masonry podium base bridging behind the portico pediment so the octagonal drum NEVER floats in mid-air.
        // Raise drum so the dark standing-seam dome rises visibly above the pediment apex (as in Wikimedia ref photo),
        // while staying close to EA 1 m LiDAR height (~31.7–34 m above quadGround).
        const dz0 = -8.6, drumBase = P.top - 1.2;
        add(g, new THREE.BoxGeometry(17.5, drumBase + 2.0, 13.0), pale, 0, (drumBase + 2.0) / 2, dz0 + 0.8, true);
        // Octagonal stone drum with narrow vertical arched windows & standing-seam pewter-lead dome
        add(g, new THREE.CylinderGeometry(6.4, 6.7, 5.2, 8), pale, 0, drumBase + 2.6, dz0);
        add(g, new THREE.CylinderGeometry(6.9, 6.9, 0.48, 8), pale, 0, drumBase + 5.25, dz0);
        for (let i = 0; i < 8; i++) {
          const ang = (i + 0.5) * PI / 4, wx = Math.sin(ang) * 6.12, wz = dz0 + Math.cos(ang) * 6.12;
          const wf = new THREE.Group(); wf.position.set(wx, drumBase + 2.8, wz); wf.rotation.y = ang; g.add(wf);
          add(wf, new THREE.BoxGeometry(1.18, 2.85, 0.14), glass, 0, 0, 0, false);
          add(wf, new THREE.BoxGeometry(1.42, 0.16, 0.22), pale, 0, 1.48, 0.04, true);
        }
        const domeY = drumBase + 5.4;
        const dome = add(g, new THREE.SphereGeometry(6.55, 28, 14, 0, TAU, 0, PI / 2), domeMat, 0, domeY, dz0); dome.scale.y = 1.04;
        for (let i = 0; i < 16; i++) { const rib = add(g, new THREE.TorusGeometry(6.58, 0.08, 6, 28, Math.PI), domeRib, 0, domeY, dz0, false); rib.scale.y = 1.04; rib.rotation.y = i * PI / 16; }
        const lanY = domeY + 6.55 * 1.04;
        add(g, new THREE.CylinderGeometry(1.25, 1.45, 3.0, 8), pale, 0, lanY + 1.0, dz0);
        add(g, new THREE.ConeGeometry(1.45, 1.6, 8), domeMat, 0, lanY + 3.2, dz0);
        add(g, new THREE.SphereGeometry(0.32, 10, 8), M_GOLD, 0, lanY + 4.15, dz0);
        // Iconic flagpole centered behind the pediment apex, with a textured rippling UCL banner
        add(g, new THREE.CylinderGeometry(0.06, 0.09, 10.5, 6), std(0xd8d8d5, { roughness: 0.45, metalness: 0.35 }), 0, P.top + 4.4, -1.6, true);
        { const fc = document.createElement('canvas'); fc.width = 256; fc.height = 160; const fx = fc.getContext('2d');
          fx.fillStyle = '#500778'; fx.fillRect(0, 0, 256, 160); fx.fillStyle = '#f2ede0'; fx.fillRect(0, 68, 256, 24); fx.fillStyle = '#c9a54a'; fx.fillRect(0, 64, 256, 5); fx.fillRect(0, 91, 256, 5);
          fx.fillStyle = '#f2ede0'; fx.font = '700 62px Georgia, serif'; fx.textAlign = 'center'; fx.textBaseline = 'middle'; fx.fillText('UCL', 128, 36);
          const ft = new THREE.CanvasTexture(fc); ft.colorSpace = THREE.SRGBColorSpace;
          const fg = new THREE.PlaneGeometry(2.35, 1.42, 10, 4), fv = fg.attributes.position;
          for (let i = 0; i < fv.count; i++) { const u = (fv.getX(i) + 1.175) / 2.35; fv.setZ(i, Math.sin(u * 6.5) * 0.14 * u); }
          fg.computeVertexNormals(); add(g, fg, new THREE.MeshStandardMaterial({ map: ft, roughness: 0.85, side: THREE.DoubleSide }), 1.18, P.top + 8.8, -1.6, false); }
      }
    }
    // North and South Wing semicircular rotundas: curved stone bays with giant Corinthian columns, entablature and
    // parapet facing into the quad (Historic England 1113056: "centre bays form projecting semi-rotundas").
    for (const [rx, rz, rnx, rnz] of [[-246, -2612, 0.59, 0.80], [-189, -2528, -0.57, -0.82]]) {
      const gy = hAt(rx, rz), rg = group(rx, rz, Math.atan2(rnx, rnz)), rr = 3.45;
      add(rg, new THREE.CylinderGeometry(rr, rr + 0.12, 12.4, 24), pale, 0, 6.2, 0, true);
      add(rg, new THREE.CylinderGeometry(rr + 0.12, rr + 0.12, 0.42, 24), pale, 0, 12.55, 0, true);
      add(rg, new THREE.CylinderGeometry(rr - 0.1, rr - 0.1, 3.8, 24), pale, 0, 14.66, 0, true);
      add(rg, new THREE.CylinderGeometry(rr + 0.42, rr + 0.42, 0.95, 24), pale, 0, 16.95, 0, true);
      add(rg, new THREE.CylinderGeometry(rr + 0.62, rr + 0.62, 0.28, 24), pale, 0, 17.56, 0, true);
      add(rg, new THREE.CylinderGeometry(rr + 0.1, rr + 0.1, 0.95, 24), pale, 0, 18.15, 0, true);
      for (const a of [-1.08, -0.36, 0.36, 1.08]) { const cx = Math.sin(a) * (rr + 0.28), cz = Math.cos(a) * (rr + 0.28);
        add(rg, new THREE.CylinderGeometry(0.42, 0.5, 6.9, 14), pale, cx, 10.85, cz, true);
        add(rg, new THREE.BoxGeometry(1.2, 0.35, 1.2), pale, cx, 7.18, cz, true);
        add(rg, new THREE.BoxGeometry(1.28, 0.48, 1.28), pale, cx, 14.42, cz, true); }
      // tall dark glazing bays between the columns on the curved front
      for (const a of [-0.72, 0, 0.72]) { const gx = Math.sin(a) * (rr - 0.04), gz = Math.cos(a) * (rr - 0.04), f = new THREE.Group(); f.position.set(gx, 0, gz); f.rotation.y = a; rg.add(f);
        add(f, new THREE.BoxGeometry(0.92, 3.2, 0.12), pale, 0, 3.1, 0, false);
        add(f, new THREE.BoxGeometry(0.68, 2.7, 0.14), glass, 0, 3.1, 0.03, false);
        add(f, new THREE.BoxGeometry(0.62, 2.1, 0.14), glass, 0, 10.7, 0.03, false);
        add(f, new THREE.BoxGeometry(0.82, 0.12, 0.16), pale, 0, 9.58, 0.02, false); }
      addPlatform(rx, rz, rr + 0.3, rr + 0.3, gy + 18.6, Math.atan2(rnx, rnz), 0.45);
    }
    // the two Grade II observatories in the quadrangle: textured Portland-stone drums with windows, doors and patinated copper domes
    const obsMap = surf.pic('river').clone(); obsMap.needsUpdate = true; obsMap.wrapS = obsMap.wrapT = THREE.RepeatWrapping; obsMap.repeat.set(3, 1);
    const obsN = surf.pic('river_n').clone(); obsN.needsUpdate = true; obsN.wrapS = obsN.wrapT = THREE.RepeatWrapping; obsN.repeat.set(3, 1);
    const obsR = surf.rough('river').clone(); obsR.needsUpdate = true; obsR.wrapS = obsR.wrapT = THREE.RepeatWrapping; obsR.repeat.set(3, 1);
    const obsStone = std(0xd8d0be, { roughness: 0.88, metalness: 0.02 });
    const obsPlinth = std(0x9a9282, { roughness: 0.90, metalness: 0.02 });
    const obsCopper = std(0x4b6a61, { roughness: 0.58, metalness: 0.22 });
    for (const nm of ['North Observatory', 'South Observatory']) {
      const o = find(nm); if (!o) continue;
      let cx = 0, cz = 0; for (const q of o.p) { cx += q[0]; cz += q[1]; } cx /= o.p.length; cz /= o.p.length;
      let rad = 0; for (const q of o.p) rad = Math.max(rad, Math.hypot(q[0] - cx, q[1] - cz));
      // Match total Observatory peak (stone drum + shallow ribbed dome) to EA 1 m LiDAR height o.h (4.1–4.4 m).
      const ap = rad * 0.924 + 0.05, domeH = Math.min(1.6, rad * 0.58), wallTop = Math.max(2.2, o.h - domeH + 0.15);
      const g = group(cx, cz, 0);
      add(g, new THREE.CylinderGeometry(rad + 0.14, rad + 0.24, 0.65, 8), obsPlinth, 0, 0.32, 0, true);
      add(g, new THREE.CylinderGeometry(rad, rad + 0.08, Math.max(1.2, wallTop - 0.65), 8), obsStone, 0, 0.65 + Math.max(1.2, wallTop - 0.65) / 2, 0, true);
      add(g, new THREE.CylinderGeometry(rad + 0.12, rad + 0.14, 0.14, 8), obsPlinth, 0, wallTop - 0.06, 0, true);
      // shallow octagonal dome on a stone ring with dark weathered copper ribs
      const dg = new THREE.Group(); dg.position.y = wallTop - 0.08; g.add(dg);
      add(dg, new THREE.CylinderGeometry(rad + 0.1, rad + 0.16, 0.24, 8), obsStone, 0, 0.12, 0, true);
      const dm = add(dg, new THREE.SphereGeometry(rad - 0.12, 32, 12, 0, TAU, 0, PI / 2), obsCopper, 0, 0.22, 0); dm.scale.y = domeH / Math.max(0.5, rad - 0.12);
      for (let i = 0; i < 8; i++) { const rib = add(dg, new THREE.TorusGeometry(rad - 0.11, 0.035, 6, 20, Math.PI), copperRib, 0, 0.22, 0, false); rib.scale.y = domeH / Math.max(0.5, rad - 0.12); rib.rotation.y = i * PI / 8; }
      add(dg, new THREE.CylinderGeometry(0.1, 0.15, 0.55, 8), pale, 0, domeH + 0.42, 0, true);
      add(dg, new THREE.SphereGeometry(0.13, 8, 6), M_GOLD, 0, domeH + 0.78, 0, false);
      // a door and windows on the faces toward the quad
      const face = (ang) => { const f = new THREE.Group(); f.rotation.y = ang; g.add(f); return f; };
      const angBase = Math.round((Math.atan2(-212 - cx, -2576 - cz) - PI / 8) / (PI / 4)) * (PI / 4) + PI / 8;   // square on to a face of the octagon
      const door = face(angBase);
      add(door, new THREE.BoxGeometry(1.08, 1.95, 0.14), pale, 0, 0.65 + 0.98, ap + 0.02, true);
      add(door, new THREE.BoxGeometry(0.84, 1.75, 0.16), wood, 0, 0.65 + 0.9, ap + 0.06, false);
      add(door, new THREE.BoxGeometry(1.18, 0.14, 0.2), pale, 0, 0.65 + 2.02, ap + 0.06, true);
      for (const da of [PI / 2, -PI / 2, PI]) {
        const wf = face(angBase + da);
        const wy = 0.65 + Math.min(1.15, (wallTop - 0.65) * 0.52);
        add(wf, new THREE.BoxGeometry(0.96, 1.15, 0.14), pale, 0, wy, ap + 0.02, true);
        add(wf, new THREE.BoxGeometry(0.72, 0.92, 0.16), glass, 0, wy, ap + 0.05, false);
        add(wf, new THREE.BoxGeometry(0.045, 0.92, 0.18), pale, 0, wy, ap + 0.06, false);
        add(wf, new THREE.BoxGeometry(0.72, 0.045, 0.18), pale, 0, wy, ap + 0.06, false);
        add(wf, new THREE.BoxGeometry(1.1, 0.1, 0.22), pale, 0, wy - 0.64, ap + 0.06, true);
      }
    }
    // benches around the Front Quad lawn, like the dark timber benches along the paths
    {
      const wood = std(0x463427, { roughness: 0.85 }), iron2 = std(0x1d2022, { roughness: 0.5, metalness: 0.45 });
      for (const [bx, bz] of [[-224, -2542.2], [-212, -2542.2], [-243.5, -2556], [-201, -2557]]) {
        const y = hAt(bx, bz), g = new THREE.Group(); g.position.set(bx, y, bz); g.rotation.y = Math.atan2(-222 - bx, -2560 - bz); scene.add(g);
        addPlatform(bx, bz, 0.95, 0.36, y + 0.5, g.rotation.y, 0.25);
        for (let i = 0; i < 5; i++) add(g, new THREE.BoxGeometry(1.85, 0.045, 0.085), wood, 0, 0.45, -0.17 + i * 0.085, true);
        for (let i = 0; i < 4; i++) add(g, new THREE.BoxGeometry(1.85, 0.085, 0.045), wood, 0, 0.62 + i * 0.115, -0.27, true);
        for (const e of [-1, 1]) { add(g, new THREE.BoxGeometry(0.07, 1.0, 0.07), iron2, e * 0.82, 0.5, -0.25, true); add(g, new THREE.BoxGeometry(0.07, 0.7, 0.07), iron2, e * 0.82, 0.35, 0.2, true); add(g, new THREE.BoxGeometry(0.07, 0.06, 0.62), iron2, e * 0.82, 0.68, -0.02, true); add(g, new THREE.BoxGeometry(0.07, 0.05, 0.58), iron2, e * 0.82, 0.25, 0.0, true); }
      }
    }
    // Gower Street gate: stone piers and open iron gates between the two stone lodges on the quad axis
    {
      const mx = -253.5, mz = -2547, tx = 0.53, tz = 0.848, ax = -0.848, az = 0.53;
      for (const e of [-1, 1]) {
        const px = mx + tx * e * 2.6, pz = mz + tz * e * 2.6, y = hAt(px, pz);
        add(scene, new THREE.BoxGeometry(0.82, 2.7, 0.82), pale, px, y + 1.35, pz, true).rotation.y = Math.atan2(tx, tz);
        add(scene, new THREE.BoxGeometry(1.02, 0.2, 1.02), pale, px, y + 2.78, pz, true).rotation.y = Math.atan2(tx, tz);
        addPlatform(px, pz, 0.41, 0.41, y + 2.88, Math.atan2(tx, tz), 0.45);
        add(scene, new THREE.SphereGeometry(0.24, 10, 8), pale, px, y + 3.05, pz, false);
        // open leaf swung inward along the path, made of dark iron bars
        const leaf = new THREE.Group(), lx = px - tx * e * 0.18, lz = pz - tz * e * 0.18;
        leaf.position.set(lx, y + 0.02, lz); leaf.rotation.y = Math.atan2(ax, az) + e * 0.15; scene.add(leaf);
        const len = 2.2, la = leaf.rotation.y;
        addPlatform(lx + Math.sin(la) * len / 2, lz + Math.cos(la) * len / 2, 0.12, len / 2, y + 2.05, la, 0.45);
        for (const yy of [0.16, 1.05, 1.9]) add(leaf, new THREE.BoxGeometry(0.06, 0.07, len), darkIron, 0, yy, len / 2, true);
        for (let i = 0; i <= 9; i++) { const zz = i * len / 9; add(leaf, new THREE.BoxGeometry(0.045, 1.95, 0.045), darkIron, 0, 1.02, zz, true); }
        for (let i = 0; i <= 9; i += 2) add(leaf, new THREE.ConeGeometry(0.05, 0.24, 6), darkIron, 0, 2.08, i * len / 9, false);
      }
    }
  }
  // Methodist Central Hall dome
  { const b = find('Methodist Central Hall'); if (b) { stone(b); const g = group(49, 143); g.position.y = b.base; sites.domes.push({ x: 49, y: b.base, z: 143, r: 12.6, drum0: 39, drum1: 47, tall: 0.95 }); add(g, new THREE.CylinderGeometry(12.5, 13, 8, 32), pale, 0, 43, 0); add(g, new THREE.SphereGeometry(12.6, 32, 14, 0, TAU, 0, PI / 2), lead, 0, 47, 0).scale.y = 0.95; add(g, new THREE.CylinderGeometry(1.6, 1.8, 5, 12), pale, 0, 60.5, 0); add(g, new THREE.SphereGeometry(1.2, 12, 8), M_GOLD, 0, 64, 0); } }
  // Tate Modern: the square brick chimney, full height
  { const b = find('Tate Modern'); if (b) { b.style = 1; b.col = '#8a5646'; const g = group(2177, -730, -footprintAngle(b)); g.position.y = b.base; sites.tate = { x: 2177, y: b.base, z: -730, ry: g.rotation.y }; box(g, 11.5, 93, 11.5, brick, 0, 46.5, 0); box(g, 12.6, 6, 12.6, std(0xcfe3ea, { roughness: 0.3 }), 0, 96, 0);
    for (const s of [-1, 1]) for (const o of [-3, 0, 3]) { box(g, 0.2, 62, 0.9, dark, s * 5.8, 55, o); box(g, 0.9, 62, 0.2, dark, o, 55, s * 5.8); } } }
  // Marble Arch and Wellington Arch: real openings instead of solid blocks
  function arch(name, w, h, d, mat, openings, quadriga) { const b = find(name); if (!b) return; b.hand = true; const x = (b.bb[0] + b.bb[2]) / 2, z = (b.bb[1] + b.bb[3]) / 2;
    let axis = 0, area = 1e18; for (let i = 0; i < 180; i++) { const t = i / 180 * PI, c = Math.cos(t), s2 = Math.sin(t), u = b.p.map(q => q[0] * c + q[1] * s2), v = b.p.map(q => q[1] * c - q[0] * s2), du = Math.max(...u) - Math.min(...u), dv = Math.max(...v) - Math.min(...v); if (du >= dv && du * dv < area) { area = du * dv; axis = t; } }   // long axis of the footprint
    const g = group(x, z, -axis);
    const s = new THREE.Shape([[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]].map(q => new THREE.Vector2(...q)));
    for (const [ox, ow, oh] of openings) { const hole = new THREE.Path(); hole.moveTo(ox - ow / 2, 0.05); hole.lineTo(ox - ow / 2, oh - ow / 2); hole.absarc(ox, oh - ow / 2, ow / 2, PI, 0, true); hole.lineTo(ox + ow / 2, 0.05); hole.closePath(); s.holes.push(hole); }
    add(g, new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 16 }), mat, 0, 0, -d / 2);
    box(g, w + 1.2, 0.9, d + 1.2, mat, 0, h * 0.76, 0); box(g, w * 0.8, 2.2, d * 0.85, mat, 0, h + 1.1, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const [ox, ow] of openings) for (const e of [-1, 1]) add(g, new THREE.CylinderGeometry(0.28, 0.34, h * 0.62, 10), mat, ox + e * (ow / 2 + 0.55), h * 0.4, sz * (d / 2 + 0.35));
    sites.arches.push({ x, y: g.position.y, z, ry: -axis, w, h, d, openings, quadriga, tone: mat.color.getHex() });
    const bb = b.bb, inside = e => [0, 2].every(i => e[i] >= bb[0] - 0.5 && e[i] <= bb[2] + 0.5 && e[i + 1] >= bb[1] - 0.5 && e[i + 1] <= bb[3] + 0.5);
    for (const [k, list] of eGrid) if (list.some(inside)) eGrid.set(k, list.filter(e => !inside(e)));   // drop the old solid outline
    b.prisms = [];
    b.solids = [];
    const a = -axis, ca = Math.cos(a), sa = Math.sin(a); const edges = [-w / 2, ...openings.flatMap(([ox, ow]) => [ox - ow / 2, ox + ow / 2]).sort((p, q) => p - q), w / 2];
    for (let i = 0; i < edges.length; i += 2) { const x0 = edges[i], x1 = edges[i + 1], c = [[x0, -d / 2], [x1, -d / 2], [x1, d / 2], [x0, d / 2]].map(([u, v]) => [x + u * ca + v * sa, z - u * sa + v * ca]);   // solid piers, open archways
      for (let k = 0; k < 4; k++) { const p = c[k], q = c[(k + 1) % 4]; gAdd(eGrid, Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1]), [p[0], p[1], q[0], q[1], true]); } }
    const i2 = buildings.indexOf(b); if (i2 >= 0) { b.p = [[x, z], [x + 0.01, z], [x, z + 0.01]]; } }
  arch('Marble Arch', 18, 12.5, 8.5, std(0xeeeae0), [[-5.6, 3.2, 6.2], [0, 5, 9], [5.6, 3.2, 6.2]], false);
  arch('Wellington Arch', 19, 17, 10, pale, [[0, 7.5, 12.5]], true);
  // The Cenotaph in the middle of Whitehall
  { const p = LM['The Cenotaph']; if (p) { const g = group(p.x, p.z, -0.12); sites.cenotaph = { x: p.x, y: g.position.y, z: p.z, ry: -0.12 }; box(g, 4.6, 1, 6.4, pale, 0, 0.5, 0); box(g, 3, 7.4, 4.6, pale, 0, 4.6, 0); box(g, 2.4, 1.4, 3.8, pale, 0, 9, 0); box(g, 1.6, 0.8, 2.8, pale, 0, 10.1, 0); // three flags hanging from each long side
    { const c = document.createElement('canvas'); c.width = 256; c.height = 128; const q = c.getContext('2d'); q.fillStyle = '#17316e'; q.fillRect(0, 0, 256, 128);
      const line = (w, col) => { q.strokeStyle = col; q.lineWidth = w; q.beginPath(); q.moveTo(0, 0); q.lineTo(256, 128); q.moveTo(256, 0); q.lineTo(0, 128); q.stroke(); }; line(28, '#f2f2f2'); line(10, '#c8102e');
      q.fillStyle = '#f2f2f2'; q.fillRect(104, 0, 48, 128); q.fillRect(0, 40, 256, 48); q.fillStyle = '#c8102e'; q.fillRect(114, 0, 28, 128); q.fillRect(0, 50, 256, 28);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.center.set(0.5, 0.5); t.rotation = Math.PI / 2; const flagMat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.85, side: THREE.DoubleSide });
      for (const s of [-1, 1]) for (const o of [-1, 0, 1]) { const f = new THREE.PlaneGeometry(0.95, 2.7, 8, 10), v = f.attributes.position; for (let i = 0; i < v.count; i++) v.setZ(i, Math.sin(v.getX(i) * 13) * 0.07 * (0.7 - v.getY(i) * 0.4)); f.computeVertexNormals(); const mesh = add(g, f, flagMat, s * 1.72, 3.4, o * 1.2); mesh.rotation.y = s * PI / 2; mesh.rotation.z = s * 0.02; } } gAdd(tGrid, p.x - 3, p.z - 3, p.x + 3, p.z + 3, [p.x, p.z, 2.6]); } }
  // Piccadilly Circus: the winged statue on its fountain, and a bank of bright screens
  { const p = LM['Piccadilly Circus']; const f0 = find('Shaftesbury Memorial Fountain'); if (f0) { f0.prisms = []; f0.solids = []; }
    if (p) { sites.piccadilly = { x: -256, y: hAt(-256, -950), z: -950 }; const g = group(-256, -950), alu = std(0xb9bec2, { metalness: 0.8, roughness: 0.35 }), bz = std(0x4d5a48, { metalness: 0.4, roughness: 0.55 });
      add(g, new THREE.CylinderGeometry(4.2, 4.6, 0.8, 8), pale, 0, 0.4, 0); add(g, new THREE.CylinderGeometry(2.2, 2.6, 1.2, 8), bz, 0, 1.4, 0); add(g, new THREE.CylinderGeometry(0.55, 1.1, 3.4, 8), bz, 0, 3.7, 0);
      
      let host = null, bd = 1e9; for (const b of buildings) { if (b.hand || b.h < 16) continue; const x = (b.bb[0] + b.bb[2]) / 2, z = (b.bb[1] + b.bb[3]) / 2; if (x > p.x || z > p.z + 10) continue; const d = Math.hypot(x - p.x, z - p.z); if (d < bd) { bd = d; host = b; } }
      const f = host && frontage(host, p.x, p.z); if (f) { const s = group(f.x + f.nx * 0.35, f.z + f.nz * 0.35, Math.atan2(f.nx, f.nz)); s.position.y = host.base; const w = Math.min(f.l - 1, 26), hs = [0xff3d6e, 0x2fd0ff, 0xffc02e, 0x7b5cff, 0x34e08a, 0xff7a2e];
        let k = 0; for (let row = 0; row < 2; row++) for (let i = 0; i < 3; i++) { const m = new THREE.MeshBasicMaterial({ color: hs[k++] }); add(s, new THREE.PlaneGeometry(w / 3 - 0.5, 4.4), m, -w / 2 + w / 6 + i * w / 3, 7.5 + row * 5, 0, false); add(s, new THREE.CircleGeometry(1.1, 20), new THREE.MeshBasicMaterial({ color: 0xffffff }), -w / 2 + w / 6 + i * w / 3 + (row ? 1.2 : -1.2), 7.5 + row * 5, 0.05, false); } } } }
  // Trafalgar Square fountains: luminous cerulean-slate water basins + crisp tiered stone & sprays
  const fWaterMat = new THREE.MeshStandardMaterial({ color: 0x3b6c88, roughness: 0.14, metalness: 0.12, envMapIntensity: 0.65 });
  for (const w of waters) { const x = (w.bb[0] + w.bb[2]) / 2, z = (w.bb[1] + w.bb[3]) / 2; if (Math.hypot(x - 197, z + 740) > 70) continue; const g = new THREE.Group(); g.position.set(x, w.y, z); scene.add(g); sites.fountains.push({ x, y: w.y, z });
    const bw = Math.max(8, Math.min(18, (w.bb[2] - w.bb[0]) * 0.48)), bd = Math.max(8, Math.min(18, (w.bb[3] - w.bb[1]) * 0.48));
    add(g, new THREE.CylinderGeometry(Math.max(bw, bd) + 0.6, Math.max(bw, bd) + 0.8, 0.55, 24), pale, 0, 0.22, 0);
    const wDisc = add(g, new THREE.CircleGeometry(Math.max(bw, bd) - 0.15, 24), fWaterMat, 0, 0.51, 0, false); wDisc.rotation.x = -PI / 2;
    add(g, new THREE.CylinderGeometry(0.8, 1.2, 2.2, 12), pale, 0, 1.25, 0); add(g, new THREE.CylinderGeometry(2.8, 1.2, 0.5, 20), pale, 0, 2.55, 0);
    const jet = new THREE.MeshStandardMaterial({ color: 0xeaf8ff, transparent: true, opacity: 0.68, roughness: 0.2 }); add(g, new THREE.ConeGeometry(0.5, 4.5, 10), jet, 0, 4.9, 0, false); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; add(g, new THREE.ConeGeometry(0.22, 2.2, 8), jet, Math.cos(a) * 4, 1.15, Math.sin(a) * 4, false); } }
})();

// ---------- close-up detail: real window ledges, parapets, roofs, chimneys, doors, shopfronts ----------
function soupBuilder() {
  const P = [], N = [], C = [], U = [];
  const col = new THREE.Color(), cache = new Map();
  const rgb = hex => { let v = cache.get(hex); if (!v) { col.set(hex); { const top = Math.max(col.r, col.g, col.b); if (top < 0.017) { const lift = 0.017 - top; col.r += lift; col.g += lift; col.b += lift * 1.12; } } cache.set(hex, v = [col.r, col.g, col.b]); } return v; };
  const I = [], state = { hide: 0 };
  const tri = (a, b, c, k) => { I.push(state.hide, state.hide, state.hide); const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l; for (const p of [a, b, c]) { P.push(p[0], p[1], p[2]); N.push(nx, ny, nz); C.push(k[0], k[1], k[2]); } };
  const quad = (a, b, c, d, hex, uv) => { const k = typeof hex === 'string' ? rgb(hex) : hex; tri(a, b, c, k); tri(a, c, d, k); if (uv) { const [u0, v0, u1, v1] = uv; U.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1); } };
  // a box sitting on a wall: centre (x,y,z), along-wall tangent (tx,tz), outward normal (nx,nz), width, height, depth
  const box = (x, y, z, tx, tz, nx, nz, w, h, d, hex, back) => { const k = rgb(hex), v = (a, b, c) => [x + tx * a * w / 2 + nx * c * d / 2, y + b * h / 2, z + tz * a * w / 2 + nz * c * d / 2];
    const f = (a, b, c, e) => { const p = [v(...a), v(...b), v(...c), v(...e)]; const mx = (p[0][0] + p[2][0]) / 2 - x, my = (p[0][1] + p[2][1]) / 2 - y, mz = (p[0][2] + p[2][2]) / 2 - z; const ux = p[1][0] - p[0][0], uy = p[1][1] - p[0][1], uz = p[1][2] - p[0][2], wx = p[2][0] - p[0][0], wy = p[2][1] - p[0][1], wz = p[2][2] - p[0][2]; if ((uy * wz - uz * wy) * mx + (uz * wx - ux * wz) * my + (ux * wy - uy * wx) * mz < 0) p.reverse(); quad(p[0], p[1], p[2], p[3], k); };
    f([-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]); f([-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]); f([-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]); f([1, -1, 1], [1, 1, 1], [1, 1, -1], [1, -1, -1]); f([-1, -1, 1], [1, -1, 1], [1, -1, -1], [-1, -1, -1]); if (back) f([-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1]); };
  const mesh = mat => { if (!P.length) return null; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); if (U.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); if (I.some(v => v)) g.setAttribute('aHide', new THREE.Float32BufferAttribute(I, 1)); const m = new THREE.Mesh(g, mat); if (mat.userData.depth) m.customDepthMaterial = mat.userData.depth; return m; };
  // pieces drawn through swap(id, ...) vanish while that building is shown in full detail
  const swap = (id, fn) => { const was = state.hide; state.hide = id + 1; fn(); state.hide = was; };
  const mark = id => { state.hide = id + 1; };
  return { quad, box, tri, rgb, mesh, swap, mark };
}
const decorMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
decorMat.onBeforeCompile = sh => {
  Object.assign(sh.uniforms, lampPool);
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPosD; varying vec3 vWNrmD;').replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 wpD = modelMatrix * vec4(transformed, 1.0); vWPosD = wpD.xyz; vWNrmD = normalize(mat3(modelMatrix) * objectNormal); }');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + LAMP_DECL + 'varying vec3 vWPosD; varying vec3 vWNrmD;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + LAMP_EVAL('vWPosD', 'vWNrmD'));
};
const decorHideMat = decorMat.clone();
decorHideMat.onBeforeCompile = sh => {
  Object.assign(sh.uniforms, lampPool, { uHide: facadeUniforms.uHide });
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aHide; uniform sampler2D uHide; varying vec3 vWPosD; varying vec3 vWNrmD;').replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 wpD = modelMatrix * vec4(transformed, 1.0); vWPosD = wpD.xyz; vWNrmD = normalize(mat3(modelMatrix) * objectNormal); }\nif (aHide > 0.5) { int hid = int(aHide + 0.5) - 1; if (texelFetch(uHide, ivec2(hid % 256, hid / 256), 0).r > 0.5) gl_Position = vec4(0.0, 0.0, -2.0, 1.0); }');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + LAMP_DECL + 'varying vec3 vWPosD; varying vec3 vWNrmD;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + LAMP_EVAL('vWPosD', 'vWNrmD'));
};
decorHideMat.customProgramCacheKey = () => 'decorhide';
// swapped-out pieces must also vanish from the shadow maps, or they shade everything behind them
function hiddenDepth(key, attr, test) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = sh => { sh.uniforms.uHide = facadeUniforms.uHide; sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float ' + attr + '; uniform sampler2D uHide;').replace('#include <project_vertex>', '#include <project_vertex>\n' + test); };
  m.customProgramCacheKey = () => key; return m;
}
decorHideMat.userData.depth = hiddenDepth('decorhidedepth', 'aHide', 'if (aHide > 0.5) { int hid = int(aHide + 0.5) - 1; if (texelFetch(uHide, ivec2(hid % 256, hid / 256), 0).r > 0.5) gl_Position = vec4(0.0, 0.0, -2.0, 1.0); }');
// is a ground-level wall actually visible? Height tiers sit inside their own footprint, so that alone doesn't hide them
function wallOpen(b, x, z, y) { const o = buildingAt(x, z); if (!o) return true; if (o !== b) return false; return !!b.prisms && !b.prisms.some(pr => pr[1] <= y && pr[2] > y + 1 && pip(pr[0], x, z)); }
const SIGNS = ['#1f3b2c', '#7a3b1e', '#0f5c42', '#1d2a52', '#6e2848', '#7e1f1f', '#20150f', '#12303f', '#2b2b2b', '#4a5a1c', '#0d4474', '#3b2b52', '#4a2c1d', '#5a1426', '#e8e2d2', '#33373c'];
// Real London chain/category fascia palettes (fascia [bg, ink, awning, sans]) so high streets read as London
// rather than every shop drawing a random colour. Not logos: just the painted colour families of the actual brands.
const BRAND_STYLES = [
  [/pret a manger|\bpret\b/, '#6d1f2f', '#f6ead6', '#6d1f2f', true],
  [/tesco/, '#00539f', '#ffffff', '#00539f', true],
  [/sainsbury/, '#f06c00', '#ffffff', '#f06c00', true],
  [/starbucks/, '#006241', '#ffffff', '#006241', true],
  [/\bcosta\b/, '#6b1c2e', '#ffffff', '#6b1c2e', true],
  [/caff[eè] nero/, '#1c2d52', '#e7d6a8', '#1c2d52', true],
  [/greggs/, '#0064a4', '#ffe000', '#0064a4', true],
  [/subway/, '#173a2b', '#f4d23c', '#173a2b', true],
  [/mcdonald/, '#27251f', '#ffc72c', '#a11a24', true],
  [/\bkfc\b|kentucky fried/, '#a51b1b', '#ffffff', '#a51b1b', true],
  [/pizzaexpress/, '#25201c', '#f3ead8', '#6a1b1f', true],
  [/nando/, '#1c1c1c', '#e23b33', '#a5231d', true],
  [/\bitsu\b/, '#16191b', '#f5f1e6', '#16191b', true],
  [/wasabi/, '#0b5d3b', '#ffffff', '#0b5d3b', true],
  [/\bleon\b/, '#e8b03a', '#1c1a17', '#e8b03a', true],
  [/joe & the juice/, '#2b2c2f', '#f4f0e6', '#34353a', true],
  [/^paul\b/, '#3a2418', '#f1e3c8', '#3a2418', true],
  [/black sheep coffee/, '#151515', '#f2efe6', '#151515', true],
  [/gail'?s/, '#f0e8d8', '#2a231c', '#e6dcc8', true],
  [/^pure\b/, '#2f5a3a', '#f2efe6', '#2f5a3a', true],
  [/holland & barrett/, '#00543d', '#ffffff', '#00543d', true],
  [/^boots/, '#0b2c6b', '#ffffff', '#0b2c6b', true],
  [/superdrug/, '#1b3f94', '#ffffff', '#e2077a', true],
  [/wh ?smith/, '#1e3b8a', '#ffffff', '#1e3b8a', true],
  [/ryman/, '#b5121b', '#ffffff', '#b5121b', true],
  [/vodafone/, '#e60000', '#ffffff', '#e60000', true],
  [/^ee\b/, '#0a9e8f', '#ffffff', '#0a9e8f', true],
  [/^o2\b/, '#0019a5', '#ffffff', '#0019a5', true],
  [/barclays/, '#009fd4', '#ffffff', '#009fd4', true],
  [/hsbc/, '#c8102e', '#ffffff', '#c8102e', true],
  [/lloyds/, '#006a4d', '#ffffff', '#006a4d', true],
  [/natwest/, '#5a2d81', '#ffffff', '#5a2d81', true],
  [/santander/, '#ec0000', '#ffffff', '#ec0000', true],
  [/halifax/, '#005eb8', '#ffffff', '#005eb8', true],
  [/nationwide/, '#004b8d', '#ffd100', '#004b8d', true],
  [/william hill/, '#0a2e6b', '#ffe680', '#0a2e6b', true],
  [/ladbrokes/, '#d81e27', '#ffffff', '#d81e27', true],
  [/co-?op/, '#00a3e0', '#ffffff', '#00a3e0', true],
  [/waitrose/, '#6c8c3b', '#ffffff', '#6c8c3b', true],
  [/marks ?& ?spencer|\bm&s\b/, '#1b3d2f', '#f3eee2', '#1b3d2f', true],
  [/selfridges/, '#f2d21b', '#1b1b1b', '#1b1b1b', true],
  [/harrods/, '#1f3d2b', '#d9b45a', '#1f3d2b', true],
  [/snappy snaps/, '#f4c300', '#1b1b1b', '#f4c300', true],
  [/specsavers/, '#0b7d3e', '#ffffff', '#0b7d3e', true],
  [/vision express/, '#0e4c92', '#ffffff', '#0e4c92', true],
  [/card factory/, '#d21f3c', '#ffffff', '#d21f3c', true],
  [/poundland/, '#e30613', '#ffffff', '#e30613', true],
  [/screwfix/, '#1c3f94', '#ffffff', '#1c3f94', true],
  [/argos/, '#d81e27', '#ffffff', '#d81e27', true],
  [/currys/, '#0b2d5c', '#ffffff', '#0b2d5c', true],
  [/primark/, '#0e4c92', '#ffffff', '#0e4c92', true],
  [/sports direct/, '#0b2d5c', '#ffffff', '#0b2d5c', true],
  [/\bhmv\b/, '#e4002b', '#ffffff', '#e4002b', true],
  [/waterstones/, '#1d3a5f', '#f4e9c8', '#1d3a5f', false],
  [/whittard/, '#1f3b2c', '#e7d7a8', '#1f3b2c', false],
  [/jo malone/, '#1b1a17', '#e8dcc2', '#1b1a17', true],
  [/clarks/, '#1b1b1b', '#f4f0e6', '#1b1b1b', true],
  [/schuh/, '#151515', '#f4d23c', '#151515', true],
  [/john lewis/, '#1f3b2c', '#f2efe6', '#1f3b2c', true],
  [/debenhams/, '#1c1c1c', '#e6c36a', '#1c1c1c', true],
];
const KIND_STYLES = {
  cafe: [['#4a2d20', '#f4e7cd'], ['#3b2a22', '#f2e3c8'], ['#274234', '#f3ead4']],
  restaurant: [['#7a1f1f', '#f7ead0'], ['#5e2b13', '#ffe6b0'], ['#2f2f3a', '#f1e7d0'], ['#1f4f3a', '#f4eed8']],
  pub: [['#1f3b2c', '#e9d8a6'], ['#3a1d18', '#f0d9a8'], ['#1b2333', '#e8d8b0'], ['#4b1d22', '#f2e3c8']],
  bar: [['#1b1b22', '#e8d8b0'], ['#2b1f3a', '#f0e2c0']],
  fast_food: [['#2b2b2b', '#ffe075'], ['#8e2a1f', '#fff1d0'], ['#1d3d2c', '#f4d23c']],
  bakery: [['#e8d9b5', '#3a2418']],
  chemist: [['#0f5c42', '#ffffff'], ['#0b5a63', '#ffffff'], ['#0b4a75', '#ffffff']],
  convenience: [['#1d3a8a', '#ffffff'], ['#234b8a', '#ffe7a8'], ['#0e5a4a', '#ffffff']],
  supermarket: [['#1d3a8a', '#ffffff'], ['#0e5a4a', '#ffffff']],
  books: [['#1f3b2c', '#e7d7a8'], ['#2a2b33', '#f0e6cf']],
  clothes: [['#1c1d21', '#f2eee4'], ['#3a2b33', '#f2eee4'], ['#1e3248', '#f2eee4']],
  fashion_accessories: [['#3a2b33', '#f2eee4'], ['#1c1d21', '#f2eee4']],
  shoes: [['#3c2a20', '#f2e6d2']],
  jewelry: [['#1b2b4a', '#e6cd86'], ['#1d1c1a', '#e6cd86']],
  florist: [['#254a2e', '#f6e6e8'], ['#2d3d2b', '#f7e7d9']],
  department_store: [['#191919', '#e8d9a8'], ['#1f3b2c', '#f2efe6']],
  gift: [['#5a2848', '#f6ead6'], ['#1d4b5a', '#f6ead6']],
  health_food: [['#0f5c42', '#ffffff']],
  optician: [['#0b5a63', '#ffffff'], ['#1b2f6b', '#ffffff']],
  mobile_phone: [['#111111', '#f2efe6'], ['#1b2f6b', '#ffffff']],
  estate_agent: [['#1b2f6b', '#ffffff'], ['#204a2d', '#f2efe6']],
  hairdresser: [['#2a2a35', '#f2e8d8'], ['#3d2436', '#f2e8d8']],
  bank: [['#1b2f6b', '#ffffff']],
  post_office: [['#c8102e', '#ffffff']],
  charity: [['#1f5c8a', '#ffffff'], ['#7a1f2e', '#ffffff']],
  frame: [['#3a2b20', '#f4ead0']],
};
const nameHash = n => { let h = 7; for (const ch of String(n)) h = (h * 31 + ch.charCodeAt(0)) % 9973; return h; };
const shopStyle = (name, kind) => {
  const n = String(name || '').toLowerCase().trim();
  for (const [re, bg, ink, aw, sans] of BRAND_STYLES) if (re.test(n)) return { bg, ink, aw, sans };
  const list = KIND_STYLES[kind];
  if (list) { const [bg, ink] = list[nameHash(name) % list.length]; return { bg, ink, aw: bg, sans: false }; }
  const bg = SIGNS[nameHash(name) % SIGNS.length], ink = bg === '#e8e2d2' ? '#23211d' : '#f4ead0';
  return { bg, ink, aw: bg === '#e8e2d2' ? '#8a1f1f' : bg, sans: false };
};
const signCol = (n, kind) => shopStyle(n, kind).bg;
let shopEdges = null;
function findShopWalls() {
  shopEdges = new Map();
  for (const [x, z, n, kind] of (data.sh || [])) {
    let best = null, bd = 14;
    const near = new Set(); for (const dx of [-12, 0, 12]) for (const dz of [-12, 0, 12]) for (const b of gGet(bGrid, x + dx, z + dz)) if (!b.hand && b.style !== 2 && x > b.bb[0] - 12 && x < b.bb[2] + 12 && z > b.bb[1] - 12 && z < b.bb[3] + 12) near.add(b);
    for (const b of near) (b.prisms || [[b.p, 0, b.h]]).forEach(([poly, y0, y1], pi) => { if (y0 >= 0.1 || y1 < 3.7) return; let area = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; area += a[0] * c[1] - c[0] * a[1]; } const sg = area > 0 ? 1 : -1;
      for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 2) continue; const q = closestOnSeg(a[0], a[1], c[0], c[1], x, z); let d = Math.hypot(q[0] - x, q[1] - z); if (d >= bd) continue;
        const nx = sg * (c[1] - a[1]) / L, nz = -sg * (c[0] - a[0]) / L, mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2; if (!wallOpen(b, mx + nx * 0.9, mz + nz * 0.9, 0)) continue; if (!onRoad(q[0] + nx * 5, q[1] + nz * 5, 4.5)) d += 5;
        if (d < bd) { bd = d; best = [b, pi * 4096 + i, Math.hypot(q[0] - a[0], q[1] - a[1])]; } } });
    if (best) { const key = best[0].id + ':' + best[1]; let a = shopEdges.get(key); if (!a) shopEdges.set(key, a = []); a.push({ s: best[2], n, kind }); }
  }
}
// which ground-floor bays on this wall are real shops: one carries the sign, an empty neighbour widens its frontage
function shopPlan(b, pi, i, lo, hi, ua, uc) {
  if (!shopEdges) findShopWalls();
  const list = shopEdges.get(b.id + ':' + (pi * 4096 + i)), n = bayCount(hi - lo, 3.3); if (!list || !n) return null;
  const plan = new Array(n).fill(null), bw = (hi - lo) / n;
  for (const sh of list) { const k = clamp(Math.floor((ua + sh.s * Math.sign(uc - ua) - lo) / bw), 0, n - 1);
    for (const d of [0, 1, -1, 2, -2]) if (k + d >= 0 && k + d < n && !plan[k + d]) { plan[k + d] = { n: sh.n, kind: sh.kind, sign: true }; break; } }
  for (let k = 0; k < n; k++) if (plan[k] && plan[k].sign) for (const d of [1, -1]) if (k + d >= 0 && k + d < n && !plan[k + d]) { plan[k + d] = { n: plan[k].n, kind: plan[k].kind, sign: false }; break; }
  return plan;
}
function signAtlas(signs) {
  const rows = Math.ceil(signs.length / 2), c = document.createElement('canvas'); c.width = 1024; c.height = rows * 80; const g = c.getContext('2d'); g.textAlign = 'center'; g.textBaseline = 'middle';
  signs.forEach((sg, i) => { const x = (i % 2) * 512, y = Math.floor(i / 2) * 80, st = shopStyle(sg.n, sg.kind), bg = st.bg, ink = st.ink; g.fillStyle = bg; g.fillRect(x, y, 512, 80); g.strokeStyle = st.sans ? 'rgba(255,255,255,0.22)' : '#c9a85a'; g.lineWidth = 3; g.strokeRect(x + 6, y + 6, 500, 68);
    const text = sg.n.toUpperCase(); let size = 44; const face = st.sans ? 'Arial, Helvetica, sans-serif' : 'Georgia, serif'; do { g.font = `600 ${size -= 2}px ${face}`; } while (size > 16 && g.measureText(text).width > 460); g.fillStyle = ink; g.fillText(text, x + 256, y + 40, 464);
    sg.uv = [x / 1024 + 0.001, 1 - (y + 79) / c.height, (x + 511) / 1024, 1 - (y + 1) / c.height]; });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t;
}
function decorate(list) {
  const D = soupBuilder(), S = soupBuilder(), shade = new THREE.Color(), signs = [];
  for (const b of list) {
    if (b.hand || b.style === 2) continue;
    const prisms = b.prisms || [[b.p, 0, b.h]], wallHex = b.col, modern = b.style === 1, plain = b.seed >= 998, brickish = b.brick;
    const light = '#' + shade.set(wallHex).lerp(new THREE.Color(0xf4efe2), brickish ? 0.75 : 0.35).getHexString(), trim = brickish || !modern ? '#ece6d6' : '#d5dade';
    const mansard = !b.roofs && !modern && !plain && !b.civic && b.h >= 6 && polyArea(b.p) >= 30 && (b.roof ? /mansard|gambrel/.test(b.roof) : b.seed % 3 === 0), door = ['#14251c', '#1a1f33', '#4a1218', '#101010', '#23434a'][b.seed % 5], awn = ['#9c2b2b', '#1f5b46', '#1d3a66', '#c9772a', '#3a3a3a'][(b.seed * 7) % 5];
    let sills = 0;
    for (let pi = 0; pi < prisms.length; pi++) {
      const [poly, y0, y1] = prisms[pi]; if (y1 - y0 < 1) continue;
      let area = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; area += a[0] * c[1] - c[0] * a[1]; }
      const sg = area > 0 ? 1 : -1, top = b.base + y1;
      let cx = 0, cz = 0; for (const q of poly) { cx += q[0]; cz += q[1]; } cx /= poly.length; cz /= poly.length;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], c = poly[(i + 1) % poly.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 1.6) continue;
        const nx = sg * (c[1] - a[1]) / L, nz = -sg * (c[0] - a[0]) / L, tx = nz, tz = -nx, mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
        // Dress St Paul's as monumental Wren Baroque Portland stone: tall arched cathedral bays, pilasters & cornices (no residential flower boxes!).
        const checkY = y1 - y0 > 6 ? Math.min(y1 - 1.5, Math.max(y0 + 1.2, 5.5)) : y0;
        const open = b.cathedral ? (L >= 3.2) : (y0 >= 0.1 || wallOpen(b, mx + nx * 0.9, mz + nz * 0.9, checkY)); if (!open && y0 < 0.1) continue;
        // parapet with a coping stone, or a slate mansard with dormer windows
        if (mansard && pi === prisms.length - 1 && L > 4) {
          const ix = -nx * 1.5, iz = -nz * 1.5; D.quad([a[0], top, a[1]], [c[0], top, c[1]], [c[0] + ix, top + 2.6, c[1] + iz], [a[0] + ix, top + 2.6, a[1] + iz], '#4c5663');
          D.box(mx + ix, top + 2.68, mz + iz, tx, tz, nx, nz, L, 0.18, 0.35, '#3a424d');
          D.swap(b.id, () => { for (let s = 2.2; s < L - 1.8; s += 3.3) { const x = a[0] + (c[0] - a[0]) * s / L - nx * 0.55, z = a[1] + (c[1] - a[1]) * s / L - nz * 0.55; D.box(x, top + 1.25, z, tx, tz, nx, nz, 1.15, 1.45, 0.9, trim); D.box(x + nx * 0.47, top + 1.2, z + nz * 0.47, tx, tz, nx, nz, 0.75, 0.95, 0.04, '#2f4350'); D.box(x, top + 2.06, z, tx, tz, nx, nz, 1.4, 0.18, 1.15, '#3a424d'); } });
        } else {
          const para = () => { D.box(mx - nx * 0.12, top + 0.38, mz - nz * 0.12, tx, tz, nx, nz, L, 0.76, 0.28, wallHex, true); D.box(mx - nx * 0.08, top + 0.83, mz - nz * 0.08, tx, tz, nx, nz, L + 0.12, 0.16, 0.5, trim, true); }; b.civic ? D.swap(b.id, para) : para();
        }
        if (!open) continue;
        D.swap(b.id, () => D.box(mx + nx * 0.12, top - 0.55, mz + nz * 0.12, tx, tz, nx, nz, L + 0.1, 0.28, 0.3, trim));   // projecting cornice
        const street = y0 < 0.1 && onRoad(mx + nx * 5, mz + nz * 5, 4.5), g0 = hAt(mx, mz) - b.base;
        if (y0 < 0.1) D.box(mx + nx * 0.07, b.base + g0 + 0.25, mz + nz * 0.07, tx, tz, nx, nz, L, 0.6, 0.14, brickish ? '#c9bfae' : '#a99f8e');   // plinth
        const ua = a[0] * tx + a[1] * tz, uc = c[0] * tx + c[1] * tz, lo = Math.min(ua, uc), hi = Math.max(ua, uc);
        const atU = (u, out) => { const t = (u - ua) / (uc - ua || 1e-6); return [a[0] + (c[0] - a[0]) * t + nx * out, a[1] + (c[1] - a[1]) * t + nz * out]; };
        if (!modern) {
          if (y0 < 0.1 && y1 > 8) D.swap(b.id, () => D.box(mx + nx * 0.1, b.base + 4.32, mz + nz * 0.1, tx, tz, nx, nz, L, 0.2, 0.24, trim));   // string course over the ground floor
          // ledges and hoods exactly under and over the painted windows
          const nb = bayCount(hi - lo, 3.3), bw = (hi - lo) / (nb || 1);
          for (let k = 0; k < nb && sills < 320; k++) {
            const u = lo + (k + 0.5) * bw; for (let f = 0; f < 12; f++) { const gv = 0.4 + (f + 0.3) * 3.5; if (!plain && gv < 4.3) continue; const yb = Math.max(gv, y0 + 0.3, g0 + 0.5), yt = Math.min(0.4 + (f + 0.86) * 3.5, y1 - 0.5); if (yt - yb < 0.8) continue;
              const [x, z] = atU(u, 0.11); D.swap(b.id, () => { D.box(x, b.base + yb - 0.1, z, tx, tz, nx, nz, bw * 0.4 + 0.34, 0.13, 0.26, trim); D.box(x, b.base + yt + 0.17, z, tx, tz, nx, nz, bw * 0.4 + 0.3, 0.2, 0.17, light); }); sills++;
              const h = hashAt(k * 3.1 + b.seed, f * 7.7);
              if (h < 0.09 && !b.civic && !b.cathedral && !b.hand) {
                // Realistic window planter: dark trough + soil + varied muted trailing greenery (no solid Lego blocks!)
                D.box(x + nx * 0.08, b.base + yb + 0.06, z + nz * 0.08, tx, tz, nx, nz, 1.25, 0.18, 0.22, '#3d332b');
                D.box(x + nx * 0.08, b.base + yb + 0.15, z + nz * 0.08, tx, tz, nx, nz, 1.18, 0.04, 0.18, '#261e17');
                for (let gi = -2; gi <= 2; gi++) {
                  const gx = x + nx * (0.09 + (gi & 1) * 0.025) + tx * gi * 0.22, gz = z + nz * (0.09 + (gi & 1) * 0.025) + tz * gi * 0.22;
                  D.box(gx, b.base + yb + 0.22 + ((gi + 2) % 3) * 0.03, gz, tx, tz, nx, nz, 0.24, 0.14 + (gi & 1) * 0.06, 0.16, gi % 2 === 0 ? '#334a26' : '#425d30', true);
                  if (h < 0.04 && gi % 2 === 0) D.box(gx + nx * 0.03, b.base + yb + 0.30, gz + nz * 0.03, tx, tz, nx, nz, 0.1, 0.07, 0.08, gi === 0 ? '#8c3b4c' : '#9c6c79', true);
                }
              }
              else if (f === 1 && b.seed % 4 === 1) { const [x2, z2] = atU(u, 0.45); D.box(x2, b.base + yb - 0.28, z2, tx, tz, nx, nz, 2.1, 0.14, 0.9, trim); D.box(x2 + nx * 0.43, b.base + yb + 0.62, z2 + nz * 0.43, tx, tz, nx, nz, 2.1, 0.07, 0.07, '#17191b', true); for (let r = -3; r <= 3; r++) D.box(x2 + nx * 0.43 + tx * r * 0.34, b.base + yb + 0.2, z2 + nz * 0.43 + tz * r * 0.34, tx, tz, nx, nz, 0.05, 0.85, 0.05, '#17191b'); } } }
        } else if (L > 5) { for (let u = Math.ceil(lo / 6.4) * 6.4; u < hi; u += 6.4) { const [x, z] = atU(u, 0.14); D.swap(b.id, () => D.box(x, b.base + (y0 + y1) / 2, z, tx, tz, nx, nz, 0.22, y1 - y0 - 0.4, 0.28, trim)); } }
        if (L > 7 && (b.seed + i) % 4 === 0) { const [x, z] = atU(lo + 0.35, 0.14); D.box(x, b.base + (y0 + y1) / 2, z, tx, tz, nx, nz, 0.14, y1 - y0, 0.14, '#2b2e31'); }   // drainpipe
        const plan = y0 < 0.1 ? shopPlan(b, pi, i, lo, hi, ua, uc) : null;
        if (y0 > 0.1 || (!plan && (plain || !street))) continue;
        // street frontage: real shops with their names and awnings, otherwise front doors with steps and railings
        const ng = bayCount(hi - lo, 3.3), gw = (hi - lo) / (ng || 1);
        for (let k = 0; k < ng; k++) {
          const u = lo + (k + 0.5) * gw, hw = gw * 0.47, [x, z] = atU(u, 0), gy = hAt(x + nx, z + nz), h = hashAt(k * 5.3, b.seed * 1.9), use = plan && plan[k];
          if (plan) {
            if (!use || gy > b.base + 2.0 || y1 < 3.9) continue;
            const st = shopStyle(use.n, use.kind), sc = st.bg, yy = b.base + 3.42, p = (du, y) => [x + tx * du + nx * 0.3, y, z + tz * du + nz * 0.3];
            if (use.sign) signs.push({ n: use.n, kind: use.kind, q: [p(-hw, yy), p(hw, yy), p(hw, yy + 0.62), p(-hw, yy + 0.62)] });
            D.box(x + nx * 0.15, yy + 0.31, z + nz * 0.15, tx, tz, nx, nz, gw * 0.98, 0.76, 0.26, sc);
            D.swap(b.id, () => D.box(x + nx * 0.1 + tx * gw * 0.49, b.base + 1.9, z + nz * 0.1 + tz * gw * 0.49, tx, tz, nx, nz, 0.2, 3.8, 0.2, trim));
            const food = /cafe|restaurant|bakery|ice_cream|coffee|deli/.test(use.kind);
            if (food ? h < 0.75 : hashAt(k, b.seed) < 0.22) { const q = (du, out, y) => [x + tx * du + nx * out, y, z + tz * du + nz * out], aw = st.aw || awn; D.quad(q(-hw, 0.25, b.base + 3.35), q(hw, 0.25, b.base + 3.35), q(hw, 1.35, b.base + 2.72), q(-hw, 1.35, b.base + 2.72), aw); D.quad(q(-hw, 1.35, b.base + 2.72), q(hw, 1.35, b.base + 2.72), q(hw, 1.36, b.base + 2.48), q(-hw, 1.36, b.base + 2.48), aw); D.quad(q(-hw, 1.365, b.base + 2.52), q(hw, 1.365, b.base + 2.52), q(hw, 1.365, b.base + 2.47), q(-hw, 1.365, b.base + 2.47), st.ink || '#efe9da'); }
            if (/cafe|restaurant|pub/.test(use.kind) && h > 0.45) { const [ox, oz] = atU(u, 1.5); if (!onRoad(ox, oz, 0.1)) { const y = hAt(ox, oz); D.box(ox, y + 0.74, oz, tx, tz, nx, nz, 0.7, 0.05, 0.7, '#d9d4c8', true); D.box(ox, y + 0.37, oz, tx, tz, nx, nz, 0.07, 0.74, 0.07, '#2b2e31', true); for (const e of [-0.7, 0.7]) { D.box(ox + tx * e, y + 0.45, oz + tz * e, tx, tz, nx, nz, 0.42, 0.05, 0.42, '#3a2c22', true); D.box(ox + tx * e * 1.28, y + 0.74, oz + tz * e * 1.28, tx, tz, nx, nz, 0.05, 0.54, 0.42, '#3a2c22', true); for (const f of [-0.17, 0.17]) D.box(ox + tx * (e + f), y + 0.22, oz + tz * (e + f), tx, tz, nx, nz, 0.04, 0.45, 0.4, '#2b2e31', true); } } }
          } else if (k % 2 === 0) {
            D.swap(b.id, () => {
            const y = Math.max(gy, b.base);
            D.box(x + nx * 0.07, y + 1.45, z + nz * 0.07, tx, tz, nx, nz, 1.18, 2.35, 0.14, door); D.box(x + nx * 0.1, y + 2.86, z + nz * 0.1, tx, tz, nx, nz, 1.5, 0.42, 0.2, trim); D.box(x + nx * 0.15 + tx * 0.35, y + 1.35, z + nz * 0.15 + tz * 0.35, tx, tz, nx, nz, 0.1, 0.1, 0.06, '#d8b04a');
            for (const e of [-0.74, 0.74]) D.box(x + nx * 0.13 + tx * e, y + 1.5, z + nz * 0.13 + tz * e, tx, tz, nx, nz, 0.2, 2.55, 0.26, trim);
            D.box(x + nx * 0.42, y + 0.14, z + nz * 0.42, tx, tz, nx, nz, 1.7, 0.28, 0.85, '#bdb6a8');
            if (!modern) for (let r = 1.05; r < 5.4; r += 0.27) { const [ex, ez] = atU(u + r, 0.8); if (u + r > hi || onRoad(ex, ez, 0)) break; D.box(ex, y + 0.55, ez, tx, tz, nx, nz, 0.045, 1.1, 0.045, '#16181a', true); D.box(ex, y + 0.98, ez, tx, tz, nx, nz, 0.28, 0.06, 0.06, '#16181a', true); }
            });
          }
        }
      }
      // rooftop clutter: chimney stacks with clay pots on older roofs, plant and vents on modern ones
      if (pi === prisms.length - 1 && !b.cleanRoof && !b.cathedral && b.h >= 6 && polyArea(b.p) >= 30) {
        if (b.roofs && !plain && !b.civic && b.seed % 2 === 0) { const r = b.roofs[0], n = r.q.length;
          for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = r.lo[i], c = r.lo[j], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 4.5 || r.y1 - r.y0 < 1.6) continue;
            const tx = (c[0] - a[0]) / L, tz = (c[1] - a[1]) / L, sg2 = ringArea(r.lo) > 0 ? 1 : -1, nx = sg2 * tz, nz = -sg2 * tx, mid = [(r.hi[i][0] + r.hi[j][0] - a[0] - c[0]) / 2, (r.hi[i][1] + r.hi[j][1] - a[1] - c[1]) / 2], inset = -(mid[0] * nx + mid[1] * nz); if (inset < 0.5) continue;
            for (let s = 2.2; s < L - 1.8; s += 3.3) { const t = 0.34, x = a[0] + tx * s - nx * inset * t, z = a[1] + tz * s - nz * inset * t, y = b.base + r.y0 + (r.y1 - r.y0) * t; D.box(x, y + 0.45, z, tx, tz, nx, nz, 1.05, 1.15, 0.7, trim, true); D.box(x + nx * 0.37, y + 0.42, z + nz * 0.37, tx, tz, nx, nz, 0.68, 0.78, 0.04, '#27363f'); D.box(x, y + 1.1, z, tx, tz, nx, nz, 1.28, 0.15, 0.95, '#3a424d', true); } } }
        const n = Math.min(7, Math.floor(Math.abs(area) / 2 / 70) + 1);
        for (let k = 0; k < n; k++) { const j = Math.floor(hashAt(b.seed + k, 3.3) * poly.length), a = poly[j], t = 0.3 + hashAt(k, b.seed) * 0.4, x = a[0] + (cx - a[0]) * t, z = a[1] + (cz - a[1]) * t; if (!pip(poly, x, z)) continue; const ang = hashAt(b.seed, 9.1) * PI, ux = Math.cos(ang), uz = Math.sin(ang), top = b.base + Math.max(y1, roofAt(b, x, z));
          if (!modern && !plain) D.swap(b.id, () => { const h = mansard ? 4.2 : 2; D.box(x, top + h / 2, z, ux, uz, -uz, ux, 2.1, h, 0.75, brickish ? '#8f4a35' : '#b8a384', true); D.box(x, top + h + 0.09, z, ux, uz, -uz, ux, 2.3, 0.18, 0.95, trim, true); for (const e of [-0.7, 0, 0.7]) D.box(x + ux * e, top + h + 0.5, z + uz * e, ux, uz, -uz, ux, 0.32, 0.66, 0.32, '#b8603a', true); });
          else { const w = 1.4 + hashAt(k, 7.7) * 3; D.box(x, top + 0.6, z, ux, uz, -uz, ux, w, 1.2, w * 0.7, '#b9bec2', true); D.box(x, top + 1.28, z, ux, uz, -uz, ux, w * 0.55, 0.16, w * 0.4, '#5d6468', true); if (k === 0) D.box(x + ux * w, top + 2.2, z + uz * w, ux, uz, -uz, ux, 0.09, 4.4, 0.09, '#6a7075', true); } }
      }
    }
  }
  const out = [];
  let sm = null;
  if (signs.length) { const tex = signAtlas(signs); for (const sg of signs) S.quad(...sg.q, [1, 1, 1], sg.uv); const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: facadeUniforms.uNight.value > 0.5 ? 1.35 : 0, vertexColors: true, side: THREE.DoubleSide }); mat.userData.nightGlow = 1.35; sm = S.mesh(mat); sm.userData.ownTex = tex; }
  for (const m of [D.mesh(decorHideMat), sm]) if (m) { m.castShadow = m.receiveShadow = true; scene.add(m); out.push(m); }
  return out;
}
for (const c of cellMap(buildings.filter(b => !b.hand && !b.hq), b => [(b.bb[0] + b.bb[2]) / 2, (b.bb[1] + b.bb[3]) / 2], 120)) { addLazy(c.x, c.z, 60, 190, () => decorate(c.list)); lazy[lazy.length - 1].kind = 'decorate'; }

await breathe(80, 'Adding windows and doors');
// ---------- full-detail facades: near you, the painted walls are swapped for modelled ones ----------
// Openings sit on the same grid as the far-off painted windows, so nothing jumps when they swap.
function masonry(cols, rows, W, H, gap, vary, mortarMark) {
  return surfTex(W, H, (g, h) => { g.fillStyle = `rgb(200,${mortarMark},0)`; g.fillRect(0, 0, W, H); h.fillStyle = '#242424'; h.fillRect(0, 0, W, H); const bw = W / cols, bh = H / rows;
    for (let r = 0; r < rows; r++) for (let c = -1; c <= cols; c++) { const x = (c + (r % 2) * 0.5) * bw, id = ((c + cols) % cols) + 1.7, s = hashAt(id, r * 3.1), s2 = hashAt(r * 5.3, id * 2.9), odd = vary > 0.2 ? (s2 < 0.09 ? 0.66 : s2 > 0.93 ? 1.17 : 1) : 1, t = Math.min(255, Math.round(200 * (1 - vary / 2 + vary * s) * odd));
      const x0 = x + gap / 2, y0 = r * bh + gap / 2, w = bw - gap, hh = bh - gap; g.fillStyle = `rgb(${t},0,0)`; g.fillRect(x0, y0, w, hh);
      for (let e = 0; e < 4; e++) { const v = 120 + e * 28 + Math.round(24 * s); h.fillStyle = `rgb(${v},${v},${v})`; h.fillRect(x0 + e * 1.3, y0 + e * 1.3, w - e * 2.6, hh - e * 2.6); }
      for (let k = 0; k < 90; k++) { const px = x0 + rand() * (w - 6), py = y0 + rand() * (hh - 5), dark = rand() < 0.55; g.fillStyle = `rgba(${dark ? 95 : 250},0,0,${0.12 + rand() * 0.3})`; const q = 1 + rand() * rand() * 6; g.fillRect(px, py, q, q * (0.4 + rand() * 0.8)); const v = dark ? 90 : 220; h.fillStyle = `rgba(${v},${v},${v},0.45)`; h.fillRect(px, py, q, q * 0.7); }
      h.fillStyle = 'rgba(40,40,40,0.5)'; for (let k = 0; k < 3; k++) if (rand() < 0.5) h.fillRect(x0 + rand() * w, rand() < 0.5 ? y0 : y0 + hh - 4, 3 + rand() * 7, 4); }
    for (let i = 0; i < W * H / 22; i++) { const px = rand() * W, py = rand() * H, v = rand() < 0.5 ? 0 : 255; h.fillStyle = `rgba(${v},${v},${v},0.16)`; h.fillRect(px, py, 2, 2); } });
}
// red channel = tone of the block, green = mortar; the building's own colour comes from the vertices
function wallMaterial([map, normalMap], su, sv, mortar, grid, hue, photo) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map, normalMap, roughness: 0.9 });
  map.repeat.set(1 / su, 1 / sv); normalMap.repeat.set(1 / su, 1 / sv);
  softNormals.push(m);
  m.onBeforeCompile = sh => { Object.assign(sh.uniforms, lampPool, { uSoft: styleU, uWet: wetU });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPosW; varying vec3 vWNrmW;').replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 wpW = modelMatrix * vec4(transformed, 1.0); vWPosW = wpW.xyz; vWNrmW = normalize(mat3(modelMatrix) * objectNormal); }');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + LAMP_DECL + 'uniform float uSoft, uWet; varying vec3 vWPosW; varying vec3 vWNrmW;').replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.36, uWet * 0.62);').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + LAMP_EVAL('vWPosW', 'vWNrmW')).replace('#include <map_fragment>', `{ vec4 t = texture2D(map, vMapUv); diffuseColor.rgb = vec3(t.r * 1.28); }`).replace('#include <color_fragment>', `{ vec4 t = texture2D(map, vMapUv); vec3 mc = mix(vColor.rgb, vec3(${mortar}), 0.7); diffuseColor.rgb = mix(vColor.rgb * t.r * 1.3, mc, smoothstep(0.1, 0.75, t.g));
    { vec2 cr = vMapUv * vec2(GRID); float row = floor(cr.y); float col = floor(cr.x - mod(row, 2.0) * 0.5); float hu = fract(sin(dot(vec2(col, row), vec2(41.7, 289.3))) * 43758.5);
      diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(1.09, 0.95, 0.88), vec3(0.93, 1.02, 1.07), hu), (1.0 - smoothstep(0.1, 0.6, t.g)) * HUE); }
    vec2 bp = vMapUv * vec2(0.55, 0.4), bi = floor(bp), bq = fract(bp); bq = bq * bq * (3.0 - 2.0 * bq);
    #define GH(o) fract(sin(dot(bi + o, vec2(12.9, 78.2))) * 43758.5)
    float grime = mix(mix(GH(vec2(0.0)), GH(vec2(1.0, 0.0)), bq.x), mix(GH(vec2(0.0, 1.0)), GH(vec2(1.0)), bq.x), bq.y); diffuseColor.rgb *= 0.9 + 0.17 * grime;
    { vec2 wm = vMapUv * vec2(SU, SV);
      #define WN(q) fract(sin(dot(q, vec2(27.1, 61.7))) * 43758.5)
      vec2 sp = wm * vec2(2.6, 0.22), si = floor(sp), sf = fract(sp); sf = sf * sf * (3.0 - 2.0 * sf);
      float run = mix(mix(WN(si), WN(si + vec2(1.0, 0.0)), sf.x), mix(WN(si + vec2(0.0, 1.0)), WN(si + vec2(1.0)), sf.x), sf.y);
      diffuseColor.rgb *= (1.0 - 0.2 * smoothstep(0.52, 0.9, run) * (1.0 - uSoft)) * mix(1.0, 0.72 - 0.08 * smoothstep(0.35, 0.85, run), uWet * (1.0 - uSoft)); }
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vColor.rgb * 0.97, 0.85) * vec3(1.02, 0.99, 0.93), uSoft); }`.replace('GRID', grid).replace('HUE', hue).replace('SU', su.toFixed(2)).replace('SV', sv.toFixed(2))); };
  wetMats.push(m);
  if (photo) { const built = m.onBeforeCompile; m.onBeforeCompile = sh => { built(sh);
    // the photo gives each brick its tone; where it is pale and grey rather than red, that is the mortar
    sh.fragmentShader = sh.fragmentShader.replace('{ vec4 t = texture2D(map, vMapUv); diffuseColor.rgb = vec3(t.r * 1.28); }', '')
      .replace(/\{ vec4 t = texture2D\(map, vMapUv\); vec3 mc[\s\S]*?(?=vec2 bp = vMapUv)/, `{ vec3 t = texture2D(map, vMapUv).rgb; float lr = dot(t, vec3(0.2126, 0.7152, 0.0722)) / ${photo.toFixed(4)}, joint = smoothstep(0.58, 0.82, t.g / max(t.r, 0.002));
    vec3 mc = mix(vColor.rgb, vec3(${mortar}), 0.7); diffuseColor.rgb = mix(vColor.rgb * min(0.2 + 0.92 * lr, 2.0), mc * clamp(0.45 + t.g * 3.0, 0.6, 1.25), joint);\n    `); }; }
  m.customProgramCacheKey = () => 'wall' + mortar + grid + !!photo;
  return m;
}
const brickWall = wallMaterial([surf.pic('brick'), surf.pic('brick_n')], surf.size('brick'), surf.size('brick'), '0.66, 0.59, 0.5', '8.0, 16.0', '0.0', surf.lum('brick'));
brickWall.roughnessMap = surf.rough('brick'); brickWall.roughness = 1.0; brickWall.normalScale.set(0.55, 0.55);
const stoneWall = wallMaterial(masonry(3, 6, 1024, 1024, 7, 0.13, 255), 3.0, 3.0, '0.45, 0.42, 0.37', '3.0, 6.0', '0.45');
// glass with real photographed rooms behind it (uses shared interiorU loaded above facadeMaterial)
const shopTex = paintShops();
const glassMat = new THREE.MeshStandardMaterial({ color: 0x0b1014, roughness: 0.07, metalness: 0.22, vertexColors: false });
glassMat.onBeforeCompile = sh => {
  Object.assign(sh.uniforms, { uNight: facadeUniforms.uNight, uSoft: styleU, uSky: photoSky.uniforms.uMap, uSkyTurn: photoSky.uniforms.uOffset, uInteriors: interiorU, uShop: { value: shopTex } });
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aRoom; varying vec3 vRoom; varying vec2 vF; varying vec3 vWP; varying vec3 vWN;').replace('#include <project_vertex>', '#include <project_vertex>\nvRoom = aRoom; vF = uv; vWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vRoom; varying vec2 vF; varying vec3 vWP; varying vec3 vWN; uniform float uNight, uSoft, uSkyTurn; uniform sampler2D uSky, uInteriors, uShop;
float rh(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  vec3 N = normalize(vWN), T = normalize(vec3(N.z, 0.0, -N.x)), V = normalize(vWP - cameraPosition);
  float cath = step(90.0, vRoom.x);
  if (cath > 0.5) {
    // Cathedral leaded glass (St Paul's): dark diamond-came lead glazing with subtle warm candlelit nave depth
    vec2 lc = vF * 2.2;
    float d1 = abs(fract(lc.x + lc.y) - 0.5), d2 = abs(fract(lc.x - lc.y) - 0.5);
    float lead = 1.0 - smoothstep(0.025, 0.06, min(d1, d2));
    float bar = max(step(0.92, fract(vF.y / 1.4)), step(0.92, fract(vF.x / 0.9)));
    vec3 R = reflect(V, N);
    float fres = 0.08 + 0.16 * pow(1.0 - clamp(dot(-V, N), 0.0, 1.0), 3.0);
    vec2 suv = vec2(atan(R.z, R.x) / 6.2831853 + uSkyTurn, asin(clamp(R.y, 0.02, 1.0)) / 3.1415927 + 0.5);
    vec3 skyC = pow(texture2D(uSky, suv).rgb, vec3(2.2)) * 0.45;
    vec3 nave = mix(vec3(0.04, 0.045, 0.055), vec3(0.32, 0.21, 0.10), uNight * 0.85);
    totalEmissiveRadiance += mix(mix(nave, skyC, fres), vec3(0.015), max(lead * 0.85, bar));
  } else {
  float shop = step(0.5, vRoom.z);
  vec3 size = vec3(3.3, 3.5, shop > 0.5 ? 4.4 : 3.2);
  vec2 cell = vec2(vF.x / 3.3, (vF.y - 0.4) / 3.5), id = floor(cell) + vRoom.x;
  vec3 o = vec3(fract(cell) * size.xy, 0.001), d = vec3(dot(V, T), V.y, max(dot(V, -N), 0.04));
  vec3 tm = (step(vec3(0.0), d) * size - o) / (d + vec3(1e-5));
  float t = min(min(tm.x, tm.y), tm.z); vec3 p = o + d * t;
  float k = rh(id), k2 = rh(id.yx + 7.3), k3 = rh(id * 1.73 + 3.9);
  // Choose real photographed interior cell (4x4 atlas; flipY=true so row 0 is v=0.75..1.0):
  // Row 0 (v=3): residential | Row 1 (v=2): offices/library | Row 2 (v=1): cafes/bars/shops | Row 3 (v=0): curtains/blinds
  float row = shop > 0.5 ? 2.0 : (k < 0.28 ? 0.0 : (k < 0.64 ? 2.0 : 3.0));
  float col = floor(clamp(k2, 0.0, 0.999) * 4.0);
  // Perspective-projected room UV onto the hit wall/plane, gently padded/cropped to avoid seam bleed & edge lamp distortion
  vec2 roomUv = clamp(p.xy / size.xy, 0.06, 0.94);
  if (t == tm.x) roomUv = vec2(clamp(p.z / size.z, 0.14, 0.86), clamp(p.y / size.y, 0.08, 0.84));
  else if (t == tm.y) roomUv = vec2(clamp(p.x / size.x, 0.08, 0.92), d.y > 0.0 ? 0.86 - 0.12 * clamp(p.z / size.z, 0.0, 1.0) : 0.12 + 0.16 * clamp(p.z / size.z, 0.0, 1.0));
  vec2 atlasUv = (vec2(col, row) + clamp(roomUv, 0.06, 0.94)) * 0.25;
  vec3 cPhoto = texture2D(uInteriors, atlasUv).rgb;
  // Soften loud room chroma (red blinds / green office carpet) so lit night windows read naturally warm London amber
  float cLuma = dot(cPhoto, vec3(0.299, 0.587, 0.114));
  cPhoto = min(mix(vec3(cLuma), cPhoto, 0.62), vec3(0.85));
  // Crisp stylized gouache interior when Illustrated London is active (warm shelves, hanging pendants, espresso counter)
  vec3 cPaint;
  if (shop > 0.5) {
    // the painted shop: back wall, customers at their tables half way in, and the display on the window ledge
    float side_ = step(0.5, k2), px_ = sqrt(max(fwidth(vF.x) * fwidth(vF.y), 1e-8)), dist = max(length(vWP - cameraPosition), 0.5);
    float lod = log2(max(px_ * (1.0 + t / dist) * 310.0, 1.0)); bool flip = k > 0.5;
    vec2 q = t == tm.z ? p.xy / size.xy : vec2(p.z / size.z, p.y / size.y); if (flip) q.x = 1.0 - q.x; q = clamp(q, 0.004, 0.996);
    if (t == tm.y) cPaint = d.y > 0.0 ? vec3(0.50, 0.44, 0.33) : mix(vec3(0.17, 0.10, 0.06), vec3(0.22, 0.14, 0.08), rh(vec2(floor(p.x * 7.0), 2.0)));
    else cPaint = textureLod(uShop, vec2((q.x + side_) * 0.5, 0.5 + q.y * 0.5), lod).rgb * (t == tm.x ? 0.72 : 1.0);
    cPaint *= mix(vec3(1.0), mix(vec3(1.08, 0.94, 0.84), vec3(0.88, 1.0, 1.06), k3), 0.7);
    vec3 pf = o + d * (1.6 / d.z); vec4 lay;
    if (pf.x > 0.0 && pf.x < size.x && pf.y > 0.0 && pf.y < 2.0) { float fx_ = pf.x / size.x; if (flip) fx_ = 1.0 - fx_; lay = textureLod(uShop, vec2((clamp(fx_, 0.004, 0.996) + side_) * 0.5, 0.5 - (2.06 - pf.y) / 6.6), lod); cPaint = cPaint * (1.0 - lay.a) + lay.rgb; }
    } else {
    vec2 ru = clamp(roomUv, 0.0, 1.0);
    float blind = step(k, 0.34) * step(0.42 + 0.35 * k2, ru.y);
    float curtain = step(0.34, k) * step(k, 0.62) * step(0.24, abs(ru.x - 0.5));
    float ceilG = smoothstep(0.55, 0.92, ru.y);
    cPaint = mix(vec3(0.14, 0.16, 0.20), vec3(0.38, 0.33, 0.26), ceilG * 0.75);
    cPaint = mix(cPaint, vec3(0.68, 0.63, 0.52), blind * 0.68);
    cPaint = mix(cPaint, k2 < 0.5 ? vec3(0.34, 0.28, 0.24) : vec3(0.46, 0.45, 0.42), curtain * 0.65);
  }
  vec3 c = mix(cPhoto, cPaint, uSoft);
  // Subtle depth AO darkening back into the room
  { float deep = clamp(p.z / size.z, 0.0, 1.0); c *= mix(1.0, 0.56, deep);
    if (shop > 0.5) { vec2 e = min(p.xy, size.xy - p.xy); float nook = mix(0.62, 1.0, smoothstep(0.0, 0.9, e.x)) * mix(0.66, 1.0, smoothstep(0.0, 0.7, e.y));   // corners gather shade
      float pend = exp(-pow((fract(p.x / 1.7) - 0.5) * 1.7, 2.0) * 1.6) * smoothstep(0.4, 2.6, p.y);   // pools from the ceiling lamps
      c *= nook * mix(0.72 + 0.5 * pend, 0.86 + 0.42 * pend, uNight); c = mix(c, c * vec3(1.12, 1.0, 0.82), 0.6); } }
  // Daytime privacy darkening on upper panes; warm glowing shops & inviting amber flats at night (never dead black voids)
  float lit = max(step(0.28, k3), shop);
  float amb = mix(0.32 + shop * mix(0.34, 0.42, uSoft), lit * mix(1.05, 0.96, shop) + 0.055, uNight);
  vec3 tint = mix(vec3(0.92, 0.96, 1.02), rh(id + 2.7) < 0.92 ? vec3(1.18, 0.88, 0.54) : vec3(0.56, 0.64, 0.78), uNight * lit);
  vec3 R = reflect(V, N); float fres = 0.08 + 0.52 * pow(1.0 - clamp(dot(-V, N), 0.0, 1.0), 3.4);
  vec2 suv = vec2(atan(R.z, R.x) / 6.2831853 + uSkyTurn, asin(clamp(R.y, 0.02, 1.0)) / 3.1415927 + 0.5);
  vec3 se = pow(texture2D(uSky, suv).rgb, vec3(2.2));
  vec3 sky = mix(min(se / max(1.0 - se, vec3(0.0163)), vec3(1.6)), vec3(0.07, 0.11, 0.21), uSoft * uNight);
  // Subtle silhouette of the terrace across the street
  { float along = dot(R.xz, T.xz) * 9.0 + dot(vWP.xz, T.xz) * 0.55, roof = 0.18 + 0.11 * rh(vec2(floor(along / 3.0), 4.0)), built = 1.0 - smoothstep(roof - 0.008, roof + 0.008, R.y);
    vec2 wc = vec2(along * 2.2, R.y * 34.0 + vWP.y * 0.8); float pane = step(0.32, fract(wc.x)) * step(0.36, fract(wc.y));
    sky = mix(sky, mix(vec3(0.24, 0.21, 0.17), vec3(0.06, 0.07, 0.08), pane) * mix(1.0, 0.25, uNight), built * step(-0.08, R.y) * 0.78); }
  if (shop > 0.5 && uSoft > 0.5) { vec3 pg = o + d * (0.2 / d.z); float gy = pg.y - 0.36; if (pg.x > 0.0 && pg.x < size.x && gy > 0.0 && gy < 0.7) { float sd = step(0.5, k2), lod = log2(max(sqrt(max(fwidth(vF.x) * fwidth(vF.y), 1e-8)) * 310.0, 1.0)); vec4 lay = textureLod(uShop, vec2((clamp(pg.x / size.x, 0.004, 0.996) + sd) * 0.5, gy / 6.6 + 0.001), lod); c = c * (1.0 - lay.a) + lay.rgb; } }
  // drawn style: you look into the shop, with only a light, even sheen of sky on the glass
  if (uSoft > 0.5) { fres = min(fres, mix(0.13, 0.13 + shop * 0.15, 1.0 - uNight)); sky = mix(sky, vec3(0.22, 0.27, 0.31), 0.85 * (1.0 - uNight)); }
  totalEmissiveRadiance += mix(c * tint * amb, sky * mix(1.15, 0.04, uNight), fres);
  }
}`);
};
const kit = createDetailKit({ glassMat, wetMats, surf, lampPool, LAMP_DECL, LAMP_EVAL, uSoft: styleU, softNormals }), city = kit.city;
const hideData = new Uint8Array(256 * 256 * 4), hideTex = new THREE.DataTexture(hideData, 256, 256); hideTex.needsUpdate = true; facadeUniforms.uHide.value = hideTex;
const setHidden = (list, v) => { for (const b of list) hideData[b.id * 4] = v; hideTex.needsUpdate = true; };
// Crisp 2x2 illustrated London hanging pub & shop crest atlas (Crown / Star / Coffee Cup / Crossed Keys)
const hangSignMat = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
  const panels = [
    [0, 0, '#6e1b24', '#e8c468', 'crown'],
    [256, 0, '#1c4632', '#f0dfa6', 'star'],
    [0, 256, '#1f2326', '#f2e8d0', 'cup'],
    [256, 256, '#1b2c4e', '#e9c86a', 'keys'],
  ];
  for (const [ox, oy, bg, fg, kind] of panels) {
    g.fillStyle = bg; g.fillRect(ox, oy, 256, 256);
    g.strokeStyle = fg; g.lineWidth = 10; g.strokeRect(ox + 16, oy + 16, 224, 224);
    g.lineWidth = 3; g.strokeRect(ox + 28, oy + 28, 200, 200);
    g.save(); g.translate(ox + 128, oy + 128); g.fillStyle = fg; g.strokeStyle = fg;
    if (kind === 'crown') {
      g.beginPath(); g.moveTo(-62, 34); g.lineTo(-56, -24); g.lineTo(-24, 6); g.lineTo(0, -48); g.lineTo(24, 6); g.lineTo(56, -24); g.lineTo(62, 34); g.closePath(); g.fill();
      g.fillRect(-62, 42, 124, 16);
      for (const [cx, cy] of [[-56, -28], [0, -54], [56, -28]]) { g.beginPath(); g.arc(cx, cy, 9, 0, TAU); g.fill(); }
    } else if (kind === 'star') {
      g.beginPath(); for (let k = 0; k < 16; k++) { const a = k / 16 * TAU - PI / 2, r = k % 2 ? 26 : (k % 4 ? 54 : 74); g[k ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.fill();
      g.beginPath(); g.arc(0, 0, 14, 0, TAU); g.fillStyle = bg; g.fill();
    } else if (kind === 'cup') {
      g.fillRect(-44, -6, 76, 52); g.beginPath(); g.arc(32, 18, 18, -PI / 2, PI / 2); g.lineWidth = 10; g.stroke();
      g.fillRect(-56, 48, 108, 12);
      g.lineWidth = 7; for (const sx of [-24, -4, 16]) { g.beginPath(); g.moveTo(sx, -18); g.quadraticCurveTo(sx - 8, -36, sx + 4, -52); g.stroke(); }
    } else {
      g.lineWidth = 11;
      for (const s of [-1, 1]) { g.save(); g.rotate(s * 0.72); g.beginPath(); g.moveTo(0, -56); g.lineTo(0, 56); g.stroke(); g.beginPath(); g.arc(0, -48, 19, 0, TAU); g.lineWidth = 9; g.stroke(); g.fillRect(-20, 38, 22, 10); g.fillRect(-14, 22, 16, 8); g.restore(); }
    }
    g.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.62, metalness: 0.12, side: THREE.DoubleSide });
})();
function fullFacades(list) {
  const HS = soupBuilder();
  const D = soupBuilder(), shade = new THREE.Color();
  const mkW = () => ({ P: [], N: [], C: [], U: [] }), BR = mkW(), ST = mkW(), AS = mkW(), GL = { P: [], N: [], U: [], R: [] };
  const K = city.collector(), C3 = hex => new THREE.Color(hex);
  // Kit windows are cached per quantised size. A coarser 0.4 m grid keeps the drawn size exact (matrices scale the
  // difference) while collapsing near-identical module variants into one instanced batch, which is what drives
  // draw calls in grand frontages. 0.2 m produced dozens of batches per 120 m cell.
  const QW = 0.4, QH = 0.4, quant = (v, q) => Math.max(q, Math.round(v / q) * q);
  // push a quad so that it faces (fx,fy,fz) whatever order the corners arrived in
  const face = (p, uv, f) => { const ux = p[1][0] - p[0][0], uy = p[1][1] - p[0][1], uz = p[1][2] - p[0][2], vx = p[2][0] - p[0][0], vy = p[2][1] - p[0][1], vz = p[2][2] - p[0][2]; const flip = (uy * vz - uz * vy) * f[0] + (uz * vx - ux * vz) * f[1] + (ux * vy - uy * vx) * f[2] < 0; return flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]; };
  const wq = (W, p, uv, f, k) => { for (const i of face(p, uv, f)) { W.P.push(...p[i]); W.N.push(...f); W.C.push(k[0], k[1], k[2]); W.U.push(...uv[i]); } };
  const gq = (p, uv, f, room) => { for (const i of face(p, uv, f)) { GL.P.push(...p[i]); GL.N.push(...f); GL.U.push(...uv[i]); GL.R.push(...room); } };
  for (const b of list) {
    if (b.skipDraw) continue;
    const prisms = b.prisms || [[b.p, 0, b.h]], civic = !!b.civic, modern = b.style === 1, plain = b.seed >= 998 && !civic, brickish = !modern && b.brick;
    const tr = b.treat || {}, tyId = tr.id || '', strongTy = tr.confidence >= 0.55, ornaments = tr.ornament || '', service = tr.groundFloor === 'service', mews = strongTy && tyId === 'mews';
    const tall = Math.max(...prisms.map(q => q[2])), grand = !modern && !brickish && !plain && (civic || tall > 13);
    const W = brickish ? BR : grand ? AS : ST, k = D.rgb(b.col), trim = modern ? '#d5dade' : '#ece6d6', paintC = modern ? '#3c444a' : ['#f1eee4', '#f1eee4', '#2c2f31', '#e9e4d4', '#33473b'][b.seed % 5];
    const stone = '#' + shade.set(b.col).lerp(new THREE.Color(0xf1ebdd), brickish ? 0.82 : 0.4).getHexString(), hung = ['#1f3b2c', '#1d2a52', '#5a1426', '#23262a'][(b.seed * 3) % 4];
    const cols = { trim: C3(stone), paint: C3(paintC), door: C3(['#14251c', '#1a1f33', '#4a1218', '#101010', '#23434a'][b.seed % 5]), rub: C3(b.col).multiply(C3('#e8b49c')) };
    const wallC = { ...cols, trim: C3(b.col) }, metal = { ...cols, paint: C3(['#3c444a', '#8d9499', '#2b2f33', '#c9ced1'][b.seed % 4]), trim: C3(b.col).multiplyScalar(0.72) };
    const mansard = !b.roofs && !modern && !plain && !civic && b.h >= 6 && polyArea(b.p) >= 30 && (b.roof ? /mansard|gambrel/.test(b.roof) : b.seed % 3 === 0);
    for (let pi = 0; pi < prisms.length; pi++) {
      const [poly, y0, y1] = prisms[pi]; if (y1 - y0 < 0.3) continue;
      let area = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; area += a[0] * c[1] - c[0] * a[1]; }
      const sg = area > 0 ? 1 : -1, bot = y0 - (y0 < 0.1 ? 3 : 0);
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], c = poly[(i + 1) % poly.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 0.05) continue;
        const nx = sg * (c[1] - a[1]) / L, nz = -sg * (c[0] - a[0]) / L, tx = nz, tz = -nx, mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2, N3 = [nx, 0, nz];
        const ua = a[0] * tx + a[1] * tz, uc = c[0] * tx + c[1] * tz, lo = Math.min(ua, uc), hi = Math.max(ua, uc);
        const at = (u, y, d = 0) => [a[0] + tx * (u - ua) - nx * d, b.base + y, a[1] + tz * (u - ua) - nz * d];
        const panel = (u0, u1, v0, v1, d = 0, col = k, M = W) => { if (u1 - u0 > 0.004 && v1 - v0 > 0.004) wq(M, [at(u0, v0, d), at(u1, v0, d), at(u1, v1, d), at(u0, v1, d)], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], N3, col); };
        const slab = (u, y, out, w, h, dp, hex) => { const p = at(u, y, -out); D.box(p[0], p[1], p[2], tx, tz, nx, nz, w, h, dp, hex); };
        // Dress St Paul's as monumental Wren Baroque Portland stone: tall arched cathedral bays, pilasters & cornices (no residential flower boxes!).
        const checkY = y1 - y0 > 6 ? Math.min(y1 - 1.5, Math.max(y0 + 1.2, 5.5)) : y0;
        const open = b.cathedral ? (L >= 3.2) : (y0 >= 0.1 || wallOpen(b, mx + nx * 0.9, mz + nz * 0.9, checkY));
        // one kit part, standing on this wall: u along it, v up it, d out from its face
        const put = (mod, u, v, d = 0, sx = 1, sy = 1, sz = 1, c = cols) => K.place(mod, at(u, v, -d), tx, tz, sx, sy, sz, c);
        // Windows and surrounds use a handful of canonical module sizes and scale to the exact opening through the
        // instance matrix. Bar thickness varies slightly with the stretch, but collapsing dozens of near-identical
        // geometry variants into one batch per kind cuts facade draw calls by an order of magnitude.
        const win = (um, v0, w, h, dp, kind) => { const bw = 1.4, bh = h < 2.2 ? 1.6 : 2.8, sx = w / bw, sy = h / bh; put(city.cSash(bw, bh, dp), um, v0, 0, sx, sy); if (kind) put(city.surround(bw, bh, kind), um, v0, 0, sx, sy); };
        // roofline: dormers in the mansard
        if (mansard && pi === prisms.length - 1 && L > 4 && L >= 1.6) for (let s = 2.2; s < L - 1.8; s += 3.3) { const p = [a[0] + (c[0] - a[0]) * s / L - nx * 0.55, b.base + y1 + 1.25, a[1] + (c[1] - a[1]) * s / L - nz * 0.55]; K.place(city.dormer(), p, tx, tz, 1, 1, 1, cols); }
        const street = y0 < 0.1 && open && onRoad(mx + nx * 5, mz + nz * 5, 4.5), g0 = hAt(mx, mz) - b.base;
        const bayC = modern ? 1.6 : strongTy ? (({ narrow: 2.7, regular: 3.3, wide: 4.0 })[tr.bay] || 3.3) : 3.3;
        const plan = y0 < 0.1 && open && !service ? shopPlan(b, pi, i, lo, hi, ua, uc) : null, shops = !!plan, gnb = bayCount(L, 3.3), gcw = L / (gnb || 1);
        if (b.cathedral && open && L > 3.2 && y1 - y0 > 8) {
          // Wren's two-order Portland stone cathedral elevation: coupled pilasters, tall arched dark-leaded bays, entablature & parapet.
          const bn = Math.max(1, Math.round(L / 6.2)), bw = L / bn, midY = 16.5;
          const colStone = { ...cols, trim: C3('#e4dbc6'), paint: C3('#dfd6c0') };
          if (y0 < midY && y1 > midY) put(city.moulding('cornice'), (lo + hi) / 2, midY, 0.12, L + 0.3, 1.25, 1.35, colStone);
          if (y1 > 20) put(city.moulding('cornice'), (lo + hi) / 2, y1 - 0.85, 0.16, L + 0.4, 1.45, 1.55, colStone);
          for (let j = 0; j < bn; j++) {
            const um = lo + (j + 0.5) * bw, pL = lo + j * bw + 0.35;
            if (j > 0) for (const [t0, t1] of (y0 < midY && y1 > midY ? [[Math.max(y0, 0.5), midY - 0.6], [midY + 0.9, y1 - 1.0]] : [[Math.max(y0, 0.5), y1 - 1.0]])) {
              if (t1 - t0 > 3) { put(city.pil(), pL - 0.45, t0, 0.14, 1.3, t1 - t0, 1.6, colStone); put(city.pil(), pL + 0.45, t0, 0.14, 1.3, t1 - t0, 1.6, colStone); }
            }
            for (const [w0, w1] of (y0 < midY && y1 > midY ? [[4.5, 12.8], [19.2, Math.min(27.5, y1 - 2.4)]] : [[Math.max(y0 + 2.5, 4.5), y1 - 2.4]])) {
              if (w1 - w0 < 3.5) continue;
              const ww = Math.min(2.2, bw * 0.38);
              put(city.surround(ww, w1 - w0, 'gothic'), um, w0, 0.28, 1.15, 1, 1.4, colStone);
              gq([at(um - ww / 2, w0, -0.32), at(um + ww / 2, w0, -0.32), at(um + ww / 2, w1, -0.32), at(um - ww / 2, w1, -0.32)], [[0, w0], [ww, w0], [ww, w1], [0, w1]], N3, [99, 0, 0]);
            }
          }
          panel(lo, hi, bot, y1);
          continue;
        }
        // rows of openings: [bottom, top, list of [u0, u1, kind]]
        const rows = [], nb = bayCount(L, bayC), cw = L / (nb || 1), ch = modern ? 3.6 : 3.5, wx = modern ? [0.03, 0.94] : [0.3, 0.7], wy = modern ? [0.28, 0.92] : [0.3, 0.86];
        const ground = (shops || (!modern && !plain)) && y0 < 0.1;
        if (open && L > 1.2 && b.n !== 'National Gallery') {   // the gallery is lit from above: its wings are blank walls and pilasters
          if (ground && y1 > 3.7) { const list = [];
            for (let j = 0; j < gnb; j++) { const bu = lo + j * gcw, gy = hAt(...(p => [p[0] + nx, p[2] + nz])(at(bu + 0.5 * gcw, 0))) - b.base; if (gy > 2.0) continue;
              if (mews && j % 2 === 0) list.push([bu + 0.14 * gcw, bu + 0.86 * gcw, 'carriage']); else if (plan && plan[j]) list.push([bu + 0.08 * gcw, bu + 0.92 * gcw, 'shop', plan[j].n, undefined, plan[j].kind]); else if (civic && street && L > 9 && j === Math.floor(gnb / 2)) continue; else if (civic || !(street && !plan && j % 2 === 0)) list.push([bu + 0.3 * gcw, bu + 0.7 * gcw, 'ground']); }
            const top = Math.min(shops ? 3.4 : 3.25, y1 - 0.45), low = shops ? Math.max(0.18, g0 + 0.1) : Math.max(1.15, g0 + 0.9); if (list.length && top - low > 1) rows.push([low, top, list]); }
          for (let f = 0; f < 60; f++) { const gv = 0.4 + (f + wy[0]) * ch; if (gv > y1) break; if (ground && gv < 4.3) continue; const v0 = Math.max(gv, y0 + 0.3, g0 + 0.5), v1 = Math.min(0.4 + (f + wy[1]) * ch, y1 - 0.5); if (v1 - v0 < 0.8) continue;
            const list = []; for (let j = 0; j < nb; j++) list.push([lo + (j + wx[0]) * cw, lo + (j + wx[1]) * cw, 'win', f, j]);
            if (list.length) rows.push([v0, v1, list]); }
        }
        let y = bot;
        for (const [v0, v1, ops] of rows) {
          panel(lo, hi, y, v0); let u = lo;
          for (const [u0, u1, kind, f, j, knd] of ops) {
            panel(u, u0, v0, v1); u = u1;
            const shop = kind === 'shop', carriageKind = kind === 'carriage', shopC = shop ? signCol(f, knd) : null, dp = shop ? 0.34 : modern ? 0.16 : 0.24, um = (u0 + u1) / 2, w = u1 - u0, h = v1 - v0, rc = shop ? D.rgb(shopC) : D.rgb(stone);
            // reveals: the thickness of the wall around the opening
            const R = modern ? k : rc;
            wq(ST, [at(u0, v0), at(u0, v0, dp), at(u0, v1, dp), at(u0, v1)], [[0, v0], [dp, v0], [dp, v1], [0, v1]], [tx, 0, tz], R);
            wq(ST, [at(u1, v0), at(u1, v0, dp), at(u1, v1, dp), at(u1, v1)], [[0, v0], [dp, v0], [dp, v1], [0, v1]], [-tx, 0, -tz], R);
            wq(ST, [at(u0, v0), at(u1, v0), at(u1, v0, dp), at(u0, v0, dp)], [[u0, 0], [u1, 0], [u1, dp], [u0, dp]], [0, 1, 0], R);
            wq(ST, [at(u0, v1), at(u1, v1), at(u1, v1, dp), at(u0, v1, dp)], [[u0, 0], [u1, 0], [u1, dp], [u0, dp]], [0, -1, 0], R);
            const gu = uu => (uu - lo) / cw * (modern ? 1.6 : 3.3);
            gq([at(u0, v0, dp), at(u1, v0, dp), at(u1, v1, dp), at(u0, v1, dp)], [[gu(u0), v0], [gu(u1), v0], [gu(u1), v1], [gu(u0), v1]], N3, [(b.seed % 61) + 0.0, 0, shop ? 1 : 0]);
            if (carriageKind) {
              const baseY = Math.max(v0, g0 + 0.04), hh = Math.min(v1 - baseY, 3.05);
              put(city.carriage(), um, baseY, 0, w / 2.6, Math.max(0.65, hh / 2.75), 1, cols);
            } else if (shop) {
              const own = { ...cols, paint: C3(shopC), trim: C3(shopC), door: C3(shopC) }, qw = quant(w, 0.5), qh = +quant(h, QH).toFixed(1), side = (b.seed + Math.round(um)) % 2 ? 1 : -1, du = um + side * (w / 2 - 0.62);
              put(city.shopfront(qw, qh), um, v0, 0, w / qw, h / qh, 1, own); put(city.shopDoor(qh), du, v0, 0, 1, h / qh, 1, own);
              gq([at(du - 0.4, v0 + 0.95, 0.285), at(du + 0.4, v0 + 0.95, 0.285), at(du + 0.4, v1 - 0.6, 0.285), at(du - 0.4, v1 - 0.6, 0.285)], [[du - 0.4, v0 + 0.95], [du + 0.4, v0 + 0.95], [du + 0.4, v1 - 0.6], [du - 0.4, v1 - 0.6]], N3, [b.seed % 61, 0, 1]);
              for (const e of [u0 - 0.09, u1 + 0.09]) put(city.console(), e, 3.36, 0, 1, 1, 1, own);
              put(city.moulding('string'), um, 4.06, 0.05, w + 0.36, 1.15, 1.7, own);
            } else if (modern) {
              const mw = 1.4, mh = h < 2.2 ? 1.6 : 2.8;
              put(city.metalWin(mw, mh, dp), um, v0, 0, w / mw, h / mh, 1, metal); put(city.spandrel(mw), um, v0 - 0.03, 0, w / mw, 1, 1, metal);
            } else {
              const style = b.seed % 6;
              let sur = brickish ? (style < 4 ? 'gauged' : 'archi') : 'archi';
              if (tr.sur) sur = tr.sur;
              else if (tyId === 'gothic-revival' || tyId === 'place-of-worship') sur = 'gothic';
              else if (kind !== 'ground') { if (f === 1 && (grand || style > 2)) sur = style % 3 === 0 ? 'hood' : style % 3 === 1 || j % 2 ? 'tri' : 'seg'; else if (!brickish && f >= 3 && !grand) sur = 'sill'; }
              win(um, v0, w, h, dp, sur);
            }
          }
          panel(u, hi, v0, v1); y = v1;
        }
        panel(lo, hi, y, y1);
        const from = Math.max(y, y0, g0 + 0.2), spare = y1 - from;
        if (open && nb && spare > 1.55) for (let n = 0; n < Math.ceil(spare / 3.5); n++) { const v0 = from + n * spare / Math.ceil(spare / 3.5) + 0.32, v1 = from + (n + 1) * spare / Math.ceil(spare / 3.5) - (n + 1 === Math.ceil(spare / 3.5) ? 0.95 : 0.1); if (v1 - v0 < 0.5) continue;
          for (let j = 0; j < nb; j++) { const um = lo + (j + 0.5) * cw, w = Math.min(1.5, cw * 0.5); win(um, v0, w, v1 - v0, 0.02, brickish ? 'gauged' : 'sill'); gq([at(um - w / 2, v0, -0.012), at(um + w / 2, v0, -0.012), at(um + w / 2, v1, -0.012), at(um - w / 2, v1, -0.012)], [[0.9, v0], [2.4, v0], [2.4, v1], [0.9, v1]], N3, [(b.seed + j + n * 7) % 61, 0, 0]); } }
        if (!open || L < 1.6) continue;
        // the main cornice, with its row of teeth underneath, and a course over the ground floor
        if (y1 - y0 > 2.5) { const um = (lo + hi) / 2; put(city.moulding('cornice'), um, y1 - 0.74, 0, L + 0.14, modern ? 0.5 : 1, modern ? 0.45 : 1, modern ? metal : cols); if (!modern) for (let u = lo + 0.14; u < hi - 0.1; u += 0.27) put(city.tooth(), u, y1 - 0.78, 0.085); }
        if (!modern && y0 < 0.1 && y1 > 8) put(city.moulding('string'), (lo + hi) / 2, 4.18, 0, L + 0.08);
        const stoneRow = (u0, u1, v, d, hh, c = cols) => { if (u1 - u0 > 0.08) put(city.chip(), (u0 + u1) / 2, v, d, u1 - u0 - 0.018, hh, 0.16, c); };
        // quoins: alternating long and short stones up the corners of brick houses
        if (brickish && L > 3 && b.seed % 3 !== 1 && ornaments !== 'low') for (let v = Math.max(y0, 4.4), n = 0; v < y1 - 1.1; v += 0.34, n++) { const w = n % 2 ? 0.34 : 0.56; stoneRow(lo, lo + w, v + 0.16, 0.03, 0.32); stoneRow(hi - w, hi, v + 0.16, 0.03, 0.32); }
        // rusticated ground floor where there are no shops: separate blocks with deep joints
        if (ground && !shops && !modern && (grand || (!brickish && y1 > 6) || b.seed % 4 === 2)) { const ops = rows.length && rows[0][1] < 4 ? rows[0][2] : [], c = brickish ? cols : wallC;
          for (let v = Math.max(0.55, g0 + 0.55), n = 0; v < 3.95; v += 0.4, n++) { const mid = v + 0.2, over = rows.length && mid > rows[0][0] - 0.22 && mid < rows[0][1] + 0.42; let u = lo;
            for (const [u0, u1] of [...(over ? ops : []), [hi + 0.2, hi]]) { const e = Math.min(u0 - 0.19, hi); let x = u, first = (n % 2) * 0.55; while (e - x > 0.08) { let len = first || 1.1; first = 0; if (e - x - len < 0.3) len = e - x; stoneRow(x, x + len, mid, 0.035, 0.39, c); x += len; } u = u1 + 0.19; } } }
        // pilasters running up the grander fronts
        if (grand && L >= 7 && y1 - Math.max(y0, 4.4) > 6 && ornaments !== 'low') { const from = Math.max(y0, 4.4), hh = y1 - 0.95 - from, step = civic || nb <= 3 ? (civic ? 1 : nb || 1) : 2;
          for (let j = 0; j <= nb; j += step) { const u = clamp(lo + j * cw, lo + 0.36, hi - 0.36), round = civic && L >= 8 && (nb < 7 || Math.abs(j - nb / 2) <= 2.6);
            if (round) { put(city.colBase(), u, from, 0.34); put(city.shaft(), u, from + 0.45, 0.34, 1, hh - 0.45 - city.CAP, 1); put(city.capital(), u, from + hh - city.CAP, 0.34); }
            else { put(city.pil(), u, from, 0, 1, hh, 1); put(city.pilBase(), u, from); put(city.pilCap(), u, y1 - 0.95); } } }
        // government buildings: a balustrade along the roof and a pedimented front door
        if (civic && L >= 4 && !prisms.some(q => q[1] <= y1 + 0.2 && q[2] > y1 + 0.5 && pip(q[0], mx - nx * 0.4, mz - nz * 0.4))) { const y = y1 + 0.08, um = (lo + hi) / 2, piers = Math.max(1, Math.round(L / 6.6));
          put(city.moulding('string'), um, y, -0.1, L, 1.1, 1.6); put(city.moulding('string'), um, y + 0.92, -0.12, L, 0.9, 1.9);
          for (let u = lo + 0.25; u < hi - 0.15; u += 0.31) put(city.baluster(), u, y + 0.16, 0.02);
          for (let i2 = 0; i2 <= piers; i2++) put(city.pier(), lo + 0.25 + i2 * (L - 0.5) / piers, y, 0.02); }
        if (civic && street && y0 < 0.1 && L > 9) { const u = lo + (Math.floor(gnb / 2) + 0.5) * gcw, p = at(u, 0), yy = Math.max(hAt(p[0] + nx, p[2] + nz), b.base) - b.base; if (yy < 0.9) put(city.doorway(), u, yy + 0.32, 0.3); }
        // aluminium fins between the bays of modern blocks
        if (modern && L > 4) for (let j = 0; j <= nb; j++) put(city.fin(), clamp(lo + j * cw, lo + 0.04, hi - 0.04), Math.max(y0, g0 + 0.2), 0, 1, y1 - 0.8 - Math.max(y0, g0 + 0.2), 1, metal);
        // front doors with their columned hoods, and railings along the area in front
        if (!plan && street && !plain && !civic && y0 < 0.1) for (let k2 = 0; k2 < gnb; k2 += 2) { const u = lo + (k2 + 0.5) * gcw, p = at(u, 0), yy = Math.max(hAt(p[0] + nx, p[2] + nz), b.base) - b.base; const step = at(u, 0, -1.0); if (gcw >= 2.2 && !onStreet(step[0], step[2], 0.1)) put(city.houseDoor(), u, yy + 0.02, 0, Math.min(1, gcw / 2.5));
          if (!modern) for (let r = 1.35; r < gcw * 1.5; r += 1.0) { if (u + r + 0.5 > hi) break; const q = at(u + r, 0, -0.85); if (onRoad(q[0], q[2], 0.05)) break; K.place(city.areaRail(), [q[0], hAt(q[0], q[2]) + 0.02, q[2]], tx, tz, 1, 1, 1, cols); } }
        // hanging signs only on actual shop/pub bays: crisp illustrated 2x2 London pub & shop crest atlas
        if (shops && L > 6 && b.seed % 2) {
          const u = lo + 0.16, sv = Math.abs((b.seed * 7 + pi * 3 + i) % 4), u0s = (sv % 2) * 0.5, v0s = 1 - ((sv >> 1) + 1) * 0.5;
          slab(u + 0.0, 5.23, 0.55, 0.07, 0.07, 1.0, '#1b1d1f');
          const p = at(u, 4.8, -0.78), hw = 0.33, hh = 0.35;
          D.box(p[0], p[1], p[2], nx, nz, tx, tz, hw * 2 + 0.04, hh * 2 + 0.04, 0.055, '#1b1d1f', true);
          for (const sd of [-1, 1]) {
            const ox = tx * sd * 0.032, oz = tz * sd * 0.032;
            HS.quad(
              [p[0] - nx * hw + ox, p[1] - hh, p[2] - nz * hw + oz],
              [p[0] + nx * hw + ox, p[1] - hh, p[2] + nz * hw + oz],
              [p[0] + nx * hw + ox, p[1] + hh, p[2] + nz * hw + oz],
              [p[0] - nx * hw + ox, p[1] + hh, p[2] + nz * hw + oz],
              [1, 1, 1], [u0s, v0s, u0s + 0.5, v0s + 0.5]
            );
          }
        }
        if (street && L > 8) for (let u = lo + 3.3; u < hi - 2; u += 9.9) put(city.sconce(), lo + Math.round((u - lo) / cw) * cw, 2.85);
      }
    }
    // chimney stacks with their rows of clay pots (skip tiny kiosks/guardhouses < 6 m / < 30 m² and cathedrals)
    if (!modern && !plain && !b.cathedral && tall >= 6 && polyArea(b.p) >= 30 && prisms.length) { const [poly, , y1] = prisms[prisms.length - 1]; let area = 0, cx = 0, cz = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; area += a[0] * c[1] - c[0] * a[1]; cx += a[0] / poly.length; cz += a[1] / poly.length; }
      const n = Math.min(7, Math.floor(Math.abs(area) / 2 / 70) + 1), h = mansard ? 4.2 : 2, own = { ...cols, rub: C3(brickish ? '#a5624a' : '#c2ad8c') };
      for (let i = 0; i < n; i++) { const j = Math.floor(hashAt(b.seed + i, 3.3) * poly.length), a = poly[j], t = 0.3 + hashAt(i, b.seed) * 0.4, x = a[0] + (cx - a[0]) * t, z = a[1] + (cz - a[1]) * t; if (!pip(poly, x, z)) continue; const ang = hashAt(b.seed, 9.1) * PI, ux = Math.cos(ang), uz = Math.sin(ang), top = b.base + Math.max(y1, roofAt(b, x, z));
        K.place(city.chimney(''), [x, top, z], ux, uz, 1, h, 1, own); K.place(city.chimneyTop(), [x, top + h, z], ux, uz, 1, 1, 1, own); } }
  }
  const out = [], push = (g, m) => { g.computeBoundingSphere(); const mesh = new THREE.Mesh(g, m); mesh.castShadow = false; mesh.receiveShadow = true; scene.add(mesh); out.push(mesh); };
  for (const [W, m] of [[BR, brickWall], [ST, city.wallStucco], [AS, city.wallAshlar]]) if (W.P.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(W.P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(W.N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(W.C, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(W.U, 2)); push(g, m); out[out.length - 1].castShadow = false; }
  if (GL.P.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(GL.P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(GL.N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(GL.U, 2)); g.setAttribute('aRoom', new THREE.Float32BufferAttribute(GL.R, 3)); push(g, glassMat); }
  const dm = D.mesh(decorMat); if (dm) { dm.castShadow = false; dm.receiveShadow = true; scene.add(dm); out.push(dm); }
  const hm = HS.mesh(hangSignMat); if (hm) { hm.castShadow = false; hm.receiveShadow = true; scene.add(hm); out.push(hm); }
  out.push(...K.finish(scene));
  setHidden(list, 255);
  return out;
}
// Precompiled facade cells (render-tiles/whitehall-facades.json.gz): replay the baked instanced batches instead of
// running fullFacades. Modules are recreated from their cached keys on first use; the same hidden-building flag and
// drop callback as the runtime path keep swapping consistent.
function buildBakedFacades(list, cell) {
  const out = []; let missing = 0; bakedFacadeBuilt++;
  const ATTR = { position: 3, normal: 3, color: 3, uv: 2, aRoom: 3, aHide: 1 };
  const decF32 = s => { const bin = atob(s), n = bin.length, u8 = new Uint8Array(n); for (let i = 0; i < n; i++) u8[i] = bin.charCodeAt(i); return new Float32Array(u8.buffer); };
  const MAT = { 'wall-brick': brickWall, 'wall-stucco': city.wallStucco, 'wall-ashlar': city.wallAshlar, glass: glassMat, decor: decorMat, 'hang-sign': hangSignMat };
  for (const m of cell.meshes || []) {
    const mat = MAT[m.role]; if (!mat) continue;
    const g = new THREE.BufferGeometry();
    for (const [name, data] of Object.entries(m.attrs || {})) if (ATTR[name]) g.setAttribute(name, new THREE.BufferAttribute(decF32(data), ATTR[name]));
    const mesh = new THREE.Mesh(g, mat); mesh.castShadow = false; mesh.receiveShadow = true; mesh.userData.shared = false; scene.add(mesh); out.push(mesh);
  }
  for (const it of cell.items || []) {
    city.warmBaked(it.key);
    const mod = city.baked(it.key, it.role);
    if (!mod || !mod.g || !mod.mat) { missing++; continue; }
    const im = new THREE.InstancedMesh(mod.g, mod.mat, it.count);
    im.instanceMatrix = new THREE.InstancedBufferAttribute(Float32Array.from(it.matrices), 16);
    if (it.colors) im.instanceColor = new THREE.InstancedBufferAttribute(Float32Array.from(it.colors), 3);
    im.count = it.count; im.castShadow = false; im.receiveShadow = true; im.userData.shared = true; im.computeBoundingSphere(); scene.add(im); out.push(im);
  }
  if (missing) console.warn('baked facade cell missing', missing, 'modules');
  setHidden(list, 255);
  return out;
}
const bakedFacades = new Map();
if (A.facades && Array.isArray(A.facades.cells)) for (const c of A.facades.cells) bakedFacades.set((c.kind || 'n') + '|' + c.x + ',' + c.z, c);
let bakedFacadeMatched = 0, bakedFacadeBuilt = 0;
const facadeDistrictDefs = (A.facades && Array.isArray(A.facades.districts)) ? A.facades.districts : [];
const loadedFacadeDistricts = new Set((A.facades && A.facades.loadedDistricts) || (bakedFacades.size ? ['whitehall'] : []));
const facadeDistrictLoading = new Set(), facadeLazies = new Map(), facadeDistrictFailed = new Set();
let facadeDistrictCheck = -1e9;
async function ensureFacadeDistrict(def) {
  if (loadedFacadeDistricts.has(def.name) || facadeDistrictLoading.has(def.name)) return;
  facadeDistrictLoading.add(def.name);
  try {
    const r = await fetch('render-tiles/' + def.file, { cache: 'no-store' }); if (!r.ok) throw new Error(def.file + ' ' + r.status);
    const payload = JSON.parse(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).text());
    for (const c of payload.cells || []) {
      const key = (c.kind || 'n') + '|' + c.x + ',' + c.z; bakedFacades.set(key, c);
      const L = facadeLazies.get(key); if (L && !L.baked) { L.bakeCell = c; L.build = () => buildBakedFacades(L.cellList, L.bakeCell); L.baked = true; bakedFacadeMatched++; }
    }
    loadedFacadeDistricts.add(def.name);
  } catch (e) { facadeDistrictFailed.add(def.name); console.warn('render-tile district unavailable:', def.name, e); }
  finally { facadeDistrictLoading.delete(def.name); }
}
function maybeLoadFacadeDistricts(x, z) {
  if (!facadeDistrictDefs.length || now - facadeDistrictCheck < 0.6) return; facadeDistrictCheck = now;
  for (const def of facadeDistrictDefs) {
    if (loadedFacadeDistricts.has(def.name) || facadeDistrictLoading.has(def.name) || facadeDistrictFailed.has(def.name)) continue;
    const b = def.box || [0, 0, 0, 0], dx = Math.max(b[0] - x, 0, x - b[2]), dz = Math.max(b[1] - z, 0, z - b[3]);
    if (Math.hypot(dx, dz) < 700) ensureFacadeDistrict(def);
  }
}
// the big government fronts are worth showing in full from further away. Ranges are measured from the 120 m cell's
// edge (half 60), so 55/90 keep roughly the old 60 m-cell reach of 115/155 m from the player's cell edge.
for (const [civic, range] of [[false, 55], [true, 90]]) for (const c of cellMap(buildings.filter(b => !b.hand && !b.hq && b.style !== 2 && !!b.civic === civic), b => [(b.bb[0] + b.bb[2]) / 2, (b.bb[1] + b.bb[3]) / 2], 120)) {
  const kind = civic ? 'c' : 'n', key = kind + '|' + c.x + ',' + c.z, baked = bakedFacades.get(key), raw = () => fullFacades(c.list);
  addLazy(c.x, c.z, 60, range, baked ? () => buildBakedFacades(c.list, baked) : raw);
  const L = lazy[lazy.length - 1]; L.kind = 'fullfacade'; L.bakeKind = kind; L.baked = !!baked; L.cellList = c.list; L.bakeCell = baked || null; if (baked) bakedFacadeMatched++; else if (facadeDistrictDefs.length) facadeLazies.set(key, L); L.rawBuild = raw; L.slack = 80; L.drop = () => setHidden(c.list, 0);
}

// stone surrounds on the archways: piers, a deep lintel and curved shoulders
for (const c of cellMap(arches, a => [a.x, a.z], 120)) addLazy(c.x, c.z, 60, 230, () => { const D = soupBuilder(), stone = '#d9cfb6', dark = '#b4a98f';
  for (const a of c.list) { const { x, z, tx, tz, nx, nz, w, y, h } = a, put = (s, up, bw, bh, dep, hex) => D.box(x + tx * s + nx * 0.12, y + up, z + tz * s + nz * 0.12, tx, tz, nx, nz, bw, bh, dep, hex);
    put(0, h + 0.05, w * 2 + 1.3, 0.55, 0.45, stone); put(0, h + 0.5, w * 2 + 1.8, 0.2, 0.7, dark); put(0, h + 0.05, 0.55, 0.85, 0.6, dark);
    for (const e of [-1, 1]) { put(e * (w + 0.3), h / 2 - 0.6, 0.6, h + 1.3, 0.4, stone); put(e * (w + 0.3), 0.1, 0.85, 0.9, 0.55, dark);
      const R = Math.min(2.2, w * 0.7); for (let k = 0; k < 7; k++) { const u = (k + 0.5) / 7, drop = R * (1 - Math.sqrt(1 - (1 - u) * (1 - u))); put(e * (w - u * R), h - drop / 2 - 0.2, R / 7 + 0.02, drop + 0.08, 0.3, stone); } } }
  const m = D.mesh(decorMat); if (!m) return []; scene.add(m); return [m]; });

// ---------- gothic relief: the Palace, the Abbey and their neighbours get real depth ----------
// Everything sits on the same 2.4 m x 7 m grid as the painted gothic windows behind it.
(function gothicRelief() {
  const walls = [];
  for (const b of buildings) { if (b.hand || !(b.style === 2 || b.n === 'Southwark Cathedral')) continue;
    for (const [poly, y0, y1] of (b.prisms || [[b.p, 0, b.h]])) { if (y1 - y0 < 2) continue;
      let area = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; area += a[0] * c[1] - c[0] * a[1]; } const sg = area > 0 ? 1 : -1;
      for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 1.6) continue;
        const nx = sg * (c[1] - a[1]) / L, nz = -sg * (c[0] - a[0]) / L, mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
        if (!wallOpen(b, mx + nx * 0.7, mz + nz * 0.7, Math.max(y0, y1 - 2.5))) continue;
        const tx = nz, tz = -nx, ua = a[0] * tx + a[1] * tz, uc = c[0] * tx + c[1] * tz;
        walls.push({ b, poly, y0, y1, L, nx, nz, tx, tz, ua, lo: Math.min(ua, uc), hi: Math.max(ua, uc), a, mx, mz }); } } }
  const at = (w, u, out) => [w.a[0] + w.tx * (u - w.ua) + w.nx * out, w.a[1] + w.tz * (u - w.ua) + w.nz * out];
  const finish = D => { const m = D.mesh(decorMat); if (!m) return []; m.receiveShadow = true; m.castShadow = false; scene.add(m); return [m]; };
  // seen from across the square: buttresses, string courses, battlements, steep slate roofs with cresting
  function bold(list) {
    const D = soupBuilder(), c = new THREE.Color();
    for (const w of list) { const { b, y0, y1, tx, tz, nx, nz } = w, g = b.base, lit = '#' + c.set(b.col).lerp(new THREE.Color(0xefe4c6), 0.12).getHexString(), deep = '#' + c.set(b.col).multiplyScalar(0.90).getHexString();
      const box = (u, y, out, ww, h, d, hex) => { const p = at(w, u, out); D.box(p[0], g + y, p[1], tx, tz, nx, nz, ww, h, d, hex); };
      const mid = (w.lo + w.hi) / 2, bot = y0 < 0.1 ? -2 : y0;
      for (let k = Math.ceil((w.lo + 0.15) / 2.4); k * 2.4 <= w.hi - 0.15; k++) { const u = k * 2.4, big = k % 3 === 0, d = big ? 1.15 : 0.72, split = bot + (y1 - bot) * 0.6;
        box(u, (bot + split) / 2, 0.08, big ? 0.68 : 0.44, split - bot, d, lit); box(u, (split + y1) / 2, 0.08, big ? 0.54 : 0.36, y1 - split, d * 0.66, lit);
        box(u, split + 0.14, 0.08, big ? 0.82 : 0.58, 0.32, d + 0.18, deep);
        if (y1 > 8 && big) { box(u, y1 + 0.85, 0.08, 0.58, 1.7, 0.58, lit); const p = at(w, u, 0.08), r = 0.42, h = 2.2, tip = [p[0], g + y1 + 1.7 + h, p[1]], q = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([i, j]) => [p[0] + tx * i + nx * j, g + y1 + 1.7, p[1] + tz * i + nz * j]); for (let i = 0; i < 4; i++) D.quad(q[i], q[(i + 1) % 4], tip, tip, deep); } }
      for (let y = 7.4; y < y1 - 1.2; y += 7) if (y > y0 + 0.4) { box(mid, y, 0.06, w.L, 0.38, 0.54, lit); box(mid, y - 0.36, 0.06, w.L, 0.24, 0.24, deep); }
      box(mid, y1 - 0.75, 0.06, w.L, 0.42, 0.66, lit);
      if (y0 < 0.1) box(mid, 0.7, 0.06, w.L, 1.4, 0.58, deep);
      // Clean solid coping parapet across river distance (prevents 0.8 m merlon moire confetti)
      box(mid, y1 + 0.40, 0.02, w.L, 0.80, 0.44, lit);
      // a steep slate roof rising behind the battlements, only where there is room for it
      if (y1 > 11 && w.L > 6) { const run = 3.2, rise = 3.8, u0 = w.lo + 0.9, u1 = w.hi - 0.9, A = at(w, u0, -0.55), B = at(w, u1, -0.55), C = at(w, u1 - 0.8, -run), E = at(w, u0 + 0.8, -run);
        if (pip(w.poly, C[0], C[1]) && pip(w.poly, E[0], E[1])) { const yl = g + y1 + 0.05, yh = g + y1 + rise;
          D.quad([A[0], yl, A[1]], [B[0], yl, B[1]], [C[0], yh, C[1]], [E[0], yh, E[1]], '#586a7a');
          D.quad([A[0], yl, A[1]], [E[0], yh, E[1]], [E[0], yl, E[1]], [A[0], yl, A[1]], '#485866'); D.quad([B[0], yl, B[1]], [C[0], yh, C[1]], [C[0], yl, C[1]], [B[0], yl, B[1]], '#485866');
          D.quad([E[0], yl, E[1]], [C[0], yl, C[1]], [C[0], yh, C[1]], [E[0], yh, E[1]], '#4e5f6e');
          box((u0 + u1) / 2, y1 + rise + 0.14, -run, u1 - u0 - 1.6, 0.28, 0.28, '#b79a52');
          for (let u = u0 + 3.6; u < u1 - 3; u += 7.2) { box(u, y1 + 1.5, -1.25, 0.9, 1.5, 0.9, lit); box(u, y1 + 2.45, -1.25, 1.05, 0.4, 1.05, '#485866'); box(u, y1 + 1.45, -0.78, 0.44, 0.9, 0.06, '#2a3138'); } } } }
    return finish(D);
  }
  // up close: a traceried window over every painted one, gablets on the buttresses and crocketed pinnacles above
  function fine(list) {
    const K = kit.city.collector(), tones = new Map();
    for (const w of list) { const { b, y0, y1, tx, tz, nx, nz } = w, g = b.base; let cols = tones.get(b); if (!cols) tones.set(b, cols = { trim: new THREE.Color(b.col).lerp(new THREE.Color(0xfff4d6), 0.18) });
      const put = (mod, u, v, out) => { const p = at(w, u, out); K.place(mod, [p[0], g + v, p[1]], tx, tz, 1, 1, 1, cols); };
      for (let k = Math.floor(w.lo / 2.4); k * 2.4 < w.hi; k++) { const u = (k + 0.5) * 2.4; if (u - 0.56 < w.lo || u + 0.56 > w.hi) continue;
        for (let f = Math.floor((y0 - 0.4) / 7); ; f++) { const v = 0.4 + f * 7; if (v + 6.9 > y1) break; if (v + 0.8 < y0 || v < -0.1) continue; put(kit.gothic.window(), u, v, 0.08); } }
      const bot = y0 < 0.1 ? -2 : y0, split = bot + (y1 - bot) * 0.6;
      for (let k = Math.ceil((w.lo + 0.15) / 2.4); k * 2.4 <= w.hi - 0.15; k++) { const u = k * 2.4, big = k % 3 === 0;
        put(kit.gothic.gablet(), u, split + 0.36, (big ? 1.15 : 0.62) / 2 - 0.06); if (split - y0 > 7) put(kit.gothic.gablet(), u, Math.max(y0, 0) + 3.4, (big ? 1.15 : 0.62) / 2); if (y1 > 8) put(kit.gothic.pinnacle(), u, y1 + (big ? 0.05 : -0.35), 0.05); }
      for (let u = w.lo + 0.55; u < w.hi - 0.3; u += 0.8) put(kit.gothic.merlon(), u, y1 + 0.66, -0.01); }
    return K.finish(scene);
  }
  for (const c of cellMap(walls, w => [w.mx, w.mz], 140)) addLazy(c.x, c.z, 70, 620, () => bold(c.list));
  // Traceried windows and pinnacles are close-up detail: beyond ~40 m they are sub-pixel next to the bold relief and
  // painted gothic walls. Keeping them close cut the Parliament/Square views from 14-18 M to roughly half, and
  // tightening to 40 m removes another 2-4 M triangle in those views with no visible change in golden screenshots.
  for (const c of cellMap(walls, w => [w.mx, w.mz], 50)) { addLazy(c.x, c.z, 25, 20, () => fine(c.list)); lazy[lazy.length - 1].slack = 10; }
})();

// ---------- variety: busier rooflines, scaffolding, flags and hanging baskets ----------
(function cityExtras() {
  const plain = b => !b.hand && b.style !== 2 && b.seed < 998;
  const edges = poly => { let area = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; area += a[0] * c[1] - c[0] * a[1]; } const sg = area > 0 ? 1 : -1;
    return poly.map((a, i) => { const c = poly[(i + 1) % poly.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; return { a, c, i, L, tx: (c[0] - a[0]) / L, tz: (c[1] - a[1]) / L, nx: sg * (c[1] - a[1]) / L, nz: -sg * (c[0] - a[0]) / L }; }); };
  const done = D => { const m = D.mesh(decorMat); if (!m) return []; m.castShadow = true; m.receiveShadow = true; scene.add(m); return [m]; };
  function roofs(list) {
    const D = soupBuilder();
    for (const b of list) { const prisms = b.prisms || [[b.p, 0, b.h]], modern = b.style === 1; let made = 0;
      [...prisms, ...(b.roofs || []).map(r => [r.hi, r.y0, r.y1])].forEach(([poly, , y1], pi) => { const most = Math.abs(ringArea(poly)) > 900 ? 30 : 9; if (y1 < 7 || made > most) return; const bb = bbox(poly), w = bb[2] - bb[0], d = bb[3] - bb[1], n = Math.min(most > 9 ? 22 : 5, Math.floor(w * d / 70)), ang = footprintAngle({ p: poly }), tx = Math.cos(ang), tz = Math.sin(ang), nx = -tz, nz = tx;
        for (let i = 0; i < n * 2 && made <= most; i++) { const x = bb[0] + hashAt(b.seed + i * 3.7, pi * 5.1 + y1) * w, z = bb[1] + hashAt(pi * 2.3 + i * 1.9, b.seed + y1) * d;
          if (![[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]].every(([i2, j]) => pip(poly, x + i2, z + j)) || roofAt(b, x, z) > y1 + 0.2 || prisms.some(q => q[2] > y1 + 0.4 && pip(q[0], x, z))) continue;
          const y = b.base + y1, k = Math.floor(hashAt(x, z) * 8); made++;
          const put = (u, v, h, ww, hh, dd, hex) => D.box(x + tx * u + nx * v, y + h, z + tz * u + nz * v, tx, tz, nx, nz, ww, hh, dd, hex);
          if (k === 0) { put(0, 0, 1.25, 2.6, 2.5, 2.2, modern ? '#aab0b4' : '#8d7a6a'); put(0, 0, 2.58, 2.8, 0.16, 2.4, '#5d6266'); put(0.5, 1.11, 1.0, 0.8, 1.9, 0.05, '#3b4247'); }
          else if (k === 1) { put(0, 0, 0.35, 2.4, 0.7, 1.5, '#bfc4c7'); for (const u of [-0.6, 0.6]) { put(u, 0, 0.74, 0.85, 0.1, 0.85, '#4a5055'); put(u, 0, 0.8, 0.07, 0.04, 0.75, '#9aa0a4'); put(u, 0, 0.8, 0.75, 0.04, 0.07, '#9aa0a4'); } put(1.7, 0, 0.18, 1.2, 0.3, 0.35, '#9ba1a5'); }
          else if (k === 2) { for (const [u, v] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) put(u, v, 0.5, 0.14, 1.0, 0.14, '#4b4f52'); put(0, 0, 1.8, 1.9, 1.7, 1.9, modern ? '#c9ced1' : '#6f5a48'); put(0, 0, 2.7, 2.1, 0.14, 2.1, '#4b4f52'); }
          else if (k === 3) { for (let v = -1.4; v <= 1.4; v += 1.4) { put(0, v, 0.42, 3.2, 0.06, 0.95, '#1d2c4a'); put(0, v - 0.44, 0.34, 3.2, 0.09, 0.07, '#c7ccd0'); put(0, v + 0.44, 0.5, 3.2, 0.09, 0.07, '#c7ccd0'); for (const u of [-1.3, 0, 1.3]) put(u, v, 0.2, 0.08, 0.4, 0.08, '#6a6f73'); } }
          else if (k === 4) { put(0, 0, 0.22, 2.6, 0.42, 1.6, '#d9d6cc'); put(0, 0, 0.46, 2.35, 0.07, 1.36, '#8fb4c8'); put(0, 0, 0.5, 0.07, 0.04, 1.36, '#d9d6cc'); }
          else if (k === 5) { put(0, 0, 1.6, 0.09, 3.2, 0.09, '#8c9296'); for (let h = 2.0; h < 3.2; h += 0.35) put(0, 0, h, 1.0 - (h - 2) * 0.4, 0.04, 0.04, '#8c9296'); put(0.9, 0.2, 0.55, 0.08, 1.1, 0.08, '#8c9296'); put(0.9, 0.28, 1.1, 0.7, 0.7, 0.07, '#dfe2e3'); }
          else if (k === 6) { for (let u = -1.2; u <= 1.2; u += 0.8) { put(u, 0, 0.45, 0.3, 0.9, 0.3, '#a7adb1'); put(u, 0, 0.96, 0.46, 0.12, 0.46, '#7e858a'); } }
          else { put(0, 0, 0.2, 2.8, 0.36, 1.1, '#6b5a47'); for (let u = -1.1; u <= 1.1; u += 0.44) put(u, 0, 0.55, 0.4, 0.34 + hashAt(u, x) * 0.4, 0.6, hashAt(x, u) > 0.5 ? '#477a38' : '#5d9146'); } } });
      // a safety rail round some of the flat modern roofs
      if (modern && b.seed % 2 === 0 && prisms.length) { const [poly, , y1] = prisms[prisms.length - 1]; for (const e of edges(poly)) { if (e.L < 3) continue; const mx = (e.a[0] + e.c[0]) / 2 - e.nx * 0.35, mz = (e.a[1] + e.c[1]) / 2 - e.nz * 0.35; D.box(mx, b.base + y1 + 1.05, mz, e.tx, e.tz, e.nx, e.nz, e.L - 0.3, 0.06, 0.05, '#b9bfc3'); for (let u = 0.3; u < e.L; u += 1.8) D.box(e.a[0] + e.tx * u - e.nx * 0.35, b.base + y1 + 0.55, e.a[1] + e.tz * u - e.nz * 0.35, e.tx, e.tz, e.nx, e.nz, 0.05, 1.0, 0.05, '#b9bfc3'); } } }
    return done(D);
  }
  function street(list) {
    const D = soupBuilder();
    for (const b of list) { const [poly, y0, y1] = ((b.prisms || [[b.p, 0, b.h]])[0] || [b.p, 1, 0]); if (y0 > 0.1 || y1 < 7) continue;
      for (const e of edges(poly)) { if (e.L < 5) continue; const mx = (e.a[0] + e.c[0]) / 2, mz = (e.a[1] + e.c[1]) / 2;
        if (!wallOpen(b, mx + e.nx * 1.2, mz + e.nz * 1.2, 1) || !onRoad(mx + e.nx * 5, mz + e.nz * 5, 4) || onRoad(mx + e.nx * 1.5, mz + e.nz * 1.5, -0.1)) continue;
        const h = hashAt(b.seed * 1.3 + e.i, mx), gy = hAt(mx, mz) - b.base;
        const put = (u, out, y, w, hh, d, hex) => D.box(e.a[0] + e.tx * u + e.nx * out, b.base + gy + y, e.a[1] + e.tz * u + e.nz * out, e.tx, e.tz, e.nx, e.nz, w, hh, d, hex, true);
        if (h < 0.022 && e.L > 7 && !onRoad(mx + e.nx * 1.8, mz + e.nz * 1.8, 0)) {   // scaffolding with boards, braces and green netting
          const top = Math.min(y1 - gy, 15), n = Math.max(2, Math.round((e.L - 0.8) / 2.2)), du = (e.L - 0.8) / n;
          for (let i = 0; i <= n; i++) for (const out of [0.3, 1.35]) put(0.4 + i * du, out, top / 2 + 0.4, 0.07, top + 0.8, 0.07, '#a9afb3');
          for (let y = 2.5; y <= top; y += 2.2) { put(e.L / 2, 0.82, y, e.L - 0.7, 0.07, 1.1, '#a8845a'); put(e.L / 2, 1.35, y + 0.55, e.L - 0.7, 0.05, 0.05, '#a9afb3'); put(e.L / 2, 1.35, y + 1.05, e.L - 0.7, 0.05, 0.05, '#a9afb3'); put(e.L / 2, 1.37, y + 0.14, e.L - 0.7, 0.2, 0.04, '#d9a23a'); }
          for (let i = 0; i < n; i += 2) for (let y = 4.9; y + 2.2 <= top; y += 4.4) put(0.4 + (i + 0.5) * du, 1.39, y + 1.1, du - 0.14, 2.0, 0.02, '#4f8a6a');
        } else if (h > 0.965 && y1 - gy > 9) {   // a flag on a slanted pole
          const u = e.L / 2, yb = 6.4, cols = [['#1d3f8f', '#f2f2f2', '#c8102e'], ['#7a1f2b', '#e9e4d4', '#7a1f2b'], ['#14614a', '#f2d21c', '#14614a']][b.seed % 3];
          put(u, 0.85, yb, 0.07, 0.07, 1.7, '#d8dade'); put(u, 1.72, yb, 0.14, 0.14, 0.14, '#d8b04a'); cols.forEach((c, i) => put(u, 0.55 + i * 0.36, yb - 0.55, 0.035, 1.0, 0.36, c));
        } else if (h > 0.9 && h <= 0.965) for (let u = 1.6; u < e.L - 1; u += 3.3) {   // hanging baskets
          put(u, 0.34, 3.5, 0.04, 0.04, 0.62, '#17191b'); put(u, 0.58, 3.28, 0.02, 0.42, 0.02, '#17191b'); put(u, 0.58, 3.0, 0.36, 0.2, 0.36, '#5d4630');
          for (let i = 0; i < 7; i++) put(u + Math.cos(i * 2.4) * 0.17, 0.58 + Math.sin(i * 2.4) * 0.17, 3.13 + (i % 3) * 0.06, 0.15, 0.13, 0.15, ['#c8385a', '#4f8a3a', '#e8c0d4', '#6aa04a', '#8a3a9c'][(i + b.seed) % 5]); } } }
    return done(D);
  }
  const all = buildings.filter(b => plain(b) && !b.hq), mid = b => [(b.bb[0] + b.bb[2]) / 2, (b.bb[1] + b.bb[3]) / 2];
  for (const c of cellMap(all, mid, 180)) addLazy(c.x, c.z, 90, 120, () => roofs(c.list));
  for (const c of cellMap(all, mid, 140)) addLazy(c.x, c.z, 70, 80, () => street(c.list));
})();

// ---------- street name plates (names from OpenStreetMap) ----------
const nameGrid = new Map();
(function streetSigns() {
  const rn = data.rn || {}, ends = new Map(), key = q => q[0] + ',' + q[1];
  roads.forEach((r, i) => { r.name = rn[i] || ''; if (r.w < 5) return; for (const q of r.p) { let s = ends.get(key(q)); if (!s) ends.set(key(q), s = new Set()); s.add(r.name); } if (r.name) for (let j = 0; j < r.p.length - 1; j++) { const a = r.p[j], c = r.p[j + 1]; gAdd(nameGrid, Math.min(a[0], c[0]) - 12, Math.min(a[1], c[1]) - 12, Math.max(a[0], c[0]) + 12, Math.max(a[1], c[1]) + 12, [a[0], a[1], c[0], c[1], r.name, r.w]); } });
  const signs = [], placed = new Map();
  for (const r of roads) { if (!r.name || r.w < 5 || r.br) continue;
    for (const [i, j] of [[0, 1], [r.p.length - 1, r.p.length - 2]]) { const q = r.p[i], n = r.p[j]; if (!n || (ends.get(key(q))?.size || 0) < 2) continue; const l = Math.hypot(n[0] - q[0], n[1] - q[1]); if (l < 6) continue;
      const dx = (n[0] - q[0]) / l, dz = (n[1] - q[1]) / l, off = r.w / 2 + 1.1; let ok = null;
      for (const [along, side] of [[8, 1], [8, -1], [12, 1]]) { const s = Math.min(along, l), x = q[0] + dx * s - dz * off * side, z = q[1] + dz * s + dx * off * side; if (!onRoad(x, z, 0.2) && !buildingAt(x, z) && !inWaterRaw(x, z)) { ok = [x, z, Math.atan2(dz * side, -dx * side), r.name]; break; } }
      if (!ok) continue; const seen = placed.get(r.name) || placed.set(r.name, []).get(r.name); if (seen.some(s => Math.hypot(s[0] - ok[0], s[1] - ok[1]) < 55)) continue; seen.push(ok); signs.push(ok); } }
  const poleMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide });
  function plates(list) {
    const names = [...new Set(list.map(s => s[3]))], c = document.createElement('canvas'); c.width = 512; c.height = Math.max(1, names.length) * 80; const g = c.getContext('2d'); g.textBaseline = 'middle';
    names.forEach((n, i) => { const y = i * 80; g.fillStyle = '#f7f6f0'; g.fillRect(0, y, 512, 80); g.strokeStyle = '#111'; g.lineWidth = 5; g.strokeRect(3, y + 3, 506, 74); g.fillStyle = '#121212'; g.textAlign = 'center'; let s = 46; const t = n.toUpperCase(); do { g.font = `700 ${s -= 2}px "Helvetica Neue", Arial, sans-serif`; } while (s > 16 && g.measureText(t).width > 480); g.fillText(t, 256, y + 36); g.fillStyle = '#c8102e'; g.fillRect(196, y + 62, 120, 7); });
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
    const P = soupBuilder(), T = soupBuilder();
    for (const [x, z, h, n] of list) { const y = hAt(x, z), nx = Math.sin(h), nz = Math.cos(h), tx = nz, tz = -nx, i = names.indexOf(n), v1 = 1 - i / names.length, v0 = 1 - (i + 1) / names.length;
      for (const e of [-0.78, 0.78]) P.box(x + tx * e, y + 1.05, z + tz * e, tx, tz, nx, nz, 0.07, 2.1, 0.07, '#26292c', true);
      P.box(x, y + 2.25, z, tx, tz, nx, nz, 1.86, 0.34, 0.05, '#26292c', true);
      for (const s of [1, -1]) { const p = (du, yy) => [x + tx * du * s + nx * 0.04 * s, yy, z + tz * du * s + nz * 0.04 * s]; T.quad(p(-0.92, y + 2.1), p(0.92, y + 2.1), p(0.92, y + 2.4), p(-0.92, y + 2.4), [1, 1, 1], [0, v0, 1, v1]); } }
    const a = P.mesh(poleMat), b = T.mesh(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, vertexColors: true, side: THREE.DoubleSide })); const out = [a, b].filter(Boolean);
    if (b) b.userData.ownTex = tex; out.forEach(m => scene.add(m)); return out;
  }
  for (const c of cellMap(signs, s => s, 400)) addLazy(c.x, c.z, 200, 60, () => plates(c.list));
})();

// ---------- road wear and paint: manholes, drains, red bus lanes, stop lines ----------
(function roadDetail() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, lampPool, { uSoft: styleU, uWet: wetU, uTime: waterU, uSky: photoSky.uniforms.uMap, uSkyTurn: photoSky.uniforms.uOffset });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vRDXZ; varying float vRDY;').replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 wpRD = modelMatrix * vec4(transformed, 1.0); vRDXZ = wpRD.xz; vRDY = wpRD.y; }');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + LAMP_DECL + 'uniform float uSoft, uTime, uSkyTurn; uniform sampler2D uSky; varying vec2 vRDXZ; varying float vRDY;' + PUDDLE_FN + ' float rdh(vec2 p){ return ph(p); } float rdn(vec2 p){ return pn(p); }')
      .replace('#include <color_fragment>', '#include <color_fragment>\n{ float n1 = rdn(vRDXZ * 0.45), n2 = rdn(vRDXZ * 2.8), n3 = rdn(vRDXZ * 11.5); float grit = 0.90 + 0.18 * (n1 * 0.45 + n2 * 0.35 + n3 * 0.20); float wear = smoothstep(0.36, 0.84, rdn(vRDXZ * 0.16 + 3.0) * 0.6 + n2 * 0.4); float isBus = smoothstep(0.015, 0.036, diffuseColor.r - diffuseColor.b); float isWhite = smoothstep(0.55, 0.72, diffuseColor.b); vec3 tarmac = vec3(0.095, 0.100, 0.112) * (0.94 + 0.12 * n3); diffuseColor.rgb *= grit; diffuseColor.rgb = mix(diffuseColor.rgb, tarmac, isBus * 0.72 + isWhite * 0.14 * smoothstep(0.52, 0.86, n2 * 0.55 + n3 * 0.45)); diffuseColor.rgb *= (1.0 - 0.10 * wear * (1.0 - isBus)) * mix(1.0, 0.86, uWet); }')
      .replace('#include <emissivemap_fragment>', PUDDLE('vRDXZ', '0.88') + '\n' + LAMP_EVAL('vec3(vRDXZ.x, vRDY, vRDXZ.y)', 'vec3(0.0, 1.0, 0.0)'));
  };
  wetMats.push(mat);
  function paint(list) {
    const D = soupBuilder();
    for (const r of list) { if (r.w < 6 || r.br) continue; const p = r.p, hw = r.w / 2;
      for (let i = 0; i < p.length - 1; i++) { const a = p[i], c = p[i + 1], l = Math.hypot(c[0] - a[0], c[1] - a[1]); if (l < 3) continue; const dx = (c[0] - a[0]) / l, dz = (c[1] - a[1]) / l, nx = -dz, nz = dx;
        const V = (s, o, up) => { const x = a[0] + dx * s + nx * o, z = a[1] + dz * s + nz * o; return [x, hAt(x, z) + up, z]; };
        const strip = (s0, s1, o0, o1, up, col) => { const k = Math.max(1, Math.ceil((s1 - s0) / 3)); for (let j = 0; j < k; j++) { const u = s0 + (s1 - s0) * j / k, v = s0 + (s1 - s0) * (j + 1) / k; D.quad(V(u, o0, up), V(v, o0, up), V(v, o1, up), V(u, o1, up), col); } };
        for (let s = 4 + hashAt(a[0], a[1]) * 20; s < l - 3; s += 24) { const o = (hashAt(s, a[0]) - 0.5) * r.w * 0.55; strip(s, s + 0.75, o - 0.38, o + 0.38, 0.113, '#2e3033'); strip(s + 0.1, s + 0.65, o - 0.28, o + 0.28, 0.115, '#55585c'); }
        for (let s = 7; s < l - 3; s += 17) for (const side of [-1, 1]) { const o = side * (hw - 0.16); strip(s, s + 0.5, o - 0.14, o + 0.14, 0.116, '#2b2d30'); for (let g = 0; g < 5; g++) strip(s + 0.05 + g * 0.09, s + 0.09 + g * 0.09, o - 0.11, o + 0.11, 0.122, '#77797b'); }   // drain grates
        if (r.w >= 9 && l > 30) {
          // one-way direction: stop line and lane arrows face the legal direction of travel (left-hand lane)
          const rev = r.ow < 0, S = x => rev ? l - x : x, lo = x => Math.min(S(x[0]), S(x[1])), hi = x => Math.max(S(x[0]), S(x[1])), oo = rev ? hw * 0.5 : -hw * 0.5;
          const shared = (u, v) => { const [px, , pz] = V(u, v, 0); return gGet(rGrid, px, pz).some(q => q[4] >= 5 && !r.p.some((e, k) => e[0] === q[0] && e[1] === q[1] && r.p[k + 1] && r.p[k + 1][0] === q[2]) && (() => { const c = closestOnSeg(q[0], q[1], q[2], q[3], px, pz); return Math.hypot(c[0] - px, c[1] - pz) < q[4] / 2 - 0.3; })()); };
          if (!tangled(...(e => [e[0], e[2]])(V(S(l - 7), oo, 0))) && !shared(S(l - 7), oo) && !shared(S(l - 7), oo * 0.3)) { if (rev) strip(6.8, 7.2, 0.2, hw - 0.5, 0.118, '#e8e6df'); else strip(l - 7.2, l - 6.8, -hw + 0.5, -0.2, 0.118, '#e8e6df'); }
          for (let s = l - 21; s < l - 9; s += 12) { if ([s, s + 1.8, s + 3.6].some(u => shared(S(u), oo))) continue; strip(lo([s, s + 2.2]), hi([s, s + 2.2]), oo - 0.09, oo + 0.09, 0.118, '#e8e6df'); D.tri(V(S(s + 3.6), oo, 0.118), V(S(s + 2.2), oo - 0.5, 0.118), V(S(s + 2.2), oo + 0.5, 0.118), D.rgb('#e8e6df')); }
        }
      } }
    const m = D.mesh(mat); if (!m) return []; m.receiveShadow = true; scene.add(m); return [m];
  }
  for (const c of cellMap(roads, r => r.p[r.p.length >> 1], 400)) addLazy(c.x, c.z, 200, 80, () => paint(c.list));
})();

// ---------- mapped pedestrian crossings (OSM crossings layer) ----------
let mappedCrossingCount = 0;
(function mappedCrossings() {
  const list = A.layers && A.layers.crossings ? A.layers.crossings : [];
  if (!list.length) return;
  const C = [];
  for (const c of list) {
    if (!Number.isFinite(c.x) || !Number.isFinite(c.z) || Math.abs(c.x) > WORLD - 6 || Math.abs(c.z) > WORLD - 6) continue;
    let best = null, bd = 1e9;
    for (const s of gGet(rGrid, c.x, c.z)) {
      if (s[4] < 5) continue;
      const q = closestOnSeg(s[0], s[1], s[2], s[3], c.x, c.z), d = Math.hypot(q[0] - c.x, q[1] - c.z);
      if (d < bd) { bd = d; best = { q, s }; }
    }
    if (!best || bd > Math.max(9, best.s[4] / 2 + 4)) continue;
    const s = best.s, sl = Math.hypot(s[2] - s[0], s[3] - s[1]) || 1, dx = (s[2] - s[0]) / sl, dz = (s[3] - s[1]) / sl;
    C.push({ x: best.q[0], z: best.q[1], dx, dz, hw: s[4] / 2, k: c.k || 'other', ow: s[5] || 0 });
  }
  mappedCrossingCount = C.length;
  // another street meeting this one near a point, so nothing is painted across a junction
  const meets = (px, pz, dx, dz) => gGet(rGrid, px, pz).some(s => { if (s[4] < 5) return false; const l = Math.hypot(s[2] - s[0], s[3] - s[1]) || 1; if (Math.abs((s[2] - s[0]) * dx + (s[3] - s[1]) * dz) / l > 0.85) return false; const c = closestOnSeg(s[0], s[1], s[2], s[3], px, pz); return Math.hypot(c[0] - px, c[1] - pz) < s[4] / 2 + 0.4; });
  // each crossing is mapped once per signal head as well: paint it once
  const drawn = [], treeAt = (x, z) => gGet(tGrid, x, z).some(t => Math.hypot(t[0] - x, t[1] - z) < 6);
  for (const q of C) {
    q.signal = /^(pelican|toucan|signal|pegasus)$/.test(q.k);
    if (drawn.some(o => Math.hypot(o.x - q.x, o.z - q.z) < 5.5 && Math.abs(o.dx * q.dx + o.dz * q.dz) > 0.8)) continue;
    const at = (u, v) => [q.x + q.dx * u + q.dz * v, q.z + q.dz * u - q.dx * v], free = (u, v = 0) => !meets(...at(u, v), q.dx, q.dz);
    q.reach = {}; for (const e of [-1, 1]) { let r = 0; while (r < 13 && free(e * (r + 1)) && onRoad(...at(e * (r + 1), 0), -1)) r++; q.reach[e] = r; }
    // a refuge in the middle of a wide two-way street, with a keep-left bollard at each end
    q.island = (q.signal || q.k === 'zebra' || q.k === 'marked') && !q.ow && q.hw >= 5.4 && q.reach[1] >= 6 && q.reach[-1] >= 6;
    if (q.island) for (const e of [-1, 1]) { const [ix, iz] = at(e * 3.3, 0), [bx, bz] = at(e * 4.2, 0); addPlatform(ix, iz, 0.7, 1.5, hAt(ix, iz) + 0.2, Math.atan2(q.dx, q.dz), 0.5); gAdd(tGrid, bx - 1, bz - 1, bx + 1, bz + 1, [bx, bz, 0.25]); }
    drawn.push(q);
  }
  for (const r of roads) { if (r.w < (r.ow ? 7 : 13) || r.br) continue; let run = 30;
    for (let i = 0; i < r.p.length - 1; i++) { const a = r.p[i], b = r.p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 1) continue; const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
      for (let s = 0; s < l; s += 3) { run += 3; if (run < 48 || s < 4 || s > l - 4) continue; let x = a[0] + dx * s, z = a[1] + dz * s, half = r.w / 2;
        if (r.ow) {   // a dual carriageway mapped as two one-way streets: the refuge stands between them
          const ox = -dz * r.ow, oz = dx * r.ow; let gap = 0; for (const t of gGet(rGrid, x + ox * (half + 2), z + oz * (half + 2))) { if (t[4] < 7 || !t[5]) continue; const tl = Math.hypot(t[2] - t[0], t[3] - t[1]) || 1; if (((t[2] - t[0]) * dx + (t[3] - t[1]) * dz) / tl * t[5] * r.ow > -0.97) continue;
            const c = closestOnSeg(t[0], t[1], t[2], t[3], x, z), side = (c[0] - x) * ox + (c[1] - z) * oz, along = Math.abs((c[0] - x) * dx + (c[1] - z) * dz), room = side - half - t[4] / 2; if (along < 1.5 && room > -3.5 && room < 2.5) gap = side; }
          if (!gap) continue; x += ox * gap / 2; z += oz * gap / 2; half += gap / 2;
        }
        if (Math.abs(x) > WORLD - 6 || Math.abs(z) > WORLD - 6) continue;
        let ok = !drawn.some(o => Math.hypot(o.x - x, o.z - z) < 20); for (let u = -9; ok && u <= 9; u += 3) if (meets(x + dx * u, z + dz * u, dx, dz)) ok = false; if (ok && (treeAt(x, z) || buildingAt(x, z))) ok = false; if (!ok) continue;
        run = 0; const q = { x, z, dx, dz, hw: half, k: 'refuge', ow: 0, island: true, reach: { 1: 9, [-1]: 9 } }; drawn.push(q);
        for (const e of [-1, 1]) { const ix = x + dx * e * 3.3, iz = z + dz * e * 3.3, bx = x + dx * e * 4.05, bz = z + dz * e * 4.05; addPlatform(ix, iz, 0.7, 1.5, hAt(ix, iz) + 0.2, Math.atan2(dx, dz), 0.5); gAdd(tGrid, bx - 1, bz - 1, bx + 1, bz + 1, [bx, bz, 0.25]); } } } }
  // LOOK RIGHT, LOOK LEFT and BUS STOP, as painted on the road
  const wordMat = underLamps(new THREE.MeshStandardMaterial({ roughness: 0.8, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5, map: (() => {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 1024; const g = c.getContext('2d'); g.fillStyle = 'rgba(236,232,220,0)'; g.fillRect(0, 0, 1024, 1024); g.textAlign = 'center'; g.textBaseline = 'middle';
    const word = (t, x, y, w, h, col) => { g.save(); g.translate(x, y); g.font = '700 200px Arial, sans-serif'; const mw = g.measureText(t).width; g.scale(w / mw, h / 146); g.fillStyle = col; g.fillText(t, 0, 10); g.restore(); };
    const arrow = (x, y, s) => { g.fillStyle = '#ece8dc'; g.beginPath(); g.moveTo(x - s * 190, y - 16); g.lineTo(x + s * 90, y - 16); g.lineTo(x + s * 90, y - 52); g.lineTo(x + s * 200, y); g.lineTo(x + s * 90, y + 52); g.lineTo(x + s * 90, y + 16); g.lineTo(x - s * 190, y + 16); g.fill(); };
    word('LOOK', 256, 90, 400, 140, '#ece8dc'); word('RIGHT', 256, 262, 440, 140, '#ece8dc'); arrow(256, 420, 1);
    word('LOOK', 768, 90, 400, 140, '#ece8dc'); word('LEFT', 768, 262, 400, 140, '#ece8dc'); arrow(768, 420, -1);
    word('BUS STOP', 512, 768, 980, 400, '#e3bb45');
    const d = g.getImageData(0, 0, 1024, 1024), y = 512 * 1024 * 4; for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3] < 255) { const bus = i >= y; if (d.data[i + 3] === 0) { d.data[i] = bus ? 227 : 236; d.data[i + 1] = bus ? 187 : 232; d.data[i + 2] = bus ? 69 : 220; d.data[i + 3] = 1; } }
    g.putImageData(d, 0, 0); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t; })() }));
  // bus stop cages: the yellow box at the kerb wherever the map has a stop on a main road
  const cages = [];
  for (const s of (data.x || {}).bus || []) {
    let best = null, bd = 9; for (const r of gGet(rGrid, s[0], s[1])) { if (r[4] < 9) continue; const c = closestOnSeg(r[0], r[1], r[2], r[3], s[0], s[1]), d = Math.hypot(c[0] - s[0], c[1] - s[1]) - r[4] / 2; if (d < bd) { bd = d; best = { c, r }; } }
    if (!best) continue; const { c, r } = best, l = Math.hypot(r[2] - r[0], r[3] - r[1]) || 1, dx = (r[2] - r[0]) / l, dz = (r[3] - r[1]) / l, side = Math.sign((s[0] - c[0]) * dz - (s[1] - c[1]) * dx) || 1, hw = r[4] / 2;
    if (cages.some(q => Math.hypot(q.x - c[0], q.z - c[1]) < 24)) continue;
    const q = { cage: true, x: c[0], z: c[1], dx, dz, hw, side }; let ok = true; for (const u of [-10, -5, 0, 5, 10]) { const px = q.x + dx * u, pz = q.z + dz * u; if (meets(px, pz, dx, dz) || !onRoad(px, pz, -hw + 1)) ok = false; if (drawn.some(o => Math.hypot(o.x - px, o.z - pz) < 5)) ok = false; }
    if (ok) cages.push(q);
  }
  function build(list) {
    const D = soupBuilder(), WP = [], WU = [];
    for (const q of list) {
      const { x, z, dx, dz, hw, k } = q;
      const V = (u, v, up = 0.116) => { const px = x + dx * u + dz * v, pz = z + dz * u - dx * v; return [px, hAt(px, pz) + up, pz]; };
      const quad = (u0, v0, u1, v1, col, up) => D.quad(V(u0, v0, up), V(u1, v0, up), V(u1, v1, up), V(u0, v1, up), col);
      const word = (corners, uv) => { const [A0, B0, C0, D0] = corners.map(p => V(p[0], p[1], 0.119)), [u0, v0, u1, v1] = uv; const up = (B0[2] - A0[2]) * (C0[0] - A0[0]) - (B0[0] - A0[0]) * (C0[2] - A0[2]) > 0; if (up) { WP.push(...A0, ...B0, ...C0, ...A0, ...C0, ...D0); WU.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1); } else { WP.push(...A0, ...C0, ...B0, ...A0, ...D0, ...C0); WU.push(u0, v0, u1, v1, u1, v0, u0, v0, u0, v1, u1, v1); } };
      const W = '#e8e4d8';
      if (q.cage) {
        const e = q.side, v0 = e * (hw - 0.75), v1 = e * (hw - 3.35), Y = '#d8ad3c';
        for (let u = -11; u < 11; u += 1.5) { quad(u, v1 - 0.09, u + 0.9, v1 + 0.09, Y); quad(u, v0 - 0.09, u + 0.9, v0 + 0.09, Y); }
        for (const u of [-11, 10.9]) quad(u, Math.min(v0, v1), u + 0.2, Math.max(v0, v1), Y);
        word([[-3.4 * e, e * (hw - 2.9)], [3.4 * e, e * (hw - 2.9)], [3.4 * e, e * (hw - 1.2)], [-3.4 * e, e * (hw - 1.2)]], [0, 0, 1, 0.5]);
        continue;
      }
      if (k === 'zebra') {
        for (let v = -hw + 0.55; v < hw - 0.4; v += 1.1) quad(-1.6, v - 0.29, 1.6, v + 0.29, '#efede4');
        for (const e of [-1, 1]) if (q.reach[e] > 3) for (let v = -hw + 0.7; v < hw - 0.5; v += 1) quad(e * 2.6 - 0.1, v - 0.25, e * 2.6 + 0.1, v + 0.25, W);   // give way
        // Belisha beacons on both pavements: banded poles with an amber globe
        for (const e of [-1, 1]) {
          const bx = x + dz * e * (hw + 0.65), bz = z - dx * e * (hw + 0.65), gy = hAt(bx, bz) + 0.02;
          for (let band = 0; band < 5; band++) D.box(bx, gy + 0.3 + band * 0.55, bz, dx, dz, dz, -dx, 0.11, 0.55, 0.11, band % 2 ? '#f2f0e6' : '#26292b', true);
          D.box(bx, gy + 3.06, bz, dx, dz, dz, -dx, 0.34, 0.34, 0.34, '#ff9a1c', true);
        }
      } else if (q.signal) {
        // two rows of white studs across the carriageway, and a stop line for whichever side is coming
        for (let v = -hw + 0.6; v < hw - 0.4; v += 0.7) for (const u of [-1.5, 1.5]) if (!meets(V(u, v)[0], V(u, v)[2], dx, dz)) quad(u - 0.11, v - 0.11, u + 0.11, v + 0.11, W);
        for (const e of [-1, 1]) { if (q.reach[e] < 3 || tangled(q.x, q.z) || [-0.7, 0, 0.7].some(t => { const p = V(e * 2.7, hw * t); return meets(p[0], p[2], dx, dz); })) continue; if (q.ow) { if (e === -q.ow) quad(e * 2.7 - 0.14, -hw + 0.8, e * 2.7 + 0.14, hw - 0.8, W); } else { const a = e < 0 ? 0.2 : -hw + 0.8, b = e < 0 ? hw - 0.8 : -0.2; quad(e * 2.7 - 0.14, a, e * 2.7 + 0.14, b, W); } }
        // its signals stand with the junction signals (see 'traffic lights'), so they share one model and one cycle
      } else if (k === 'marked' || k === 'other') {
        for (let v = -hw + 0.65; v < hw - 0.4; v += 1.2) for (const u of [-0.75, 0.75]) quad(u - 0.07, v - 0.07, u + 0.07, v + 0.07, '#d8d4c8');
      }
      if (q.signal || k === 'zebra' || k === 'refuge') {
        // zigzags either side
        if (k !== 'refuge' && !tangled(x, z)) for (const e of [-1, 1]) { const n = Math.min(4, Math.floor((q.reach[e] - 3.4) / 2)); for (let i = 0; i < n; i++) for (const v of q.island ? [-hw + 1.0, hw - 1.0] : [-hw + 1.0, 0, hw - 1.0]) { const s = i % 2 ? 0.2 : -0.2, u0 = e * (3.4 + i * 2), u1 = e * (5.1 + i * 2); D.quad(V(u0, v - s - 0.06), V(u1, v + s - 0.06), V(u1, v + s + 0.06), V(u0, v - s + 0.06), W); } }
        // tactile paving at the dropped kerb: red at signals, buff at zebras
        for (const e of [-1, 1]) { const a = V(0, e * (hw + 1.0), 0); if (onRoad(a[0], a[2], 0.1) || buildingAt(a[0], a[2])) continue; const [c0, c1] = q.signal ? ['#9c5a4c', '#a96656'] : ['#b89d6e', '#c4aa7b'];
          for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { const u = -1.2 + i * 0.4, v = e * (hw + 0.42 + j * 0.4); quad(u + 0.008, v, u + 0.392, v + e * 0.384, (i + j) % 2 ? c0 : c1, 0.035);
            for (let s = 0; s < 9; s++) { const bu = u + 0.08 + (s % 3) * 0.12, bv = v + e * (0.08 + Math.floor(s / 3) * 0.12); quad(bu - 0.026, bv - 0.026, bu + 0.026, bv + 0.026, q.signal ? '#c08573' : '#dcc698', 0.041); } } }
        // which way to look, read from each kerb
        for (const e of [-1, 1]) { const right = q.ow ? q.ow === e : true, r = 0.95, near = e * (hw - 0.95), far = e * (hw - 2.5), mid = V(0, e * (hw - 1.7)), foot = V(0, e * (hw + 0.8)); if (k !== 'refuge' && (hw > 4.4 || e === 1) && !meets(mid[0], mid[2], dx, dz) && !onRoad(foot[0], foot[2], 0)) word([[e * r, near], [-e * r, near], [-e * r, far], [e * r, far]], right ? [0, 0.5, 0.5, 1] : [0.5, 0.5, 1, 1]); }
      }
      if (k === 'refuge') for (const e of [-1, 1]) {   // painted hatching tapers away from each end
        for (const v of [-1, 1]) D.quad(V(e * 5.3, v * 0.62 - 0.06), V(e * 13, v * 0.08 - 0.05), V(e * 13, v * 0.08 + 0.05), V(e * 5.3, v * 0.62 + 0.06), W);
        for (let i = 0; i < 4; i++) { const u = 5.9 + i * 1.6, w = 0.56 - i * 0.11; D.quad(V(e * u, -w), V(e * (u + 0.22), -w), V(e * (u + 0.22 + w), w), V(e * (u + w), w), W); }
      }
      if (q.island) for (const e of [-1, 1]) {
        const g0 = V(e * 3.3, 0, 0), top = '#a9a294', side = '#cfc9bb', N = 7, ring = [];
        for (let i = 0; i < 4 * N; i++) { const a = i / (4 * N) * TAU, su = Math.sign(Math.cos(a)) * 0.85, pu = e * 3.3 + su + Math.cos(a) * 0.65, pv = Math.sin(a) * 0.65; ring.push([pu, pv]); }
        for (let i = 0; i < ring.length; i++) { const p = ring[i], n = ring[(i + 1) % ring.length]; D.quad(V(p[0], p[1], 0.05), V(n[0], n[1], 0.05), V(n[0], n[1], 0.2), V(p[0], p[1], 0.2), side);
          const c = V(e * 3.3, 0, 0.2), i0 = [e * 3.3 + (p[0] - e * 3.3) * 0.86, p[1] * 0.78], i1 = [e * 3.3 + (n[0] - e * 3.3) * 0.86, n[1] * 0.78]; D.quad(V(p[0], p[1], 0.2), V(n[0], n[1], 0.2), V(...i1, 0.2), V(...i0, 0.2), side); D.tri(V(...i0, 0.2), V(...i1, 0.2), c, D.rgb(top)); }
        // the bollard: a pale lit shell with a blue keep-left roundel on the side drivers see
        const b = V(e * 4.05, 0, 0.2); D.box(b[0], b[1] + 0.12, b[2], dz, -dx, dx, dz, 0.46, 0.24, 0.3, '#2a2d30', true); D.box(b[0], b[1] + 0.62, b[2], dz, -dx, dx, dz, 0.42, 0.8, 0.24, '#e9e3c8', true); D.box(b[0], b[1] + 1.05, b[2], dz, -dx, dx, dz, 0.34, 0.08, 0.2, '#e9e3c8', true);
        const F = (r, h, o) => { const p = V(e * (4.05 + 0.12 + o), r * e, 0.2); p[1] += h; return p; };
        const disc = (r, o, col) => { for (let i = 0; i < 16; i++) { const a = i / 16 * TAU, a2 = (i + 1) / 16 * TAU; D.tri(F(0, 0.7, o), F(Math.cos(a) * r, 0.7 + Math.sin(a) * r, o), F(Math.cos(a2) * r, 0.7 + Math.sin(a2) * r, o), D.rgb(col)); } };
        disc(0.185, 0.006, '#f4f2ea'); disc(0.168, 0.010, '#1d57a8');
        const ln = (a0, h0, a1, h1, w) => { const l = Math.hypot(a1 - a0, h1 - h0), nx = -(h1 - h0) / l * w, nh = (a1 - a0) / l * w; D.quad(F(a0 + nx, 0.7 + h0 + nh, 0.014), F(a1 + nx, 0.7 + h1 + nh, 0.014), F(a1 - nx, 0.7 + h1 - nh, 0.014), F(a0 - nx, 0.7 + h0 - nh, 0.014), '#f4f2ea'); };
        ln(0.09, 0.09, -0.09, -0.09, 0.022); ln(-0.1, -0.1, -0.1, 0.03, 0.02); ln(-0.1, -0.1, 0.03, -0.1, 0.02);
      }
    }
    const out = [], m = D.mesh(decorMat); if (m) { m.receiveShadow = true; scene.add(m); out.push(m); }
    if (WP.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(WP, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(WU, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(WP.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); wordMat.side = THREE.DoubleSide; const w = new THREE.Mesh(g, wordMat); w.receiveShadow = true; scene.add(w); out.push(w); }
    return out;
  }
  C.length = 0; C.push(...drawn, ...cages);
  for (const c of cellMap(C, q => [q.x, q.z], 300)) addLazy(c.x, c.z, 150, 240, () => build(c.list));
})();

// ---------- mapped local detail (OSM local_detail / ucl_detail layers): walkable steps, real walls & railings ----------
let mappedStepCount = 0, mappedBarrierCount = 0;
(function mappedLocalDetail() {
  const layer = (A.layers && A.layers.localDetail) || (A.layers && A.layers.uclDetail);
  if (!layer) return;
  const DS = soupBuilder(), DI = soupBuilder();
  if (Array.isArray(layer.steps)) {
    for (const st of layer.steps) {
      if (!st || st.indoor || st.conv || !Array.isArray(st.p) || st.p.length < 2) continue;
      const a = st.p[0], b = st.p[st.p.length - 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1 || L > 9) continue;
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      if (Math.hypot(mx + 204, mz + 2578) < 27 || buildingAt(mx, mz) || inWaterRaw(mx, mz) || onRoad(mx, mz, -0.2)) continue;
      const n = Math.min(10, Math.max(2, st.n || Math.round(L / 0.38) || 4)), w = Math.min(5, Math.max(1.2, st.w || 2.4)), tread = L / n;
      const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L, tx = -dz, tz = dx;
      const base = Math.min(hAt(a[0], a[1]), hAt(b[0], b[1])) - 0.04, riseTot = Math.min(1.15, n * 0.14), sr = riseTot / n;
      const highAtStart = st.inc === 'down' || (buildingAt(a[0] + dx * 1.2, a[1] + dz * 1.2) && !buildingAt(b[0] - dx * 1.2, b[1] - dz * 1.2));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n, px = a[0] + (b[0] - a[0]) * t, pz = a[1] + (b[1] - a[1]) * t;
        const topRel = highAtStart ? riseTot - (i + 0.5) * sr : (i + 0.5) * sr;
        DS.box(px, base + topRel / 2 - 0.06, pz, tx, tz, dx, dz, w, topRel + 0.16, tread + 0.02, i & 1 ? '#c9c2b0' : '#d4cdbb', true);
        addPlatform(px, pz, w / 2, tread / 2 + 0.02, base + topRel, Math.atan2(dx, dz), 0.5);
      }
      mappedStepCount++;
    }
  }
  // Real OSM perimeter walls, retaining walls and wrought-iron railings around the 7 landmark complexes
  if (Array.isArray(layer.barriers)) {
    for (const br of layer.barriers) {
      if (!br || !Array.isArray(br.p) || br.p.length < 2) continue;
      if (br.k !== 'wall' && br.k !== 'retaining_wall' && br.k !== 'fence' && br.k !== 'railing') continue;
      const isRail = br.k === 'fence' || br.k === 'railing';
      const h = Math.min(isRail ? 2.4 : 2.6, Math.max(0.75, br.h || (isRail ? 1.55 : br.k === 'retaining_wall' ? 1.25 : 1.15)));
      let placed = false;
      for (let i = 0; i < br.p.length - 1; i++) {
        const a = br.p[i], c = br.p[i + 1], seg = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (seg < 0.8 || seg > 120) continue;
        const tx = (c[0] - a[0]) / seg, tz = (c[1] - a[1]) / seg, nx = -tz, nz = tx;
        const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
        if (inWaterRaw(mx, mz) || onRoad(mx, mz, 0.25) || buildingAt(mx, mz)) continue;
        // Skip UCL Gower St gate opening already hand-built
        if (Math.hypot(mx + 253, mz + 2547) < 12) continue;
        const gy = Math.min(hAt(a[0], a[1]), hAt(c[0], c[1]));
        if (isRail) {
          // Low Portland-stone dwarf wall + wrought-iron top/bottom rails & vertical pickets
          DS.box(mx, gy + 0.16, mz, tx, tz, nx, nz, seg, 0.34, 0.28, '#cfc7b2', true);
          DI.box(mx, gy + h - 0.08, mz, tx, tz, nx, nz, seg, 0.055, 0.055, '#191c1e', true);
          DI.box(mx, gy + 0.42, mz, tx, tz, nx, nz, seg, 0.045, 0.045, '#191c1e', true);
          const step = Math.max(0.55, seg / Math.min(36, Math.max(2, Math.round(seg / 0.65))));
          for (let s = 0; s <= seg + 0.02; s += step) {
            const u = Math.min(seg, s), px = a[0] + tx * u, pz = a[1] + tz * u;
            const py = hAt(px, pz), mainPost = s === 0 || s + step > seg;
            DI.box(px, py + h / 2, pz, tx, tz, nx, nz, mainPost ? 0.08 : 0.032, mainPost ? h + 0.08 : h - 0.32, mainPost ? 0.08 : 0.032, '#181b1d', true);
          }
        } else {
          DS.box(mx, gy + h / 2, mz, tx, tz, nx, nz, seg, h, 0.36, br.k === 'retaining_wall' ? '#b9b19c' : '#d2cab6', true);
          DS.box(mx, gy + h + 0.06, mz, tx, tz, nx, nz, seg + 0.08, 0.13, 0.44, '#e0d8c4', true);
        }
        placed = true;
      }
      if (placed) mappedBarrierCount++;
    }
  }
  const ms = DS.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 }));
  if (ms) { ms.castShadow = ms.receiveShadow = true; scene.add(ms); }
  const mi = DI.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.55 }));
  if (mi) { mi.castShadow = mi.receiveShadow = true; scene.add(mi); }
})();

await breathe(84, 'Planting gardens');
// ---------- planting: shrubs and flower beds in the parks ----------
(function planting() {
  const bushes = [], flowers = [];
  for (const g of data.g) { const bb = bbox(g), n = Math.min(400, Math.floor((bb[2] - bb[0]) * (bb[3] - bb[1]) / 260));
    for (let i = 0; i < n; i++) { const x = bb[0] + rand() * (bb[2] - bb[0]), z = bb[1] + rand() * (bb[3] - bb[1]); if (!pip(g, x, z) || onRoad(x, z, 1) || inWaterRaw(x, z) || buildingAt(x, z)) continue;
      if (rand() < 0.72) bushes.push([x, z, 0.5 + rand() * 0.8]); else { const hue = rand(); for (let k = 0; k < 14; k++) { const fx = x + (rand() - .5) * 2.8, fz = z + (rand() - .5) * 2.8; if (!onRoad(fx, fz, 0.3)) flowers.push([fx, fz, 0.7 + rand() * .6, hue]); } } } }
  const dm = new THREE.Object3D(), col = new THREE.Color();
  const put = (list, geo, mat, y, range, tint, shadow) => { for (const c of cellMap(list, q => q, 160)) { const im = new THREE.InstancedMesh(geo, mat, c.list.length); c.list.forEach((q, i) => { dm.position.set(q[0], hAt(q[0], q[1]) + y * q[2], q[1]); dm.rotation.set(0, q[0] * 7, 0); dm.scale.setScalar(q[2]); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); tint(col, q); im.setColorAt(i, col); }); im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: range + 80 }); } };
  // Textured alpha-cutout leaf-spray shrubs matching the plane trees (replaces blocky faceted icosahedron balls)
  const shrubLeafMat = new THREE.MeshStandardMaterial({ map: surf.leaf(2), alphaTest: 0.44, side: THREE.DoubleSide, roughness: 0.86 });
  shrubLeafMat.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.08;'); };
  const shrub = (() => { const P = [], N = [], U = [], v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
    for (let i = 0; i < 64; i++) {
      const y = 1 - 2 * (i + 0.5) / 64, ph = i * 2.39996, rr = Math.sqrt(Math.max(0, 1 - y * y));
      const k = 0.25 + hashAt(i, 3.1) * 0.42;
      d.set(Math.cos(ph) * rr, Math.abs(y) * 0.9 + 0.1, Math.sin(ph) * rr).normalize();
      v.set(d.x * k * 1.15, d.y * k * 0.82, d.z * k * 1.15);
      a.set(hashAt(i, 7) - 0.5, hashAt(i, 11) - 0.5, hashAt(i, 13) - 0.5).cross(d).normalize();
      b.crossVectors(d, a).normalize();
      const s = 0.22 + hashAt(i, 5.7) * 0.16;
      const n = [d.x, Math.max(0.25, d.y), d.z], l = Math.hypot(...n) || 1;
      for (const [i2, j] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
        P.push(v.x + (a.x * i2 + b.x * j) * s, v.y + (a.y * i2 + b.y * j) * s, v.z + (a.z * i2 + b.z * j) * s);
        N.push(n[0] / l, n[1] / l, n[2] / l);
        U.push((i2 + 1) / 2, (j + 1) / 2);
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); return g; })();
  put(bushes, shrub, shrubLeafMat, 0.08, 220, (c, q) => c.setHSL(0.24 + hashAt(q[0], q[1]) * 0.08, 0.38, 0.42 + hashAt(q[1], q[0]) * 0.14), true);
  const bloom = (() => { const parts = []; for (const [x, y, z, k] of [[0, 0.1, 0, 1], [0.13, 0.02, 0.07, 0.8], [-0.11, 0.04, -0.09, 0.85], [-0.05, -0.01, 0.14, 0.7]]) { for (let i = 0; i < 6; i++) parts.push(new THREE.SphereGeometry(0.044, 6, 4).scale(1, 0.24, 0.55).translate(0.046, 0, 0).rotateZ(0.28).rotateY(i / 6 * TAU).scale(k, k, k).translate(x, y, z)); parts.push(new THREE.SphereGeometry(0.022 * k, 6, 4).translate(x, y + 0.012, z)); }
    const P = [], N = []; for (const g of parts) { const n = g.index ? g.toNonIndexed() : g; P.push(...n.attributes.position.array); N.push(...n.attributes.normal.array); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); return g; })();
  const stalks = (() => { const P = [], N = []; for (const [x, y, z] of [[0, 0.1, 0], [0.13, 0.02, 0.07], [-0.11, 0.04, -0.09], [-0.05, -0.01, 0.14]]) for (const g of [new THREE.CylinderGeometry(0.007, 0.007, 0.2, 4).translate(x, y - 0.1, z), new THREE.SphereGeometry(0.06, 6, 4).scale(1, 0.18, 0.45).rotateZ(0.6).translate(x + 0.045, y - 0.12, z)]) { const n = g.toNonIndexed(); P.push(...n.attributes.position.array); N.push(...n.attributes.normal.array); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); return g; })();
  put(flowers, stalks, new THREE.MeshStandardMaterial({ roughness: 0.9 }), 0.18, 70, c => c.setHSL(0.27, 0.45, 0.24), false);
  put(flowers, bloom, new THREE.MeshStandardMaterial({ roughness: 0.8 }), 0.18, 130, (c, q) => c.setHSL([0.96, 0.13, 0.78, 0.04, 0.9][(q[3] * 5) | 0], 0.75, 0.58), false);
})();

await breathe(86, 'Scattering details');
// ---------- ground detail: grass underfoot, fallen leaves, covers and gratings, cafe tables and street clutter ----------
(function groundDetail() {
  const greens = data.g.map(p => ({ p, bb: bbox(p) })), gG = new Map(); for (const g of greens) gAdd(gG, g.bb[0], g.bb[1], g.bb[2], g.bb[3], g);
  const inGreen = (x, z) => gGet(gG, x, z).some(g => x > g.bb[0] && x < g.bb[2] && z > g.bb[1] && z < g.bb[3] && pip(g.p, x, z));
  const onDrive = onStreet;
  const free = (x, z, pad) => !onDrive(x, z, pad) && !buildingAt(x, z) && !inWaterRaw(x, z) && deckAt(x, z) === null;
  const dm = new THREE.Object3D(), col = new THREE.Color();
  const tris = list => { const g = new THREE.BufferGeometry(), P = []; for (const t of list) P.push(...t); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); const N = []; for (let i = 0; i < P.length / 3; i++) N.push(0, 1, 0); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); return g; };
  const tuft = tris([0, 1, 2, 3, 4].map(i => { const a = i * 2.4, r = 0.05 + (i % 3) * 0.045, x = Math.cos(a) * r, z = Math.sin(a) * r, w = 0.013, h = 0.1 + (i % 3) * 0.035; return [x - w, 0, z, x + w, 0, z, x + Math.cos(a) * 0.05, h, z + Math.sin(a) * 0.05]; }));
  // a five-pointed plane leaf, curling up at its tips, with a stalk
  const leaf = tris((() => { const o = [[0.095, 0], [0.04, 0.018], [0.05, 0.062], [0.012, 0.042], [-0.018, 0.078], [-0.028, 0.034], [-0.062, 0.03], [-0.045, 0.006], [-0.062, -0.03], [-0.028, -0.034], [-0.018, -0.078], [0.012, -0.042], [0.05, -0.062], [0.04, -0.018]], up = (x, z) => 0.008 + (x * x + z * z) * 2.2;
    const t = o.map((p, i) => { const q = o[(i + 1) % o.length]; return [0, 0.012, 0, q[0], up(q[0], q[1]), q[1], p[0], up(p[0], p[1]), p[1]]; }); t.push([-0.04, 0.012, 0.003, -0.105, 0.016, 0, -0.04, 0.012, -0.003]); return t; })());
  const grassMat = new THREE.MeshStandardMaterial({ roughness: 1, envMapIntensity: 0.14, side: THREE.DoubleSide }), leafMat = new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide });
  // blades are lit like the lawn they stand in, whichever side you see
  grassMat.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);'); };
  const inst = (geo, mat, list, place) => { if (!list.length) return null; const im = new THREE.InstancedMesh(geo, mat, list.length); list.forEach((q, i) => { place(q); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); im.setColorAt(i, col); }); im.receiveShadow = true; im.userData.shared = true; im.geometry = geo; im.computeBoundingSphere(); scene.add(im); return im; };
  // grass and daisies: only in the cells right around you
  const G = 24, gCells = new Map();
  for (const g of greens) for (let i = Math.floor(g.bb[0] / G); i <= Math.floor(g.bb[2] / G); i++) for (let j = Math.floor(g.bb[1] / G); j <= Math.floor(g.bb[3] / G); j++) gCells.set(i + ',' + j, [i * G, j * G]);
  for (const [x0, z0] of gCells.values()) addLazy(x0 + G / 2, z0 + G / 2, G / 2, 34, () => { const blades = [], daisies = [];
    for (let x = x0; x < x0 + G; x += 0.27) for (let z = z0; z < z0 + G; z += 0.27) { const h = hashAt(x * 3.7, z * 5.3), h2 = hashAt(z * 2.9, x * 4.1), qx = x + h * 0.30, qz = z + h2 * 0.30; if (!inGreen(qx, qz) || !free(qx, qz, 0.5)) continue; blades.push([qx, qz, h, h2]); if (h2 > 0.994 && hashAt(Math.floor(qx / 5), Math.floor(qz / 5)) > 0.65) daisies.push([qx + 0.1, qz, h]); }
    return [inst(tuft, grassMat, blades, ([x, z, h, h2]) => { dm.position.set(x, hAt(x, z) - 0.012, z); dm.rotation.set(0, h * TAU, 0); dm.scale.set(0.95, 0.30 + h2 * 0.36, 0.95); const patch = hashAt(Math.floor(x / 3.5), Math.floor(z / 3.5)); col.setHSL(0.245 + patch * 0.03 + h * 0.008, 0.40, 0.125 + h2 * 0.085 + (Math.floor((x + z * 0.35) / 2.6) & 1) * 0.012); }),
      inst(leaf, leafMat, daisies, ([x, z, h]) => { dm.position.set(x, hAt(x, z) + 0.035, z); dm.rotation.set(0, h * TAU, 0); dm.scale.setScalar(0.32); col.set(h > 0.5 ? 0xd2d6c4 : 0xc4b85e); })].filter(Boolean); });
  // fallen plane leaves drifted under every tree
  const treeList = (data.t || []).filter(([x, z]) => !buildingAt(x, z) && !inWaterRaw(x, z));
  // Cast-iron tree-pit grates & dark soil squares under street trees sitting on pavement (not inside parks)
  const treePits = treeList.filter(([tx, tz]) => !inGreen(tx, tz) && !onRoad(tx, tz, -0.1));
  const pitGeo = new THREE.PlaneGeometry(1.55, 1.55).rotateX(-PI / 2);
  const pitMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0.22, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    map: canvasTex(128, (g, S) => {
      g.fillStyle = '#6c6458'; g.fillRect(0, 0, S, S); // soft warm earth harmonized with Yorkstone
      for (let i = 0; i < 140; i++) { g.fillStyle = i % 2 ? 'rgba(66,58,48,0.32)' : 'rgba(128,118,104,0.28)'; g.fillRect(Math.random() * S, Math.random() * S, 4, 4); }
      g.strokeStyle = '#8b877e'; g.lineWidth = 8; g.strokeRect(4, 4, S - 8, S - 8); // light granite kerb surround
      g.strokeStyle = '#535658'; g.lineWidth = 3; for (let i = 18; i < S - 10; i += 14) { g.beginPath(); g.moveTo(i, 8); g.lineTo(i, S - 8); g.stroke(); g.beginPath(); g.moveTo(8, i); g.lineTo(S - 8, i); g.stroke(); }
      g.fillStyle = '#5d5448'; g.beginPath(); g.arc(S / 2, S / 2, 24, 0, TAU); g.fill();
      g.strokeStyle = '#626568'; g.lineWidth = 5; g.beginPath(); g.arc(S / 2, S / 2, 24, 0, TAU); g.stroke();
    }, 1) });
  for (const c of cellMap(treePits, t => [t[0], t[1]], 180)) {
    const im = new THREE.InstancedMesh(pitGeo, pitMat, c.list.length);
    c.list.forEach(([tx, tz], i) => { dm.position.set(tx, groundAt(tx, tz) + 0.025, tz); dm.rotation.set(0, 0, 0); dm.scale.setScalar(1); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); });
    im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: 180 });
  }
  for (const c of cellMap(treeList, t => [t[0], t[1]], 40)) addLazy(c.x, c.z, 20, 40, () => { const L = [];
    for (const [tx, tz] of c.list) for (let i = 0; i < 70; i++) { const h = hashAt(tx + i * 1.7, tz - i * 2.3), h2 = hashAt(tz + i * 3.1, tx + i * 0.9), a = h * TAU, r = Math.sqrt(h2) * 4.2, x = tx + Math.cos(a) * r, z = tz + Math.sin(a) * r; if (!buildingAt(x, z) && !inWaterRaw(x, z)) L.push([x, z, h, h2]); }
    return [inst(leaf, leafMat, L, ([x, z, h, h2]) => { dm.position.set(x, groundAt(x, z) + (inGreen(x, z) ? 0.07 : onRoad(x, z, 0) ? 0.06 : 0.005), z); dm.rotation.set((h2 - 0.5) * 0.3, h * 31, (h - 0.5) * 0.3); dm.scale.setScalar(0.7 + h2 * 0.8); col.setHSL(0.07 + h * 0.07, 0.62, 0.3 + h2 * 0.2); })].filter(Boolean); });
  // tables, chairs and umbrellas outside the real cafes, restaurants and pubs
  const cafes = (data.sh || []).filter(s => /^(cafe|restaurant|pub|bar|fast_food|ice_cream)$/.test(s[3]));
  const heroCafeSpots = [];
  if (A && A.props && A.props.chalkboard && cafes.length) {
    // Scatter authentic cafe A-board chalkboards on the pavement just outside real Soho/Westminster cafes & pubs
    const cbSpots = [];
    for (const s of cafes) {
      if (hashAt(s[0] * 1.13, s[1] * 1.91) > 0.45) continue;
      const fs = frontSpot(s); if (!fs) continue;
      const bx = fs.x + fs.nx * 1.15 + fs.tx * 1.1, bz = fs.z + fs.nz * 1.15 + fs.tz * 1.1;
      if (onDrive(bx, bz, 0.25) || buildingAt(bx, bz) || inWaterRaw(bx, bz)) continue;
      cbSpots.push([bx, bz, Math.atan2(fs.nx, fs.nz) + (hashAt(s[1], s[0]) - 0.5) * 0.45]);
    }
    if (cbSpots.length) {
      const cbParts = []; A.props.chalkboard.updateMatrixWorld(true);
      A.props.chalkboard.traverse(o => { if (!o.isMesh || !o.geometry) return; cbParts.push({ geo: o.geometry, mat: o.material, local: o.matrixWorld.clone() }); });
      const tmpCB = new THREE.Matrix4();
      for (const c of cellMap(cbSpots, q => q, 250)) for (const p of cbParts) {
        const im = new THREE.InstancedMesh(p.geo, p.mat, c.list.length);
        c.list.forEach((q, i) => { dm.position.set(q[0], groundAt(q[0], q[1]), q[1]); dm.rotation.set(0, q[2], 0); dm.scale.setScalar(0.84); dm.updateMatrix(); tmpCB.multiplyMatrices(dm.matrix, p.local); im.setMatrixAt(i, tmpCB); });
        im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); culls.push({ o: im, x: c.x, z: c.z, range: 95 });
      }
    }
  }
  let heroCafePool = null;
  if (A && A.props && A.props.cafe) {
    const cRoot = A.props.cafe; cRoot.updateMatrixWorld(true);
    const cInv = cRoot.matrixWorld.clone().invert(), cParts = [];
    cRoot.traverse(o => { if (!o.isMesh || !o.geometry) return; const im = new THREE.InstancedMesh(o.geometry, o.material, 16); im.count = 0; im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; scene.add(im); cParts.push({ im, local: cInv.clone().multiply(o.matrixWorld) }); });
    const tmpM = new THREE.Matrix4(); let lastCX = 1e9, lastCZ = 1e9, lastCount = -1;
    heroCafePool = {
      update(cx, cz) {
        if (!heroCafeSpots.length || (heroCafeSpots.length === lastCount && Math.hypot(cx - lastCX, cz - lastCZ) < 1.5)) return;
        lastCX = cx; lastCZ = cz; lastCount = heroCafeSpots.length;
        const near = [];
        for (let i = 0; i < heroCafeSpots.length; i++) { const s = heroCafeSpots[i], d2 = (s[0] - cx) ** 2 + (s[2] - cz) ** 2; if (d2 < 4225) near.push([d2, s]); }
        near.sort((a, b) => a[0] - b[0]);
        const active = near.slice(0, 16);
        active.forEach(([, s], i) => {
          dm.position.set(s[0], s[1], s[2]); dm.rotation.set(0, s[3], 0); dm.scale.setScalar(1.0); dm.updateMatrix();
          for (const p of cParts) { tmpM.multiplyMatrices(dm.matrix, p.local); p.im.setMatrixAt(i, tmpM); }
        });
        for (const p of cParts) { p.im.count = active.length; p.im.instanceMatrix.needsUpdate = true; }
      },
    };
    if (window.__heroProps) window.__heroProps.updateCafes = (x, z) => heroCafePool.update(x, z);
  }
  function frontSpot([x, z, n]) { let best = null, bd = 13;
    for (const dx of [-9, 0, 9]) for (const dz of [-9, 0, 9]) for (const b of gGet(bGrid, x + dx, z + dz)) { if (b.hand || b.style === 2) continue; const p = b.p; let area = 0; for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length]; area += a[0] * c[1] - c[0] * a[1]; } const sg = area > 0 ? 1 : -1;
      for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 4) continue; const q = closestOnSeg(a[0], a[1], c[0], c[1], x, z); let d = Math.hypot(q[0] - x, q[1] - z); if (d >= bd) continue; const nx = sg * (c[1] - a[1]) / L, nz = -sg * (c[0] - a[0]) / L;
        if (!free(q[0] + nx * 2.1, q[1] + nz * 2.1, 0.5)) continue; if (!onRoad(q[0] + nx * 7, q[1] + nz * 7, 5)) d += 6; if (d < bd) { bd = d; best = { x: q[0], z: q[1], nx, nz, tx: (c[0] - a[0]) / L, tz: (c[1] - a[1]) / L, n }; } } }
    return best; }
  const heroPlanterSpots = [], heroManholeSpots = [];
  let heroPlanterPool = null, heroManholePool = null;
  if (A && A.props && A.props.planter) {
    const pParts = []; A.props.planter.updateMatrixWorld(true);
    const pInv = A.props.planter.matrixWorld.clone().invert();
    A.props.planter.traverse(o => { if (!o.isMesh || !o.geometry) return; const im = new THREE.InstancedMesh(o.geometry, o.material, 10); im.count = 0; im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; scene.add(im); pParts.push({ im, local: pInv.clone().multiply(o.matrixWorld), dy: 0, s: 1.0 }); });
    // Top each stone/wood planter box with the sculpted alpha-cutout CC0 shrub_03_a variant if loaded
    if (A.props.shrub) {
      A.props.shrub.updateMatrixWorld(true);
      const sInv = A.props.shrub.matrixWorld.clone().invert(); let pickS = null;
      A.props.shrub.traverse(o => { if (o.isMesh && o.geometry && !pickS && /_a\b/i.test(o.name)) pickS = o; });
      if (!pickS) A.props.shrub.traverse(o => { if (o.isMesh && o.geometry && !pickS) pickS = o; });
      if (pickS) {
        pickS.geometry.computeBoundingBox();
        const lm = sInv.clone().multiply(pickS.matrixWorld), sb = pickS.geometry.boundingBox.clone().applyMatrix4(lm), sc = sb.getCenter(new THREE.Vector3());
        const sLocal = new THREE.Matrix4().makeTranslation(-sc.x, -sb.min.y, -sc.z).multiply(lm);
        if (pickS.material) { pickS.material.alphaTest = 0.45; pickS.material.side = THREE.DoubleSide; pickS.material.transparent = false; pickS.material.depthWrite = true; }
        const sim = new THREE.InstancedMesh(pickS.geometry, pickS.material, 10); sim.count = 0; sim.castShadow = true; sim.receiveShadow = true; sim.frustumCulled = false; scene.add(sim);
        pParts.push({ im: sim, local: sLocal, dy: 0.34, s: 1.55 });
      }
    }
    const tmpM = new THREE.Matrix4(), pm = new THREE.Object3D(); let lastPX = 1e9, lastPZ = 1e9, lastPC = -1;
    heroPlanterPool = {
      update(cx, cz) {
        if (!heroPlanterSpots.length || (heroPlanterSpots.length === lastPC && Math.hypot(cx - lastPX, cz - lastPZ) < 1.5)) return;
        lastPX = cx; lastPZ = cz; lastPC = heroPlanterSpots.length;
        const near = []; for (let i = 0; i < heroPlanterSpots.length; i++) { const s = heroPlanterSpots[i], d2 = (s[0] - cx) ** 2 + (s[2] - cz) ** 2; if (d2 < 4225) near.push([d2, s]); }
        near.sort((a, b) => a[0] - b[0]); const active = near.slice(0, 10);
        active.forEach(([, s], i) => { for (const p of pParts) { pm.position.set(s[0], s[1] + p.dy, s[2]); pm.rotation.set(0, s[3], 0); pm.scale.setScalar(p.s); pm.updateMatrix(); tmpM.multiplyMatrices(pm.matrix, p.local); p.im.setMatrixAt(i, tmpM); } });
        for (const p of pParts) { p.im.count = active.length; p.im.instanceMatrix.needsUpdate = true; }
      },
    };
    if (window.__heroProps) window.__heroProps.updatePlanters = (x, z) => heroPlanterPool.update(x, z);
  }
  if (A && A.props && A.props.manhole) {
    const mParts = []; A.props.manhole.updateMatrixWorld(true);
    const mInv = A.props.manhole.matrixWorld.clone().invert();
    A.props.manhole.traverse(o => { if (!o.isMesh || !o.geometry) return; const im = new THREE.InstancedMesh(o.geometry, o.material, 10); im.count = 0; im.castShadow = false; im.receiveShadow = true; im.frustumCulled = false; scene.add(im); mParts.push({ im, local: mInv.clone().multiply(o.matrixWorld) }); });
    const tmpM = new THREE.Matrix4(); let lastMX = 1e9, lastMZ = 1e9, lastMC = -1;
    heroManholePool = {
      update(cx, cz) {
        if (!heroManholeSpots.length || (heroManholeSpots.length === lastMC && Math.hypot(cx - lastMX, cz - lastMZ) < 1.5)) return;
        lastMX = cx; lastMZ = cz; lastMC = heroManholeSpots.length;
        const near = []; for (let i = 0; i < heroManholeSpots.length; i++) { const s = heroManholeSpots[i], d2 = (s[0] - cx) ** 2 + (s[2] - cz) ** 2; if (d2 < 2500) near.push([d2, s]); }
        near.sort((a, b) => a[0] - b[0]); const active = near.slice(0, 10);
        active.forEach(([, s], i) => { dm.position.set(s[0], s[1] - 0.03, s[2]); dm.rotation.set(0, s[3], 0); dm.scale.setScalar(1.0); dm.updateMatrix(); for (const p of mParts) { tmpM.multiplyMatrices(dm.matrix, p.local); p.im.setMatrixAt(i, tmpM); } });
        for (const p of mParts) { p.im.count = active.length; p.im.instanceMatrix.needsUpdate = true; }
      },
    };
    if (window.__heroProps) window.__heroProps.updateManholes = (x, z) => heroManholePool.update(x, z);
  }
  for (const c of cellMap(cafes, s => [s[0], s[1]], 70)) addLazy(c.x, c.z, 35, 95, () => { const D = soupBuilder(), used = [], guests = [];
    for (const shop of c.list) { const s = frontSpot(shop); if (!s || used.some(u => Math.hypot(u.x - s.x, u.z - s.z) < 4.2)) continue; used.push(s); const hv = hashAt(s.x, s.z), cloth = signCol(s.n, shop[3]), pave = [];
      const put = (u, out, y, w, h, d, hex) => { const x = s.x + s.tx * u + s.nx * out, z = s.z + s.tz * u + s.nz * out; D.box(x, groundAt(x, z) + y, z, s.tx, s.tz, s.nx, s.nz, w, h, d, hex, true); };
      for (const u of [-1.15, 1.15]) { const out = 1.45, x = s.x + s.tx * u + s.nx * out, z = s.z + s.tz * u + s.nz * out; if (!free(x, z, 0.7)) continue; pave.push(u);
        if (heroCafePool) { heroCafeSpots.push([x, groundAt(x, z), z, Math.atan2(s.tx, s.tz)]); }
        else { put(u, out, 0.74, 0.72, 0.05, 0.72, '#c9c4b8'); put(u, out, 0.37, 0.07, 0.72, 0.07, '#25282b'); put(u, out, 0.03, 0.42, 0.05, 0.42, '#25282b'); }
        for (const k of [-1, 1]) { if (!heroCafePool) { put(u + k * 0.62, out, 0.46, 0.4, 0.05, 0.4, '#3b3029'); put(u + k * 0.82, out, 0.72, 0.05, 0.5, 0.4, '#3b3029'); for (const a of [-0.17, 0.17]) for (const e of [-0.17, 0.17]) put(u + k * 0.62 + a, out + e, 0.23, 0.04, 0.46, 0.04, '#25282b'); }
          const r = hashAt(x + k * 5.3, z - k); if (r < 0.42) { const cx = x + s.tx * k * 0.66, cz = z + s.tz * k * 0.66; guests.push([cx, groundAt(cx, cz), cz, Math.atan2(-k * s.tx, -k * s.tz), r * 2.3 % 1]); } }
        put(u + 0.12, out + 0.1, 0.83, 0.09, 0.13, 0.09, '#f4f2ec'); put(u - 0.16, out - 0.08, 0.8, 0.11, 0.07, 0.11, '#7a4a2a');
        if (hv > 0.45) { put(u, out, 1.55, 0.05, 1.6, 0.05, '#d9d6cd'); const x2 = x, z2 = z, gy = groundAt(x2, z2), tip = [x2, gy + 2.62, z2]; for (let i = 0; i < 8; i++) { const a0 = i / 8 * TAU, a1 = (i + 1) / 8 * TAU, A = [x2 + Math.cos(a0) * 0.95, gy + 2.22, z2 + Math.sin(a0) * 0.95], B = [x2 + Math.cos(a1) * 0.95, gy + 2.22, z2 + Math.sin(a1) * 0.95]; D.quad(A, B, tip, tip, i & 1 ? '#ece6d6' : cloth); } } }
      if (pave.length) { put(2.35, 0.9, 0.46, 0.52, 0.9, 0.06, cloth); put(2.35, 0.94, 0.5, 0.42, 0.7, 0.02, '#23262a'); for (let k = 0; k < 3; k++) put(2.35, 0.955, 0.72 - k * 0.17, 0.3 - k * 0.05, 0.035, 0.01, '#e9e6da');
        for (const u of [-2.4, 2.9]) { if (heroPlanterPool) { const px = s.x + s.tx * u + s.nx * 0.5, pz = s.z + s.tz * u + s.nz * 0.5; heroPlanterSpots.push([px, groundAt(px, pz), pz, Math.atan2(s.tx, s.tz)]); } else { put(u, 0.5, 0.25, 0.55, 0.5, 0.55, '#4a4f52'); put(u, 0.5, 0.66, 0.44, 0.36, 0.44, '#46763a'); put(u + 0.07, 0.55, 0.86, 0.26, 0.24, 0.26, '#5c9146'); } } } }
    const m = D.mesh(decorMat); if (!m) return []; m.castShadow = true; m.receiveShadow = true; scene.add(m); return [m, ...crowd(guests.map(([x, y, z, h, r]) => [x, y, z, h, ...sitter(r)]))]; });
  // along the pavements: iron covers, tree-pit gratings, cycle hoops, litter bins, parcel and cabinet boxes
  const spots = [];
  for (const r of roads) { if (r.w < 5 || r.br) continue; const p = r.p; let run = 7;
    for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 0.1) continue; const tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l;
      for (; run < l; run += r.w <= 9 ? 6 : 8) { const x0 = a[0] + tx * run, z0 = a[1] + tz * run, h = hashAt(x0, z0), side = h > 0.5 ? 1 : -1, kind = Math.floor(hashAt(z0, x0) * 12), off = r.w / 2 + (kind < 4 ? 0.9 + h * 1.1 : 0.75), x = x0 - tz * off * side, z = z0 + tx * off * side; if (free(x, z, 0.35) && !inGreen(x, z)) spots.push([x, z, tx, tz, -side, kind]); }
      run -= l; } }
  for (const c of cellMap(spots, q => [q[0], q[1]], 70)) addLazy(c.x, c.z, 35, 80, () => { const D = soupBuilder();
    for (const [x, z, tx, tz, side, kind] of c.list) { const nx = -tz * side, nz = tx * side, gy = groundAt(x, z); const put = (u, out, y, w, h, d, hex) => D.box(x + tx * u + nx * out, gy + y, z + tz * u + nz * out, tx, tz, nx, nz, w, h, d, hex, true);
      if (kind < 4) { if (heroManholePool && kind >= 2) { heroManholeSpots.push([x, gy, z, Math.atan2(tx, tz)]); } else { const w = kind < 2 ? 0.9 : 0.55, d = kind < 2 ? 0.62 : 0.55; put(0, 0, 0.006, w, 0.012, d, '#4a4b4c'); for (let k = -2; k <= 2; k++) put(k * w / 6, 0, 0.016, 0.035, 0.008, d - 0.1, kind & 1 ? '#2f3031' : '#646463'); } }
      else if (kind === 4) { for (const u of [-0.55, 0.55]) { for (const k of [-0.32, 0.32]) put(u + k, 0, 0.4, 0.06, 0.8, 0.06, '#8c949a'); put(u, 0, 0.8, 0.7, 0.06, 0.06, '#8c949a'); } }
      else if (kind === 5 || kind === 11) { put(0, 0, 0.5, 0.46, 0.98, 0.46, '#23262a'); put(0, 0, 1.02, 0.54, 0.08, 0.54, '#23262a'); put(0, 0.235, 0.68, 0.3, 0.09, 0.01, '#c7a34a'); }
      else if (kind === 6) { put(0, 0, 0.62, 1.15, 1.2, 0.42, '#5c6b60'); put(0, 0.215, 0.62, 0.02, 1.1, 0.01, '#3b453e'); put(0, 0, 1.25, 1.2, 0.06, 0.47, '#4d5a50'); }
      else if (kind === 7) { for (const u of [-1.2, 0, 1.2]) { put(u, 0, 0.45, 0.14, 0.9, 0.14, '#1b1d1f'); put(u, 0, 0.92, 0.18, 0.07, 0.18, '#e9e6da'); } }
      else if (kind === 10) { for (const [u, hex] of [[-0.36, '#2f4a3a'], [0.36, '#33383d']]) { put(u, 0, 0.52, 0.56, 0.86, 0.6, hex); put(u, 0.03, 0.99, 0.6, 0.09, 0.68, '#23282c'); put(u, -0.3, 0.1, 0.5, 0.18, 0.1, '#16181a'); put(u, 0.305, 0.62, 0.26, 0.2, 0.012, '#e6e2d6'); } }
      else if (kind === 8) { put(0, 0, 0.008, 1.3, 0.016, 1.3, '#38332d'); for (let k = -3; k <= 3; k++) { put(k * 0.19, 0, 0.02, 0.03, 0.01, 1.2, '#57524a'); } } }
    const m = D.mesh(decorMat); if (!m) return []; m.receiveShadow = true; m.castShadow = true; scene.add(m); return [m]; });
})();

// ---------- Whitehall: the government fronts, Horse Guards, the Banqueting House and Downing Street ----------
(function whitehall() {
  const walls = whitehallWalls, D2 = (x, z, tx, tz, nx, nz) => (s, y, out) => [x + tx * s + nx * out, y, z + tz * s + nz * out];
  const stone = '#e9e2cf', shade = '#cfc6ae', dark = '#aaa18c', black = '#121315', gold = '#c9a54a';
  // an eight-sided shaft standing out from the wall
  const shaft = (D, x, z, y0, y1, r, hex) => { for (let i = 0; i < 10; i++) { const a = i / 10 * TAU, b = (i + 1) / 10 * TAU, r2 = r * 0.86; D.quad([x + Math.cos(a) * r, y0, z + Math.sin(a) * r], [x + Math.cos(b) * r, y0, z + Math.sin(b) * r], [x + Math.cos(b) * r2, y1, z + Math.sin(b) * r2], [x + Math.cos(a) * r2, y1, z + Math.sin(a) * r2], hex); } };
  const frame = w => { const { a, c, nx, nz, L } = w, tx = (c[0] - a[0]) / L, tz = (c[1] - a[1]) / L; return { tx, tz, P: (s, y, out) => [a[0] + tx * s + nx * out, y, a[1] + tz * s + nz * out], B: (D, s, y, out, bw, bh, bd, hex) => D.box(a[0] + tx * s + nx * out, y, a[1] + tz * s + nz * out, tx, tz, nx, nz, bw, bh, bd, hex) }; };
  const column = (D, F, s, y0, y1, r, out) => { const p = F.P(s, 0, out); F.B(D, s, y0 + 0.16, out, r * 2.7, 0.32, r * 2.7, shade); shaft(D, p[0], p[2], y0 + 0.32, y1 - 0.5, r, stone); F.B(D, s, y1 - 0.36, out, r * 2.5, 0.28, r * 2.5, stone); F.B(D, s, y1 - 0.12, out, r * 3, 0.2, r * 3, shade); };
  const pediment = (D, F, s, y, w, h, out, dp, hex) => { const A = F.P(s - w / 2, y, out + dp), C = F.P(s + w / 2, y, out + dp), T = F.P(s, y + h, out + dp), a = F.P(s - w / 2, y, out), c = F.P(s + w / 2, y, out), t = F.P(s, y + h, out); D.tri(A, C, T, D.rgb(hex)); D.quad(A, T, t, a, shade); D.quad(T, C, c, t, shade); D.quad(a, c, C, A, dark); };
  function bold(list) {
    const D = soupBuilder();
    for (const w of list) { D.mark(w.b.id); const { L, y0, y1, base, top, banq } = w, F = frame(w), nb = Math.max(1, bayCount(L, 3.3)), cw = L / nb, g = hAt((w.a[0] + w.c[0]) / 2, (w.a[1] + w.c[1]) / 2) - base, mid = L / 2;
      if (y0 < 0.1) { F.B(D, mid, base + g + 0.2, 0.2, L, 1.3, 0.4, shade); F.B(D, mid, base + 4.05, 0.25, L + 0.4, 0.42, 0.6, stone); }
      const hi = base + y1 - 1.5, lo = base + Math.max(4.26, y0 + 0.2);
      if (y1 > 6) { F.B(D, mid, base + y1 - 1.3, 0.25, L + 0.5, 0.36, 0.6, shade); F.B(D, mid, base + y1 - 0.9, 0.4, L + 0.9, 0.42, 0.95, stone); }
      if (hi - lo > 3) { const centre = nb >= 7 ? [Math.floor(nb / 2) - 2, Math.floor(nb / 2) + 3] : nb >= 3 ? [0, nb] : [1, 0];
        const split = banq || hi - lo > 15 ? lo + (hi - lo) * 0.52 : null;
        if (split) F.B(D, mid, split, 0.3, L + 0.5, 0.5, 0.75, stone);
        for (let j = 0; j <= nb; j++) { const s = clamp(j * cw, 0.35, L - 0.35), col = banq || (j >= centre[0] && j <= centre[1]);
          for (const [p, q] of split ? [[lo, split - 0.25], [split + 0.25, hi]] : [[lo, hi]]) { if (col) column(D, F, s, p, q, 0.34, 0.5); else { F.B(D, s, (p + q) / 2, 0.1, 0.52, q - p, 0.22, stone); F.B(D, s, q - 0.15, 0.16, 0.76, 0.3, 0.34, shade); } } }
        if (top && nb >= 7 && !banq) { const n = centre[1] - centre[0], s = (centre[0] + n / 2) * cw; F.B(D, s, base + y1 - 0.45, 0.7, n * cw + 1, 0.5, 0.9, stone); pediment(D, F, s, base + y1 - 0.2, n * cw + 1.2, Math.min(3.2, n * cw * 0.17), 0.05, 1.1, stone); } }
      if (top) { F.B(D, mid, base + y1 + 0.18, 0.05, L, 0.36, 0.42, shade); F.B(D, mid, base + y1 + 1.12, 0.05, L, 0.16, 0.42, stone);
        for (let j = 0; j <= nb; j += 2) { const s = clamp(j * cw, 0.25, L - 0.25); F.B(D, s, base + y1 + 0.68, 0.05, 0.42, 0.9, 0.46, stone); F.B(D, s, base + y1 + 1.4, 0.05, 0.28, 0.4, 0.28, shade); const p = F.P(s, 0, 0.05); shaft(D, p[0], p[2], base + y1 + 1.6, base + y1 + 1.95, 0.17, stone); } }
    }
    const m = D.mesh(decorHideMat); if (!m) return []; m.castShadow = m.receiveShadow = true; scene.add(m); return [m];
  }
  const whUnionMat = (() => {
    const uc = document.createElement('canvas'); uc.width = 240; uc.height = 120; const ug = uc.getContext('2d');
    ug.fillStyle = '#012169'; ug.fillRect(0, 0, 240, 120);
    ug.strokeStyle = '#ffffff'; ug.lineWidth = 24; ug.beginPath(); ug.moveTo(0, 0); ug.lineTo(240, 120); ug.moveTo(240, 0); ug.lineTo(0, 120); ug.stroke();
    ug.strokeStyle = '#c8102e'; ug.lineWidth = 10; ug.beginPath(); ug.moveTo(0, 0); ug.lineTo(240, 120); ug.moveTo(240, 0); ug.lineTo(0, 120); ug.stroke();
    ug.fillStyle = '#ffffff'; ug.fillRect(0, 40, 240, 40); ug.fillRect(100, 0, 40, 120);
    ug.fillStyle = '#c8102e'; ug.fillRect(0, 48, 240, 24); ug.fillRect(108, 0, 24, 120);
    const ut = new THREE.CanvasTexture(uc); ut.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: ut, side: THREE.DoubleSide, roughness: 0.85 });
  })();
  function fine(list) {
    const D = soupBuilder(), flags = [];
    for (const w of list) { D.mark(w.b.id); const { L, y0, y1, base, top, door } = w, F = frame(w), nb = Math.max(1, bayCount(L, 3.3)), cw = L / nb, g = hAt((w.a[0] + w.c[0]) / 2, (w.a[1] + w.c[1]) / 2) - base;
      if (y0 < 0.1) {
        // rusticated ground floor: deep-jointed blocks on every pier, a keystone and fan over every opening
        for (let j = 0; j <= nb; j++) { const s0 = Math.max(0, j * cw - cw * 0.27), s1 = Math.min(L, j * cw + cw * 0.27); for (let y = Math.max(0.95, g + 0.9), k = 0; y < 3.65; y += 0.54, k++) F.B(D, (s0 + s1) / 2, base + y + 0.22, 0.1, (s1 - s0) * (k & 1 ? 0.86 : 1), 0.44, 0.22, stone); }
        for (let j = 0; j < nb; j++) { const s = (j + 0.5) * cw; for (let k = -3; k <= 3; k++) { const a = k / 3 * 1.15; F.B(D, s + Math.sin(a) * cw * 0.23, base + 3.06 + Math.cos(a) * 0.52, 0.1, k ? 0.24 : 0.28, k ? 0.26 : 0.55, k ? 0.2 : 0.32, k ? stone : shade); } }
      }
      for (let f = 1; f < 5; f++) { const v0 = 0.4 + (f + 0.3) * 3.5, v1 = 0.4 + (f + 0.86) * 3.5; if (v1 > y1 - 1.7 || v0 < y0) continue;
        for (let j = 0; j < nb; j++) { const s = (j + 0.5) * cw, ow = cw * 0.4; F.B(D, s, base + v0 - 0.12, 0.16, ow + 0.5, 0.18, 0.36, stone); for (const e of [-1, 1]) F.B(D, s + e * (ow / 2 + 0.11), base + (v0 + v1) / 2, 0.08, 0.18, v1 - v0, 0.18, stone);
          F.B(D, s, base + v1 + 0.1, 0.14, ow + 0.55, 0.16, 0.3, stone);
          if (f === 1) { if (j & 1) pediment(D, F, s, base + v1 + 0.18, ow + 0.65, 0.42, 0.02, 0.3, stone); else for (let k = 0; k < 7; k++) { const u = (k - 3) / 3.5; F.B(D, s + u * (ow + 0.5) / 2, base + v1 + 0.18 + 0.19 * Math.sqrt(1 - u * u), 0.15, (ow + 0.55) / 7 + 0.02, 0.38 * Math.sqrt(1 - u * u), 0.28, stone); }
            for (const e of [-1, 1]) F.B(D, s + e * (ow / 2), base + v0 - 0.34, 0.14, 0.14, 0.3, 0.28, shade); } } }
      if (y1 > 6) for (let s = 0.2; s < L; s += 0.42) F.B(D, s, base + y1 - 1.6, 0.34, 0.2, 0.2, 0.42, stone);
      if (top) for (let s = 0.3; s < L - 0.2; s += 0.36) { F.B(D, s, base + y1 + 0.54, 0.05, 0.1, 0.38, 0.12, stone); F.B(D, s, base + y1 + 0.86, 0.05, 0.15, 0.3, 0.17, stone); }
      if (door && y0 < 0.1) { const s = (Math.floor(nb / 2) + 0.5) * cw, y = base + g;
        for (let k = 0; k < 3; k++) F.B(D, s, y + 0.08 + k * 0.15, 0.9 - k * 0.22, 3.4 - k * 0.3, 0.16, 1.5 - k * 0.4, shade);
        F.B(D, s, y + 2.05, 0.28, 1.9, 3.2, 0.12, black); F.B(D, s, y + 2.05, 0.36, 0.05, 3.2, 0.05, '#2c2e31'); for (const e of [-1, 1]) { F.B(D, s + e * 0.16, y + 1.8, 0.38, 0.09, 0.09, 0.07, gold); column(D, F, s + e * 1.35, y + 0.45, y + 3.75, 0.2, 0.7);
          F.B(D, s + e * 2.15, y + 1.2, 1.05, 0.09, 2.4, 0.09, black); F.B(D, s + e * 2.15, y + 2.62, 1.05, 0.36, 0.46, 0.36, '#ffe3a0'); F.B(D, s + e * 2.15, y + 2.92, 1.05, 0.46, 0.14, 0.46, black); }
        F.B(D, s, y + 3.92, 0.55, 3.5, 0.34, 1.15, stone); pediment(D, F, s, y + 4.1, 3.6, 0.75, 0.05, 1.05, stone); }
      if (door && top && y1 > 8) { const p = F.P(L / 2 + 1.55, base + y1 + 6.3, -1.5); F.B(D, L / 2, base + y1 + 3.6, -1.5, 0.12, 7.2, 0.12, '#e8e8e4');
        const fm = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 1.6), whUnionMat);
        fm.position.set(p[0], p[1], p[2]); fm.rotation.y = Math.atan2(w.nz, w.nx) - PI / 2; scene.add(fm); flags.push(fm); }
    }
    const m = D.mesh(decorHideMat); if (m) { m.castShadow = m.receiveShadow = true; scene.add(m); }
    return m ? [m, ...flags] : flags;
  }
  const rest = walls.filter(w => !w.b.hq);
  for (const c of cellMap(rest, w => [(w.a[0] + w.c[0]) / 2, (w.a[1] + w.c[1]) / 2], 90)) addLazy(c.x, c.z, 45, VIEW(460, 800), () => bold(c.list));
  for (const c of cellMap(rest, w => [(w.a[0] + w.c[0]) / 2, (w.a[1] + w.c[1]) / 2], 60)) addLazy(c.x, c.z, 30, VIEW(150, 300), () => fine(c.list));
  // the detailed stretch: every wall of these buildings is rebuilt close to; further off they keep the simpler dressing
  for (const b of hqSites) {
    const all = [], grand = walls.filter(w => w.b === b), prisms = b.prisms || [[b.p, 0, b.h]];
    for (const [poly, y0, y1] of prisms) { if (y1 - y0 < 0.3) continue; let area = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; area += a[0] * c[1] - c[0] * a[1]; } const sg = area > 0 ? 1 : -1;
      for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 0.05) continue; const nx = sg * (c[1] - a[1]) / L, nz = -sg * (c[0] - a[0]) / L, mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2, g = grand.find(w => w.a === a && w.y0 === y0);
        const open = wallOpen(b, mx + nx * 0.7, mz + nz * 0.7, y0 + 0.8), top = !prisms.some(q => q[1] <= y1 + 0.2 && q[2] > y1 + 0.5 && pip(q[0], mx - nx * 0.4, mz - nz * 0.4));
        all.push({ a, c, nx, nz, L, y0, y1, base: b.base, grand: !!g, banq: b.n === 'Banqueting House', door: !!(g && g.door), top, open, seed: (b.seed % 90) + i, ground: (x, z) => hAt(x, z) - b.base, railOK: !onRoad(mx + nx * 1.4, mz + nz * 1.4, 0.2) }); } }
    const x = (b.bb[0] + b.bb[2]) / 2, z = (b.bb[1] + b.bb[3]) / 2, half = Math.max(b.bb[2] - b.bb[0], b.bb[3] - b.bb[1]) / 2;
    // Resumable generator: the heavy detailed front is built one wall at a time across frames instead of stalling one.
    addLazy(x, z, half, VIEW(110, 220), null);
    const near = lazy[lazy.length - 1]; near.gen = () => { setHidden([b], 255); return kit.buildGen(all, scene); }; near.slack = 50; near.drop = () => setHidden([b], 0);
    if (grand.length) for (const m of bold(grand)) culls.push({ o: m, x, z, range: 520, near });
  }

  // horses: a mounted sentry or a bronze equestrian statue, facing +z
  const horse = (coat, tunic, plume, skin) => { const P = [], N = [], C = [], col = new THREE.Color();
    const put = (g, hex) => { const n = g.index ? g.toNonIndexed() : g; col.set(hex); P.push(...n.attributes.position.array); N.push(...n.attributes.normal.array); for (let i = 0; i < n.attributes.position.count; i++) C.push(col.r, col.g, col.b); };
    const limb = (a, b, r0, r1, hex) => { const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), len = d.length(), g = new THREE.CylinderGeometry(r1, r0, len, 8); g.translate(0, len / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); g.translate(...a); put(g, hex); put(new THREE.SphereGeometry(r1, 8, 6).translate(...b), hex); };
    put(new THREE.CapsuleGeometry(0.36, 0.95, 6, 12).rotateX(PI / 2).translate(0, 1.32, 0), coat); put(new THREE.SphereGeometry(0.39, 12, 10).translate(0, 1.38, 0.45), coat); put(new THREE.SphereGeometry(0.4, 12, 10).translate(0, 1.38, -0.47), coat);
    limb([0, 1.5, 0.6], [0, 2.08, 1.02], 0.25, 0.15, coat); limb([0, 2.1, 1.0], [0, 1.82, 1.46], 0.16, 0.085, coat); for (const e of [-1, 1]) limb([e * 0.08, 2.18, 0.99], [e * 0.1, 2.35, 0.96], 0.04, 0.015, coat);
    limb([0, 2.16, 0.9], [0, 1.62, 0.45], 0.07, 0.05, '#17120e'); limb([0, 1.45, -0.82], [0, 0.72, -1.08], 0.09, 0.13, '#17120e');
    for (const [x, z, f] of [[-0.21, 0.55, 0], [0.21, 0.55, 0.28], [-0.22, -0.55, 0], [0.22, -0.55, -0.1]]) { limb([x, 1.2, z], [x, 0.62, z + f], 0.13, 0.065, coat); limb([x, 0.62, z + f], [x, 0.08, z + (f > 0.2 ? f - 0.2 : f)], 0.065, 0.06, coat); put(new THREE.CylinderGeometry(0.08, 0.095, 0.1, 8).translate(x, 0.05, z + (f > 0.2 ? f - 0.2 : f)), '#191512'); }
    put(new THREE.BoxGeometry(0.78, 0.08, 0.72).translate(0, 1.7, -0.02), '#1b1c22');
    limb([0, 1.74, -0.05], [0, 2.42, 0.02], 0.2, 0.19, tunic); put(new THREE.SphereGeometry(0.145, 12, 10).translate(0, 2.7, 0.04), skin); put(new THREE.SphereGeometry(0.165, 12, 8, 0, TAU, 0, PI * 0.55).translate(0, 2.73, 0.03), plume ? '#cdd2d6' : coat); if (plume) { limb([0, 2.88, 0.02], [0, 3.12, -0.03], 0.045, 0.03, '#cdd2d6'); limb([0, 3.1, -0.04], [0, 2.72, -0.28], 0.075, 0.03, plume); }
    for (const e of [-1, 1]) { limb([e * 0.24, 2.3, 0], [e * 0.27, 1.99, 0.18], 0.075, 0.065, tunic); limb([e * 0.27, 1.99, 0.18], [e * 0.1, 1.96, 0.42], 0.065, 0.05, tunic); limb([e * 0.14, 1.78, -0.04], [e * 0.43, 1.42, 0.2], 0.115, 0.09, plume ? '#e9e6dc' : tunic); limb([e * 0.43, 1.42, 0.2], [e * 0.45, 0.93, 0.08], 0.09, 0.075, '#141311'); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.userData.keep = true;
    const m = new THREE.Mesh(g, decorMat); m.castShadow = true; return m; };
  const place = (m, x, y, z, ry, s = 1) => { m.position.set(x, y, z); m.rotation.y = ry; m.scale.setScalar(s); scene.add(m); culls.push({ o: m, x, z, range: 420 }); return m; };
  const fixed = (D, x, z, range = 700) => { const m = D.mesh(decorMat); m.castShadow = m.receiveShadow = true; scene.add(m); culls.push({ o: m, x, z, range }); };
  // statues on Horse Guards Parade
  for (const b of statueSites) { const x = (b.bb[0] + b.bb[2]) / 2, z = (b.bb[1] + b.bb[3]) / 2, y = hAt(x, z), D = soupBuilder();
    D.box(x, y + 0.25, z, 1, 0, 0, 1, 3.4, 0.5, 4.2, shade); D.box(x, y + 1.9, z, 1, 0, 0, 1, 2.2, 2.8, 3.1, stone); D.box(x, y + 3.42, z, 1, 0, 0, 1, 2.6, 0.25, 3.5, shade); fixed(D, x, z); place(horse('#3c4a40', '#34423a', null, '#43524a'), x, y + 3.54, z, PI / 2, 1.2); }
  // Horse Guards: the clock tower over the arch, and the two mounted sentries
  { const b = buildings.find(q => q.n === 'Horse Guards'); if (b) {
    const x = 252, z = -385, y = b.base + 12, D = soupBuilder(), sq = (h0, h1, w, hex) => D.box(x, y + (h0 + h1) / 2, z, 0, 1, 1, 0, w, h1 - h0, w, hex, true);
    sq(0, 7.6, 7.2, stone); sq(7.6, 8.1, 8, shade); sq(8.1, 12.4, 5.2, stone); sq(12.4, 12.9, 6, shade);
    for (const [tx, tz, nx, nz] of [[0, 1, 1, 0], [0, -1, -1, 0], [1, 0, 0, 1], [-1, 0, 0, -1]]) { const face = (r, off, hex) => { for (let i = 0; i < 20; i++) { const a = i / 20 * TAU, c = (i + 1) / 20 * TAU, p = (u, v) => [x + nx * off + tx * u, y + 5 + v, z + nz * off + tz * u]; D.tri(p(0, 0), p(Math.cos(a) * r, Math.sin(a) * r), p(Math.cos(c) * r, Math.sin(c) * r), D.rgb(hex)); } };
      face(1.75, 3.66, gold); face(1.55, 3.68, '#f3f0e6');
      for (let hi = 0; hi < 12; hi++) { const ang = hi / 12 * TAU, r0 = hi % 3 === 0 ? 1.10 : 1.24, r1 = 1.44; D.box(x + nx * 3.70 + tx * Math.sin(ang) * (r0 + r1) * 0.5, y + 5 + Math.cos(ang) * (r0 + r1) * 0.5, z + nz * 3.70 + tz * Math.sin(ang) * (r0 + r1) * 0.5, tx, tz, nx, nz, hi % 3 === 0 ? 0.12 : 0.06, hi % 3 === 0 ? 0.24 : 0.16, 0.025, black); }
      D.box(x + nx * 3.71, y + 5.5, z + nz * 3.71, tx, tz, nx, nz, 0.13, 1.1, 0.03, black); D.box(x + nx * 3.72 + tx * 0.38, y + 5, z + nz * 3.72 + tz * 0.38, tx, tz, nx, nz, 0.82, 0.14, 0.03, black);
      D.box(x + nx * 2.62, y + 10.1, z + nz * 2.62, tx, tz, nx, nz, 1.7, 3, 0.06, '#2a2c2e'); for (const e of [-1, 1]) { const px = x + nx * 2.85 + tx * e * 1.55, pz = z + nz * 2.85 + tz * e * 1.55; shaft(D, px, pz, y + 8.1, y + 12.4, 0.27, stone); } }
    for (let k = 0; k < 8; k++) { const a0 = k / 8 * PI / 2, a1 = (k + 1) / 8 * PI / 2; for (let i = 0; i < 16; i++) { const p = (a, h) => [x + Math.cos(i / 16 * TAU + h) * 2.7 * Math.cos(a), y + 12.9 + 2.9 * Math.sin(a), z + Math.sin(i / 16 * TAU + h) * 2.7 * Math.cos(a)]; D.quad(p(a0, 0), p(a0, TAU / 16), p(a1, TAU / 16), p(a1, 0), '#7f8b90'); } }
    shaft(D, x, z, y + 15.7, y + 17.4, 0.5, stone); shaft(D, x, z, y + 17.4, y + 19.4, 0.09, gold); fixed(D, x, z, 900);
    for (const sz of [-362, -399]) { let sx = 306; while (sx > 262 && !buildingAt(sx, sz)) sx -= 0.25; sx += 2.3; if (onRoad(sx + 0.6, sz, -0.4)) sx -= 0.8; const gy = hAt(sx, sz), S = soupBuilder();
      for (const e of [-1, 1]) { S.box(sx, gy + 1.9, sz + e * 1.05, 1, 0, 0, 1, 2.3, 3.8, 0.34, '#b8b0a1', true); S.box(sx + 1.18, gy + 1.9, sz + e * 1.05, 1, 0, 0, 1, 0.14, 3.8, 0.42, '#c8c0b0', true); S.box(sx + 1.16, gy + 0.38, sz + e * 1.05, 1, 0, 0, 1, 0.24, 0.76, 0.50, '#7d766b', true); S.box(sx + 1.16, gy + 3.66, sz + e * 1.05, 1, 0, 0, 1, 0.24, 0.28, 0.50, '#c8c0b0', true); }
      S.box(sx - 1.1, gy + 1.9, sz, 0, 1, 1, 0, 2.1, 3.8, 0.2, '#2a241f', true);
      S.box(sx, gy + 3.98, sz, 1, 0, 0, 1, 2.75, 0.32, 2.85, '#8f887b', true); S.box(sx, gy + 4.18, sz, 1, 0, 0, 1, 2.88, 0.14, 2.98, '#c8c0b0', true);
      pediment(S, frame({ a: [sx + 1.15, sz + 1.4], c: [sx + 1.15, sz - 1.4], nx: 1, nz: 0, L: 2.8 }), 1.4, gy + 4.24, 2.8, 0.85, -2.3, 2.3, '#bfb7a6');
      S.box(sx, gy + 0.08, sz, 1, 0, 0, 1, 2.68, 0.18, 2.72, '#4a453e');
      fixed(S, sx, sz, 400); place(horse('#141110', sz < -380 ? '#b01c24' : '#1c2748', sz < -380 ? '#f1eee6' : '#c01f26', '#c99a78'), sx + 0.15, gy + 0.16, sz, PI / 2, 0.98); gAdd(tGrid, sx - 1.6, sz - 1.6, sx + 1.6, sz + 1.6, [sx, sz, 1.5]); } } }
  // Downing Street: the black gates, standing open, and the door of Number 10
  { const D = soupBuilder(), gx = 299, gz = -208.3;
    for (const e of [-1, 1]) { const pz = gz + e * 4.7, y = hAt(gx, pz); D.box(gx, y + 1.9, pz, 0, 1, 1, 0, 0.65, 3.8, 0.65, black, true); D.box(gx, y + 3.95, pz, 0, 1, 1, 0, 0.85, 0.3, 0.85, black, true); D.box(gx, y + 4.35, pz, 0, 1, 1, 0, 0.42, 0.5, 0.42, '#ffe3a0', true);
      for (let s = 0.4; s < 4.2; s += 0.28) { D.box(gx - s, y + 1.45, pz + e * 0.12, 1, 0, 0, 1, 0.07, 2.7, 0.07, black, true); D.box(gx - s, y + 2.9, pz + e * 0.12, 1, 0, 0, 1, 0.1, 0.2, 0.1, gold, true); }
      for (const h of [0.25, 1.3, 2.55]) D.box(gx - 2.3, y + h, pz + e * 0.12, 1, 0, 0, 1, 4, 0.11, 0.09, black, true);
      for (let s = 0.7; s < 3.6; s += 0.45) D.box(gx, y + 1.3, pz + e * s, 0, 1, 1, 0, 0.06, 2.4, 0.06, black, true); D.box(gx, y + 2.4, pz + e * 2.1, 0, 1, 1, 0, 3.5, 0.09, 0.08, black, true); }
    fixed(D, gx, gz, 400);
    const x = 229, wallZ = (() => { let z = -216; while (z > -232 && !buildingAt(x, z)) z -= 0.1; return z; })(), y = hAt(x, wallZ + 1), T = soupBuilder(), at = (u, v, o, w, h, d, hex) => T.box(x + u, y + v, wallZ + o, 1, 0, 0, 1, w, h, d, hex);
    at(0, 0.1, 0.75, 3, 0.2, 1.3, '#8f8d86'); at(0, 1.62, 0.3, 1.25, 2.85, 0.14, black); for (const [u, v] of [[-0.3, 0.95], [0.3, 0.95], [-0.3, 1.9], [0.3, 1.9], [-0.3, 2.65], [0.3, 2.65]]) at(u, v, 0.38, 0.38, v > 2.4 ? 0.42 : 0.7, 0.03, '#1d1f22');
    at(0, 1.55, 0.41, 0.26, 0.06, 0.04, gold); at(0.42, 1.45, 0.41, 0.09, 0.09, 0.07, gold); for (const e of [-1, 1]) { at(e * 0.9, 1.9, 0.38, 0.34, 3.4, 0.3, '#f4f2ea'); at(e * 1.5, 0.75, 1.25, 0.06, 1.3, 0.06, black); for (let s = 1.6; s < 3.6; s += 0.22) at(e * s, 0.62, 1.25, 0.045, 1.1, 0.045, black); at(e * 2.55, 1.15, 1.25, 2.2, 0.07, 0.07, black); }
    at(0, 3.25, 0.32, 1.35, 0.34, 0.12, '#cfe0e6'); at(0, 3.62, 0.42, 2.4, 0.34, 0.4, '#f4f2ea'); at(0, 4.2, 0.7, 0.34, 0.5, 0.34, '#ffe3a0'); at(0, 4.52, 0.7, 0.48, 0.12, 0.48, black); at(0, 4.15, 0.45, 0.07, 0.07, 0.5, black);
    fixed(T, x, wallZ, 300);
    const c = document.createElement('canvas'); c.width = 128; c.height = 96; const g2 = c.getContext('2d'); g2.fillStyle = '#121315'; g2.fillRect(0, 0, 128, 96); g2.fillStyle = '#f5f3ec'; g2.font = 'bold 82px Georgia'; g2.textAlign = 'center'; g2.textBaseline = 'middle'; g2.fillText('10', 64, 52); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const num = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.35), new THREE.MeshBasicMaterial({ map: t })); place(num, x, y + 2.28, wallZ + 0.42, 0); }
})();

// ---------- landmarks and bridges: carved detail that arrives as you approach ----------
for (const q of createLandmarkDetail({ kit, sites, bridges: bridgeEdges, bridgeLamps })) { addLazy(q.x, q.z, q.half, q.range, () => { const K = city.collector(); q.build(K); return K.finish(scene, true); }); lazy[lazy.length - 1].slack = 60; }

await breathe(88, 'Starting traffic');
// ---------- road networks for AI ----------
function makeNet(minW, strict = false) {
  const lines = roads.filter(r => r.w >= minW && r.p.length > 1);
  const vg = new Map(), sg = new Map();
  const vk = (x, z) => Math.round(x / 4) * 100000 + Math.round(z / 4);
  lines.forEach((L, li) => L.p.forEach((q, i) => { const k = vk(q[0], q[1]); let a = vg.get(k); if (!a) vg.set(k, a = []); a.push([li, i]);
    if (i < L.p.length - 1) { const r = L.p[i + 1]; gAdd(sg, Math.min(q[0], r[0]), Math.min(q[1], r[1]), Math.max(q[0], r[0]), Math.max(q[1], r[1]), [li, i]); } }));
  return { lines, sg, strict, legal(li, dir) { return !strict || !lines[li].ow || lines[li].ow === dir; }, neighbors(q, li) { const out = [], ix = Math.round(q[0] / 4), iz = Math.round(q[1] / 4);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const a = vg.get((ix + dx) * 100000 + iz + dz); if (a) for (const c of a) { if (c[0] === li) continue; const p = lines[c[0]].p[c[1]]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 3.5) out.push(c); } } return out; } };
}
const busRoad = L => L.w >= 10;   /* buses keep to A and B roads, not Soho's lanes */
const carNet = makeNet(7, true), pedNet = makeNet(5);
function segLen(net, st) { const p = net.lines[st.li].p, a = p[st.i], b = p[st.i + st.dir]; return Math.hypot(b[0] - a[0], b[1] - a[1]); }
function junction(net, st) {
  const p = net.lines[st.li].p, end = st.i + st.dir < 0 || st.i + st.dir >= p.length;
  if (end || rand() < 0.3) { const here = p[st.i], back = p[st.i - st.dir] || here, ix = here[0] - back[0], iz = here[1] - back[1], il = Math.hypot(ix, iz) || 1, ways = [], any = [];
    // only turnings that carry on, and never the wrong way up a one-way street: nobody swings straight back the way they came
    for (const [l2, k2] of net.neighbors(here, st.li)) { const p2 = net.lines[l2].p; for (const d of [1, -1]) { const q = p2[k2 + d]; if (!q || !net.legal(l2, d)) continue; const ox = q[0] - p2[k2][0], oz = q[1] - p2[k2][1]; any.push([l2, k2, d]); if ((ix * ox + iz * oz) / il / (Math.hypot(ox, oz) || 1) > -0.45) ways.push([l2, k2, d]); } }
    if (st.big && ways.some(w => busRoad(net.lines[w[0]]))) for (let k = ways.length - 1; k >= 0; k--) if (!busRoad(net.lines[ways[k][0]])) ways.splice(k, 1);
    if (st.big && !ways.some(w => busRoad(net.lines[w[0]]))) { if (end) { st.dir = -st.dir; st.lost = true; } return; }   // a bus never squeezes down a lane
    const from = ways.length ? ways : end ? any : ways;   // at the very end of a street, even a sharp turn will do
    if (from.length) { const [l2, k2, d] = pick(from); st.li = l2; st.i = k2; st.dir = d; return; } }
  // nowhere legal to go (the street leaves the map, or runs into a lane too narrow to follow): turn back, and be moved when nobody is looking
  if (end) { st.dir = -st.dir; if (!net.legal(st.li, st.dir)) st.lost = true; }
}
function railAdvance(net, st, d) { st.s += d; for (let g = 0; g < 12; g++) { const l = segLen(net, st); if (st.s < l) break; st.s -= l; st.i += st.dir; junction(net, st); } }
function railPos(net, st, off, o) { const p = net.lines[st.li].p, a = p[st.i], b = p[st.i + st.dir], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
  o.x = a[0] + dx * st.s + dz * off; o.z = a[1] + dz * st.s - dx * off; o.dx = dx; o.dz = dz; return o; }
function spawnOnNet(net, px, pz, minD, maxD) {
  for (let t = 0; t < 30; t++) { const a = rand() * TAU, d = minD + rand() * (maxD - minD), x = px + Math.cos(a) * d, z = pz + Math.sin(a) * d; if (Math.abs(x) > WORLD || Math.abs(z) > WORLD) continue;
    const arr = gGet(net.sg, x, z); if (!arr.length) continue; const [li, i] = pick(arr), p = net.lines[li].p, a2 = p[i], b = p[i + 1], l = Math.hypot(b[0] - a2[0], b[1] - a2[1]);
    const dir = net.strict && net.lines[li].ow || (rand() < .5 ? 1 : -1); return { li, i: dir > 0 ? i : i + 1, dir, s: rand() * l }; }
  return null;
}
// ---------- traffic lights: where drivers stop, and what is showing ----------
// A forty second cycle: green, amber, red, then red with amber, with the two phases half a cycle apart.
const LIGHT_CYCLE = 40, lightState = phase => { const t = (now + phase * LIGHT_CYCLE / 2) % LIGHT_CYCLE; return t < 16 ? 'green' : t < 19 ? 'amber' : t < 38 ? 'red' : 'ready'; };
const stopGrid = new Map();
for (const s of lightSpots) {
  const arms = [], on = new Set();   // the street, or the two crossing streets, that the mapped light stands on
  for (const [li, i] of gGet(carNet.sg, s.x, s.z)) { const L = carNet.lines[li], a = L.p[i], b = L.p[i + 1], q = closestOnSeg(a[0], a[1], b[0], b[1], s.x, s.z), l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!l || Math.hypot(q[0] - s.x, q[1] - s.z) > 2) continue; on.add(li);
    const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l; if (!arms.some(m => Math.abs(m.dx * dx + m.dz * dz) > 0.8)) arms.push({ dx, dz, w: L.w, ow: L.ow }); }
  for (const m of arms) {
    // a light short of a junction only concerns the traffic heading into it
    const junctionToward = sign => { for (const [li, i] of gGet(carNet.sg, s.x + m.dx * sign * 14, s.z + m.dz * sign * 14)) for (const k of [i, i + 1]) { const p = carNet.lines[li].p, q = p[k], rx = q[0] - s.x, rz = q[1] - s.z, f = (rx * m.dx + rz * m.dz) * sign; if (f < 1 || f > 30 || Math.abs(rx * m.dz - rz * m.dx) > m.w) continue; if (carNet.neighbors(q, li).some(([l2, k2]) => { const p2 = carNet.lines[l2].p, n = p2[k2 + 1] || p2[k2 - 1], vx = n[0] - p2[k2][0], vz = n[1] - p2[k2][1]; return Math.abs(vx * m.dx + vz * m.dz) / (Math.hypot(vx, vz) || 1) < 0.8; })) return true; } return false; };
    const ahead = junctionToward(1), behind = junctionToward(-1), across = arms.find(o => o !== m);
    const stop = { signal: true, on, x: s.x, z: s.z, dx: m.dx, dz: m.dz, w: m.w, only: m.ow || (ahead === behind ? 0 : ahead ? 1 : -1), back: across ? across.w / 2 + 3 : 1, phase: s.phaseOf(s.x, s.z, Math.atan2(m.dx, m.dz)) };
    gAdd(stopGrid, s.x - 36, s.z - 36, s.x + 36, s.z + 36, stop);
  }
}
let lightsShown = '';
function showLights() {
  const states = [lightState(0), lightState(1)]; if (states.join() === lightsShown) return; lightsShown = states.join();
  states.forEach((v, phase) => { const show = [v === 'red' || v === 'ready', v === 'amber' || v === 'ready', v === 'green']; kit.street.setLights(phase, show); farLights[phase].color.setHex(v === 'green' ? 0x23e27a : v === 'amber' ? 0xffab00 : 0xff3b30); });
}
function nearestNetPoint(net, x, z) { let best = 1e18, bx = x, bz = z; for (const L of net.lines) for (const q of L.p) { const d = (q[0] - x) ** 2 + (q[1] - z) ** 2; if (d < best) { best = d; bx = q[0]; bz = q[1]; } } return [bx, bz]; }

// ---------- vehicles: all modelled in code. Side profiles are extruded and rounded, then dressed with glass, trim and lights ----------
const vm = {};
const vmat = (k, make) => vm[k] || (vm[k] = make());
const paint = c => vmat('p' + c, () => new THREE.MeshPhysicalMaterial({ color: c, metalness: 0.45, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.06 }));
const flat = (c, o = {}) => vmat('f' + c + JSON.stringify(o), () => std(c, o));
const carGlass = new THREE.MeshPhysicalMaterial({ color: 0x3a4d5c, metalness: 0.75, roughness: 0.05, envMapIntensity: 2.6 });
const clearGlass = new THREE.MeshPhysicalMaterial({ color: 0x26323c, metalness: 0.45, roughness: 0.04, envMapIntensity: 2.2, transparent: true, opacity: 0.62, depthWrite: false });
const rubber = flat(0x121213, { roughness: 0.92 }), alloy = flat(0xc3c7cb, { metalness: 0.85, roughness: 0.3 }), trimD = flat(0x17181a, { roughness: 0.6 }), chrome = flat(0xe4e6e8, { metalness: 1, roughness: 0.18 });
const lampF = flat(0xfff6dc, { emissive: 0xffeab0, emissiveIntensity: 0.55, roughness: 0.2 }), lampR = flat(0xb5121b, { emissive: 0xff1c28, emissiveIntensity: 0.5, roughness: 0.25 }), amber = flat(0xff9a1c, { emissive: 0xff8400, emissiveIntensity: 0.45 });
const plateW = flat(0xf1f1ea, { roughness: 0.5 }), plateY = flat(0xf2c522, { roughness: 0.5 });
function creased(geo, deg = 42) {
  const g = geo.index ? geo.toNonIndexed() : geo, P = g.attributes.position.array, n = P.length / 3, face = new Float32Array(n * 3), at = new Map(), cos = Math.cos(deg * PI / 180);
  const key = i => Math.round(P[i * 3] * 500) + ',' + Math.round(P[i * 3 + 1] * 500) + ',' + Math.round(P[i * 3 + 2] * 500);
  for (let i = 0; i < n; i += 3) { const a = i * 3, ux = P[a + 3] - P[a], uy = P[a + 4] - P[a + 1], uz = P[a + 5] - P[a + 2], vx = P[a + 6] - P[a], vy = P[a + 7] - P[a + 1], vz = P[a + 8] - P[a + 2], nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) { face.set([nx, ny, nz], (i + k) * 3); const q = key(i + k); let l = at.get(q); if (!l) at.set(q, l = []); l.push(i + k); } }
  const N = new Float32Array(n * 3);
  for (const list of at.values()) for (const i of list) { const ax = face[i * 3], ay = face[i * 3 + 1], az = face[i * 3 + 2], al = Math.hypot(ax, ay, az) || 1; let x = 0, y = 0, z = 0; for (const j of list) { const bx = face[j * 3], by = face[j * 3 + 1], bz = face[j * 3 + 2], bl = Math.hypot(bx, by, bz) || 1; if ((ax * bx + ay * by + az * bz) / al / bl > cos) { x += bx; y += by; z += bz; } } const l = Math.hypot(x, y, z) || 1; N.set([x / l, y / l, z / l], i * 3); }
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); return g;
}
// a side silhouette [z, y] extruded across the car; `lean` pulls the sides in above the waistline
function profile(pts, width, bevel, arches, lean = 0, belt = 1, taper = 0, L = 4.5) {
  const s = new THREE.Shape(), y0 = pts[0][1]; s.moveTo(pts[0][0], y0);
  for (const [z, r] of arches) { s.lineTo(z - r, y0); for (let i = 0; i <= 10; i++) { const a = PI - i / 10 * PI; s.lineTo(z + Math.cos(a) * r, y0 + Math.sin(a) * r); } }
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 4 });
  g.rotateY(-PI / 2); g.translate(width / 2 - bevel, 0, 0);
  const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i), z = p.getZ(i); let k = 1 - Math.max(0, y - belt) * lean; if (taper) k *= 1 - taper * Math.pow(Math.abs(z) / (L / 2), 4); p.setX(i, p.getX(i) * k); }
  return creased(g);
}
// all the small trim, chrome and lamps share one material, so a vehicle costs only a few draw calls
const bitsMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.35 });
bitsMat.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aGlow; varying vec3 vGlow;').replace('#include <project_vertex>', '#include <project_vertex>\nvGlow = aGlow;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGlow;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow;'); };
function bake(group, keep) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert(), m4 = new THREE.Matrix4(), P = [], N = [], C = [], G = [], used = [];
  group.traverse(o => { if (!o.isMesh || keep.includes(o.material) || o.material.map) return; m4.multiplyMatrices(inv, o.matrixWorld); const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(m4), p = g.attributes.position.array, n = g.attributes.normal.array, c = o.material.color, e = o.material.emissive, k = o.material.emissiveIntensity;
    for (let i = 0; i < p.length; i += 3) { P.push(p[i], p[i + 1], p[i + 2]); N.push(n[i], n[i + 1], n[i + 2]); C.push(c.r, c.g, c.b); G.push(e ? e.r * k : 0, e ? e.g * k : 0, e ? e.b * k : 0); } g.dispose(); used.push(o); });
  if (!used.length) return;
  for (const o of used) o.removeFromParent();
  const g = new THREE.BufferGeometry(); [['position', P], ['normal', N], ['color', C], ['aGlow', G]].forEach(([n, a]) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, 3)));
  const m = new THREE.Mesh(g, bitsMat); m.castShadow = m.receiveShadow = true; group.add(m); m.updateMatrixWorld(true);
}
function wheelModel(r, w) {
  const g = new THREE.Group(), cyl = (rr, h, m, n = 28) => add(g, new THREE.CylinderGeometry(rr, rr, h, n).rotateZ(PI / 2), m, 0, 0, 0);
  const disc = flat(0x77797c, { metalness: 0.9, roughness: 0.42 }), red = flat(0xa3181c, { roughness: 0.45 });
  cyl(r * 0.9, w, rubber); for (const s of [-1, 1]) add(g, new THREE.TorusGeometry(r * 0.86, r * 0.14, 8, 30).rotateY(PI / 2).scale(0.55, 1, 1), rubber, s * (w / 2 - r * 0.08), 0, 0);
  for (let k = -1; k <= 1; k++) add(g, new THREE.TorusGeometry(r * 0.985, r * 0.022, 4, 30).rotateY(PI / 2), rubber, k * w * 0.22, 0, 0);
  cyl(r * 0.64, w + 0.004, trimD);
  for (const s of [-1, 1]) { const x = s * (w / 2 + 0.006);
    add(g, new THREE.CylinderGeometry(r * 0.47, r * 0.47, 0.008, 24).rotateZ(PI / 2), disc, x - s * 0.004, 0, 0);
    add(g, new THREE.BoxGeometry(0.014, r * 0.2, r * 0.42), red, x + s * 0.001, r * 0.34, r * 0.18);
    for (const q of [0.655, 0.6]) add(g, new THREE.TorusGeometry(r * q, r * 0.028, 6, 30).rotateY(PI / 2), alloy, x + s * 0.008, 0, 0);
    for (let i = 0; i < 5; i++) for (const e of [-0.13, 0.13]) add(g, new THREE.BoxGeometry(0.016, r * 0.47, r * 0.06).translate(0, r * 0.38, 0).rotateX(i / 5 * TAU + e), alloy, x + s * 0.012, 0, 0);
    add(g, new THREE.CylinderGeometry(r * 0.19, r * 0.21, 0.03, 18).rotateZ(PI / 2), alloy, x + s * 0.012, 0, 0);
    add(g, new THREE.CylinderGeometry(r * 0.065, r * 0.065, 0.034, 10).rotateZ(PI / 2), chrome, x + s * 0.016, 0, 0);
    for (let i = 0; i < 5; i++) { const t = (i + 0.5) / 5 * TAU; add(g, new THREE.CylinderGeometry(r * 0.027, r * 0.027, 0.014, 6).rotateZ(PI / 2), chrome, x + s * 0.03, Math.cos(t) * r * 0.125, Math.sin(t) * r * 0.125); }
    add(g, new THREE.BoxGeometry(0.012, 0.035, 0.012), chrome, x + s * 0.012, -r * 0.585, 0); }
  bake(g, []); return g;
}
const wheelCache = {}; const wheelOf = (r, w) => wheelCache[r + '_' + w] || (wheelCache[r + '_' + w] = wheelModel(r, w));
const SPEC = {
  sedan: { L: 4.65, W: 1.86, belt: 0.99, roof: 1.47, nose: 0.76, hood: 0.94, tail: 1.02, gh: [-1.5, -0.85, 0.35, 1.12] },
  'sedan-sports': { L: 4.55, W: 1.9, belt: 0.93, roof: 1.32, nose: 0.65, hood: 0.84, tail: 0.98, gh: [-1.55, -0.75, 0.15, 1.0] },
  'hatchback-sports': { L: 4.15, W: 1.82, belt: 0.98, roof: 1.48, nose: 0.72, hood: 0.92, tail: 1.02, gh: [-2.0, -1.72, 0.2, 0.98] },
  suv: { L: 4.65, W: 1.94, belt: 1.12, roof: 1.78, nose: 0.9, hood: 1.08, tail: 1.14, gh: [-2.24, -2.05, 0.45, 1.1], big: true },
  'suv-luxury': { L: 4.9, W: 2.0, belt: 1.18, roof: 1.84, nose: 0.98, hood: 1.16, tail: 1.2, gh: [-2.36, -2.22, 0.42, 1.02], big: true },
  taxi: { L: 4.75, W: 1.88, belt: 1.08, roof: 1.86, nose: 0.8, hood: 1.04, tail: 1.1, gh: [-2.22, -1.82, 0.55, 1.18], big: true, cab: true },
  police: { L: 4.75, W: 1.9, belt: 1.02, roof: 1.58, nose: 0.8, hood: 0.98, tail: 1.08, gh: [-2.28, -1.95, 0.3, 1.08] }
};
const CAR_COLOURS = ['#1d2430', '#9aa0a6', '#e9eaeb', '#6e1c22', '#1f4270', '#2c3d34', '#141517', '#b9bcc0', '#a8392a', '#3d4752'];
const VANS = { van: ['#e9eaeb', 5.2], delivery: ['#e6b022', 5.7], ambulance: ['#f2d21c', 5.8], truck: ['#25457a', 7.2], 'garbage-truck': ['#2f6b43', 7.6] };
const regPlates = [['WM26 LDN', '#f1f1ea'], ['LK75 THM', '#f1f1ea'], ['BV24 SWA', '#f1f1ea'], ['LC73 PIM', '#f1f1ea']].map(([text]) => ['#f1f1ea', '#f2c522'].map(bg => { const c = document.createElement('canvas'); c.width = 256; c.height = 58; const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, 256, 58); g.fillStyle = '#17408a'; g.fillRect(0, 0, 24, 58); g.fillStyle = '#fff'; g.font = 'bold 13px Arial'; g.fillText('UK', 3, 50); g.fillStyle = '#111'; g.font = 'bold 40px "Arial Narrow", Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 140, 31, 214); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return new THREE.MeshStandardMaterial({ map: t, roughness: 0.45 }); }));
let regNext = 0;
function numberPlates(g, w, fy, fz, ry, rz) { const p = regPlates[regNext++ % regPlates.length]; add(g, new THREE.PlaneGeometry(w, w * 0.226), p[0], 0, fy, fz, false); add(g, new THREE.PlaneGeometry(w, w * 0.226), p[1], 0, ry, rz, false).rotation.y = PI; }
function frontDetail(g, W, y, z, r, zf, zr, belt) {
  const lens = flat(0xdfe9ee, { metalness: 0.9, roughness: 0.08, emissive: 0xfff0c8, emissiveIntensity: 0.25 });
  for (const s of [-1, 1]) {
    add(g, new RoundedBoxGeometry(0.34, 0.14, 0.05, 2, 0.02), trimD, s * (W / 2 - 0.43), y, z - 0.052, false);
    for (const e of [-0.07, 0.07]) { add(g, new THREE.TorusGeometry(0.043, 0.007, 5, 16), chrome, s * (W / 2 - 0.43) + e, y + 0.006, z + 0.008, false); add(g, new THREE.SphereGeometry(0.034, 10, 6).scale(1, 1, 0.45), lens, s * (W / 2 - 0.43) + e, y + 0.006, z + 0.004, false); }
    add(g, new THREE.BoxGeometry(0.28, 0.014, 0.014), lens, s * (W / 2 - 0.43), y - 0.055, z + 0.008, false);
    add(g, new THREE.CylinderGeometry(0.05, 0.05, 0.03, 12).rotateX(PI / 2), lens, s * (W / 2 - 0.44), 0.42, z - 0.01, false);
    add(g, new THREE.TorusGeometry(0.056, 0.008, 5, 16), chrome, s * (W / 2 - 0.44), 0.42, z + 0.006, false);
  }
  add(g, new THREE.BoxGeometry(W * 0.34, 0.1, 0.03), trimD, 0, 0.3, z - 0.02, false);
  for (let i = 0; i < 4; i++) add(g, new THREE.BoxGeometry(W * 0.31, 0.008, 0.012), alloy, 0, 0.27 + i * 0.022, z + 0.002, false);
  add(g, new THREE.TorusGeometry(0.052, 0.008, 6, 20), chrome, 0, y + 0.07, z + 0.012, false); add(g, new THREE.CylinderGeometry(0.044, 0.044, 0.012, 20).rotateX(PI / 2), flat(0x12356e, { roughness: 0.3 }), 0, y + 0.07, z + 0.006, false);
}
function saloon(g, type, colour) {
  const S = SPEC[type], { L, W, belt, roof } = S, H = L / 2, body = paint(colour), r = S.big ? 0.37 : 0.34, zf = H - 0.86, zr = -H + 0.86;
  const lower = [[-H + 0.07, 0.34], [H - 0.09, 0.34], [H - 0.01, 0.4], [H + 0.02, 0.5], [H + 0.012, S.nose - 0.13], [H - 0.035, S.nose - 0.01], [H - 0.13, S.nose + 0.055], [H - 0.36, S.nose + 0.1], [(H - 0.36 + S.gh[3]) / 2, (S.nose + 0.1 + belt) / 2 + 0.022], [S.gh[3], belt], [S.gh[0], belt], [-H + 0.22, S.tail], [-H + 0.07, S.tail - 0.05], [-H + 0.01, S.tail - 0.18], [-H - 0.025, 0.6], [-H - 0.01, 0.43]];
  add(g, profile(lower, W, 0.14, [[zr, r + 0.07], [zf, r + 0.07]], 0, 9, 0.12, L), body, 0, 0, 0);
  const [g0, g1, g2, g3] = S.gh, gw = W - 0.16, lean = 0.2;
  add(g, profile([[g0, belt - 0.03], [g3, belt - 0.03], [g2, roof - 0.05], [(g1 + g2) / 2, roof - 0.015], [g1, roof - 0.05]], gw, 0.07, [], lean, belt, 0, L), clearGlass, 0, 0, 0);
  { const seat = flat(0x3b3430, { roughness: 0.85 }), dash = flat(0x1d1e20, { roughness: 0.7 }), tall = Math.min(0.5, roof - belt - 0.12);
    add(g, new THREE.BoxGeometry(gw - 0.22, 0.12, 0.42), dash, 0, belt + 0.03, g3 - 0.36, false); add(g, new THREE.TorusGeometry(0.17, 0.022, 6, 16), dash, -0.38, belt + 0.12, g3 - 0.6, false).rotation.x = -0.35;
    const front = (g1 + g2) / 2 + 0.02, seats = [[-0.38, front], [0.38, front]]; if (g2 - g1 > 0.9) seats.push([-0.38, g1 + 0.1], [0.38, g1 + 0.1]);
    for (const [x, z] of seats) { add(g, new RoundedBoxGeometry(0.46, tall, 0.13, 2, 0.05), seat, x, belt + tall / 2 - 0.06, z - 0.2, false); add(g, new RoundedBoxGeometry(0.22, 0.15, 0.09, 2, 0.04), seat, x, belt + Math.min(tall + 0.06, roof - belt - 0.15), z - 0.22, false); } }
  add(g, profile([[g1 - 0.06, roof - 0.085], [g2 + 0.06, roof - 0.085], [g2 - 0.05, roof - 0.005], [(g1 + g2) / 2, roof + 0.035], [g1 + 0.05, roof - 0.005]], gw + 0.035, 0.05, [], lean, belt, 0, L), body, 0, 0, 0);
  const half = y => gw / 2 * (1 - Math.max(0, y - belt) * lean) + 0.012;
  const pillar = (z0, y0, z1, y1, t, m) => { for (const s of [-1, 1]) { const x0 = s * half(y0), x1 = s * half(y1), d = new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0), len = d.length(), mesh = add(g, new THREE.BoxGeometry(0.035, len, t), m, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); } };
  pillar(g3, belt, g2, roof - 0.05, 0.085, body); pillar(g0, belt, g1, roof - 0.05, S.big ? 0.2 : 0.16, body);
  const mid = (g1 + g2) / 2 - 0.05; pillar(mid, belt, mid, roof - 0.05, 0.09, trimD); if (S.big || type === 'police') pillar(g1 + 0.32, belt, g1 + 0.36, roof - 0.05, 0.08, trimD);
  for (const s of [-1, 1]) {
    const x = s * (W / 2 + 0.001);
    add(g, new THREE.BoxGeometry(0.03, 0.025, g3 - g0 + 0.06), chrome, s * (half(belt) + 0.045), belt + 0.005, (g0 + g3) / 2, false);
    for (const z of [mid + 0.02, g3 - 0.12, g0 + 0.32]) if (z > zr + r && z < zf - r + 0.2) add(g, new THREE.BoxGeometry(0.012, belt - 0.45, 0.016), trimD, x, (belt + 0.38) / 2, z, false);
    for (const z of [mid - 0.28, mid + 0.7]) add(g, new THREE.BoxGeometry(0.04, 0.04, 0.17), chrome, x, belt - 0.14, z, false);
    add(g, new THREE.BoxGeometry(0.06, 0.15, zf - zr - r * 2 - 0.2), trimD, s * (W / 2 - 0.015), 0.4, (zf + zr) / 2, false);
    for (const z of [zr, zf]) add(g, new THREE.TorusGeometry(r + 0.085, 0.032, 6, 16, PI).rotateY(PI / 2), trimD, s * (W / 2 - 0.035), 0.34, z, false);
    add(g, new RoundedBoxGeometry(0.2, 0.13, 0.12, 2, 0.04), S.cab ? chrome : body, s * (W / 2 + 0.11), belt + 0.09, g3 - 0.13);
    add(g, new THREE.BoxGeometry(0.12, 0.03, 0.04), trimD, s * (W / 2 + 0.01), belt + 0.05, g3 - 0.13, false);
    if (S.cab) add(g, new RoundedBoxGeometry(0.34, 0.13, 0.08, 2, 0.03), lampF, s * (W / 2 - 0.34), S.nose - 0.08, H - 0.035, false);
    add(g, new THREE.BoxGeometry(0.1, 0.05, 0.05), amber, s * (W / 2 - 0.36), S.nose - 0.2, H - 0.02, false);
    add(g, new RoundedBoxGeometry(0.3, 0.17, 0.08, 2, 0.03), lampR, s * (W / 2 - 0.32), S.tail - 0.17, -H + 0.015, false);
  }
  add(g, new RoundedBoxGeometry(W - 0.2, 0.22, 0.16, 2, 0.06), trimD, 0, 0.42, H - 0.05); add(g, new RoundedBoxGeometry(W - 0.2, 0.22, 0.16, 2, 0.06), trimD, 0, 0.44, -H + 0.05);
  add(g, new THREE.BoxGeometry(W * 0.36, S.cab ? 0.34 : 0.17, 0.05), trimD, 0, S.nose - (S.cab ? 0.16 : 0.1), H - 0.005, false);
  for (let i = 0; i < (S.cab ? 7 : 2); i++) add(g, new THREE.BoxGeometry(S.cab ? 0.018 : W * 0.34, S.cab ? 0.3 : 0.016, 0.02), chrome, S.cab ? (i - 3) * 0.095 : 0, S.nose - (S.cab ? 0.16 : 0.07 + i * 0.06), H + 0.022, false);
  numberPlates(g, 0.52, 0.45, H + 0.056, 0.74, -H - 0.04);
  if (!S.cab) frontDetail(g, W, S.nose - 0.08, H, r, zf, zr, belt);
  for (const s of [-1, 1]) {
    const x = s * (W / 2 + 0.002);
    add(g, new THREE.CylinderGeometry(0.036, 0.036, 0.11, 12).rotateX(PI / 2), chrome, s * (W / 2 - 0.45), 0.31, -H - 0.01, false); add(g, new THREE.CylinderGeometry(0.027, 0.027, 0.115, 12).rotateX(PI / 2), rubber, s * (W / 2 - 0.45), 0.31, -H - 0.012, false);
    add(g, new THREE.BoxGeometry(0.012, 0.014, zf - zr - r * 2 - 0.2), chrome, s * (W / 2 + 0.018), 0.46, (zf + zr) / 2, false);
    add(g, new THREE.BoxGeometry(0.012, 0.12, 0.17), lampF, s * (W / 2 + 0.202), S.belt + 0.09, S.gh[3] - 0.13, false);
    add(g, new THREE.BoxGeometry(0.15, 0.1, 0.012), carGlass, s * (W / 2 + 0.11), S.belt + 0.09, S.gh[3] - 0.196, false);
    for (const e of [-0.09, 0.09]) add(g, new THREE.BoxGeometry(0.13, 0.025, 0.012), plateW, s * (W / 2 - 0.32), S.tail - 0.17 + e * 0.45, -H - 0.028, false);
    add(g, new THREE.BoxGeometry(0.014, 0.012, zf - zr - 0.5), trimD, s * (W / 2 - 0.1), S.belt + 0.055, (zf + zr) / 2, false);
  }
  add(g, new THREE.CylinderGeometry(0.075, 0.075, 0.01, 18).rotateZ(PI / 2), trimD, W / 2 + 0.003, S.belt - 0.19, zr - 0.05, false);
  add(g, new THREE.BoxGeometry(0.24, 0.022, 0.025), lampR, 0, roof - 0.045, S.gh[1] - 0.05, false);
  add(g, new THREE.TorusGeometry(0.045, 0.007, 6, 18), chrome, 0, S.tail - 0.07, -H - 0.03, false);
  add(g, new THREE.BoxGeometry(0.42, 0.014, 0.018), trimD, 0.16, S.belt + 0.1, (S.gh[0] + S.gh[1]) / 2 - 0.13, false);
  for (const s of [-1, 1]) add(g, new THREE.BoxGeometry(0.012, 0.012, H - S.gh[3] - 0.34), trimD, s * W * 0.27, (S.nose + 0.1 + S.belt) / 2 + 0.012, (S.gh[3] + H - 0.36) / 2, false).rotation.x = Math.atan2(S.belt - S.nose - 0.1, H - 0.36 - S.gh[3]);
  add(g, new THREE.BoxGeometry(W - 0.5, 0.22, L - 1.3), trimD, 0, 0.36, 0, false);
  for (const s of [-1, 1]) add(g, new THREE.BoxGeometry(0.55, 0.015, 0.025), trimD, s * 0.25, belt + 0.025, g3 - 0.035, false).rotation.y = -s * 0.1;
  if (S.cab) { add(g, new RoundedBoxGeometry(0.62, 0.19, 0.24, 2, 0.05), flat(0xff9d16, { emissive: 0xff8800, emissiveIntensity: 0.9 }), 0, roof + 0.13, g2 - 0.3); for (let i = 0; i < 4; i++) add(g, new THREE.BoxGeometry(0.075, 0.085, 0.01), trimD, (i - 1.5) * 0.12, roof + 0.13, g2 - 0.175, false); add(g, new THREE.SphereGeometry(0.11, 10, 8), lampF, W / 2 - 0.3, S.nose - 0.08, H - 0.06, false); add(g, new THREE.SphereGeometry(0.11, 10, 8), lampF, -W / 2 + 0.3, S.nose - 0.08, H - 0.06, false); }
  else if (!S.big) add(g, new THREE.BoxGeometry(0.03, 0.1, 0.18), trimD, 0, roof + 0.06, g1 + 0.12, false);
  if (S.big && !S.cab) for (const s of [-1, 1]) add(g, new THREE.BoxGeometry(0.045, 0.05, g2 - g1 - 0.2), alloy, s * 0.62, roof + 0.07, (g1 + g2) / 2, false);
  if (type === 'police') { const blue = flat(0x1550c8, { roughness: 0.4 }), yel = flat(0xe4f21a, { roughness: 0.4, emissive: 0x556000, emissiveIntensity: 0.4 });
    for (const s of [-1, 1]) for (let row = 0; row < 2; row++) for (let i = 0; i < 8; i++) { const z = -1.6 + i * 0.4; if (row === 0 && (Math.abs(z - zr) < 0.45 || Math.abs(z - zf) < 0.45)) continue; add(g, new THREE.BoxGeometry(0.014, 0.19, 0.4), (i + row) & 1 ? blue : yel, s * (W / 2 + 0.006), 0.6 + row * 0.19, z, false); }
    add(g, new THREE.BoxGeometry(1.15, 0.07, 0.34), trimD, 0, roof + 0.06, -0.3, false); add(g, new THREE.BoxGeometry(W - 0.4, 0.16, 0.012), yel, 0, 0.9, -H - 0.025, false); }
  return { r, w: 0.24, x: W / 2 - 0.14, zf, zr, roof: roof + (type === 'police' ? 0.09 : 0) };
}
function lorry(g, type) {
  const [colour, L] = VANS[type], H = L / 2, W = type === 'truck' || type === 'garbage-truck' ? 2.35 : 2.1, body = paint(colour), r = L > 6 ? 0.46 : 0.38, zf = H - 0.95, zr = -H + 1.25, arches = [[zr, r + 0.08], [zf, r + 0.08]], boxy = L < 6;
  if (boxy) { add(g, profile([[-H, 0.42], [H, 0.42], [H + 0.02, 0.85], [H - 0.14, 1.14], [H - 0.72, 1.32], [H - 1.38, 2.34], [H - 1.75, 2.5], [-H + 0.08, 2.52], [-H, 2.4]], W, 0.15, arches, 0.07, 1.3, 0, L), body, 0, 0, 0);
    for (const s of [-1, 1]) { add(g, new THREE.BoxGeometry(0.02, 0.62, 0.82), carGlass, s * (W / 2 - 0.045), 1.76, H - 1.74, false); add(g, new THREE.BoxGeometry(0.012, 1.7, 0.018), trimD, s * (W / 2 - 0.01), 1.4, H - 2.24, false); add(g, new THREE.BoxGeometry(0.012, 1.7, 0.018), trimD, s * (W / 2 - 0.01), 1.4, H - 3.4, false); }
    const wind = add(g, new THREE.BoxGeometry(W - 0.34, 1.12, 0.035), carGlass, 0, 1.84, H - 1.02, false); wind.rotation.x = -0.575;
    add(g, new THREE.BoxGeometry(0.02, 1.8, 0.015), trimD, 0, 1.4, -H - 0.006, false); for (const s of [-1, 1]) add(g, new THREE.BoxGeometry(0.5, 0.42, 0.015), carGlass, s * 0.44, 1.98, -H - 0.008, false);
  } else {
    add(g, profile([[H - 2.15, 0.62], [H, 0.62], [H + 0.02, 1.4], [H - 0.16, 2.62], [H - 0.5, 2.86], [H - 2.15, 2.86]], W, 0.18, [[zf, r + 0.08]], 0.05, 1.6, 0, L), body, 0, 0, 0);
    const wind = add(g, new THREE.BoxGeometry(W - 0.32, 0.95, 0.035), carGlass, 0, 2.08, H - 0.075, false); wind.rotation.x = -0.13;
    for (const s of [-1, 1]) add(g, new THREE.BoxGeometry(0.02, 0.78, 1.0), carGlass, s * (W / 2 - 0.04), 2.08, H - 0.92, false);
    add(g, new THREE.BoxGeometry(W - 0.7, 0.24, L - 0.5), trimD, 0, 0.72, -0.1);
    const back = H - 2.35, len = back + H;
    if (type === 'truck') { add(g, new RoundedBoxGeometry(W + 0.12, 2.35, len, 2, 0.07), flat(0xe6e4de, { roughness: 0.6 }), 0, 2.14, -H + len / 2); for (const s of [-1, 1]) { add(g, new THREE.BoxGeometry(0.02, 0.42, len - 0.6), body, s * (W / 2 + 0.07), 2.3, -H + len / 2, false); for (let z = -H + 0.4; z < back - 0.2; z += 0.82) add(g, new THREE.BoxGeometry(0.03, 2.2, 0.03), alloy, s * (W / 2 + 0.065), 2.14, z, false); } }
    else { add(g, profile([[-H, 0.95], [back, 0.95], [back, 2.75], [back - 0.6, 3.05], [-H + 1.1, 3.0], [-H + 0.15, 2.45], [-H - 0.1, 1.5]], W + 0.1, 0.2, [], 0.04, 2, 0, L), body, 0, 0, 0); for (let z = -H + 1.2; z < back - 0.4; z += 0.75) for (const s of [-1, 1]) add(g, new THREE.BoxGeometry(0.06, 1.7, 0.1), flat(0x275638), s * (W / 2 + 0.05), 1.95, z, false);
      add(g, new THREE.BoxGeometry(W - 0.2, 0.5, 0.2), trimD, 0, 0.85, -H - 0.12); for (const s of [-1, 1]) add(g, new THREE.SphereGeometry(0.09, 8, 6), amber, s * 0.8, 3.0, H - 1.0, false); }
  }
  for (const s of [-1, 1]) { add(g, new RoundedBoxGeometry(0.12, 0.34, 0.2, 2, 0.04), trimD, s * (W / 2 + 0.16), boxy ? 1.62 : 2.0, boxy ? H - 1.12 : H - 0.14); add(g, new THREE.BoxGeometry(0.2, 0.04, 0.05), trimD, s * (W / 2 + 0.05), boxy ? 1.5 : 1.86, boxy ? H - 1.12 : H - 0.14, false);
    add(g, new THREE.BoxGeometry(0.3, 0.18, 0.05), lampF, s * (W / 2 - 0.32), boxy ? 0.92 : 0.98, H + 0.005, false); add(g, new THREE.BoxGeometry(0.13, 0.34, 0.05), lampR, s * (W / 2 - 0.12), boxy ? 1.15 : 1.05, -H - (type === 'garbage-truck' ? 0.23 : 0.012), false);
    for (const z of arches) add(g, new THREE.TorusGeometry(r + 0.1, 0.045, 6, 16, PI).rotateY(PI / 2), trimD, s * (W / 2 - 0.02), boxy ? 0.42 : 0.62, z[0], false); }
  add(g, new RoundedBoxGeometry(W, 0.3, 0.2, 2, 0.07), trimD, 0, 0.56, H - 0.04); add(g, new THREE.BoxGeometry(W * 0.42, 0.22, 0.04), trimD, 0, boxy ? 0.88 : 1.28, H + 0.015, false);
  numberPlates(g, 0.52, 0.56, H + 0.092, boxy ? 0.78 : 0.7, -H - (type === 'garbage-truck' ? 0.25 : 0.035));
  for (const s of [-1, 1]) { for (const e of [-0.07, 0.07]) { add(g, new THREE.TorusGeometry(0.052, 0.008, 5, 16), chrome, s * (W / 2 - 0.32) + e, boxy ? 0.92 : 0.98, H + 0.034, false); add(g, new THREE.SphereGeometry(0.04, 10, 6).scale(1, 1, 0.4), chrome, s * (W / 2 - 0.32) + e, boxy ? 0.92 : 0.98, H + 0.03, false); }
    add(g, new THREE.BoxGeometry(0.5, 0.018, 0.025), trimD, s * 0.36, boxy ? 1.38 : 1.7, H - (boxy ? 0.76 : 0.01), false).rotation.z = s * 0.2;
    add(g, new RoundedBoxGeometry(0.04, 0.05, 0.16, 1, 0.012), chrome, s * (W / 2 + 0.004), boxy ? 1.18 : 1.4, H - (boxy ? 2.05 : 1.5), false);
    for (let i = 0; i < 5; i++) add(g, new THREE.BoxGeometry(0.012, 0.045, 0.07), amber, s * (W / 2 + 0.004), 0.56, -H + 0.5 + i * (L - 1) / 4, false); }
  for (let i = 0; i < 5; i++) add(g, new THREE.BoxGeometry(W * 0.4, 0.012, 0.014), alloy, 0, (boxy ? 0.81 : 1.21) + i * 0.036, H + 0.042, false);
  if (type === 'delivery') for (const s of [-1, 1]) add(g, new THREE.BoxGeometry(0.014, 0.4, 2.6), flat(0x7a1f2b), s * (W / 2 - 0.006), 1.25, -0.9, false);
  if (type === 'ambulance') { const grn = flat(0x0f7a46); for (const s of [-1, 1]) for (let row = 0; row < 2; row++) for (let i = 0; i < 9; i++) { if (!((i + row) & 1)) continue; add(g, new THREE.BoxGeometry(0.014, 0.25, 0.44), grn, s * (W / 2 + 0.004), 1.0 + row * 0.25, -2.4 + i * 0.44, false); } add(g, new THREE.BoxGeometry(1.4, 0.13, 0.3), flat(0x2a6bff, { emissive: 0x1a4bff, emissiveIntensity: 0.9 }), 0, 2.6, H - 1.9, false); }
  return { r, w: L > 6 ? 0.36 : 0.27, x: W / 2 - 0.17, zf, zr, roof: boxy ? 2.55 : 3.1 };
}
const motors = A.vehicles ? createVehicleKit(A.vehicles, { glass: carGlass, busPaint: paint('#c4161f'), signs: () => ({ busAds, busRoutes }), uNight: facadeUniforms.uNight }) : null;
const MODEL = { sedan: 'sedan', 'sedan-sports': 'coupe', 'hatchback-sports': 'hatchback', suv: 'offroad', 'suv-luxury': 'suv', compact: 'compact', minivan: 'minivan', wagon: 'wagon', pickup: 'pickup', sports: 'sport', police: 'wagon' };
const carProtos = {}, taxiPlates = [];
const cc0HeadMat = new THREE.MeshStandardMaterial({ color: 0xf6f0e0, emissive: new THREE.Color().setRGB(1.2, 1.06, 0.78), emissiveIntensity: 0.3, roughness: 0.1, metalness: 0.2 });
const cc0TailMat = new THREE.MeshStandardMaterial({ color: 0x3b0406, emissive: new THREE.Color().setRGB(0.78, 0.02, 0.015), emissiveIntensity: 0.18, roughness: 0.14, metalness: 0.15 });
const cc0TaxiSignMat = new THREE.MeshStandardMaterial({ color: 0xffa61c, emissive: 0xff8c10, emissiveIntensity: 0.9, roughness: 0.35 });
const cc0BeamTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 10, 4, 64, 58, 62); gr.addColorStop(0, 'rgba(255,244,214,0.68)'); gr.addColorStop(0.42, 'rgba(255,238,196,0.22)'); gr.addColorStop(1, 'rgba(255,236,190,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const cc0BeamMat = new THREE.MeshBasicMaterial({ map: cc0BeamTex, color: 0xffebc0, transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
const cc0ParkedBeamMat = new THREE.MeshBasicMaterial({ visible: false });
const cc0BeamGeo = new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2); cc0BeamGeo.userData.keep = true;
function cc0VehicleProto(type, srcObj, targetLen, taxiSign) {
  const wrap = new THREE.Group(), body = new THREE.Group(); wrap.add(body);
  const clone = srcObj.clone(true);
  const b0 = new THREE.Box3().setFromObject(clone), sz0 = b0.getSize(new THREE.Vector3());
  const sc = targetLen / Math.max(0.1, sz0.z);
  clone.scale.setScalar(sc);
  clone.traverse(o => { if (!o.isMesh) return; o.castShadow = o.receiveShadow = true; if (o.material && o.material.isMeshStandardMaterial) { o.material = o.material.clone(); o.material.envMapIntensity = 1.45; if (type === 'taxi' || type === 'sedan-sports') { o.material.color.lerp(new THREE.Color(0x6c727a), 0.18); o.material.metalness = Math.max(o.material.metalness ?? 0.3, 0.28); o.material.roughness = 0.34; } } });
  body.add(clone);
  const box = new THREE.Box3().setFromObject(clone), sz = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  // Add dual emissive headlights + flush taillights + optional glowing amber TAXI roof sign
  const hy = type === 'taxi' ? 0.39 : type === 'sedan-sports' ? 0.42 : type === 'delivery' ? 0.36 : 0.33;
  const ty = type === 'taxi' ? 0.39 : type === 'sedan-sports' ? 0.46 : type === 'delivery' ? 0.50 : 0.44;
  const th = type === 'van' ? 0.095 : type === 'delivery' ? 0.095 : 0.042;
  const tw = type === 'van' ? 0.044 : type === 'delivery' ? 0.038 : 0.056;
  const tx = type === 'van' ? 0.41 : type === 'delivery' ? 0.38 : 0.32;
  const tz = type === 'delivery' ? 0.16 : type === 'van' ? 0.14 : 0.065;
  for (const s of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(sz.x * (type === 'taxi' ? 0.09 : 0.105), sz.y * (type === 'taxi' ? 0.065 : 0.048), 0.03), cc0HeadMat); h.position.set(ctr.x + s * sz.x * (type === 'taxi' ? 0.33 : 0.30), box.min.y + sz.y * hy, box.max.z - 0.06); h.userData.isHeadLight = true; body.add(h);
    if (type !== 'van') { const t = new THREE.Mesh(new THREE.BoxGeometry(sz.x * tw, sz.y * th, 0.028), cc0TailMat); t.position.set(ctr.x + s * sz.x * tx, box.min.y + sz.y * ty, box.min.z + tz); t.userData.isBrakeLight = true; body.add(t); }
  }
  if (taxiSign) {
    const sg = new THREE.Mesh(new RoundedBoxGeometry(0.56, 0.16, 0.2, 2, 0.03), cc0TaxiSignMat); sg.position.set(ctr.x, box.max.y + 0.02, ctr.z + sz.z * 0.14); body.add(sg);
    // Crisp UK rear yellow & front white license plates so black cabs never show a blank rear oval
    const mkPlate = (bg, txt) => { const c = document.createElement('canvas'); c.width = 128; c.height = 32; const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, 128, 32); g.strokeStyle = '#181818'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, 125, 29); g.fillStyle = '#111'; g.font = 'bold 20px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 64, 17); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshBasicMaterial({ map: t }); };
    const rPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.50, 0.12), mkPlate('#e8be18', 'LD19 KXR')); rPlate.userData.plate = 0; rPlate.rotation.y = PI; rPlate.position.set(ctr.x, box.min.y + sz.y * 0.28, box.min.z + 0.01); body.add(rPlate);
    const fPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.50, 0.12), mkPlate('#f2f0e6', 'LD19 KXR')); fPlate.userData.plate = 1;
    for (const t of ['LD19 KXR', 'LK68 TBV', 'LG21 HDE', 'LB17 ZNP', 'LV70 CJO', 'LJ22 WAF', 'LS66 GYM', 'LR23 EUD']) taxiPlates.push([mkPlate('#e8be18', t), mkPlate('#f2f0e6', t)]); fPlate.position.set(ctr.x, box.min.y + sz.y * 0.24, box.max.z - 0.01); body.add(fPlate);
  }
  const beam = new THREE.Mesh(cc0BeamGeo, cc0ParkedBeamMat); beam.scale.set(sz.x * 2.1, 1, Math.min(9.5, sz.z * 1.4)); beam.position.set(ctr.x, 0.085, box.max.z + beam.scale.z * 0.44); beam.visible = false; beam.renderOrder = 2; beam.userData.isHeadBeam = true; wrap.add(beam);
  wrap.clone = function(rec = true) {
    const sv = this.userData; this.userData = {}; const c = THREE.Group.prototype.clone.call(this, rec); this.userData = sv;
    const hm = cc0HeadMat.clone(), bm = cc0TailMat.clone(), pl = taxiPlates[(rand() * taxiPlates.length) | 0]; let bmM = null; if (taxiSign && pl) c.traverse(o => { if (o.userData.plate !== undefined) o.material = pl[o.userData.plate]; });
    c.traverse(o => { if (!o.isMesh) return; if (o.userData.isHeadLight) o.material = hm; else if (o.userData.isBrakeLight) o.material = bm; else if (o.userData.isHeadBeam) { o.material = cc0BeamMat.clone(); o.visible = false; bmM = o; } });
    c.userData.headMat = hm; c.userData.brakeMat = bm; c.userData.lights = { head: hm, tail: bm }; c.userData.beam = bmM; c.clone = wrap.clone; return c;
  };
  return { wrap, roof: sz.y, spec: null, L: sz.z };
}
function carProto(type, colour) {
  if (type === 'taxi' && A.props && A.props.blackCab) return carProtos.cc0_taxi || (carProtos.cc0_taxi = cc0VehicleProto('taxi', A.props.blackCab, 4.68, true));
  if (type === 'van' && A.props && A.props.deliveryVan) return carProtos.cc0_van || (carProtos.cc0_van = cc0VehicleProto('van', A.props.deliveryVan, 5.85, false));
  if (type === 'delivery' && A.props && A.props.compactVan) return carProtos.cc0_delivery || (carProtos.cc0_delivery = cc0VehicleProto('delivery', A.props.compactVan, 4.55, false));
  if (type === 'sedan-sports' && A.props && A.props.saloonCar) return carProtos.cc0_saloon || (carProtos.cc0_saloon = cc0VehicleProto('sedan-sports', A.props.saloonCar, 4.72, false));
  if (motors && MODEL[type]) { colour = type === 'police' ? '#e8ebee' : colour || CAR_COLOURS[0]; return carProtos[type + colour] || (carProtos[type + colour] = motors.car(MODEL[type], colour, type === 'police' ? 'police' : '')); }
  const S = SPEC[type]; colour = type === 'taxi' ? '#1f2228' : type === 'police' ? '#d7dade' : S ? colour || CAR_COLOURS[0] : VANS[type][0];
  const key = type + colour; if (carProtos[key]) return carProtos[key];
  const wrap = new THREE.Group(), body = new THREE.Group(); wrap.add(body);
  const spec = S ? saloon(body, type, colour) : lorry(body, type);
  bake(body, [paint(colour), carGlass, clearGlass]); mergeMeshes(body, [...body.children]);
  [['wheel-front-left', 1, spec.zf], ['wheel-front-right', -1, spec.zf], ['wheel-back-left', 1, spec.zr], ['wheel-back-right', -1, spec.zr]].forEach(([name, s, z]) => { const w = wheelOf(spec.r, spec.w).clone(true); w.name = name; w.position.set(s * spec.x, spec.r, z); wrap.add(w); });
  return carProtos[key] = { wrap, roof: spec.roof, spec: S };
}
const M = { blue: new THREE.MeshBasicMaterial({ color: 0x2a6bff }), off: new THREE.MeshStandardMaterial({ color: 0x333344 }) };
const busSign = (text, w, h, bg, fg, font) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 2, w - 14); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
// Real central London route blinds from the TfL snapshot (layers/bus_routes.json); this small built-in list is only
// the fallback if the layer file is missing. Labels fit the 256px sign via fillText's maxWidth.
const BUILTIN_BUS_ROUTES = ['24  Pimlico', '11  Fulham', '148  White City', '3  Crystal Palace', '88  Clapham'];
const busRouteLabels = A.layers && A.layers.bus && A.layers.bus.length ? A.layers.bus.map(r => typeof r === 'string' ? r : (r.label || (r.id + '  ' + r.towards))) : BUILTIN_BUS_ROUTES;
const busRoutes = busRouteLabels.map(t => new THREE.MeshBasicMaterial({ map: busSign(t, 256, 48, '#0b0b0b', '#ffb21f', 'bold 26px Arial') }));
// Pick a bus's destination blind from routes that actually serve stops near the player (weighted by how many nearby
// stops list the route; night routes count less in daytime play). Falls back to any TfL route if none match.
const busRouteIds = busRouteLabels.map(l => l.split(/\s{2}/)[0].trim().toUpperCase());
function chooseBusRoute() {
  if (!busStopInfo.length || !busRoutes.length) return 0;
  const near = new Map();
  for (const s of busStopInfo) { const dx = s.x - player.x, dz = s.z - player.z; if (dx > 260 || dx < -260 || dz > 260 || dz < -260) continue;
    for (const r of s.lines || []) { const k = String(r).toUpperCase(); near.set(k, (near.get(k) || 0) + (/^N\d/.test(k) ? 0.2 : 1)); } }
  const options = []; let total = 0;
  for (let i = 0; i < busRouteIds.length; i++) { const w = near.get(busRouteIds[i]); if (w) { options.push([i, w]); total += w; } }
  if (!options.length) return (rand() * busRoutes.length) | 0;
  let x = rand() * total; for (const [i, w] of options) { x -= w; if (x <= 0) return i; }
  return options[0][0];
}
const busAds = [['WEST END · MATINEES', '#1a2f4a', '#f2efe4'], ['LONDON ZOO · REGENT’S PARK', '#1e4630', '#f4efe2'], ['MUSEUMS · FREE ENTRY', '#ece3cd', '#7a1f1f']].map(([t, bg, fg]) => new THREE.MeshStandardMaterial({ map: busSign(t, 512, 56, bg, fg, 'bold 28px Georgia'), roughness: 0.72 }));
function makeBus() {
  const routeIndex = chooseBusRoute();
  if (motors) { const g = motors.bus(routeIndex); g.userData.busRoute = busRouteIds[routeIndex] || ''; return g; }
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const red = paint('#c4161f'), black = trimD, cream = flat(0xe9dfc2), r = 0.5;
  add(body, profile([[-5.2, 0.42], [5.2, 0.42], [5.27, 1.2], [5.2, 2.9], [5.08, 4.15], [4.7, 4.42], [-4.75, 4.42], [-5.14, 4.15], [-5.24, 1.3]], 2.52, 0.24, [[-3.3, 0.6], [3.4, 0.6]], 0.025, 2.6, 0, 10.4), red, 0, 0, 0);
  add(body, new RoundedBoxGeometry(2.05, 0.16, 8.8, 2, 0.07), flat(0x9c1219, { roughness: 0.5 }), 0, 4.45, -0.1);
  for (const s of [-1, 1]) { const x = s * 1.262;
    add(body, new THREE.BoxGeometry(0.02, 0.98, 8.6), carGlass, x, 2.08, 0.15, false); add(body, new THREE.BoxGeometry(0.02, 0.86, 9.5), carGlass, s * 1.238, 3.66, -0.02, false);
    for (let z = -3.6; z <= 4; z += 1.22) { add(body, new THREE.BoxGeometry(0.035, 1.0, 0.075), black, x, 2.08, z, false); add(body, new THREE.BoxGeometry(0.035, 0.88, 0.075), black, s * 1.24, 3.66, z - 0.3, false); }
    const swoop = add(body, new THREE.BoxGeometry(0.03, 2.9, 0.62), carGlass, s * 1.256, 2.6, s > 0 ? -4.2 : 4.1, false); swoop.rotation.x = s > 0 ? -0.5 : 0.18;
    add(body, new THREE.BoxGeometry(0.03, 0.05, 9.9), cream, x, 2.7, 0, false); add(body, new THREE.BoxGeometry(0.03, 0.07, 9.6), chrome, x, 1.46, 0, false);
    const ad = add(body, new THREE.PlaneGeometry(6.2, 0.46), busAds[(s + 1) / 2], s * 1.285, 2.97, -0.2, false); ad.rotation.y = s * PI / 2;
    for (const z of [-3.3, 3.4]) add(body, new THREE.TorusGeometry(0.62, 0.06, 6, 20, PI).rotateY(PI / 2), black, s * 1.225, 0.42, z, false);
    add(body, new RoundedBoxGeometry(0.16, 0.42, 0.2, 2, 0.05), black, s * 1.5, 2.45, 5.2); add(body, new THREE.BoxGeometry(0.34, 0.045, 0.05), black, s * 1.33, 2.7, 5.2, false);
    add(body, new THREE.SphereGeometry(0.12, 10, 8), lampF, s * 0.86, 1.0, 5.215, false); add(body, new THREE.SphereGeometry(0.06, 8, 6), amber, s * 0.6, 0.9, 5.25, false);
    add(body, new THREE.BoxGeometry(0.16, 0.42, 0.05), lampR, s * 0.96, 1.15, -5.245, false);
  }
  for (const z of [1.75, 3.0]) { add(body, new THREE.BoxGeometry(0.012, 1.95, 1.05), black, 1.27, 1.5, z - 0.3, false); for (const k of [-0.25, 0.25]) add(body, new THREE.BoxGeometry(0.014, 1.6, 0.4), carGlass, 1.278, 1.58, z - 0.3 + k, false); }
  add(body, new THREE.BoxGeometry(2.12, 1.12, 0.04), carGlass, 0, 2.02, 5.232, false); add(body, new THREE.BoxGeometry(2.1, 0.8, 0.04), carGlass, 0, 3.72, 5.12, false).rotation.x = -0.085;
  add(body, new THREE.BoxGeometry(0.05, 1.12, 0.05), black, 0, 2.02, 5.245, false); add(body, new THREE.BoxGeometry(0.05, 0.8, 0.05), black, 0, 3.72, 5.14, false);
  const route = busRoutes[routeIndex]; g.userData.busRoute = busRouteIds[routeIndex] || '';
  add(body, new THREE.PlaneGeometry(1.7, 0.32), route, 0, 2.98, 5.285, false); add(body, new THREE.PlaneGeometry(0.9, 0.18), route, 0, 3.0, -5.255, false).rotation.y = PI;
  add(body, new THREE.BoxGeometry(1.3, 1.4, 0.03), carGlass, -0.35, 3.05, -5.2, false).rotation.z = 0.5;
  add(body, new RoundedBoxGeometry(2.3, 0.26, 0.18, 2, 0.07), black, 0, 0.58, 5.2); add(body, new THREE.BoxGeometry(0.52, 0.12, 0.025), plateW, 0, 0.82, 5.285, false); add(body, new THREE.BoxGeometry(0.52, 0.12, 0.025), plateY, 0, 0.82, -5.27, false);
  add(body, new THREE.BoxGeometry(2.0, 0.3, 9.6), black, 0, 0.5, 0, false);
  const wheels = [];
  for (const [x, z] of [[1.12, 3.4], [-1.12, 3.4], [1.12, -3.3], [-1.12, -3.3]]) { const h = new THREE.Group(); h.position.set(x, r, z); h.rotation.order = 'YXZ'; h.add(wheelOf(r, 0.34).clone(true)); g.add(h); wheels.push(h); }
  g.userData.wheels = wheels; bake(body, [red, carGlass]); mergeMeshes(body, [...body.children]); return g;
}
const CIV = [['taxi', 10.5], ['sedan', 3.4], ['hatchback-sports', 2.8], ['suv', 0.3], ['suv-luxury', 0.7], ['van', 0.55], ['delivery', 0.55], ['truck', 0.35], ['sedan-sports', 3.2], ['ambulance', 0.3], ['bus', 6.8], ...(motors ? [['compact', 2.1], ['wagon', 1.5], ['minivan', 0.9], ['pickup', 0.2], ['sports', 0.45]] : [])];
const CIV_TOTAL = CIV.reduce((a, c) => a + c[1], 0);
function pickType() { let r = rand() * CIV_TOTAL; for (const [t, w] of CIV) { if ((r -= w) <= 0) return t; } return 'sedan'; }
const driverGeos = {};
function driverMesh(S) {
  const y = S.belt, z = (S.gh[1] + S.gh[2]) / 2 + 0.02, head = Math.min(0.42, S.roof - S.belt - 0.19), P = [], N = [], C = [], c = new THREE.Color();
  const put = (g, hex) => { const n = g.index ? g.toNonIndexed() : g; c.set(hex); P.push(...n.attributes.position.array); N.push(...n.attributes.normal.array); for (let i = 0; i < n.attributes.position.count; i++) C.push(c.r, c.g, c.b); };
  put(new THREE.CapsuleGeometry(0.17, 0.16, 3, 8).scale(1.2, 1, 0.7).translate(-0.38, y + 0.02, z - 0.04), '#2d3b55');
  put(new THREE.SphereGeometry(0.115, 10, 8).translate(-0.38, y + head, z), '#b98667'); put(new THREE.SphereGeometry(0.123, 10, 6, 0, TAU, 0, PI * 0.5).rotateX(-0.35).translate(-0.38, y + head + 0.012, z - 0.01), '#2a1d14');
  for (const e of [-1, 1]) put(new THREE.BoxGeometry(0.07, 0.07, 0.36).rotateY(-e * 0.22).translate(-0.38 + e * 0.2, y + 0.06, z + 0.17), '#2d3b55');
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.userData.keep = true;
  return new THREE.Mesh(g, decorMat);
}
// a soft patch of shade where a vehicle meets the road, so it never seems to hover
const contactMat = (() => { const c = document.createElement('canvas'); c.width = 64; c.height = 128; const g = c.getContext('2d'); g.filter = 'blur(7px)'; g.fillStyle = 'rgba(0,0,0,0.9)'; g.beginPath(); g.roundRect(13, 14, 38, 100, 12); g.fill();
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }); })();
const contactGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2); contactGeo.userData.keep = true;
function makeCarMesh(type) {
  let g;
  if (type === 'bus') g = makeBus();
  else { const colour = CAR_COLOURS[(rand() * CAR_COLOURS.length) | 0], P = carProto(type, colour); g = P.wrap.clone(true); g.userData.farColour = colour; if (P.spec) { const d = driverGeos[type] || (driverGeos[type] = driverMesh(P.spec)); const m = d.clone(); g.add(m); g.userData.driver = m; }
    g.userData.wheels = ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'].map(n => g.getObjectByName(n)).filter(Boolean);
    g.userData.wheels.forEach(w => w.rotation.order = 'YXZ');
    if (type === 'police') { const bar = new THREE.Group(), l = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.14, 0.28), M.blue), r = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.14, 0.28), M.blue);
      l.position.x = -0.26; r.position.x = 0.26; bar.add(l, r); bar.position.set(0, P.roof + 0.07, -0.3); g.add(bar); g.userData.pips = [l, r]; } }
  { const box = new THREE.Box3(); let hasBlot = false;
    g.traverse(o => { if (o.isMesh && o.userData.isContactShadow) { hasBlot = true; return; } if (o.isMesh && !o.userData.isHeadBeam) box.expandByObject(o); });
    const size = box.isEmpty() ? new THREE.Vector3(1.8, 1.5, 4.4) : box.getSize(new THREE.Vector3());
    if (!hasBlot) { const blot = new THREE.Mesh(contactGeo, contactMat); blot.scale.set(size.x * 1.22, 1, size.z * 1.18); blot.position.set((box.min.x + box.max.x) / 2, 0.035, (box.min.z + box.max.z) / 2); blot.renderOrder = 1; blot.userData.isContactShadow = true; g.add(blot); }
    g.userData.farSize = [clamp(size.x || 1.8, 1.5, 2.8), clamp(size.y || 1.5, 1.2, 4.6), clamp(size.z || 4.4, 3.2, 12.5)]; }
  scene.add(g); return g;
}
// All distant cars (beyond the detailed vehicle LOD) collapse into one instanced proxy batch: a body, cabin and four
// wheels in a shared low-poly mesh, tinted per instance, keeping traffic readable at range for a single draw call.
const FAR_CARS_MAX = 96, farCarDummy = new THREE.Object3D(), farCarCol = new THREE.Color();
const farCarMesh = (() => {
  const P = [], N = [], C = [];
  const addBox = (w, h, l, x, y, z, hex) => { const g = new THREE.BoxGeometry(w, h, l).translate(x, y, z).toNonIndexed(), a = g.attributes, col = new THREE.Color(hex);
    for (let i = 0; i < a.position.count; i++) { P.push(a.position.getX(i), a.position.getY(i), a.position.getZ(i)); N.push(a.normal.getX(i), a.normal.getY(i), a.normal.getZ(i)); C.push(col.r, col.g, col.b); } g.dispose(); };
  addBox(0.92, 0.44, 1.0, 0, 0.35, 0, '#ffffff');
  addBox(0.80, 0.34, 0.52, 0, 0.72, -0.04, '#ffffff');
  addBox(0.76, 0.27, 0.47, 0, 0.735, -0.04, '#1b2228');
  addBox(0.15, 0.30, 0.62, 0.45, 0.18, 0.30, '#14161a');
  addBox(0.15, 0.30, 0.62, -0.45, 0.18, 0.30, '#14161a');
  addBox(0.15, 0.30, 0.62, 0.45, 0.18, -0.30, '#14161a');
  addBox(0.15, 0.30, 0.62, -0.45, 0.18, -0.30, '#14161a');
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 });
  const im = new THREE.InstancedMesh(g, m, FAR_CARS_MAX); im.castShadow = false; im.receiveShadow = true; im.frustumCulled = false; im.count = 0;
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < FAR_CARS_MAX; i++) im.setColorAt(i, farCarCol.setRGB(1, 1, 1));
  im.instanceColor.setUsage(THREE.DynamicDrawUsage);
  scene.add(im); return im;
})();
function updateFarCars(list) {
  const n = Math.min(FAR_CARS_MAX, list.length);
  for (let i = 0; i < n; i++) { const c = list[i], s = c.m.userData.farSize || [1.8, 1.5, 4.4];
    farCarDummy.position.copy(c.m.position); farCarDummy.rotation.copy(c.m.rotation); farCarDummy.scale.set(s[0], s[1], s[2]); farCarDummy.updateMatrix(); farCarMesh.setMatrixAt(i, farCarDummy.matrix);
    farCarMesh.setColorAt(i, farCarCol.set(c.m.userData.farColour || '#c8ccd0')); }
  farCarMesh.count = n; farCarMesh.instanceMatrix.needsUpdate = true; if (n) farCarMesh.instanceColor.needsUpdate = true;
}

await breathe(90, 'Waking Londoners');
// ---------- people: modelled in code at real proportions, one skinned mesh each, walking on their own joints ----------
const SKIN = ['#f1c7a8', '#e0ac88', '#c68a63', '#a56b45', '#7a4a2e', '#573522'], HAIR = ['#17120f', '#3a2618', '#6b4526', '#a77b46', '#8d8a86', '#5a1f12'];
const COATS = ['#232a38', '#3b3f44', '#7b2e2a', '#2f4a39', '#b08d62', '#1d1d1f', '#8c9197', '#34547a', '#c9b79a', '#5b3a56', '#d0cbc0', '#a9442c'], LEGS = ['#20242c', '#2e3b52', '#43403b', '#17181a', '#6d6354', '#4d6076'];
const JOINTS = [['hips', -1, 0, 0.95, 0], ['chest', 0, 0, 1.18, 0], ['head', 1, 0, 1.52, 0], ['armL', 1, 0.205, 1.42, 0], ['foreL', 3, 0.235, 1.13, 0], ['armR', 1, -0.205, 1.42, 0], ['foreR', 5, -0.235, 1.13, 0],
  ['legL', 0, 0.095, 0.92, 0], ['shinL', 7, 0.095, 0.5, 0], ['legR', 0, -0.095, 0.92, 0], ['shinR', 9, -0.095, 0.5, 0]];
const personMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
// joints are blended over a short span either side, so knees, elbows and waists bend instead of coming apart
const BLEND = { 0: [[1.11, 0.09, 1, 1], [0.87, 0.09, null, -1]], 1: [[1.11, 0.09, 0, -1]], 3: [[1.13, 0.07, 4, -1]], 4: [[1.13, 0.07, 3, 1]], 5: [[1.13, 0.07, 6, -1]], 6: [[1.13, 0.07, 5, 1]], 7: [[0.5, 0.085, 8, -1], [0.93, 0.1, 0, 1]], 8: [[0.5, 0.085, 7, 1]], 9: [[0.5, 0.085, 10, -1], [0.93, 0.1, 0, 1]], 10: [[0.5, 0.085, 9, 1]] };
const CIVILIANS = 32, POLICE = [CIVILIANS, CIVILIANS + 1];
function personGeo(v) {
  const police = v >= CIVILIANS;
  const h = i => { let x = Math.imul((v + 1) * 374761393 + (i + 3) * 668265263, 1274126177); x ^= x >>> 15; x = Math.imul(x, 2246822519); return ((x ^ (x >>> 13)) >>> 0) / 4294967296; }, pickH = (a, i) => a[Math.floor(h(i) * a.length)];
  const skin = pickH(SKIN, 1), woman = v !== 0 && h(6) < 0.5, kit = police ? 'police' : v === 0 ? 'player' : v % 11 === 7 ? 'hoodie' : h(20) < 0.2 ? 'suit' : h(20) < 0.34 ? 'hoodie' : h(20) < 0.43 ? 'hivis' : 'coat', hair = pickH(HAIR, 2), coat = v === 0 ? '#26344a' : police ? '#1b2230' : kit === 'suit' ? pickH(['#232a38', '#2c2e33', '#1c1d21', '#4a5160'], 3) : pickH(COATS, 3), legs = v === 0 ? '#6a6458' : police ? '#171b24' : kit === 'suit' ? coat : pickH(LEGS, 4), shoe = h(5) < 0.6 || police || kit === 'suit' ? '#141414' : h(5) < 0.8 ? '#d9d6cf' : '#5a3a22', long = kit === 'coat' && h(7) < 0.45, jacket = !long, skirt = kit === 'coat' && woman && h(8) < 0.35, wide = v === 0 || police ? 1 : 0.9 + h(21) * h(21) * 0.34;
  const P = [], N = [], C = [], SI = [], SW = [], col = new THREE.Color();
  const put = (g, bone, hex) => { const n = g.index ? g.toNonIndexed() : g, p = n.attributes.position.array, nr = n.attributes.normal.array; col.set(hex);
    for (let i = 0; i < p.length; i += 3) { const y = p[i + 1], bulk = bone === 2 ? 1 : bone === 0 || bone === 1 ? wide : 1 + (wide - 1) * 0.35; P.push(p[i] * (bone === 0 || bone === 1 ? bulk : 1), y, p[i + 2] * bulk); N.push(nr[i], nr[i + 1], nr[i + 2]); C.push(col.r, col.g, col.b);
      let other = 0, w = 0; for (const [at, half, to, dir] of BLEND[bone] || []) { if (to === null) continue; const t = clamp(0.5 + dir * (y - at) / (2 * half), 0, 1) * (to === 0 && bone > 6 ? 0.6 : 1); if (t > w) { w = t; other = to; } }
      SI.push(bone, other, 0, 0); SW.push(1 - w, w, 0, 0); } };
  // a tapered, rounded tube from y1 down to y0 with elliptical cross-section
  const tube = (bone, hex, x, z, y0, y1, r0, r1, sz = 1, seg = 12) => { const mid = [0.17, 0.34, 0.5, 0.66, 0.83].map(t => new THREE.Vector2((r0 + (r1 - r0) * t) * (1 + 0.08 * Math.sin(t * PI)), y0 + (y1 - y0) * t)); const pts = [new THREE.Vector2(0.001, y0 - r0 * 0.95), new THREE.Vector2(r0 * 0.74, y0 - r0 * 0.66), new THREE.Vector2(r0, y0), ...mid, new THREE.Vector2(r1, y1), new THREE.Vector2(r1 * 0.74, y1 + r1 * 0.66), new THREE.Vector2(0.001, y1 + r1 * 0.95)]; const g = new THREE.LatheGeometry(pts, seg); g.scale(1, 1, sz); g.computeVertexNormals(); g.translate(x, 0, z); put(g, bone, hex); };
  const ball = (bone, hex, x, y, z, rx, ry, rz, s = 10) => { const g = new THREE.SphereGeometry(1, s, Math.max(6, s - 3)); g.scale(rx, ry, rz); g.computeVertexNormals(); g.translate(x, y, z); put(g, bone, hex); };
  const sh = woman ? 0.9 : 1.04;
  // one continuous skin through rings [y, half-width, half-depth, centre x, centre z]; weight(y, x) says which bones carry each ring
  const ramp = (y, at, half) => clamp((y - at + half) / (2 * half), 0, 1);
  const loft = (hex, rings, weight, bulk, seg = 16, square = 1, fold = 0) => {
    const fine = [];
    for (let i = 0; i < rings.length - 1; i++) { const a = rings[i], b = rings[i + 1], n = Math.max(1, Math.ceil(Math.abs(b[0] - a[0]) / 0.028)), p0 = rings[Math.max(0, i - 1)], p3 = rings[Math.min(rings.length - 1, i + 2)];
      for (let k = i ? 1 : 0; k <= n; k++) { const t = k / n; fine.push(a.map((v, c) => c === 0 ? v + (b[c] - v) * t : 0.5 * (2 * v + (b[c] - p0[c]) * t + (2 * p0[c] - 5 * v + 4 * b[c] - p3[c]) * t * t + (3 * v - p0[c] - 3 * b[c] + p3[c]) * t * t * t))); } }
    const pos = [], idx = [], W = seg + 1;
    fine.forEach(([y, rx, rz, cx, cz]) => { for (let k = 0; k <= seg; k++) { const a = k / seg * TAU, ca = Math.cos(a), sa = Math.sin(a), f = 1 + fold * Math.sin(y * 95 + 3 * Math.sin(a * 2 + y * 31)) * Math.sin(a * 3 + y * 17); pos.push(cx + Math.sign(ca) * Math.pow(Math.abs(ca), square) * rx * f, y, cz + Math.sign(sa) * Math.pow(Math.abs(sa), square) * rz * f); } });
    for (let i = 0; i < fine.length - 1; i++) for (let k = 0; k < seg; k++) { const q = i * W + k; idx.push(q, q + W, q + 1, q + 1, q + W, q + W + 1); }
    for (const end of [0, fine.length - 1]) { const c = pos.length / 3; pos.push(fine[end][3], fine[end][0], fine[end][4]); for (let k = 0; k < seg; k++) { const q = end * W + k; end ? idx.push(q, c, q + 1) : idx.push(q, q + 1, c); } }
    const ig = new THREE.BufferGeometry(); ig.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); ig.setIndex(idx);
    ig.computeVertexNormals(); { const nr = ig.attributes.normal; for (let i = 0; i < fine.length; i++) { const a = i * W, b = a + seg, x = nr.getX(a) + nr.getX(b), y = nr.getY(a) + nr.getY(b), z = nr.getZ(a) + nr.getZ(b), l = Math.hypot(x, y, z) || 1; nr.setXYZ(a, x / l, y / l, z / l); nr.setXYZ(b, x / l, y / l, z / l); } }
    if (ig.attributes.normal.getZ(Math.floor(seg / 4)) < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } ig.setIndex(idx); const nr = ig.attributes.normal; for (let i = 0; i < nr.count; i++) nr.setXYZ(i, -nr.getX(i), -nr.getY(i), -nr.getZ(i)); }
    const g = ig.toNonIndexed(), v = g.attributes.position.array, nr = g.attributes.normal.array; col.set(hex);
    for (let i = 0; i < v.length; i += 3) { const x = v[i], y = v[i + 1], [b0, b1, w] = weight(y, x), k = bulk === 1 ? wide : 1 + (wide - 1) * 0.35, shade = 0.93 + 0.07 * clamp((nr[i + 1] + 0.6), 0, 1);
      P.push(x * (bulk === 1 ? k : 1), y, v[i + 2] * k); N.push(nr[i], nr[i + 1], nr[i + 2]); C.push(col.r * shade, col.g * shade, col.b * shade); SI.push(b0, b1, 0, 0); SW.push(1 - w, w, 0, 0); } };
  const waist = (y, x) => y < 0.95 ? [0, x > 0 ? 7 : 9, clamp((0.95 - y) / 0.3, 0, 1) * 0.65] : [0, 1, ramp(y, 1.11, 0.09)];
  { const f = woman ? 0.93 : 1;
    loft(skirt ? coat : legs, [[0.85, 0.07, 0.06, 0, 0], [0.9, 0.135, 0.092, 0, 0], [0.97, woman ? 0.158 : 0.142, 0.102, 0, 0], [1.03, 0.128, 0.087, 0, 0]], waist, 1, 18, 0.85);
    loft(coat, [[long ? 0.66 : 0.9, long ? 0.188 : 0.158, long ? 0.128 : 0.112, 0, 0], ...(long ? [[0.82, 0.166, 0.116, 0, 0], [0.95, 0.15, 0.106, 0, 0]] : [[0.97, 0.15, 0.108, 0, 0]]), [1.06, 0.13 * f, 0.09, 0, 0], [1.18, 0.142 * f, 0.099, 0, 0.004], [1.29, 0.166 * sh, 0.108, 0, 0.006], [1.37, 0.18 * sh, 0.098, 0, 0], [1.415, 0.172 * sh, 0.082, 0, -0.004], [1.445, 0.115 * sh, 0.064, 0, -0.006], [1.47, 0.05, 0.046, 0, -0.004]], waist, 1, 22, 0.82, 0.014); }
  
  if (kit === 'suit') { tube(1, h(10) < 0.6 ? '#f1efe9' : '#b9cbe0', 0, 0.075, 1.2, 1.43, 0.012, 0.045, 0.5, 8); tube(1, pickH(['#7a1f2b', '#1f3a6b', '#2c2c30', '#b8923a'], 22), 0, 0.106, 1.17, 1.41, 0.015, 0.018, 0.35, 6); for (const e of [-1, 1]) ball(1, coat, e * 0.062, 1.36, 0.104, 0.022, 0.085, 0.016, 6); }
  else if (kit === 'hoodie') { ball(1, coat, 0, 1.43, -0.09, 0.125, 0.09, 0.085, 10); for (const e of [-1, 1]) tube(1, '#e8e5de', e * 0.028, 0.118, 1.24, 1.4, 0.005, 0.005, 1, 4); ball(1, coat, 0, 1.13, 0.095, 0.1, 0.05, 0.025, 8); }
  else if (kit === 'hivis' || police) { const vest = police ? '#cfe322' : h(23) < 0.5 ? '#d9ee1f' : '#f2851d'; tube(1, vest, 0, 0, 1.1, 1.36, 0.14, 0.178 * sh, 0.67, 14); for (const y of [1.15, 1.25]) tube(1, '#d7d9da', 0, 0, y, y + 0.012, 0.172, 0.176, 0.68, 14); if (police) for (const e of [-1, 1]) ball(1, '#111', e * 0.07, 1.31, 0.118, 0.025, 0.035, 0.016, 6); }
  else if (h(9) < 0.5) { tube(1, h(10) < 0.5 ? '#e9e6df' : '#9fb6cc', 0, 0.082, 1.2, 1.43, 0.015, 0.055, 0.5, 8); }
  if (!police && v !== 0 && h(24) < 0.3) { const wool = pickH(['#8c2f35', '#2f4d7a', '#c9b27a', '#3d5a44', '#d8d5cc'], 25); tube(1, wool, 0, 0.008, 1.445, 1.475, 0.075, 0.062, 0.95, 12); ball(1, wool, 0.045, 1.34, 0.112, 0.032, 0.11, 0.016, 8); }
  tube(2, skin, 0, 0, 1.44, 1.53, 0.047, 0.043);
  ball(2, skin, 0, 1.615, 0.005, 0.092, 0.118, 0.1, 14); ball(2, skin, 0, 1.6, 0.103, 0.016, 0.026, 0.018, 7); for (const e of [-1, 1]) { ball(2, '#241a14', e * 0.033, 1.63, 0.092, 0.011, 0.008, 0.008, 6); ball(2, hair, e * 0.034, 1.652, 0.093, 0.022, 0.005, 0.008, 6); ball(2, skin, e * 0.092, 1.61, 0, 0.012, 0.026, 0.018, 6); }
  ball(2, '#9c5a52', 0, 1.558, 0.088, 0.024, 0.006, 0.01, 6); ball(2, woman ? '#a8564f' : '#8f5c50', 0, 1.548, 0.087, 0.019, 0.006, 0.01, 8);
  const shade = '#' + new THREE.Color(skin).multiplyScalar(0.82).getHexString(), iris = pickH(['#3a2517', '#2c4a66', '#40573a', '#1d140e'], 31);
  for (const e of [-1, 1]) { ball(2, '#e9e4dc', e * 0.033, 1.6295, 0.0925, 0.0135, 0.0075, 0.0075, 10); ball(2, iris, e * 0.033, 1.6295, 0.099, 0.0062, 0.0062, 0.0022, 8); ball(2, skin, e * 0.033, 1.639, 0.093, 0.017, 0.0045, 0.0095, 8);
    ball(2, shade, e * 0.012, 1.589, 0.108, 0.0075, 0.0065, 0.008, 6); ball(2, shade, e * 0.1015, 1.607, 0.004, 0.0045, 0.014, 0.009, 6); ball(2, skin, e * 0.05, 1.59, 0.072, 0.027, 0.022, 0.021, 8); }
  tube(2, skin, 0, 0.098, 1.598, 1.636, 0.011, 0.0065, 0.9, 8); ball(2, skin, 0, 1.522, 0.052, 0.05, 0.026, 0.042, 12);
  if (!woman && v !== 0 && v % 11 !== 7 && h(26) < 0.28) { ball(2, hair, 0, 1.548, 0.05, 0.068, 0.045, 0.056, 10); ball(2, hair, 0, 1.574, 0.094, 0.034, 0.008, 0.012, 6); }
  if (h(27) < 0.2 && v !== 0) { for (const e of [-1, 1]) { const g = new THREE.TorusGeometry(0.022, 0.0035, 4, 10); g.translate(e * 0.034, 1.628, 0.103); put(g, 2, '#17181a'); } tube(2, '#17181a', 0, 0.106, 1.628, 1.631, 0.012, 0.012, 0.3, 4); }
  const style = police ? 0.5 : h(11);
  if (woman ? style < 0.55 : style < 0.08) { ball(2, hair, 0, 1.66, -0.018, 0.104, 0.092, 0.11, 14); tube(2, hair, 0, -0.05, 1.45, 1.66, 0.075, 0.098, 0.62, 12); }
  else if (woman && style < 0.75) { ball(2, hair, 0, 1.662, -0.015, 0.1, 0.085, 0.106, 14); ball(2, hair, 0, 1.69, -0.11, 0.048, 0.048, 0.048); }
  else if (style < 0.86) ball(2, hair, 0, 1.668, -0.012, 0.099, 0.077, 0.105, 14);
  else if (style < 0.95) { ball(2, pickH(COATS, 12), 0, 1.69, -0.005, 0.1, 0.062, 0.108, 14); ball(2, '#222', 0, 1.674, 0.1, 0.064, 0.009, 0.05, 8); }
  else { const wool = pickH(COATS, 28); ball(2, wool, 0, 1.675, -0.008, 0.104, 0.092, 0.11, 14); ball(2, wool, 0, 1.77, -0.01, 0.03, 0.03, 0.03, 8); }
  if (police) { ball(2, '#141a26', 0, 1.725, -0.005, 0.105, 0.13, 0.112, 14); ball(2, '#141a26', 0, 1.69, 0.005, 0.128, 0.016, 0.138, 12); ball(2, '#d9dde0', 0, 1.74, 0.105, 0.022, 0.028, 0.008, 8); }
  if (!police && v !== 0 && h(29) < 0.3) { const g = new THREE.BoxGeometry(0.052, 0.1, 0.011); g.translate(-0.222 * sh, 0.8, 0.05); put(g, 6, '#101216'); }
  const seam = '#' + new THREE.Color(coat).multiplyScalar(0.68).getHexString();
  if (kit === 'coat' || kit === 'suit') { for (const y of [1.34, 1.26, 1.18, 1.1]) ball(1, kit === 'suit' && y > 1.2 ? coat : '#15130f', 0.001, y, 0.108 + (y - 1.1) * 0.012, 0.0085, 0.0085, 0.006, 6);
    for (const e of [-1, 1]) { tube(1, seam, e * 0.052, 0.102, 1.31, 1.43, 0.006, 0.012, 0.5, 6); ball(0, seam, e * 0.085, 1.005, 0.084, 0.038, 0.006, 0.012, 8); }
    ball(1, seam, 0.095, 1.29, 0.1, 0.028, 0.0045, 0.01, 8); }
  for (const e of [-1, 1]) { ball(1, kit === 'suit' || kit === 'coat' ? seam : coat, e * 0.045, 1.455, 0.045, 0.034, 0.016, 0.03, 8); ball(0, '#b9b6ae', e * 0.02, 0.975, 0.098, 0.008, 0.012, 0.004, 6); }
  for (const [e, , fo] of [[1, 3, 4], [-1, 5, 6]]) { tube(fo, seam, e * 0.2202 * sh, 0.004, 0.893, 0.915, 0.032, 0.033, 1, 10);
    ball(fo, skin, e * 0.222 * sh, 0.845, 0.01, 0.019, 0.033, 0.033, 10);
    for (let i = 0; i < 4; i++) tube(fo, skin, e * 0.221 * sh, -0.012 + i * 0.0155 + 0.003, 0.777 + Math.abs(i - 1.5) * 0.006, 0.828, 0.0062, 0.0075, 1, 6);
    tube(fo, skin, e * 0.2 * sh, 0.038, 0.805, 0.848, 0.007, 0.009, 1, 6); }
  for (const [e, , sn] of [[1, 7, 8], [-1, 9, 10]]) { const sole = shoe === '#d9d6cf' ? '#f4f2ec' : '#2a211a'; ball(sn, sole, e * 0.096, 0.018, 0.047, 0.058, 0.018, 0.134, 12); ball(sn, shoe, e * 0.096, 0.082, 0.0, 0.043, 0.034, 0.05, 10);
    for (let i = 0; i < 3; i++) ball(sn, shoe === '#d9d6cf' ? '#8d8a84' : '#05050a', e * 0.096, 0.089 - i * 0.008, 0.062 + i * 0.024, 0.027, 0.0035, 0.0045, 6);
    tube(sn, seam === coat ? legs : '#' + new THREE.Color(skirt ? '#2a2a30' : legs).multiplyScalar(0.75).getHexString(), e * 0.094, -0.004, 0.115, 0.135, 0.046, 0.046, 1, 10); }
  for (const [e, up, fo] of [[1, 3, 4], [-1, 5, 6]]) { const R = (y, r, x, z = 0) => [y, r, r * 1.08, e * x * sh, z];
    loft(coat, [R(0.893, 0.03, 0.2205, 0.004), R(0.93, 0.0305, 0.221, 0.004), R(1.02, 0.037, 0.2215, 0.003), R(1.09, 0.0385, 0.219, -0.002), R(1.13, 0.0395, 0.217, -0.005), R(1.2, 0.045, 0.214), R(1.29, 0.049, 0.206), R(1.355, 0.056, 0.195), R(1.4, 0.052, 0.18), R(1.428, 0.028, 0.162)], y => y > 1.33 ? [up, 1, ramp(y, 1.41, 0.07) * 0.75] : [fo, up, ramp(y, 1.13, 0.075)], 0, 14, 1, 0.045); }
  { const cloth = skirt ? (h(13) < 0.5 ? skin : '#2a2a30') : legs;
    for (const [e, th, sn] of [[1, 7, 8], [-1, 9, 10]]) { const R = (y, r, z = 0, x = 0.092) => [y, r, r * 1.06, e * x, z], k = skirt ? 0.88 : 1;
      loft(cloth, [R(0.1, 0.047 * k, -0.004, 0.095), R(0.17, 0.044 * k, -0.008, 0.095), R(0.32, 0.056 * k, -0.012, 0.094), R(0.42, 0.052 * k, -0.004, 0.093), R(0.5, 0.054 * k, 0.004), R(0.58, 0.058 * k, 0), R(0.72, 0.07 * k), R(0.86, 0.08, -0.004, 0.088), R(0.95, 0.072, -0.004, 0.08)], y => y > 0.82 ? [th, 0, ramp(y, 0.93, 0.1)] : [sn, th, ramp(y, 0.5, 0.085)], 0, 14, 1, skirt ? 0 : 0.035);
      ball(sn, shoe, e * 0.096, 0.047, 0.045, 0.052, 0.045, 0.127, 12); } }
  if (skirt) tube(0, coat, 0, 0, 0.64, 0.99, 0.19, 0.13, 0.72, 14);
  if (!police && (h(14) < 0.22 || v === 0)) { const bag = v === 0 ? '#5a4330' : pickH(['#2d2f33', '#6a4a2c', '#243b5e', '#51603a'], 15); const dark = '#' + new THREE.Color(bag).multiplyScalar(0.7).getHexString(), pack = (c, y, rx, ry, rz, z) => loft(c, [[y - ry, rx * 0.72, rz * 0.62, 0, z], [y - ry * 0.82, rx, rz, 0, z], [y, rx, rz, 0, z], [y + ry * 0.62, rx * 0.94, rz * 0.9, 0, z + 0.006], [y + ry, rx * 0.55, rz * 0.45, 0, z + 0.016]], () => [1, 1, 0], 0, 20, 0.45);
    pack(bag, 1.235, 0.112, 0.155, 0.062, -0.15); pack(dark, 1.19, 0.082, 0.078, 0.022, -0.205); ball(1, '#c9c2b0', 0, 1.25, -0.228, 0.045, 0.004, 0.004, 6);
    for (const e of [-1, 1]) { tube(1, dark, e * 0.092 * sh, 0.098, 1.2, 1.4, 0.013, 0.013, 0.45, 6); tube(1, dark, e * 0.092 * sh, -0.075, 1.38, 1.45, 0.014, 0.014, 0.6, 6); ball(1, dark, e * 0.092 * sh, 1.435, 0.02, 0.016, 0.014, 0.085, 8); } }
  else if (h(16) < 0.3) { const bag = pickH(['#7a4a2c', '#1c1c1e', '#9c2f3a', '#d6c6a4'], 17), x = -0.243 * sh;
    loft(bag, [[0.54, 0.042, 0.118, x, 0.012], [0.57, 0.05, 0.13, x, 0.012], [0.68, 0.043, 0.12, x, 0.012], [0.72, 0.028, 0.1, x, 0.012]], () => [6, 6, 0], 0, 18, 0.4); for (const z of [-0.045, 0.065]) { const g = new THREE.CylinderGeometry(0.006, 0.006, 0.15, 5); g.rotateX(z < 0 ? 0.36 : -0.36); g.translate(x + 0.012, 0.785, z * 0.55 + 0.006); put(g, 6, bag); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(SI, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(SW, 4));
  return g;
}
const folk = A.people ? createPeopleKit(A.people, facadeUniforms.uNight, wetU) : null;
const PEOPLE = Array.from({ length: CIVILIANS + 2 }, (_, v) => ({ geo: personGeo(v), tall: v === 0 ? 1.02 : v >= CIVILIANS ? 1.05 : v % 11 === 7 ? 0.72 + hashAt(v, 3) * 0.08 : 0.91 + hashAt(v, 41) * 0.15, phone: v > 0 && v < CIVILIANS && v % 5 === 3 }));
const PLAYER_KIND = 0;
// everyone but the police is one of the lifelike models; you wear the tailored dark suit (avatar 6) for London weather
if (folk) { const hero = Math.min(6, folk.count - 1), others = Array.from({ length: folk.count }, (_, i) => i).filter(i => i !== hero);
  PEOPLE.forEach((p, v) => { if (v >= CIVILIANS) return; p.real = v === 0 ? hero : others[(v - 1) % others.length]; p.tall = v === 0 ? 1 : 0.95 + hashAt(v, 41) * 0.09; }); }
function makePerson(kind) {
  if (PEOPLE[kind].real !== undefined) { const g = folk.make(PEOPLE[kind].real, PEOPLE[kind].tall); scene.add(g); folk.animate(g, 0, 0.001); return g; }
  const P = PEOPLE[kind], bones = JOINTS.map(() => new THREE.Bone()), by = {};
  JOINTS.forEach(([n, parent, x, y, z], i) => { const q = parent < 0 ? [0, 0, 0] : JOINTS[parent].slice(2); bones[i].position.set(x - q[0], y - q[1], z - q[2]); by[n] = bones[i]; if (parent >= 0) bones[parent].add(bones[i]); });
  const mesh = new THREE.SkinnedMesh(P.geo, personMat); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.add(bones[0]); mesh.updateMatrixWorld(true); mesh.bind(new THREE.Skeleton(bones));
  const inner = new THREE.Group(); inner.add(mesh); inner.scale.setScalar(P.tall);
  const g = new THREE.Group(); g.add(inner); g.userData = { by, phase: rand() * TAU, blend: 0, run: 0, idle: rand() * 10, tall: P.tall, swing: 0.75 + rand() * 0.5, lean: (rand() - 0.4) * 0.07, phone: P.phone }; scene.add(g); animPerson(g, 0, 0.001, false); return g;
}
function animPerson(m, speed, dt, far) {
  const u = m.userData; if (far) return; if (u.swim) {
    u.phase += dt * (2.4 + speed * 1.3); const s = Math.sin(u.phase), c = Math.cos(u.phase);
    if (u.real) { folk.animate(m, speed * 0.55, dt); return; }
    u.blend = 1; u.run = 0; const b = u.by; b.legL.rotation.x = s * 0.38; b.legR.rotation.x = -s * 0.38; b.shinL.rotation.x = Math.max(0, c) * 0.4; b.shinR.rotation.x = Math.max(0, -c) * 0.4;
    b.armL.rotation.set(-1.15 - s * 0.85, 0, 0.3); b.armR.rotation.set(-1.15 + s * 0.85, 0, -0.3);
    b.foreL.rotation.x = -0.35 + Math.max(0, -s) * 0.45; b.foreR.rotation.x = -0.35 + Math.max(0, s) * 0.45;
    b.hips.position.y = 0.95; b.hips.rotation.set(0, 0, 0); b.chest.rotation.set(-0.08, -s * 0.06, 0); b.head.rotation.set(-0.5, 0, 0); return;
  }
  if (u.real) { folk.animate(m, speed, dt); return; } const k = Math.min(1, dt * 8);
  u.blend += ((speed > 0.2 ? 1 : 0) - u.blend) * k; u.run += (clamp((speed - 2.4) / 2.5, 0, 1) - u.run) * k; u.idle += dt;
  u.phase += dt * (speed > 0.2 ? speed * TAU / ((1.55 + u.run * 1.1) * u.tall) : 0);   // stride matched to ground speed, so feet don't skate
  const b = u.by, w = u.blend, r = u.run, p = u.phase, s = Math.sin(p), c = Math.cos(p), amp = w * (0.48 + r * 0.42), breathe = Math.sin(u.idle * 1.7) * 0.012;
  b.legL.rotation.x = -s * amp; b.legR.rotation.x = s * amp;
  b.shinL.rotation.x = w * (0.08 + Math.max(0, c) * (0.75 + r * 0.9)); b.shinR.rotation.x = w * (0.08 + Math.max(0, -c) * (0.75 + r * 0.9));
  b.armL.rotation.set(s * amp * 0.8 * u.swing, 0, 0.05); b.armR.rotation.set(-s * amp * 0.8 * u.swing, 0, -0.05);
  b.foreL.rotation.x = -(0.14 + w * 0.15 + r * 1.15 + Math.max(0, -s) * w * 0.3); b.foreR.rotation.x = -(0.14 + w * 0.15 + r * 1.15 + Math.max(0, s) * w * 0.3);
  b.hips.position.y = 0.95 + w * (Math.abs(c) * (0.028 + r * 0.045) - 0.025); b.hips.rotation.y = s * w * 0.08;
  b.chest.rotation.set(r * 0.22 + u.lean + breathe, -s * w * 0.11, 0); b.head.rotation.set(-r * 0.14, (1 - w) * Math.sin(u.idle * 0.45) * 0.35, 0);
  b.hips.rotation.z = c * w * 0.035; b.chest.rotation.z = -c * w * 0.025;
  if (u.phone && r < 0.1) { b.armR.rotation.set(-0.35, 0, 0.12); b.foreR.rotation.x = -1.35; b.head.rotation.set(0.36, 0, 0); }
  if (u.act) { const k = Math.sin(PI * Math.min(1, u.act.t / u.act.len)); b.armR.rotation.set(-1.55 * k, 0, -0.08); b.foreR.rotation.x = -1.6 * (1 - k) - 0.08; }
}

// people who stay put (on benches, at cafe tables, waiting for the bus) are frozen into one pose and merged by block
const POSES = {
  sit: b => { b.hips.position.y = 0.64; for (const [l, s] of [[b.legL, b.shinL], [b.legR, b.shinR]]) { l.rotation.x = -1.36; s.rotation.x = 1.36; } for (const [a, f, e] of [[b.armL, b.foreL, 1], [b.armR, b.foreR, -1]]) { a.rotation.set(-0.32, 0, e * 0.05); f.rotation.x = -0.95; } b.chest.rotation.x = -0.07; b.head.rotation.y = 0.25; },
  sip: b => { POSES.sit(b); b.armR.rotation.set(-0.75, 0, 0.25); b.foreR.rotation.x = -1.85; b.head.rotation.set(0.08, -0.4, 0); },
  wait: b => { b.armL.rotation.set(0.04, 0, 0.07); b.armR.rotation.set(0.02, 0, -0.07); b.foreL.rotation.x = b.foreR.rotation.x = -0.16; b.legL.rotation.z = 0.045; b.legR.rotation.z = -0.045; b.head.rotation.y = 0.5; b.hips.rotation.y = 0.12; },
  look: b => { POSES.wait(b); b.armR.rotation.set(-0.38, 0, 0.14); b.foreR.rotation.x = -1.35; b.head.rotation.set(0.4, 0, 0); },
  behind: b => { b.armL.rotation.set(0.3, 0, -0.12); b.armR.rotation.set(0.3, 0, 0.12); b.foreL.rotation.x = b.foreR.rotation.x = -0.35; b.legL.rotation.z = 0.07; b.legR.rotation.z = -0.07; }
};
const poseCache = new Map();
function posed(v, pose) {
  const key = v + pose; let out = poseCache.get(key); if (out) return out;
  const m = makePerson(v); scene.remove(m); m.position.set(0, 0, 0); const mesh = m.children[0].children[0], u = m.userData;
  for (const bone of Object.values(u.by)) bone.rotation.set(0, 0, 0); u.by.hips.position.y = 0.95; POSES[pose](u.by); m.updateMatrixWorld(true); mesh.skeleton.update();
  const g = PEOPLE[v].geo, P = g.attributes.position, Nn = g.attributes.normal, n = P.count, op = new Float32Array(n * 3), on = new Float32Array(n * 3), a = new THREE.Vector3(), c = new THREE.Vector3(), nrm = new THREE.Vector3();
  for (let i = 0; i < n; i++) { a.fromBufferAttribute(P, i); nrm.fromBufferAttribute(Nn, i); c.copy(a).addScaledVector(nrm, 0.01); mesh.applyBoneTransform(i, a); mesh.applyBoneTransform(i, c); c.sub(a).normalize(); a.multiplyScalar(PEOPLE[v].tall); op.set([a.x, a.y, a.z], i * 3); on.set([c.x, c.y, c.z], i * 3); }
  out = { p: op, n: on, c: g.attributes.color.array, count: n }; poseCache.set(key, out); return out;
}
const standing = new Set();
function* crowdGen(list) {   // list of [x, y, z, heading, variant, pose]
  if (!list.length) return [];
  for (const [x, , z, , , pose] of list) if (pose !== 'sit' && pose !== 'sip') { const k = x.toFixed(1) + ',' + z.toFixed(1); if (!standing.has(k)) { standing.add(k); gAdd(standGrid, x - 0.8, z - 0.8, x + 0.8, z + 0.8, [x, z]); } }
  const real = list.filter(q => PEOPLE[q[4]].real !== undefined).map(([x, y, z, h, v, pose]) => { const m = folk.place(PEOPLE[v].real, pose, x, y, z, h, PEOPLE[v].tall); scene.add(m); return m; });
  list = list.filter(q => PEOPLE[q[4]].real === undefined); if (!list.length) return real;
  let total = 0; const parts = [];
  for (const q of list) { const g = posed(q[4], q[5]); total += g.count; parts.push(g); yield; }
  const P = new Float32Array(total * 3), N = new Float32Array(total * 3), C = new Float32Array(total * 3); let o = 0;
  list.forEach(([x, y, z, h], k) => { const g = parts[k], s = Math.sin(h), c = Math.cos(h); for (let i = 0; i < g.count * 3; i += 3) { P[o + i] = x + g.p[i] * c + g.p[i + 2] * s; P[o + i + 1] = y + g.p[i + 1]; P[o + i + 2] = z - g.p[i] * s + g.p[i + 2] * c; N[o + i] = g.n[i] * c + g.n[i + 2] * s; N[o + i + 1] = g.n[i + 1]; N[o + i + 2] = -g.n[i] * s + g.n[i + 2] * c; } C.set(g.c, o); o += g.count * 3; });
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3)); geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
  const mesh = new THREE.Mesh(geo, personMat); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); return [mesh, ...real];
}
function crowd(list) { const it = crowdGen(list); let r; do { r = it.next(); } while (!r.done); return r.value; }
// a stock of different people for each pose (a limited set keeps the cache small)
const sitter = h => [((h * 977 | 0) % 14 + 1) % 7 ? (h * 977 | 0) % 14 + 1 : 15, h * 31 % 1 < 0.35 ? 'sip' : 'sit'], stander = h => [(h * 613 | 0) % 18 + 12, h * 47 % 1 < 0.35 ? 'look' : 'wait'];
{ const X = data.x || {};
  const facing = (x, z) => { let best = null, bd = 1e9; for (const s of gGet(rGrid, x, z)) { if (s[4] < 5) continue; const q = closestOnSeg(s[0], s[1], s[2], s[3], x, z), d = Math.hypot(q[0] - x, q[1] - z); if (d < bd) { bd = d; best = q; } } const h = best ? Math.atan2(best[0] - x, best[1] - z) : 0; return buildingAt(x + Math.sin(h) * 1.8, z + Math.cos(h) * 1.8) ? h + PI : h; };
  const open = ([x, z]) => !buildingAt(x, z) && !inWaterRaw(x, z);
  for (const c of cellMap((X.bench || []).filter(open).filter(q => hashAt(q[0] * 0.7, q[1]) < 0.42), q => q, 70)) addLazy(c.x, c.z, 35, 85, () => { const list = [];
    for (const [x, z] of c.list) { const h = facing(x, z), r = hashAt(x, z), y = groundAt(x, z); for (const [side, k] of r < 0.35 ? [[-0.45, r], [0.45, 1 - r]] : [[r < 0.68 ? -0.42 : 0.42, r]]) list.push([x + Math.cos(h) * side, y, z - Math.sin(h) * side, h, ...sitter(k * 0.93 + 0.03)]); }
    return crowd(list); });
  for (const c of cellMap((X.bus || []).filter(open).filter(q => hashAt(q[1], q[0] * 1.3) < 0.55), q => q, 80)) addLazy(c.x, c.z, 40, 90, () => { const list = [];
    for (const [x, z] of c.list) { const h = facing(x, z), n = 2 + (hashAt(x, z) * 3 | 0); for (let i = 0; i < n; i++) { const r = hashAt(x + i * 7.1, z - i * 3.3), side = (i - (n - 1) / 2) * 0.95 + (r - 0.5) * 0.4, back = 0.35 + hashAt(z + i, x) * 0.7, px = x + Math.cos(h) * side - Math.sin(h) * back, pz = z - Math.sin(h) * side - Math.cos(h) * back; if (!open([px, pz]) || onRoad(px, pz, 0.2)) continue; list.push([px, groundAt(px, pz), pz, h + (r - 0.5) * 1.6, ...stander(r)]); } }
    return crowd(list); });
  // officers on the door at Downing Street
  addLazy(299, -208, 12, 160, null);
  lazy[lazy.length - 1].gen = () => crowdGen([[300.1, hAt(300.1, -214.4), -214.4, PI / 2, POLICE[0], 'behind'], [300.1, hAt(300.1, -202.2), -202.2, PI / 2 + 0.25, POLICE[1], 'wait'], [230.9, hAt(230.9, -220.6), -220.6, 0.15, POLICE[1], 'behind']]);
}

await breathe(93, 'Parking cars');
// ---------- parked cars along side streets, and boats on the Thames ----------
(function parkedCars() {
  const types = ['sedan', 'hatchback-sports', 'suv', 'suv-luxury', 'sedan-sports', 'taxi', 'taxi', ...(motors ? ['compact', 'compact', 'hatchback-sports', 'sedan', 'wagon', 'minivan'] : [])], spots = [];
  // Kerbside parked London vehicles across normal streets AND wide arterials (leaving bus lanes clear)
  for (const r of roads) { if (r.w < 7 || r.w > 16 || r.br || (r.busSides && r.busSides.length)) continue; const p = r.p;
    for (let i = 0; i < p.length - 1; i++) { const a = p[i], c = p[i + 1], l = Math.hypot(c[0] - a[0], c[1] - a[1]); if (l < 16) continue; const dx = (c[0] - a[0]) / l, dz = (c[1] - a[1]) / l, side = hashAt(a[0], c[1]) < 0.5 ? 1 : -1;
      for (let s = 10; s < l - 10; s += 6.6) { if (hashAt(a[0] + s, a[1]) > 0.44) continue; const o = r.w / 2 - 1.05, x = a[0] + dx * s - dz * o * side, z = a[1] + dz * s + dx * o * side; if (buildingAt(x, z) || inWaterRaw(x, z) || gGet(rGrid, x, z).some(q => q[4] !== r.w && Math.hypot(closestOnSeg(q[0], q[1], q[2], q[3], x, z)[0] - x, closestOnSeg(q[0], q[1], q[2], q[3], x, z)[1] - z) < q[4] / 2 + 1.5)) continue;
        const face = r.ow || -side; spots.push([x, z, Math.atan2(dx * face, dz * face), types[(hashAt(s, a[1]) * types.length) | 0]]); gAdd(tGrid, x - 2, z - 2, x + 2, z + 2, [x - dx * 1.1, z - dz * 1.1, 0.95]); gAdd(tGrid, x - 2, z - 2, x + 2, z + 2, [x + dx * 1.1, z + dz * 1.1, 0.95]); } } }
  const dm = new THREE.Object3D(), kindOf = q => { const t = q[3]; return t === 'taxi' || t === 'van' ? t : t + '|' + CAR_COLOURS[(hashAt(q[0] * 1.7, q[1] * 2.3) * 6) | 0]; };
  const parts = {}, partsOf = key => { if (parts[key]) return parts[key]; const [t, colour] = key.split('|'), P = carProto(t, colour); P.wrap.updateMatrixWorld(true); const byMat = new Map();
    P.wrap.traverse(o => { if (!o.isMesh) return; const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); g.applyMatrix4(o.matrixWorld); let e = byMat.get(o.material); if (!e) byMat.set(o.material, e = { mat: o.material, p: [], n: [], u: [], c: [] }); const A = g.attributes; for (const [k, a] of [['p', A.position], ['n', A.normal], ['u', A.uv], ['c', A.color]]) if (a) for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) e[k].push(a.getComponent(i, j)); g.dispose(); });
    return parts[key] = [...byMat.values()].map(e => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(e.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(e.n, 3)); if (e.u.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(e.u, 2)); if (e.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(e.c, 3)); return [g, e.mat]; }); };
  for (const c of cellMap(spots, s => s, 120)) { addLazy(c.x, c.z, 60, 105, () => { const groups = new Map(), out = []; for (const q of c.list) { const k = kindOf(q); let a = groups.get(k); if (!a) groups.set(k, a = []); a.push(q); }
    for (const [key, list] of groups) for (const [geo, mat] of partsOf(key)) { const im = new THREE.InstancedMesh(geo, mat, list.length); list.forEach(([x, z, h], i) => { dm.position.set(x, hAt(x, z) + 0.03, z); dm.rotation.set(0, h, 0); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); }); im.castShadow = im.receiveShadow = true; im.userData.shared = true; im.computeBoundingSphere(); scene.add(im); out.push(im); }
    return out; }); lazy[lazy.length - 1].kind = 'parked'; }
})();
const boats = [];
(function riverBoats() {
  const river = waters.filter(w => w.y === data.th); if (!river.length) return;
  const wide = (x, z, m) => inWaterRaw(x, z) && [[m, 0], [-m, 0], [0, m], [0, -m]].every(([a, b]) => inWaterRaw(x + a, z + b)) && deckAt(x, z, 9) === null;
  const foam = (() => { const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d');
    for (let i = 0; i < 1500; i++) { const u = Math.random(), x = u * 256, spread = (1 - u) * 56 + 6, side = Math.random() < 0.72 ? (Math.random() < 0.5 ? -1 : 1) * (spread - Math.random() * 7) : (Math.random() - 0.5) * 16; g.fillStyle = 'rgba(240,250,252,' + (u * u * (0.2 + Math.random() * 0.5)) + ')'; g.beginPath(); g.ellipse(x, 64 + side, 2 + Math.random() * 6, 0.8 + Math.random() * 2, 0, 0, TAU); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const wakeMat = new THREE.MeshBasicMaterial({ map: foam, transparent: true, opacity: 0.8, depthWrite: false });
  const wake = (g, L, W) => { const w = new THREE.Mesh(new THREE.PlaneGeometry(L * 2.4, W * 3), wakeMat); w.rotation.x = -PI / 2; w.position.set(-L * 1.6, 0.07, 0); w.renderOrder = 2; g.add(w); g.userData.wake = w; };
  const teakTex = canvasTex(256, (g, S) => { g.fillStyle = '#6f5943'; g.fillRect(0, 0, S, S); for (let y = 0; y < S; y += 16) { g.fillStyle = y % 32 ? '#68523d' : '#745e47'; g.fillRect(0, y + 1, S, 14); g.fillStyle = '#362c22'; g.fillRect(0, y, S, 1.5); } speckle(g, S, 2200, 0.08); }, 3);
  const hullGrain = canvasTex(256, (g, S) => { g.fillStyle = '#f2f1ec'; g.fillRect(0, 0, S, S); for (let i = 0; i < 60; i++) { const y = rand() * S; g.fillStyle = `rgba(40,46,52,${0.03 + rand() * 0.04})`; g.fillRect(0, y, S, 1 + rand() * 4); } speckle(g, S, 2400, 0.05); }, 2);
  const mats = { red: std(0x6e2426, { map: hullGrain, roughness: 0.50 }), navy: std(0x1e3148, { map: hullGrain, roughness: 0.46 }), white: std(0xdcdad2, { map: hullGrain, roughness: 0.44 }), green: std(0x274034, { map: hullGrain, roughness: 0.54 }), black: std(0x16191d, { map: hullGrain, roughness: 0.48 }), glass: std(0x1a2c38, { roughness: 0.07, metalness: 0.78 }), deck: std(0xffffff, { map: teakTex, roughness: 0.84 }), orange: std(0xc44f1c, { roughness: 0.48 }), yellow: std(0xb9922c, { roughness: 0.55 }), rust: std(0x644032, { map: hullGrain, roughness: 0.9 }), grey: std(0x6e757b, { map: hullGrain, roughness: 0.56 }), teal: std(0x1f5360, { roughness: 0.5 }), navR: new THREE.MeshBasicMaterial({ color: 0xff2b20 }), navG: new THREE.MeshBasicMaterial({ color: 0x20d658 }), navW: new THREE.MeshBasicMaterial({ color: 0xfff3d0 }) };
  const hull = (L, W, H, mat, g, y = -0.35, bow = 0.28) => add(g, new THREE.ExtrudeGeometry(new THREE.Shape([[-L / 2, -W / 2], [L * (0.5 - bow), -W / 2], [L / 2, 0], [L * (0.5 - bow), W / 2], [-L / 2, W / 2]].map(q => new THREE.Vector2(...q))), { depth: H, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2 }).rotateX(-PI / 2), mat, 0, y, 0);
  const profile = (pts, D, mat, g, x = 0, y = 0, z = 0, bv = 0.07) => add(g, new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(q => new THREE.Vector2(...q))), { depth: D, bevelEnabled: bv > 0, bevelThickness: bv, bevelSize: bv, bevelSegments: 2 }), mat, x, y, z - D / 2);
  const box = (g, w, h, d, mat, x, y, z) => add(g, new THREE.BoxGeometry(w, h, d), mat, x, y, z);
  const kinds = {
    cruiser(g, i) { const L = 30, W = 7.2, c = [mats.navy, mats.red, mats.black][i % 3];
      hull(L, W, 1.55, c, g); hull(L * 1.003, W + 0.06, 0.16, mats.white, g, 0.92);
      hull(L * 0.94, W - 0.55, 0.08, mats.deck, g, 1.24);
      profile([[-12.2, 0], [7.6, 0], [6.4, 1.72], [-11.5, 1.72]], W - 1.25, mats.glass, g, 0, 1.32, 0, 0.05);
      profile([[-12.5, 0], [7.9, 0], [7.4, 0.36], [-12.2, 0.36]], W - 1.1, mats.white, g, 0, 1.25, 0, 0.04);
      for (let x = -10.8; x <= 6.2; x += 2.1) for (const e of [-1, 1]) box(g, 0.12, 1.45, 0.1, mats.white, x, 2.22, e * (W - 1.18) / 2);
      profile([[-12.3, 0], [7.6, 0], [6.9, 0.24], [-12.0, 0.24]], W - 0.65, mats.white, g, 0, 2.98, 0, 0.06);
      profile([[3.2, 0], [7.2, 0], [6.3, 1.42], [3.2, 1.42]], 3.6, mats.white, g, 0, 3.16, 0, 0.06);
      profile([[3.9, 0], [7.28, 0], [6.75, 0.72], [3.9, 0.72]], 3.74, mats.glass, g, 0, 3.72, 0, 0.03);
      for (const e of [-1, 1]) { box(g, 15.0, 0.06, 0.06, mats.grey, -4.5, 4.02, e * (W / 2 - 0.55)); for (let x = -11.8; x <= 3.0; x += 1.85) box(g, 0.05, 0.9, 0.05, mats.grey, x, 3.56, e * (W / 2 - 0.55)); }
      // Slatted upper-deck timber benches so sightseeing passengers sit naturally instead of floating capsules
      for (const bz of [-1.85, -0.55, 0.55, 1.85]) { box(g, 13.6, 0.14, 0.48, mats.deck, -4.2, 3.30, bz); box(g, 13.6, 0.28, 0.08, mats.deck, -4.2, 3.52, bz + (bz < 0 ? -0.2 : 0.2)); }
      const coats = [mats.navy, mats.black, mats.green, mats.red, mats.grey];
      for (let x = -10.5; x < 2.2; x += 1.65) for (const z of [-1.85, 0.55, 1.85]) if (hashAt(x + i, z) < 0.36) { const ct = coats[(hashAt(z, x) * coats.length) | 0];
        box(g, 0.42, 0.52, 0.28, ct, x, 3.64, z); box(g, 0.34, 0.16, 0.42, mats.black, x + 0.12, 3.44, z);
        box(g, 0.48, 0.16, 0.18, ct, x, 3.76, z); add(g, new THREE.SphereGeometry(0.13, 8, 6), std(0xd8b293, { roughness: 0.8 }), x, 4.04, z, false); }
      box(g, 0.08, 2.4, 0.08, mats.white, -L / 2 + 0.8, 2.35, 0); box(g, 0.95, 0.55, 0.04, mats.red, -L / 2 + 1.3, 3.1, 0);
      add(g, new THREE.SphereGeometry(0.11, 6, 4), mats.navW, 5.0, 5.35, 0, false);
      box(g, 0.09, 0.75, 0.09, mats.white, 5.0, 4.95, 0); wake(g, L, W); },
    barge(g, i) { const L = 34, W = 8; hull(L, W, 1.7, i & 1 ? mats.rust : mats.black, g, -0.8, 0.12); box(g, L * 0.66, 0.25, W - 1.4, mats.grey, 0, 1, 0); const cc = [mats.rust, mats.green, mats.navy, mats.grey]; for (let k = 0; k < 4; k++) box(g, 4.6, 2, W - 2, cc[(k + i) % 4], -8 + k * 5.2, 2.1, 0); box(g, 3.2, 2.6, 4, mats.white, -L / 2 + 3, 2.2, 0); box(g, 3.25, 0.8, 4.05, mats.glass, -L / 2 + 3, 2.8, 0); wake(g, L * 0.6, W); },
    clipper(g) { const L = 27, W = 8.2;
      // Sleek Uber Boat by Thames Clippers wave-piercing twin-hull catamaran
      for (const e of [-1, 1]) {
        profile([[-L / 2, -0.25], [L * 0.42, -0.25], [L * 0.52, 0.55], [L * 0.43, 1.35], [-L / 2 + 0.6, 1.2]], 1.85, mats.navy, g, 0, -0.25, e * 2.85, 0.12);
        profile([[-L / 2 + 0.2, 0.15], [L * 0.45, 0.15], [L * 0.49, 0.42], [-L / 2 + 0.2, 0.38]], 1.98, mats.white, g, 0, -0.1, e * 2.85, 0.03);
        box(g, L * 0.86, 0.14, 0.14, mats.black, -0.4, 1.08, e * 3.85);
      }
      // Bridging main deck & aft open boarding terrace
      profile([[-L / 2 + 0.4, 0], [L * 0.42, 0], [L * 0.38, 0.48], [-L / 2 + 0.6, 0.48]], W - 0.55, mats.white, g, 0, 1.0, 0, 0.08);
      box(g, 3.2, 0.08, W - 1.3, mats.grey, -L / 2 + 2.1, 1.5, 0);
      // Tapered raked saloon cabin with wraparound tinted glazing & angled mullions
      profile([[-9.6, 0], [9.2, 0], [7.2, 1.68], [-8.8, 1.68]], W - 0.9, mats.glass, g, 0, 1.48, 0, 0.06);
      profile([[-9.9, 0], [9.8, 0], [9.1, 0.42], [-9.7, 0.42]], W - 0.7, mats.white, g, 0, 1.38, 0, 0.04);
      // Thames Clippers orange & teal hull accent stripes
      profile([[-9.7, 0], [9.35, 0], [9.0, 0.22], [-9.6, 0.22]], W - 0.62, mats.orange, g, 0, 1.52, 0, 0.02);
      profile([[-9.2, 0], [8.1, 0], [7.8, 0.14], [-9.1, 0.14]], W - 0.66, mats.teal, g, 0, 1.32, 0, 0.02);
      for (let x = -7.8; x <= 6.2; x += 2.3) for (const e of [-1, 1]) { const m = box(g, 0.14, 1.65, 0.1, mats.black, x, 2.32, e * (W - 0.84) / 2); m.rotation.z = x > 3 ? 0.26 : 0.06; }
      // Overhanging chamfered roof
      profile([[-9.2, 0], [7.9, 0], [6.8, 0.3], [-8.9, 0.3]], W - 0.5, mats.white, g, 0, 3.12, 0, 0.08);
      // Raked forward wheelhouse pod + radar mast + port/starboard/masthead nav lights
      profile([[1.6, 0], [6.3, 0], [4.9, 1.08], [1.9, 1.08]], 3.35, mats.white, g, 0, 3.4, 0, 0.07);
      profile([[2.4, 0], [6.2, 0], [5.15, 0.62], [2.4, 0.62]], 3.54, mats.glass, g, 0, 3.72, 0, 0.03);
      box(g, 0.12, 1.35, 0.12, mats.white, 3.2, 5.1, 0);
      add(g, new THREE.CylinderGeometry(0.42, 0.42, 0.18, 12), mats.white, 3.2, 5.78, 0, false);
      add(g, new THREE.SphereGeometry(0.11, 6, 4), mats.navW, 3.2, 6.02, 0, false);
      add(g, new THREE.SphereGeometry(0.1, 6, 4), mats.navR, 4.9, 4.18, -1.85, false);
      add(g, new THREE.SphereGeometry(0.1, 6, 4), mats.navG, 4.9, 4.18, 1.85, false);
      for (const e of [-1, 1]) { box(g, 3.0, 0.06, 0.06, mats.grey, -L / 2 + 2.0, 2.38, e * (W / 2 - 0.55)); for (const rx of [-L / 2 + 0.6, -L / 2 + 2.0, -L / 2 + 3.4]) box(g, 0.05, 0.9, 0.05, mats.grey, rx, 1.94, e * (W / 2 - 0.55)); }
      wake(g, L, W); },
    rib(g) { const L = 8, W = 2.8; hull(L, W, 0.55, mats.black, g, -0.15, 0.36); for (const e of [-1, 1]) add(g, new THREE.CapsuleGeometry(0.33, L * 0.66, 4, 10).rotateZ(PI / 2), mats.yellow, -0.9, 0.5, e * 1.12); box(g, 1, 0.75, 0.8, mats.grey, 0.4, 0.78, 0); for (let k = 0; k < 6; k++) { const x = -2.6 + (k >> 1) * 1.05, z = k & 1 ? 0.4 : -0.4; box(g, 0.34, 0.62, 0.42, mats.orange, x, 0.9, z); add(g, new THREE.SphereGeometry(0.16, 8, 6), mats.black, x, 1.38, z, false); } wake(g, L * 2.2, W * 1.4); },
    launch(g, i) { const L = 14.5, W = 4.1, c = [mats.navy, mats.red, mats.green][i % 3];
      hull(L, W, 1.1, c, g); hull(L * 1.004, W + 0.08, 0.14, mats.orange, g, 0.7);
      profile([[-4.2, 0], [3.6, 0], [2.4, 1.32], [-4.0, 1.32]], W - 1.0, mats.white, g, 0, 0.82, 0, 0.06);
      profile([[-3.8, 0], [3.25, 0], [2.35, 0.62], [-3.6, 0.62]], W - 0.80, mats.glass, g, 0, 1.4, 0, 0.03);
      profile([[-4.2, 0], [2.7, 0], [2.3, 0.16], [-4.0, 0.16]], W - 0.8, mats.grey, g, 0, 2.12, 0, 0.04);
      box(g, 0.07, 0.95, 0.07, mats.white, 1.6, 2.68, 0);
      add(g, new THREE.SphereGeometry(0.08, 6, 4), mats.navW, 1.6, 3.22, 0, false); wake(g, L, W); }
  };
  const SPEED = { cruiser: 3.6, barge: 2.2, clipper: 8.5, rib: 14, launch: 4.5 }, ORDER = ['cruiser', 'clipper', 'launch', 'barge', 'rib', 'cruiser', 'launch', 'clipper'];
  const make = (kind, i) => { const g = new THREE.Group(); kinds[kind](g, i); scene.add(g); return g; };
  let tries = 0;
  while (boats.length < (PHONE ? 10 : 34) && tries++ < 60000) { const x = (rand() - .5) * 2 * WORLD, z = (rand() - .5) * 2 * WORLD; if (!wide(x, z, 30) || boats.some(q => Math.hypot(q.x - x, q.z - z) < 150)) continue;
    // head along whichever direction has the longest clear run of water
    let h = 0, run = 0; for (let k = 0; k < 24; k++) { const a = k / 24 * TAU; let d = 10; while (d < 600 && wide(x + Math.cos(a) * d, z - Math.sin(a) * d, 12)) d += 15; if (d > run) { run = d; h = a; } }
    const i = boats.length, kind = ORDER[i % ORDER.length], still = i % 7 === 6; boats.push({ x, z, h, v: still ? 0 : SPEED[kind] * (0.85 + rand() * 0.3), m: make(kind, i), wide, kind }); }
  // piers: a floating pontoon with a shelter, a gangway up to the embankment and a boat alongside
  const piers = [];
  for (const w of river) for (let i = 0; i < w.p.length; i++) { const A = w.p[i], B = w.p[(i + 1) % w.p.length], L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < 30 || Math.abs(A[0]) > WORLD - 80 || Math.abs(A[1]) > WORLD - 80) continue;
    const tx = (B[0] - A[0]) / L, tz = (B[1] - A[1]) / L, mx = (A[0] + B[0]) / 2, mz = (A[1] + B[1]) / 2; let nx = tz, nz = -tx; if (!inWaterRaw(mx + nx * 3, mz + nz * 3)) { nx = -nx; nz = -nz; }
    const x = mx + nx * 8, z = mz + nz * 8; if (!wide(x, z, 4) || !wide(mx + nx * 22, mz + nz * 22, 5) || inWaterRaw(mx - nx * 6, mz - nz * 6) || deckAt(x, z, 30) !== null || piers.some(q => Math.hypot(q.x - x, q.z - z) < 420)) continue; piers.push({ x, z, tx, tz, nx, nz, mx, mz }); }
  piers.forEach((q, i) => { const D = soupBuilder(), y = data.th + 0.45, top = hAt(q.mx - q.nx * 2, q.mz - q.nz * 2) + 0.1;
    const put = (u, out, dy, w, h, d, hex) => D.box(q.x + q.tx * u + q.nx * out, y + dy, q.z + q.tz * u + q.nz * out, q.tx, q.tz, q.nx, q.nz, w, h, d, hex, true);
    put(0, 0, -0.2, 26, 1, 6.5, '#3d4246'); put(0, 0, 0.33, 25.6, 0.08, 6.1, '#8a8f92'); put(-4, -0.6, 1.7, 9, 2.6, 3.4, '#e9e6dc'); put(-4, -0.6, 1.9, 9.05, 1.1, 3.45, '#34505e'); put(-4, -0.6, 3.15, 10, 0.25, 4.4, '#1f3a5f'); put(-4, 1.2, 3.55, 5, 0.6, 0.1, '#c8102e');
    for (let u = -12.6; u <= 12.7; u += 1.8) { put(u, 3.05, 0.9, 0.08, 1.1, 0.08, '#e4e6e8'); if (u < -10 || u > 1) put(u, -3.05, 0.9, 0.08, 1.1, 0.08, '#e4e6e8'); } put(0, 3.05, 1.45, 25.6, 0.07, 0.07, '#e4e6e8');
    for (let u = -12; u <= 12; u += 4) { put(u, 3.35, 0.05, 0.7, 0.55, 0.28, '#17191c'); } for (const u of [-12.5, 12.5]) { const x = q.x + q.tx * u, z = q.z + q.tz * u; D.box(x, data.th + 1.2, z, q.tx, q.tz, q.nx, q.nz, 0.55, 6, 0.55, '#7a4a36', true); }
    const A = [q.x + q.tx * 7 - q.nx * 3, y + 0.42, q.z + q.tz * 7 - q.nz * 3], B = [q.mx + q.tx * 7 - q.nx * 1, top, q.mz + q.tz * 7 - q.nz * 1], V = (P, s, dy) => [P[0] + q.tx * s, P[1] + dy, P[2] + q.tz * s];
    D.quad(V(A, -1, 0), V(A, 1, 0), V(B, 1, 0), V(B, -1, 0), '#6f757a'); for (const s of [-1, 1]) { D.quad(V(A, s, 0.95), V(A, s, 1.06), V(B, s, 1.06), V(B, s, 0.95), '#e4e6e8'); for (let t = 0; t <= 1.001; t += 0.2) D.box(A[0] + (B[0] - A[0]) * t + q.tx * s, A[1] + (B[1] - A[1]) * t + 0.5, A[2] + (B[2] - A[2]) * t + q.tz * s, q.tx, q.tz, q.nx, q.nz, 0.07, 1, 0.07, '#e4e6e8', true); }
    const m = D.mesh(decorMat); m.castShadow = m.receiveShadow = true; scene.add(m); culls.push({ o: m, x: q.x, z: q.z, range: 650 });
    const kind = i % 2 ? 'launch' : 'clipper', bx = q.x + q.nx * 8.6, bz = q.z + q.nz * 8.6; if (wide(bx, bz, 3)) boats.push({ x: bx, z: bz, h: Math.atan2(-q.tz, q.tx), v: 0, m: make(kind, i), wide, kind }); });
})();
function moveBoats(dt, t) {
  for (const b of boats) { const near = Math.hypot(b.x - camera.position.x, b.z - camera.position.z) < 1500; b.m.visible = near; if (!near) continue;
    if (b.v) { const fx = Math.cos(b.h), fz = -Math.sin(b.h); if (!b.wide(b.x + fx * 32, b.z + fz * 32, 8)) { let ok = false; for (const da of [0.12, -0.12, 0.3, -0.3, 0.6, -0.6, 1.1, -1.1]) if (b.wide(b.x + Math.cos(b.h + da) * 32, b.z - Math.sin(b.h + da) * 32, 8)) { b.h += da * Math.min(1, dt * 3); ok = true; break; } if (!ok) b.h += PI; }
      b.x += Math.cos(b.h) * b.v * dt; b.z -= Math.sin(b.h) * b.v * dt; }
    b.m.userData.wake.visible = b.v > 0; b.m.position.set(b.x, data.th + Math.sin(t * 1.3 + b.x) * 0.08, b.z); b.m.rotation.y = b.h; }
}

const brollyGeo = (() => { const c = new THREE.ConeGeometry(0.56, 0.24, 8, 1, true).translate(0.11, 2.0, 0.24), s = new THREE.CylinderGeometry(0.014, 0.014, 0.98, 6).translate(0.11, 1.6, 0.27); const P = [], N = []; for (const g of [c, s]) { const n = g.index ? g.toNonIndexed() : g; P.push(...n.attributes.position.array); N.push(...n.attributes.normal.array); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); return g; })();
const brollyMats = [0x17181b, 0x17181b, 0x1f3560, 0x8a1c28, 0x1f5c48, 0x17181b].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, side: THREE.DoubleSide }));
// ---------- entities ----------
const lift = (x, z) => onStreet(x, z, 0.35) ? 0.1 : 0.02;   // tarmac is laid proud of the ground; footways and the UCL quad are not
function settle(o) { o.gy = o.swim ? waterY(o.x, o.z) : groundAt(o.x, o.z, o.gy === undefined ? 99 : o.gy, o.type ? 0.12 : 0.45); return o.gy + lift(o.x, o.z); }
const ride = (o, dt) => { const y = settle(o); o.sy = o.sy === undefined || Math.abs(y - o.sy) > 1.2 ? y : o.sy + (y - o.sy) * Math.min(1, dt * 18); return o.sy; };
const cars = [], peds = []; let carIds = 0;
const player = { x: 0, z: 0, h: 0, car: null, swim: false, m: makePerson(PLAYER_KIND), spd: 0 };
function newCar(kind, forceType) { const type = forceType || (kind === 'police' ? 'police' : pickType()); const c = { id: ++carIds, kind, type, m: makeCarMesh(type), x: 0, z: 0, h: 0, vx: 0, vz: 0, spd: 0, mode: 'ai', driver: true, rail: null, tSpeed: 9 + rand() * 5, steer: 0, block: 0, ghost: 0, stuck: 0, rev: 0, sink: 0, y: 0, wheel: 0, maxV: kind === 'police' ? 40 : type === 'bus' ? 24 : 44, spawnGrace: 0, nearDetail: false }; if (type === 'bus') c.tSpeed = 6 + rand() * 2; cars.push(c); return c; }
function rejoin(c) {
  const v = netVertex(carNet, c.x, c.z); if (!v) return; const [li, i] = v, p = carNet.lines[li].p, a = p[i];
  const along = k => k >= 0 && k < p.length ? (p[k][0] - a[0]) * Math.sin(c.h) + (p[k][1] - a[1]) * Math.cos(c.h) : -1e9;
  const ow = carNet.lines[li].ow, dir = ow || (along(i + 1) >= along(i - 1) ? 1 : -1), k = p[i + dir] ? i : i - dir; if (!p[k] || !p[k + dir]) return;
  const rail = { li, i: k, dir, s: 0 }, o = railPos(carNet, rail, carNet.lines[li].w / 4, {}), len = segLen(carNet, rail);
  rail.s = clamp((c.x - p[k][0]) * o.dx + (c.z - p[k][1]) * o.dz, 0, len * 0.95); railPos(carNet, rail, carNet.lines[li].w / 4, o);
  if (Math.hypot(c.x - o.x, c.z - o.z) > 14) { c.calm = 0; if (Math.hypot(c.x - player.x, c.z - player.z) > 70) placeAiCar(c); return; }
  Object.assign(c, { rail, mode: 'ai', spd: 0, calm: 0, block: 0, ghost: 1.5, pass: null, dodge: 0, dodging: 0, ox: c.x - o.x, oz: c.z - o.z });
}
// an armed response car: the same livery with the yellow roundel on the roof, and the only police who shoot
const armedDot = new THREE.MeshBasicMaterial({ color: 0xffd400 });
function arm(c) { c.armed = true; const dot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.03, 20), armedDot); dot.position.set(0, c.m.userData.pips[0].parent.position.y - 0.035, -0.95); c.m.add(dot); note('Armed response unit on its way'); }
function removeCar(c) { scene.remove(c.m); cars.splice(cars.indexOf(c), 1); }
function aiSpawnSpot() {
  // Prefer a road out of the camera's clear view cone and beyond the detailed-car LOD, so traffic never pops in close
  // in front of the player or materialises on top of an existing vehicle.
  const px = player.x, pz = player.z, fx = Math.sin(camYaw), fz = Math.cos(camYaw);
  for (let tries = 0; tries < 45; tries++) {
    const st = spawnOnNet(carNet, player.x, player.z, 115, 235); if (!st) continue;
    const o = railPos(carNet, st, carNet.lines[st.li].w / 4, {});
    const d = Math.hypot(o.x - player.x, o.z - player.z); if (d < 125) continue;
    if (cars.some(q => Math.hypot(q.x - o.x, q.z - o.z) < 12)) continue;
    const dx = o.x - px, dz = o.z - pz, l = Math.hypot(dx, dz) || 1;
    const inFront = (dx * fx + dz * fz) / l > 0.25;
    if (inFront && clearLine(px, pz, o.x, o.z)) continue;   // visible spawn in front: try another point
    return { st, o };
  }
  return null;
}
function placeAiCar(c) { c.held = null; let spot = aiSpawnSpot(); if (c.type === 'bus') for (let t = 0; t < 8 && spot && !busRoad(carNet.lines[spot.st.li]); t++) spot = aiSpawnSpot(); if (!spot || (c.type === 'bus' && !busRoad(carNet.lines[spot.st.li]))) return false; const { st, o } = spot; st.big = c.type === 'bus'; c.rail = st; /* buses keep to the main roads */ c.mode = 'ai'; c.driver = true; c.ox = c.oz = c.dodge = c.dodging = 0; c.pass = c.who = null; c.spd = c.tSpeed; c.px = c.sy = c.q = c.pitch = undefined; c.dmg = 0; c.over = c.air = false; c.busWait = 0; c.busScan = 0; c.lastStop = null; c.spawnGrace = 3;
  c.gy = carNet.lines[st.li].br ? undefined : hAt(o.x, o.z) + 0.1; c.x = o.x; c.z = o.z; c.h = Math.atan2(o.dx, o.dz); c.vx = c.vz = 0; return true; }
function newPed() { const p = { m: makePerson(1 + ((rand() * (CIVILIANS - 1)) | 0)), x: 0, z: 0, y: 0, h: 0, mode: 'rail', rail: null, off: 0, spd: 1.2 + rand() * .5, vx: 0, vy: 0, vz: 0, t: 0, cur: 0 }; if (rand() < 0.88) { p.brolly = new THREE.Mesh(brollyGeo, brollyMats[(rand() * brollyMats.length) | 0]); p.brolly.castShadow = true; p.brolly.visible = wetU.value > 0; p.m.add(p.brolly); p.m.userData.brolly = p.brolly; } peds.push(p); return p; }
function placePed(p, minD) { const st = spawnOnNet(pedNet, player.x, player.z, minD, 92); if (!st) return false; p.hp = undefined; p.struck = p.angry = false; p.m.userData.act = null; p.rail = st; p.mode = 'rail'; p.gy = p.px = p.sy = p.q = undefined; p.ox = p.oz = 0; p.off = (rand() < .5 ? -1 : 1) * (pedNet.lines[st.li].w / 2 + 1.4); p.y = 0; p.m.rotation.set(0, 0, 0); let o = railPos(pedNet, st, p.off, {}); if (inTraffic(o.x, o.z)) { p.off = -p.off; o = railPos(pedNet, st, p.off, o); if (inTraffic(o.x, o.z)) return false; } p.x = o.x; p.z = o.z; p.m.position.set(p.x, settle(p), p.z); return true; }

const FOCUS = LM['Big Ben'] ? { x: LM['Big Ben'].x - 140, z: LM['Big Ben'].z + 8 } : null; // Parliament Square green (the OSM node of that name sits on Millbank)
const ocs = FOCUS ? { cx: FOCUS.x, cz: FOCUS.z } : null;
const SPAWN = (() => { let best = null, bd = 1e18; const ox = ocs ? ocs.cx : 0, oz = ocs ? ocs.cz : 0;
  for (const L of carNet.lines) for (let i = 0; i < L.p.length - 1; i++) { const a = L.p[i], b = L.p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 14) continue;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, d = Math.hypot(mx - ox, mz - oz); if (d < 60 || d > 220) continue; if (d < bd) { bd = d; best = { x: mx, z: mz, h: Math.atan2(b[0] - a[0], b[1] - a[1]), w: L.w }; } }
  return best || { x: 0, z: 0, h: 0, w: 7 }; })();
{ const L = carNet.lines.find(L => L.p.some((a, i) => i < L.p.length - 1 && Math.abs((a[0] + L.p[i + 1][0]) / 2 - SPAWN.x) < 0.01 && Math.abs((a[1] + L.p[i + 1][1]) / 2 - SPAWN.z) < 0.01)); if (L && L.ow < 0) SPAWN.h += PI; }
{ const spType = new URLSearchParams(location.search).get('spawn'); const c = newCar(spType === 'police' ? 'police' : 'civ', spType || undefined); c.mode = 'loose'; c.driver = false; c.x = SPAWN.x + Math.cos(SPAWN.h) * SPAWN.w / 4; c.z = SPAWN.z - Math.sin(SPAWN.h) * SPAWN.w / 4; c.h = SPAWN.h; }
SPAWN.x += Math.cos(SPAWN.h) * (SPAWN.w / 2 + 1.5); SPAWN.z -= Math.sin(SPAWN.h) * (SPAWN.w / 2 + 1.5);
player.x = SPAWN.x + Math.sin(SPAWN.h) * 9; player.z = SPAWN.z + Math.cos(SPAWN.h) * 9; collide(player, 0.4); SPAWN.x = player.x; SPAWN.z = player.z;
player.m.position.set(player.x, settle(player), player.z);
let camYaw = LM['Big Ben'] ? Math.atan2(LM['Big Ben'].x - player.x, LM['Big Ben'].z - player.z) : 0, camPitch = 0.18, lastLook = -10;
const TRAFFIC = PHONE ? 16 : 64;
for (let i = 0; i < TRAFFIC; i++) { const c = newCar('civ'); if (!placeAiCar(c)) removeCar(c); }
for (let i = 0; i < (PHONE ? 50 : 140); i++) { const p = newPed(); if (!placePed(p, 4)) p.m.visible = false; }

// ---------- named places for the location display ----------
const named = buildings.filter(b => b.n && b.h > 8 && b.p.length).map(b => { let x = 0, z = 0; for (const q of b.p) { x += q[0]; z += q[1]; } return { n: b.n, x: x / b.p.length, z: z / b.p.length }; }); if (EYE) named.push({ n: 'London Eye', x: EYE.x, z: EYE.z });

// ---------- life and weather: pigeons, gulls over the river, rain, and the sound of it ----------
const rainU = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() } };
const rainMesh = (() => { const N = PHONE ? 9500 : 20000, P = new Float32Array(N * 6), E = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) { const x = rand() * 52, y = rand() * 28, z = rand() * 52; P.set([x, y, z, x, y, z], i * 6); E[i * 2 + 1] = 1; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aEnd', new THREE.BufferAttribute(E, 1));
  const m = new THREE.LineSegments(g, new THREE.ShaderMaterial({ uniforms: Object.assign({}, rainU, lampPool), transparent: true, depthWrite: false,
    vertexShader: LAMP_DECL + 'uniform float uTime; uniform vec3 uCam; attribute float aEnd; varying float vA; varying vec3 vCol; void main(){ vec3 p = position; float speed = 22.0 + fract(position.x * 7.13) * 8.0; p.y = mod(position.y - uTime * speed, 28.0) - 10.0 + uCam.y; p.x = mod(position.x - uCam.x, 52.0) - 26.0 + uCam.x; p.z = mod(position.z - uCam.z, 52.0) - 26.0 + uCam.z; p.y += aEnd * 0.62; p.x += aEnd * 0.10; float lit = 0.0; for (int li = 0; li < MAX_LAMPS; li++) { float d = distance(p, uLamps[li].xyz); lit = max(lit, clamp(1.0 - d / 24.0, 0.0, 1.0)); } float baseA = mix(0.068, 0.030 + lit * 0.13, uLampNight); vA = (1.0 - aEnd * 0.88) * smoothstep(4.0, 11.0, distance(p, uCam)) * baseA; vCol = mix(vec3(0.76, 0.80, 0.85), mix(vec3(0.42, 0.54, 0.70), vec3(1.0, 0.80, 0.46), lit), uLampNight); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }',
    fragmentShader: 'varying float vA; varying vec3 vCol; void main(){ gl_FragColor = vec4(vCol, vA); }' }));
  m.frustumCulled = false; m.visible = false; scene.add(m); return m; })();
// Trafalgar Square fountain animated water jets & mist plumes
const fountainFX = (() => {
  const spots = [[166.4, -740.6], [215.3, -753.5]], N = 220;
  const P = new Float32Array(N * 3), V = new Float32Array(N * 3), L = new Float32Array(N), B = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const s = spots[i % 2], ang = rand() * TAU, sp = 0.8 + rand() * 1.4, bx = s[0], bz = s[1], by = hAt(bx, bz) + 1.25;
    B[i * 3] = bx; B[i * 3 + 1] = by; B[i * 3 + 2] = bz;
    P[i * 3] = bx; P[i * 3 + 1] = by; P[i * 3 + 2] = bz;
    V[i * 3] = Math.cos(ang) * sp; V[i * 3 + 1] = 4.6 + rand() * 2.8; V[i * 3 + 2] = Math.sin(ang) * sp;
    L[i] = rand();
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  const c = document.createElement('canvas'); c.width = c.height = 32; const ctx = c.getContext('2d');
  const gr = ctx.createRadialGradient(16, 16, 1, 16, 16, 15); gr.addColorStop(0, 'rgba(240,248,255,0.85)'); gr.addColorStop(0.5, 'rgba(210,228,242,0.35)'); gr.addColorStop(1, 'rgba(200,220,235,0)');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, 32, 32);
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), size: 0.72, transparent: true, opacity: 0.75, depthWrite: false, color: 0xeef5fc }));
  pts.frustumCulled = false; scene.add(pts);
  return { update(dt, cx, cz) {
    pts.material.color.setHex(night ? 0x46525e : 0xeef5fc); pts.material.opacity = night ? 0.4 : 0.75; const near = Math.hypot(cx - 190, cz + 747) < 260; pts.visible = near; if (!near) return;
    for (let i = 0; i < N; i++) { L[i] = (L[i] + dt * 0.68) % 1; const t = L[i] * 1.45; P[i * 3] = B[i * 3] + V[i * 3] * t; P[i * 3 + 1] = B[i * 3 + 1] + V[i * 3 + 1] * t - 4.9 * t * t; P[i * 3 + 2] = B[i * 3 + 2] + V[i * 3 + 2] * t; }
    geo.attributes.position.needsUpdate = true;
  } };
})();
// Wet-road vehicle tyre-spray mist pool (rain only, 0 ms dry): soft radial sprite puffs behind moving cars & buses
const sprayFX = (() => {
  const N = 360, P = new Float32Array(N * 3), V = new Float32Array(N * 3), L = new Float32Array(N);
  const c = document.createElement('canvas'); c.width = c.height = 64; const ctx = c.getContext('2d');
  const gr = ctx.createRadialGradient(32, 32, 2, 32, 32, 30); gr.addColorStop(0, 'rgba(210,220,232,0.52)'); gr.addColorStop(0.55, 'rgba(185,198,214,0.22)'); gr.addColorStop(1, 'rgba(170,185,204,0)');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, 64, 64);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('aLife', new THREE.BufferAttribute(L, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: new THREE.CanvasTexture(c) }, uNight: facadeUniforms.uNight },
    transparent: true, depthWrite: false,
    vertexShader: 'attribute float aLife; varying float vL; void main(){ vL = aLife; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = clamp((1.0 - aLife * 0.4) * 580.0 / max(1.0, -mv.z), 0.0, 96.0) * step(0.01, aLife); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform sampler2D uMap; uniform float uNight; varying float vL; void main(){ if (vL <= 0.01) discard; vec4 t = texture2D(uMap, gl_PointCoord); gl_FragColor = vec4(t.rgb * mix(1.0, 0.34, uNight), t.a * vL * 0.22); }'
  });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.visible = false; scene.add(pts);
  let head = 0;
  return {
    pts,
    spawn(x, y, z, vx, vy, vz) {
      const i = head; head = (head + 1) % N;
      P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z;
      V[i * 3] = vx; V[i * 3 + 1] = vy; V[i * 3 + 2] = vz;
      L[i] = 1.0;
    },
    update(dt, active, cx, cz) {
      pts.visible = active;
      if (!active) return;
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i]; if (!c || c.sink || !c.m.visible) continue;
        const sp = Math.hypot(c.vx || 0, c.vz || 0); if (sp < 4.5) continue;
        if ((c.x - cx) ** 2 + (c.z - cz) ** 2 > 8100) continue;
        const heavy = /bus|truck|van/.test(c.type || '');
        const fx = Math.sin(c.h), fz = Math.cos(c.h), rx = fz, rz = -fx;
        const back = heavy ? 4.4 : 1.75, hw = heavy ? 1.1 : 0.78, rate = Math.min(1, sp / 14) * (heavy ? 0.95 : 0.65);
        for (const s of [-1, 1]) if (rand() < rate) {
          const wx = c.x - fx * back + rx * s * hw, wz = c.z - fz * back + rz * s * hw;
          this.spawn(wx, hAt(wx, wz) + 0.25, wz, -fx * sp * 0.22 + (rand() - 0.5) * 0.8, 0.7 + rand() * 0.9, -fz * sp * 0.22 + (rand() - 0.5) * 0.8);
        }
      }
      for (let i = 0; i < N; i++) {
        if (L[i] <= 0) continue;
        L[i] -= dt * 2.1;
        P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
        V[i * 3 + 1] -= 0.9 * dt;
      }
      geo.attributes.position.needsUpdate = true; geo.attributes.aLife.needsUpdate = true;
    },
  };
})();
function setWet(r) {
  rainMesh.visible = r; wetU.value = r ? 1 : 0;
  // Wet London stone & asphalt darken in albedo, drop sharply in roughness, and BOOST sky/lamp Fresnel reflections.
  for (const m of wetMats) { const u = m.userData; if (!u.dry) u.dry = [m.roughness, m.color.clone()]; m.roughness = r ? Math.max(0.18, u.dry[0] * 0.42) : u.dry[0]; if (u.env === undefined) u.env = m.envMapIntensity; m.envMapIntensity = r ? Math.max(1.4, u.env * 1.65) : u.env; m.color.copy(u.dry[1]).multiplyScalar(r ? 0.64 : 1); }
  for (const p of peds) if (p.brolly) p.brolly.visible = r;
}
const birdGeo = parts => { const P = [], N = [], C = [], col = new THREE.Color(); for (const [g, hex] of parts) { const n = g.index ? g.toNonIndexed() : g; col.set(hex); P.push(...n.attributes.position.array); N.push(...n.attributes.normal.array); for (let i = 0; i < n.attributes.position.count; i++) C.push(col.r, col.g, col.b); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); return g; };
const ovoid = (rx, ry, rz, x, y, z, tilt = 0, big = Math.max(rx, ry, rz)) => new THREE.SphereGeometry(1, big < 0.02 ? 5 : Math.min(rx, ry, rz) < 0.013 ? 6 : 9, big < 0.02 ? 3 : Math.min(rx, ry, rz) < 0.013 ? 4 : 7).scale(rx, ry, rz).rotateX(tilt).translate(x, y, z);
const pigeonBody = birdGeo([[ovoid(0.062, 0.062, 0.115, 0, 0.13, -0.01, -0.22), '#7d838c'], [ovoid(0.054, 0.06, 0.06, 0, 0.145, 0.055), '#6d7079'], [ovoid(0.036, 0.055, 0.037, 0, 0.19, 0.085, 0.38), '#3f6258'], [ovoid(0.033, 0.038, 0.034, 0, 0.212, 0.095, 0.2), '#5b4a68'], [ovoid(0.031, 0.031, 0.038, 0, 0.245, 0.112), '#555a64'],
  [new THREE.ConeGeometry(0.0085, 0.036, 6).rotateX(PI / 2 + 0.2).translate(0, 0.238, 0.161), '#3b332f'], [ovoid(0.008, 0.006, 0.007, 0, 0.247, 0.143), '#e8e6df'], ...[-1, 1].flatMap(e => [[ovoid(0.0045, 0.0055, 0.0055, e * 0.029, 0.251, 0.124), '#d8641f'], [ovoid(0.015, 0.045, 0.095, e * 0.055, 0.14, -0.035, -0.24), '#939aa4'], [ovoid(0.006, 0.01, 0.062, e * 0.067, 0.13, -0.075, -0.3), '#34373f'], [ovoid(0.006, 0.008, 0.05, e * 0.069, 0.108, -0.057, -0.3), '#34373f'],
    [new THREE.CylinderGeometry(0.0055, 0.0055, 0.075, 5).translate(e * 0.027, 0.045, 0.008), '#c4544a'], ...[-0.55, 0, 0.55].map(t => [new THREE.BoxGeometry(0.0065, 0.006, 0.036).translate(0, 0, 0.016).rotateY(t).translate(e * 0.027, 0.006, 0.01), '#c4544a'])]),
  [ovoid(0.034, 0.011, 0.085, 0, 0.106, -0.15, -0.16), '#666c76'], [ovoid(0.036, 0.009, 0.026, 0, 0.092, -0.218, -0.16), '#2b2e35']]);
const wingGeo = s => birdGeo([[ovoid(0.062, 0.006, 0.055, s * 0.058, 0, -0.006), '#9aa0aa'], [ovoid(0.06, 0.004, 0.042, s * 0.13, 0, -0.025), '#7b818b'], ...[0, 1, 2, 3].map(i => [ovoid(0.05, 0.0025, 0.01, s * (0.17 + i * 0.004), 0, -0.002 - i * 0.017).rotateY(0), '#383b43'])]);
const FLOCKS = 9, PER = 9, birds = [];
const flockMesh = (geo, n) => { const im = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), n); im.frustumCulled = false; im.castShadow = true; scene.add(im); return im; };
const pgB = flockMesh(pigeonBody, FLOCKS * PER), pgL = flockMesh(wingGeo(1), FLOCKS * PER), pgR = flockMesh(wingGeo(-1), FLOCKS * PER);
const gullWing = s => birdGeo([[ovoid(0.2, 0.012, 0.085, s * 0.19, 0, 0), '#c3c9d0'], [ovoid(0.17, 0.007, 0.052, s * 0.43, 0, -0.02), '#b4bac2'], [ovoid(0.06, 0.006, 0.028, s * 0.6, 0, -0.035), '#1e2024']]);
const GULLS = 16, guB = flockMesh(birdGeo([[ovoid(0.1, 0.095, 0.25, 0, 0, 0), '#f2f3f1'], [ovoid(0.062, 0.062, 0.075, 0, 0.055, 0.25), '#f6f7f5'], [new THREE.ConeGeometry(0.018, 0.085, 6).rotateX(PI / 2).translate(0, 0.045, 0.355), '#e0b02a'], [ovoid(0.007, 0.008, 0.008, 0.052, 0.075, 0.29), '#14130f'], [ovoid(0.007, 0.008, 0.008, -0.052, 0.075, 0.29), '#14130f'], [ovoid(0.075, 0.012, 0.11, 0, 0.005, -0.28), '#e9ebe9']]), GULLS), guL = flockMesh(gullWing(1), GULLS), guR = flockMesh(gullWing(-1), GULLS);
for (let f = 0; f < FLOCKS; f++) for (let i = 0; i < PER; i++) birds.push({ f, x: 0, y: -50, z: 0, h: rand() * TAU, fly: 0, vx: 0, vz: 0, peck: rand() * 9, home: null });
const flocks = Array.from({ length: FLOCKS }, () => ({ x: 1e9, z: 1e9 }));
function settleFlock(f, px, pz) {
  for (let tries = 0; tries < 40; tries++) { const a = rand() * TAU, d = 9 + rand() * 48, x = px + Math.cos(a) * d, z = pz + Math.sin(a) * d; if ([[0, 0], [2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]].some(o => platformAt(x + o[0], z + o[1]) !== null) || onRoad(x, z, 1.2) || buildingAt(x, z) || inWaterRaw(x, z) || deckAt(x, z) !== null) continue;
    flocks[f] = { x, z }; for (const b of birds) if (b.f === f) { const bx = x + (rand() - .5) * 4, bz = z + (rand() - .5) * 4; Object.assign(b, buildingAt(bx, bz) ? { x, z } : { x: bx, z: bz }, { fly: 0, h: rand() * TAU }); b.y = groundAt(b.x, b.z); } return; }
}
const bm = new THREE.Object3D(), wm = new THREE.Matrix4(), wr = new THREE.Matrix4();
const putBird = (body, l, r, i, x, y, z, h, pitch, flap, s) => { bm.position.set(x, y, z); bm.rotation.set(pitch, h, 0, 'YXZ'); bm.scale.setScalar(s); bm.updateMatrix(); body.setMatrixAt(i, bm.matrix);
  for (const [m, k] of [[l, 1], [r, -1]]) { wr.makeRotationZ(k * flap).setPosition(k * 0.06, body === guB ? 0.04 : 0.19, 0); wm.multiplyMatrices(bm.matrix, wr); m.setMatrixAt(i, wm); } };
let river = null, riverT = 0, rainGain = null;
function lifeUpdate(dt) {
  rainU.uTime.value = now; rainU.uCam.value.copy(camera.position);
  const showPg = !night && !raining; pgB.visible = pgL.visible = pgR.visible = showPg;
  const px = player.x, pz = player.z, pc = player.car, loud = pc ? 9 + Math.abs(pc.spd) * 0.3 : player.spd > 4 ? 6.5 : 4;
  flocks.forEach((f, i) => { if (Math.hypot(f.x - px, f.z - pz) > 85) settleFlock(i, px, pz); });
  birds.forEach((b, i) => {
    if (!b.fly) { if (Math.hypot(b.x - px, b.z - pz) < loud) { b.fly = 0.001; if (i % 3 === 0) for (let k = 0; k < 3; k++) setTimeout(() => burst(1700, 1.2, 0.09, 0.05, 'bandpass'), k * 75 + i * 8); const a = Math.atan2(b.x - px, b.z - pz) + (rand() - .5) * 1.3, s = 4 + rand() * 3; b.vx = Math.sin(a) * s; b.vz = Math.cos(a) * s; b.h = a; }
      else { b.peck += dt; if (Math.sin(b.peck * 0.7 + i) > 0.55) { const nx = b.x + Math.sin(b.h) * dt * 0.35, nz = b.z + Math.cos(b.h) * dt * 0.35; if (!buildingAt(nx, nz) && !onRoad(nx, nz, 0.3) && platformAt(nx, nz) === null) { b.x = nx; b.z = nz; } else b.h += PI; } else if (rand() < dt * 0.4) b.h += (rand() - .5) * 2.4; } }
    else { b.fly += dt; b.x += b.vx * dt; b.z += b.vz * dt; b.y += Math.max(0.3, 4.2 - b.fly * 0.6) * dt; if (b.fly > 9) { b.fly = 10; b.y = -80; } }
    const pecking = !b.fly && Math.sin(b.peck * 0.7 + i) < -0.2 ? Math.max(0, Math.sin(b.peck * 11)) * 0.6 : 0;
    putBird(pgB, pgL, pgR, i, b.x, b.y + 0.015, b.z, b.h, pecking - (b.fly ? 0.25 : 0), b.fly ? Math.sin(b.fly * 38 + i) * 1.1 : -1.35, 1.12); });
  flocks.forEach((f, i) => { if (birds.every(b => b.f !== i || b.fly >= 10) && Math.hypot(f.x - px, f.z - pz) > 22) settleFlock(i, px, pz); });
  riverT -= dt; if (riverT <= 0) { riverT = 3; river = null; let bd = 1e9; for (let r = 20; r <= 320; r += 30) for (let k = 0; k < 16; k++) { const x = px + Math.cos(k / 16 * TAU) * r, z = pz + Math.sin(k / 16 * TAU) * r; if (inWaterRaw(x, z) && r < bd) { bd = r; river = [x + Math.cos(k / 16 * TAU) * 30, z + Math.sin(k / 16 * TAU) * 30]; } } }
  const cx = river ? river[0] : px, cz = river ? river[1] : pz, cy = hAt(cx, cz);
  for (let i = 0; i < GULLS; i++) { const r = 12 + (i * 7.3) % 34, w = (i & 1 ? 1 : -1) * (5.5 / r), a = now * w + i * 2.1, x = cx + Math.cos(a) * r + Math.sin(i * 4.7) * 14, z = cz + Math.sin(a) * r + Math.cos(i * 3.1) * 14, y = cy + 14 + (i * 5.9) % 22 + Math.sin(now * 0.5 + i) * 2.5;
    putBird(guB, guL, guR, i, x, river ? y : -80, z, Math.atan2(-Math.sin(a) * w, Math.cos(a) * w), 0, Math.sin(now * 5.5 + i) * (Math.sin(now * 0.8 + i * 3) > 0.2 ? 0.6 : 0.08), 1); }
  for (const m of [pgB, pgL, pgR, guB, guL, guR]) m.instanceMatrix.needsUpdate = true;
  if (AC && raining && !rainGain && !(snd && snd.real && snd.real.rain)) { const n = AC.sampleRate * 2, buf = AC.createBuffer(1, n, AC.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (Math.random() < 0.002 ? 1 : 0.35); const src = AC.createBufferSource(); src.buffer = buf; src.loop = true; const f = AC.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 900; rainGain = AC.createGain(); rainGain.gain.value = 0; src.connect(f); f.connect(rainGain); rainGain.connect(AC.destination); src.start(); }
  if (rainGain) rainGain.gain.value += (((raining && !(snd && snd.real && snd.real.rain)) ? 0.09 : 0) - rainGain.gain.value) * Math.min(1, dt * 2);
}

// ---------- state / HUD helpers ----------
let town = null, cityMap = null, menu = null, noteT = 0;
let night = false, raining = false, showHelp = true, bigT = 0, mapZoom = 1.4;
function big(txt, sub, color) { $('big').innerHTML = txt + (sub ? '<small>' + sub + '</small>' : ''); $('big').style.color = color || '#fff'; $('big').classList.add('on'); bigT = 2.6; }
const headlight = new THREE.SpotLight(0xfff2d0, 0, 80, 0.5, 0.55, 1.2); scene.add(headlight, headlight.target);
function setNight(v) { night = v; applyAtmosphere(); }
function setRain(v) { raining = v; applyAtmosphere(); }
// Slow automatic day/night and weather cycles. Manual toggles (N/R, phone) pause the corresponding cycle for two
// minutes so a deliberate override sticks, then the world resumes its own rhythm.
const AUTO = { dayLen: 720, phase: 0.20, weatherT: 55, night: true, rain: true, pauseNight: 0, pauseRain: 0, sunStamp: -1 };
function updateSunArc(ph) {
  // Sweep sun smoothly across the sky from dawn (0.02) -> high noon (0.37) -> golden hour (0.64–0.71) -> night
  const dayT = clamp((ph - 0.02) / 0.70, 0, 1);
  const elevDeg = Math.max(12, Math.sin(dayT * PI) * 56 + 6);
  const azimDeg = 105 + dayT * 175;
  sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elevDeg), THREE.MathUtils.degToRad(azimDeg));
  skyU.sunDir.value.copy(sunDir);
  sunSide.crossVectors(new THREE.Vector3(0, 1, 0), sunDir).normalize();
  sunUp.crossVectors(sunDir, sunSide);
  const golden = !night && !raining ? Math.pow(1 - Math.min(1, elevDeg / 38), 1.8) : 0;
  if (!night && !raining) {
    sun.color.setRGB(1.0, 0.87 - golden * 0.24, 0.70 - golden * 0.34);
    sun.intensity = 6.6 - golden * 1.4;
    hemi.color.setRGB(0.81 + golden * 0.08, 0.85 - golden * 0.14, 0.92 - golden * 0.28);
    if (photoSky.mesh.visible) {
      scene.fog.color.copy(photoSky.horizon('day')).lerp(new THREE.Color(0xdc9a68), golden * 0.42);
    }
  }
  if (typeof syncWater === 'function') syncWater();
}
function autoAtmosphere(dt) {
  AUTO.pauseNight = Math.max(0, AUTO.pauseNight - dt);
  if (AUTO.pauseNight <= 0) {
    AUTO.phase = (AUTO.phase + dt / AUTO.dayLen) % 1;
    const wantNight = AUTO.phase >= 0.72 || AUTO.phase < 0.02;
    if (wantNight !== night) { setNight(wantNight); if (started) big(wantNight ? 'Night falls' : 'Morning', wantNight ? 'Street lamps come on' : 'A new day in London', '#8fb7ff'); }
    if (!wantNight && Math.abs(AUTO.phase - AUTO.sunStamp) > 0.015) { AUTO.sunStamp = AUTO.phase; updateSunArc(AUTO.phase); farAge = 999; }
  }
  AUTO.pauseRain = Math.max(0, AUTO.pauseRain - dt);
  if (AUTO.pauseRain <= 0) {
    AUTO.weatherT -= dt;
    if (AUTO.weatherT <= 0) { const wantRain = !raining; setRain(wantRain); AUTO.weatherT = wantRain ? 22 + rand() * 26 : 45 + rand() * 55; if (started) big(wantRain ? 'Rain' : 'Dry spell', wantRain ? 'Showers rolling in' : 'Skies clearing', '#8fb7ff'); }
  }
}
function manualNight(v) { AUTO.pauseNight = 120; setNight(v); }
function manualRain(v) { AUTO.pauseRain = 120; setRain(v); }
function applyAtmosphere() {
  const v = night, r = raining;
  // Illustrated London (default): London Transport poster / crisp architectural gouache palette
  skyU.top.value.set(v ? 0x09152c : r ? 0x526170 : 0x457098); skyU.mid.value.set(v ? 0x16294b : r ? 0x7b8996 : 0x8fb0cc); skyU.hor.value.set(v ? 0x2f4162 : r ? 0xaab4be : 0xe3ddd0); skyU.glow.value = v ? 0 : r ? 0.25 : 1; skyU.uRain.value = r ? 1 : 0;
  scene.fog.color.set(v ? 0x17243c : r ? 0x98a4af : 0xc0c9d0); scene.fog.near = (r ? 120 : 280) * (PHONE ? 0.6 : 1); scene.fog.far = (r ? 1100 : 2400) * (PHONE ? 0.42 : 1.15);
  sun.intensity = v ? 0.30 : r ? 0.32 : 4.3; sun.color.set(v ? 0x8aa8de : r ? 0xdce4ee : 0xffe8c2);
  hemi.intensity = v ? 0.80 : r ? 1.42 : 0.65; poolMat.visible = v || r; poolMat.opacity = v ? 0.24 : 0.08; hemi.color.set(v ? 0x6182c4 : r ? 0xc4ccd4 : 0xdce2ea); hemi.groundColor.set(v ? 0x4f3b28 : r ? 0x6e6a64 : 0xb09a76);
  scene.environmentIntensity = v ? 0.09 : r ? 0.72 : 0.75; kit.M.lamp.emissiveIntensity = v ? 3.2 : 0.1; glassMat.envMapIntensity = v ? 0.06 : (r ? 0.34 : 0.62) * (styleU.value ? 0.12 : 1);
  if (styleU.value && !v && !r) { sun.intensity = 3.4; sun.color.set(0xffe7c0); hemi.intensity = 1.16; hemi.groundColor.set(0xa4927a); scene.environmentIntensity = 0.50; renderer.toneMappingExposure = 0.90; }
  const clearDay = !v && !r && !styleU.value;
  const photo = styleU.value ? null : v ? 'night' : r ? 'rain' : 'day';
  photoSky.mesh.visible = !!photo; sky.visible = !photo; if (photo) photoSky.use(photo); photoSky.uniforms.uRain.value = r ? 1 : 0; photoSky.uniforms.uNight.value = v ? 1 : 0; scene.environment = photo ? photoSky.env[photo] : paintedEnv;
  tilt.uniforms.uSoft.value = styleU.value;
  facadeUniforms.uNight.value = v ? 1 : r ? 0.22 : 0; lampHeadMat.emissiveIntensity = v ? 6.5 : r ? 2.0 : 0; headlight.intensity = v ? 48 : r ? 16 : 0;
  if (window.__lampHalos) { window.__lampHalos.mesh.visible = v || r; window.__lampHalos.mat.uniforms.uAmt.value = v ? 0.72 : r ? 0.22 : 0; }
  bloom.enabled = v; bloom.strength = 0.30; bloom.threshold = v ? 0.84 : 1.05; renderer.toneMappingExposure = v ? (styleU.value ? 1.06 : 1.08) : r ? 0.90 : (styleU.value ? 0.88 : 0.82);
  if (clearDay) { sun.intensity = 4.6; sun.color.set(0xf5ead8); hemi.intensity = 0.58; hemi.color.set(0xc6d0de); hemi.groundColor.set(0x7a7064); scene.environmentIntensity = 0.88; renderer.toneMappingExposure = 0.70; scene.fog.color.copy(photoSky.horizon('day')).lerp(new THREE.Color(0x9ea7ad), 0.25); scene.fog.near = 260; scene.fog.far = VIEW(2800, 3600); }
  // Moody nocturnal London: readable cool-blue moonlight balanced against warm streetlamps & lit windows.
  if (photo && v) { scene.environmentIntensity = 0.86; hemi.intensity = 1.12; hemi.color.set(0x7d8fbc); hemi.groundColor.set(0x523c2a); sun.intensity = 0.62; sun.color.set(0x8aa8dc); renderer.toneMappingExposure = 1.26; scene.fog.color.setRGB(0.042, 0.056, 0.088); }
  if (photo && r && !v) { sun.intensity = 0.65; hemi.intensity = 0.38; scene.environmentIntensity = 1.35; scene.fog.color.copy(photoSky.horizon('rain')); }
  // Fully fogged geometry is invisible: pull camera.far to just beyond the fog and scale the sky domes to fit inside
  // it, so rain/night views skip whole far cells instead of transforming and rasterising them.
  const far = Math.min(6000, scene.fog.far + 60); camera.far = far; camera.updateProjectionMatrix();
  const skyScale = far * 0.96 / 4500; sky.scale.setScalar(skyScale); photoSky.mesh.scale.setScalar(skyScale);
  scene.traverse(o => { const m = o.material; if (m && m.userData && m.userData.nightGlow !== undefined) m.emissiveIntensity = v ? m.userData.nightGlow : 0; });
  if (typeof syncWater === 'function') syncWater();
  setWet(r);
}
function setStyle(v) { styleU.value = v ? 1 : 0; for (const m of softNormals) if (m.normalMap) m.normalScale.setScalar(v ? 0.06 : 1); applyAtmosphere(); }
// ---------- graphics. One mode for everybody: the best picture the machine can keep moving. When frames run slow the town is
// drawn with fewer pixels, never below MIN_SHARE of the screen's, and crisp.js rebuilds the full-size picture.
const count = { sum: 0, n: 0 };
let reducedMotion = false, savedMeta = null;
try { savedMeta = JSON.parse(localStorage.getItem('gtl.settings.v1') || 'null'); } catch (e) {}
if (savedMeta) reducedMotion = !!savedMeta.reducedMotion;
document.documentElement.classList.toggle('reduced-motion', reducedMotion);
// Display accessibility: brightness/gamma + contrast on the 3D canvas, and HUD caption scale.
const GAMMA_STEPS = [0.85, 1, 1.15, 1.3], CONTRAST_STEPS = [0.9, 1, 1.1, 1.2], SUBTITLE_STEPS = [0.85, 1, 1.25, 1.5];
let gamma = 1, contrast = 1, subScale = 1;
if (savedMeta) { if (GAMMA_STEPS.includes(savedMeta.gamma)) gamma = savedMeta.gamma; if (CONTRAST_STEPS.includes(savedMeta.contrast)) contrast = savedMeta.contrast; if (SUBTITLE_STEPS.includes(savedMeta.subScale)) subScale = savedMeta.subScale; }
function applyDisplay() {
  document.documentElement.style.setProperty('--sub-scale', String(subScale));
  if (canvas) canvas.style.filter = (gamma !== 1 || contrast !== 1) ? `brightness(${gamma}) contrast(${contrast})` : '';
}
applyDisplay();
const MIN_SHARE = Math.min(1, Math.max(0.67, 1 / PR));   // an ordinary screen always gets every pixel
let resolutionScale = 1, perfEma = 16.7, perfAge = 0, perfHold = 0, raiseWait = 6000;
// ms is how long the last frame took
function showRate(ms) {
  if (ms <= 0 || ms > 1000) return;                       // a pause, or the tab was in the background
  count.sum += ms; count.n++; if (count.sum > 500) { $('fps').textContent = Math.round(1000 * count.n / count.sum) + ' fps'; count.sum = count.n = 0; }
  if (!started || MIN_SHARE === 1) return;
  perfEma += (Math.min(ms, 80) - perfEma) * 0.06; perfAge += ms; perfHold -= ms;
  if (perfAge < 1000 || perfHold > 0) return;
  // drop quickly, climb back slowly, and wait longer each time a climb turns out to be too much
  const low = resolutionScale > MIN_SHARE && perfEma > 21, high = resolutionScale < 1 && perfEma < 17.6 && perfAge > raiseWait;
  if (low) { setShare(Math.max(MIN_SHARE, resolutionScale - (perfEma > 30 ? 0.17 : 0.08))); raiseWait = Math.min(60000, raiseWait * 1.5); } else if (high) setShare(Math.min(1, resolutionScale + 0.08));
}
function setShare(s) { resolutionScale = s; perfAge = 0; perfHold = 1200; composer.setPixelRatio(PR * s); resize(); }
ao.enabled = smaa.enabled = !PHONE; plainPass.enabled = PHONE;
setNight(false);
setStyle(new URLSearchParams(location.search).get('style') !== 'photo');

const MAPH = WORLD + 10, MAPPX = Math.min(4096, Math.round(MAPH * 1.4)), MS = MAPPX / (2 * MAPH), mapImg = document.createElement('canvas'); mapImg.width = mapImg.height = MAPPX;
(function () { const g = mapImg.getContext('2d'); g.fillStyle = '#5d6461'; g.fillRect(0, 0, MAPPX, MAPPX);
  const path = p => { g.beginPath(); p.forEach((q, i) => g[i ? 'lineTo' : 'moveTo']((q[0] + MAPH) * MS, (q[1] + MAPH) * MS)); };
  g.fillStyle = '#2b5b70'; for (const p of data.w) { path(p); g.fill(); }
  g.fillStyle = '#5d7f4c'; for (const p of data.g) { path(p); g.fill(); }
  g.strokeStyle = '#c9ccc5'; g.lineCap = g.lineJoin = 'round'; for (const r of roads) { g.lineWidth = r.w * MS * 1.1; path(r.p); g.stroke(); }
  g.fillStyle = '#363c3f'; for (const b of buildings) { path(b.p); g.fill(); }
  g.fillStyle = '#8fd3ff'; for (const p of (data.ph || [])) { g.beginPath(); g.arc((p[0] + MAPH) * MS, (p[1] + MAPH) * MS, 1.6, 0, TAU); g.fill(); } })();
const mini = $('mini').getContext('2d');

// ---------- Mapillary street photos ----------
const photos = data.ph || []; let photoOpen = null;
function bestPhoto() { let best = null, bs = 1e9; for (const p of photos) { const d = Math.hypot(p[0] - player.x, p[1] - player.z); if (d > 45) continue; const s = d + (p[6] ? 8 : Math.abs(angDiff(camYaw, p[2])) * 14); if (s < bs) { bs = s; best = p; } } return best; }
function showPhoto() {
  if (photoOpen) { closePhoto(); return; }
  const p = bestPhoto(); if (!p) { big('No photo here', 'Look for blue dots on the map', '#8fd3ff'); return; }
  photoOpen = p; $('pimg').src = 'photos/' + p[3] + '.jpg'; $('ptag').textContent = p[6] ? '360° photo' : 'Real photo';
  $('pinfo').textContent = Math.round(Math.hypot(p[0] - player.x, p[1] - player.z)) + ' m away · ' + p[4];
  const a = $('plink'); a.href = 'https://www.mapillary.com/app/?pKey=' + encodeURIComponent(p[3]); a.textContent = '© ' + p[5] + ', Mapillary'; $('photo').hidden = false;
}
function closePhoto() { photoOpen = null; $('photo').hidden = true; $('pimg').removeAttribute('src'); }
$('pclose').addEventListener('click', closePhoto);
$('pimg').addEventListener('error', () => { if (photoOpen) $('pinfo').textContent = 'Photo file missing: keep the photos folder next to this page'; });

// ---------- input ----------
const keys = {}, padKeys = {}, isTouch = PHONE;
let padPrev = {};
// Remappable keyboard actions (persisted in settings); touch/gamepad dispatch the same action bindings.
const BIND_DEFAULTS = { forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', sprint: 'ShiftLeft', handbrake: 'Space', interact: 'KeyE', horn: 'KeyQ', map: 'KeyM', phone: 'KeyP', camera: 'KeyC', photo: 'KeyV', style: 'KeyT', night: 'KeyN', rain: 'KeyR', sound: 'KeyU', whitehall: 'KeyJ', help: 'KeyH' };
const BIND_LABELS = { forward: 'Move / accelerate', back: 'Back / brake', left: 'Move / steer left', right: 'Move / steer right', sprint: 'Sprint / swim faster', handbrake: 'Handbrake / jump', interact: 'Interact / get in', horn: 'Horn', map: 'Map', phone: 'Phone', camera: 'First-person camera', photo: 'Street photo', style: 'Art style', night: 'Day / night', rain: 'Rain', sound: 'Sound', whitehall: 'Jump to Whitehall', help: 'Key help' };
const BIND_ORDER = Object.keys(BIND_DEFAULTS);
let binds = { ...BIND_DEFAULTS };
if (savedMeta && savedMeta.binds && typeof savedMeta.binds === 'object') for (const k of BIND_ORDER) if (typeof savedMeta.binds[k] === 'string' && savedMeta.binds[k]) binds[k] = savedMeta.binds[k];
const ARROW_ALIAS = { forward: 'ArrowUp', back: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
const keyLabel = code => { if (!code) return '—'; const m = { Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', AltLeft: 'Alt', AltRight: 'Alt', MetaLeft: '⌘', MetaRight: '⌘', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Escape: 'Esc', Backspace: 'Backspace', Tab: 'Tab', CapsLock: 'Caps', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`' }; if (m[code]) return m[code]; if (/^Key[A-Z]$/.test(code)) return code.slice(3); if (/^Digit\d$/.test(code)) return code.slice(5); if (/^Numpad/.test(code)) return code.slice(6); return code; };
const K = c => { if (padKeys[c]) return true; const b = binds[c]; if (b && keys[b]) return true; const a = ARROW_ALIAS[c]; return !!(a && keys[a]); };
const kb = c => '<kbd>' + escHtml(keyLabel(binds[c] || BIND_DEFAULTS[c])) + '</kbd>';
const actionForCode = code => { for (const k of BIND_ORDER) if (binds[k] === code) return k; return null; };
let keyCapture = null;
function refreshKeyGuide() { const el = $('keys'); if (!el) return; const rows = [[`${keyLabel(binds.forward)} ${keyLabel(binds.left)} ${keyLabel(binds.back)} ${keyLabel(binds.right)}`, 'walk or drive'], ['Mouse', 'look around (click to lock)'], [keyLabel(binds.interact), 'cars, doors and Tube stations'], [`${keyLabel(binds.map)} / ${keyLabel(binds.phone)}`, 'map and waypoint / phone'], [keyLabel(binds.handbrake), 'handbrake / jump'], [keyLabel(binds.horn), 'horn'], [keyLabel(binds.photo), 'street photo near you'], [keyLabel(binds.camera), 'first-person camera'], [keyLabel(binds.style), 'switch art style'], [keyLabel(binds.whitehall), 'jump to Whitehall'], [`${keyLabel(binds.night)} / ${keyLabel(binds.rain)} / ${keyLabel(binds.sound)}`, 'auto weather/manual override / sound'], [keyLabel(binds.help), 'show / hide this key help']]; el.innerHTML = rows.map(([k, v]) => '<b>' + escHtml(k) + '</b><span>' + escHtml(v) + '</span>').join(''); }
refreshKeyGuide();
function persistMeta() { try { const m = JSON.parse(localStorage.getItem(META_KEY) || '{}'); Object.assign(m, { reducedMotion, sound, style: !!styleU.value, gamma, contrast, subScale, binds: { ...binds } }); localStorage.setItem(META_KEY, JSON.stringify(m)); } catch (e) {} }
function setBind(action, code) { if (!(action in BIND_DEFAULTS)) return; if (!code) binds[action] = BIND_DEFAULTS[action]; else { const other = actionForCode(code); if (other && other !== action) binds[other] = binds[action]; binds[action] = code; } refreshKeyGuide(); persistMeta(); }
function resetBinds() { binds = { ...BIND_DEFAULTS }; refreshKeyGuide(); persistMeta(); }
function cycleDisplay(kind) { const steps = kind === 'gamma' ? GAMMA_STEPS : kind === 'contrast' ? CONTRAST_STEPS : SUBTITLE_STEPS; let cur = kind === 'gamma' ? gamma : kind === 'contrast' ? contrast : subScale; cur = steps[(steps.indexOf(cur) + 1) % steps.length]; if (kind === 'gamma') gamma = cur; else if (kind === 'contrast') contrast = cur; else subScale = cur; applyDisplay(); persistMeta(); saveGame(); }
let firstPerson = false;
function pollGamepad(dt) {
  if (!navigator.getGamepads) return;
  const pads = navigator.getGamepads(); let p = null; for (const q of pads) if (q && q.connected) { p = q; break; }
  for (const k of BIND_ORDER) padKeys[k] = false;
  if (!p) { padPrev = {}; return; }
  if (menu.open || cityMap.open || town.inside || !started) { padPrev = {}; return; }
  const dz = 0.2, ax = p.axes[0] || 0, ay = p.axes[1] || 0, rx = p.axes[2] || 0, ry = p.axes[3] || 0;
  padKeys.left = ax < -dz; padKeys.right = ax > dz; padKeys.forward = ay < -dz; padKeys.back = ay > dz;
  const btn = i => !!(p.buttons[i] && p.buttons[i].pressed), tap = (i, act) => { if (btn(i) && !padPrev[i]) { const code = binds[act]; dispatchEvent(new KeyboardEvent('keydown', { code })); dispatchEvent(new KeyboardEvent('keyup', { code })); } padPrev[i] = btn(i); };
  padKeys.sprint = btn(4) || btn(6); padKeys.handbrake = btn(1) || btn(7);
  tap(0, 'interact'); tap(2, 'horn'); tap(3, 'map'); tap(8, 'phone'); tap(5, 'whitehall'); tap(9, 'camera');
  if (Math.hypot(rx, ry) > 0.16) { camYaw -= rx * dt * 2.4; camPitch = clamp(camPitch + ry * dt * 1.8, -0.15, 1.1); lastLook = now; }
}
const interact = () => { if (started && !town.use() && !town.inside) toggleCar(); };
const letGo = () => { for (const k in keys) keys[k] = false; };
addEventListener('keydown', e => { if (go.disabled) return;   /* the city is still being built */
  // key-rebinding capture from Settings → Controls gets the next key, before menus or gameplay
  if (keyCapture) { e.preventDefault(); const cb = keyCapture; keyCapture = null; cb(e.code === 'Escape' ? null : e.code); return; }
  // an open menu or map has first call on the keys
  if (menu.open && menu.key(e.code)) { e.preventDefault(); return; }
  if (cityMap.open) { e.preventDefault(); if (!e.repeat || e.code.startsWith('Arrow') || /^Key[WASD]$/.test(e.code)) cityMap.key(e.code); return; }
  if (e.repeat) { keys[e.code] = true; return; } keys[e.code] = true;
  const act = actionForCode(e.code);
  if (started && act === 'map') { letGo(); menu.close(); cityMap.show(); }
  if (started && act === 'phone') town.phone();
  if (act === 'interact') interact(); if (act === 'horn') horn(); if (act === 'whitehall' && started && !town.inside) toWhitehall();
  if (act === 'style') { setStyle(!styleU.value); big(styleU.value ? 'Illustrated London' : 'Photo style', keyLabel(binds.style) + ' to switch', '#ffb020'); }
  if (act === 'night') manualNight(!night); if (act === 'rain') manualRain(!raining); if (act === 'sound') toggleSound();
  if (act === 'photo' && started && !town.inside) showPhoto();
  if (act === 'camera' && started && !town.inside) { firstPerson = !firstPerson; big(firstPerson ? 'First person' : 'Third person', keyLabel(binds.camera) + ' to switch camera', '#ffb020'); }
  if (e.code === 'Escape' && photoOpen) closePhoto(); if (act === 'help') { showHelp = !showHelp; $('help').hidden = !showHelp; }
  if (e.code === 'Space' || e.code.startsWith('Arrow') || (act && binds[act] === 'Space')) e.preventDefault(); });
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
canvas.addEventListener('click', () => { if (started && !isTouch && document.pointerLockElement !== canvas) { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) {} } });
let drag = null;
canvas.addEventListener('mousedown', e => { if (document.pointerLockElement !== canvas) drag = [e.clientX, e.clientY]; });
addEventListener('mouseup', () => drag = null);
addEventListener('mousemove', e => { let mx = 0, my = 0; if (document.pointerLockElement === canvas) { mx = e.movementX; my = e.movementY; } else if (drag) { mx = e.clientX - drag[0]; my = e.clientY - drag[1]; drag = [e.clientX, e.clientY]; } else return;
  camYaw -= mx * 0.0032; camPitch = clamp(camPitch + my * 0.0025, -0.15, 1.1); lastLook = now; });
addEventListener('wheel', e => { mapZoom = clamp(mapZoom * (e.deltaY > 0 ? 0.9 : 1.1), 0.6, 3); }, { passive: true });
const joy = { x: 0, y: 0, id: null, brake: false };
let touchMode = null;
if (isTouch) { $('touch').classList.add('on'); $('help').hidden = true;
  const st = $('stick'), kn = $('knob');
  const mv = t => { const r = st.getBoundingClientRect(), half = r.width / 2; let x = (t.clientX - r.left - half) / (half * 0.75), y = (t.clientY - r.top - half) / (half * 0.75); const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } joy.x = x; joy.y = y; kn.style.transform = `translate(${x * half * 0.6}px,${y * half * 0.6}px)`; };
  const rest = () => { joy.id = null; joy.x = joy.y = 0; kn.style.transform = ''; };
  st.addEventListener('touchstart', e => { const t = e.changedTouches[0]; joy.id = t.identifier; mv(t); e.preventDefault(); }, { passive: false });
  st.addEventListener('touchmove', e => { for (const t of e.changedTouches) if (t.identifier === joy.id) mv(t); e.preventDefault(); }, { passive: false });
  const end = e => { for (const t of e.changedTouches) if (t.identifier === joy.id) rest(); };
  st.addEventListener('touchend', end); st.addEventListener('touchcancel', end);
  // held buttons press the matching key for as long as a finger is on them
  for (const b of document.querySelectorAll('#touch [data-hold]')) { const act = b.dataset.hold;
    const up = () => { keys[binds[act]] = false; b.classList.remove('down'); };
    b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (x) {} keys[binds[act]] = true; b.classList.add('down'); if (act === 'horn') horn(); });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, up); }
  const menu = $('tmenu');
  $('tbM').addEventListener('click', () => menu.hidden = !menu.hidden);
  for (const b of menu.querySelectorAll('[data-tap]')) b.addEventListener('click', () => { const code = binds[b.dataset.tap]; dispatchEvent(new KeyboardEvent('keydown', { code })); dispatchEvent(new KeyboardEvent('keyup', { code })); menu.hidden = true; });
  $('tbE').addEventListener('pointerdown', e => { e.preventDefault(); interact(); });
  // switching between walking and driving swaps the controls, letting go of anything still held
  let was = null; touchMode = () => { const driving = !!player.car; if (driving === was) return; was = driving; $('touch').classList.toggle('car', driving); $('tbE').textContent = driving ? 'Get out' : 'Get in'; rest(); for (const k in keys) keys[k] = false; };
  let look = null; canvas.addEventListener('touchstart', e => { menu.hidden = true; const t = e.changedTouches[0]; look = [t.identifier, t.clientX, t.clientY]; }, { passive: true });
  canvas.addEventListener('touchmove', e => { for (const t of e.changedTouches) if (look && t.identifier === look[0]) { camYaw -= (t.clientX - look[1]) * 0.006; camPitch = clamp(camPitch + (t.clientY - look[2]) * 0.004, -0.15, 1.1); look[1] = t.clientX; look[2] = t.clientY; lastLook = now; } }, { passive: true });
  $('credits').addEventListener('click', () => $('attr').classList.toggle('open'));
}

// ---------- audio ----------
// Everything is synthesised as you play: engine and gears, tyres, wind, footsteps, knocks, street noise, birds, water and the quarter chimes.
let AC = null, sound = savedMeta ? savedMeta.sound !== false : true, snd = null;
function startAudio() { try { AC = new (window.AudioContext || window.webkitAudioContext)();
  const out = AC.createDynamicsCompressor(); out.connect(AC.destination);
  const noise = AC.createBuffer(1, AC.sampleRate * 3, AC.sampleRate); { const d = noise.getChannelData(0); let last = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.03 * w) / 1.03; d[i] = w * 0.55 + last * 2.2; } }
  const gain = (v = 0, to = out) => { const g = AC.createGain(); g.gain.value = v; g.connect(to); return g; };
  const filt = (type, f, q, to) => { const n = AC.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; n.connect(to); return n; };
  const osc = (type, f, to) => { const o = AC.createOscillator(); o.type = type; o.frequency.value = f; o.connect(to); o.start(); return o; };
  const bed = (type, f, q) => { const g = gain(), n = filt(type, f, q, g), src = AC.createBufferSource(); src.buffer = noise; src.loop = true; src.connect(n); src.start(0, Math.random() * 2); return { g, f: n }; };
  const engG = gain(), engF = filt('lowpass', 500, 2.5, engG), mix = v => gain(v, engF);
  snd = { out, noise, gain, filt, osc, engG, engF, e1: osc('sawtooth', 40, mix(0.55)), e2: osc('square', 20, mix(0.4)), e3: osc('sawtooth', 80.5, mix(0.18)),
    tyre: bed('bandpass', 1150, 7), wind: bed('lowpass', 520, 0.4), hum: bed('lowpass', 190, 0.3), traffic: bed('bandpass', 380, 0.6), water: bed('bandpass', 620, 0.8), rain: bed('bandpass', 2700, 0.55), rumble: bed('lowpass', 78, 0.75), park: { g: gain(), f: null }, real: {}, step: 0, bird: 3, gear: 0, quarter: -1, welcome: 5, tubeChime: 3 };
  // Recorded CC0 / Public Domain ambient field loops (audio/*.mp3, credited in audio/CREDITS.txt).
  // Crossfades seamlessly over the synthesised noise beds once decoded; offline single-file builds keep synth beds.
  if (!window.MAP_DATA && typeof fetch === 'function') {
    const loadBed = async (key, target) => {
      try {
        const res = await fetch('audio/' + key + '.mp3', { cache: 'force-cache' });
        if (!res.ok) return;
        const buf = await AC.decodeAudioData(await res.arrayBuffer());
        if (!snd || !AC) return;
        const src = AC.createBufferSource(); src.buffer = buf; src.loop = true;
        const rg = gain(0); src.connect(rg); src.start(0, Math.random() * buf.duration);
        snd.real[key] = { g: rg, src };
        if (target && target.g) target.g.gain.setTargetAtTime(0, AC.currentTime, 0.25);
        window.__audioBeds = Object.keys(snd.real);
      } catch (e) { /* keep synth fallback */ }
    };
    loadBed('rain', snd.rain); loadBed('city', snd.traffic); loadBed('river', snd.water); loadBed('park', snd.park);
  }
} catch (e) { AC = null; snd = null; } if (!sound && AC) AC.suspend().catch(() => {}); }
function toggleSound() { sound = !sound; if (AC) (sound ? AC.resume() : AC.suspend()).catch(() => {}); try { const m = JSON.parse(localStorage.getItem('gtl.settings.v1') || '{}'); m.sound = sound; localStorage.setItem('gtl.settings.v1', JSON.stringify(m)); } catch (e) {} }
// a short burst of filtered noise: footsteps, knocks, wingbeats
function burst(f, q, level, len, type = 'lowpass') { if (!snd || !sound) return; const t = AC.currentTime, g = snd.gain(0), n = snd.filt(type, f, q, g), src = AC.createBufferSource(); src.buffer = snd.noise; src.connect(n); g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len); src.start(t, Math.random() * 2, len + 0.05); src.onended = () => g.disconnect(); }
function tone(type, f0, f1, level, len, delay = 0, attack = 0.005) { if (!snd || !sound) return; const t = AC.currentTime + delay, g = snd.gain(0), o = AC.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + len); o.connect(g); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + len); o.start(t); o.stop(t + len + 0.05); o.onended = () => g.disconnect(); }
let thumpAt = 0;
function thump(v) { if (now - thumpAt < 0.18) return; thumpAt = now; const k = clamp(v / 22, 0.12, 1); burst(260 + v * 18, 0.7, 0.5 * k, 0.25 + k * 0.25); tone('sine', 110, 38, 0.35 * k, 0.28); if (v > 11) burst(3400, 1.5, 0.12 * k, 0.4, 'bandpass'); }
function horn() { if (!started) return; const c = player.car; if (!c) return; const low = c.type === 'bus' || c.type === 'truck' || c.type === 'garbage-truck'; for (const f of low ? [210, 262] : [415, 520]) tone('square', f, f, 0.045, 0.55, 0, 0.02);
  for (const p of peds) { const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz); if (p.m.visible && p.mode === 'rail' && d < 22 && dx * Math.sin(c.h) + dz * Math.cos(c.h) > 0) { p.mode = 'flee'; p.t = 1.6; } } }
// the Westminster Quarters, struck on synthesised bells
const BELL = { g: 415.3, f: 370, e: 329.6, b: 246.9 }, CHANGES = ['gfeb', 'egfb', 'efge', 'gefb', 'bfge'];
function strike(f, delay, level, len) { for (const [m, a, d] of [[0.5, 0.35, 1.3], [1, 1, 1], [1.19, 0.4, 0.7], [2, 0.45, 0.55], [2.74, 0.22, 0.35], [4.07, 0.12, 0.2]]) tone('sine', f * m, f * m * 0.998, level * a, len * d, delay, 0.008); }
function chime(quarter, hour, level) { const set = [[0], [1, 2], [3, 4, 0], [1, 2, 3, 4]][quarter]; let t = 0.1; for (const i of set) { [...CHANGES[i]].forEach((n, k) => { strike(BELL[n], t, level, k === 3 ? 3.2 : 2.2); t += k === 3 ? 1.5 : 0.62; }); t += 0.35; } if (quarter === 3) for (let k = 0; k < hour; k++) strike(164.8, t + 1.4 + k * 2.6, level * 1.5, 4.5); }
function soundUpdate(dt) {
  if (!snd || !sound) return; const t = AC.currentTime, pc = player.car, to = (p, v, k = 0.1) => p.setTargetAtTime(v, t, k);
  const v = pc ? Math.abs(pc.spd) : 0, gas = pc ? (K('forward') || K('ArrowUp') || joy.y < -0.2 ? 1 : 0) : 0;
  const GEARS = [0, 8.5, 15, 22.5, 31, 60]; let gear = 0; while (v > GEARS[gear + 1] && gear < 4) gear++;
  const rpm = gear === 0 ? 0.24 + v / GEARS[1] * 0.76 : 0.5 + (v - GEARS[gear]) / (GEARS[gear + 1] - GEARS[gear]) * 0.5, heavy = pc && /bus|truck|ambulance|delivery|van/.test(pc.type), base = heavy ? 52 : pc && /sports/.test(pc.type) ? 105 : 82;
  const f = base * Math.min(1.4, rpm + (gas && v < 1 ? 0.15 : 0));
  to(snd.e1.frequency, f, 0.05); to(snd.e2.frequency, f * 0.5, 0.05); to(snd.e3.frequency, f * 2.015, 0.05); to(snd.engF.frequency, 240 + rpm * 520 + gas * 640);
  to(snd.engG.gain, pc && !pc.sink ? 0.035 + gas * 0.04 + rpm * 0.022 : 0); if (pc && gear !== snd.gear) { if (gear > snd.gear) { snd.engG.gain.cancelScheduledValues(t); snd.engG.gain.setTargetAtTime(0.012, t, 0.015); } snd.gear = gear; }
  const skid = pc && pc.skid || 0; to(snd.tyre.g.gain, skid * 0.2, 0.05); to(snd.tyre.f.frequency, 900 + v * 14);
  to(snd.wind.g.gain, Math.min(0.2, v * v / 6500)); to(snd.wind.f.frequency, 300 + v * 22);
  let busy = 0; for (const c of cars) { if (c === pc || c.sink) continue; const d = Math.hypot(c.x - player.x, c.z - player.z); if (d < 70) busy += Math.min(1, Math.abs(c.spd) / 10) * (1 - d / 70) ** 2; }
  const busyAmt = Math.min(0.16, busy * 0.1), cityAmb = night ? 0.045 : 0.095;
  if (snd.real.city) { to(snd.traffic.g.gain, 0, 0.4); to(snd.hum.g.gain, 0, 0.4); to(snd.real.city.g.gain, Math.min(0.28, cityAmb + busyAmt * 1.1), 0.35); }
  else { to(snd.traffic.g.gain, busyAmt, 0.3); to(snd.hum.g.gain, night ? 0.025 : 0.055, 1); }
  const wet = river ? clamp(1 - (Math.hypot(river[0] - player.x, river[1] - player.z) - 40) / 110, 0, 1) : 0;
  if (snd.real.river) { to(snd.water.g.gain, 0, 0.3); to(snd.real.river.g.gain, wet * 0.18, 0.3); }
  else to(snd.water.g.gain, wet * (0.028 + 0.022 * Math.sin(now * 1.7) * Math.sin(now * 0.63)), 0.2);
  if (snd.real.rain) { to(snd.rain.g.gain, 0, 0.4); to(snd.real.rain.g.gain, raining ? 0.22 + 0.03 * Math.sin(now * 0.7) : 0, 0.9); }
  else to(snd.rain.g.gain, raining ? 0.035 + 0.01 * Math.sin(now * 0.9) : 0, 0.9);
  const inParkAmt = !night && !raining && v < 12 && (gGet(tGrid, player.x, player.z).length > 2 || data.g.some(p => pip(p, player.x, player.z))) ? 1 : 0;
  if (snd.real.park) to(snd.real.park.g.gain, inParkAmt * 0.14, 0.8);
  // Underground rumble and the station chime when near a Tube entrance, plus rain on the pavement
  let nearTube = 1e9; if (town && town.stations) for (const s of town.stations) { const d = Math.hypot(s.x - player.x, s.z - player.z); if (d < nearTube) nearTube = d; }
  to(snd.rumble.g.gain, nearTube < 45 ? (1 - nearTube / 45) * 0.042 : 0, 0.5);
  if (nearTube < 30) { snd.tubeChime -= dt; if (snd.tubeChime <= 0) { snd.tubeChime = 16 + rand() * 16; tone('sine', 659.3, 659.3, 0.028, 0.55, 0.05); tone('sine', 523.3, 523.3, 0.028, 0.7, 0.62); } }
  // Surface-matched footsteps: soft grass brush, crisp Yorkstone tap, tight tarmac slap, splashy wet patter
  if (!pc && player.spd > 0 && !player.swim) {
    const s = Math.floor(player.m.userData.phase / PI);
    if (s !== snd.step) {
      snd.step = s;
      const run = player.spd > 4, onRd = onRoad(player.x, player.z, 0.1), onGr = !onRd && gGet(bGrid, player.x, player.z).length === 0 && data.g.some(p => pip(p, player.x, player.z));
      if (wetU.value > 0.5) burst(2200 + rand() * 500, 0.9, run ? 0.15 : 0.08, 0.095, 'bandpass');
      else if (onGr) burst(420 + rand() * 140, 0.6, run ? 0.12 : 0.06, 0.11, 'lowpass');
      else if (onRd) burst(1220 + rand() * 260, 0.85, run ? 0.14 : 0.075, 0.065, 'bandpass');
      else burst(880 + rand() * 240, 0.9, run ? 0.15 : 0.08, 0.075, 'lowpass');
    }
  }
  if (!pc && player.swim && rand() < dt * 3) burst(700 + rand() * 700, 0.8, 0.1, 0.3, 'bandpass');
  snd.bird -= dt; if (snd.bird < 0) { snd.bird = 1.2 + rand() * 5; if (!night && !raining && v < 12 && gGet(tGrid, player.x, player.z).length > 2) { const base = 3000 + rand() * 1800, n = 2 + (rand() * 4 | 0); for (let i = 0; i < n; i++) tone('sine', base * (1 + rand() * 0.18), base * (0.82 + rand() * 0.4), 0.014, 0.07 + rand() * 0.06, i * 0.13); } }
  const ben = LM['Elizabeth Tower'] || LM['Big Ben'];
  if (ben) { const d = Math.hypot(ben.x - player.x, ben.z - player.z), level = 0.085 * clamp(1 - (d - 60) / 700, 0, 1), clock = new Date(), q = Math.floor(clock.getMinutes() / 15), stamp = clock.getHours() * 4 + q;
    if (snd.welcome > 0) { snd.welcome -= dt; if (snd.welcome <= 0 && level > 0.01) chime(0, 0, level * 0.8); }
    if (stamp !== snd.quarter) { if (snd.quarter >= 0 && level > 0.005) chime((q + 3) % 4, (clock.getHours() % 12) || 12, level); snd.quarter = stamp; } }
}

// ---------- car enter / exit ----------
// 1 for the driver's side (the right), -1 if a wall or the river leaves only the passenger side
function doorSide(c, d) { const x = c.x - Math.cos(c.h) * d, z = c.z + Math.sin(c.h) * d; return buildingAt(x, z) || (inWaterRaw(x, z) && deckAt(x, z) === null) ? -1 : 1; }
function toggleCar() {
  if (!started) return;
  if (player.car) { const c = player.car; if (Math.hypot(c.vx, c.vz) > 9) return;
    player.car = null; c.mode = 'loose'; c.driver = false; player.gy = c.gy; player.sy = player.q = player.px = undefined; const k = doorSide(c, 2.1); player.x = c.x - Math.cos(c.h) * 2.1 * k; player.z = c.z + Math.sin(c.h) * 2.1 * k; collide(player, 0.4); player.m.visible = true; player.h = c.h; return; }
  let best = null, bd = 5; for (const c of cars) { if (c.sink) continue; const d = Math.hypot(c.x - player.x, c.z - player.z); if (d < bd) { bd = d; best = c; } }
  if (!best || player.swim) return;
  if (best.driver) { const p = peds.find(q => !q.m.visible) || newPed(); p.m.visible = true; p.gy = best.gy; p.px = undefined; const k = doorSide(best, 2.2); p.x = best.x - Math.cos(best.h) * 2.2 * k; p.z = best.z + Math.sin(best.h) * 2.2 * k; p.y = 0; p.mode = 'wander'; p.t = 0; p.m.rotation.set(0, 0, 0); }
  if (best.mode === 'ai') { const o = railPos(carNet, best.rail, 0, {}); best.vx = o.dx * best.spd; best.vz = o.dz * best.spd; best.pitch = undefined; }
  if (best.over) right(best);
  best.mode = 'player'; best.driver = true; player.car = best; player.m.visible = false;
}

// ---------- car physics ----------
let shake = 0;
// Once off the traffic rails a car is a body on four sprung wheels: it leans on slopes, bumps over kerbs, flies off
// drops and, hit hard enough from the side, rolls over. Each wheel pushes up by how far the ground has squeezed it.
const SPRING = 45, DAMP = 3.4, FALL = 11, SAG = FALL / (4 * SPRING);
const frame4 = c => c.type === 'bus' ? [3, 1.05, 4.2] : c.type === 'truck' || c.type === 'garbage-truck' ? [2, 0.95, 2.8] : c.type === 'van' || c.type === 'delivery' || c.type === 'ambulance' ? [1.5, 0.85, 2.2] : [1.35, 0.8, 1.45];   // half wheelbase, half track, height
const rollLift = c => { if (!c.over) return 0; const [, tw, tall] = frame4(c); return (1 - Math.cos(c.roll)) / 2 * tall + Math.abs(Math.sin(c.roll)) * tw; };
const wet = c => inWater(c.x, c.z, c.gy) && !(c.air && c.sy > waterY(c.x, c.z) + 0.4);
function suspend(c, dt) {
  const [wb, tw] = frame4(c), fx = Math.sin(c.h), fz = Math.cos(c.h);
  const under = ref => [[wb, tw], [wb, -tw], [-wb, tw], [-wb, -tw]].map(([al, sd]) => { const x = c.x + fx * al + fz * sd, z = c.z + fz * al - fx * sd; return { al, sd, y: groundAt(x, z, ref) + lift(x, z) }; });
  if (c.pitch === undefined || c.sy === undefined || Math.hypot(c.x - c.wx, c.z - c.wz) > 5) {   // just arrived: stand it on the ground
    const y = settle(c), w = under(c.gy); c.sy = y; c.vy = c.wp = c.wr = c.airT = 0; c.air = c.over = false; c.roll = 0; c.pitch = clamp(Math.atan2((w[2].y + w[3].y - w[0].y - w[1].y) / 2, wb * 2), -0.3, 0.3); c.wg = w.map(q => q.y); }
  c.wx = c.x; c.wz = c.z;
  const ref = Math.max(c.gy === undefined ? 99 : c.gy, c.sy); c.gy = groundAt(c.x, c.z, ref);
  if (c.over) return tumble(c, dt);
  const wheels = under(Math.max(c.gy, c.sy)); let touching = 0;
  const speeds = wheels.map((q, i) => clamp((q.y - c.wg[i]) / dt, -3, 3)); c.wg = wheels.map(q => q.y);
  const fell = c.vy;
  for (let n = 0; n < 2; n++) { const h = dt / 2; let up = -FALL, tip = 0, lean = 0; touching = 0;
    wheels.forEach((q, i) => { const comp = q.y - (c.sy - q.al * Math.sin(c.pitch) + q.sd * Math.sin(c.roll)); if (comp <= -SAG) return; touching++;
      const f = Math.max(0, SPRING * (Math.min(comp, 0.3) + SAG) + DAMP * (speeds[i] - (c.vy - q.al * c.wp + q.sd * c.wr))); up += f; tip -= f * q.al / (1.2 * wb * wb); lean += f * q.sd / (1.2 * tw * tw);
      if (comp > 0.2) { c.sy += (comp - 0.2) * 0.3; if (c.vy < 0) c.vy *= 0.5; } });                    // bottomed out
    c.vy += up * h; c.wp += tip * h; c.wr += lean * h; if (!touching) { c.wp *= 1 - 0.3 * h; c.wr *= 1 - 0.2 * h; }
    c.sy += c.vy * h; c.pitch += c.wp * h; c.roll += c.wr * h; }
  if (c.sy < c.gy - 0.25) { c.sy = c.gy; c.vy = Math.max(0, c.vy); }
  c.pitch = clamp(c.pitch, -1, 1);
  if (touching && c.airT > 0.25 && fell < -3.5) { const hard = -fell - 3.5; hurt(c, hard * 6); const keep = 1 - Math.min(0.35, hard * 0.06); c.vx *= keep; c.vz *= keep; if (c === player.car) { shake = Math.min(1, hard / 6); thump(6 + hard * 3); } }
  c.airT = touching ? 0 : c.airT + dt; c.air = c.airT > 0.08;
  if (Math.abs(c.roll) > 0.9) { c.over = true; c.overT = 0; c.air = false; }
}
// past the point of no return: it rolls until it comes to rest on its wheels, a side or the roof
function tumble(c, dt) {
  const floor = c.gy + lift(c.x, c.z); c.vy -= FALL * dt; c.sy += c.vy * dt; let down = false;
  if (c.sy <= floor) { c.sy = floor; down = true; if (c.vy < -3) { c.vy *= -0.25; if (c === player.car) thump(8); } else c.vy = 0; }
  c.air = !down; c.pitch *= Math.exp(-3 * dt);
  if (down) { c.wr += -9 * Math.sin(4 * c.roll) * dt; c.wr *= Math.exp(-1.5 * dt); const keep = Math.exp(-1.1 * dt); c.vx *= keep; c.vz *= keep; }
  c.roll += c.wr * dt; c.roll = Math.atan2(Math.sin(c.roll), Math.cos(c.roll));
  const still = down && Math.abs(c.wr) < 0.6 && Math.hypot(c.vx, c.vz) < 1.5;
  if (down && Math.abs(c.roll) < 0.3 && Math.abs(c.wr) < 2) { c.over = false; c.roll *= 0.5; return; }
  c.overT = still ? c.overT + dt : 0;
  if (c.overT > 4 && c.driver && c !== player.car) right(c);
}
function right(c) { c.over = false; c.roll = c.pitch = c.wr = c.wp = 0; c.vy = 2.5; c.sy += 0.25; c.airT = 0; }
// a knock that sets the body rocking: (dx, dz) is the way the blow pushes the car, strength in m/s
function rock(c, dx, dz, strength) {
  if (c.mode === 'ai' || c.pitch === undefined || now - c.rocked < 0.4) return; c.rocked = now; const fx = Math.sin(c.h), fz = Math.cos(c.h), side = dx * fz - dz * fx, ahead = dx * fx + dz * fz, k = strength / Math.sqrt(heft(c));
  c.wr += side * k * 0.42; c.wp += ahead * k * 0.1; c.vy += Math.min(3, k * 0.09);
}
const reach = c => c.type === 'bus' ? 3.9 : c.type === 'truck' || c.type === 'garbage-truck' ? 1.9 : 1.15;
// points along a vehicle that are tested against the world, ends first; close enough together that nothing slips between
const HULLS = { bus: [3.9, -3.9, 2.6, -2.6, 1.3, -1.3, 0], lorry: [1.9, -1.9, 0.63, -0.63], car: [1.15, -1.15, 0] };
const hull = c => c.type === 'bus' ? HULLS.bus : c.type === 'truck' || c.type === 'garbage-truck' ? HULLS.lorry : HULLS.car;
function collideCar(c) {
  const at = hull(c), far = at[0], fx = Math.sin(c.h), fz = Math.cos(c.h); let nx = 0, nz = 0, turn = 0; if (!c.ends || c.ends.length !== at.length) c.ends = at.map(() => ({}));
  at.forEach((k, i) => { const e = c.ends[i], x = c.x + fx * k, z = c.z + fz * k, probe = { x, z, gy: c.gy, maxV: c.maxV, vx: c.vx, vz: c.vz, swim: false, px: e.x, pz: e.z, car: c };
    const n = collide(probe, 1.1); e.x = probe.x; e.z = probe.z; if (!n) return;
    const dx = probe.x - x, dz = probe.z - z, along = dx * fx + dz * fz, side = dx * fz - dz * fx;
    // a shove at one end partly moves the car and partly turns it
    c.x += fx * along + fz * side * 0.6; c.z += fz * along - fx * side * 0.6; turn += side * 0.4 * k / (far * far); nx += n[0]; nz += n[1]; });
  c.h += clamp(turn, -0.07, 0.07);
  const l = Math.hypot(nx, nz); return l > 1e-6 ? [nx / l, nz / l] : null;
}
const hurt = (c, n) => { c.dmg = Math.min(100, (c.dmg || 0) + n); };
const health = c => 1 - 0.65 * clamp(((c.dmg || 0) - 25) / 75, 0, 1);   // how much of its engine a damaged car still has
const heft = c => c.type === 'bus' ? 4.5 : c.type === 'truck' || c.type === 'garbage-truck' ? 3 : c.type === 'van' || c.type === 'delivery' || c.type === 'ambulance' || c.type === 'minivan' || c.type === 'pickup' ? 1.4 : 1;
const FEEL = { bus: [0.55, 0.62, 1.5], truck: [0.62, 0.68, 1.35], 'garbage-truck': [0.55, 0.66, 1.35], delivery: [0.72, 0.8, 1.25], ambulance: [0.9, 0.84, 1.15], van: [0.82, 0.85, 1.2], taxi: [0.92, 1.12, 1], 'sedan-sports': [1.2, 1.08, 0.65], 'hatchback-sports': [1.15, 1.12, 0.75], suv: [0.95, 0.92, 1.2], compact: [0.88, 1.15, 0.9], wagon: [1, 0.98, 1], minivan: [0.85, 0.86, 1.2], pickup: [0.95, 0.85, 1.2], sports: [1.3, 1.15, 0.55], 'suv-luxury': [1, 0.9, 1.15], police: [1.1, 1.02, 0.85], sedan: [1, 1, 1] };
const PLAIN = [1, 1, 1];
function drive(c, thr, steer, hb, dt) {
  const mine = c.mode === 'player', [power, nimble] = mine ? FEEL[c.type] || PLAIN : PLAIN;
  let rate = 0;
  const fx = Math.sin(c.h), fz = Math.cos(c.h), lx = fz, lz = -fx, well = health(c);
  let vf = c.vx * fx + c.vz * fz, vl = c.vx * lx + c.vz * lz; const was = vf, flying = c.air || c.over;
  if (flying) { if (c.over && c === player.car && thr && c.overT > 0.6) right(c); c.h += (c.air ? (c.yaw || 0) * 0.5 : 0) * dt; c.x += c.vx * dt; c.z += c.vz * dt; c.skid = 0; }
  else {
  if (thr > 0) vf += (vf < 0 ? 28 : (mine ? 16.5 * power : 14) * well * Math.max(-0.5, 1 - Math.max(0, vf) / (c.maxV * well))) * thr * dt;
  else if (thr < 0) vf += (vf > 0.5 ? -30 : -9 * (vf < -14 ? 0 : 1)) * -thr * dt;
  else vf -= Math.sign(vf) * Math.min(Math.abs(vf), 2.5 * dt);
  if (hb) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 9 * dt);
  if (c.pitch && (thr || Math.abs(vf) > 1)) vf += 5 * Math.sin(c.pitch) * dt;   // downhill helps, uphill drags
  // tyres let go when asked for too much, then bite again as the slide dies away
  const slide = Math.abs(vl), grip = hb ? (mine ? 1.5 : 1.2) : mine && slide > 5 ? 4.2 : mine ? 8 : 9;
  vf *= 1 - 0.05 * dt; vl *= Math.exp(-grip * dt);
  // the wheel winds on progressively and snaps back to centre quicker
  c.steer += (steer - c.steer) * Math.min(1, dt * (!mine ? 10 : Math.abs(steer) > Math.abs(c.steer) && steer * c.steer >= 0 ? 6 : 12));
  rate = c.steer * (2.3 / (1 + Math.abs(vf) / 28)) * clamp(vf / 6, -1, 1) * (hb ? (mine ? 1.55 : 1.35) : 1) * nimble;
  if (mine && !hb) { const most = 27 / Math.max(8, Math.abs(vf)); rate = clamp(rate, -most, most); }
  c.h += rate * dt;
  if (mine && hb && Math.abs(vf) > 7) vl -= rate * vf * 0.34 * dt;
  c.vx = fx * vf + lx * vl; c.vz = fz * vf + lz * vl;
  c.x += c.vx * dt; c.z += c.vz * dt;
  }
  const n = collideCar(c);
  if (n) { const vn = c.vx * n[0] + c.vz * n[1]; if (vn < 0) {
      // lose the speed going into the wall (with a little bounce off a hard knock), and scrub some off along it
      const hit = -vn, bounce = hit > 4 ? 0.2 : 0; c.vx -= n[0] * vn * (1 + bounce); c.vz -= n[1] * vn * (1 + bounce);
      const tx = c.vx - n[0] * -vn * bounce, tz = c.vz - n[1] * -vn * bounce, along = Math.hypot(tx, tz);
      if (along > 0.01) { const lose = Math.min(along, hit * 0.3) / along; c.vx -= tx * lose; c.vz -= tz * lose; }
      if (hit > 8) { hurt(c, (hit - 8) * 1.3 / Math.sqrt(heft(c))); rock(c, n[0], n[1], hit - 8); }
      if (c === player.car) { if (hit > 12) shake = Math.min(1, hit / 30); if (hit > 3) thump(hit); } } }
  c.spd = n || flying ? c.vx * Math.sin(c.h) + c.vz * Math.cos(c.h) : vf;
  if (mine && !flying) { c.lat = vl; c.yaw = rate; c.acc = (vf - was) / dt; c.skid = Math.abs(vf) + Math.abs(vl) < 4 ? 0 : Math.max(clamp((Math.abs(vl) - 3) / 6, 0, 1), hb && Math.abs(vf) > 7 ? 0.7 : 0, thr < 0 && was > 14 ? 0.45 : 0); }
}
// black marks left on the road by sliding tyres
const SKIDS = 700, skidMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.22, 1).rotateX(-PI / 2), new THREE.MeshBasicMaterial({ color: 0x060606, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }), SKIDS);
skidMesh.frustumCulled = false; skidMesh.count = 0; scene.add(skidMesh);
let skidNext = 0; const skidLast = [null, null], skidDm = new THREE.Object3D();
function skidUpdate(c) {
  if (!c || !c.skid || c.sink) { skidLast[0] = skidLast[1] = null; return; }
  const fx = Math.sin(c.h), fz = Math.cos(c.h), back = c.type === 'bus' ? 3.2 : 1.45;
  [-0.78, 0.78].forEach((side, i) => { const x = c.x - fx * back + fz * side, z = c.z - fz * back - fx * side, q = skidLast[i];
    if (!q) { skidLast[i] = [x, z]; return; } const dx = x - q[0], dz = z - q[1], l = Math.hypot(dx, dz); if (l < 0.35) return;
    if (l < 3) { const y = groundAt(x, z, c.gy) + lift(x, z) + 0.035; skidDm.position.set((x + q[0]) / 2, y, (z + q[1]) / 2); skidDm.rotation.set(0, Math.atan2(dx, dz), 0); skidDm.scale.set(1, 1, l + 0.08); skidDm.updateMatrix(); skidMesh.setMatrixAt(skidNext, skidDm.matrix); skidNext = (skidNext + 1) % SKIDS; skidMesh.count = Math.max(skidMesh.count, skidNext || SKIDS); skidMesh.instanceMatrix.needsUpdate = true; }
    skidLast[i] = [x, z]; });
}

// ---------- knocking things over ----------
const loosened = [], GONE = new THREE.Matrix4().makeScale(0, 0, 0), UP = new THREE.Vector3(0, 1, 0), tipAxis = new THREE.Vector3(), tipQ = new THREE.Quaternion(), yawQ = new THREE.Quaternion();
function redraw(block) { if (!block.objs) return; for (const o of block.objs) { scene.remove(o); if (o.userData.shared) o.dispose(); else o.geometry.dispose(); } block.objs = block.build(); block.objs.forEach(freeze); }
// a car has run into a piece of street furniture: if it was going fast enough the piece gives way (and the car carries on)
function knock(piece, c, tx, tz) {
  const B = BREAKS[piece.kind], v = Math.hypot(c.vx, c.vz), mass = heft(c);
  if (v < B[0] / Math.sqrt(mass) || c.vx * tx + c.vz * tz <= 0) return false;
  piece.down = true;
  const saved = piece.sims.map(([im, i]) => { const m = new THREE.Matrix4(); im.getMatrixAt(i, m); im.setMatrixAt(i, GONE); im.instanceMatrix.needsUpdate = true; return m; });
  redraw(piece.block);
  const info = piece.part(), [x, y, z, h] = info.at(piece.q), K = kit.city.collector(), g = new THREE.Group(); K.place(info.m, [0, 0, 0], 1, 0, 1, 1, 1, {}); for (const o of K.finish(scene, true)) g.add(o); scene.add(g); g.position.set(x, y, z); g.rotation.y = h;
  const ux = c.vx / v, uz = c.vz / v;
  loosened.push({ piece, saved, g, x, y, z, h, vx: c.vx * B[5] * 1.4, vz: c.vz * B[5] * 1.4, vy: (1.5 + v * 0.12) * B[6], ux, uz, tip: 0.05, spin: (1.5 + v * 0.18) / Math.max(1, B[4] * 0.45), when: now });
  const cost = B[1] / mass; c.vx *= 1 - cost; c.vz *= 1 - cost; hurt(c, B[2] / mass); if (c.pitch !== undefined) { c.wp += B[1] * v * 0.06 / mass; c.vy += B[1] * v * 0.07 / mass; c.wr += (tx * Math.cos(c.h) - tz * Math.sin(c.h)) * B[1] * v * -0.12 / mass; }
  if (c === player.car) { thump(v * (0.35 + B[1])); shake = Math.max(shake, Math.min(0.7, B[1] * v / 14)); }
  return true;
}
function putBack(k) { const q = loosened[k]; q.piece.down = false; q.piece.sims.forEach(([im, i], n) => { im.setMatrixAt(i, q.saved[n]); im.instanceMatrix.needsUpdate = true; }); scene.remove(q.g); q.g.children.forEach(o => o.dispose()); redraw(q.piece.block); loosened.splice(k, 1); }
function moveLoose(dt) {
  for (let k = loosened.length - 1; k >= 0; k--) { const q = loosened[k], B = BREAKS[q.piece.kind];
    if (!q.still) { q.vy -= 9.8 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; const floor = groundAt(q.x, q.z, q.y + 0.5);
      if (q.y <= floor) { q.y = floor; q.vy = q.vy < -2.5 ? -q.vy * 0.25 : 0; const drag = Math.exp(-3.5 * dt); q.vx *= drag; q.vz *= drag; }
      q.spin += Math.sin(q.tip) * 13 / Math.max(1, B[4]) * dt; q.tip += q.spin * dt; if (q.tip >= PI / 2) { q.tip = PI / 2; q.spin = q.spin > 1.5 ? -q.spin * 0.22 : 0; }
      q.still = q.tip > 1.55 && q.spin === 0 && q.y <= floor + 0.01 && Math.hypot(q.vx, q.vz) < 0.15;
      tipAxis.set(q.uz, 0, -q.ux); tipQ.setFromAxisAngle(tipAxis, q.tip); yawQ.setFromAxisAngle(UP, q.h); q.g.quaternion.multiplyQuaternions(tipQ, yawQ); q.g.position.set(q.x, q.y + Math.sin(q.tip) * B[3] * 0.8, q.z); }
    // the council has it back up once you are well away
    if ((now - q.when > 20 && Math.hypot(q.piece.x - player.x, q.piece.z - player.z) > 160) || (k === 0 && loosened.length > 60)) putBack(k); }
}

// ---------- smoke ----------
const puffTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 2, 32, 32, 31); r.addColorStop(0, 'rgba(255,255,255,0.85)'); r.addColorStop(0.55, 'rgba(255,255,255,0.4)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
const puffs = []; let puffNext = 0;
function smoke(dt) {
  for (const c of cars) { if ((c.dmg || 0) < 45 || c.sink || Math.hypot(c.x - player.x, c.z - player.z) > 90) continue; c.puff = (c.puff || 0) - dt; if (c.puff > 0) continue; c.puff = c.dmg > 80 ? 0.07 : 0.16;
    let q = puffs[puffNext]; if (!q) { q = puffs[puffNext] = { m: new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, transparent: true, depthWrite: false })), age: 9 }; scene.add(q.m); } puffNext = (puffNext + 1) % 70;
    const nose = c.over ? 0 : reach(c) + 0.75, tall = c.over ? rollLift(c) + 1.2 : c.type === 'bus' || c.type === 'truck' ? 1.7 : 1.25, dark = c.dmg > 80 ? 0.035 : 0.45; q.m.material.color.setScalar(dark); q.m.position.set(c.x + Math.sin(c.h) * nose + (Math.random() - 0.5) * 0.5, (c.sy === undefined ? 0 : c.sy) + tall, c.z + Math.cos(c.h) * nose + (Math.random() - 0.5) * 0.5); q.age = 0; q.m.visible = true; }
  for (const q of puffs) { if (!q.m.visible) continue; q.age += dt; if (q.age > 2.2) { q.m.visible = false; continue; } q.m.position.y += dt * 1.3; q.m.position.x += dt * 0.35; q.m.scale.setScalar(0.5 + q.age * 1.3); q.m.material.opacity = 0.9 * (1 - q.age / 2.2) * Math.min(1, q.age * 8); }
}

// ---------- route finding: A* over the road network ----------
function netVertex(net, x, z) { let best = null, bd = 1e9; for (let r = 0; r <= 4 && !(best && r > 1); r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) { if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue; for (const [li, k] of gGet(net.sg, x + i * CELL, z + j * CELL)) for (const v of [k, k + 1]) { const q = net.lines[li].p[v], d = Math.hypot(q[0] - x, q[1] - z); if (d < bd) { bd = d; best = [li, v]; } } } return best; }
function route(net, x, z, tx, tz, tries = 2500, lawful = false) {
  const a = netVertex(net, x, z), b = netVertex(net, tx, tz); if (!a || !b) return null;
  const pt = n => net.lines[n[0]].p[n[1]], key = n => n[0] * 4096 + n[1], goal = pt(b), h = n => Math.hypot(pt(n)[0] - goal[0], pt(n)[1] - goal[1]);
  const heap = [], push = e => { let i = heap.push(e) - 1; while (i > 0) { const u = (i - 1) >> 1; if (heap[u].f <= e.f) break; heap[i] = heap[u]; i = u; } heap[i] = e; };
  const pop = () => { const top = heap[0], e = heap.pop(); if (heap.length) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1].f < heap[c].f) c++; if (heap[c].f >= e.f) break; heap[i] = heap[c]; i = c; } heap[i] = e; } return top; };
  const cost = new Map([[key(a), 0]]); push({ n: a, g: 0, f: h(a), up: null });
  let near = heap[0];
  for (let it = 0; it < tries && heap.length; it++) { const e = pop(); if (e.g > cost.get(key(e.n))) continue; if (h(e.n) < h(near.n)) near = e; if (h(e.n) < 4) { near = e; break; }
    const [li, i] = e.n, p = net.lines[li].p, next = net.neighbors(p[i], li); if (i > 0 && (!lawful || net.legal(li, -1))) next.push([li, i - 1]); if (i < p.length - 1 && (!lawful || net.legal(li, 1))) next.push([li, i + 1]);
    for (const n of next) { const g = e.g + Math.hypot(pt(n)[0] - p[i][0], pt(n)[1] - p[i][1]) + 0.1, k = key(n); if (!(cost.get(k) <= g)) { cost.set(k, g); push({ n, g, f: g + h(n), up: e }); } } }
  const out = []; for (let e = near; e; e = e.up) out.push(pt(e.n)); return out.reverse();
}
function clearLine(x, z, tx, tz) { const d = Math.hypot(tx - x, tz - z), n = Math.ceil(d / 2.5); for (let i = 1; i < n; i++) { const px = x + (tx - x) * i / n, pz = z + (tz - z) * i / n; if (buildingAt(px, pz) && roadGap(px, pz)[0] > 0) return false; if (inWaterRaw(px, pz) && deckAt(px, pz) === null) return false; } return true; }
// ---------- following a lane ----------
// The rail position steps sideways wherever lanes meet, so whoever follows it keeps the difference as an
// offset and walks or steers it away over the next moment.
const was = {}, is = {};
// the nearest thing in a driver's way within stopping distance: how far off the front bumper it is, and what it is
function lookAhead(c, o) {
  const front = reach(c) + 1.15, look = 5 + c.spd * c.spd / 12, broad = c.type === 'bus' ? 0.95 : 0, hx = Math.sin(c.h), hz = Math.cos(c.h), bent = hx * o.dx + hz * o.dz < 0.96; let gap = 1e9, who = null;
  const along = (rx, rz, dx, dz, wide, size, what) => { const f = rx * dx + rz * dz; if (f <= 0 || Math.abs(rx * dz - rz * dx) >= wide + broad) return; const g = f - front - size; if (g < look && g < gap) { gap = g; who = what; } };
  const see = (x, z, wide, size, what) => { const rx = x - c.x, rz = z - c.z; along(rx, rz, o.dx, o.dz, wide, size, what); if (bent && rx * rx + rz * rz < (front + 6) * (front + 6)) along(rx, rz, hx, hz, wide, size, what); };
  for (const q of cars) { if (q === c || q.sink || Math.abs(q.x - c.x) > look + 14 || Math.abs(q.z - c.z) > look + 14 || (c.ghost > 0 && (!c.pass || c.pass === q)) || (q.mode === 'ai' && q.id > c.id && Math.abs(q.x - c.x) < 2 && Math.abs(q.z - c.z) < 2)) continue; const k = reach(q), sx = Math.sin(q.h), sz = Math.cos(q.h), wide = q.mode === 'ai' && sx * o.dx + sz * o.dz < -0.85 ? 1.45 : 1.95;
    for (const j of q.type === 'bus' ? [1, 0.5, 0, -0.5, -1] : [1, 0, -1]) see(q.x + sx * k * j, q.z + sz * k * j, wide, 1.1, q); }
  if (!player.car && !player.swim) see(player.x, player.z, 1.45, 0.4, player);
  for (const p of peds) if (p.m.visible && p.mode !== 'out' && Math.abs(p.x - c.x) < look + 8 && Math.abs(p.z - c.z) < look + 8) see(p.x, p.z, 1.45, 0.4, p);
  for (const s of gGet(stopGrid, c.x, c.z)) { const align = s.dx * o.dx + s.dz * o.dz; if (!s.on.has(c.rail.li) || Math.abs(align) < 0.8 || s.only * align < 0) continue;
    const rx = s.x - c.x, rz = s.z - c.z, g = rx * o.dx + rz * o.dz - front - s.back; if (g < -1.2 || g >= look || g >= gap || Math.abs(rx * o.dz - rz * o.dx) > s.w / 2 + 0.5) continue;
    const v = lightState(s.phase); if (v === 'green' || (v === 'amber' && g < c.spd * c.spd / 14)) continue; gap = g; who = s; }
  // road furniture and parked vehicles already in the collision grid: slow and steer round them instead of phasing through
  for (const t of gGet(tGrid, c.x, c.z)) { const piece = t[3]; if (piece && piece.down) continue; if (Math.abs(t[0] - c.x) > look + 10 || Math.abs(t[1] - c.z) > look + 10) continue;
    const rad = t[2], rx = t[0] - c.x, rz = t[1] - c.z, f = rx * o.dx + rz * o.dz; if (f <= 0 || Math.abs(rx * o.dz - rz * o.dx) >= rad + 0.55) continue;
    const g = f - front - rad; if (g < look && g < gap) { gap = g; who = { obstacle: true, kind: piece ? piece.kind : 'parked', x: t[0], z: t[1] }; } }
  return [gap, who];
}
// would moving from one spot to the next put somebody in front of a moving car?
function stepsOut(x0, z0, x1, z1) {
  for (const c of cars) { if (c.sink || Math.abs(c.x - x1) > 30 || Math.abs(c.z - z1) > 30) continue; const v = Math.hypot(c.vx, c.vz); if (v < 1.2) continue; const ux = c.vx / v, uz = c.vz / v, side = (x, z) => Math.abs((x - c.x) * uz - (z - c.z) * ux), f = (x1 - c.x) * ux + (z1 - c.z) * uz;
    if (f > 0 && f < reach(c) + 1.4 + v * 1.1 && side(x1, z1) < 1.5 && side(x1, z1) < side(x0, z0) - 0.001) return true; }
  return false;
}
// push a walker out of a vehicle's body; true if they were inside it
function offCar(o, c, r) {
  const k = reach(c) + (c.type === 'bus' ? 0.4 : 0.15), fx = Math.sin(c.h), fz = Math.cos(c.h), q = closestOnSeg(c.x - fx * k, c.z - fz * k, c.x + fx * k, c.z + fz * k, o.x, o.z), dx = o.x - q[0], dz = o.z - q[1], d = Math.hypot(dx, dz);
  if (d >= r || d <= 0.01) return false; nudge(o, q[0] + dx / d * r - o.x, q[1] + dz / d * r - o.z); return true;
}
// move a walker; one who is following a path keeps the shove as an offset and wanders back
function nudge(o, dx, dz) { o.x += dx; o.z += dz; if (o.mode === 'rail') { o.ox = (o.ox || 0) + dx; o.oz = (o.oz || 0) + dz; } }
// people lean out of their line to pass lamp posts, bins and trees; only the drawing moves, the walk itself does not
function stepRound(p, dt) {
  let want = 0; const s = Math.sin(p.h), c = Math.cos(p.h);
  for (const t of gGet(tGrid, p.x, p.z)) { if (t[2] > 0.9 || (t[3] && t[3].down)) continue;
    const dx = p.x - t[0], dz = p.z - t[1], f = Math.abs(dx * s + dz * c), l = dx * c - dz * s, need = t[2] + 0.50; if (f > 1.6 || Math.abs(l) >= need) continue;
    const go = (l < 0 ? -1 : 1) * (need - Math.abs(l)) * Math.min(1, 1.25 * (0.5 + 0.5 * Math.cos(f / 1.6 * PI))); if (Math.abs(go) > Math.abs(want)) want = go; }
  p.side = (p.side || 0) + (want - (p.side || 0)) * Math.min(1, dt * 7); return p.side;
}
function followRail(o, net, off, dist, dt, next) {
  railPos(net, o.rail, off(), was); if (next) Object.assign(o.rail, next); else railAdvance(net, o.rail, dist); railPos(net, o.rail, off(), is);
  let jx = is.x - was.x - was.dx * dist, jz = is.z - was.z - was.dz * dist;
  if (Math.hypot(jx, jz) > 0.06) { o.ox = (o.ox || 0) - jx; o.oz = (o.oz || 0) - jz; }
  const m = Math.hypot(o.ox || 0, o.oz || 0);
  if (m > 0) { const left = Math.max(0, m * Math.exp(-0.12 * dist) - dist * 0.32) / m; o.ox *= left; o.oz *= left; }   // only while moving
  const x = is.x + (o.ox || 0), z = is.z + (o.oz || 0), mx = x - o.x, mz = z - o.z;
  // face the way you are actually going
  const aim = Math.hypot(mx, mz) > dist * 0.4 && mx * is.dx + mz * is.dz > 0 ? Math.atan2(mx, mz) : Math.atan2(is.dx, is.dz);
  o.x = x; o.z = z; return aim;
}

// ---------- main loop ----------
let started = false, now = 0, last = performance.now(), spawnT = 0, saveT = 0;
const tmp = {};
function update(dt) {
  autoAtmosphere(dt);
  if (started) { saveT += dt; if (saveT > 15) { saveT = 0; saveGame(); } }
  town.update(dt);
  if (town.inside) return updateIndoors(dt);
  cityMap.update(dt);
  const pc = player.car, held = town.travelling;
  if (pc) {
    player.wasDriving = true;
    let thr = (K('forward') || K('ArrowUp') ? 1 : 0) - (K('back') || K('ArrowDown') ? 1 : 0), st = (K('left') || K('ArrowLeft') ? 1 : 0) - (K('right') || K('ArrowRight') ? 1 : 0), hb = K('handbrake') || joy.brake;
    if (isTouch && (joy.x || joy.y)) { thr = Math.abs(joy.y) > 0.15 ? -joy.y : 0; st = -joy.x; }
    if (held) { thr = st = 0; hb = true; }
    drive(pc, thr, st, hb, dt / 2); drive(pc, thr, st, hb, dt / 2);
    player.x = pc.x; player.z = pc.z; player.gy = pc.gy; player.px = undefined;
    if (!pc.sink && wet(pc)) { pc.sink = 0.01; pc.y = pc.gy; big('Splash!', 'Swim for it', '#7fd3ff'); }
  } else {
    if (player.wasDriving) { player.wasDriving = false; player.vx = player.vz = player.jump = 0; }
    let f = (K('forward') || K('ArrowUp') ? 1 : 0) - (K('back') || K('ArrowDown') ? 1 : 0), s = (K('right') || K('ArrowRight') ? 1 : 0) - (K('left') || K('ArrowLeft') ? 1 : 0);
    if (isTouch && (joy.x || joy.y)) { f = -joy.y; s = joy.x; }
    if (held) f = s = 0;
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw); let mx = fx * f - fz * s, mz = fz * f + fx * s; const l = Math.hypot(mx, mz);
    const wasSwim = player.swim;
    player.swim = inWater(player.x, player.z, player.swim ? -99 : player.gy);
    if (player.swim !== wasSwim) { if (player.swim) { burst(260, 0.8, 0.2, 0.14); big('Swimming', 'WASD to swim · reach the bank to climb out', '#7fd3ff'); } else burst(180, 0.8, 0.12, 0.08); }
    player.swimKick = Math.max(0, (player.swimKick || 0) - dt);
    if (player.swim && K('handbrake') && !held && player.swimKick <= 0) { player.swimKick = 0.55; burst(420, 0.8, 0.09, 0.1); }
    const spd = player.swim ? (2.1 + player.swimKick * 1.8 + ((K('sprint') || K('sprint')) ? 0.7 : 0)) : (K('sprint') || K('sprint') || (isTouch && l > 0.95)) ? 6.5 : 1.7;
    if (l > 0.05) { mx /= Math.max(1, l); mz /= Math.max(1, l); player.h += angDiff(player.h, Math.atan2(mx, mz)) * Math.min(1, dt * 10); } else mx = mz = 0;
    const gain = Math.min(1, dt * (player.jump > 0 ? 1.5 : l > 0.05 ? 9 : 14));
    player.vx = (player.vx || 0) + (mx * spd - (player.vx || 0)) * gain; player.vz = (player.vz || 0) + (mz * spd - (player.vz || 0)) * gain;
    player.x += player.vx * dt; player.z += player.vz * dt; player.spd = Math.hypot(player.vx, player.vz); if (player.spd < 0.15) player.spd = 0;
    if (K('handbrake') && !held && !player.swim && !(player.jump > 0)) { player.jump = 0.001; player.rise = 4.1; }
    if (player.jump > 0) { player.rise -= 12 * dt; player.jump += player.rise * dt; if (player.jump <= 0 || player.swim) { player.jump = 0; burst(220, 0.8, 0.16, 0.1); } }
    collide(player, 0.4);
    for (const c of cars) if (c.spawnGrace <= 0 && Math.abs(player.x - c.x) <= 8 && Math.abs(player.z - c.z) <= 8) offCar(player, c, c.type === 'bus' || c.type === 'truck' || c.type === 'garbage-truck' ? 1.7 : 1.32);
    for (const p of peds) { if (!p.m.visible || p.mode === 'down') continue; const dx = player.x - p.x, dz = player.z - p.z; if (Math.abs(dx) > 0.7 || Math.abs(dz) > 0.7) continue; const d = Math.hypot(dx, dz); if (d >= 0.62 || d < 0.001) continue;
      const push = (0.62 - d) / d, theirs = player.spd > 4 ? 0.75 : 0.45; nudge(player, dx * push * (1 - theirs), dz * push * (1 - theirs)); nudge(p, -dx * push * theirs, -dz * push * theirs); }
    for (const q of gGet(standGrid, player.x, player.z)) { const dx = player.x - q[0], dz = player.z - q[1], d = Math.hypot(dx, dz); if (d < 0.62 && d > 0.001) nudge(player, dx / d * (0.62 - d), dz / d * (0.62 - d)); }
    const py = ride(player, dt);
    if (player.swim) {
      const bob = reducedMotion ? 0 : Math.sin(now * 2.1) * 0.065, stroke = reducedMotion ? 0 : Math.sin(now * 2.8) * 0.05;
      player.m.position.set(player.x, py - 0.26 + bob, player.z);
      player.m.rotation.order = 'YXZ'; player.m.rotation.y = player.h;
      player.m.rotation.x += (1.32 + stroke - player.m.rotation.x) * Math.min(1, dt * 4.5);
      player.m.rotation.z += ((player.h - player.m.rotation.y) * 0 - Math.sin(now * 2.1) * 0.06 - player.m.rotation.z) * Math.min(1, dt * 4);
      player.m.userData.swim = true;
      animPerson(player.m, player.spd, dt, false);
    } else {
      player.m.userData.swim = false;
      player.m.position.set(player.x, py + (player.jump || 0), player.z);
      player.m.rotation.order = 'YXZ'; player.m.rotation.y = player.h;
      player.m.rotation.x += (0 - player.m.rotation.x) * Math.min(1, dt * 8);
      player.m.rotation.z += (0 - player.m.rotation.z) * Math.min(1, dt * 8);
      animPerson(player.m, player.jump > 0 ? 0.6 : player.spd, dt, false);
    }
  }
  for (const c of cars.slice()) {
    if (c.spawnGrace > 0) c.spawnGrace = Math.max(0, c.spawnGrace - dt);
    if (c.sink) { c.sink += dt; c.y -= dt * 1.6; c.vx *= 0.95; c.vz *= 0.95; c.x += c.vx * dt; c.z += c.vz * dt;
      if (c === player.car && c.sink > 1.2) { player.car = null; player.x = c.x; player.z = c.z; player.swim = true; player.gy = waterY(c.x, c.z); player.px = undefined; player.m.visible = true; }
      if (c.sink > 5) { removeCar(c); continue; } }
    else if (c.mode === 'ai') {
      const net = carNet, lane = () => net.lines[c.rail.li].w / 4 - (c.dodge || 0), o = railPos(net, c.rail, lane(), tmp);
      if (c.ghost > 0 && (c.ghost -= dt) <= 0) c.pass = null;
      const [gap, who] = lookAhead(c, o); c.who = who;
      // a queue remembers which light is holding it, so it stops counting as a queue the moment that light turns green
      const light = who && who.signal ? who : who && who.mode === 'ai' && who.held ? who.held : null; c.held = light && lightState(light.phase) !== 'green' ? light : null;
      const waiting = who && !c.held && gap < 2.2 && c.spd < 1.5; c.block = waiting ? c.block + dt : 0;
      if (who && who.obstacle) c.dodging = Math.max(c.dodging || 0, 1.5);
      // a car in the way can be waited out, steered round or, as a last resort, squeezed past; a person is only ever waited for
      if (waiting && who.kind !== undefined && !who.obstacle) { const stuck = who.mode !== 'ai', first = who.who === c && c.id < who.id;
        const seen = Math.hypot(c.x - player.x, c.z - player.z) < 90; if (c.block > (stuck ? 2.5 : first ? (seen ? 6 : 1.5) : seen ? 40 : 14)) { c.block = 0;
          if (!stuck && Math.hypot(c.x - player.x, c.z - player.z) > 110) { placeAiCar(c); continue; }
          if (stuck && !(c.dodging > 0)) c.dodging = 4; c.ghost = 2.5; c.pass = who; } }
      if (waiting && who === player && c.block > 4) { c.dodging = 4; c.block = 0; if (Math.hypot(c.x - player.x, c.z - player.z) < 40) for (const f of [415, 520]) tone('square', f, f, 0.03, 0.4, 0, 0.02); }   // hoot, then steer round you
      if (c.dodging > 0 && c.spd > 1) c.dodging -= dt;
      c.dodge = (c.dodge || 0) + clamp((c.dodging > 0 ? (c.type === 'bus' ? 0.9 : 1.8) : 0) - (c.dodge || 0), -1, 1) * Math.min(1, (0.5 + c.spd * 0.35) * dt);
      const turning = Math.hypot(c.ox || 0, c.oz || 0) > 0.8 || Math.abs(angDiff(c.h, Math.atan2(o.dx, o.dz))) > 0.4;
      // Buses pause briefly at TfL stops that serve their route (only when aligned straight along the kerb).
      const lim = c.rail ? speedLimit(carNet.lines[c.rail.li].tags) : 0, cruise = lim ? Math.min(c.tSpeed, lim) : c.tSpeed;
      let want = Math.min(turning ? Math.min(cruise, 5.5) : cruise, who ? Math.sqrt(14 * Math.max(0, gap - 2.2)) : 1e9);
      if (c.type === 'bus' && c.m.userData.busRoute && !turning) {
        if (c.busWait > 0) { c.busWait -= dt; want = 0; }
        else if ((c.busScan = (c.busScan || 0) - dt) <= 0) {
          c.busScan = 0.2; const sx = Math.sin(c.h), sz = Math.cos(c.h); let hit = null, hd = 1e9;
          for (const s of busStopInfo) {
            if (s === c.lastStop) continue; const dx = s.x - c.x, dz = s.z - c.z; if (dx > 14 || dx < -14 || dz > 14 || dz < -14) continue;
            // Stop at TfL stops along the kerb; a bus whose blind is for another route still pulls in at a shared stop,
            // matching the common London case where several routes serve one stop.
            const ahead = dx * sx + dz * sz, lat = Math.abs(dx * sz - dz * sx);
            if (ahead > 1.5 && ahead < 13 && lat < 5.5 && ahead < hd) { hd = ahead; hit = s; }
          }
          if (hit) { c.busWait = 2.8; c.lastStop = hit; c.busScan = 1; want = 0; }
        }
      }
      c.spd += clamp(want - c.spd, (who ? -22 : -9) * dt, 4 * dt);
      const aim = followRail(c, net, lane, c.spd * dt, dt), swing = angDiff(c.h, aim) * Math.min(1, dt * 5), most = (0.04 + c.spd * 0.34) * dt;
      c.h += clamp(swing, -most, most); c.vx = Math.sin(c.h) * c.spd; c.vz = Math.cos(c.h) * c.spd;
      const far = Math.hypot(c.x - player.x, c.z - player.z); if (far > 185 || (c.rail.lost && far > 55)) placeAiCar(c);
    } else if (c.mode === 'loose') { drive(c, 0, 0, true, dt); if (wet(c)) { c.sink = 0.01; c.y = c.gy; }
      // after a knock, a car with someone in it collects itself and pulls back into its lane
      else if (c.driver && c.kind === 'civ' && !c.over && (c.dmg || 0) < 80) { c.calm = Math.hypot(c.vx, c.vz) < 1 ? (c.calm || 0) + dt : 0; if (c.calm > 2.5) rejoin(c); } }
    if (c.mode === 'gone') { removeCar(c); continue; }
    if (!c.sink) { if (c.mode === 'ai') { ride(c, dt); c.pitch = undefined; c.air = c.over = false; } else suspend(c, dt); }
    // Live vehicle headlights, forward ground glow beams & responsive red brake/tail lights
    const ud = c.m && c.m.userData;
    if (ud && (ud.headMat || ud.lampU)) {
      const lit = !c.sink && (night || raining), sp = Math.hypot(c.vx || 0, c.vz || 0);
      const braking = c.mode === 'player' ? (K('back') || K('ArrowDown') || K('handbrake') || joy.y > 0.25) : (c.mode === 'ai' && (c.spd < 1.2 || !!c.held || (c.who && c.spd < 6)));
      if (ud.lampU) {
        ud.lampU.head.value = lit ? (night ? 3.4 : 1.6) : 0.12;
        ud.lampU.tail.value = c.sink ? 0 : braking ? 2.4 : (lit ? 0.78 : 0.12);
      } else {
        ud.headMat.emissiveIntensity = lit ? (night ? 3.6 : 1.8) : 0.20;
        if (ud.brakeMat) ud.brakeMat.emissiveIntensity = c.sink ? 0 : braking ? 2.4 : (lit ? 0.72 : 0.14);
      }
      if (ud.beam) { ud.beam.visible = lit && c.m.visible && sp < 45; if (ud.beam.visible && ud.beam.material) ud.beam.material.opacity = night ? 0.34 : 0.10; }
    }
  }
  if (player.car) player.gy = player.car.gy;
  for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
    const a = cars[i], b = cars[j]; if (a.mode === 'ai' && b.mode === 'ai') continue;
    if (a.spawnGrace > 0 || b.spawnGrace > 0) continue;
    if (Math.abs(b.x - a.x) > 12 || Math.abs(b.z - a.z) > 12) continue;
    let d = 1e9, dx = 0, dz = 0, ia = 0, ib = 0; for (const i of hull(a)) for (const j of hull(b)) { const ex = b.x + Math.sin(b.h) * j - a.x - Math.sin(a.h) * i, ez = b.z + Math.cos(b.h) * j - a.z - Math.cos(a.h) * i, e = Math.hypot(ex, ez); if (e < d) { d = e; dx = ex; dz = ez; ia = i / reach(a); ib = j / reach(b); } }
    if (d > 2.3 || d < 0.01) continue;
    const nx = dx / d, nz = dz / d, ov = 2.3 - d, rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
    if ((a.ghost > 0 && (!a.pass || a.pass === b)) || (b.ghost > 0 && (!b.pass || b.pass === a))) { if (a.mode !== 'player' && b.mode !== 'player') continue; }
    for (const c of [a, b]) if (c.mode === 'ai' && (rv < -1 || ov > 0.3)) { c.mode = 'loose'; c.driver = true; c.calm = 0; }
    const am = a.mode === 'ai' ? 0 : 1 / heft(a), bm = b.mode === 'ai' ? 0 : 1 / heft(b), tot = am + bm || 1, push = ov * 0.7;
    a.x -= nx * push * am / tot; a.z -= nz * push * am / tot; b.x += nx * push * bm / tot; b.z += nz * push * bm / tot;
    if (rv < 0) { const j2 = -rv * 1.2 / tot; a.vx -= nx * j2 * am; a.vz -= nz * j2 * am; b.vx += nx * j2 * bm; b.vz += nz * j2 * bm;
      // a knock near one end swings that car round
      for (const [c, end, sign, m] of [[a, ia, -1, am], [b, ib, 1, bm]]) if (m && end) c.h += clamp(sign * (nx * Math.cos(c.h) - nz * Math.sin(c.h)) * end * j2 * m * 0.025, -0.12, 0.12);
      if (-rv > 6) for (const [c, sign] of [[a, -1], [b, 1]]) { hurt(c, (-rv - 6) * 1.1 / heft(c)); if (-rv > 9) rock(c, nx * sign, nz * sign, -rv - 7); }
      if (-rv > 10 && (a === pc || b === pc)) shake = Math.min(1, -rv / 25); }
  }
  if (player.car) { player.x = player.car.x; player.z = player.car.z; }
  for (const p of peds) {
    if (!p.m.visible) { if (rand() < 0.02) p.m.visible = placePed(p, 70); continue; }
    let sp = 0;
    const before = { x: p.x, z: p.z, ox: p.ox, oz: p.oz, off: p.off, h: p.h, rail: p.rail && { ...p.rail } };
    if (p.mode === 'rail') { const li = p.rail.li, dir = p.rail.dir; railPos(pedNet, p.rail, p.off, tmp); const ax = tmp.dx, az = tmp.dz, probe = { ...p.rail };
      railAdvance(pedNet, probe, p.spd * dt); railPos(pedNet, probe, p.off, tmp);
      let off = p.off; if (probe.li !== li || probe.dir !== dir) { // turning a corner or turning back: stay on the same side of the walk
        const n = ax * tmp.dx + az * tmp.dz; if (n < -0.45) off = -off;
        railPos(pedNet, probe, off, tmp); if (inTraffic(tmp.x, tmp.z)) { railPos(pedNet, probe, -off, tmp); if (!inTraffic(tmp.x, tmp.z)) off = -off; } }
      const aim = followRail(p, pedNet, () => p.rail.li === li && p.rail.dir === dir ? p.off : off, p.spd * dt, dt, probe); p.off = off; p.h += angDiff(p.h, aim) * Math.min(1, dt * 6); sp = p.spd; }
    else { const away = Math.atan2(p.x - player.x, p.z - player.z); sp = p.mode === 'flee' ? 5.5 : 1.3; if (p.mode === 'flee') p.h += angDiff(p.h, away) * Math.min(1, dt * 4);
      p.x += Math.sin(p.h) * sp * dt; p.z += Math.cos(p.h) * sp * dt; if (collide(p, 0.35)) p.h += 1.2; p.t -= dt; if (p.t < 0) p.mode = 'wander'; }
    if (sp > 0 && stepsOut(before.x, before.z, p.x, p.z)) { Object.assign(p, before); sp = 0; }   // wait for it to pass
    for (const c of cars) { if (c.sink || Math.abs(c.x - p.x) > 8 || Math.abs(c.z - p.z) > 8) continue; const sp3 = Math.hypot(c.vx, c.vz); if (sp3 < 1) offCar(p, c, c.type === 'bus' || c.type === 'truck' || c.type === 'garbage-truck' ? 1.6 : 1.25); if (sp3 < 4) continue; const rx = p.x - c.x, rz = p.z - c.z, sh = Math.sin(c.h), ch = Math.cos(c.h), f = rx * sh + rz * ch, lat = rx * ch - rz * sh;
      if (c.mode === 'ai' && f < reach(c) - 0.2) { offCar(p, c, c.type === 'bus' ? 1.75 : 1.45); continue; }   // walked into its side, or the tail swung round
      if (Math.abs(f) < reach(c) + 1.35 && Math.abs(lat) < (c.mode === 'ai' ? 1.05 : 1.3)) { if (c.mode === 'ai') c.spd *= 0.5; const side = lat >= 0 ? 1 : -1; p.x += ch * side * 0.9; p.z -= sh * side * 0.9; p.mode = 'flee'; p.t = 2.5; p.h = Math.atan2(Math.sin(p.h) + ch * side, Math.cos(p.h) - sh * side); if (c === pc) { c.vx *= 0.9; c.vz *= 0.9; } break; } }
    const dist = Math.hypot(p.x - player.x, p.z - player.z);
    if (dist > 105) p.m.visible = placePed(p, 45);
    const base = ride(p, dt); const side = dist < 70 ? stepRound(p, dt) : 0; p.m.position.set(p.x + Math.cos(p.h) * side, base, p.z - Math.sin(p.h) * side); p.m.rotation.y = p.h; p.m.children[0].visible = dist < 90; animPerson(p.m, sp, dt, dist > 90);
  }
  if (cars.filter(c => c.kind === 'civ').length < TRAFFIC && rand() < 0.05) { const c = newCar('civ'); if (!placeAiCar(c)) removeCar(c); }
  for (const c of cars.slice()) if (c.mode === 'loose' && c !== pc && Math.hypot(c.x - player.x, c.z - player.z) > 350) removeCar(c);
  moveLoose(dt); smoke(dt);
  soundUpdate(dt);
}
// while you are indoors the street waits for you
// while you are indoors the street waits for you
function updateIndoors(dt) {
  town.stepInside(dt);
  soundUpdate(dt);
}
function place(x, z, h) { Object.assign(player, { x, z, h, gy: undefined, px: undefined, sy: undefined, q: undefined, swim: false, vx: 0, vz: 0, jump: 0, spd: 0 }); collide(player, 0.4); player.m.position.set(player.x, settle(player), player.z); player.m.rotation.set(0, h, 0); camYaw = h; camPitch = 0.16; camInit = false; lastLook = now; }
const TELEPORT_BUILD_MS = 50;   // block long enough for the destination to look populated, finish the rest over following frames
function relocateTrafficAround(cx, cz) {
  for (const c of cars) {
    if (c === player.car || c.mode !== 'ai') continue;
    if (Math.hypot(c.x - cx, c.z - cz) < 240) continue;
    for (let tries = 0; tries < 24; tries++) {
      const st = spawnOnNet(carNet, cx, cz, 32, 185); if (!st || (c.type === 'bus' && !busRoad(carNet.lines[st.li]))) continue; st.big = c.type === 'bus';
      const o = railPos(carNet, st, carNet.lines[st.li].w / 4, {});
      if (Math.hypot(o.x - cx, o.z - cz) < 28) continue;
      if (cars.some(q => q !== c && Math.hypot(q.x - o.x, q.z - o.z) < 13)) continue;
      c.rail = st; c.ox = c.oz = c.dodge = c.dodging = 0; c.pass = c.who = null; c.spd = c.tSpeed;
      c.gy = carNet.lines[st.li].br ? undefined : hAt(o.x, o.z) + 0.1; c.sy = undefined;
      c.x = o.x; c.z = o.z; c.h = Math.atan2(o.dx, o.dz); c.spawnGrace = 2.5;
      break;
    }
  }
}
function teleport(x, z, h) { place(x, z, h); stream(player.x, player.z, TELEPORT_BUILD_MS); relocateTrafficAround(player.x, player.z); }

// ---------- render ----------
// the soft shade under everyone's shoes, so nobody seems to hover
const shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2), contactMat.clone(), 64), shadeAt = new THREE.Object3D();
shade.frustumCulled = false; shade.renderOrder = 1; shade.material.opacity = 0.62; scene.add(shade);
function standShade() {
  let n = 0; const put = (m, s) => { if (n >= 64 || !m.visible) return; shadeAt.position.set(m.position.x, m.position.y + 0.03, m.position.z); shadeAt.rotation.y = m.rotation.y; shadeAt.scale.set(s, 1, s * 1.05); shadeAt.updateMatrix(); shade.setMatrixAt(n++, shadeAt.matrix); };
  if (!player.car && !player.swim) put(player.m, 0.95);
  for (const p of peds) if (Math.hypot(p.m.position.x - camera.position.x, p.m.position.z - camera.position.z) < 45) put(p.m, 0.85);
  shade.count = n; shade.instanceMatrix.needsUpdate = true;
}
const camPos = new THREE.Vector3(), camT = new THREE.Vector3(), camOff = new THREE.Vector3(), camFocus = new THREE.Vector3(), focusNow = new THREE.Vector3(); let camInit = false, debugCam = null, camCar = null, camFloor = 0, camReach = 4;
{ const qc = new URLSearchParams(location.search).get('cam'); if (qc) debugCam = qc.split(',').map(Number); }
// half length, half width and height of a vehicle, measured once from its model
const girths = new Map(), girthBox = new THREE.Box3(), girthInv = new THREE.Matrix4();
function girth(c) { let g = girths.get(c.type); if (!g) { c.m.updateMatrixWorld(true); girthInv.copy(c.m.matrixWorld).invert(); const b = new THREE.Box3(); c.m.traverse(o => { if (!o.isMesh || o.material.blending === THREE.AdditiveBlending) return; if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); b.union(girthBox.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).applyMatrix4(girthInv)); });
  girths.set(c.type, g = [Math.min(6.2, (b.max.z - b.min.z) / 2), Math.min(1.5, (b.max.x - b.min.x) / 2), Math.min(4.8, b.max.y)]); } return g; }
function render(dt) {
  if (town.inside && !debugCam) return town.render();
  town.spin(now); cityMap.spin(dt);
  { const sw = water.material.uniforms.uSwim.value, afloat = player.swim || (player.car && player.car.sink); sw.set(player.car ? player.car.x : player.x, player.car ? player.car.z : player.z, clamp(sw.z + (afloat ? dt : -dt) * 2, 0, 1), night ? 1 : 0); const hd = player.car ? player.car.h : player.m.rotation.y; water.material.uniforms.uSwimDir.value.set(Math.sin(hd), Math.cos(hd)); }
  standShade();
  const pc = player.car;
  skidUpdate(pc);
  const farCars = [];
  for (const c of cars) { const cy = c.sink ? c.y : c.sy === undefined ? ride(c, dt) : c.sy + rollLift(c); c.m.position.set(c.x, cy, c.z); c.m.rotation.order = 'YXZ'; c.m.rotation.y = c.h;
    if (!c.sink && c.mode !== 'ai' && c.pitch !== undefined) { c.m.rotation.x = c.pitch; c.m.rotation.z = c.roll; }
    else if (!c.sink) { c.m.rotation.z = 0; const fx = Math.sin(c.h) * 1.7, fz = Math.cos(c.h) * 1.7; const tilt = clamp(Math.atan2(groundAt(c.x - fx, c.z - fz, c.gy) - groundAt(c.x + fx, c.z + fz, c.gy), 3.4), -0.22, 0.22); c.m.rotation.x += (tilt - c.m.rotation.x) * Math.min(1, dt * 12); } const w = c.m.userData.wheels; c.wheel += (c.spd || 0) * dt / 0.34;
    const near = Math.hypot(c.x - player.x, c.z - player.z) < VIEW(220, 500), camD = Math.hypot(c.x - camera.position.x, c.z - camera.position.z), closeWheels = c === pc || camD < VIEW(70, 150);
    // regular cars switch to the shared instanced proxy beyond the detailed LOD; buses keep their own two-level model
    const detailRange = c.nearDetail ? VIEW(65, 155) : VIEW(60, 140);
    const detailed = c === pc || c.type === 'bus' || camD < detailRange;
    c.nearDetail = detailed && c.type !== 'bus' && c !== pc;
    c.m.visible = (near || c === pc) && detailed;
    if (!detailed && near && !c.sink) farCars.push(c);
    for (let i = 0; i < w.length; i++) { w[i].rotation.x = c.wheel; if (i < 2) w[i].rotation.y = c.mode === 'ai' ? 0 : c.steer * 0.45; w[i].visible = closeWheels; }
    if (c.m.userData.driver) c.m.userData.driver.visible = c.driver && camD < VIEW(70, 140);
    { const l = c.m.userData.lod; if (l) { const close = c === pc || camD < VIEW(80, 180); l.near.visible = close; l.far.visible = !close; for (const q of l.wheels) q.visible = close; } }
    { const body = c.m.children[0], f = c === pc ? FEEL[c.type] || PLAIN : PLAIN, roll = c === pc ? clamp((c.yaw || 0) * (c.spd || 0) * 0.0032 * f[2], -0.075, 0.075) : 0, pitch = c === pc ? clamp(-(c.acc || 0) * 0.0017 * f[2], -0.04, 0.05) : 0, k = Math.min(1, dt * 6);
      body.rotation.z += (roll - body.rotation.z) * k; body.rotation.x += (pitch - body.rotation.x) * k; }
    if (c.m.userData.pips) { const on = (now * 4 | 0) % 2; c.m.userData.pips[0].material = on ? M.blue : M.off; c.m.userData.pips[1].material = on ? M.off : M.blue; } }
  updateFarCars(farCars);
  showLights();
  if (eyeWheel) { eyeWheel.rotation.z = now * 0.012; for (const h of eyePods) h.rotation.z = -eyeWheel.rotation.z; }
  waterNormals.offset.set(now * 0.006, now * 0.004); waterU.value = now; if (water && water.material && water.material.uniforms && water.material.uniforms.time) water.material.uniforms.time.value = now * 0.35;
  if (pc && now - lastLook > 1.3 && pc.spd > -1) camYaw += angDiff(camYaw, pc.h) * (1 - Math.exp(-3 * dt));
  const tx = player.x, tz = player.z, under = player.gy === undefined ? hAt(tx, tz) : player.gy;
  camFloor = !camInit || Math.abs(under - camFloor) > 3 ? under : camFloor + (under - camFloor) * (1 - Math.exp(-9 * dt));
  const floor = camFloor, ty = floor + (pc ? 1.4 : (player.swim ? 0.4 : 1.55));
  const dist = pc ? 9.5 : 4.2, hgt = pc ? 1.9 : 0.55, cp = Math.cos(camPitch), sp = Math.sin(camPitch);
  let dd = dist;
  for (let s = 1.2; s < dist; s += 0.3) { const x = tx - Math.sin(camYaw) * s * cp, z = tz - Math.cos(camYaw) * s * cp, b = solidAt(x, z); if (b && b.h + b.base > ty + hgt + s * sp) { dd = Math.max(1.0, s - 0.8); break; } }
  // buses and vans block the view too; a car the camera would sit inside pulls it in
  for (const c of cars) { if (c === pc || c.sink || Math.hypot(c.x - tx, c.z - tz) > dist + 8) continue; const [L, W, H] = girth(c), fx = Math.sin(c.h), fz = Math.cos(c.h);
    for (let s = 0.8; s < dd + 0.6; s += 0.3) { const x = tx - Math.sin(camYaw) * s * cp - c.x, z = tz - Math.cos(camYaw) * s * cp - c.z; if (Math.abs(x * fx + z * fz) < L + 0.5 && Math.abs(x * fz - z * fx) < W + 0.5 && floor + H > ty + hgt + s * sp - 0.3) { dd = Math.min(dd, Math.max(pc ? 5 : 2.6, s - 0.7)); if (s - 0.7 < dd) c.m.visible = false; break; } } }
  // duck in quickly when something gets between you and the camera, ease back out slowly
  camReach = camInit ? camReach + (dd - camReach) * (1 - Math.exp(-(dd < camReach ? 16 : 3) * dt)) : dd; dd = camReach;
  const cx = tx - Math.sin(camYaw) * dd * cp, cz = tz - Math.cos(camYaw) * dd * cp;
  camT.set(cx, Math.max(groundAt(cx, cz, floor) + 0.45, ty + hgt + dd * sp), cz);
  focusNow.set(tx, ty, tz); if (camInit && focusNow.distanceTo(camFocus) > 8) camInit = false;
  if (!camInit) { camOff.copy(camT).sub(focusNow); camInit = true; } else if (pc !== camCar) camOff.copy(camPos).sub(focusNow);
  camCar = pc; camFocus.copy(focusNow); camOff.lerp(camT.sub(focusNow), 1 - Math.exp(-(pc ? 9 : 14) * dt)); camPos.copy(focusNow).add(camOff);
  const first = firstPerson && !pc && !debugCam;
  if (first) {
    const bob = !player.swim && !reducedMotion && player.spd > 0.5 ? Math.sin(player.m.userData.phase || 0) * (player.spd > 4 ? 0.045 : 0.022) : 0;
    const eyeY = groundAt(tx, tz, floor) + (player.swim ? 0.55 : 1.62) + bob, cpp = Math.cos(camPitch);
    camera.position.set(tx, eyeY, tz); camera.lookAt(tx + Math.sin(camYaw) * 10 * cpp, eyeY - Math.sin(camPitch) * 10, tz + Math.cos(camYaw) * 10 * cpp);
  } else {
    camera.position.copy(camPos);
    if (shake > 0 && !reducedMotion) { camera.position.x += (rand() - .5) * shake * 0.6; camera.position.y += (rand() - .5) * shake * 0.6; shake = Math.max(0, shake - dt * 2.5); }
    camera.lookAt(tx + (pc ? 0 : Math.cos(camYaw) * 0.45), ty + (pc ? 1.0 : 0.15), tz - (pc ? 0 : Math.sin(camYaw) * 0.45));
  }
  if (!town.inside) player.m.visible = !pc && !firstPerson;
  if (debugCam) { camera.position.set(debugCam[0], debugCam[1], debugCam[2]); camera.lookAt(debugCam[3], debugCam[4], debugCam[5]); }
  // Smooth speed-sensitive FOV kick while driving, gently relaxing back to 58° on foot.
  { const wantFov = pc ? 60 + Math.min(14, Math.abs(pc.spd) * 0.3) : 58; if (Math.abs(camera.fov - wantFov) > 0.05) { camera.fov += (wantFov - camera.fov) * Math.min(1, dt * 3.5); camera.updateProjectionMatrix(); } }
  if (night && frameNo % 15 === 0) {
    if (!floodSites.length) {
      for (const b of buildings) if (/^(Horse Guards|Banqueting House|National Gallery|Palace of Westminster|Elizabeth Tower|Westminster Abbey|St Martin-in-the-Fields|South Africa House|Admiralty Arch|St Paul's Cathedral|Buckingham Palace|Wilkins Building|Ministry of Defence|Old Admiralty Building|Tate Britain|County Hall|Royal Courts of Justice|Somerset House|British Museum)$/.test(b.n || '')) { const g = b.n === 'National Gallery' ? 14 : 3; floodSites.push([(b.bb[0] + b.bb[2]) / 2, (b.bb[1] + b.bb[3]) / 2, (b.bb[2] - b.bb[0]) / 2 + g, (b.bb[3] - b.bb[1]) / 2 + g, b.base || 0, clamp(b.h || 20, 16, 60)]); }
      if (sites.nelson) floodSites.push([sites.nelson.x, sites.nelson.z, 9, 9, sites.nelson.y, 50]);
      if (!floodSites.length) floodSites.push([0, 0, 0, 0, 0, 1]);
    }
    const cx = camera.position.x, cz = camera.position.z, d = s => Math.hypot(Math.max(0, Math.abs(cx - s[0]) - s[2]), Math.max(0, Math.abs(cz - s[1]) - s[3]));
    floodSites.sort((a, b) => d(a) - d(b)); for (let i = 0; i < 8; i++) { const s = floodSites[i]; if (s) { floodU[i].set(s[0], s[1], s[2], s[3]); floodG[i].set(s[4], s[5]); } else floodU[i].set(0, 0, 0, 0); }
  }
  // Update nearest-8 dynamic streetlamp shader uniform pool around the camera at night
  if (night && allLampPts.length) {
    if (town && frameNo % 20 === 0) shopGlow = town.doorsIn(camera.position.x, camera.position.z, 45).map(d => [d.x + d.nx * 0.9, groundAt(d.x, d.z) + 2.7, d.z + d.nz * 0.9, 12]);   // lit windows spill onto the pavement
    const cxL = camera.position.x, czL = camera.position.z, near = [];
    for (let i = 0; i < allLampPts.length; i++) { const p = allLampPts[i], d2 = (p[0] - cxL) ** 2 + (p[2] - czL) ** 2; if (d2 < 6400) near.push([d2, p]); }
    for (const p of shopGlow) near.push([((p[0] - cxL) ** 2 + (p[2] - czL) ** 2) * 1.5, p]);
    near.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < MAX_LAMPS; i++) { const it = near[i]; if (it) lampPosU[i].set(it[1][0], it[1][1], it[1][2], it[1][3] || 28); else lampPosU[i].set(0, -999, 0, 0); }
  }
  if ((now * 2 | 0) !== (render.tick || 0)) { render.tick = now * 2 | 0; for (const t of treeChunks) t.castShadow = t.boundingSphere.center.distanceTo(camera.position) - t.boundingSphere.radius < 160; }
  // centre the sharp shadows a little ahead of the viewer; widen them when looking down from height
  const eye = camera.position, lift = Math.max(0, eye.y - hAt(eye.x, eye.z) - 12), half = Math.round(clamp(40 + lift * 1.6, 40, 160) / 5) * 5;
  const fx = debugCam ? debugCam[3] - eye.x : Math.sin(camYaw), fz = debugCam ? debugCam[5] - eye.z : Math.cos(camYaw), fl = Math.hypot(fx, fz) || 1, ahead = half * 0.55;
  const sx = eye.x + fx / fl * ahead, sz = eye.z + fz / fl * ahead, sy = hAt(sx, sz);
  if (pc) { headlight.position.set(pc.x + Math.sin(pc.h) * 2.3, floor + 0.9, pc.z + Math.cos(pc.h) * 2.3); headlight.target.position.set(pc.x + Math.sin(pc.h) * 22, floor, pc.z + Math.cos(pc.h) * 22); } else headlight.position.set(0, -50, 0);
  sky.position.copy(camera.position); photoSky.mesh.position.copy(camera.position); photoSky.drift(now);
  skyU.uTime.value = now;
  maybeLoadFacadeDistricts(eye.x, eye.z);
  lifeUpdate(dt);
  moveBoats(dt, now);
  // Stream detail from a point slightly ahead of the player/camera heading so cells are built before they enter view.
  if (debugCam) stream((debugCam[0] + debugCam[3]) / 2, (debugCam[2] + debugCam[5]) / 2, 40); else { const lead = pc ? 26 : 12, hd = pc ? pc.h : camYaw; stream(player.x + Math.sin(hd) * lead, player.z + Math.cos(hd) * lead, started ? 7 : 40); }
  updateWetRefl(eye, fx / fl, fz / fl, now);
  sprayFX.update(dt, raining && !town.inside, eye.x, eye.z);
  fountainFX.update(dt, eye.x, eye.z);
  if (window.__heroProps) { window.__heroProps.updateLamps(eye.x, eye.z); if (window.__heroProps.updateBins) window.__heroProps.updateBins(eye.x, eye.z); if (window.__heroProps.updateCafes) window.__heroProps.updateCafes(eye.x, eye.z); if (window.__heroProps.updatePlanters) window.__heroProps.updatePlanters(eye.x, eye.z); if (window.__heroProps.updateManholes) window.__heroProps.updateManholes(eye.x, eye.z); }
  // Near shadows refresh on every second frame whether walking, driving or idle; a 1-2 frame lag is imperceptible and
  // halves the shadow-pass cost compared with redrawing every frame while moving. Far shadow cadence stays ~40 frames.
  if (++frameNo % 2 === 0) { aimShadow(sun, sx, sy, sz, half, SH); sun.shadow.needsUpdate = true; renderer.shadowMap.needsUpdate = true;
    if (++farAge > 20 || Math.hypot(sx - farX, sz - farZ) > 40) { farAge = 0; farX = sx; farZ = sz; aimShadow(sunFar, sx, sy, sz, FARH, SHF); sunFar.shadow.needsUpdate = true; } }
  { const k = clamp(1 - (camera.position.y - hAt(camera.position.x, camera.position.z) - 14) / 50, 0, 1); tilt.uniforms.uTrue.value = styleU.value ? k : 1; const r = styleU.value ? 3.2 - 1.0 * k : 3.4 - 0.4 * k; if (Math.abs(ao.configuration.aoRadius - r) > 0.08) { ao.configuration.aoRadius = r; ao.configuration.intensity = styleU.value ? 1.45 : 2.1; } }
  levels.update(camera.position);
  if (frameNo % 6 === 1 || leapt) { const e = camera.position, low = e.y - hAt(e.x, e.z) < 14 && !byThames(e.x, e.z, 220); leapt = false;
    for (const l of lazy) { if (l.objs) for (const o of l.objs) showBySize(o, e);
      // from street level the low roofs a kilometre away are behind the streets in between; only what stands tall can show
      else if (l.far && l.far.userData.tall !== undefined) l.far.geometry.setDrawRange(0, low && Math.hypot(l.x - e.x, l.z - e.z) > 900 ? l.far.userData.tall : Infinity); } }
  composer.render(dt);
}
function hud(dt) {
  const pc = player.car, indoors = town.inside;
  const hx = debugCam ? debugCam[0] : player.x, hz = debugCam ? debugCam[2] : player.z;
  if (noteT > 0 && (noteT -= dt) <= 0) $('note').classList.remove('on');
  $('mapwrap').hidden = indoors;
  $('speed').innerHTML = pc ? Math.round(Math.abs(pc.spd) * 2.237) + '<small>mph</small>' + ((pc.dmg || 0) >= 5 ? '<small class="dmg">' + Math.round(pc.dmg) + '% damaged</small>' : '') : '';
  let nm = 'Westminster', bd = 75; for (const b of named) { const d = Math.hypot(b.x - hx, b.z - hz); if (d < bd) { bd = d; nm = b.n; } }
  let street = '', sd = 16; for (const q of gGet(nameGrid, hx, hz)) { const k = closestOnSeg(q[0], q[1], q[2], q[3], hx, hz), d = Math.hypot(k[0] - hx, k[1] - hz) - q[5] / 2; if (d < sd) { sd = d; street = q[4]; } }
  let locTxt = indoors ? town.where : player.swim && !debugCam ? 'In the water' : street ? (bd < 30 && street.length + nm.length + 3 <= 28 ? street + ' · ' + nm : street) : nm;
  if (!indoors && !(player.swim && !debugCam)) {
    if (Math.hypot(hx - 197, hz + 740) < 95) locTxt = 'Trafalgar Square';
    else if (Math.hypot(hx + 212, hz + 2576) < 70) locTxt = 'UCL · Main Quad';
    else if (Math.hypot(hx - 325, hz + 352) < 30) locTxt = 'Whitehall · Banqueting House';
    else if (street === 'Dean Street') locTxt = 'Dean Street · Soho';
  }
  $('loc').textContent = locTxt;
  const lat = LAT0 - hz / 110540, lon = LON0 + hx / (111320 * Math.cos(LAT0 * PI / 180));
  $('coords').textContent = indoors ? '' : lat.toFixed(4) + '° N  ' + Math.abs(lon).toFixed(4) + '° W';
  // TfL stop name, letter and route list for the nearest stop (within 13 m); only fills the hint when nothing more urgent is shown
  let nearStop = null, nearStopD = 169;
  if (started && !indoors && busStopInfo.length) for (const s of busStopInfo) { const dx = s.x - hx, dz = s.z - hz; if (dx > 13 || dx < -13 || dz > 13 || dz < -13) continue; const d = dx * dx + dz * dz; if (d < nearStopD) { nearStopD = d; nearStop = s; } }
  let nearCycle = null, nearCycleD = 256;
  if (started && !indoors && cycleInfo.length) for (const s of cycleInfo) { const dx = s.x - hx, dz = s.z - hz; if (dx > 16 || dx < -16 || dz > 16 || dz < -16) continue; const d = dx * dx + dz * dz; if (d < nearCycleD) { nearCycleD = d; nearCycle = s; } }
  let nearListed = null, nearListedD = 676;
  if (started && !indoors && listedInfo.length) for (const r of listedInfo) { const dx = r.x - hx, dz = r.z - hz; if (dx > 26 || dx < -26 || dz > 26 || dz < -26) continue; const d = dx * dx + dz * dz; if (d < nearListedD) { nearListedD = d; nearListed = r; } }
  let hint = '';
  if (started && indoors) hint = town.hint(); else if (started) { if (pc) { if (pc.over) hint = isTouch ? 'Press Go to flip back over' : kb('forward') + ' flip back over'; else if (Math.hypot(pc.vx, pc.vz) < 9 && !isTouch) hint = kb('interact') + ' get out'; } else if (!player.swim) { let nearC = null; for (const c of cars) { if (!c.sink && Math.hypot(c.x - player.x, c.z - player.z) < 5) { nearC = c; break; } }
    if (nearC) hint = isTouch ? 'Tap Get in' : kb('interact') + ' get in'; const there = town.hint(); if (there) hint = there; }
    if (!hint && !photoOpen && photos.length && !isTouch) { for (const p of photos) if (Math.hypot(p[0] - player.x, p[1] - player.z) < 20) { hint = kb('photo') + ' real street photo here'; break; } }
    if (!hint && player.swim) hint = isTouch ? 'Swim to the bank to climb out' : 'Swim with ' + kb('forward') + ' · ' + kb('sprint') + ' faster · ' + kb('handbrake') + ' kick · reach the bank to climb out';
    if (!hint && nearStop) { const routes = nearStop.lines.length ? ' · ' + escHtml(nearStop.lines.slice(0, 5).join(', ')) + (nearStop.lines.length > 5 ? '…' : '') : ''; hint = 'Bus stop: ' + escHtml(nearStop.name) + (nearStop.letter ? ' (' + escHtml(nearStop.letter) + ')' : '') + routes; }
    if (!hint && nearCycle) hint = 'Santander Cycles: ' + escHtml(nearCycle.name) + ' · ' + nearCycle.bikes + ' bikes · ' + nearCycle.empty + ' free docks';
    if (!hint && nearListed) { const raw = (nearListed.name || '').trim(); if (raw && !/lampstandard|bollard|kerb|railing|gate|pier|manhole|drinking fountain/i.test(raw)) { const gn = nearListed.grade || 'II', clean = raw.length > 36 ? raw.slice(0, 34).replace(/\s+\S*$/, '') + '…' : raw; hint = 'Grade ' + escHtml(gn) + ' · ' + escHtml(clean); } }
    if (photoOpen && Math.hypot(photoOpen[0] - player.x, photoOpen[1] - player.z) > 70) closePhoto();
    }
  if ($('hint').innerHTML !== hint) $('hint').innerHTML = hint;
  if (bigT > 0) { bigT -= dt; if (bigT <= 0) $('big').classList.remove('on'); }
  const W = 360, R = W / 2, z = mapZoom; mini.save(); mini.clearRect(0, 0, W, W); mini.fillStyle = '#5d6461'; mini.fillRect(0, 0, W, W);
  const phi = Math.atan2(Math.cos(camYaw), Math.sin(camYaw)), th = -PI / 2 - phi;
  mini.translate(R, R); mini.rotate(th); mini.scale(z, z); mini.translate(-(player.x + MAPH) * MS, -(player.z + MAPH) * MS);
  mini.drawImage(mapImg, 0, 0);
  cityMap.mini(mini, z);
  for (const t of town.stations) { mini.fillStyle = '#e1251b'; mini.beginPath(); mini.arc((t.x + MAPH) * MS, (t.z + MAPH) * MS, 6 / z, 0, TAU); mini.fill(); mini.fillStyle = '#1c3f94'; mini.fillRect((t.x + MAPH) * MS - 8 / z, (t.z + MAPH) * MS - 1.8 / z, 16 / z, 3.6 / z); }
  mini.restore();
  { const t = cityMap.nav.point; if (t) { const dx = (t.x - player.x) * MS * z, dz = (t.z - player.z) * MS * z, c = Math.cos(th), s2 = Math.sin(th); let x = dx * c - dz * s2, y = dx * s2 + dz * c; const l = Math.hypot(x, y); if (l > R - 12) { x *= (R - 12) / l; y *= (R - 12) / l; }
    mini.fillStyle = '#c64bff'; mini.strokeStyle = '#1b1300'; mini.lineWidth = 3; mini.beginPath(); mini.arc(R + x, R + y, 9, 0, TAU); mini.fill(); mini.stroke(); } }
  const ph = pc ? pc.h : player.h, a = Math.atan2(Math.cos(ph), Math.sin(ph)) + th;
  mini.save(); mini.translate(R, R); mini.rotate(a + PI / 2); mini.fillStyle = '#fff'; mini.strokeStyle = '#000'; mini.lineWidth = 2; mini.beginPath(); mini.moveTo(0, -13); mini.lineTo(9, 10); mini.lineTo(0, 5); mini.lineTo(-9, 10); mini.closePath(); mini.fill(); mini.stroke(); mini.restore();
}
const STEP = 1 / 60; let owed = 0;
const movers = () => [player, ...cars, ...peds];
function remember() { for (const o of movers()) { const q = o.q || (o.q = {}); q.x = o.x; q.z = o.z; q.h = o.h; q.sy = o.sy; q.gy = o.gy; q.pitch = o.pitch; q.roll = o.roll; const m = o.kind === undefined ? o.m.position : null; if (m) { q.mx = m.x; q.my = m.y; q.mz = m.z; q.ry = o.m.rotation.y; } } }
// move everything part of the way from the previous step to this one for drawing, then put it back
function between(a) { const undo = [];
  for (const o of movers()) { const q = o.q; if (!q || q.x === undefined || Math.hypot(o.x - q.x, o.z - q.z) > 4) continue;
    const keep = { o, x: o.x, z: o.z, h: o.h, sy: o.sy, gy: o.gy, pitch: o.pitch, roll: o.roll }; undo.push(keep);
    if (q.pitch !== undefined && o.pitch !== undefined) o.pitch = q.pitch + (o.pitch - q.pitch) * a; if (q.roll !== undefined && o.roll !== undefined) o.roll = q.roll + angDiff(q.roll, o.roll) * a;
    o.x = q.x + (o.x - q.x) * a; o.z = q.z + (o.z - q.z) * a; o.h = q.h + angDiff(q.h, o.h) * a;
    if (q.sy !== undefined && o.sy !== undefined) o.sy = q.sy + (o.sy - q.sy) * a; if (q.gy !== undefined && o.gy !== undefined) o.gy = q.gy + (o.gy - q.gy) * a;
    if (o.kind === undefined && q.mx !== undefined) { const m = o.m.position; keep.m = m.clone(); keep.ry = o.m.rotation.y; if (Math.hypot(m.x - q.mx, m.z - q.mz) < 4) { m.set(q.mx + (m.x - q.mx) * a, q.my + (m.y - q.my) * a, q.mz + (m.z - q.mz) * a); o.m.rotation.y = q.ry + angDiff(q.ry, keep.ry) * a; } } }
  return undo; }
function restore(undo) { for (const k of undo) { const o = k.o; o.x = k.x; o.z = k.z; o.h = k.h; o.sy = k.sy; o.gy = k.gy; o.pitch = k.pitch; o.roll = k.roll; if (k.m) { o.m.position.copy(k.m); o.m.rotation.y = k.ry; } } }
function tick(dt) {
  pollGamepad(dt);
  if (touchMode) touchMode();
  dt = Math.min(0.25, Math.max(0, dt));
  if (cityMap.open) return;
  if (!started) { now += dt; for (const p of peds) if (p.m.visible) animPerson(p.m, 0, dt, true); render(dt); hud(dt); return; }
  owed += dt; while (owed >= STEP - 1e-5) { remember(); now += STEP; update(STEP); owed -= STEP; }
  const undo = between(clamp(owed / STEP, 0, 1)); render(dt); hud(dt); restore(undo);
}
function frame(t) {
  requestAnimationFrame(frame);
  const dt = (t - last) / 1000; last = t; showRate(dt * 1000); tick(dt);
}
// straight to the detailed stretch: on foot to the pavement facing the Banqueting House, or car and all onto the road beside it
function toWhitehall() {
  const c = player.car;
  if (c) { const [li, i] = netVertex(carNet, 306, -318) || [], L = li !== undefined && carNet.lines[li]; if (!L) return; const a = L.p[i], b = L.p[i + 1] || L.p[i - 1]; let h = Math.atan2(b[0] - a[0], b[1] - a[1]); if (Math.cos(h) > 0) h += PI;
    Object.assign(c, { x: a[0], z: a[1], h, vx: 0, vz: 0, spd: 0, gy: undefined, sy: undefined, q: undefined, px: undefined, ends: null }); player.x = c.x; player.z = c.z; camYaw = h; }
  else { Object.assign(player, { x: 297.4, z: -340.5, gy: undefined, px: undefined, swim: false }); collide(player, 0.4); camYaw = Math.atan2(34, -19); player.h = camYaw; player.m.position.set(player.x, settle(player), player.z); player.m.rotation.y = player.h; }
  camPitch = c ? 0.16 : -0.12; lastLook = now + 2; camInit = false; stream(player.x, player.z, TELEPORT_BUILD_MS); big('Whitehall', 'Banqueting House and Horse Guards', '#ffb020');
}
$('goW').addEventListener('click', () => { go.click(); toWhitehall(); });
$('goC').addEventListener('click', () => { const s = readSave(); if (!s) return; applySave(s); go.click(); });
go.addEventListener('click', () => { started = true; $('start').hidden = true; startAudio(); if (!isTouch) { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) {} } big('Westminster', 'London SW1', '#ffb020'); });
await breathe(96, 'Final touches');
optimiseScene();
{ const uses = new Map(), skip = new Set([sky, water, ...cars.map(c => c.m), ...peds.map(q => q.m), player.m, ...boats.map(b => b.m)]);
  const walk = o => { if (skip.has(o)) return; if (releasable(o)) uses.set(o.geometry, (uses.get(o.geometry) || 0) + 1); for (const ch of o.children) walk(ch); };
  scene.children.forEach(walk); culls.forEach(c => walk(c.o)); for (const l of lazy) if (l.far) walk(l.far);
  for (const [g, n] of uses) if (n === 1) release(g); }
data.hg.b = null;
canvas.addEventListener('webglcontextrestored', () => location.reload());   // the freed copies can't be re-sent, so start afresh
await breathe(98, 'Final touches');
// ---------- optional trial: real building fronts, flattened from street photos by tools/photo_walls.py ----------
// Opt-in via ?walls=<folder>; keeps default cohesive PBR/modular London look across 100% of buildings.
const photoWalls = new THREE.Group(); scene.add(photoWalls);
{ const qFolder = new URLSearchParams(location.search).get('walls');
  const folders = qFolder && /^[\w-]+$/.test(qFolder) ? [qFolder] : [];
  const tl = new THREE.TextureLoader();
  const loadWallPack = folder => fetch(folder + '/index.json').then(r => r.ok ? r.json() : []).then(list => {
    for (const w of list) { if (!/^wall\d+\.webp$/.test(w.file)) continue;
      const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], len = Math.hypot(dx, dz); if (len < 0.5) continue;
      const t = tl.load(folder + '/' + w.file); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
      const mat = new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.5, roughness: 0.86, metalness: 0.04, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      mat.onBeforeCompile = sh => {
        Object.assign(sh.uniforms, facadeUniforms, lampPool, { uWet: wetU });
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPWP; varying vec3 vPWN;').replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 wpP = modelMatrix * vec4(transformed, 1.0); vPWP = wpP.xyz; vPWN = normalize(mat3(modelMatrix) * objectNormal); }');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + LAMP_DECL + 'uniform float uNight, uWet; varying vec3 vPWP; varying vec3 vPWN;')
          .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix(1.0, 0.78, uWet * 0.55) * mix(1.0, 0.42, uNight);')
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.42, uWet * 0.55);')
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + LAMP_EVAL('vPWP', 'vPWN'));
      };
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, w.y1 - w.y0), mat);
      m.position.set((w.a[0] + w.b[0]) / 2 - dz / len * 0.22, (w.y0 + w.y1) / 2, (w.a[1] + w.b[1]) / 2 + dx / len * 0.22);
      m.rotation.y = Math.atan2(-dz, dx); m.receiveShadow = true; photoWalls.add(m); }
  }).catch(() => {});
  for (const f of folders) loadWallPack(f); }
// every wall near a box, for tools/photo_walls.py: a to b as seen from the street, heights in the game's own metres
function listWalls(x0, z0, x1, z1) { const out = [];
  for (const b of buildings) { if (b.bb[2] < x0 - 60 || b.bb[0] > x1 + 60 || b.bb[3] < z0 - 60 || b.bb[1] > z1 + 60) continue;
    for (const [p, from, to] of (b.prisms || [[b.p, 0, b.h]])) { let area = 0; for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length]; area += a[0] * c[1] - c[0] * a[1]; }
      for (let i = 0; i < p.length; i++) { let a = p[i], c = p[(i + 1) % p.length]; if (area > 0) [a, c] = [c, a]; const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
        if (Math.hypot(c[0] - a[0], c[1] - a[1]) < 1 || to - from < 2) continue;
        out.push({ name: b.n || '', a: [a[0], a[1]], b: [c[0], c[1]], y0: +(b.base + from).toFixed(2), y1: +(b.base + to).toFixed(2), wanted: mx >= x0 && mx <= x1 && mz >= z0 && mz <= z1 }); } } }
  return out; }
function note(text) { $('note').textContent = text; $('note').classList.add('on'); noteT = 2.4; }
let gameG = null;
{ const G = { THREE, scene, camera, renderer, data, roads, buildings, layers: A.layers, player, cars, peds, mapImg, MAPH, MS, WORLD, LAT0, LON0, rand, clamp, angDiff, bbox, closestOnSeg, K, joy, mergeMeshes,
    hAt, groundAt, buildingAt, inWaterRaw, onRoad, roadGap, collide, clearLine, nudge, hurt, reach, big, burst, tone, note, animate: (m, v, dt) => animPerson(m, v, dt, false), teleport, place,
    get camYaw() { return camYaw; }, set camYaw(v) { camYaw = v; lastLook = now; }, get camPitch() { return camPitch; }, set camPitch(v) { camPitch = v; }, get night() { return night; },


    route(x, z, tx, tz) { const from = netVertex(carNet, x, z) ? [x, z] : nearestNetPoint(carNet, x, z), to = netVertex(carNet, tx, tz) ? [tx, tz] : nearestNetPoint(carNet, tx, tz); if (player.car) { const r = route(carNet, from[0], from[1], to[0], to[1], 90000, true), e = r && r[r.length - 1], v = netVertex(carNet, to[0], to[1]), q = v && carNet.lines[v[0]].p[v[1]]; if (e && q && Math.hypot(e[0] - q[0], e[1] - q[1]) < 25) return r; } return route(carNet, from[0], from[1], to[0], to[1], 90000); },
    buildingsNear(x, z) { const out = new Set(); for (const dx of [-14, 0, 14]) for (const dz of [-14, 0, 14]) for (const b of gGet(bGrid, x + dx, z + dz)) out.add(b); return out; },
    solid(x, z, r) { gAdd(tGrid, x - 2, z - 2, x + 2, z + 2, [x, z, r]); },
    platform: addPlatform, platforms: () => pGrid.size,

    carWithin(r) { let d = 0; for (const c of cars) { if (c.sink) continue; const v = Math.hypot(c.x - player.x, c.z - player.z); if (v < r && (!d || v < d)) d = v || 0.01; } return d; },
    person() { return makePerson(1 + (rand() * (CIVILIANS - 1) | 0)); },
    seated(x, y, z, h, r) { const P = PEOPLE[1 + (r * (CIVILIANS - 1) | 0)]; return P.real === undefined ? null : folk.place(P.real, 'sit', x, y, z, h, P.tall); },
    holdIn(m, thing) { if (m.userData.real) folk.hold(m, thing); else { thing.position.set(0, -0.28, 0); m.userData.by.foreR.add(thing); } },

    toggle(what) { if (what === 'night') manualNight(!night); else manualRain(!raining); },
    // the nearest stretch of road: the point on it beside you, and which way it runs
    kerb(reach = 35) { let best = null, bd = reach; for (const dx of [-CELL, 0, CELL]) for (const dz of [-CELL, 0, CELL]) for (const [li, i] of gGet(carNet.sg, player.x + dx, player.z + dz)) { const L = carNet.lines[li], a = L.p[i], b = L.p[i + 1], q = closestOnSeg(a[0], a[1], b[0], b[1], player.x, player.z), d = Math.hypot(q[0] - player.x, q[1] - player.z); if (d < bd) { bd = d; best = { L, q, h: Math.atan2(b[0] - a[0], b[1] - a[1]) }; } } return best; },
    roadBeside() { return !!G.kerb(); },
    sendCar(type) { const k = G.kerb(), { L, q } = k, sx = Math.cos(k.h), sz = -Math.sin(k.h), side = (player.x - q[0]) * sx + (player.z - q[1]) * sz > 0 ? 1 : -1;
      // keeping left puts the kerb on the driver's left, so the side you are standing on decides which way the car faces
      const h = L.ow ? k.h + (L.ow < 0 ? PI : 0) : k.h + (side < 0 ? PI : 0);
      let x = q[0] + sx * side * L.w / 4, z = q[1] + sz * side * L.w / 4;
      for (const m of [0, 6, -6, 12, -12]) { const px = q[0] + sx * side * L.w / 4 + Math.sin(h) * m, pz = q[1] + sz * side * L.w / 4 + Math.cos(h) * m; if (!cars.some(c => Math.hypot(c.x - px, c.z - pz) < 5.5)) { x = px; z = pz; break; } }
      const c = newCar('civ', type); Object.assign(c, { x, z, h, mode: 'loose', driver: false, gy: L.br ? undefined : hAt(x, z) + 0.1 }); return c; },
    // Instant map travel: snaps clicks out of buildings to the nearest open spot/road, moves the car too, and streams
    // the destination immediately. Called by the full map's Travel mode (or Shift+click).
    fastTravel(x, z) {
      x = clamp(x, -WORLD + 4, WORLD - 4); z = clamp(z, -WORLD + 4, WORLD - 4);
      const openAt = (px, pz) => Math.abs(px) < WORLD - 4 && Math.abs(pz) < WORLD - 4 && !buildingAt(px, pz) && !solidAt(px, pz);
      if (!openAt(x, z)) {
        const g = roadGap(x, z); if (g[0] < 1e9) { const qx = g[1], qz = g[2]; if (openAt(qx, qz)) { x = qx; z = qz; } }
      }
      if (!openAt(x, z)) {
        search: for (let r = 4; r <= 120; r += 4) for (let k = 0; k < 24; k++) { const a = k / 24 * TAU, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; if (openAt(px, pz)) { x = px; z = pz; break search; } }
      }
      if (!openAt(x, z)) return false;
      const c = player.car;
      if (c) {
        const v = netVertex(carNet, x, z);
        if (v) { const L = carNet.lines[v[0]], i = v[1], a = L.p[i], b = L.p[i + 1] || L.p[i - 1], face = L.ow || 1, h = Math.atan2((b[0] - a[0]) * face, (b[1] - a[1]) * face);
          x = a[0]; z = a[1]; Object.assign(c, { x, z, h, vx: 0, vz: 0, spd: 0, steer: 0, gy: undefined, sy: undefined, q: undefined, px: undefined, ends: null }); place(x, z, h); stream(player.x, player.z, TELEPORT_BUILD_MS); big('Travelled', 'Fast travel', '#ffb020'); return true; }
      }
      teleport(x, z, camYaw); camPitch = 0.16; big('Travelled', 'Fast travel', '#ffb020'); return true;
    },
    toggleSound, saveNow() { return saveGame(true); }, loadSaved() { const ok = applySave(readSave()); if (ok) menu.close(); return ok; },
    get settings() { return { reducedMotion, sound, gamma, contrast, subScale }; },
    setReducedMotion(v) { setReducedMotion(v); saveGame(); },
    cycleGamma() { cycleDisplay('gamma'); }, cycleContrast() { cycleDisplay('contrast'); }, cycleSubtitle() { cycleDisplay('subtitle'); },
    get binds() { return { ...binds }; }, setBind, resetBinds, captureKey(cb) { keyCapture = cb; }, get capturing() { return !!keyCapture; },
    controls() { return BIND_ORDER.map(k => ({ id: k, label: BIND_LABELS[k], key: keyLabel(binds[k]), def: keyLabel(BIND_DEFAULTS[k]) })); },
    kb, keyLabel
  };
  menu = G.menu = createMenu(); G.city = town = createCity(G); G.map = cityMap = createCityMap(G); gameG = G; }
stream(player.x, player.z, 1e9);
// Offline bake hook (tools/bake_facade_tiles.mjs): build full-facade cells in a world-space box with the normal
// runtime generator and return their instanced batches plus wall/glass/decor meshes for gzip serialisation.
// Geometry attributes are base64 Float32 buffers so a baked cell is compact and replays without the generator.
function bakeFacades(box) {
  const out = [];
  const encF32 = arr => { const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const roleOf = o => o.material === brickWall ? 'wall-brick' : o.material === city.wallStucco ? 'wall-stucco' : o.material === city.wallAshlar ? 'wall-ashlar' : o.material === glassMat ? 'glass' : o.material === decorMat ? 'decor' : o.material === hangSignMat ? 'hang-sign' : null;
  const ATTRS = ['position', 'normal', 'color', 'uv', 'aRoom', 'aHide'];
  for (const l of lazy) {
    if (l.kind !== 'fullfacade' || l.x < box[0] || l.x > box[2] || l.z < box[1] || l.z > box[3]) continue;
    const objs = (l.rawBuild || l.build)(), items = [], meshes = [];
    for (const o of objs) {
      if (o.isInstancedMesh && o.userData.bake) { const b = o.userData.bake; items.push({ key: b.key, role: b.role || '', count: o.count, matrices: Array.from(o.instanceMatrix.array.subarray(0, o.count * 16)), colors: o.instanceColor ? Array.from(o.instanceColor.array.subarray(0, o.count * 3)) : null }); }
      else if (o.isMesh && o.geometry) { const role = roleOf(o); if (!role) continue; const attrs = {};
        for (const name of ATTRS) { const a = o.geometry.getAttribute(name); if (a) attrs[name] = encF32(a.isInterleavedBufferAttribute ? a.data.array : a.array); }
        meshes.push({ role, attrs }); }
    }
    for (const o of objs) { scene.remove(o); if (o.isInstancedMesh) o.dispose(); else if (o.geometry) o.geometry.dispose(); }
    out.push({ kind: l.bakeKind || 'n', x: l.x, z: l.z, items, meshes });
  }
  return out;
}
// Save / resume: position, car, world time/weather, graphics and accessibility settings persist in localStorage.
// Progress autosaves every 15 s, on page hide and from Phone → Settings; Continue restores the last snapshot.
const SAVE_KEY = 'gtl.save.v1', META_KEY = 'gtl.settings.v1';
function readSave() { try { const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); return s && s.v === 1 ? s : null; } catch (e) { return null; } }
function saveGame(manual) {
  if (!started) { if (manual) note('Start the game before saving'); return false; }
  try {
    const s = { v: 1, ts: Date.now(), x: +player.x.toFixed(2), z: +player.z.toFixed(2), h: +player.h.toFixed(3), car: player.car ? { type: player.car.type, x: +player.car.x.toFixed(2), z: +player.car.z.toFixed(2), h: +player.car.h.toFixed(3) } : null,
      world: { phase: AUTO.phase, night, raining, weatherT: AUTO.weatherT, pauseNight: AUTO.pauseNight, pauseRain: AUTO.pauseRain }, gfx: { style: !!styleU.value }, sound, reducedMotion,
      display: { gamma, contrast, subScale }, binds: { ...binds },
      waypoint: cityMap && cityMap.nav.point ? [cityMap.nav.point.x, cityMap.nav.point.z] : null };
    localStorage.setItem(SAVE_KEY, JSON.stringify(s));
    persistMeta();
    if (manual) note('Progress saved');
    return true;
  } catch (e) { if (manual) note('Could not save (storage unavailable)'); return false; }
}
function applySave(s) {
  if (!s) return false;
  if (s.gfx && s.gfx.style) styleU.value = 1;
  if (s.reducedMotion !== undefined) reducedMotion = !!s.reducedMotion;
  document.documentElement.classList.toggle('reduced-motion', reducedMotion);
  if (s.display) { if (GAMMA_STEPS.includes(s.display.gamma)) gamma = s.display.gamma; if (CONTRAST_STEPS.includes(s.display.contrast)) contrast = s.display.contrast; if (SUBTITLE_STEPS.includes(s.display.subScale)) subScale = s.display.subScale; }
  if (s.binds) { for (const k of BIND_ORDER) if (typeof s.binds[k] === 'string' && s.binds[k]) binds[k] = s.binds[k]; refreshKeyGuide(); }
  applyDisplay();
  if (typeof s.sound === 'boolean') sound = s.sound;
  if (s.world) { AUTO.phase = Number.isFinite(s.world.phase) ? s.world.phase : AUTO.phase; AUTO.weatherT = Number.isFinite(s.world.weatherT) ? s.world.weatherT : AUTO.weatherT; AUTO.pauseNight = s.world.pauseNight || 0; AUTO.pauseRain = s.world.pauseRain || 0; setNight(!!s.world.night); setRain(!!s.world.raining); }
  if (player.car) { const old = player.car; old.mode = 'loose'; old.driver = false; old.vx = old.vz = old.spd = 0; player.car = null; player.m.visible = true; }
  if (s.car) {
    const c = newCar('civ', s.car.type); c.mode = 'player'; c.driver = true; c.x = s.car.x; c.z = s.car.z; c.h = s.car.h; c.gy = undefined; c.sy = undefined; c.q = undefined; c.px = undefined; c.vx = c.vz = c.spd = 0;
    player.car = c; player.m.visible = false; player.x = c.x; player.z = c.z; player.h = c.h; camYaw = c.h; camPitch = 0.16; camInit = false; lastLook = now; collide(player, 0.4); stream(player.x, player.z, TELEPORT_BUILD_MS);
  } else { place(s.x, s.z, s.h); camPitch = 0.16; stream(player.x, player.z, TELEPORT_BUILD_MS); }
  if (cityMap) { cityMap.clearPoint(); if (s.waypoint) cityMap.setPoint(s.waypoint[0], s.waypoint[1]); }
  return true;
}
function setReducedMotion(v) {
  reducedMotion = !!v; document.documentElement.classList.toggle('reduced-motion', reducedMotion);
  try { const m = JSON.parse(localStorage.getItem(META_KEY) || '{}'); m.reducedMotion = reducedMotion; localStorage.setItem(META_KEY, JSON.stringify(m)); } catch (e) {}
}
addEventListener('pagehide', () => { if (started) saveGame(); });
window.__game = { get town() { return town; }, get cityMap() { return cityMap; }, get menu() { return menu; }, interact, teleport, step(dt) { started = true; $('start').hidden = true; tick(dt); }, camera, keys, update, collide, buildingAt, solidAt, inWaterRaw, onRoad, carNet, toggleCar, saveGame, readSave, applySave, cells: { eGrid, tGrid, pGrid, wallGrid, GW, ci }, SPAWN,
  // advance the simulation without waiting for the screen, for testing
  sim(seconds, each) { started = true; $('start').hidden = true; const dt = 1 / 60; for (let t = 0; t < seconds; t += dt) { now += dt; if (each && each(t) === false) break; update(dt); } },
  get state() { return { night, raining }; }, get worldCycle() { return { phase: AUTO.phase, weatherT: AUTO.weatherT, pauseNight: AUTO.pauseNight, pauseRain: AUTO.pauseRain }; }, advanceAuto(sec) { for (let t = 0; t < sec; t += 10) autoAtmosphere(Math.min(10, sec - t)); return { night, raining, ...AUTO }; }, set camPitchSet(v) { camPitch = v; }, boats, stream, lazy, look(y) { camYaw = y; lastLook = 1e9; }, hAt, groundAt, inWater, deckAt, data, dbg: { suspend, right, loosened, tGrid, showRate, listWalls, photoWalls, levels, renderer, scene, ao, sun, bloom, composer, PEOPLE, crowd, makeCarMesh, carProto, newCar, tunnelPortals, busRouteLabels, busStopCount: busStopInfo.length, cycleStopCount: cycleInfo.length, listedCount: listedInfo.length, listedMatched, osmTagged, typologySummary, typologyGrammar, tagStats, groundAO: !!(A.layers && A.layers.ao), aoChannels: (A.layers && A.layers.ao && A.layers.ao.channels) || 0, roadTags: { matched: roadTagged, laned: roadLaned, busLanes: roadBus }, crossings: mappedCrossingCount, chooseBusRoute, bakeFacades,
    get ucl() { const out = []; for (const b of buildings) if (/^(Wilkins Building|North Wing|South Wing|Chadwick Building|North-West Wing|Physics Building|Cruciform Building)$/.test(b.n) && Math.hypot((b.bb[0] + b.bb[2]) / 2 + 220, (b.bb[1] + b.bb[3]) / 2 + 2580) < 185) out.push({ n: b.n, col: b.col, brick: !!b.brick, style: b.style, id: b.treat && b.treat.id, wall: b.treat && b.treat.wall }); return { buildings: out, mappedSteps: mappedStepCount, porticos: sites.porticos.filter(q => Math.hypot(q.x + 204, q.z + 2578) < 6).map(q => ({ w: q.w, cols: q.cols, x: q.x, z: q.z, ry: q.ry })) }; },
    get facadeStats() { return { available: bakedFacades.size, matched: bakedFacadeMatched, built: bakedFacadeBuilt, loadedDistricts: [...loadedFacadeDistricts], pendingDistricts: facadeDistrictDefs.filter(d => !loadedFacadeDistricts.has(d.name)).map(d => d.name) }; }, get resolutionScale() { return resolutionScale; }, get perfEma() { return perfEma; } }, player, cars, peds, setNight, setRain, toWhitehall, setStyle, view(v) { debugCam = v || null; }, bench(n) { const t = performance.now(); for (let i = 0; i < n; i++) render(0.016); renderer.getContext().finish(); return (performance.now() - t) / n; },
  get camYaw() { return camYaw; }, set camYaw(v) { camYaw = v; }, set camPitch(v) { camPitch = v; }, arches, info() { return renderer.info.render; },
  get settings() { return gameG.settings; }, get binds() { return gameG.binds; }, get capturing() { return gameG.capturing; }, controls() { return gameG.controls(); }, cycleGamma() { gameG.cycleGamma(); }, cycleContrast() { gameG.cycleContrast(); }, cycleSubtitle() { gameG.cycleSubtitle(); }, setBind(a, c) { gameG.setBind(a, c); }, resetBinds() { gameG.resetBinds(); }, kb: (...a) => gameG.kb(...a), keyLabel: (...a) => gameG.keyLabel(...a) };
requestAnimationFrame(frame);
progress(100, 'Ready'); $('prog').hidden = true; go.disabled = false; $('goW').disabled = false; go.textContent = 'Start'; try { if (readSave()) $('goC').hidden = false; } catch (e) {} try { go.focus({ preventScroll: true }); } catch (e) { go.focus(); }
}
