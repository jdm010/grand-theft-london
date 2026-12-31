// What you see through a shop window, painted once: two back walls (a cafe and a panelled bar), the customers sitting
// in front of them, and the things set out on the window ledge. Drawn at about 310 pixels to the metre.
import * as THREE from 'three';

export function paintShops() {
  const S = 1024, PX = S / 3.3, c = document.createElement('canvas'); c.width = c.height = S * 2; const g = c.getContext('2d');
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, pick = a => a[(rnd() * a.length) | 0];
  // metres from the left wall and up from the floor of whichever panel is being painted
  let ox = 0, oy = S;
  const R = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(ox + x * PX, oy - (y + h) * PX, w * PX, h * PX); };
  const RR = (x, y, w, h, r, col) => { g.fillStyle = col; g.beginPath(); g.roundRect(ox + x * PX, oy - (y + h) * PX, w * PX, h * PX, r * PX); g.fill(); };
  const O = (x, y, rx, ry, col) => { g.fillStyle = col; g.beginPath(); g.ellipse(ox + x * PX, oy - y * PX, rx * PX, ry * PX, 0, 0, Math.PI * 2); g.fill(); };
  const bottle = (x, y, h, col) => { RR(x - 0.036, y, 0.072, h * 0.66, 0.014, col); R(x - 0.013, y + h * 0.6, 0.026, h * 0.36, col); R(x - 0.036, y + h * 0.18, 0.072, h * 0.24, '#e9dfc6'); R(x - 0.028, y + h * 0.05, 0.01, h * 0.55, 'rgba(255,255,255,0.28)'); };
  const cup = (x, y, col) => { RR(x - 0.045, y, 0.09, 0.075, 0.015, col); g.strokeStyle = col; g.lineWidth = 4; g.beginPath(); g.arc(ox + (x + 0.052) * PX, oy - (y + 0.04) * PX, 7, 0, 7); g.stroke(); };
  const jar = (x, y, col) => { RR(x - 0.055, y, 0.11, 0.17, 0.02, '#c9d2cc'); RR(x - 0.046, y + 0.01, 0.092, 0.11, 0.015, col); R(x - 0.05, y + 0.165, 0.1, 0.025, '#5a4630'); };
  const plant = (x, y, s, pot = '#b5653f') => { for (let i = 0; i < 26; i++) { const a = rnd() * 3.14, d = (0.35 + rnd() * 0.65) * s; O(x + Math.cos(a) * d * 0.75, y + s * 0.55 + Math.sin(a) * d, s * 0.17, s * 0.10, pick(['#3f6b3a', '#578549', '#2f5432', '#6f9a56'])); } RR(x - s * 0.3, y, s * 0.6, s * 0.55, s * 0.07, pot); R(x - s * 0.34, y + s * 0.44, s * 0.68, s * 0.12, '#c97a50'); };
  const shelf = (x, y, w, wood) => { R(x, y - 0.035, w, 0.035, wood); R(x, y - 0.06, w, 0.025, 'rgba(20,12,8,0.45)'); for (const e of [0.1, 0.5, 0.9]) R(x + w * e, y - 0.12, 0.025, 0.09, '#2a221c'); };
  const lamp = (x, y, glow) => { R(x - 0.005, y, 0.01, 3.5 - y, '#1c1917'); const gr = g.createRadialGradient(ox + x * PX, oy - y * PX, 4, ox + x * PX, oy - y * PX, 0.5 * PX); gr.addColorStop(0, 'rgba(255,222,150,0.55)'); gr.addColorStop(1, 'rgba(255,214,140,0)'); g.fillStyle = gr; g.fillRect(ox + (x - 0.5) * PX, oy - (y + 0.5) * PX, PX, PX);
    g.fillStyle = glow; g.beginPath(); g.moveTo(ox + (x - 0.05) * PX, oy - (y + 0.16) * PX); g.lineTo(ox + (x + 0.05) * PX, oy - (y + 0.16) * PX); g.lineTo(ox + (x + 0.17) * PX, oy - y * PX); g.lineTo(ox + (x - 0.17) * PX, oy - y * PX); g.fill(); O(x, y, 0.06, 0.04, '#fff1c4'); };
  const planks = (y0, y1, col, line) => { R(0, y0, 3.3, y1 - y0, col); for (let x = 0; x < 3.3; x += 0.132) R(x, y0, 0.008, y1 - y0, line); R(0, y1, 3.3, 0.05, line); R(0, y1 + 0.03, 3.3, 0.02, 'rgba(255,240,210,0.25)'); };
  // someone from the waist or the knees up; y is where the seat or counter hides them
  const person = (x, y, s, coat, hair, skin, turn = 0) => { RR(x - 0.21 * s, y, 0.42 * s, 0.56 * s, 0.13 * s, coat); R(x - 0.045 * s, y + 0.5 * s, 0.09 * s, 0.12 * s, skin); O(x + turn * 0.02, y + 0.7 * s, 0.098 * s, 0.125 * s, skin); g.fillStyle = hair; g.beginPath(); g.ellipse(ox + (x - turn * 0.015) * PX, oy - (y + 0.745 * s) * PX, 0.112 * s * PX, 0.105 * s * PX, 0, Math.PI, Math.PI * 2); g.fill(); O(x - turn * 0.07 * s, y + 0.72 * s, 0.05 * s, 0.09 * s, hair); RR(x + (turn > 0 ? 0.02 : -0.24) * s, y + 0.1 * s, 0.22 * s, 0.1 * s, 0.05 * s, coat); R(x - 0.2 * s, y + 0.02, 0.03 * s, 0.42 * s, 'rgba(0,0,0,0.16)'); };

  // ---- cafe: pale tiles and green paint, shelves of jars and cups, a menu board, someone at the coffee machine
  R(0, 0, 3.3, 3.5, '#5f7d70'); R(0, 2.95, 3.3, 0.55, '#d9cfb8'); R(0, 2.92, 3.3, 0.04, '#33463d');
  for (let y = 1.05; y < 1.62; y += 0.095) for (let x = -0.1; x < 3.3; x += 0.19) R(x + (Math.round(y / 0.095) % 2) * 0.095, y, 0.182, 0.087, pick(['#e6e0cf', '#ded7c4', '#ece7d8']));
  for (const y of [1.78, 2.2, 2.62]) { shelf(0.12, y, 1.5, '#8c6440'); let x = 0.2; while (x < 1.55) { const k = rnd(); if (k < 0.4) jar(x, y, pick(['#7a4a2a', '#a8763f', '#c79a56', '#4f6a3a'])); else if (k < 0.7) cup(x, y, pick(['#f0e9d8', '#d9694a', '#e8c25e'])); else if (k < 0.9) bottle(x, y, 0.3, pick(['#2f5a40', '#7a3322', '#2c4a63'])); else plant(x, y, 0.13); x += 0.13 + rnd() * 0.04; } }
  R(1.85, 1.75, 1.25, 1.02, '#5a4029'); R(1.89, 1.79, 1.17, 0.94, '#22282a'); g.fillStyle = '#efe8d6'; g.font = 'bold 44px Georgia, serif'; g.textAlign = 'center'; g.fillText('COFFEE', ox + 2.47 * PX, oy - 2.55 * PX); g.font = '26px Georgia, serif'; ['Flat white   3.6', 'Espresso   2.8', 'Pot of tea   3.2', 'Carrot cake   4.5'].forEach((t, i) => g.fillText(t, ox + 2.47 * PX, oy - (2.36 - i * 0.145) * PX));
  person(1.2, 0.95, 1, '#2d3b47', '#3a2416', '#c99573', 1); RR(1.1, 0.98, 0.2, 0.34, 0.03, '#c8b48c');
  planks(0, 0.98, '#6e4a2f', '#4a301d'); R(0, 0.98, 3.3, 0.06, '#e3d3b2'); R(0, 0.95, 3.3, 0.03, '#3a281b');
  RR(1.62, 1.04, 0.72, 0.42, 0.04, '#b9bdbd'); R(1.68, 1.12, 0.6, 0.14, '#3a3f42'); for (const x of [1.78, 1.98, 2.18]) { R(x, 1.18, 0.05, 0.08, '#22282a'); O(x + 0.025, 1.38, 0.028, 0.028, '#e9e4d6'); } for (let x = 1.7; x < 2.3; x += 0.11) cup(x, 1.46, '#f0e9d8');
  RR(0.12, 1.04, 0.8, 0.34, 0.03, '#cfe0dd'); R(0.16, 1.2, 0.72, 0.012, '#8aa09c'); for (let x = 0.22; x < 0.85; x += 0.15) { O(x, 1.08, 0.055, 0.035, pick(['#a5652f', '#d9a45a', '#7a3a24'])); O(x, 1.25, 0.05, 0.032, pick(['#e7c98d', '#c0503c', '#5b3420'])); }
  RR(2.55, 1.04, 0.3, 0.26, 0.02, '#2b3a44'); plant(3.08, 1.04, 0.3, '#e6ddc8');
  for (const x of [0.55, 1.65, 2.75]) lamp(x, 2.62, '#d9a23c');

  // ---- bar: dark panels, a long mirror behind rows of bottles, brass pumps, pictures in gilt frames
  ox = S; g.save(); g.beginPath(); g.rect(S, 0, S, S); g.clip();
  R(0, 0, 3.3, 3.5, '#6b3b2a'); R(0, 2.9, 3.3, 0.6, '#cdbb94'); R(0, 2.86, 3.3, 0.06, '#3b2015'); for (let x = 0.06; x < 3.3; x += 0.82) { R(x, 1.15, 0.7, 1.6, '#5a2f21'); R(x + 0.05, 1.2, 0.6, 1.5, '#74412e'); }
  R(0.55, 1.35, 1.7, 1.3, '#a77f3c'); R(0.6, 1.4, 1.6, 1.2, '#8fa3a3'); g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.moveTo(ox + 0.9 * PX, oy - 1.4 * PX); g.lineTo(ox + 1.2 * PX, oy - 1.4 * PX); g.lineTo(ox + 1.75 * PX, oy - 2.6 * PX); g.lineTo(ox + 1.45 * PX, oy - 2.6 * PX); g.fill();
  for (const y of [1.45, 1.85, 2.25]) { shelf(0.6, y, 1.6, '#4a2c1c'); for (let x = 0.68; x < 2.16; x += 0.098) bottle(x, y, 0.26 + rnd() * 0.08, pick(['#2f5a35', '#7d2a1e', '#b57a2a', '#23405c', '#d8cfae', '#4b2a52', '#8d5a22'])); }
  for (const [x, y, w, h, a, b] of [[2.45, 2.05, 0.62, 0.5, '#7fa0a8', '#546b3c'], [2.5, 1.35, 0.5, 0.56, '#d3b98a', '#7c4632'], [0.08, 1.75, 0.36, 0.5, '#c9b99a', '#3f5566']]) { R(x, y, w, h, '#b58a3e'); R(x + 0.04, y + 0.04, w - 0.08, h - 0.08, a); R(x + 0.04, y + 0.04, w - 0.08, (h - 0.08) * 0.42, b); O(x + w * 0.62, y + h * 0.62, 0.05, 0.05, '#efe3bd'); }
  person(1.75, 0.98, 1, '#ece6d8', '#1d1512', '#8a5a3e', -1); RR(1.62, 1.0, 0.26, 0.32, 0.03, '#26282c');
  planks(0, 1.02, '#4d2c1c', '#301a10'); R(0, 1.02, 3.3, 0.07, '#8a5a32'); R(0, 0.99, 3.3, 0.03, '#241309'); R(0, 0.2, 3.3, 0.03, '#c79a45');
  for (const x of [0.75, 0.95, 1.15]) { R(x - 0.02, 1.09, 0.04, 0.16, '#c79a45'); RR(x - 0.025, 1.24, 0.05, 0.24, 0.02, pick(['#22303c', '#7d2a1e', '#e6dcc4'])); }
  for (const x of [0.3, 2.35, 2.5]) { RR(x - 0.045, 1.09, 0.09, 0.16, 0.01, '#c98a2e'); R(x - 0.045, 1.21, 0.09, 0.04, '#f3ead2'); } plant(3.02, 1.09, 0.3);
  for (const x of [0.4, 1.4, 2.4, 3.1]) lamp(x, 2.5, '#3f6b58');
  g.restore();

  // ---- customers, on clear ground: 3.3 m across and 2.06 m high in the upper part of each lower panel
  const table = (x, w) => { R(x - w / 2, 0.72, w, 0.045, '#9a6b41'); R(x - w / 2, 0.70, w, 0.022, '#5d3d24'); R(x - 0.025, 0.05, 0.05, 0.67, '#25211e'); RR(x - 0.2, 0.0, 0.4, 0.05, 0.02, '#25211e'); };
  const chair = (x, s) => { R(x - 0.2, 0.44, 0.4, 0.045, '#6e4a2f'); R(x - s * 0.2 - 0.02, 0.44, 0.04, 0.48, '#6e4a2f'); for (const e of [-0.18, 0.15]) R(x + e, 0, 0.03, 0.45, '#4f3420'); };
  const sitter = (x, s, coat, hair, skin) => { chair(x, s); RR(x - 0.16 + s * 0.02, 0.42, 0.44, 0.14, 0.06, '#2f3a48'); R(x + s * 0.2 - 0.06, 0.06, 0.12, 0.42, '#2f3a48'); person(x, 0.46, 0.98, coat, hair, skin, s); };
  for (const [px, sets] of [[0, [[0.45, 1, '#b5533c', '#2a1a12', '#d9a883'], [1.55, -1, '#4d6b7c', '#8a5a2c', '#e0b594'], [2.75, 1, '#d8c49a', '#1a1412', '#7a4d34']]], [S, [[0.7, 1, '#39503f', '#c9a25c', '#e3bb9c'], [2.05, 1, '#6d2f38', '#201612', '#a06b4a'], [3.0, -1, '#8d8f94', '#5c4a3a', '#d6a582']]]]) { ox = px; oy = S + 2.06 * PX;
    g.save(); g.beginPath(); g.rect(px, S, S, 2.06 * PX); g.clip(); for (const q of sets) sitter(...q);
    for (const x of px ? [1.35, 2.52] : [1.0, 2.2]) { table(x, 0.7); cup(x - 0.18, 0.765, '#f0e9d8'); cup(x + 0.16, 0.765, '#d9694a'); R(x - 0.02, 0.765, 0.05, 0.1, '#7f9a8a'); O(x + 0.005, 0.9, 0.05, 0.05, '#d98a9a'); } g.restore(); }
  // ---- the window ledge: 1.2 m high strip at the foot of each lower panel
  ox = 0; oy = S * 2; { const stand = (x, h, col) => { R(x - 0.012, 0, 0.024, h, '#d9d2c0'); R(x - 0.15, h, 0.3, 0.016, '#f1ecdf'); RR(x - 0.12, h + 0.016, 0.24, 0.09, 0.02, col); R(x - 0.12, h + 0.08, 0.24, 0.028, '#f4ead4'); };
    plant(0.28, 0, 0.26); stand(0.72, 0.12, '#7a4226'); stand(1.1, 0.24, '#d8a65a'); stand(1.48, 0.12, '#b5483c'); for (let i = 0; i < 5; i++) O(1.86 + i * 0.085, 0.045, 0.05, 0.036, '#b87a3a'); R(1.78, 0, 0.5, 0.022, '#6e4a2f'); for (const x of [2.46, 2.58, 2.7]) jar(x, 0, pick(['#a8763f', '#7a4a2a', '#c79a56'])); plant(3.05, 0, 0.3, '#e6ddc8'); }
  ox = S; for (const x of [0.2, 0.31, 0.42, 1.0, 1.12]) bottle(x, 0, 0.34, pick(['#2f5a35', '#7d2a1e', '#23405c', '#b57a2a'])); RR(0.55, 0, 0.32, 0.22, 0.02, '#7c5a34'); R(0.57, 0.08, 0.28, 0.02, '#4a3420'); { let x = 1.4; while (x < 2.05) { const w = 0.035 + rnd() * 0.035; R(x, 0, w, 0.2 + rnd() * 0.08, pick(['#7d2a1e', '#23405c', '#39503f', '#d8c49a', '#4b2a52'])); x += w + 0.003; } } plant(2.35, 0, 0.24); RR(2.62, 0, 0.36, 0.3, 0.01, '#b58a3e'); R(2.65, 0.03, 0.3, 0.24, '#efe6cf'); g.fillStyle = '#3a2416'; g.font = 'italic 30px Georgia, serif'; g.textAlign = 'center'; g.fillText('Open', ox + 2.8 * PX, oy - 0.13 * PX); plant(3.14, 0, 0.2);

  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.premultiplyAlpha = true; t.anisotropy = 4; return t;
}
