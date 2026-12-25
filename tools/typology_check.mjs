#!/usr/bin/env node
// Headless checks for the deterministic London building typology classifier.
// Usage: node tools/typology_check.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TYPOLOGIES, classifyBuilding, summarizeTypologies } from '../westminster/src/typology.js';

const WALLS = ['brick', 'stucco', 'stone', 'concrete', 'glass', 'metal', 'mixed'];
const ROOFS = ['mansard', 'pitched', 'flat', 'parapet', 'tower', 'unknown'];
const BAYS = ['narrow', 'regular', 'wide', 'curtain'];
const ORNAMENTS = ['low', 'medium', 'high'];
const GROUNDS = ['shop', 'residential', 'civic', 'service', 'none'];
const RESULT_KEYS = ['basis', 'confidence', 'era', 'facade', 'id', 'label', 'roof', 'storeys', 'wall'];
const REQUIRED_IDS = [
  'georgian', 'victorian', 'edwardian', 'mews', 'civic-classical', 'gothic-revival',
  'modern-office', 'postwar-estate', 'city-tower', 'railway-arch', 'place-of-worship',
  'industrial', 'generic',
];

function deepFreeze(v, seen = new Set()) {
  if (v && typeof v === 'object' && !seen.has(v)) {
    seen.add(v);
    for (const k of Object.keys(v)) deepFreeze(v[k], seen);
    Object.freeze(v);
  }
  return v;
}

function checkShape(r, where) {
  assert.ok(r && typeof r === 'object', `${where}: result is an object`);
  assert.ok(TYPOLOGIES.includes(r.id), `${where}: known id (${r.id})`);
  assert.equal(typeof r.label, 'string', `${where}: label is a string`);
  assert.ok(r.label.length > 0, `${where}: label is non-empty`);
  assert.equal(typeof r.era, 'string', `${where}: era is a string`);
  assert.ok(r.era.length > 0, `${where}: era is non-empty`);
  assert.ok(WALLS.includes(r.wall), `${where}: wall enum (${r.wall})`);
  assert.ok(ROOFS.includes(r.roof), `${where}: roof enum (${r.roof})`);
  assert.ok(Number.isInteger(r.storeys) && r.storeys >= 1, `${where}: positive integer storeys (${r.storeys})`);
  assert.ok(Number.isFinite(r.confidence) && r.confidence >= 0 && r.confidence <= 1, `${where}: confidence 0..1 (${r.confidence})`);
  assert.ok(Array.isArray(r.basis) && r.basis.length > 0, `${where}: basis is a non-empty array`);
  assert.ok(r.basis.every(b => typeof b === 'string' && b.length > 0), `${where}: basis entries are non-empty strings`);
  assert.ok(r.facade && typeof r.facade === 'object', `${where}: facade object`);
  assert.ok(BAYS.includes(r.facade.bay), `${where}: facade.bay enum (${r.facade.bay})`);
  assert.ok(ORNAMENTS.includes(r.facade.ornament), `${where}: facade.ornament enum (${r.facade.ornament})`);
  assert.ok(GROUNDS.includes(r.facade.groundFloor), `${where}: facade.groundFloor enum (${r.facade.groundFloor})`);
  assert.deepEqual(Object.keys(r).sort(), RESULT_KEYS, `${where}: exact result keys`);
  assert.deepEqual(Object.keys(r.facade).sort(), ['bay', 'groundFloor', 'ornament'], `${where}: exact facade keys`);
}

// ---- API surface ----
assert.ok(Array.isArray(TYPOLOGIES), 'TYPOLOGIES is an array');
assert.equal(new Set(TYPOLOGIES).size, TYPOLOGIES.length, 'TYPOLOGIES has no duplicates');
for (const id of REQUIRED_IDS) assert.ok(TYPOLOGIES.includes(id), `TYPOLOGIES contains ${id}`);
assert.deepEqual(Object.keys(summarizeTypologies([])).sort(), ['byId', 'byWall', 'total']);
const emptySummary = summarizeTypologies([]);
assert.equal(emptySummary.total, 0);
for (const id of TYPOLOGIES) assert.equal(emptySummary.byId[id], 0, `empty summary has byId.${id}`);
for (const w of WALLS) assert.equal(emptySummary.byWall[w], 0, `empty summary has byWall.${w}`);

