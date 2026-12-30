// Teleport-hitch probe: starts the game, teleports to Whitehall with the full-detail budget, and records the
// blocking call plus the next 120 animation frames. Usage: npm run perf:hitch [-- --page game.html]
import { createServer } from 'http';
import { readFile, stat, writeFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const pageFile = opt('--page', 'game.html');
const outFile = opt('--out', '');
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
const exe = process.env.CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const browser = await chromium.launch(exe
  ? { headless: true, executablePath: exe, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] }
  : { headless: true, channel: process.env.CHROME_CHANNEL || 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
let report = { page: pageFile };
try {
  const page = await browser.newPage({ viewport: { width: 1152, height: 720 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base + '/westminster/' + pageFile, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => { const b = document.querySelector('#go'); return b && !b.disabled && b.textContent === 'Start'; }, undefined, { timeout: 120000 });
  await page.click('#go');
  await page.waitForTimeout(1500);
  const out = await page.evaluate(async () => {
    const g = __game, slow = new Map();
    let built = 0;
    for (const l of g.lazy) {
      const build = l.build;
      l.build = function () {
        const t = performance.now(), r = build.apply(this, arguments), dt = performance.now() - t;
        if (dt > 10) slow.set(l.half + '|' + l.range, Math.max(slow.get(l.half + '|' + l.range) || 0, dt));
        built++;
        return r;
      };
    }
    const t0 = performance.now();
    g.teleport(297.4, -340.5, Math.PI);   // the Banqueting House pavement in Whitehall
    const blockMs = performance.now() - t0;
    const frames = [];
    await new Promise(resolve => {
      let last = performance.now(), n = 0;
      const tick = t => { frames.push(t - last); last = t; if (++n < 120) requestAnimationFrame(tick); else resolve(); };
      requestAnimationFrame(tick);
    });
    const sorted = frames.slice().sort((a, b) => a - b);
    return {
      blockMs: +blockMs.toFixed(1), built, lazyResident: g.lazy.filter(l => l.objs).length,
      framesOver33: frames.filter(x => x > 33.4).length, framesOver50: frames.filter(x => x > 50).length,
      medianMs: +sorted[Math.floor(sorted.length / 2)].toFixed(1), maxMs: +Math.max(...frames).toFixed(1),
      slowestBuilds: [...slow.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([sig, ms]) => [sig, +ms.toFixed(1)]),
      firstFramesMs: frames.slice(0, 24).map(x => Math.round(x)),
    };
  });
  report = { ...report, ...out, errors };
  console.log(`teleport probe (${pageFile})`);
  console.log(`  blocking call ${report.blockMs} ms · resident detail ${report.lazyResident} cells · built ${report.built}`);
  console.log(`  next 120 frames: median ${report.medianMs} ms, max ${report.maxMs} ms, >33 ms ${report.framesOver33}, >50 ms ${report.framesOver50}`);
  console.log('  slowest builds: ' + report.slowestBuilds.map(([s, m]) => `${s}=${m}ms`).join(', '));
  if (errors.length) console.log('  errors: ' + errors.slice(0, 3).join(' | '));
  if (outFile) { await writeFile(path.resolve(root, outFile), JSON.stringify(report, null, 2) + '\n'); console.log('  report written to ' + outFile); }
  await page.close();
} catch (e) {
  console.error('hitch probe failed: ' + (e && e.message ? e.message.split('\n')[0] : e));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
