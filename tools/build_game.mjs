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
if (existsSync(path.join(root, 'surfaces.json'))) { const m = JSON.parse(readFileSync(path.join(root, 'surfaces.json'), 'utf8')); const names = [...Object.keys(m).flatMap(k => [k, k + '_n']), 'leaf_plane', 'leaf_lime', 'leaf_small'];
  m.tex = Object.fromEntries(names.map(n => [n, 'data:image/webp;base64,' + readFileSync(path.join(root, 'surfaces', n + '.webp')).toString('base64')])); surfaceData = '<script>window.SURFACE_DATA=' + JSON.stringify(m) + '</script>\n'; }
const scripts = surfaceData + vehicleData + peopleData + '<script>window.MAP_DATA=' + mapStr + '</script>\n<script>' + js + '</script>\n' + (tpl.includes('</head>') ? '' : '</body></html>\n');
writeFileSync(path.join(root, offlineName), head + page.replace('%%SCRIPTS%%', () => scripts));
console.log(path.join(dirArg, 'game.html'), (tpl.length + js.length) / 1e6 | 0, 'MB-ish; bundle', (js.length / 1e3 | 0) + ' KB; offline file', path.join(dirArg, offlineName), 'built');
