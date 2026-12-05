// Fighting: fists, a cricket bat and a pistol; people who run or hit back; your health, and what happens when it runs out.
import * as THREE from 'three';

const PI = Math.PI;
export const WEAPONS = {
  fists: { name: 'Fists', reach: 1.6, harm: 34, wait: 0.45, swing: 0.34, kind: 'punch' },
  bat: { name: 'Cricket bat', reach: 2.2, harm: 56, wait: 0.75, swing: 0.5, kind: 'bat' },
  pistol: { name: 'Pistol', reach: 50, harm: 55, wait: 0.36, swing: 0.3, kind: 'aim' }
};

export function createFighting(G) {
  const { player, peds, cars, rand, clamp, angDiff } = G;
  const arms = { have: { fists: true }, now: 'fists', ammo: 0 };
  const me = { health: 100, calm: 99, cool: 0, down: 0, dead: 0, struck: 0 };
  const shots = [], notes = [];

  // ---- what is in your hand ----
  const wood = new THREE.MeshStandardMaterial({ color: 0xc9a469, roughness: 0.6 }), metal = new THREE.MeshStandardMaterial({ color: 0x23262a, roughness: 0.35, metalness: 0.7 }), grip = new THREE.MeshStandardMaterial({ color: 0x1b1a19, roughness: 0.9 });
  function model(kind) {
    const g = new THREE.Group(), add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); };
    if (kind === 'bat') { add(new THREE.CylinderGeometry(0.018, 0.018, 0.24, 8), grip, 0, -0.02, 0); add(new THREE.BoxGeometry(0.1, 0.56, 0.04), wood, 0, -0.42, 0); }
    else { add(new THREE.BoxGeometry(0.032, 0.19, 0.045), metal, 0, -0.13, 0.015); add(new THREE.BoxGeometry(0.03, 0.05, 0.11), grip, 0, -0.045, -0.02); }
    return g;   // built hanging down the arm: it points wherever the forearm points
  }
  let held = null;
  function equip(name) {
    if (!arms.have[name]) return false;
    arms.now = name; if (held) { held.removeFromParent(); held = null; }
    if (name !== 'fists') { held = model(name); G.holdIn(player.m, held); }
    return true;
  }
  function give(name, ammo = 0) { arms.have[name] = true; arms.ammo = Math.min(240, arms.ammo + ammo); equip(name); }

  // ---- noise and flashes ----
  const lineMat = new THREE.LineBasicMaterial({ color: 0xffe7a0, transparent: true, opacity: 0.9, fog: false }), flashMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, fog: false });
  function tracer(ax, ay, az, bx, by, bz) {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(ax, ay, az), new THREE.Vector3(bx, by, bz)]), lineMat), flash = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), flashMat);
    flash.position.set(ax, ay, az); line.frustumCulled = false; G.scene.add(line, flash); shots.push({ line, flash, t: 0.07 });
  }
  const bang = level => { G.burst(1500, 0.5, level, 0.18); G.burst(140, 0.8, level * 1.3, 0.28); };
  const thud = hard => { G.burst(hard ? 380 : 260, 0.9, 0.3, 0.12); G.tone('sine', hard ? 190 : 150, 60, 0.12, 0.12); };

  // ---- other people ----
  function panic(x, z, range) { for (const p of peds) if (p.m.visible && (p.mode === 'rail' || p.mode === 'wander') && Math.hypot(p.x - x, p.z - z) < range) { p.mode = 'flee'; p.t = 5 + rand() * 5; p.h = Math.atan2(p.x - x, p.z - z); } }
  function knockOut(p) {
    p.mode = 'out'; p.t = 16; p.hp = 0; p.angry = false; p.m.userData.act = null; if (p.y === undefined) p.y = 0;
  }
  // someone has been struck by you, from the direction (dx, dz)
  function strike(p, harm, dx, dz, how) {
    const fresh = !p.struck; p.struck = true; p.hp = (p.hp === undefined ? 100 : p.hp) - harm; p.m.userData.act = null;
    thud(how !== 'punch');
    if (fresh && (G.state.wanted < (how === 'aim' ? 2 : 1) || p.police)) G.addWanted(p.police ? 2 : 1);
    else if (p.hp <= 0 && G.state.wanted < 3) G.addWanted(1);
    const shove = how === 'punch' ? 1.6 : 3.2;
    if (p.hp <= 0 || how === 'bat' || how === 'aim') {
      p.angry = p.hp > 0 && how === 'bat' && rand() < 0.3;
      p.vx = dx * shove; p.vz = dz * shove; p.vy = 2.2; p.y = 0.1; p.mode = 'down'; p.t = 2.6;
      if (p.hp <= 0) { const found = 5 + (rand() * 60 | 0); G.pay(found); G.note('+£' + found + ' dropped'); }
    } else {
      G.nudge(p, dx * 0.35, dz * 0.35);
      if (p.mode !== 'angry') { if (rand() < (p.police ? 1 : 0.4)) { p.mode = 'angry'; p.t = 18; p.wait = 0.7; } else { p.mode = 'flee'; p.t = 8; p.h = Math.atan2(dx, dz); } }
    }
  }

  // ---- your own attacks ----
  function attack() {
    if (me.cool > 0 || me.dead > 0 || me.down > 0 || player.car || player.swim) return;
    let name = arms.now; if (name === 'pistol' && arms.ammo <= 0) { G.burst(2600, 4, 0.08, 0.04); G.note('Out of ammo'); me.cool = 0.3; return; }
    const w = WEAPONS[name], yaw = G.camYaw, indoors = G.city.inside;
    if (indoors) { G.note('Not in here'); me.cool = 0.5; return; }
    me.cool = w.wait;
    // turn onto whoever you are looking at, or standing against
    let aim = null, best = 1e9;
    const gun = w.kind === 'aim';
    for (const p of peds) {
      if (!p.m.visible || p.mode === 'out') continue;
      const dx = p.x - player.x, dz = p.z - player.z, d = Math.hypot(dx, dz); if (d > w.reach + (gun ? 0 : 0.5)) continue;
      const off = Math.abs(angDiff(yaw, Math.atan2(dx, dz))), own = Math.abs(angDiff(player.h, Math.atan2(dx, dz)));
      if (gun) { if (off > 0.05 + 0.7 / Math.max(d, 3) || !G.clearLine(player.x, player.z, p.x, p.z)) continue; if (d < best) { best = d; aim = p; } }
      else { if (Math.min(off, own) > 1.15 && d > 0.8) continue; if (d + Math.min(off, own) < best) { best = d + Math.min(off, own); aim = p; } }
    }
    player.h = aim ? Math.atan2(aim.x - player.x, aim.z - player.z) : yaw;
    player.m.userData.act = { kind: w.kind, t: 0, len: w.swing };
    if (!gun) { G.burst(900, 0.7, 0.06, 0.12, 'bandpass'); me.land = { t: w.swing * 0.42, name }; return; }
    arms.ammo--;
    const h = player.h, fx = Math.sin(h), fz = Math.cos(h), gy = player.gy === undefined ? G.hAt(player.x, player.z) : player.gy;
    // how far the bullet gets before a wall, a car or the person aimed at
    let far = aim ? Math.hypot(aim.x - player.x, aim.z - player.z) : w.reach, hitCar = null;
    for (const c of cars) { if (c.sink) continue; const rx = c.x - player.x, rz = c.z - player.z, f = rx * fx + rz * fz; if (f > 1 && f < far - 0.5 && Math.abs(rx * fz - rz * fx) < 1.1) { far = f; hitCar = c; aim = null; } }
    for (let d = 1.5; d < far; d += 0.8) if (G.buildingAt(player.x + fx * d, player.z + fz * d)) { far = d; hitCar = aim = null; break; }
    tracer(player.x + fx * 0.75, gy + 1.38, player.z + fz * 0.75, player.x + fx * far, gy + (hitCar ? 0.9 : 1.2), player.z + fz * far);
    bang(0.45); panic(player.x, player.z, 45);
    if (aim) strike(aim, w.harm, fx, fz, 'aim');
    else if (hitCar) { G.hurt(hitCar, 14); thud(true); if (hitCar.mode === 'ai') { hitCar.tSpeed = 17; } if (G.state.wanted < (hitCar.kind === 'police' ? 3 : 1)) G.addWanted(1); }
    else if (G.state.wanted < 1 && peds.some(p => p.m.visible && Math.hypot(p.x - player.x, p.z - player.z) < 30)) G.addWanted(1);
  }
  // the moment a swing connects
  function land(name) {
    const w = WEAPONS[name], fx = Math.sin(player.h), fz = Math.cos(player.h); let hit = 0;
    for (const p of peds) {
      if (!p.m.visible || p.mode === 'out' || p.mode === 'down') continue;
      const dx = p.x - player.x, dz = p.z - player.z, d = Math.hypot(dx, dz); if (d > w.reach || (dx * fx + dz * fz) / (d || 1) < 0.35) continue;
      strike(p, w.harm * (0.85 + rand() * 0.3), dx / (d || 1), dz / (d || 1), w.kind); hit++; if (name === 'fists') break;
    }
    if (hit) { panic(player.x, player.z, 12); return; }
    for (const c of cars) { const dx = c.x - player.x, dz = c.z - player.z; if (Math.hypot(dx, dz) < w.reach + 1.2 && dx * fx + dz * fz > 0) { thud(true); if (name === 'bat') { G.hurt(c, 6); if (c.kind === 'police' && G.state.wanted < 1) G.addWanted(1); } break; } }
  }

  // ---- being hurt ----
  function damage(n, quiet) {
    if (me.dead > 0 || n <= 0) return;
    me.health = Math.max(0, me.health - n); me.calm = 0; me.struck = Math.min(1, me.struck + n / 30 + 0.15); if (!quiet) thud(false);
    if (me.health <= 0) { me.dead = 3.6; G.big('Wasted', '', '#ff4d5e'); G.menu.close(); if (!player.car) player.m.userData.act = null; }
  }
  const heal = n => { me.health = Math.min(100, me.health + n); };

  // ---- one step of the world ----
  function step(dt) {
    me.cool -= dt; me.calm += dt; me.struck = Math.max(0, me.struck - dt * 1.4); if (me.down > 0) me.down -= dt;
    if (me.land && (me.land.t -= dt) <= 0) { const n = me.land.name; me.land = null; if (!player.car) land(n); }
    for (const m of [player.m, ...peds.map(p => p.m)]) { const a = m.userData.act; if (a && (a.t += dt) >= a.len) m.userData.act = null; }
    if (me.dead > 0) { me.dead -= dt; if (me.dead <= 0) { me.health = 100; me.down = 0; G.wasted(); equip(arms.now); } return; }
    if (me.calm > 7 && me.health < 50) me.health = Math.min(50, me.health + dt * 2.5);
    // run down by traffic
    if (!player.car && !player.swim && me.down <= 0) for (const c of cars) {
      if (c.sink || Math.abs(c.x - player.x) > 8 || Math.abs(c.z - player.z) > 8) continue; const v = Math.hypot(c.vx, c.vz); if (v < 4.5) continue;
      const rx = player.x - c.x, rz = player.z - c.z, sh = Math.sin(c.h), ch = Math.cos(c.h), f = rx * sh + rz * ch, lat = rx * ch - rz * sh;
      if (Math.abs(f) < G.reach(c) + 1.5 && Math.abs(lat) < 1.45 && (c.vx * rx + c.vz * rz) > 0) { damage((v - 3) * 4.5); me.down = 1.1; player.vx = c.vx * 0.8 + (lat > 0 ? 3 : -3) * ch; player.vz = c.vz * 0.8 - (lat > 0 ? 3 : -3) * sh; if (c.mode === 'ai') c.spd *= 0.4; break; }
    }
    // only an armed response unit carries guns, and it is called out at three stars
    if (G.state.wanted >= 3) for (const c of cars) {
      if (!c.armed || c.mode !== 'police' || c.sink) continue;
      const d = Math.hypot(c.x - player.x, c.z - player.z); c.gun = (c.gun === undefined ? 1.5 : c.gun) - dt; if (c.gun > 0 || d > 30 || !G.clearLine(c.x, c.z, player.x, player.z)) continue;
      c.gun = 1.9 - G.state.wanted * 0.2 + rand() * 0.8;
      const hit = rand() < 0.55 - d / 90, y = (player.gy || 0) + 1.2, wide = hit ? 0 : 1.4;
      tracer(c.x, (c.gy || 0) + 1.5, c.z, player.x + (rand() - 0.5) * wide * 2, y, player.z + (rand() - 0.5) * wide * 2); bang(0.22 * Math.max(0.2, 1 - d / 40));
      if (hit) { if (player.car) { G.hurt(player.car, 5); damage(2, true); } else damage(7 + rand() * 4); }
    }
  }
  // a person who has decided to fight you; returns their walking speed
  function angry(p, dt) {
    const dx = player.x - p.x, dz = player.z - p.z, d = Math.hypot(dx, dz); p.t -= dt; p.wait -= dt;
    if (p.t < 0 || d > 35 || me.dead > 0 || player.car || player.swim) { p.mode = 'flee'; p.t = 3; return 0; }
    p.h += angDiff(p.h, Math.atan2(dx, dz)) * Math.min(1, dt * 8);
    if (d > 1.15) { const sp = Math.min(4.2, d * 2); p.x += Math.sin(p.h) * sp * dt; p.z += Math.cos(p.h) * sp * dt; G.collide(p, 0.35); return sp; }
    if (p.wait <= 0) { p.wait = 1 + rand() * 0.6; p.m.userData.act = { kind: 'punch', t: 0, len: 0.34 }; if (rand() < 0.75) damage(5 + rand() * 5); }
    return 0;
  }
  // time passing somewhere safe
  function rest(dt) { me.cool -= dt; me.calm += dt; me.struck = Math.max(0, me.struck - dt * 1.4); me.land = null; player.m.userData.act = null; }
  function draw(dt) { for (let i = shots.length - 1; i >= 0; i--) { const s = shots[i]; if ((s.t -= dt) > 0) continue; G.scene.remove(s.line, s.flash); s.line.geometry.dispose(); s.flash.geometry.dispose(); shots.splice(i, 1); } }

  const bar = document.getElementById('hp'), label = document.getElementById('weapon'), cross = document.getElementById('cross'), red = document.getElementById('red');
  let was = '';
  function hud() {
    const s = Math.round(me.health) + arms.now + arms.ammo + !!player.car + me.struck.toFixed(2) + G.city.inside;
    if (s === was) return; was = s;
    bar.style.width = me.health + '%'; bar.parentElement.classList.toggle('low', me.health < 30);
    label.textContent = WEAPONS[arms.now].name + (arms.now === 'pistol' ? ' · ' + arms.ammo : '');
    cross.hidden = !(arms.now === 'pistol' && !player.car && !G.city.inside);
    red.style.opacity = me.dead > 0 ? 0.75 : me.struck * 0.55;
  }
  function key(code) {
    if (code === 'KeyF') { attack(); return true; }
    const n = { Digit1: 'fists', Digit2: 'bat', Digit3: 'pistol' }[code];
    if (n) { if (!equip(n)) G.note('You do not have a ' + WEAPONS[n].name.toLowerCase() + ' yet'); return true; }
    return false;
  }
  return { arms, me, attack, damage, heal, give, equip, step, rest, angry, strike, knockOut, panic, draw, hud, key,
    get busy() { return me.dead > 0 || me.down > 0; } };
}