// ---- Representative fixtures ----
// Each fixture is frozen before classification to prove the classifier does not write to its input.
const fixtures = [
  {
    name: 'Westminster Abbey gothic', input: {
      name: 'Westminster Abbey', height: 31,
      tags: { building: 'church', 'building:material': 'stone', 'roof:shape': 'pitched' },
    },
    expect: { id: 'gothic-revival', wall: 'stone', roof: 'pitched' },
    facade: { bay: 'regular', ornament: 'high', groundFloor: 'civic' },
    basis: ['name:gothic', 'name:church'], minConf: 0.85,
  },
  {
    name: '12 m brick terrace', input: {
      name: 'Victorian Terrace', height: 12,
      tags: { 'building:material': 'brick', 'roof:shape': 'pitched', start_date: '1885' },
    },
    expect: { id: 'victorian', wall: 'brick', roof: 'pitched', storeys: 4 },
    facade: { bay: 'regular', ornament: 'medium', groundFloor: 'residential' },
    basis: ['start_date:1885->victorian', 'material:brick', 'roof:pitched'], minConf: 0.7,
  },
  {
    name: '25 m listed stone civic', input: {
      name: 'County Hall', height: 25, listed: 'II*',
      tags: { 'building:material': 'stone', 'roof:shape': 'parapet' },
    },
    expect: { id: 'civic-classical', wall: 'stone', roof: 'parapet', storeys: 6 },
    facade: { bay: 'wide', ornament: 'high', groundFloor: 'civic' },
    basis: ['listed:ii*', 'name:civic', 'material:stone'], minConf: 0.85,
  },
  {
    name: '120 m glass tower', input: {
      name: 'Glass Tower', height: 120,
      tags: { 'building:material': 'glass', office: 'yes', 'roof:shape': 'flat' },
    },
    expect: { id: 'city-tower', wall: 'glass', roof: 'flat', storeys: 32 },
    facade: { bay: 'curtain', ornament: 'medium', groundFloor: 'service' },
    basis: ['material:glass', 'use:office'], minConf: 0.9,
  },
  {
    name: '20 m 1960s estate', input: {
      name: 'Trenchard House Estate', height: 20,
      tags: { start_date: '1965', building: 'apartments', 'building:material': 'concrete' },
    },
    expect: { id: 'postwar-estate', wall: 'concrete', roof: 'flat', storeys: 7 },
    facade: { bay: 'wide', ornament: 'low', groundFloor: 'residential' },
    basis: ['start_date:1965->modern', 'name:estate'], minConf: 0.8,
  },
  {
    name: 'mews', input: { name: '3 Wilton Mews', height: 7, tags: { 'building:material': 'brick', 'roof:shape': 'pitched' } },
    expect: { id: 'mews', wall: 'brick', roof: 'pitched', storeys: 2 },
    facade: { bay: 'narrow', ornament: 'low', groundFloor: 'service' },
    basis: ['name:mews'], minConf: 0.85,
  },
  {
    name: 'parish church', input: {
      name: "St Mary's Church", height: 14,
      tags: { amenity: 'place_of_worship', 'building:material': 'stone' },
    },
    expect: { id: 'place-of-worship', wall: 'stone', roof: 'pitched', storeys: 3 },
    facade: { bay: 'regular', ornament: 'high', groundFloor: 'civic' },
    basis: ['name:church', 'tag:amenity=place_of_worship'], minConf: 0.8,
  },
  {
    name: 'classical cathedral', input: {
      name: "St Paul's Cathedral", height: 30, listed: 'I',
      tags: { 'building:material': 'stone' },
    },
    expect: { id: 'place-of-worship', wall: 'stone', roof: 'pitched' },
    facade: { bay: 'wide', ornament: 'high', groundFloor: 'civic' },
    basis: ['name:church', 'church:classical', 'listed:i'], minConf: 0.85,
  },
  {
    name: 'Georgian stucco terrace', input: {
      name: 'Regency Terrace', height: 12,
      tags: { 'building:material': 'stucco', 'roof:shape': 'parapet', start_date: '1810' },
    },
    expect: { id: 'georgian', wall: 'stucco', roof: 'parapet', storeys: 4 },
    facade: { bay: 'regular', ornament: 'low', groundFloor: 'residential' },
    basis: ['start_date:1810->georgian', 'name:regency', 'roof:parapet'], minConf: 0.7,
  },
  {
    name: 'Edwardian mansion block', input: {
      name: 'Kensington Mansions', height: 20,
      tags: { 'building:material': 'brick', 'roof:shape': 'mansard', start_date: '1905' },
    },
    expect: { id: 'edwardian', wall: 'brick', roof: 'mansard', storeys: 6 },
    facade: { bay: 'wide', ornament: 'high', groundFloor: 'residential' },
    basis: ['start_date:1905->edwardian', 'name:mansions', 'roof:mansard'], minConf: 0.7,
  },
  {
    name: 'railway station', input: { name: 'Waterloo Station', height: 18 },
    expect: { id: 'victorian', wall: 'brick', roof: 'pitched', label: 'Victorian railway station' },
    facade: { bay: 'wide', ornament: 'medium', groundFloor: 'service' },
    basis: ['name:station'], minConf: 0.75,
  },
  {
    name: 'railway arch', input: { name: 'Railway Arch, Brixton', height: 6, tags: { 'building:material': 'brick' } },
    expect: { id: 'railway-arch', wall: 'brick', roof: 'flat', storeys: 1 },
    facade: { bay: 'wide', ornament: 'medium', groundFloor: 'service' },
    basis: ['name:railway'], minConf: 0.8,
  },
  {
    name: 'power station (not rail)', input: { name: 'Battersea Power Station', height: 30 },
    expect: { id: 'industrial', wall: 'brick', roof: 'pitched' },
    facade: { bay: 'wide', ornament: 'low', groundFloor: 'service' },
    basis: ['name:industrial'], minConf: 0.8,
  },
  {
    name: 'gothic revival (secular)', input: { name: 'Gothic House', height: 15, styleHint: 'gothic revival' },
    expect: { id: 'gothic-revival', wall: 'stone', roof: 'pitched' },
    facade: { bay: 'regular', ornament: 'high', groundFloor: 'civic' },
    basis: ['name:gothic', 'styleHint:gothic revival'], minConf: 0.75,
  },
  {
    name: 'listed low vs modern', input: {
      height: 25, listed: 'II',
      tags: { start_date: '1965', office: 'yes', 'building:material': 'concrete' },
    },
    expect: { id: 'civic-classical', wall: 'concrete', roof: 'parapet' },
    basis: ['rule:listed-low-prefers-classic', 'listed:ii'], minConf: 0.5,
  },
  {
    name: 'sparse: height only', input: { height: 12 },
    expect: { id: 'generic', wall: 'brick', roof: 'unknown' },
    basis: ['fallback:height'], minConf: 0.2, maxConf: 0.4,
  },
  {
    name: 'sparse: empty input', input: {},
    expect: { id: 'generic', wall: 'brick', roof: 'unknown' },
    basis: ['fallback:sparse'], minConf: 0.2, maxConf: 0.4,
  },
  {
    name: 'sparse: null input', input: null,
    expect: { id: 'generic', wall: 'brick', roof: 'unknown' },
    basis: ['fallback:sparse'], minConf: 0.2, maxConf: 0.4,
  },
];

