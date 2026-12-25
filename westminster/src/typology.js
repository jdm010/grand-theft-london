// Deterministic London building typology classifier.
//
// Turns authoritative-ish building attributes (name, height, footprint, raw-ish OSM tags,
// listed status, style hint) into a building type plus facade-grammar hints. Pure and
// deterministic: no DOM, no randomness, no clock, no mutation of the input. Missing or
// conflicting signals fall back to explicit rules and, if nothing applies, to `generic`
// with a `fallback:*` basis entry and a low confidence.

export const TYPOLOGIES = [
  'georgian', 'victorian', 'edwardian', 'mews', 'civic-classical', 'gothic-revival',
  'modern-office', 'postwar-estate', 'city-tower', 'railway-arch', 'place-of-worship',
  'industrial', 'generic',
];

// Base grammar for each type. Rules below override individual fields where the evidence says so.
const PROFILES = {
  georgian: {
    label: 'Georgian terrace', era: 'Georgian (1714–1837)', wall: 'brick', roof: 'parapet',
    facade: { bay: 'regular', ornament: 'low', groundFloor: 'residential' }, storeys: 4,
  },
  victorian: {
    label: 'Victorian terrace', era: 'Victorian (1837–1901)', wall: 'brick', roof: 'pitched',
    facade: { bay: 'regular', ornament: 'medium', groundFloor: 'residential' }, storeys: 4,
  },
  edwardian: {
    label: 'Edwardian mansion block', era: 'Edwardian (1901–1914)', wall: 'brick', roof: 'mansard',
    facade: { bay: 'wide', ornament: 'high', groundFloor: 'residential' }, storeys: 6,
  },
  mews: {
    label: 'Mews house', era: 'Georgian–Victorian mews', wall: 'brick', roof: 'pitched',
    facade: { bay: 'narrow', ornament: 'low', groundFloor: 'service' }, storeys: 2,
  },
  'civic-classical': {
    label: 'Civic classical', era: 'Georgian–Edwardian civic', wall: 'stone', roof: 'parapet',
    facade: { bay: 'wide', ornament: 'high', groundFloor: 'civic' }, storeys: 5,
  },
  'gothic-revival': {
    label: 'Gothic revival', era: 'Victorian Gothic revival (c.1840–1900)', wall: 'stone', roof: 'pitched',
    facade: { bay: 'regular', ornament: 'high', groundFloor: 'civic' }, storeys: 5,
  },
  'modern-office': {
    label: 'Modern office', era: 'Post-war–contemporary office', wall: 'concrete', roof: 'flat',
    facade: { bay: 'regular', ornament: 'low', groundFloor: 'service' }, storeys: 8,
  },
  'postwar-estate': {
    label: 'Post-war housing estate', era: 'Post-war (c.1945–1980)', wall: 'concrete', roof: 'flat',
    facade: { bay: 'wide', ornament: 'low', groundFloor: 'residential' }, storeys: 10,
  },
  'city-tower': {
    label: 'City tower', era: 'Contemporary tower (c.1960–present)', wall: 'glass', roof: 'flat',
    facade: { bay: 'curtain', ornament: 'medium', groundFloor: 'service' }, storeys: 30,
  },
  'railway-arch': {
    label: 'Railway arch', era: 'Victorian railway (c.1840–1900)', wall: 'brick', roof: 'flat',
    facade: { bay: 'wide', ornament: 'medium', groundFloor: 'service' }, storeys: 1,
  },
  'place-of-worship': {
    label: 'Place of worship', era: 'Medieval–Victorian church', wall: 'stone', roof: 'pitched',
    facade: { bay: 'regular', ornament: 'high', groundFloor: 'civic' }, storeys: 4,
  },
  industrial: {
    label: 'Industrial / warehouse', era: 'Victorian–Edwardian industrial', wall: 'brick', roof: 'pitched',
    facade: { bay: 'wide', ornament: 'low', groundFloor: 'service' }, storeys: 3,
  },
  generic: {
    label: 'Generic London building', era: 'Unknown', wall: 'brick', roof: 'unknown',
    facade: { bay: 'regular', ornament: 'low', groundFloor: 'residential' }, storeys: 3,
  },
};

const WALLS = new Set(['brick', 'stucco', 'stone', 'concrete', 'glass', 'metal', 'mixed']);
const WALL_ORDER = ['brick', 'stucco', 'stone', 'concrete', 'glass', 'metal', 'mixed'];
const ROOFS = new Set(['mansard', 'pitched', 'flat', 'parapet', 'tower', 'unknown']);
const BAYS = new Set(['narrow', 'regular', 'wide', 'curtain']);
const ORNAMENTS = new Set(['low', 'medium', 'high']);
const GROUND_FLOORS = new Set(['shop', 'residential', 'civic', 'service', 'none']);

// Floor-to-floor heights used only when explicit `levels` are absent.
const FLOOR_HEIGHT = {
  georgian: 3.3, victorian: 3.3, edwardian: 3.4, mews: 3.2,
  'civic-classical': 4.2, 'gothic-revival': 4.4, 'modern-office': 3.6, 'postwar-estate': 3.0,
  'city-tower': 3.8, 'railway-arch': 4.5, 'place-of-worship': 5.0, industrial: 4.0, generic: 3.4,
};

