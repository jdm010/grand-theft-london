// Repeatable golden screenshots of the built game (westminster/game.html) for visual regression checks.
// Usage: node tools/golden_shots.mjs [--out shots/latest] [--page game.html] [--set classic|extra|all]
//        [--extra] [--all] [--only whitehall,square] [--compare shots/baseline] [--threshold 0.97]
// Output defaults to shots/latest (git-ignored).
// With --compare, each shot is compared to <dir>/<name>.png with ffmpeg's ssim filter
// (set FFMPEG_PATH or have ffmpeg on PATH / in /opt/homebrew/bin) and the script exits non-zero
// only when a comparison fails or the run errors.
import { createServer } from 'http';
import { readFile, stat, writeFile, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const getOpt = (name, fallback) => {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const v = args[i + 1];
  if (v === undefined || v === '' || v.startsWith('--')) { console.error(`${name} requires a value`); process.exit(1); }
  return v;
};

const hasFlag = name => args.includes(name);

// Fixed camera spots, same as tools/probe.js: [x, dy, z, targetX, targetY, targetZ].
const CLASSIC_VIEWS = {
  whitehall: { cam: [316, 5, -250, 305, 8, -420], player: [315, -265], simSec: 4.5 },
  square: [250, 8, 80, 380, 8, 120],
  trafalgar: { cam: [254, 9, -672, 182, 23, -756], player: [256, -668], simSec: 4.5 },
  river: { cam: [620, 8, 240, 450, 4, 130], player: [725, 260] },
  banqueting: [303, 5, -345, 335, 9, -364],
  pavement: { cam: [317, 2.2, -345, 329, 3, -352], player: [317, -345] },
  guards: { cam: [322, 8, -384, 268, 9, -385], player: [322, -384], simSec: 4.5 },
  along: [312, 4, -290, 308, 8, -420],
  soho: [-100, 3, -500, 100, 6, -450],
};
// Extra landmark, weather, and lighting views (opt-in via --extra, --all, --set, or --only).
const EXTRA_VIEWS = {
  ucl_quad: { cam: [-237.38, 1.7, -2555.7, -200.772, 11, -2580.12], player: [-237.38, -2555.7] },
  ucl_steps: { cam: [-217.828, 1.7, -2568.7425, -205.764, 10.5, -2576.79] },
  ucl_cruciform: { cam: [-256, 1.8, -2544, -300, 10, -2517.5] },
  st_pauls: { cam: [2198, 2.5, -1315, 2231, 34, -1380] },
  parliament_river: { cam: [670, 9, 250, 440, 22, 170], player: [725, 260] },
  soho_dean: {
    cam: [-83.8, 1.75, -1294.8, -102.89983920245619, 6.5, -1333.5236146630016],
    player: [-83.8, -1294.8],
    simSec: 4.5,
  },
  whitehall_rain: { cam: [315, 2, -265, 307, 8, -420], player: [315, -265], rain: true, simSec: 4.5 },
  whitehall_night: { cam: [315, 2, -265, 307, 8, -420], player: [315, -265], night: true, simSec: 4.5 },
  whitehall_night_rain: { cam: [315, 2, -265, 307, 8, -420], player: [315, -265], night: true, rain: true, simSec: 4.5 },
  soho_dean_night_rain: {
    cam: [-83.8, 1.75, -1294.8, -102.89983920245619, 6.5, -1333.5236146630016],
    player: [-83.8, -1294.8],
    night: true,
    rain: true,
    simSec: 4.5,
  },
};
const ALL_VIEWS = { ...CLASSIC_VIEWS, ...EXTRA_VIEWS };
const VIEW_SETS = {
  classic: CLASSIC_VIEWS,
  extra: EXTRA_VIEWS,
  all: ALL_VIEWS,
};
const VIEWPORT = { width: 1152, height: 720 };
const SETTLE_FRAMES = 8;

const outDir = path.resolve(root, getOpt('--out', 'shots/latest'));
const pageFile = getOpt('--page', 'game.html').replace(/^\/+/, '');
const compareDir = getOpt('--compare', '') ? path.resolve(root, getOpt('--compare', '')) : '';
const threshold = Number(getOpt('--threshold', '0.97'));
if (!Number.isFinite(threshold)) { console.error('--threshold must be a number'); process.exit(1); }

const setName = getOpt('--set', hasFlag('--all') ? 'all' : hasFlag('--extra') ? 'extra' : 'classic');
if (!(setName in VIEW_SETS)) {
  console.error(`unknown --set "${setName}" (expected: ${Object.keys(VIEW_SETS).join(', ')})`);
  process.exit(1);
}
const onlyRaw = getOpt('--only', '');
let viewNames = Object.keys(VIEW_SETS[setName]);
if (onlyRaw) {
  const wanted = onlyRaw.split(',').map(s => s.trim()).filter(Boolean);
  const unknown = wanted.filter(n => !(n in ALL_VIEWS));
  if (unknown.length) { console.error(`unknown view(s): ${unknown.join(', ')} (known: ${Object.keys(ALL_VIEWS).join(', ')})`); process.exit(1); }
  viewNames = Object.keys(ALL_VIEWS).filter(n => wanted.includes(n));
}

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

const findFfmpeg = () => {
  const candidates = [];
  if (process.env.FFMPEG_PATH) candidates.push(process.env.FFMPEG_PATH);
  candidates.push('/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg');
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { encoding: 'utf8' });
  if (which.status === 0 && which.stdout) for (const line of which.stdout.split(/\r?\n/)) if (line.trim()) candidates.push(line.trim());
  for (const c of candidates) {
    if (c.includes(path.sep) ? !existsSync(c) : false) continue;
    const probe = spawnSync(c, ['-version'], { encoding: 'utf8', timeout: 10000 });
    if (probe.status === 0) return c;
  }
  return null;
};