const pad = (s, n) => { s = String(s); return s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length); };
const padL = (s, n) => { s = String(s); return s.length >= n ? s.slice(0, n) : ' '.repeat(n - s.length) + s; };

console.log(pad('fixture', 27) + pad('id', 17) + pad('wall', 9) + pad('roof', 9) + padL('st', 3) + '  ' + padL('conf', 4) + '  ' + pad('bay/ornament/ground', 28) + 'basis');

const results = [];
const rows = [];
for (const fx of fixtures) {
  const input = deepFreeze(fx.input);
  const before = JSON.stringify(input) ?? String(input);

  const r1 = classifyBuilding(input);
  const r2 = classifyBuilding(input);
  assert.equal(JSON.stringify(input) ?? String(input), before, `${fx.name}: input not mutated`);
  assert.deepStrictEqual(r1, r2, `${fx.name}: repeated calls are identical`);
  checkShape(r1, fx.name);

  // Returned objects must be fresh: mutating one result cannot leak into the next call.
  const snapshot = JSON.parse(JSON.stringify(r1));
  r1.facade.bay = 'curtain';
  r1.basis.push('mutated');
  r1.wall = 'metal';
  const r3 = classifyBuilding(input);
  assert.deepStrictEqual(r3, snapshot, `${fx.name}: result is not shared between calls`);

  for (const [k, v] of Object.entries(fx.expect)) assert.equal(r3[k], v, `${fx.name}: ${k} === ${v}`);
  for (const [k, v] of Object.entries(fx.facade || {})) assert.equal(r3.facade[k], v, `${fx.name}: facade.${k} === ${v}`);
  for (const needle of fx.basis || []) assert.ok(r3.basis.some(b => b.includes(needle)), `${fx.name}: basis includes ${needle} (got ${r3.basis.join(', ')})`);
  if (fx.minConf != null) assert.ok(r3.confidence >= fx.minConf, `${fx.name}: confidence ${r3.confidence} >= ${fx.minConf}`);
  if (fx.maxConf != null) assert.ok(r3.confidence <= fx.maxConf, `${fx.name}: confidence ${r3.confidence} <= ${fx.maxConf}`);
  if (fx.expect.id === 'generic') assert.ok(r3.confidence >= 0.2 && r3.confidence <= 0.4, `${fx.name}: generic confidence in 0.2..0.4`);

  results.push(r3);
  const f = r3.facade;
  const basisText = r3.basis.join(',');
  rows.push(pad(fx.name, 27) + pad(r3.id, 17) + pad(r3.wall, 9) + pad(r3.roof, 9) + padL(r3.storeys, 3) + '  '
    + padL(r3.confidence.toFixed(2), 4) + '  ' + pad(`${f.bay}/${f.ornament}/${f.groundFloor}`, 28)
    + (basisText.length > 52 ? basisText.slice(0, 51) + '…' : basisText));
}
for (const row of rows) console.log(row);

