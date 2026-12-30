// Bake precompiled full-facade render cells for the Whitehall pilot.
// Usage: node tools/bake_facade_tiles.mjs [--out westminster/render-tiles/whitehall-facades.json.gz]
// Requires a built westminster/game.html. Runs the normal runtime facade generator for cells in the pilot box and
// serialises the resulting instanced batches (module key, material role, matrices, colours) into one gzip file.
import { createServer } from 'http';
import { readFile, stat, writeFile, mkdir } from 'fs/promises';
import { gzipSync } from 'zlib';
import { existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const outFile = path.resolve(root, opt('--out', 'westminster/render-tiles/whitehall-facades.json.gz'));
const box = opt('--box', '60,-600,540,-60').split(',').map(Number);   // xmin,zmin,xmax,zmax of cell centres
if (box.length !== 4 || box.some(v => !Number.isFinite(v))) { console.error('--box must be four numbers xmin,zmin,xmax,zmax'); process.exit(1); }

const MIME = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript', '.mjs': 'text/javascript', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (p === '/') p = '/index.html';
    const file = path.join(root, p);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    const st = await stat(file);
    if (!st.isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': st.size });
    res.end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
if (!existsSync(path.join(root, 'westminster/game.html'))) { console.error('westminster/game.html missing — run npm run build first'); process.exit(1); }
const exe = process.env.CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const browser = await chromium.launch(exe
  ? { headless: true, executablePath: exe, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] }
  : { headless: true, channel: process.env.CHROME_CHANNEL || 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 1152, height: 720 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '/westminster/game.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => { const b = document.querySelector('#go'); return b && !b.disabled && b.textContent === 'Start'; }, undefined, { timeout: 120000 });
  const cells = await page.evaluate(b => __game.dbg.bakeFacades(b), box);
  if (!cells.length) throw new Error('no full-facade cells found in bake box');
  let items = 0, instances = 0, meshes = 0, verts = 0;
  for (const c of cells) for (const it of c.items) { items++; instances += it.count; }
  for (const c of cells) for (const m of c.meshes || []) { meshes++; const p = m.attrs.position; verts += p ? p.length * 3 / 4 : 0; }
  const payload = { format: 'gtl-render/facades/2', version: 2, source: 'tools/bake_facade_tiles.mjs', box, cellCount: cells.length, itemCount: items, instanceCount: instances, meshCount: meshes, vertexCount: verts, cells };
  const raw = Buffer.from(JSON.stringify(payload));
  const gz = gzipSync(raw, { level: 9 });
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, gz);
  console.log(`baked ${cells.length} facade cells · ${items} instanced batches · ${instances} instances · ${meshes} meshes · ${verts} verts`);
  console.log(`raw ${(raw.length / 1e6).toFixed(2)} MB -> gzip ${(gz.length / 1e6).toFixed(2)} MB -> ${path.relative(root, outFile)}`);
  if (errors.length) console.log('page errors:', errors.slice(0, 3).join(' | '));
  await page.close();
} catch (e) {
  console.error('facade bake failed: ' + (e && e.message ? e.message : e));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
