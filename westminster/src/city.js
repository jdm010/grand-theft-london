// The city you can use: Tube stations that take you across town, shops, pubs and cafés you can walk into, and your phone.
import * as THREE from 'three';

const PI = Math.PI;
// Official TfL line colours, used for the colour band along the bottom of station name plates.
const LINE_COLOURS = { Bakerloo: '#B36305', Central: '#E32017', Circle: '#FFD300', District: '#00782A', 'Hammersmith & City': '#F3A9BB', Jubilee: '#A0A5A9', Metropolitan: '#9B0056', Northern: '#000000', Piccadilly: '#003688', Victoria: '#0098D4', 'Waterloo & City': '#95CDBA' };
// Fallback entrance positions, used only when the TfL station layer (layers/tube_entrances.json) is missing.
const STATIONS = [
  ['Westminster', 51.5010, -0.1254], ["St James's Park", 51.4995, -0.1337], ['Victoria', 51.4962, -0.1437], ['Pimlico', 51.4893, -0.1334],
  ['Embankment', 51.5074, -0.1222], ['Charing Cross', 51.5081, -0.1263], ['Leicester Square', 51.5113, -0.1282], ['Covent Garden', 51.5129, -0.1241],
  ['Piccadilly Circus', 51.5099, -0.1342], ['Green Park', 51.5067, -0.1428], ['Hyde Park Corner', 51.5030, -0.1522], ['Marble Arch', 51.5135, -0.1583],
  ['Oxford Circus', 51.5152, -0.1415], ['Tottenham Court Road', 51.5163, -0.1307], ['Holborn', 51.5174, -0.1201], ['Temple', 51.5111, -0.1141],
  ['Blackfriars', 51.5118, -0.1035], ['Waterloo', 51.5036, -0.1135], ['Lambeth North', 51.4991, -0.1118], ['Southwark', 51.5040, -0.1051]
];
const PLACES = {
  pub: { types: ['pub', 'bar'], word: 'pub', floor: 'boards', wall: 0x2f4a3c, trim: 0x4a2c1a, menu: [['Pint of bitter', 7, 12], ['Fish and chips', 16, 55], ['Sunday roast', 24, 100]] },
  cafe: { types: ['cafe', 'fast_food', 'restaurant', 'bakery', 'ice_cream'], word: 'café', floor: 'tiles', wall: 0xd9c7a8, trim: 0x8a5a38, menu: [['Cup of tea', 3, 10], ['Bacon roll', 8, 32], ['Full English', 15, 100]] },
  shop: { types: ['convenience', 'supermarket', 'newsagent'], word: 'shop', floor: 'lino', wall: 0xd8dde0, trim: 0x2f5f8a, menu: [['Chocolate bar', 2, 8], ['Meal deal', 6, 28], ['First aid kit', 30, 100]] },
  chemist: { types: ['pharmacy', 'chemist'], word: 'chemist', floor: 'lino', wall: 0xe9efee, trim: 0x1f7a5c, menu: [['Plasters', 5, 15], ['Painkillers', 9, 30], ['First aid kit', 25, 100]] },
  sports: { types: ['sports'], word: 'sports shop', floor: 'boards', wall: 0xc9ccd2, trim: 0x23272e, menu: [['Energy drink', 3, 12]], bat: 60 }
};
const KIND = {}; for (const [k, p] of Object.entries(PLACES)) for (const t of p.types) KIND[t] = k;