let browser;
let failed = 0;
try {
  const pagePath = pageFile.split('?')[0], target = path.join(root, 'westminster', pagePath);
  if (!existsSync(target)) throw new Error(`westminster/${pagePath} missing — run npm run build first`);

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const exe = process.env.CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
  const launch = { headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] };
  try { browser = await chromium.launch(exe ? { ...launch, executablePath: exe } : { ...launch, channel: process.env.CHROME_CHANNEL || 'chrome' }); }
  catch (e) { throw new Error('could not launch Chrome: ' + String(e && e.message ? e.message : e).split('\n')[0]); }

  await mkdir(outDir, { recursive: true });
  const page = await browser.newPage({ viewport: VIEWPORT });
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') pageErrors.push('console: ' + m.text()); });

  console.log(`golden shots: ${pageFile} · ${VIEWPORT.width}x${VIEWPORT.height} · ${viewNames.length} view(s) → ${path.relative(root, outDir) || '.'}`);
  await page.goto(base + '/westminster/' + pageFile, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => { const b = document.querySelector('#go'); return b && !b.disabled && b.textContent === 'Start'; }, undefined, { timeout: 120000 });
  console.log('game ready');

  const manifest = {
    page: `westminster/${pageFile}`,
    viewport: { ...VIEWPORT },
    capturedAt: new Date().toISOString(),
    views: [],
  };

  let envDirty = false;
  for (let i = 0; i < viewNames.length; i++) {
    const name = viewNames[i];
    const v = ALL_VIEWS[name];
    const spec = Array.isArray(v) ? { cam: v } : v;
    const resetEnv = envDirty;
    await page.evaluate(([s, frames, clearEnv]) => {
      const g = window.__game;
      const [x, dy, z, tx, ty, tz] = s.cam;
      const pressKey = code => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code }));
        window.dispatchEvent(new KeyboardEvent('keyup', { code }));
      };
      const syncEnv = (wantNight, wantRain) => {
        // Use KeyN / KeyR so manualNight / manualRain pauses AUTO.pauseNight / AUTO.pauseRain for 120 s.
        if (g.state.night !== wantNight) pressKey('KeyN');
        else if (wantNight && g.worldCycle.pauseNight < 60) { pressKey('KeyN'); pressKey('KeyN'); }
        if (g.state.raining !== wantRain) pressKey('KeyR');
        else if (wantRain && g.worldCycle.pauseRain < 60) { pressKey('KeyR'); pressKey('KeyR'); }
      };
      const clearOverlays = () => {
        for (const id of ['big', 'toast', 'note']) {
          const el = document.getElementById(id);
          if (!el) continue;
          el.classList.remove('on');
          el.textContent = '';
        }
      };
      if (s.player) {
        const [px, pz] = s.player;
        g.teleport(px, pz, Math.atan2(tx - x, tz - z));
      }
      if (clearEnv || s.night || s.rain) syncEnv(!!s.night, !!s.rain);
      g.sim(s.simSec ?? 0.5);
      if (clearEnv || s.night || s.rain) syncEnv(!!s.night, !!s.rain);
      g.view([x, g.hAt(x, z) + dy, z, tx, g.hAt(tx, tz) + ty, tz]);
      if (s.player) g.step(0); // refresh HUD location card (#loc / #hint) for the teleported player
      clearOverlays();
      g.stream(5000, 5000, 1e9); // unload the previous spot first, like tools/probe.js
      g.stream((x + tx) / 2, (z + tz) / 2, 1e9);
      for (let f = 0; f < frames; f++) {
        if (clearEnv || s.night || s.rain) syncEnv(!!s.night, !!s.rain);
        clearOverlays();
        g.bench(1); // warm shaders and finish uploads
      }
      clearOverlays();
    }, [spec, SETTLE_FRAMES, resetEnv]);
    envDirty = !!(spec.night || spec.rain);
    const file = `${name}.png`;
    const filePath = path.join(outDir, file);
    await page.screenshot({ path: filePath, type: 'png' });
    const bytes = (await stat(filePath)).size;
    manifest.views.push({ name, file });
    console.log(`[${i + 1}/${viewNames.length}] ${name.padEnd(18)} saved ${file} (${Math.round(bytes / 1024)} KB)`);
  }

  await writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  if (pageErrors.length) console.log(`warning: ${pageErrors.length} page/console error(s) during capture: ${pageErrors.slice(0, 3).join(' | ')}`);
  await page.close();

  if (compareDir) {
    const ffmpeg = findFfmpeg();
    if (!ffmpeg) {
      console.log('\nffmpeg not found (checked FFMPEG_PATH, /opt/homebrew/bin and PATH) — skipping comparison.');
    } else {
      console.log(`\nSSIM vs ${path.relative(root, compareDir) || '.'} (threshold ${threshold})`);
      console.log('view'.padEnd(18) + 'ssim'.padStart(10) + '  result  notes');
      for (const { name, file } of manifest.views) {
        const cur = path.join(outDir, file);
        const ref = path.join(compareDir, file);
        let ssim = null, note = '';
        if (!existsSync(ref)) {
          note = 'baseline missing';
        } else {
          const r = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', '-nostats', '-i', cur, '-i', ref, '-lavfi', 'ssim', '-f', 'null', '-'], { encoding: 'utf8', timeout: 120000 });
          const out = `${r.stdout || ''}\n${r.stderr || ''}`;
          const matches = [...out.matchAll(/All:\s*([0-9]*\.?[0-9]+)/g)];
          if (r.status === 0 && matches.length) ssim = parseFloat(matches[matches.length - 1][1]);
          else note = (r.error ? r.error.message : (out.trim().split('\n').pop() || 'ffmpeg failed')).slice(0, 80);
        }
        const pass = ssim !== null && ssim >= threshold;
        if (!pass) failed++;
        const ssimText = ssim === null ? '—' : ssim.toFixed(6);
        console.log(name.padEnd(18) + ssimText.padStart(10) + '  ' + (pass ? 'PASS' : 'FAIL').padEnd(8) + note);
      }
    }
  }
} catch (e) {
  console.error('golden shots failed: ' + String(e && e.message ? e.message : e).split('\n')[0]);
  failed++;
} finally {
  if (browser) { try { await browser.close(); } catch { /* ignore */ } }
  await new Promise(r => { try { server.close(() => r()); } catch { r(); } });
}
if (failed) { console.error(`\n${failed} comparison/browser check(s) failed`); process.exit(1); }
console.log('\ndone');
