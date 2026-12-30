// Repeatable performance probe for the built game (westminster/game.html).
// Usage: npm run perf [-- --out perf-report.json] [--enforce] [--frames 48]
// Starts a local static server, launches headless Chrome with the GPU enabled, runs the fixed camera
// spots from tools/probe.js frame by frame, prints a budget table and optionally gates on the
// regression ceilings in tools/perf_budgets.json.
import { createServer } from 'http';
import { readFile, stat, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const budgets = JSON.parse(await readFile(path.join(root, 'tools/perf_budgets.json'), 'utf8'));
const width = +opt('--width', budgets.viewport.width), height = +opt('--height', budgets.viewport.height);
const enforce = flag('--enforce');
const outFile = opt('--out', '');
const tag = opt('--tag', '');
const frames = +opt('--frames', 48), warm = +opt('--warm', 24);
const pageFile = opt('--page', 'game.html');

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
  ? { headless: true, executablePath: exe, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] }
  : { headless: true, channel: process.env.CHROME_CHANNEL || 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });

const report = { tag, when: new Date().toISOString(), viewport: { width, height }, frames, warm, budgets: budgets.metrics, spots: {}, summary: {} };
let failed = 0;
try {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const t0 = Date.now();
  await page.goto(base + '/westminster/' + pageFile, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => { const b = document.querySelector('#go'); return b && !b.disabled && b.textContent === 'Start'; }, undefined, { timeout: 120000 });
  report.readyS = +((Date.now() - t0) / 1000).toFixed(2);
  report.gpu = await page.evaluate(() => { const gl = __game.dbg.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info'); return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); });
  report.quality = await page.evaluate(() => ({ quality: document.getElementById('q')?.textContent || '', phone: document.documentElement.classList.contains('phone'), webgpu: !!navigator.gpu }));
  await page.addScriptTag({ path: path.join(root, 'tools/probe.js') });
  const probe = JSON.parse(await page.evaluate(({ frames, warm }) => window.GTL_PROBE({ frames, warm }), { frames, warm }));
  report.spots = probe.spots;
  report.scene = probe.scene;
  report.gpuMemory = probe.gpuMemory;
  report.pixelRatio = probe.pixelRatio;
  report.heapMB = probe.heapMB;
  report.errors = errors;

  const spots = Object.values(report.spots);
  const max = sel => Math.max(...spots.map(sel));
  const mean = sel => spots.reduce((a, s) => a + sel(s), 0) / Math.max(1, spots.length);
  report.summary = {
    readyS: report.readyS,
    frameMsP50: +mean(s => s.ms.p50).toFixed(2),
    frameMsP95: +max(s => s.ms.p95).toFixed(2),
    drawCallsP50: Math.round(mean(s => s.calls.p50)),
    drawCallsP95: Math.round(max(s => s.calls.p95)),
    drawCallsMax: Math.round(max(s => s.calls.max)),
    trianglesMP50: +mean(s => s.tris.p50).toFixed(2),
    trianglesMP95: +max(s => s.tris.p95).toFixed(2),
    trianglesMMax: +max(s => s.tris.max).toFixed(2),
    keptMB: Math.round(max(s => s.keptMB)),
    detailReloadS: +max(s => s.loadS).toFixed(2),
    heapMB: report.heapMB,
  };

  const rows = [
    ['readyS', report.summary.readyS, 's'],
    ['frameMsP50', report.summary.frameMsP50, 'ms median (mean of spots)'],
    ['frameMsP95', report.summary.frameMsP95, 'ms p95 (worst spot)'],
    ['drawCallsP50', report.summary.drawCallsP50, 'calls median (mean of spots)'],
    ['drawCallsP95', report.summary.drawCallsP95, 'calls p95 (worst spot)'],
    ['drawCallsMax', report.summary.drawCallsMax, 'calls max frame (worst spot)'],
    ['trianglesMP50', report.summary.trianglesMP50, 'M tris median (mean of spots)'],
    ['trianglesMP95', report.summary.trianglesMP95, 'M tris p95 (worst spot)'],
    ['trianglesMMax', report.summary.trianglesMMax, 'M tris max frame (worst spot)'],
    ['keptMB', report.summary.keptMB, 'MB GPU geometry (worst spot)'],
    ['heapMB', report.summary.heapMB, 'MB JS heap'],
    ['detailReloadS', report.summary.detailReloadS, 's (worst blocking load)'],
  ];
  console.log(`\nGrand Theft London performance probe — ${report.gpu}`);
  console.log(`viewport ${width}x${height} · ready ${report.readyS}s · ${spots.length} spots × ${frames} frames\n`);
  console.log('metric'.padEnd(15) + 'now'.padStart(10) + 'target'.padStart(10) + 'ceiling'.padStart(10) + '  result  unit');
  for (const [key, now, unit] of rows) {
    const b = budgets.metrics[key] || {};
    let state;
    if (!b.gate) state = now > b.ceiling ? 'report' : now > b.target ? 'over' : 'ok';
    else { state = now > b.ceiling ? 'FAIL' : now > b.target ? 'over' : 'ok'; if (now > b.ceiling) failed++; }
    console.log(key.padEnd(15) + String(now).padStart(10) + String(b.target ?? '—').padStart(10) + String(b.ceiling ?? '—').padStart(10) + '  ' + state.padEnd(6) + '  ' + unit);
  }
  console.log('\nper spot (median ms / p95 ms | calls p50 / p95 | M tris p50 / p95 | load s):');
  for (const [name, s] of Object.entries(report.spots)) console.log('  ' + name.padEnd(11) + `${s.ms.p50} / ${s.ms.p95} ms | ${s.calls.p50} / ${s.calls.p95} calls | ${s.tris.p50} / ${s.tris.p95} Mtris | ${s.loadS}s`);
  if (report.scene?.meshes) console.log(`\nscene: ${report.scene.meshes} meshes (${report.scene.instanced} instanced), ${report.scene.materials} materials, ${report.scene.geometries} geometries, ${report.scene.programs} programs; lazy detail built ${report.scene.lazyBuilt}/${report.scene.lazyTotal}; gpu ${JSON.stringify(report.gpuMemory)}`);
  if (errors.length) { console.log('\npage errors:\n  ' + errors.slice(0, 5).join('\n  ')); if (enforce) failed++; }
  if (outFile) { await writeFile(path.resolve(root, outFile), JSON.stringify(report, null, 2) + '\n'); console.log('\nreport written to ' + outFile); }
  await page.close();
} catch (e) {
  console.error('perf probe failed: ' + (e && e.message ? e.message.split('\n')[0] : e));
  failed++;
} finally {
  await browser.close();
  server.close();
}
if (failed) { console.error(`\n${failed} budget/regression check(s) failed`); process.exit(1); }
