// What a player actually sees: real game loop, Retina pixel ratio, the finished picture, standing still and on the move.
// Usage: node tools/retina_shots.mjs [--out dir] [--dpr 2] [--spots whitehall,pavement] [--rain] [--night] [--page game.html] [--fps-only]
import { createServer } from 'http';
import { readFile, mkdir } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const opt = (n, d) => { const i = process.argv.indexOf(n); return i < 0 ? d : process.argv[i + 1]; };
const out = path.resolve(root, opt('--out', 'shots/retina')), dpr = +opt('--dpr', 2);
const SPOTS = { whitehall: [315, -265, 305, -420], pavement: [317, -345, 329, -352], trafalgar: [256, -668, 182, -756], soho: [-83.8, -1294.8, -102.9, -1333.5], guards: [322, -384, 268, -385], ucl: [-237.4, -2555.7, -200.8, -2580.1], bridge: [560, 262, 450, 130] };
const names = opt('--spots', Object.keys(SPOTS).join(',')).split(',');
const MIME = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp3': 'audio/mpeg' };
const server = createServer(async (q, r) => { try { const f = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!f.startsWith(root + path.sep)) throw 0; const b = await readFile(f); r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(b); } catch { r.writeHead(404).end(); } });
await new Promise(r => server.listen(0, '127.0.0.1', r)); await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: dpr })).newPage();
  page.on('pageerror', e => console.log('pageerror', e.message));
  page.on('console', m => { if (m.type() === 'error') console.log('console', m.text().slice(0, 400)); });
  await page.goto(`http://127.0.0.1:${server.address().port}/westminster/${opt('--page', 'game.html')}`);
  await page.waitForFunction(() => { const b = document.querySelector('#go'); return b && !b.disabled && b.textContent === 'Start'; }, undefined, { timeout: 120000 });
  await page.click('#go'); await page.waitForTimeout(3000);
  // mean time between real frames, so it includes the GPU
  const rate = ms => page.evaluate(ms => new Promise(done => { let n = 0; const t0 = performance.now(); const f = () => { n++; const t = performance.now() - t0; t > ms ? done(+(t / n).toFixed(1)) : requestAnimationFrame(f); }; requestAnimationFrame(f); }), ms);
  // pressing the key pins that setting for two minutes, so pin both again before every spot or the weather drifts mid-run
  const want = { raining: process.argv.includes('--rain'), night: process.argv.includes('--night') };
  const pin = async () => { for (const [k, key] of [['raining', 'KeyR'], ['night', 'KeyN']]) { await page.keyboard.press(key); if (await page.evaluate(k => __game.state[k], k) !== want[k]) await page.keyboard.press(key); } };
  for (const n of names) {
      const [x, z, tx, tz] = SPOTS[n]; await pin();
      await page.evaluate(([x, z, a]) => __game.teleport(x, z, a), [x, z, Math.atan2(tx - x, tz - z)]);
      await page.waitForTimeout(+opt('--settle', 5000));
      const still = await rate(3000); if (!process.argv.includes('--fps-only')) await page.screenshot({ path: `${out}/${n}_still.png` });
      await page.keyboard.down('KeyW'); await page.waitForTimeout(500); const moving = await rate(1500);
      if (!process.argv.includes('--fps-only')) await page.screenshot({ path: `${out}/${n}_move.png` }); await page.keyboard.up('KeyW');
      console.log(n.padEnd(10), `still ${still} ms (${Math.round(1000 / still)} fps)  moving ${moving} ms (${Math.round(1000 / moving)} fps)`, await page.evaluate(() => { const g = __game.dbg; return `renderer x${g.renderer.getPixelRatio()} composer x${g.composer._pixelRatio.toFixed(2)}`; }));
    }
} finally { await browser.close(); server.close(); }
