// Builds the game from <game_dir>/src/ into:
//   <game_dir>/game.html          - the published page (loads world.json and photos/ beside it)
//   <game_dir>/<offline_name>     - one offline file with the map data embedded (keep photos/ beside it)
// Usage: node tools/build_game.mjs <node_modules dir with three, n8ao, postprocessing, esbuild> [game_dir=.] [offline_name]
import { readFileSync, writeFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const nm = path.resolve(process.argv[2] || 'node_modules');
const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirArg = process.argv[3] || '.';
const root = path.resolve(repoRoot, dirArg);
const offlineName = process.argv[4] || (path.resolve(root) === path.resolve(repoRoot) ? 'canary-wharf.html' : path.basename(root) + '.html');
const { build } = (await import(path.join(nm, 'esbuild/lib/main.js'))).default;
const r = await build({ entryPoints: [path.join(root, 'src/main.js')], bundle: true, minify: true, format: 'iife', write: false, target: 'es2020', nodePaths: [nm], legalComments: 'none', loader: { '.txt': 'text', '.wasm': 'binary' }, alias: { postprocessing: path.join(root, 'src/pp-shim.js') } });
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const tpl = readFileSync(path.join(root, 'src/template.html'), 'utf8');
// merge downloaded street photos into the map data
const map = JSON.parse(readFileSync(path.join(root, 'map.json'), 'utf8'));
const phPath = path.join(root, 'photos/photos.json');
map.ph = existsSync(phPath) ? JSON.parse(readFileSync(phPath, 'utf8')) : [];
const mapStr = JSON.stringify(map);
writeFileSync(path.join(root, 'map.json'), mapStr);
// the published page loads world.json plus parts, so no single file gets too big for the host
{
  const LIMIT = 6e6, parts = [], man = {}; let cur = {}, size = 0;
  const flush = () => { if (size) { const f = 'world-' + parts.length + '.json'; writeFileSync(path.join(root, f), JSON.stringify(cur)); parts.push(f); cur = {}; size = 0; } };
  const put = (k, v, n) => { if (size + n > LIMIT) flush(); cur[k] = v; size += n; };
  for (const [k, v] of Object.entries(map)) {
    const n = JSON.stringify(v).length;
    if (n < 2e5) man[k] = v;
    else if (k === 'hg') { man.hg = { ...v, b: '' }; for (let i = 0; i < v.b.length; i += 4e6) { put('hgb', v.b.slice(i, i + 4e6), Math.min(4e6, v.b.length - i)); flush(); } }
    else if (Array.isArray(v)) { const per = Math.max(1, Math.floor(v.length / Math.ceil(n / 3e6))); for (let i = 0; i < v.length; i += per) { flush(); const sl = v.slice(i, i + per); put(k, sl, JSON.stringify(sl).length); } }
    else put(k, v, n);
  }
  flush(); man.parts = parts; writeFileSync(path.join(root, 'world.json'), JSON.stringify(man));
  console.log('world.json +', parts.length, 'parts');
}
// phones get the central 2 km only: the whole city needs far more memory than a phone's browser allows
{
  const H = 1000, inside = q => Math.abs(q[0]) < H && Math.abs(q[1]) < H, touches = p => p.some(inside);
  // an outline can cover the square without having a corner in it (the Thames, big parks)
  const overlaps = p => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const q of p) { a = Math.min(a, q[0]); b = Math.min(b, q[1]); c = Math.max(c, q[0]); d = Math.max(d, q[1]); } return a < H && c > -H && b < H && d > -H; };
  const S = { ...map, c: { ...map.c, half: H } };
  const keep = []; map.b.forEach((b, i) => { if (b[0].every(q => Math.abs(q[0]) < H + 15 && Math.abs(q[1]) < H + 15)) keep.push(i); });
  const now = new Map(keep.map((o, i) => [o, i]));
  S.b = keep.map(i => map.b[i]);
  S.lb = (map.lb || []).filter(e => now.has(e[0])).map(e => [now.get(e[0]), ...e.slice(1)]);
  S.bp = (map.bp || []).filter(e => now.has(e[0])).map(e => [now.get(e[0]), ...e.slice(1)]);
  S.bt = Object.fromEntries(Object.entries(map.bt || {}).filter(([i]) => now.has(+i)).map(([i, v]) => [now.get(+i), v]));
  S.r = []; S.rn = {}; S.br = {}; S.ow = {};
  map.r.forEach(([p, ...rest], i) => { const a = p.findIndex(inside); if (a < 0) return; let z = p.length - 1; while (!inside(p[z])) z--;
    const bridge = (map.br || {})[i], cut = bridge ? p : p.slice(Math.max(0, a - 1), z + 2); if (cut.length < 2) return;
    const j = S.r.length; S.r.push([cut, ...rest]); if ((map.rn || {})[i] !== undefined) S.rn[j] = map.rn[i]; if (bridge) S.br[j] = bridge; if ((map.ow || {})[i]) S.ow[j] = map.ow[i]; });
  S.t = (map.t || []).filter(inside); S.sh = (map.sh || []).filter(inside); S.pts = (map.pts || []).filter(q => Math.abs(q[1]) < H - 20 && Math.abs(q[2]) < H - 20); S.ph = [];
  S.g = (map.g || []).filter(overlaps); S.rt = (map.rt || []).filter(e => (e[0] || []).some(q => Math.abs(q[0]) < H && Math.abs(q[1]) < H));
  const wi = []; (map.w || []).forEach((p, i) => { if (overlaps(p)) wi.push(i); }); S.w = wi.map(i => map.w[i]); S.wl = wi.map(i => map.wl[i]);
  S.x = Object.fromEntries(Object.entries(map.x || {}).map(([k, v]) => [k, v.filter(e => Array.isArray(e[0]) ? touches(e) : inside(e))]));
  S.bw = (map.bw || []).filter(e => touches(e.p));
  S.rb = (map.rb || []).filter(([pr]) => touches(pr));
  // the ground heights, cut down to the same square
  { const { x0, step, n, b } = map.hg, old = Buffer.from(b, 'base64'), i0 = Math.max(0, Math.floor((-(H + 20) - x0) / step)), m = Math.min(n - i0, Math.ceil(2 * (H + 20) / step) + 1), out = Buffer.alloc(m * m * 2);
    for (let r = 0; r < m; r++) old.copy(out, r * m * 2, ((r + i0) * n + i0) * 2, ((r + i0) * n + i0 + m) * 2);
    S.hg = { ...map.hg, x0: x0 + i0 * step, n: m, b: out.toString('base64') }; }
  const text = JSON.stringify(S); writeFileSync(path.join(root, 'phone.json'), text);
  console.log('phone.json', (text.length / 1e6).toFixed(1), 'MB;', S.b.length, 'buildings', S.t.length, 'trees', S.r.length, 'roads');
}
writeFileSync(path.join(root, 'game.html'), tpl.replace('%%SCRIPTS%%', () => '<script>' + js + '</script>'));
const head = tpl.trimStart().startsWith('<!doctype') ? '' : '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n';
const page = tpl.includes('</head>') ? tpl : tpl.replace('<canvas id="gl">', '</head><body>\n<canvas id="gl">');
// lifelike people, if tools/convert_people.mjs has made them
let peopleData = '';
if (existsSync(path.join(root, 'people.json'))) { const p = JSON.parse(readFileSync(path.join(root, 'people.json'), 'utf8')); const uri = (f, t) => 'data:image/' + t + ';base64,' + readFileSync(path.join(root, 'people', f)).toString('base64');
  p.tex = p.people.map((_, i) => [uri(i + '.webp', 'webp'), uri(i + '_n.jpg', 'jpeg')]); peopleData = '<script>window.PEOPLE_DATA=' + JSON.stringify(p) + '</script>\n'; }