const RX = {
  churchName: /\b(church|cathedral|abbey|chapel|minster|basilica|oratory|priory|friary|convent|monastery|synagogue|mosque|meeting house|meetinghouse|friends meeting house)\b/,
  churchTag: /\b(church|cathedral|chapel|abbey|basilica|minster|mosque|synagogue|temple|shrine|monastery|convent|priory|meeting house|place of worship|religious|religion)\b/,
  // London's explicitly Gothic / Gothic-revival landmarks and generic Gothic cues.
  gothicName: /\b(gothic|abbey|minster|parliament|palace of westminster|houses of parliament|westminster hall|victoria tower|st\.? pancras)\b/,
  gothicStyle: /\b(gothic|gothic revival|perpendicular|decorated style|early english|pointed arch(?:es)?)\b/,
  classicalStyle: /\b(classical|neo[- ]?classical|neoclassical|palladian|baroque|renaissance|greek revival|romanesque|byzantine|beaux[- ]?arts|wren)\b/,
  georgianStyle: /\b(georgian|regency)\b/,
  victorianStyle: /\bvictorian\b/,
  edwardianStyle: /\bedwardian\b/,
  modernStyle: /\b(modern|modernist|modernism|contemporary|brutalist|brutalism|international style|high[- ]?tech|post[- ]?modern|postmodern|new formalist|glass|steel|skyscraper|tower)\b/,
  towerStyle: /\b(modern|modernist|modernism|contemporary|international style|high[- ]?tech|post[- ]?modern|postmodern|new formalist|glass|steel|skyscraper|tower)\b/,
  mews: /\bmews\b/,
  railwayStreet: /\brailway\s+(road|street|lane|place|approach|gardens?|way|mews|crescent|square|terrace|parade|court|house|inn|hotel|tavern|pub|arms|villa|lodge|cottages?|works?|yard|club|view|walk|close|grove|hill)\b/,
  nonRailStation: /\b(power|bus|fire|police|petrol|car|service|space|radio|tv|television|weather|lifeboat|coastguard|ambulance)\s+station\b/,
  stationStreet: /\b(station|terminus)\s+(road|street|lane|place|approach|gardens?|way|mews|crescent|square|terrace|parade|court|house|houses|cottages?|farm|inn|hotel|tavern|pub|villa|lodge|gate|chambers|buildings?|works?|yard|club|view|walk|close|grove|hill)\b/,
  industrialName: /\b(warehouse|works|factory|mill|brewery|distillery|power station|gas ?works|goods (?:shed|station|yard)|depot|foundry|print works|industrial|manufactory|storehouse|granary|wharf|sawmill|ironworks|engine works)\b/,
  industrialTag: /\b(industrial|warehouse|factory|manufacture|manufacturing|brewery|distillery|depot|shed|storage|hangar|workshop|power station|works)\b/,
  civicName: /\b(town hall|city hall|county hall|guildhall|civic|library|museum|gallery|institute|college|university|courthouse|crown court|county court|magistrates|government|ministry|embassy|high commission|custom house|royal exchange|mansion house|record office|archive|assembly hall|central hall|public hall|concert hall|exhibition hall|great hall|banqueting house|county offices?|council offices?|council house|session house|sessions house|hall)\b/,
  civicTag: /\b(civic|public|government|municipal|institutional|town hall|townhall|library|museum|gallery|theatre|cinema|hospital|school|college|university|court|courthouse|police|fire station|post office|embassy|parliament|palace|bank|exchange|institute|assembly hall|community centre|arts centre|concert hall)\b/,
  civicAmenity: /\b(townhall|courthouse|library|museum|theatre|arts centre|community centre|hospital|school|college|university|post office|fire station|police|embassy|public building|court house)\b/,
  officeBuildingTag: /\b(office|offices|commercial|business|bank|financial|hotel|retail|shop|supermarket|store|mall|shopping centre)\b/,
  officeName: /\b(office|offices)\b/,
  residentialTag: /\b(apartments?|residential|dwellings?|flats?|houses?|bungalow|dormitory|barracks|student accommodation|housing)\b/,
  estateName: /\b(estate|flats?|apartments?|council|housing|tower block|dwellings?|residential)\b/,
  smallerResidentialName: /\b(house|court|point|block|tower)\b/,
  terraceName: /\b(terraces?|row|villas?|cottages?|houses?)\b/,
  mansionName: /\b(mansions?|mansion block)\b/,
  residentialClassic: /\b(terraces?|cottages?|villas?|mansions?|mansion block|flats?|apartments?|mews|row)\b/,
  towerName: /\b(tower|towers|skyscraper|high[- ]?rise|spire|steeple)\b/,
  glassName: /\bglass\b/,
  steelName: /\b(steel|metal)\b/,
  retail: /\b(retail|shop|supermarket|store|mall|kiosk|market)\b/,
};

// ---------------------------------------------------------------------------
// Input normalisation helpers

