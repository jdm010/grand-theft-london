// Headless smoke test for the built game (westminster/game.html).
// Usage: npm run build && npm test        (needs Google Chrome; set CHROME_PATH to use another binary)
import { createServer } from 'http';
import { readFile, stat } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
    const busInfo = await page.evaluate(() => ({ n: __game.dbg.busRouteLabels.length, labels: __game.dbg.busRouteLabels }));
    ok(busInfo.n >= 100 && busInfo.labels.some(l => /^24\s{2}/.test(l)) && busInfo.labels.some(l => /^148\s{2}/.test(l)) && busInfo.labels.some(l => /^N\d+\s{2}/.test(l)), `TfL bus route blinds loaded (${busInfo.n} routes incl. night routes, e.g. ${busInfo.labels.slice(0, 3).join(' · ')})`);
    const tubeInfo = await page.evaluate(() => { const w = __game.town.stations.find(s => s.name === 'Westminster'); return { n: __game.town.stations.length, names: __game.town.stations.map(s => s.name), lines: __game.town.stations.reduce((a, s) => a + (s.lines || []).length, 0), westMeshes: w && w.g ? w.g.children.length : -1 }; });
    ok(tubeInfo.n >= 40 && ['Westminster', 'Charing Cross', 'Bank', 'Battersea Power Station'].every(n => tubeInfo.names.includes(n)) && tubeInfo.lines >= 80, `TfL Tube stations loaded (${tubeInfo.n} stations, ${tubeInfo.lines} line memberships, real entrances)`);
    ok(tubeInfo.westMeshes > 0 && tubeInfo.westMeshes <= 10, `station entrance meshes merged by material (Westminster: ${tubeInfo.westMeshes} draws instead of ~25)`);
    const stopInfo = await page.evaluate(() => ({ n: __game.dbg.busStopCount, flags: __game.data.x.bus.length }));
    ok(stopInfo.n >= 950 && stopInfo.flags >= 950, `TfL bus stops loaded (${stopInfo.n} in layer, ${stopInfo.flags} usable bus-stop flags replace the map's un-named bus nodes)`);
    const cycleInfo = await page.evaluate(() => __game.dbg.cycleStopCount);
    ok(cycleInfo >= 280, `TfL cycle hire stations loaded (${cycleInfo} docking stations in the playable square)`);
    const listedInfo = await page.evaluate(() => ({ n: __game.dbg.listedCount, m: __game.dbg.listedMatched }));
    ok(listedInfo.n >= 5000 && listedInfo.m >= 2500, `Historic England listed buildings loaded (${listedInfo.n} points, ${listedInfo.m} joined to map buildings)`);
    const facadeInfo = await page.evaluate(() => __game.dbg.facadeStats);
    ok(facadeInfo.available >= 20 && facadeInfo.matched >= 20, `precompiled facade render tiles loaded (${facadeInfo.available} Whitehall cells baked, ${facadeInfo.matched} matched to runtime cells)`);
    ok(facadeInfo.loadedDistricts.length === 1 && facadeInfo.pendingDistricts.includes('soho') && facadeInfo.pendingDistricts.includes('city'), `Soho/City facade districts wait to stream on demand (${facadeInfo.loadedDistricts.join(', ')} loaded; ${facadeInfo.pendingDistricts.join(', ')} pending)`);
    const aoChannels = await page.evaluate(() => ({ n: __game.dbg.groundAO, ch: __game.dbg.aoChannels }));
    ok(aoChannels.n && aoChannels.ch === 2, 'baked ground AO + sky-visibility map loaded (2 channels)');
    const roadInfo = await page.evaluate(() => ({ r: __game.dbg.roadTags, c: __game.dbg.crossings }));
    ok(roadInfo.r.matched >= 10000 && roadInfo.r.laned >= 3000 && roadInfo.r.busLanes >= 50, `OSM road rules joined (${roadInfo.r.matched} roads, ${roadInfo.r.laned} with real lane counts, ${roadInfo.r.busLanes} with bus lanes)`);
    ok(roadInfo.c >= 5000, `OSM mapped crossings loaded and snapped to roads (${roadInfo.c} crossings)`);
    const ucl = await page.evaluate(() => __game.dbg.ucl);
    const wilkins = ucl.buildings.find(b => b.n === 'Wilkins Building'), cruciform = ucl.buildings.find(b => b.n === 'Cruciform Building'), nww = ucl.buildings.find(b => b.n === 'North-West Wing');
    ok(wilkins && !wilkins.brick && wilkins.id === 'civic-classical' && nww && !nww.brick && ucl.porticos.some(p => p.w >= 24 && p.cols === 10) && cruciform && cruciform.id === 'gothic-revival' && cruciform.brick, `UCL Main Building reads as Portland-stone classical (10-column portico ${ucl.porticos[0]?.w}m wide; stone wings; Gothic red-brick Cruciform)`);
    const osmShops = await page.evaluate(() => { const t = __game.town; const tags = t.shopTags({ sx: -64.3, sz: -283.3, name: "St. James’s Café" }); const h = tags && tags.opening_hours; return { hours: h || '', open: t.openState('Mo-Fr 09:00-17:00', new Date(2026, 11, 28, 10, 30)), closed: t.openState('Mo-Fr 09:00-17:00', new Date(2026, 11, 28, 18, 30)), sun: t.openState('Mo-Fr 09:00-17:00; Su off', new Date(2026, 11, 27, 12, 0)), unknown: t.openState('sunrise-sunset', new Date(2026, 11, 28, 12, 0)) }; });
    ok(!!osmShops.hours && osmShops.open === true && osmShops.closed === false && osmShops.sun === false && osmShops.unknown === null, `OSM shop opening_hours tagged on a real cafe (${osmShops.hours}) and evaluated open/closed/unknown`);
    const typoInfo = await page.evaluate(() => ({ tagged: __game.dbg.osmTagged, s: __game.dbg.typologySummary, grammar: __game.dbg.typologyGrammar, ao: __game.dbg.groundAO }));
    ok(typoInfo.ao, 'baked ground ambient-occlusion map loaded');
    const g = typoInfo.grammar || {}, grammarTotal = Object.values(g).reduce((a, b) => a + b, 0);
    ok(typoInfo.tagged >= 15000 && typoInfo.s.total >= 38000 && typoInfo.s.byId['place-of-worship'] >= 30 && typoInfo.s.byId['city-tower'] >= 10, `OSM building tags + typology joined (${typoInfo.tagged} tagged buildings; ${typoInfo.s.byId['place-of-worship']} places of worship, ${typoInfo.s.byId['city-tower']} towers, ${typoInfo.s.byId['civic-classical']} civic classical, ${typoInfo.s.byId.victorian} Victorian)`);
    ok(grammarTotal >= 6000 && (g['civic-classical'] || 0) >= 1000 && (g.mews || 0) >= 5 && (g['gothic-revival'] || 0) >= 3 && (g.industrial || 0) >= 100, `typology drives facade grammar on ${grammarTotal} buildings (mews carriage doors, Gothic arches, classical, industrial, modern bays)`);
    const trafficInfo = await page.evaluate(() => { const g2 = __game, ai = g2.cars.filter(c => c.mode === 'ai'); return { n: ai.length, min: Math.min(...ai.map(c => Math.hypot(c.x - g2.player.x, c.z - g2.player.z))), grace: ai.filter(c => c.spawnGrace > 0).length }; });
    ok(trafficInfo.n >= 15 && trafficInfo.min >= 110 && trafficInfo.grace >= 10, `AI traffic spawns beyond the detail LOD with a collision grace period (${trafficInfo.n} cars, nearest ${Math.round(trafficInfo.min)} m, ${trafficInfo.grace} in grace)`);
    const before = await page.evaluate(() => [__game.player.x, __game.player.z]);
    await page.click('#go');
    await page.waitForTimeout(2000);
    ok(await page.evaluate(() => document.querySelector('#start').hidden), 'Start button enters the game');
    const frames = await page.evaluate(() => new Promise(r => { let n = 0; const tick = () => (++n >= 3 ? r(n) : requestAnimationFrame(tick)); requestAnimationFrame(tick); }));
    ok(frames >= 3, 'renders frames');
    const picks = await page.evaluate(() => { const out = []; for (let i = 0; i < 40; i++) out.push(__game.dbg.busRouteLabels[__game.dbg.chooseBusRoute()].split(/\s{2}/)[0]); return out; });
    ok(picks.every(p => /^(?:[A-Z]{1,3}\d+[A-Z]?|\d+[A-Z]?)$/.test(p)) && picks.some(p => ['3', '11', '12', '24', '53', '87', '88', '148', '159', '176', '453'].includes(p)), `bus blinds pick routes serving nearby stops (${[...new Set(picks)].slice(0, 8).join(', ')})`);
    // one graphics mode: every pixel on an ordinary screen, and G no longer changes anything
    const gfx = () => page.evaluate(() => ({ q: !!document.getElementById('q'), share: __game.dbg.resolutionScale, pr: __game.dbg.composer._pixelRatio, passes: __game.dbg.composer.passes.map(p => p.enabled).join() }));
    const g0 = await gfx(); await page.keyboard.press('g'); await page.waitForTimeout(250); const g1 = await gfx();
    ok(!g0.q && g0.share === 1 && g0.pr === 1 && g0.passes === g1.passes, `one graphics mode at full resolution (share ${g0.share}, G does nothing)`);
    await page.keyboard.press('r'); await page.waitForTimeout(250);
    const rainFar = await page.evaluate(() => __game.camera.far);
    await page.keyboard.press('r'); await page.waitForTimeout(250);
    ok(rainFar > 500 && rainFar < 1700, `fog-aware far culling narrows the camera in rain (camera.far=${Math.round(rainFar)} m)`);
    await page.keyboard.down('w'); await page.waitForTimeout(2200); await page.keyboard.up('w');
    const after = await page.evaluate(() => [__game.player.x, __game.player.z]);
    ok(Math.hypot(after[0] - before[0], after[1] - before[1]) > 0.25, 'W walks the player');
    const shot = await page.screenshot({ type: 'jpeg', quality: 70 });
    ok(shot.length > 20000, `canvas draws the city (${Math.round(shot.length / 1024)} KB frame)`);
    const walkUp = await page.evaluate(() => { const g = __game, port = g.dbg.ucl.porticos.find(p => p.w >= 24), px = port.x, pz = port.z, nx = Math.sin(port.ry), nz = Math.cos(port.ry), cx = Math.cos(port.ry), cz = -Math.sin(port.ry); const toW = (lx, lz) => [px + lx * cx + lz * nx, pz + lx * cz + lz * nz], fromW = (x, z) => { const dx = x - px, dz = z - pz; return [dx * cx + dz * cz, dx * nx + dz * nz]; };
      // Real UCL Imperial Steps: twin flanking return flights at local x = ±11.4, solid inscribed podium wall across centre.
      const [fx, fz] = toW(11.4, 16.6); g.teleport(fx, fz, Math.atan2(-nx, -nz)); g.look(Math.atan2(-nx, -nz)); const startH = g.groundAt(fx, fz); g.keys.KeyW = true; g.sim(4.2); g.keys.KeyW = false; g.sim(0.3); const landLocal = fromW(g.player.x, g.player.z), landH = g.player.gy;
      const [ux, uz] = toW(0, 10.6); g.teleport(ux, uz, Math.atan2(-nx, -nz)); g.look(Math.atan2(-nx, -nz)); g.keys.KeyW = true; g.sim(3.5); g.keys.KeyW = false; g.sim(0.3); const endLocal = fromW(g.player.x, g.player.z), endH = g.player.gy;
      const [wx, wz] = toW(0, 16.5); g.teleport(wx, wz, Math.atan2(-nx, -nz)); g.look(Math.atan2(-nx, -nz)); g.keys.KeyW = true; g.sim(2); g.keys.KeyW = false; const wallZ = fromW(g.player.x, g.player.z)[1];
      g.teleport(g.SPAWN.x, g.SPAWN.z, g.SPAWN.h); g.sim(0.2);
      return { startH, landH, landLocal, endH, endLocal, wallZ, platforms: g.cells.pGrid.size }; });
    ok(walkUp.platforms > 15 && walkUp.landH > walkUp.startH + 1.5 && walkUp.endH > walkUp.startH + 3.4 && walkUp.endLocal[1] < 6.4, `player climbs the UCL flanking return flight (+${(walkUp.landH - walkUp.startH).toFixed(1)} m) and upper flight onto the portico podium (+${(walkUp.endH - walkUp.startH).toFixed(1)} m, local z ${walkUp.endLocal[1].toFixed(2)})`);
    ok(ucl.mappedSteps >= 5, `OSM mapped local steps layer rendered (${ucl.mappedSteps} outdoor step runs with platform collision)`);
    ok(walkUp.wallZ > 11.4, `solid central podium retaining wall blocks walking straight under the UCL landing (stopped at local z ${walkUp.wallZ.toFixed(2)})`);
    // map and phone open and close without errors
    await page.keyboard.press('m'); await page.waitForTimeout(700);
    ok(await page.evaluate(() => __game.cityMap.open), 'M opens the map');
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    await page.keyboard.press('p'); await page.waitForTimeout(500);
    ok(await page.evaluate(() => __game.menu.open), 'P opens the phone');
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    // map fast travel
    const travel = await page.evaluate(() => { const p = __game.player, before = [p.x, p.z]; const ok = __game.cityMap.travelTo(120, -700); return { ok, before, after: [p.x, p.z] }; });
    ok(travel.ok && Math.hypot(travel.after[0] - 120, travel.after[1] + 700) < 180 && Math.hypot(travel.after[0] - travel.before[0], travel.after[1] - travel.before[1]) > 100, `map Travel mode jumps the player to the clicked area (${Math.round(travel.after[0])}, ${Math.round(travel.after[1])})`);
    // approaching Soho streams its precompiled facade district on demand
    await page.evaluate(() => __game.cityMap.travelTo(-280, -1300));
    await page.waitForFunction(() => __game.dbg.facadeStats.loadedDistricts.includes('soho'), undefined, { timeout: 15000 });
    const districtInfo = await page.evaluate(() => __game.dbg.facadeStats);
    ok(districtInfo.available >= 48 && districtInfo.loadedDistricts.includes('soho') && !districtInfo.loadedDistricts.includes('city'), `Soho facade district streamed on approach (${districtInfo.available} cells cached; city still pending)`);
    // collision solids use ground-floor prisms and leave arches open
    const collideInfo = await page.evaluate(() => { const marble = (__game.data.pts || []).find(p => p[0] === 'Marble Arch'); const inside = __game.solidAt(316, -250); return { marbleOpen: marble ? __game.solidAt(marble[1], marble[2]) === null : false, hasSolids: typeof inside !== 'undefined' }; });
    ok(collideInfo.marbleOpen && collideInfo.hasSolids, 'ground-solid collision keeps Marble Arch open (arches/passages passable)');
    // first-person camera toggle
    await page.keyboard.press('c'); await page.waitForTimeout(350);
    const fp = await page.evaluate(() => ({ first: __game.camera.position.distanceTo(__game.player.m.position), hidden: !__game.player.m.visible }));
    await page.keyboard.press('c'); await page.waitForTimeout(250);
    ok(fp.first < 3 && fp.hidden, `C switches to a first-person camera (eye ${fp.first.toFixed(2)} m from player, body hidden)`);
    // save/resume snapshot
    const saved = await page.evaluate(() => { const ok = __game.saveGame(true); const s = __game.readSave(); return { ok, s, hasState: !!(s && typeof s.x === 'number' && s.world && s.gfx) }; });
    ok(saved.ok && saved.hasState, `save snapshot stores position, car, world cycle and settings (${Math.round(saved.s.x)}, ${Math.round(saved.s.z)})`);
    const restored = await page.evaluate(() => { __game.teleport(0, 0, 0); __game.applySave(__game.readSave()); return { x: __game.player.x, z: __game.player.z }; });
    ok(Math.hypot(restored.x - saved.s.x, restored.z - saved.s.z) < 2, `applySave restores the saved position (${Math.round(restored.x)}, ${Math.round(restored.z)})`);
    // settings menu and auto cycle
    await page.keyboard.press('p'); await page.waitForTimeout(300);
    await page.evaluate(() => { const b = [...document.querySelectorAll('#menu ol button')].find(x => /Settings/.test(x.textContent)); if (b) b.click(); });
    await page.waitForTimeout(200);
    const settingsOpen = await page.evaluate(() => document.querySelector('#menu h2').textContent === 'Settings');
    ok(settingsOpen, 'Phone Settings menu opens (reduced motion, sound, save/load)');
    await page.evaluate(() => { const b = [...document.querySelectorAll('#menu ol button')].find(x => /Reduced motion/.test(x.textContent)); if (b) b.click(); });
    const rm = await page.evaluate(() => { const on = document.documentElement.classList.contains('reduced-motion'); const b = [...document.querySelectorAll('#menu ol button')].find(x => /Reduced motion/.test(x.textContent)); if (b) b.click(); return on; });
    ok(rm === true, 'Reduced motion setting toggles without errors');
    // accessibility display options: gamma/contrast filter + subtitle scale + remappable controls
    const disp = await page.evaluate(() => { const g = __game; const before = { ...g.settings }; const b1 = [...document.querySelectorAll('#menu ol button')].find(x => /Brightness/.test(x.textContent)); b1 && b1.click(); const b2 = [...document.querySelectorAll('#menu ol button')].find(x => /Contrast/.test(x.textContent)); b2 && b2.click(); const b3 = [...document.querySelectorAll('#menu ol button')].find(x => /Subtitle size/.test(x.textContent)); b3 && b3.click(); return { before, after: { ...g.settings }, filter: document.getElementById('gl').style.filter, scale: getComputedStyle(document.documentElement).getPropertyValue('--sub-scale') }; });
    ok(disp.after.gamma !== disp.before.gamma && disp.after.contrast !== disp.before.contrast && /brightness|contrast/.test(disp.filter), `gamma/contrast controls adjust the canvas filter (${disp.filter})`);
    ok(disp.after.subScale !== disp.before.subScale && parseFloat(disp.scale) === disp.after.subScale, `subtitle size setting updates HUD caption scale (${disp.scale.trim()})`);
    await page.evaluate(() => { const b = [...document.querySelectorAll('#menu ol button')].find(x => /Controls/.test(x.textContent)); if (b) b.click(); });
    await page.waitForTimeout(120);
    await page.evaluate(() => { const b = document.querySelector('#menu ol button'); if (b) b.click(); });
    await page.waitForTimeout(120);
    const capturing = await page.evaluate(() => ({ cap: __game.capturing, title: document.querySelector('#menu h2').textContent }));
    await page.keyboard.press('i'); await page.waitForTimeout(150);
    const rebound = await page.evaluate(() => ({ forward: __game.binds.forward, gu: document.getElementById('keys').textContent.includes('I'), title: document.querySelector('#menu h2').textContent }));
    ok(capturing.cap && capturing.title === 'Press a key' && rebound.forward === 'KeyI' && rebound.gu && rebound.title === 'Controls', `Settings → Controls rebinds an action key (forward → ${rebound.forward}, start guide updated)`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(120);
    const p0 = await page.evaluate(() => ({ x: __game.player.x, z: __game.player.z }));
    await page.keyboard.down('i'); await page.waitForTimeout(350); await page.keyboard.up('i'); await page.waitForTimeout(80);
    const p1 = await page.evaluate(() => ({ x: __game.player.x, z: __game.player.z }));
    ok(Math.hypot(p1.x - p0.x, p1.z - p0.z) > 0.35, `rebound key moves the player (${Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(2)} m on I)`);
    const persistOk = await page.evaluate(() => { __game.setBind('horn', 'KeyL'); __game.saveGame(true); __game.resetBinds(); __game.applySave(__game.readSave()); const ok = __game.binds.horn === 'KeyL' && __game.binds.forward === 'KeyI'; __game.resetBinds(); return ok; });
    ok(persistOk, 'save/restore preserves remapped controls');
    const resetOk = await page.evaluate(() => __game.binds.forward === 'KeyW' && __game.binds.horn === 'KeyQ');
    ok(resetOk, 'Controls reset restores default bindings');
    await page.evaluate(() => { __game.cycleGamma(); __game.cycleGamma(); __game.cycleGamma(); __game.cycleContrast(); __game.cycleContrast(); __game.cycleContrast(); __game.cycleSubtitle(); __game.cycleSubtitle(); __game.cycleSubtitle(); });
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    // automatic day/night and weather progression
    const auto = await page.evaluate(() => { const s0 = __game.state, c0 = __game.worldCycle; __game.advanceAuto(420); const n1 = __game.state.night; __game.advanceAuto(210); const n2 = __game.state.night; const c2 = __game.worldCycle; return { n0: s0.night, n1, n2, phase: c2.phase, weatherT: c2.weatherT, w0: c0.weatherT }; });
    ok(auto.n0 === false && auto.n1 === true && auto.n2 === false, `day/night cycles automatically (${auto.n0} → ${auto.n1} → ${auto.n2}, phase ${auto.phase.toFixed(2)})`);
    ok(auto.weatherT !== auto.w0 || auto.phase > 0, `weather clock advances automatically (timer ${auto.w0} → ${auto.weatherT})`);
    // swimming physics: teleport into the Thames and move
    const swim = await page.evaluate(() => { __game.teleport(520, -200, 0); __game.sim(0.5); const a = { swim: __game.player.swim, y: __game.player.m.position.y, ry: __game.player.m.rotation.x, gy: __game.player.gy }; return a; });
    ok(swim.swim === true && swim.ry > 0.4 && Math.abs(swim.y - swim.gy) < 1.2, `player floats/swims prone in water (swim=${swim.swim}, tilt=${swim.ry.toFixed(2)}, y=${swim.y.toFixed(2)})`);
    // Tube cutscene: open Westminster's Tube menu, choose the nearest station, watch the cutscene transition
    const tube = await page.evaluate(() => { __game.teleport(297.4, -340.5, 0); __game.sim(0.1); const s = __game.town.stations.find(o => o.name === 'Westminster'); __game.town.tubeMenu(s); const first = document.querySelector('#menu ol button'); const label = first ? first.querySelector('span').textContent : ''; if (first) first.click(); return { label, tube: document.getElementById('fade').classList.contains('tube'), text: document.getElementById('fade').textContent }; });
    ok(tube.tube && /UNDERGROUND/.test(tube.text) && /Mind the gap/.test(tube.text), `Tube journey plays a carriage cutscene to ${tube.label}`);
    await page.waitForTimeout(3700);
    ok(await page.evaluate(() => !document.getElementById('fade').classList.contains('on')), 'Tube cutscene finishes and returns to the street');
    ok(errors.length === 0, 'no console or page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
    await page.close();
  }
  // 1b. compiled tile mode: ?tiles=1 loads manifest + spine + 400 tiles and rebuilds the legacy data object
  {
    const page = await browser.newPage({ viewport: { width: 1152, height: 720 } });
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    const tileHits = {};
    await page.route('**/tiles/tile-05-05.ltl*', route => { tileHits.hit = (tileHits.hit || 0) + 1; return tileHits.hit === 1 ? route.fulfill({ status: 503, body: 'down' }) : route.continue(); });
    await page.addInitScript(() => performance.setResourceTimingBufferSize(2000));   // 400 tiles + assets exceeds the default 250-entry buffer
    await page.goto(base + '/westminster/game.html?tiles=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await ready(page);
    const info = await page.evaluate(() => ({
      b: __game.data.b.length, r: __game.data.r.length, t: __game.data.t.length, hg: __game.data.hg.n,
      named: __game.data.b.filter(b => b[2]).length, portals: __game.dbg.tunnelPortals.length,
      fetched: performance.getEntriesByType('resource').filter(e => /\/tiles\/tile-\d+-\d+\.ltl/.test(e.name)).length,
      manifest: performance.getEntriesByType('resource').some(e => /\/tiles\/manifest\.json/.test(e.name)),
    }));
    ok(info.b === 38538 && info.r === 49303 && info.t === 66608 && info.hg === 1506, `?tiles=1 restores the full city (${info.b} buildings, ${info.r} roads, ${info.t} trees, ${info.fetched} tile files)`);
    const ts = await page.evaluate(() => ({ workers: window.__tileStore?.workers.length || 0, fetched: window.__tileStore?.stats.fetched || 0, retries: window.__tileStore?.stats.retries || 0, storeTiles: window.__tileStore?.size || 0 }));
    ok(info.manifest && ts.workers === 4 && ts.fetched >= 400 && ts.storeTiles >= 400 && info.portals >= 20, `?tiles=1 fetched the manifest, spine and all 400 tiles through 4 decode workers (+ ${ts.retries} retry) and still builds tunnels`);
    ok(tileHits.hit >= 2 && ts.retries >= 1, `a failed tile file is retried through the worker pool (${tileHits.hit} requests)`);
    await page.click('#go');
    await page.waitForTimeout(1500);
    ok(await page.evaluate(() => document.querySelector('#start').hidden), '?tiles=1 enters the game');
    const frames = await page.evaluate(() => new Promise(r => { let n = 0; const tick = () => (++n >= 3 ? r(n) : requestAnimationFrame(tick)); requestAnimationFrame(tick); }));
    ok(frames >= 3, '?tiles=1 renders frames');
    await page.keyboard.press('m'); await page.waitForTimeout(500);
    ok(await page.evaluate(() => __game.cityMap.open), '?tiles=1 opens the map');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    const unexpected = errors.filter(e => !/status of 503/.test(e));   // the injected tile 503 is logged by Chrome itself
    ok(unexpected.length === 0, '?tiles=1 has no unexpected console or page errors' + (unexpected.length ? ': ' + unexpected.slice(0, 3).join(' | ') : ''));
    await page.close();
  }
  // 1c. pilot district mode: ?tiles=1&pilot=1 loads only the 6x6 tiles around Whitehall (36 files, cropped terrain)
  {
    const page = await browser.newPage({ viewport: { width: 1152, height: 720 } });
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.goto(base + '/westminster/game.html?tiles=1&pilot=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await ready(page);
    const info = await page.evaluate(() => ({ b: __game.data.b.length, half: __game.data.c.half, hgN: __game.data.hg.n, tiles: window.__tileStore?.stats.fetched || 0, workers: window.__tileStore?.workers.length || 0, manifest: performance.getEntriesByType('resource').some(e => /\/tiles\/manifest\.json/.test(e.name)) }));
    ok(info.b > 1000 && info.b < 38538 && info.half === 900 && info.hgN === 451 && info.manifest && info.tiles >= 30 && info.tiles <= 40 && info.workers === 4, `?pilot=1 boots the Whitehall pilot from ${info.tiles} tiles (${info.b} buildings, cropped ${info.hgN}x${info.hgN} terrain) instead of all 400`);
    await page.click('#go');
    await page.waitForTimeout(1200);
    const frames = await page.evaluate(() => new Promise(r => { let n = 0; const tick = () => (++n >= 3 ? r(n) : requestAnimationFrame(tick)); requestAnimationFrame(tick); }));
    ok(frames >= 3, 'Whitehall pilot enters the game and renders frames');
    ok(errors.length === 0, 'pilot mode has no console or page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
    await page.close();
  }
  // 1d. phone profile: touch UI appears and the game enters/renders without errors
  {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.goto(base + '/westminster/game.html?phone=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await ready(page);
    const phoneInfo = await page.evaluate(() => ({ phone: document.documentElement.classList.contains('phone'), touch: document.getElementById('touch').classList.contains('on'), stick: !!document.getElementById('stick') }));
    ok(phoneInfo.phone && phoneInfo.touch && phoneInfo.stick, 'phone profile shows touch controls and joystick');
    await page.click('#go'); await page.waitForTimeout(1200);
    const frames = await page.evaluate(() => new Promise(r => { let n = 0; const tick = () => (++n >= 3 ? r(n) : requestAnimationFrame(tick)); requestAnimationFrame(tick); }));
    ok(frames >= 3 && await page.evaluate(() => document.querySelector('#start').hidden), 'phone profile enters the game and renders');
    ok(errors.length === 0, 'phone profile has no console or page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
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