// ready-made vehicles, if tools/convert_vehicles.mjs has made them
let vehicleData = '';
if (existsSync(path.join(root, 'vehicles.json'))) { const v = JSON.parse(readFileSync(path.join(root, 'vehicles.json'), 'utf8')); v.tex = {}; for (const c of v.cars) for (const p of [...c.parts, ...c.wheels.flatMap(w => w.parts)]) for (const i of [p.map, p.mr]) if (i !== null && i !== undefined) v.tex[i] = 'data:image/webp;base64,' + readFileSync(path.join(root, 'vehicles', i + '.webp')).toString('base64');
  vehicleData = '<script>window.VEHICLE_DATA=' + JSON.stringify(v) + '</script>\n'; }
// photo surfaces, made by tools/surface_textures.py
let surfaceData = '';
if (existsSync(path.join(root, 'surfaces.json'))) { const m = JSON.parse(readFileSync(path.join(root, 'surfaces.json'), 'utf8')); const names = [...Object.keys(m).flatMap(k => [k, k + '_n', ...((m[k]?.rough || m[k]?.hasRough) && existsSync(path.join(root, 'surfaces', k + '_r.webp')) ? [k + '_r'] : [])]), 'leaf_plane', 'leaf_lime', 'leaf_small'];
  m.tex = Object.fromEntries(names.map(n => [n, 'data:image/webp;base64,' + readFileSync(path.join(root, 'surfaces', n + '.webp')).toString('base64')])); surfaceData = '<script>window.SURFACE_DATA=' + JSON.stringify(m) + '</script>\n'; }
// sky photos, made by tools/sky_photos.py
let skyData = '';
if (existsSync(path.join(root, 'skies.json'))) { const m = JSON.parse(readFileSync(path.join(root, 'skies.json'), 'utf8'));
  m.tex = Object.fromEntries(Object.keys(m).map(n => [n, 'data:image/webp;base64,' + readFileSync(path.join(root, 'skies', n + '.webp')).toString('base64')])); skyData = '<script>window.SKY_DATA=' + JSON.stringify(m) + '</script>\n'; }
// semantic layers fetched by tools/fetch_*.py (optional; built-ins cover missing files)
let layerData = '';
for (const [file, globalName] of [['bus_routes.json', 'BUS_ROUTES'], ['tube_entrances.json', 'TUBE_ENTRANCES'], ['bus_stops.json', 'BUS_STOPS'], ['cycle_hire.json', 'CYCLE_HIRE'], ['listed_buildings.json', 'LISTED_BUILDINGS'], ['osm_building_tags.json', 'OSM_BUILDING_TAGS'], ['ground_ao.json', 'GROUND_AO'], ['osm_road_tags.json', 'OSM_ROAD_TAGS'], ['osm_crossings.json', 'OSM_CROSSINGS'], ['ucl_detail.json', 'UCL_DETAIL'], ['local_detail.json', 'LOCAL_DETAIL']]) {
  const p = path.join(root, 'layers', file);
  if (existsSync(p)) layerData += '<script>window.' + globalName + '=' + readFileSync(p, 'utf8').trim() + '</script>\n';
}
const scripts = skyData + surfaceData + vehicleData + peopleData + layerData + '<script>window.MAP_DATA=' + mapStr + '</script>\n<script>' + js + '</script>\n' + (tpl.includes('</head>') ? '' : '</body></html>\n');
writeFileSync(path.join(root, offlineName), head + page.replace('%%SCRIPTS%%', () => scripts));
console.log(path.join(dirArg, 'game.html'), (tpl.length + js.length) / 1e6 | 0, 'MB-ish; bundle', (js.length / 1e3 | 0) + ' KB; offline file', path.join(dirArg, offlineName), 'built');
