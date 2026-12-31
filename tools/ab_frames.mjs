// Compare two builds on a busy machine: both pages stay open, take turns drawing frames that wait for the GPU, and the quickest turns count.
// Usage: node tools/ab_frames.mjs --a old.html --b game.html [--spots whitehall,ucl] [--night] [--rain]
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const opt = (n, d) => { const i = process.argv.indexOf(n); return i < 0 ? d : process.argv[i + 1]; };
const dpr = +opt('--dpr', 2);
const SPOTS = { whitehall: [315, -265, 305, -420], pavement: [317, -345, 329, -352], trafalgar: [256, -668, 182, -756], soho: [-83.8, -1294.8, -102.9, -1333.5], guards: [322, -384, 268, -385], ucl: [-237.4, -2555.7, -200.8, -2580.1], bridge: [560, 262, 450, 130] };
const names = opt('--spots', Object.keys(SPOTS).join(',')).split(',');
const MIME = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp3': 'audio/mpeg' };
const server = createServer(async (q, r) => { try { const f = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!f.startsWith(root + path.sep)) throw 0; const b = await readFile(f); r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(b); } catch { r.writeHead(404).end(); } });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const pages = [];
  for (const f of [opt('--a', 'old.html'), opt('--b', 'game.html')]) {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: dpr })).newPage();
    page.on('console', m => { if (m.type() === 'error') console.log(f, m.text().slice(0, 300)); });
    await page.goto(`http://127.0.0.1:${server.address().port}/westminster/${f}`);
    await page.waitForFunction(() => { const b = document.querySelector('#go'); return b && !b.disabled && b.textContent === 'Start'; }, undefined, { timeout: 120000 });
    await page.evaluate(() => document.querySelector('#go').click()); await page.waitForTimeout(2000);
    for (const [flag, key, k] of [['--rain', 'KeyR', 'raining'], ['--night', 'KeyN', 'night']]) { await page.keyboard.press(key); if (await page.evaluate(k => __game.state[k], k) !== process.argv.includes(flag)) await page.keyboard.press(key); }
    pages.push(page);
  }
  for (const n of names) {
    const [x, z, tx, tz] = SPOTS[n], best = [[], []];
    for (const p of pages) { await p.bringToFront(); await p.evaluate(([x, z, a]) => __game.teleport(x, z, a), [x, z, Math.atan2(tx - x, tz - z)]); await p.waitForTimeout(8000); }
    for (let t = 0; t < 16; t++) for (const i of t % 2 ? [1, 0] : [0, 1]) { await pages[i].bringToFront(); best[i].push(...await pages[i].evaluate(() => { const g = __game, gl = g.dbg.renderer.getContext(), px = new Uint8Array(4), out = [];
      for (let k = 0; k < 4; k++) { const t0 = performance.now(); g.bench(2); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); out.push((performance.now() - t0) / 2); } return out; })); }
    const q = (a, f) => a.sort((u, v) => u - v)[Math.floor(a.length * f)].toFixed(1);
    console.log(n.padEnd(10), ...['a', 'b'].map((l, i) => `${l}: quickest tenth ${q(best[i], 0.1)} ms, middle ${q(best[i], 0.5)} ms  `), ...await Promise.all(pages.map(p => p.evaluate(() => 'x' + __game.dbg.composer._pixelRatio.toFixed(2)))));
  }
} finally { await browser.close(); server.close(); }