function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim()) {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function posNum(v) {
  const n = num(v);
  return n != null && n > 0 ? n : null;
}

function fmtNum(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

// Build a lower-case, flat tag index supporting objects, Maps, and ['key=value'] arrays.
// Raw keys (`building:material`, `listed_status`, `roof:shape`) and colon/underscore variants all resolve.
function tagIndex(tags) {
  const out = Object.create(null);
  const put = (k, v) => {
    if (k == null) return;
    const key = String(k).trim().toLowerCase();
    if (!key) return;
    let val;
    if (Array.isArray(v)) val = v.map(x => (x == null ? '' : String(x))).join(';');
    else if (v == null) val = '';
    else if (typeof v === 'object') val = JSON.stringify(v);
    else val = String(v);
    val = val.trim().toLowerCase();
    out[key] = val;
    const alt = key.includes(':') ? key.replace(/:/g, '_') : key.replace(/_/g, ':');
    if (!(alt in out)) out[alt] = val;
  };
  if (Array.isArray(tags)) {
    for (const item of tags) {
      if (typeof item === 'string') {
        const i = item.indexOf('=');
        if (i > 0) put(item.slice(0, i), item.slice(i + 1));
      } else if (Array.isArray(item) && item.length >= 2) put(item[0], item[1]);
    }
  } else if (tags instanceof Map) {
    for (const [k, v] of tags) put(k, v);
  } else if (tags && typeof tags === 'object') {
    for (const k of Object.keys(tags)) put(k, tags[k]);
  }
  return out;
}

function tag(idx, ...keys) {
  for (const k of keys) {
    const v = idx[String(k).toLowerCase()];
    if (v) return v;
  }
  return '';
}

function tagList(idx, ...keys) {
  const v = tag(idx, ...keys);
  return v ? v.split(/[;,]/).map(s => s.trim()).filter(Boolean) : [];
}

function mapMaterial(token) {
  const t = String(token).toLowerCase();
  if (/glass|glazing|curtain/.test(t)) return 'glass';
  if (/metal|steel|alumin|zinc|copper|lead|iron|bronze|cladding/.test(t)) return 'metal';
  if (/concrete|cement|precast|ferro/.test(t)) return 'concrete';
  if (/brick|terracotta/.test(t)) return 'brick';
  if (/stucco|render|plaster|pebbledash/.test(t)) return 'stucco';
  if (/stone|ashlar|portland|limestone|sandstone|granite|slate|marble|flint|bath stone|ketton|caen/.test(t)) return 'stone';
  if (/mixed|composite|timber|wood|other/.test(t)) return 'mixed';
  return null;
}

function resolveMaterial(tokens) {
  const set = new Set();
  for (const t of tokens) {
    const m = mapMaterial(t);
    if (m) set.add(m);
  }
  if (!set.size) return null;
  if (set.size === 1) return set.values().next().value;
  // Never let tag order decide the wall: two different materials mean a mixed elevation.
  return 'mixed';
}

function mapRoof(token) {
  if (!token) return null;
  const t = String(token).toLowerCase();
  if (/mansard/.test(t)) return 'mansard';
  if (/parapet|balustrade/.test(t)) return 'parapet';
  if (/tower|spire|steeple|turret|pinnacle|dome|onion/.test(t)) return 'tower';
  if (/gambrel|pitched|gabled|gable|hipped|half[- ]?hip|hip\b|slated|slate|conical|pyramid|sawtooth/.test(t)) return 'pitched';
  if (/flat|roof terrace|deck|skillion|barrel/.test(t)) return 'flat';
  return null;
}

function colourWall(colour) {
  if (!colour) return null;
  if (/\b(red|brown|orange|terracotta|yellow|buff|tan|ginger)\b/.test(colour)) return 'brick';
  if (/\b(white|cream|ivory|off[- ]?white|pale)\b/.test(colour)) return 'stucco';
  return null;
}

function parseYear(v) {
  if (v == null) return null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    const y = Math.round(v);
    return y >= 1000 && y <= 2099 ? y : null;
  }
  const m = String(v).match(/\b(1\d{3}|20\d{2})\b/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  return y >= 1000 && y <= 2099 ? y : null;
}

function listedFrom(src, idx) {
  const clean = s => {
    const t = String(s).trim().toLowerCase();
    return t && !/^(no|none|false|0)$/.test(t) ? t : null;
  };
  if (src.listed === true) return 'listed';
  if (typeof src.listed === 'string') {
    const v = clean(src.listed);
    if (v) return v;
  } else if (src.listed && typeof src.listed === 'object') return 'listed';

  const ls = clean(tag(idx, 'listed_status', 'listed:status'));
  if (ls) return ls;

  const heritage = tag(idx, 'heritage');
  if (heritage && /listed|grade|statutory|yes/.test(heritage) && !/^(no|none|false)$/.test(heritage)) return heritage;
  return null;
}

// Accept the game's [minX, minZ, maxX, maxZ] bbox as well as common object shapes.
function footprintInfo(area, bbox) {
  let a = posNum(area);
  let w = null, d = null;
  const width = v => (v != null && Number.isFinite(v) && v > 0 ? v : null);

  if (Array.isArray(bbox) && bbox.length >= 4) {
    const x0 = num(bbox[0]), z0 = num(bbox[1]), x1 = num(bbox[2]), z1 = num(bbox[3]);
    if (x0 != null && z0 != null && x1 != null && z1 != null) {
      w = width(Math.abs(x1 - x0));
      d = width(Math.abs(z1 - z0));
    }
  } else if (bbox && typeof bbox === 'object') {
    const x0 = num(bbox.minX ?? bbox.x0 ?? bbox.xmin ?? bbox[0]);
    const z0 = num(bbox.minZ ?? bbox.y0 ?? bbox.z0 ?? bbox.zmin ?? bbox[1]);
    const x1 = num(bbox.maxX ?? bbox.x1 ?? bbox.xmax ?? bbox[2]);
    const z1 = num(bbox.maxZ ?? bbox.y1 ?? bbox.z1 ?? bbox.zmax ?? bbox[3]);
    if (x0 != null && z0 != null && x1 != null && z1 != null) {
      w = width(Math.abs(x1 - x0));
      d = width(Math.abs(z1 - z0));
    } else {
      w = width(num(bbox.width ?? bbox.w));
      d = width(num(bbox.depth ?? bbox.d ?? bbox.height));
    }
  }
  if (a == null && w != null && d != null) a = w * d;
  if (a == null && w == null) return null;
  return { area: a, width: w, depth: d, min: w != null && d != null ? Math.min(w, d) : null, max: w != null && d != null ? Math.max(w, d) : null };
}

// ---------------------------------------------------------------------------
// Classifier

export function classifyBuilding(input) {
  const src = input && typeof input === 'object' ? input : {};
  const idx = tagIndex(src.tags);

  const name = src.name == null ? '' : String(src.name).trim();
  const lname = name.toLowerCase().replace(/\s+/g, ' ');
  const styleRaw = src.styleHint == null ? '' : String(src.styleHint).trim();
  const styleLow = styleRaw.toLowerCase();

  const archTag = tag(idx, 'architecture', 'building:architecture');
  const styleTag = tag(idx, 'style', 'building:style');
  const archText = [styleLow, archTag, styleTag].filter(Boolean).join(' ');

  const height = posNum(src.height) ?? posNum(tag(idx, 'height', 'building:height'));
  const levels = posNum(tag(idx, 'levels', 'building:levels')) ?? posNum(src.levels);
  const fp = footprintInfo(src.footprintArea, src.bbox);
  const year = parseYear(tag(idx, 'start_date', 'start:date', 'year', 'construction_date'));
  const listedGrade = listedFrom(src, idx);
  const listed = listedGrade !== null;

  const buildingTag = tag(idx, 'building');
  const bt = buildingTag.replace(/[_-]+/g, ' ').trim();
  const amenity = tag(idx, 'amenity').replace(/[_-]+/g, ' ').trim();
  const tourism = tag(idx, 'tourism');
  const officeTag = tag(idx, 'office');
  const shopTag = tag(idx, 'shop');
  const landuse = tag(idx, 'landuse');

  const materialTokens = tagList(idx, 'building:material', 'material', 'facade:material');
  const wallTag = resolveMaterial(materialTokens);
  const roofTag = mapRoof(tag(idx, 'roof:shape', 'roof_shape', 'roof'));
  const colourHint = wallTag ? null : colourWall(tag(idx, 'building:colour', 'building:color', 'colour'));
  const classicMaterial = wallTag || colourHint; // brick/stucco/stone/mixed/null for low-rise classic rules

  const isChurchNameFlag = src.isChurchName === true
    || (typeof src.isChurchName === 'string' && src.isChurchName.trim() !== '' && !/^(no|false|0|none)$/i.test(src.isChurchName.trim()));

  const styleHint = (rx) => !!styleRaw && rx.test(styleLow);
  const tagHint = (rx) => (!!archTag && rx.test(archTag)) || (!!styleTag && rx.test(styleTag));
  const anyHint = (rx) => styleHint(rx) || tagHint(rx);

  // ---- use / name signals ----
  const church = isChurchNameFlag
    || RX.churchName.test(lname)
    || RX.churchTag.test(bt)
    || amenity === 'place of worship'
    || /\bplace of worship\b/.test(amenity)
    || !!tag(idx, 'religion');

  const gothic = RX.gothicName.test(lname) || anyHint(RX.gothicStyle);

  const georgianName = /\b(georgian|regency)\b/.test(lname);
  const victorianName = /\bvictorian\b/.test(lname);
  const edwardianName = /\bedwardian\b/.test(lname);
  const georgianCue = anyHint(RX.georgianStyle) || georgianName;
  const victorianCue = anyHint(RX.victorianStyle) || victorianName;
  const mansionName = RX.mansionName.test(lname);
  const edwardianCue = anyHint(RX.edwardianStyle) || edwardianName || mansionName;
  const classicalStyle = anyHint(RX.classicalStyle);
  const modernStyle = anyHint(RX.modernStyle);
  const towerStyle = anyHint(RX.towerStyle);
  const terraceName = RX.terraceName.test(lname);

  const mews = RX.mews.test(lname) || /\bmews\b/.test(styleLow) || /\bmews\b/.test(archText) || /\bmews\b/.test(bt);

  const stationWord = /\b(station|terminus)\b/.test(lname);
  const stationName = stationWord && !RX.stationStreet.test(lname) && !RX.nonRailStation.test(lname);
  const stationTag = /\b(train station|railway station|railway halt|railway terminus|bus station)\b/.test(bt) && !/\bbus station\b/.test(bt)
    || /\b(station|halt|terminal|terminus)\b/.test(tag(idx, 'railway'))
    || /\b(rail|train|subway|underground)\b/.test(bt + ' ' + tag(idx, 'railway')) && /\b(station|halt|terminal|terminus)\b/.test(bt + ' ' + tag(idx, 'public_transport'));
  const station = stationName || stationTag;

  const railwayStreet = RX.railwayStreet.test(lname);
  const railwayArch = !station
    && (((/\brailway\b|\bviaduct\b/.test(lname)) && !railwayStreet)
      || /\b(viaduct|railway arch|railway arches|railway viaduct)\b/.test(bt)
      || /\b(viaduct|railway arch)\b/.test(archTag + ' ' + styleTag));

  const industrialName = RX.industrialName.test(lname);
  const industrialTag = RX.industrialTag.test(bt) || !!tag(idx, 'industrial') || landuse === 'industrial';
  const industrial = industrialName || industrialTag;

  const officeUse = RX.officeBuildingTag.test(bt)
    || (officeTag !== '' && !/^(no|none|false|0)$/.test(officeTag))
    || RX.officeName.test(lname);
  const retailUse = RX.retail.test(bt) || shopTag !== '' || /\b(shops?|stores?|supermarket|arcade)\b/.test(lname);
  const residentialUse = RX.residentialTag.test(bt);
  const civicUse = RX.civicTag.test(bt)
    || RX.civicAmenity.test(amenity)
    || /\b(museum|gallery)\b/.test(tourism)
    || /\b(government|diplomatic|embassy|civic|public)\b/.test(officeTag);
  const civicName = RX.civicName.test(lname);

  const nameGlass = RX.glassName.test(lname);
  const nameSteel = RX.steelName.test(lname);
  const glassish = wallTag === 'glass' || (!wallTag && nameGlass);
  const metalish = wallTag === 'metal' || (!wallTag && nameSteel);
  const towerName = RX.towerName.test(lname);
  const skyscraperName = /\bskyscraper\b/.test(lname);

  const modernDate = year != null && year >= 1950;
  const modernCue = modernDate || modernStyle;
  const listedLow = listed && (height == null || height < 40);

  const residentialClassicCue = RX.residentialClassic.test(lname);
  const civicStrong = !residentialClassicCue && (
    classicalStyle
    || civicUse
    || civicName
    || (wallTag === 'stone' && (listed || (fp && fp.area != null && fp.area >= 250) || (height != null && height >= 18)))
  );
  const civicNonResidential = !residentialUse && !residentialClassicCue && (civicUse || civicName);
  const fpWide = !!fp && ((fp.area != null && fp.area >= 380) || (fp.max != null && fp.max >= 18));

  // ---- result builder ----
  function storeysFor(id, fallback) {
    if (levels != null) return Math.max(1, Math.round(levels));
    if (height != null) return Math.max(1, Math.round(height / (FLOOR_HEIGHT[id] || 3.4)));
    return fallback != null ? fallback : (PROFILES[id] || PROFILES.generic).storeys;
  }

  function metaBasis() {
    const a = [];
    if (listed) a.push('listed:' + listedGrade);
    if (wallTag) a.push('material:' + wallTag);
    if (roofTag) a.push('roof:' + roofTag);
    if (levels != null) a.push('levels:' + fmtNum(levels));
    if (height != null) a.push('height:' + fmtNum(height) + 'm');
    return a;
  }

  function make(id, opts) {
    const p = PROFILES[id] || PROFILES.generic;
    const wall = WALLS.has(opts.wall) ? opts.wall : p.wall;
    const roof = ROOFS.has(opts.roof) ? opts.roof : p.roof;
    const f = opts.facade || {};
    const facade = {
      bay: BAYS.has(f.bay) ? f.bay : p.facade.bay,
      ornament: ORNAMENTS.has(f.ornament) ? f.ornament : p.facade.ornament,
      groundFloor: GROUND_FLOORS.has(f.groundFloor) ? f.groundFloor : p.facade.groundFloor,
    };
    const basis = [];
    for (const b of [...(opts.basis || []), ...metaBasis()]) {
      if (typeof b === 'string' && b && !basis.includes(b)) basis.push(b);
    }
    const confidence = Math.round(Math.max(0, Math.min(1, opts.confidence)) * 100) / 100;
    return {
      id,
      label: opts.label || p.label,
      era: opts.era || p.era,
      wall,
      roof,
      facade,
      storeys: opts.storeys != null ? opts.storeys : storeysFor(id, opts.fallbackStoreys),
      confidence,
      basis,
    };
  }

  const clampConf = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  // Which hint actually triggered a style rule, for an honest basis entry.
  const styleSource = (rx) => {
    if (styleLow && rx.test(styleLow)) return 'styleHint:' + styleLow;
    if (archTag && rx.test(archTag)) return 'tag:architecture=' + archTag;
    if (styleTag && rx.test(styleTag)) return 'tag:style=' + styleTag;
    return 'style';
  };
  const cueBasis = (rx, nameFlag, nameLabel) => {
    const out = [];
    if (anyHint(rx)) out.push(styleSource(rx));
    if (nameFlag) out.push('name:' + nameLabel);
    return out;
  };
  const georgianCueBasis = () => cueBasis(RX.georgianStyle, georgianName, /\bregency\b/.test(lname) ? 'regency' : 'georgian');
  const victorianCueBasis = () => cueBasis(RX.victorianStyle, victorianName, 'victorian');
  const edwardianCueBasis = () => [...cueBasis(RX.edwardianStyle, edwardianName, 'edwardian'), ...(mansionName ? ['name:mansions'] : [])];

  // -------------------------------------------------------------------------
  // 1. Mews: explicit name/tag is the strongest low-rise London signal.
  if (mews) {
    const basis = [RX.mews.test(lname) ? 'name:mews' : (/\bmews\b/.test(bt) ? 'tag:building=mews' : 'style:mews')];
    let conf = RX.mews.test(lname) ? 0.9 : 0.84;
    if (listed) conf += 0.03;
    if (height != null && height > 18) conf -= 0.12; // tall "mews" is probably a modern block with a mews address
    return make('mews', {
      wall: wallTag || 'brick', roof: roofTag || 'pitched',
      facade: { bay: 'narrow', ornament: 'low', groundFloor: 'service' },
      confidence: clampConf(conf, 0.55, 0.94),
      basis: [...basis, ...(fp && fp.min != null && fp.min <= 7 ? ['footprint:narrow'] : [])],
    });
  }

  // 2. Railway arches / viaducts.
  if (railwayArch) {
    const basis = [];
    if (/\brailway\b/.test(lname) && !railwayStreet) basis.push('name:railway');
    else if (/\bviaduct\b/.test(lname)) basis.push('name:viaduct');
    else basis.push('tag:railway-arch');
    return make('railway-arch', {
      wall: wallTag || 'brick', roof: roofTag || 'flat',
      facade: { bay: 'wide', ornament: 'medium', groundFloor: 'service' },
      confidence: clampConf((basis[0].startsWith('name:') ? 0.86 : 0.8) + (listed ? 0.03 : 0), 0.6, 0.92),
      basis, fallbackStoreys: 1,
    });
  }

  // 3. Industrial / warehouses (checked before stations so "Battersea Power Station" stays industrial).
  if (industrial) {
    const basis = [];
    if (industrialName) basis.push('name:industrial');
    if (industrialTag) basis.push(bt ? 'tag:building=' + buildingTag : 'tag:industrial');
    return make('industrial', {
      wall: wallTag || 'brick', roof: roofTag || 'pitched',
      facade: { bay: 'wide', ornament: 'low', groundFloor: 'service' },
      confidence: clampConf((industrialName ? 0.86 : 0.8) + (listed ? 0.03 : 0), 0.6, 0.92),
      basis,
    });
  }

  // 4. Railway stations: Victorian brick/pitched terminus grammar (not a modern office).
  if (station) {
    const basis = [];
    if (stationName) basis.push('name:station');
    if (stationTag) basis.push('tag:railway=station');
    return make('victorian', {
      label: 'Victorian railway station', era: 'Victorian railway (c.1840–1900)',
      wall: wallTag || 'brick', roof: roofTag || 'pitched',
      facade: { bay: 'wide', ornament: 'medium', groundFloor: 'service' },
      confidence: clampConf((stationName ? 0.84 : 0.78) + (listed ? 0.03 : 0), 0.6, 0.92),
      basis, fallbackStoreys: 3,
    });
  }

  // 5. Churches / places of worship, then non-church Gothic revival.
  if (church) {
    const churchBasis = [];
    if (isChurchNameFlag) churchBasis.push('isChurchName');
    else if (RX.churchName.test(lname)) churchBasis.push('name:church');
    if (RX.churchTag.test(bt)) churchBasis.push('tag:building=' + buildingTag);
    if (amenity === 'place of worship' || /\bplace of worship\b/.test(amenity)) churchBasis.push('tag:amenity=place_of_worship');
    if (tag(idx, 'religion')) churchBasis.push('tag:religion=' + tag(idx, 'religion'));
    if (!churchBasis.some(b => /^(isChurchName|name:|tag:)/.test(b))) churchBasis.push('church:tags');

    if (gothic) {
      const gothicBasis = [];
      if (RX.gothicName.test(lname)) gothicBasis.push('name:gothic');
      if (anyHint(RX.gothicStyle)) gothicBasis.push(styleSource(RX.gothicStyle));
      return make('gothic-revival', {
        label: 'Gothic revival church',
        wall: wallTag || 'stone', roof: roofTag || (towerName ? 'tower' : 'pitched'),
        facade: { bay: 'regular', ornament: 'high', groundFloor: 'civic' },
        confidence: clampConf((RX.gothicName.test(lname) || anyHint(RX.gothicStyle) ? 0.9 : 0.84) + (listed ? 0.03 : 0), 0.65, 0.95),
        basis: [...gothicBasis, ...churchBasis],
      });
    }
    const classicalChurch = classicalStyle || /\b(st\.? paul'?s? cathedral|st martin[- ]in[- ]the[- ]fields)\b/.test(lname);
    return make('place-of-worship', {
      wall: wallTag || 'stone', roof: roofTag || 'pitched',
      facade: { bay: classicalChurch ? 'wide' : 'regular', ornament: 'high', groundFloor: 'civic' },
      confidence: clampConf((RX.churchName.test(lname) || isChurchNameFlag ? 0.88 : 0.82) + (listed ? 0.04 : 0) + (classicalChurch ? 0.02 : 0), 0.62, 0.94),
      basis: [...churchBasis, ...(classicalChurch ? [classicalStyle ? styleSource(RX.classicalStyle) : 'church:classical'] : [])],
    });
  }

  if (gothic) {
    const basis = [];
    if (RX.gothicName.test(lname)) basis.push('name:gothic');
    if (anyHint(RX.gothicStyle)) basis.push(styleSource(RX.gothicStyle));
    return make('gothic-revival', {
      wall: wallTag || 'stone', roof: roofTag || (towerName ? 'tower' : 'pitched'),
      confidence: clampConf(0.84 + (listed ? 0.04 : 0), 0.62, 0.93),
      basis,
    });
  }

  // -------------------------------------------------------------------------
  // 6. Modern / tower branch. Skipped for listed low-rise buildings below.
  function tryModern() {
    if (listedLow) return null;

    const modernResidentialName = RX.estateName.test(lname)
      || (!officeUse && !glassish && height != null && height < 30 && RX.smallerResidentialName.test(lname));
    const estateSignal = !officeUse && (
      residentialUse
      || modernResidentialName
      || (!civicNonResidential && wallTag === 'concrete')
      || /\b(brutalist|brutalism|council estate|housing estate)\b/.test(archText)
    );

    const tall60 = height != null && height >= 60;
    const tall40 = height != null && height >= 40;
    const residentialModern = residentialUse || modernResidentialName;

    // City towers: glass/metal cladding, or 60 m+ with office/glass/tower signals.
    // A 60 m+ concrete council tower keeps the post-war-estate typology.
    const towerByHeight = tall60 && (
      glassish || officeUse || metalish
      || (towerStyle && !residentialModern && !civicNonResidential)
      || (towerName && !residentialModern && !civicNonResidential)
    );
    const towerByGlass = tall40 && glassish;
    const towerByMetal = tall40 && metalish && (officeUse || modernCue) && !residentialModern;
    const towerBySkyscraper = tall40 && skyscraperName && (officeUse || modernCue) && !residentialModern;

    if (towerByHeight || towerByGlass || towerByMetal || towerBySkyscraper) {
      const basis = [];
      if (towerByGlass && !towerByHeight) basis.push('height>=40:glass');
      if (glassish) basis.push(nameGlass && !wallTag ? 'name:glass' : 'material:glass');
      if (metalish) basis.push(nameSteel && !wallTag ? 'name:steel' : 'material:metal');
      if (officeUse) basis.push('use:office');
      if (modernCue) basis.push(modernDate ? 'start_date:' + year : styleSource(RX.modernStyle));
      if (towerName) basis.push('name:tower');
      if (skyscraperName) basis.push('name:skyscraper');
      const wall = wallTag || (glassish ? 'glass' : metalish ? 'metal' : 'glass');
      const conf = 0.9 + (glassish && tall60 ? 0.03 : 0) + (listed ? 0.02 : 0) - (towerByHeight || towerByGlass ? 0 : 0.08);
      return make('city-tower', {
        wall, roof: roofTag || 'flat',
        facade: { bay: 'curtain', ornament: wall === 'concrete' || wall === 'stone' ? 'low' : 'medium', groundFloor: retailUse ? 'shop' : 'service' },
        confidence: clampConf(conf, 0.65, 0.95),
        basis: basis.length ? basis : ['height>=60:tower'],
      });
    }

    const modernByGlass = glassish && height != null && height >= 12;
    const modernByDateOrStyle = (modernDate || modernStyle) && height != null && height >= 20;
    const modernByOffice = officeUse && (modernCue || glassish || metalish) && (height == null || height >= 12);
    const modernByUnknownUse = (modernDate || modernStyle) && height == null && (officeUse || estateSignal || glassish || metalish || residentialUse);
    // A very tall building with no age/use evidence is assumed modern rather than left generic,
    // unless it looks like a classical/civic stone building or a housing estate.
    const assumedTallModern = height != null && height >= 40 && year == null && !civicStrong && !residentialUse && !civicNonResidential;

    if (!(modernByGlass || modernByDateOrStyle || modernByOffice || modernByUnknownUse || assumedTallModern)) return null;

    // Choose the modern grammar: housing estate vs office/civic block.
    const estate = !officeUse && (
      estateSignal
      || (!civicNonResidential && !glassish && !metalish && residentialModern)
    );

    const basis = [];
    if (modernDate) basis.push('start_date:' + year + '->modern');
    if (modernStyle) basis.push(styleSource(RX.modernStyle));
    if (modernByGlass && !(modernDate || modernStyle)) basis.push('height>=12:glass');
    if (officeUse) basis.push('use:office');
    if (civicUse || civicName) basis.push(civicUse ? 'use:civic' : 'name:civic');
    if (residentialUse) basis.push('use:residential');
    if (modernResidentialName && RX.estateName.test(lname)) basis.push('name:estate');
    if (wallTag === 'concrete' && estate && !residentialUse) basis.push('material:concrete->estate');
    if (assumedTallModern && !(modernDate || modernStyle || officeUse || glassish || metalish)) basis.push('assumed:height>=40');
    if (!basis.length) basis.push(modernDate ? 'start_date:' + year : (modernStyle ? styleSource(RX.modernStyle) : 'modern:height'));

    const conf = clampConf(
      (modernDate || modernStyle ? 0.84 : 0.72)
      + (estateSignal && estate ? 0.04 : 0)
      + (officeUse ? 0.02 : 0)
      - (height == null ? 0.08 : 0)
      - (assumedTallModern && !(modernDate || modernStyle || officeUse || glassish || metalish) ? 0.14 : 0),
      0.52, 0.92,
    );

    if (estate) {
      return make('postwar-estate', {
        wall: wallTag || (colourHint === 'brick' ? 'brick' : 'concrete'), roof: roofTag || 'flat',
        facade: { bay: 'wide', ornament: 'low', groundFloor: 'residential' },
        confidence: conf, basis,
      });
    }
    const wall = wallTag || (glassish ? 'glass' : metalish ? 'metal' : 'concrete');
    const label = civicNonResidential && (modernDate || modernStyle) ? 'Modern civic building' : undefined;
    return make('modern-office', {
      label,
      wall, roof: roofTag || 'flat',
      facade: { bay: wall === 'glass' ? 'regular' : 'wide', ornament: 'low', groundFloor: (retailUse ? 'shop' : (civicNonResidential ? 'civic' : 'service')) },
      confidence: conf, basis,
    });
  }

  const modern = tryModern();
  if (modern) return modern;

  // -------------------------------------------------------------------------
  // 7. Historic / classic branch.
  function tryClassic() {
    // Post-1950 unlisted buildings are modern (or generic), never retro-assigned to Victorian/Georgian.
    if (!listedLow && (modernDate || modernStyle)) return null;
    // Interwar (1915–1949) is left to explicit cues below; dates below 1837/1901/1915 are handled first.

    const classical = (id, conf, basis, extra = {}) => {
      const wall = extra.wall || (id === 'civic-classical' ? (wallTag || 'stone') : (wallTag || colourHint || (id === 'edwardian' && roofTag === 'mansard' ? 'brick' : undefined)));
      return make(id, {
        ...extra,
        wall,
        roof: roofTag || extra.roof,
        facade: extra.facade,
        confidence: clampConf(conf, 0.5, 0.94),
        basis: [...basis, ...(listed ? [] : [])],
      });
    };

    // 7a. Strong civic/classical cues outrank a plain year (a stone town hall built in 1890 is classical civic, not a terrace).
    if (civicStrong) {
      const basis = [];
      if (civicUse) basis.push(RX.civicTag.test(bt) ? 'tag:building=' + buildingTag : 'use:civic');
      if (civicName) basis.push('name:civic');
      if (classicalStyle) basis.push(styleSource(RX.classicalStyle));
      if (wallTag === 'stone' && !civicUse && !civicName && !classicalStyle) basis.push('material:stone+listed/scale');
      if (year != null && year < 1950) basis.push('start_date:' + year + '->civic');
      if (listedLow && (modernDate || modernStyle)) basis.push('rule:listed-low-prefers-classic');
      let conf = 0.72
        + (listed ? 0.1 : 0)
        + (civicUse || civicName ? 0.06 : 0)
        + (classicalStyle ? 0.04 : 0)
        + (wallTag === 'stone' ? 0.04 : 0);
      if (height == null && !listed) conf -= 0.04;
      return classical('civic-classical', conf, basis, {
        wall: wallTag || 'stone',
        roof: roofTag || 'parapet',
        facade: { bay: 'wide', ornament: 'high', groundFloor: 'civic' },
      });
    }

    // 7b. Date ranges are strong when present.
    if (year != null && year < 1837) {
      return classical('georgian', 0.78 + (listed ? 0.06 : 0) + (georgianCue ? 0.04 : 0), [
        'start_date:' + year + '->georgian',
        ...(georgianCue ? georgianCueBasis() : []),
      ], {
        wall: wallTag || colourHint || 'brick',
        roof: roofTag || 'parapet',
      });
    }
    if (year != null && year < 1901) {
      return classical('victorian', 0.78 + (listed ? 0.06 : 0) + (victorianCue ? 0.04 : 0), [
        'start_date:' + year + '->victorian',
        ...(victorianCue ? victorianCueBasis() : []),
      ], {
        wall: wallTag || colourHint || 'brick',
        roof: roofTag || 'pitched',
      });
    }
    if (year != null && year < 1915) {
      const isTerrace = terraceName && !mansionName;
      return classical('edwardian', 0.76 + (listed ? 0.06 : 0) + (edwardianCue ? 0.04 : 0), [
        'start_date:' + year + '->edwardian',
        ...(edwardianCue ? edwardianCueBasis() : []),
        ...(isTerrace ? ['name:terrace'] : []),
      ], {
        label: isTerrace ? 'Edwardian terrace' : undefined,
        wall: wallTag || colourHint || 'brick',
        roof: roofTag || (isTerrace ? 'pitched' : 'mansard'),
        facade: isTerrace ? { bay: 'regular', ornament: 'medium', groundFloor: residentialUse ? 'residential' : (retailUse ? 'shop' : 'residential') } : undefined,
      });
    }

    // 7c. Explicit style/name cues when no defining date.
    if (georgianCue) {
      return classical('georgian', 0.84 + (listed ? 0.04 : 0), georgianCueBasis(), {
        wall: wallTag || colourHint || 'brick',
        roof: roofTag || 'parapet',
        facade: { bay: 'regular', ornament: 'low', groundFloor: retailUse ? 'shop' : 'residential' },
      });
    }
    if (victorianCue) {
      return classical('victorian', 0.84 + (listed ? 0.04 : 0), victorianCueBasis(), {
        wall: wallTag || colourHint || 'brick',
        roof: roofTag || 'pitched',
        facade: { bay: 'regular', ornament: 'medium', groundFloor: retailUse ? 'shop' : 'residential' },
      });
    }
    if (edwardianCue) {
      const interwar = year != null && year >= 1915;
      return classical('edwardian', 0.86 + (listed ? 0.03 : 0), edwardianCueBasis(), {
        label: interwar ? 'Interwar mansion block' : undefined,
        era: interwar ? 'Interwar (c.1918–1939)' : undefined,
        wall: wallTag || colourHint || 'brick',
        roof: roofTag || 'mansard',
      });
    }

    // 7d. Roof/form cues.
    if (roofTag === 'mansard') {
      return classical('edwardian', 0.68 + (listed ? 0.04 : 0), ['roof:mansard'], {
        wall: wallTag || colourHint || 'brick',
        roof: 'mansard',
        facade: { bay: 'wide', ornament: 'high', groundFloor: residentialUse ? 'residential' : (retailUse ? 'shop' : 'residential') },
      });
    }
    if (roofTag === 'parapet' && (classicMaterial === 'brick' || classicMaterial === 'stucco' || classicMaterial === 'mixed' || classicMaterial == null) && (height == null || height <= 16)) {
      return classical('georgian', 0.64 + (listed ? 0.04 : 0), ['roof:parapet'],
        { wall: wallTag || colourHint || 'brick', roof: 'parapet' });
    }
    if (terraceName) {
      const georgianRoof = roofTag === 'parapet' && classicMaterial !== 'stone';
      return classical(georgianRoof ? 'georgian' : 'victorian', 0.72 + (listed ? 0.04 : 0), ['name:terrace'],
        { wall: wallTag || colourHint || 'brick', roof: roofTag || (georgianRoof ? 'parapet' : 'pitched') });
    }
    // Wide footprint + residential-scale classic material: the mansion-block bay rhythm without a date.
    if (fpWide && (height == null || height >= 14) && !officeUse && !retailUse
      && (classicMaterial === 'brick' || classicMaterial === 'stucco' || classicMaterial === 'mixed' || (classicMaterial == null && residentialClassicCue))) {
      return classical('edwardian', 0.56 + (listed ? 0.04 : 0), ['footprint:wide-mansion-block'], {
        wall: wallTag || colourHint || 'brick',
        roof: roofTag || 'mansard',
      });
    }
    if (roofTag === 'pitched' && (classicMaterial === 'brick' || classicMaterial === 'stucco' || classicMaterial === 'mixed') && (height == null || height <= 22)) {
      return classical('victorian', 0.66 + (listed ? 0.04 : 0), ['roof:pitched', 'material:' + classicMaterial],
        { wall: wallTag || colourHint || 'brick', roof: 'pitched' });
    }
    // Stone, non-residential, medium/tall: classical civic rather than a terrace.
    if (wallTag === 'stone' && !residentialClassicCue && (height == null || height >= 14)) {
      return classical('civic-classical', 0.62 + (listed ? 0.08 : 0), ['material:stone'],
        { wall: 'stone', roof: roofTag || 'parapet' });
    }
    if (classicMaterial === 'stucco' && (height == null || height <= 20) && !officeUse) {
      const georgianStucco = roofTag !== 'pitched';
      return classical(georgianStucco ? 'georgian' : 'victorian', 0.56 + (listed ? 0.04 : 0), ['material:stucco'],
        { wall: wallTag || 'stucco', roof: roofTag || (georgianStucco ? 'parapet' : 'pitched') });
    }
    if (classicMaterial === 'brick' && height != null && height <= 20 && !officeUse && !retailUse && !industrial) {
      return classical('victorian', 0.56 + (listed ? 0.04 : 0), ['classic:low-brick'],
        { wall: 'brick', roof: roofTag || 'pitched' });
    }

    // 7e. Listed low-rise fallback: never promote a low listed building to a modern typology.
    if (listedLow) {
      const basis = ['rule:listed-low-prefers-classic'];
      if (wallTag === 'stucco' || colourHint === 'stucco') {
        return classical('georgian', 0.54, [...basis, 'material:stucco'], { wall: wallTag || 'stucco', roof: roofTag || 'parapet' });
      }
      if (wallTag === 'brick' || colourHint === 'brick') {
        return classical('victorian', 0.54, [...basis, 'material:brick'], { wall: wallTag || 'brick', roof: roofTag || 'pitched' });
      }
      // Unknown material on a low listed building: a modest terrace is the safer London default;
      // large/tall or explicitly stone/concrete/glass/metal listed buildings read as civic-classical.
      if (wallTag == null && !colourHint && !fpWide && (height == null || height < 18)) {
        return classical('victorian', 0.52, [...basis, 'rule:listed-low-default-terrace'], {
          wall: 'brick', roof: roofTag || 'pitched',
        });
      }
      const wall = wallTag === 'concrete' || wallTag === 'mixed' ? wallTag : 'stone';
      return classical('civic-classical', 0.52, basis, { wall, roof: roofTag || 'parapet' });
    }
    return null;
  }

  const classic = tryClassic();
  if (classic) return classic;

  // -------------------------------------------------------------------------
  // 8. Generic fallback: explicit, low confidence, always with a fallback basis entry.
  const wall = wallTag || colourHint || 'brick';
  const roof = roofTag || ((wall === 'glass' || wall === 'metal') ? 'flat' : 'unknown');
  const basis = [];
  if (height != null) basis.push('fallback:height');
  else if (fp) basis.push('fallback:footprint');
  else if (name) basis.push('fallback:name');
  else if (wallTag || roofTag || year != null || listed || styleLow || Object.keys(idx).length) basis.push('fallback:tags');
  else basis.push('fallback:sparse');
  if (wallTag) basis.push('material:' + wallTag);
  if (roofTag) basis.push('roof:' + roofTag);
  if (height != null) basis.push('height:' + fmtNum(height) + 'm');
  if (listed) basis.push('listed:' + listedGrade);

  const groundFloor = retailUse ? 'shop' : (officeUse || industrialTag ? 'service' : 'residential');
  const confidence = clampConf(
    0.22
    + (height != null ? 0.06 : 0)
    + (fp ? 0.03 : 0)
    + (year != null || wallTag || roofTag || listed ? 0.02 : 0),
    0.2, 0.4,
  );
  return make('generic', {
    wall, roof,
    facade: { bay: 'regular', ornament: 'low', groundFloor },
    confidence, basis,
  });
}

// Count classifications by typology id and wall material. Accepts classifyBuilding results
// or raw inputs (anything without a recognised `id` is classified first). All ids and wall
// values are present in the returned maps, including zero counts, in a stable order.
export function summarizeTypologies(list) {
  const byId = {};
  for (const id of TYPOLOGIES) byId[id] = 0;
  const byWall = {};
  for (const w of WALL_ORDER) byWall[w] = 0;
  let total = 0;

  if (Array.isArray(list)) {
    for (const item of list) {
      const r = item && typeof item === 'object' && TYPOLOGIES.includes(item.id) && WALLS.has(item.wall)
        ? item
        : classifyBuilding(item);
      byId[r.id] = (byId[r.id] || 0) + 1;
      byWall[r.wall] = (byWall[r.wall] || 0) + 1;
      total++;
    }
  }
  return { total, byId, byWall };
}