// OSM opening_hours evaluator for the common weekly subset (day lists/ranges + time ranges, off, 24/7).
// Returns true/false when confident, null when the expression is too complex (e.g. seasonal or "sunrise").
const DOW = { mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6, su: 0 };
function parseDayPart(str, day) {
  let matched = false;
  for (const seg of str.split(',')) {
    const m = /^([a-z]{2})(?:-([a-z]{2}))?$/.exec(seg); if (!m) return null;
    const a = DOW[m[1]], b = m[2] ? DOW[m[2]] : a; if (a === undefined || b === undefined) return null;
    if (a <= b ? day >= a && day <= b : day >= a || day <= b) matched = true;
  }
  return matched;
}
function parseTimeRanges(hours) {
  if (/\boff\b|\bclosed\b/i.test(hours)) return { off: true };
  const ranges = [], m = /(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/g; let r;
  while ((r = m.exec(hours))) { const a = +r[1] * 60 + +r[2], b = +r[3] * 60 + +r[4]; if (a <= 1440 && b <= 1440) ranges.push([a, b]); }
  return ranges.length ? { ranges } : null;
}
export function openState(spec, now = new Date()) {
  if (!spec) return null;
  const raw = String(spec).trim(); if (!raw) return null;
  if (/^24\/7$/i.test(raw)) return true;
  const rules = raw.split(';').map(x => x.trim()).filter(Boolean), parsed = [];
  for (const rule of rules) {
    if (/^24\/7$/i.test(rule)) { parsed.push({ all: true, ranges: [[0, 1440]] }); continue; }
    const m = /^((?:[A-Za-z]{2}(?:-[A-Za-z]{2})?)(?:,(?:[A-Za-z]{2}(?:-[A-Za-z]{2})?))*)\s+(.+)$/.exec(rule);
    if (m) {
      if (/^PH$/i.test(m[1])) continue;
      const t = parseTimeRanges(m[2]); if (!t) return null;
      parsed.push({ days: m[1].toLowerCase(), ...t });
    } else { const t = parseTimeRanges(rule); if (!t) return null; parsed.push({ days: null, ...t }); }
  }
  if (!parsed.length) return null;
  const mins = now.getHours() * 60 + now.getMinutes(), day = now.getDay(), prev = (day + 6) % 7;
  let anyDay = false, open = false, closed = false;
  for (const r of parsed) {
    if (r.all) { anyDay = true; open = true; continue; }
    const today = r.days === null ? true : parseDayPart(r.days, day);
    if (today === null) return null;
    if (today) {
      anyDay = true;
      if (r.off) closed = true;
      else if (r.ranges) { for (const [a, b] of r.ranges) { if (b === a) continue; if (a < b ? mins >= a && mins < b : mins >= a || mins < b) open = true; } }
    } else if (r.days !== null) {
      // a range crossing midnight from yesterday still covers the early hours today
      const yes = parseDayPart(r.days, prev); if (yes === null) return null;
      if (yes && r.ranges) for (const [a, b] of r.ranges) if (a > b && mins < b) open = true;
    }
  }
  if (open) return true;
  if (!anyDay) return false;
  return closed || parsed.some(r => r.ranges) ? false : null;
}

const shopNorm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const capWords = s => String(s).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

export function createCity(G) {
  const { player, rand, clamp, angDiff, menu } = G;

  // ---- places on the ground ----
  function openSpot(x, z, pad = 0.7) {
    const free = (a, b) => !G.buildingAt(a, b) && !G.inWaterRaw(a, b) && !G.onRoad(a, b, 0.5) && !G.buildingAt(a + pad, b) && !G.buildingAt(a - pad, b) && !G.buildingAt(a, b + pad) && !G.buildingAt(a, b - pad);
    for (let r = 0; r <= 60; r += 1.5) for (let k = 0; k < (r ? Math.ceil(r * 3) : 1); k++) { const a = k / Math.ceil(r * 3 || 1) * PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; if (free(px, pz)) return [px, pz]; }
    return [x, z];
  }
  const sign = (w, h, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };

  // ---- the Underground ----
  const project = (lat, lon) => [(lon - G.LON0) * 111320 * Math.cos(G.LAT0 * PI / 180), (G.LAT0 - lat) * 110540];
  // TfL station + entrance layer (tools/fetch_tube_entrances.py): one visitable entrance per station, chosen as the
  // published entrance nearest the station point. The full entrance list stays in the layer for future multi-door access.
  const tubeLayer = G.layers && G.layers.tube && G.layers.tube.length ? G.layers.tube : null;
  const stationDefs = tubeLayer ? tubeLayer.map(s => {
    const core = project(s.lat, s.lon), ents = s.entrances && s.entrances.length ? s.entrances : [{ lat: s.lat, lon: s.lon }];
    let best = ents[0], bd = 1e9;
    for (const e of ents) { const q = project(e.lat, e.lon), d = Math.hypot(q[0] - core[0], q[1] - core[1]); if (d < bd) { bd = d; best = e; } }
    return { name: s.name, lat: best.lat, lon: best.lon, lines: s.lines || [] };
  }) : STATIONS.map(([name, lat, lon]) => ({ name, lat, lon, lines: [] }));
  const stations = stationDefs.map(s => { const [x, z] = project(s.lat, s.lon); return { name: s.name, x, z, lines: s.lines }; }).filter(s => Math.abs(s.x) < G.WORLD - 30 && Math.abs(s.z) < G.WORLD - 30);
  {
    const post = new THREE.MeshStandardMaterial({ color: 0x1c3f94, roughness: 0.5, metalness: 0.4 }), rail = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.55, metalness: 0.6 }), well = new THREE.MeshBasicMaterial({ color: 0x050607 });
    for (const s of stations) {
      [s.x, s.z] = openSpot(s.x, s.z, 1.4);
      const g = new THREE.Group(), y = G.groundAt(s.x, s.z), face = sign(512, 384, (c, w, h) => {
        c.strokeStyle = '#e1251b'; c.lineWidth = 46; c.beginPath(); c.arc(w / 2, h / 2, 140, 0, 7); c.stroke(); c.fillStyle = '#1c3f94'; c.fillRect(6, h / 2 - 44, w - 12, 88);
        c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '700 54px Inter, Arial, sans-serif'; c.fillText('UNDERGROUND', w / 2, h / 2 + 3, w - 34); });
      const name = sign(512, 96, (c, w, h) => { c.fillStyle = '#1c3f94'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '700 44px Inter, Arial, sans-serif'; c.fillText(s.name, w / 2, s.lines && s.lines.length ? 40 : 49, w - 24);
        const cols = (s.lines || []).map(l => LINE_COLOURS[l]).filter(Boolean); if (cols.length) { const bw = w / cols.length; cols.forEach((col, i) => { c.fillStyle = col; c.fillRect(Math.floor(i * bw), h - 16, Math.ceil(bw), 16); }); } });
      const add = (geo, mat, x, py, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, py, z); m.castShadow = true; g.add(m); return m; };
      add(new THREE.CylinderGeometry(0.07, 0.09, 3.3, 10), post, 0, 1.65, 0);
      const lit = (t, cut) => new THREE.MeshStandardMaterial({ map: t, transparent: cut, alphaTest: cut ? 0.3 : 0, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.25 });
      // two faces back to back, so the lettering reads from both sides
      for (const [w, h, y, m] of [[1.5, 1.125, 3.75, lit(face, true)], [1.7, 0.32, 2.95, lit(name, false)]]) for (const side of [1, -1]) add(new THREE.PlaneGeometry(w, h), m, 0, y, side * 0.1).rotation.y = side > 0 ? 0 : PI;
      // the stairwell beside it, railed on three sides
      add(new THREE.PlaneGeometry(1.5, 2.2).rotateX(-PI / 2), well, 1.15, 0.06, 0);
      for (const [x, z, w, d] of [[1.9, 0, 0.06, 2.2], [0.4, 0, 0.06, 2.2], [1.15, -1.1, 1.56, 0.06]]) { add(new THREE.BoxGeometry(w, 0.07, d), rail, x, 1.02, z); for (let i = 0; i <= 6; i++) add(new THREE.BoxGeometry(0.035, 1, 0.035), rail, x + (w > d ? (i / 6 - 0.5) * w : 0), 0.52, z + (d > w ? (i / 6 - 0.5) * d : 0)); }
      g.updateMatrixWorld(true); G.mergeMeshes(g, [...g.children]);   // rails/signs by shared material: ~25 meshes -> ~6 draws per entrance
      g.position.set(s.x, y, s.z); G.scene.add(g); s.g = g; G.solid(s.x, s.z, 0.14);
    }
  }
  const fade = document.getElementById('fade'); let trip = null;
  function journey(title, x, z, h, opts = {}) {
    trip = { t: 0, x, z, h, moved: false, dur: opts.dur || 1.9, at: opts.at || 0.7 };
    fade.className = opts.tube ? 'on tube' : 'on'; fade.innerHTML = opts.html || title; menu.close();
  }
  function ride(from, to) {
    const [x, z] = openSpot(to.x - 1.2, to.z + 0.4, 0.5);
    const shared = (from.lines || []).filter(l => (to.lines || []).includes(l));
    const line = shared[0] || (from.lines || [])[0] || (to.lines || [])[0] || 'London Underground';
    const col = LINE_COLOURS[line] || '#1c3f94';
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = `<div class="tube-cs" style="--tube-line:${col}">
      <div class="roundel"><i></i><b>UNDERGROUND</b></div>
      <div class="line"><em></em>${esc(line)} line</div>
      <div class="route">${esc(from.name)} <span>→</span> ${esc(to.name)}</div>
      <div class="train"></div>
      <div class="announce">Mind the gap · alighting at ${esc(to.name)}</div>
    </div>`;
    journey('Tube to ' + to.name, x, z, Math.atan2(to.x - x, to.z - z) + PI, { tube: true, html, dur: 3.25, at: 1.55 });
    if (G.tone) { G.tone('sine', 659.3, 659.3, 0.035, 0.5, 0.08); G.tone('sine', 523.3, 523.3, 0.035, 0.65, 0.62); }
  }
  const lineNote = s => (s.lines && s.lines.length) ? ' · ' + s.lines.slice(0, 2).join(', ') + (s.lines.length > 2 ? ' +' + (s.lines.length - 2) : '') : '';
  const tubeMenu = from => menu.show('tube', () => ({ title: from.name + ' station', sub: 'Travel across London', rows: stations.filter(s => s !== from).map(s => ({ s, d: Math.hypot(s.x - from.x, s.z - from.z) })).sort((a, b) => a.d - b.d).map(({ s, d }) => ({ label: s.name, note: (d / 1000).toFixed(1) + ' km' + lineNote(s), act: () => ride(from, s) })) }));

  // ---- doors of real shops, pubs and cafés ----
  const shops = new Map(), all = [];
  for (const [x, z, name, type] of G.data.sh || []) { const kind = KIND[type]; if (!kind) continue; const s = { sx: x, sz: z, name, kind, door: null }; all.push(s); const k = Math.floor(x / 40) + ',' + Math.floor(z / 40); let a = shops.get(k); if (!a) shops.set(k, a = []); a.push(s); }
  // Raw OSM building tags joined by exact shop name within 25 m: real cuisine and opening_hours for HUD hints.
  const osmByCell = new Map();
  for (const b of (G.layers && G.layers.osmTags) || []) { const t = b.tags || {}; if (!t.name || !(t.cuisine || t.opening_hours)) continue; const k = Math.floor(b.x / 40) + ',' + Math.floor(b.z / 40); let a = osmByCell.get(k); if (!a) osmByCell.set(k, a = []); a.push({ x: b.x, z: b.z, key: shopNorm(t.name), t }); }
  function shopTags(s) {
    if (s._tags !== undefined) return s._tags;
    let best = null, bd = 25, key = shopNorm(s.name);
    if (key && osmByCell.size) for (let i = Math.floor(s.sx / 40) - 1; i <= Math.floor(s.sx / 40) + 1; i++) for (let j = Math.floor(s.sz / 40) - 1; j <= Math.floor(s.sz / 40) + 1; j++) for (const o of osmByCell.get(i + ',' + j) || []) { if (o.key !== key) continue; const d = Math.hypot(o.x - s.sx, o.z - s.sz); if (d <= bd) { bd = d; best = o.t; } }
    return s._tags = best;
  }
  function shopNote(s) {
    const t = shopTags(s); if (!t) return '';
    const bits = [];
    if (t.cuisine) bits.push(capWords(String(t.cuisine).split(';')[0].replace(/[<>&]/g, '')));
    if (t.opening_hours) { const o = openState(t.opening_hours); if (o === true) bits.push('open now'); else if (o === false) bits.push('closed now'); }
    return bits.length ? ' · ' + bits.join(' · ') : '';
  }
  // the door goes on the wall nearest the mapped shop, preferring the side that faces a street
  function doorOf(s) {
    if (s.door !== null) return s.door;
    let best = null, score = 1e9;
    for (const b of G.buildingsNear(s.sx, s.sz)) {
      if (b.bb[0] > s.sx + 14 || b.bb[2] < s.sx - 14 || b.bb[1] > s.sz + 14 || b.bb[3] < s.sz - 14) continue;
      for (let i = 0; i < b.p.length; i++) {
        const a = b.p[i], c = b.p[(i + 1) % b.p.length], len = Math.hypot(c[0] - a[0], c[1] - a[1]); if (len < 1.6) continue;
        const q = G.closestOnSeg(a[0], a[1], c[0], c[1], s.sx, s.sz), far = Math.hypot(q[0] - s.sx, q[1] - s.sz); if (far > 14) continue;
        for (const side of [1, -1]) {
          const nx = -(c[1] - a[1]) / len * side, nz = (c[0] - a[0]) / len * side, px = q[0] + nx * 0.8, pz = q[1] + nz * 0.8;
          if (G.buildingAt(px, pz) || G.inWaterRaw(px, pz)) continue;
          const road = Math.max(0, G.roadGap(px, pz)[0]), v = far + Math.min(road, 30) * 0.6;
          if (v < score) { score = v; best = { x: px, z: pz, nx, nz, name: s.name, kind: s.kind, shop: s }; }
        }
      }
    }
    return s.door = best || false;
  }
  function doorsIn(x, z, r) {
    const out = [], R = Math.min(r, 260);
    for (let i = Math.floor((x - R - 15) / 40); i <= Math.floor((x + R + 15) / 40); i++) for (let j = Math.floor((z - R - 15) / 40); j <= Math.floor((z + R + 15) / 40); j++) for (const s of shops.get(i + ',' + j) || []) { const d = doorOf(s); if (d && Math.hypot(d.x - x, d.z - z) < R) out.push(d); }
    return out;
  }
  const markGeo = new THREE.OctahedronGeometry(0.11), markMat = new THREE.MeshBasicMaterial({ color: 0xe5b24c, fog: false, transparent: true, opacity: 0.72 }), matGeo = new THREE.PlaneGeometry(1.0, 0.65).rotateX(-PI / 2), matMat = new THREE.MeshBasicMaterial({ color: 0xe5b24c, transparent: true, opacity: 0.2, depthWrite: false });
  const marks = Array.from({ length: 10 }, () => { const g = new THREE.Group(), gem = new THREE.Mesh(markGeo, markMat), pad = new THREE.Mesh(matGeo, matMat); gem.position.y = 2.55; pad.position.y = 0.14; g.add(gem, pad); g.visible = false; G.scene.add(g); return g; });
  let near = [], look = 0;

  // ---- inside ----
  let inside = null;
  const room = new THREE.Scene(); room.background = new THREE.Color(0x0b0c0e);
  room.add(new THREE.HemisphereLight(0xfff0da, 0x4a3a2c, 1.5));
  for (const [x, z] of [[-2.2, 3], [2.2, -1], [0, -5]]) { const l = new THREE.PointLight(0xffdcae, 14, 12, 1.6); l.position.set(x, 2.9, z); room.add(l); }
  const mats = new Map(), mat = (c, rough = 0.75, metal = 0) => { const k = c + '/' + rough + '/' + metal; let m = mats.get(k); if (!m) mats.set(k, m = new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal })); return m; };
  const floors = {}, floorOf = kind => floors[kind] || (floors[kind] = (() => { const t = sign(512, 512, (c, w) => {
    if (kind === 'boards') for (let i = 0; i < 12; i++) for (let j = -1; j < 4; j++) { c.fillStyle = `hsl(26 ${38 + rand() * 10}% ${24 + rand() * 10}%)`; c.fillRect(i * w / 12, j * 170 + (i % 3) * 57, w / 12 - 2, 168); }
    else if (kind === 'tiles') for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { c.fillStyle = (i + j) % 2 ? '#2b2c2e' : '#d9d2c3'; c.fillRect(i * 64, j * 64, 63, 63); }
    else { c.fillStyle = '#9ba1a3'; c.fillRect(0, 0, w, w); for (let i = 0; i < 5000; i++) { c.fillStyle = rand() < 0.5 ? '#8d9396' : '#abb0b2'; c.fillRect(rand() * w, rand() * w, 3, 3); } c.strokeStyle = '#7f8588'; for (let i = 0; i <= 4; i++) { c.strokeRect(i * 128, -1, 128, 514); c.strokeRect(-1, i * 128, 514, 128); } } });
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 4); return new THREE.MeshStandardMaterial({ map: t, roughness: kind === 'boards' ? 0.55 : 0.42 }); })());
  function build(kind, name) {
    const P = PLACES[kind], g = new THREE.Group(), blocks = [], people = [];
    const box = (w, h, d, m, x, y, z, solid) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); g.add(o); if (solid) blocks.push([x - w / 2, z - d / 2, x + w / 2, z + d / 2]); return o; };
    const rod = (r0, r1, h, m, x, y, z) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, 12), m); o.position.set(x, y, z); g.add(o); return o; };
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 14).rotateX(-PI / 2), floorOf(P.floor)); g.add(floor);
    const wall = mat(P.wall, 0.9), trim = mat(P.trim, 0.55), dark = mat(0x1d1a18, 0.7), brass = mat(0xc89b45, 0.3, 0.8), glass = mat(0x9fc7cf, 0.15, 0.3), white = mat(0xeeeae0, 0.6);
    box(10.4, 0.2, 14.4, mat(0xe8e2d4, 0.95), 0, 3.65, 0);
    for (const [w, d, x, z] of [[0.2, 14.4, -5.1, 0], [0.2, 14.4, 5.1, 0], [10.4, 0.2, 0, -7.1], [10.4, 0.2, 0, 7.1]]) { box(w, 3.6, d, wall, x, 1.8, z); box(w * (w > d ? 1 : 1.25), 1.0, d * (d > w ? 1 : 1.25), trim, x, 0.5, z); }
    // the way out, with daylight or street light either side of it
    box(1.5, 2.5, 0.12, trim, 0, 1.25, 6.96); box(1.15, 1.5, 0.04, glass, 0, 1.55, 6.88); box(0.09, 0.09, 0.12, brass, 0.5, 1.1, 6.84);
    const sky = new THREE.MeshBasicMaterial({ color: G.night ? 0x2a3358 : 0xcfe2f2 });
    for (const x of [-3, 3]) { box(2.4, 1.7, 0.05, sky, x, 1.9, 6.97); for (const dx of [-1.22, 0, 1.22]) box(0.07, 1.8, 0.1, trim, x + dx, 1.9, 6.94); for (const dy of [-0.88, 0, 0.88]) box(2.5, 0.07, 0.1, trim, x, 1.9 + dy, 6.94); }
    const board = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 0.7), new THREE.MeshBasicMaterial({ map: sign(920, 140, (c, w, h) => { c.fillStyle = '#16120e'; c.fillRect(0, 0, w, h); c.strokeStyle = '#c89b45'; c.lineWidth = 6; c.strokeRect(8, 8, w - 16, h - 16); c.fillStyle = '#f2e4c2'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '700 68px Georgia, serif'; c.fillText(name, w / 2, h / 2 + 3, w - 60); }) }));
    board.position.set(0, 3.05, -6.97); g.add(board);
    for (const [x, z] of [[-2.2, 3], [2.2, -1], [0, -5]]) { rod(0.012, 0.012, 0.5, dark, x, 3.3, z); rod(0.11, 0.26, 0.2, new THREE.MeshBasicMaterial({ color: 0xffe9c4 }), x, 2.98, z); }
    // counter along the back, with someone behind it
    box(6.4, 1.05, 0.8, trim, 0, 0.53, -4.7, true); box(6.6, 0.08, 0.95, kind === 'pub' ? mat(0x2a1709, 0.25) : white, 0, 1.1, -4.68);
    const bottles = (x0, x1, y, z, colours, h) => { for (let x = x0; x <= x1; x += 0.19) { const m = mat(colours[(rand() * colours.length) | 0], 0.25, 0.1), tall = h * (0.75 + rand() * 0.4); rod(0.05, 0.055, tall, m, x, y + tall / 2, z); rod(0.018, 0.03, 0.09, m, x, y + tall + 0.045, z); } };
    const packets = (x0, x1, y, z, deep) => { for (let x = x0; x <= x1; x += 0.24) { const w = 0.15 + rand() * 0.07, h = 0.16 + rand() * 0.2; box(w, h, deep, mat([0xc0392b, 0x2e86c1, 0xf1c40f, 0x27ae60, 0xecf0f1, 0x8e44ad, 0xd35400, 0x34495e][(rand() * 8) | 0], 0.6), x, y + h / 2, z); } };
    if (kind === 'pub') {
      for (const y of [1.25, 1.75, 2.25]) { box(6.2, 0.05, 0.36, trim, 0, y, -6.82); bottles(-2.95, 2.95, y + 0.03, -6.82, [0x3d6b35, 0x7a4a12, 0xc9d6c0, 0x5a1f1a, 0xb8860b], 0.27); }
      for (const x of [-1.6, -0.9, -0.2]) { rod(0.025, 0.03, 0.34, brass, x, 1.31, -4.5); box(0.09, 0.13, 0.07, dark, x, 1.52, -4.46); }
      for (const x of [-2.4, -0.8, 0.8, 2.4]) { rod(0.22, 0.22, 0.07, mat(0x5c1f1c, 0.5), x, 0.8, -3.75); rod(0.04, 0.04, 0.78, brass, x, 0.4, -3.75); rod(0.2, 0.22, 0.03, brass, x, 0.02, -3.75); }
    } else if (kind === 'cafe') {
      for (const y of [1.5, 2.1]) { box(5.6, 0.05, 0.34, trim, 0, y, -6.82); for (let x = -2.6; x <= 2.6; x += 0.3) rod(0.07, 0.055, 0.13, mat(rand() < 0.5 ? 0xf2efe8 : 0xa8452f, 0.4), x, y + 0.09, -6.82); }
      box(0.9, 0.55, 0.45, mat(0xb9bec2, 0.25, 0.85), -2.3, 1.42, -4.75); box(1.8, 0.45, 0.6, glass, 1.4, 1.37, -4.7); for (let x = 0.7; x <= 2.1; x += 0.28) rod(0.1, 0.1, 0.09, mat(0xc98c4a, 0.8), x, 1.19, -4.5);
    } else {
      for (const y of [1.2, 1.65, 2.1, 2.55]) { box(8.6, 0.05, 0.34, white, 0, y, -6.82); packets(-4.15, 4.15, y + 0.03, -6.82, 0.22); }
      box(0.42, 0.26, 0.34, dark, 1.9, 1.27, -4.7);
      for (const x of [-2.3, 2.3]) { box(0.8, 0.12, 5.2, dark, x, 0.06, 0.6, true); box(0.12, 1.5, 5.2, white, x, 0.87, 0.6); for (const y of [0.35, 0.82, 1.29]) for (const side of [-1, 1]) { box(0.3, 0.04, 5.1, white, x + side * 0.21, y, 0.6); for (let z = -1.8; z <= 3; z += 0.26) { const h = 0.14 + rand() * 0.2; box(0.22, h, 0.18, mat([0xc0392b, 0x2e86c1, 0xf1c40f, 0x27ae60, 0xecf0f1, 0x8e44ad, 0xd35400, 0x34495e][(rand() * 8) | 0], 0.6), x + side * 0.22, y + h / 2 + 0.02, z); } } }
    }
    if (kind === 'chemist') { box(0.9, 0.28, 0.06, mat(0x1fa971, 0.5), -3.9, 2.9, -6.95); box(0.28, 0.9, 0.06, mat(0x1fa971, 0.5), -3.9, 2.9, -6.95); }
    if (kind === 'sports') for (let x = -3.9; x <= -1.9; x += 0.5) { box(0.11, 0.62, 0.05, mat(0xc9a469, 0.6), x, 2.0, -6.9); box(0.04, 0.26, 0.04, dark, x, 2.44, -6.9); }
    // tables and the people at them
    const sit = (x, z, h) => { const m = G.seated(x, 0, z, h, rand()); if (m) { g.add(m); people.push(m); } };
    if (kind === 'pub' || kind === 'cafe') for (const [x, z] of [[-3.4, -1.2], [3.4, -1.2], [-3.4, 2.4], [3.4, 2.4], [1.55, 0.5]]) {
      rod(0.55, 0.55, 0.05, kind === 'pub' ? mat(0x3a2110, 0.35) : white, x, 0.76, z); rod(0.05, 0.05, 0.74, dark, x, 0.38, z); rod(0.3, 0.34, 0.03, dark, x, 0.02, z); blocks.push([x - 0.5, z - 0.5, x + 0.5, z + 0.5]);
      for (const side of [-1, 1]) { const cx = x + side * 0.85; box(0.42, 0.06, 0.42, trim, cx, 0.46, z); box(0.06, 0.5, 0.42, trim, cx + side * 0.2, 0.74, z); for (const a of [-0.17, 0.17]) for (const b of [-0.17, 0.17]) box(0.04, 0.45, 0.04, dark, cx + a, 0.22, z + b); blocks.push([cx - 0.24, z - 0.24, cx + 0.24, z + 0.24]); if (rand() < 0.45) sit(cx, z, -side * PI / 2); }
      for (const side of [-1, 1]) if (rand() < 0.7) rod(0.045, 0.035, kind === 'pub' ? 0.15 : 0.09, mat(kind === 'pub' ? 0xb97b1f : 0xf2efe8, 0.3), x + side * 0.24, kind === 'pub' ? 0.86 : 0.83, z + 0.12 * side);
    }
    if (kind === 'pub') for (const x of [-4.95, 4.95]) for (const z of [-3, 0.6, 4]) { box(0.05, 0.75, 1.0, brass, x, 2.2, z); box(0.07, 0.63, 0.88, mat([0x39523f, 0x6a4a35, 0x32485e][(rand() * 3) | 0], 0.8), x, 2.2, z); }
    const staff = G.person(); staff.position.set(0.4, 0, -5.55); staff.rotation.set(0, 0, 0); staff.visible = true; g.add(staff); people.push(staff);
    return { g, blocks, people, staff };
  }
  function enter(door) {
    const built = build(door.kind, door.name); room.add(built.g);
    inside = { door, ...built, fov: G.camera.fov, exposure: G.renderer.toneMappingExposure };
    room.add(player.m); player.x = 0; player.z = 5.5; player.gy = 0; player.sy = player.q = player.px = undefined; player.h = PI; player.vx = player.vz = player.spd = player.jump = 0; player.swim = false;
    player.m.position.set(0, 0, 5.5); player.m.rotation.set(0, PI, 0); G.camYaw = PI; G.camPitch = 0.16;
    G.burst(260, 0.8, 0.14, 0.14); G.big(door.name, PLACES[door.kind].word, '#7fe0c0');
  }
  function leave(quiet) {
    if (!inside) return; const d = inside.door;
    inside.g.traverse(o => { if (o.isMesh && !o.isSkinnedMesh && !inside.people.includes(o)) o.geometry.dispose(); });
    for (const m of inside.people) m.removeFromParent();
    room.remove(inside.g); G.camera.fov = inside.fov; G.camera.updateProjectionMatrix(); G.renderer.toneMappingExposure = inside.exposure;
    inside = null; menu.close(); G.scene.add(player.m);
    G.place(d.x, d.z, Math.atan2(d.nx, d.nz)); if (!quiet) G.burst(260, 0.8, 0.14, 0.14);
  }
  function stepInside(dt) {
    const K = G.K;
    let f = (K('forward') ? 1 : 0) - (K('back') ? 1 : 0), s = (K('right') ? 1 : 0) - (K('left') ? 1 : 0);
    if (G.joy.x || G.joy.y) { f = -G.joy.y; s = G.joy.x; }
    const fx = Math.sin(G.camYaw), fz = Math.cos(G.camYaw); let mx = fx * f - fz * s, mz = fz * f + fx * s; const l = Math.hypot(mx, mz), run = K('sprint') ? 3.6 : 1.7;
    if (l > 0.05) { mx /= Math.max(1, l); mz /= Math.max(1, l); player.h += angDiff(player.h, Math.atan2(mx, mz)) * Math.min(1, dt * 10); } else mx = mz = 0;
    player.x = clamp(player.x + mx * run * dt, -4.65, 4.65); player.z = clamp(player.z + mz * run * dt, -6.2, 6.6); player.spd = Math.hypot(mx, mz) * run;
    for (const [x0, z0, x1, z1] of inside.blocks) { const r = 0.3, a = player.x - (x0 - r), b = (x1 + r) - player.x, c = player.z - (z0 - r), d = (z1 + r) - player.z; if (a > 0 && b > 0 && c > 0 && d > 0) { const m = Math.min(a, b, c, d); if (m === a) player.x = x0 - r; else if (m === b) player.x = x1 + r; else if (m === c) player.z = z0 - r; else player.z = z1 + r; } }
    player.m.position.set(player.x, 0, player.z); player.m.rotation.y = player.h; G.animate(player.m, player.spd, dt);
    G.animate(inside.staff, 0, dt);
  }
  const eye = new THREE.Vector3();
  function render() {
    const cam = G.camera, yaw = G.camYaw, pitch = clamp(G.camPitch, -0.1, 0.7), dist = 3.3;
    eye.set(clamp(player.x - Math.sin(yaw) * dist, -4.7, 4.7), clamp(1.75 + dist * Math.sin(pitch) * 0.7, 0.9, 3.35), clamp(player.z - Math.cos(yaw) * dist, -6.7, 6.75));
    cam.position.copy(eye); cam.lookAt(player.x, 1.25, player.z); if (cam.fov !== 66) { cam.fov = 66; cam.updateProjectionMatrix(); }
    const r = G.renderer, was = r.toneMappingExposure; r.toneMappingExposure = 0.95; r.setRenderTarget(null); r.render(room, cam); r.toneMappingExposure = was;
  }

  // ---- city guide: a light objective loop that works with the map waypoint / fast travel / Tube ----
  const pts = new Map((G.data.pts || []).map(p => [p[0], [p[1], p[2]]]));
  const LANDMARKS = [['Big Ben', 'Elizabeth Tower'], ['Westminster Abbey', 'Westminster Abbey'], ['Trafalgar Square', 'Trafalgar Square'], ["St Paul's Cathedral", "St Paul's Cathedral"], ['Buckingham Palace', 'Buckingham Palace']].map(([name, key]) => { const q = pts.get(key) || pts.get(name); return q ? { name, x: q[0], z: q[1] } : null; }).filter(Boolean);
  const visited = new Set(); let goal = null;
  function startGoal(l) { goal = l; G.map.setPoint(l.x, l.z); menu.close(); G.big('City guide', 'Head to ' + l.name, '#9ef0a8'); }
  function guideMenu() {
    menu.show('guide', () => ({ title: 'City guide', sub: visited.size + ' of ' + LANDMARKS.length + ' landmark visits', rows: [
      ...LANDMARKS.map(l => { const d = Math.hypot(l.x - player.x, l.z - player.z); return { label: l.name, note: (visited.has(l.name) ? '✓ visited · ' : '') + (d < 950 ? Math.round(d / 10) * 10 + ' m' : (d / 1000).toFixed(1) + ' km'), act: () => startGoal(l) }; }),
      { label: 'Back to phone', note: '', act: () => phone() }
    ] }));
  }
  function checkGoal() { if (goal && !player.car && Math.hypot(goal.x - player.x, goal.z - player.z) < 32) { visited.add(goal.name); G.map.clearPoint(); G.big('Visited', goal.name, '#9ef0a8'); goal = null; } }

  // ---- your phone ----
  function carHere(type) {
    if (player.car) return G.note('You are already driving'); if (!G.roadBeside()) return G.note('Stand near a road first');
    G.sendCar(type); menu.close(); G.big('Dropped off', 'Parked at the nearest kerb', '#9ef0a8');
  }
  function controlsMenu(waiting) {
    menu.show('controls', () => ({ title: waiting ? 'Press a key' : 'Controls', sub: waiting ? 'Press Esc to cancel · ' + waiting.label : 'Click an action to rebind it · saved automatically', rows: [
      ...G.controls().map(c => ({ label: c.label, note: waiting && waiting.id === c.id ? '…' : c.key, act: () => { G.captureKey(code => { if (code) G.setBind(c.id, code); controlsMenu(null); }); controlsMenu(c); } })),
      { label: 'Reset to defaults', note: 'all keys', act: () => { G.resetBinds(); controlsMenu(null); } },
      { label: 'Back to settings', note: '', act: () => settingsMenu() }
    ] })); }
  function settingsMenu() {
    menu.show('settings', () => { const st = G.settings; return { title: 'Settings', sub: 'Saved automatically on this device', rows: [
      { label: 'Graphics quality', note: st.quality, act: () => { G.cycleGraphics(); G.saveNow(); } },
      { label: 'Reduced motion', note: st.reducedMotion ? 'on' : 'off', act: () => G.setReducedMotion(!st.reducedMotion) },
      { label: 'Brightness / gamma', note: st.gamma.toFixed(2), act: () => G.cycleGamma() },
      { label: 'Contrast', note: st.contrast.toFixed(2), act: () => G.cycleContrast() },
      { label: 'Subtitle size', note: Math.round(st.subScale * 100) + '%', act: () => G.cycleSubtitle() },
      { label: 'Controls', note: 'rebind keys', act: () => controlsMenu(null) },
      { label: 'Sound', note: st.sound ? 'on' : 'off', act: () => { G.toggleSound(); G.saveNow(); } },
      { label: 'Save progress', note: 'now', act: () => G.saveNow() },
      { label: 'Load last save', note: 'resume', act: () => { if (!G.loadSaved()) G.note('No saved game yet'); } },
      { label: 'Back to phone', note: '', act: () => phone() }
    ] }; });
  }
  function phone() {
    if (inside) return G.note('No signal in here');
    menu.show('phone', () => ({ title: 'Phone', sub: 'Free roam', rows: [
      { label: 'Map', note: G.keyLabel(G.binds.map), act: () => { menu.close(); G.map.show(); } },
      { label: 'Taxi to waypoint', note: G.map.nav.point ? 'take a cab' : 'set one on the map', off: !G.map.nav.point || !!player.car, act: () => { const p = G.map.nav.point; const [x, z] = openSpot(p.x, p.z, 0.5); G.map.clearPoint(); journey('Taxi', x, z, player.h); } },
      { label: 'Hail a black cab', note: 'to the kerb', act: () => carHere('taxi') },
      { label: 'Have a car dropped off', note: 'to the kerb', act: () => carHere('sedan-sports') },
      { label: 'City guide', note: visited.size + '/' + LANDMARKS.length + ' visited', act: () => guideMenu() },
      { label: 'Day / night', note: G.keyLabel(G.binds.night), act: () => G.toggle('night') },
      { label: 'Rain', note: G.keyLabel(G.binds.rain), act: () => G.toggle('rain') },
      { label: 'Settings', note: 'display · controls · sound', act: () => settingsMenu() }
    ] }));
  }

  // ---- doing things ----
  const station = () => stations.find(s => Math.hypot(s.x - player.x, s.z - player.z) < 3.4);
  const door = () => { let best = null, bd = 2.4; for (const d of near) { const v = Math.hypot(d.x - player.x, d.z - player.z); if (v < bd) { bd = v; best = d; } } return best; };
  function hint() {
    if (inside) return player.z > 5.7 && Math.abs(player.x) < 1.4 ? G.kb('interact') + ' leave' : '';
    if (player.car || player.swim) return '';
    const s = station(); if (s) { const lines = (s.lines || []).length ? ' · ' + s.lines.slice(0, 3).join(', ') + (s.lines.length > 3 ? ' +' + (s.lines.length - 3) : '') : ''; return G.kb('interact') + ' Tube from ' + s.name + lines; }
    const d = door(), car = G.carWithin(2.8); if (d && !(car && car < Math.hypot(d.x - player.x, d.z - player.z))) return G.kb('interact') + ' enter ' + d.name.replace(/[<>&]/g, '') + ' (' + PLACES[d.kind].word + shopNote(d.shop) + ')';
    return '';
  }
  // E, when it is not about a car
  function use() {
    if (trip) return true;
    if (inside) { if (menu.open) menu.close(); else if (player.z > 5.7 && Math.abs(player.x) < 1.4) leave(); return true; }
    if (player.car || player.swim) return false;
    const s = station(), d = door(), car = G.carWithin(2.8); if (car && !s) { if (!d || car < Math.hypot(d.x - player.x, d.z - player.z)) return false; }
    if (s) { tubeMenu(s); return true; } if (d) { enter(d); return true; }
    return false;
  }
  function update(dt) {
    checkGoal();
    if (trip) { trip.t += dt; if (!trip.moved && trip.t > trip.at) { trip.moved = true; G.teleport(trip.x, trip.z, trip.h); } if (trip.t > trip.dur) { fade.classList.remove('on', 'tube'); trip = null; } }
    if (menu.open && menu.kind === 'tube' && !station()) menu.close();
    look -= dt; if (look > 0 || inside) return; look = 0.25;
    near = player.car ? [] : doorsIn(player.x, player.z, 28).sort((a, b) => Math.hypot(a.x - player.x, a.z - player.z) - Math.hypot(b.x - player.x, b.z - player.z));
    marks.forEach((m, i) => { const d = near[i]; m.visible = !!d; if (d) { m.position.set(d.x, G.groundAt(d.x, d.z), d.z); m.rotation.y = Math.atan2(d.nx, d.nz); } });
    for (const s of stations) s.g.visible = Math.hypot(s.x - player.x, s.z - player.z) < 420;
  }
  return { stations, doorsIn, enter, leave, use, hint, update, stepInside, render, phone, openSpot, tubeMenu, room, openState, shopTags,
    get inside() { return !!inside; }, get where() { return inside ? inside.door.name : ''; }, get travelling() { return !!trip; }, get near() { return near; },
    spin(t) { for (const m of marks) if (m.visible) { m.children[0].rotation.y = t * 2; m.children[0].position.y = 2.55 + Math.sin(t * 3) * 0.06; } } };
}