// ---- summarizeTypologies ----
const fixtureSummary = summarizeTypologies(results);
assert.equal(fixtureSummary.total, results.length, 'summary total matches fixture count');
assert.deepEqual(Object.keys(fixtureSummary.byId), TYPOLOGIES, 'byId has every typology in TYPOLOGIES order');
assert.deepEqual(Object.keys(fixtureSummary.byWall), WALLS, 'byWall has every wall material');
const manualById = Object.fromEntries(TYPOLOGIES.map(id => [id, 0]));
const manualByWall = Object.fromEntries(WALLS.map(w => [w, 0]));
for (const r of results) { manualById[r.id]++; manualByWall[r.wall]++; }
assert.deepEqual(fixtureSummary.byId, manualById, 'byId counts match');
assert.deepEqual(fixtureSummary.byWall, manualByWall, 'byWall counts match');
assert.equal(Object.values(fixtureSummary.byId).reduce((a, b) => a + b, 0), fixtureSummary.total, 'byId sums to total');
assert.equal(Object.values(fixtureSummary.byWall).reduce((a, b) => a + b, 0), fixtureSummary.total, 'byWall sums to total');
// Raw inputs and pre-classified results go through the same counting path.
assert.deepEqual(summarizeTypologies(fixtures.map(fx => fx.input)), fixtureSummary, 'summary accepts raw inputs');
assert.deepEqual(summarizeTypologies([...results, ...results]), {
  total: results.length * 2,
  byId: Object.fromEntries(TYPOLOGIES.map(id => [id, manualById[id] * 2])),
  byWall: Object.fromEntries(WALLS.map(w => [w, manualByWall[w] * 2])),
}, 'summary counts pre-classified results');

const nzId = Object.entries(fixtureSummary.byId).filter(([, n]) => n).map(([id, n]) => `${id}:${n}`).join(' ');
const nzWall = Object.entries(fixtureSummary.byWall).filter(([, n]) => n).map(([w, n]) => `${w}:${n}`).join(' ');
console.log(`summary: total=${fixtureSummary.total} ids[ ${nzId} ] walls[ ${nzWall} ]`);

// ---- Real names from the Historic England listed-buildings layer ----
const layerUrl = new URL('../westminster/layers/listed_buildings.json', import.meta.url);
let realChecked = 0;
if (existsSync(fileURLToPath(layerUrl))) {
  const layer = JSON.parse(readFileSync(fileURLToPath(layerUrl), 'utf8'));
  const all = Array.isArray(layer.buildings) ? layer.buildings : [];
  // Spread the sample across the layer; classify at a typical low listed-building height.
  const sample = [];
  for (let i = 0; i < all.length && sample.length < 700; i += 7) sample.push(all[i]);
  const realResults = [];
  for (const b of sample) {
    const input = deepFreeze({ name: b.name, listed: b.grade, height: 12 });
    const before = JSON.stringify(input);
    const r = classifyBuilding(input);
    const r2 = classifyBuilding(input);
    assert.equal(JSON.stringify(input), before, `real:${b.name}: input not mutated`);
    assert.deepStrictEqual(r, r2, `real:${b.name}: deterministic`);
    checkShape(r, `real:${b.name}`);
    assert.ok(r.basis.some(x => x.startsWith('listed:')), `real:${b.name}: listed evidence kept`);
    realResults.push(r);
  }
  const rs = summarizeTypologies(realResults);
  assert.equal(rs.total, sample.length, 'real sample summary total');
  assert.ok(sample.length >= 100, `real layer sample is non-trivial (${sample.length})`);
  assert.ok(realResults.some(r => r.id === 'place-of-worship'), 'real names include churches');
  assert.ok(realResults.some(r => r.id === 'gothic-revival'), 'real names include gothic/abbey names');
  assert.ok(realResults.some(r => r.id === 'mews'), 'real names include mews addresses');
  realChecked = sample.length;
  const rnz = Object.entries(rs.byId).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id}:${n}`).join(' ');
  console.log(`real names: ${sample.length} from listed_buildings.json [ ${rnz} ]`);
} else {
  console.log('real names: skipped (westminster/layers/listed_buildings.json not found)');
}

console.log(`ok: ${fixtures.length} fixtures (shape, expectations, purity, determinism), summary checks, ${realChecked} real names`);
