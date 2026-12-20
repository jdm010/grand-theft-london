// Headless smoke test for the built game (westminster/game.html).
// Usage: npm run build && npm test        (needs Google Chrome; set CHROME_PATH to use another binary)
import { createServer } from 'http';
import { readFile, stat } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript', '.mjs': 'text/javascript', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.css': 'text/css' };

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
const launch = { headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] };
let browser;
try { browser = await chromium.launch(exe ? { ...launch, executablePath: exe } : { ...launch, channel: process.env.CHROME_CHANNEL || 'chrome' }); }
catch (e) { console.error('Could not launch Chrome:', e.message.split('\n')[0]); process.exit(1); }

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) failed++; };
const ready = (page, timeout = 120000) => page.waitForFunction(() => { const b = document.querySelector('#go'); return b && !b.disabled && b.textContent === 'Start'; }, undefined, { timeout });

try {
  // 1. clean load, start and walk
  {
    const page = await browser.newPage({ viewport: { width: 1152, height: 720 } });
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.goto(base + '/westminster/game.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await ready(page);
    ok(await page.evaluate(() => !!window.__game), 'game loads and exposes __game');
    const portalInfo = await page.evaluate(() => ({ n: __game.dbg.tunnelPortals.length, named: __game.dbg.tunnelPortals.filter(p => p.name).length }));
    ok(portalInfo.n >= 20 && portalInfo.named >= 10, `tunnel portals built (${portalInfo.n} portals, ${portalInfo.named} named)`);
    const before = await page.evaluate(() => [__game.player.x, __game.player.z]);
    await page.click('#go');
    await page.waitForTimeout(2000);
    ok(await page.evaluate(() => document.querySelector('#start').hidden), 'Start button enters the game');
    const frames = await page.evaluate(() => new Promise(r => { let n = 0; const tick = () => (++n >= 3 ? r(n) : requestAnimationFrame(tick)); requestAnimationFrame(tick); }));
    ok(frames >= 3, 'renders frames');
    await page.keyboard.down('w'); await page.waitForTimeout(2200); await page.keyboard.up('w');
    const after = await page.evaluate(() => [__game.player.x, __game.player.z]);
    ok(Math.hypot(after[0] - before[0], after[1] - before[1]) > 0.25, 'W walks the player');
    const shot = await page.screenshot({ type: 'jpeg', quality: 70 });
    ok(shot.length > 20000, `canvas draws the city (${Math.round(shot.length / 1024)} KB frame)`);
    // map and phone open and close without errors
    await page.keyboard.press('m'); await page.waitForTimeout(700);
    ok(await page.evaluate(() => __game.cityMap.open), 'M opens the map');
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    await page.keyboard.press('p'); await page.waitForTimeout(500);
    ok(await page.evaluate(() => __game.menu.open), 'P opens the phone');
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    ok(errors.length === 0, 'no console or page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
    await page.close();
  }
  // 2. a temporary 503 on a map part and a texture is retried and the game still loads
  {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    const hits = {};
    await page.route('**/world-3.json*', route => { hits.part = (hits.part || 0) + 1; return hits.part === 1 ? route.fulfill({ status: 503, body: 'Service Unavailable' }) : route.continue(); });
    await page.route('**/skies/*.webp*', route => { hits.sky = (hits.sky || 0) + 1; return hits.sky === 1 ? route.fulfill({ status: 503, body: '' }) : route.continue(); });
    await page.goto(base + '/westminster/game.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await ready(page);
    ok(hits.part >= 2, `a failed map part is retried (${hits.part} requests)`);
    ok(hits.sky >= 2, `a failed texture is retried (${hits.sky} requests)`);
    ok(await page.evaluate(() => !!window.__game && document.querySelector('#err').hidden), 'game loads after transient failures');
    await page.close();
  }
  // 3. a permanent failure shows a Try again button and no dead end
  {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    let block = true;
    await page.route('**/world-2.json*', route => block ? route.fulfill({ status: 503, body: 'down' }) : route.continue());
    await page.goto(base + '/westminster/game.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => { const b = document.querySelector('#go'); return b && !b.disabled && b.textContent === 'Try again'; }, { timeout: 60000 });
    ok(await page.evaluate(() => !document.querySelector('#err').hidden), 'a permanent failure explains what happened and offers Try again');
    block = false;
    await page.click('#go');
    await ready(page);
    ok(await page.evaluate(() => !!window.__game), 'Try again reloads into the game');
    await page.close();
  }
} catch (e) {
  console.error('FAIL ' + e.message.split('\n')[0]);
  failed++;
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
