// Runtime decoder for the compiled London tile format (gtl-tiles/1). See tools/compile_london.py for
// the binary layout and PLAN.md for how tiles replace the monolithic world load.
// The decoder is deliberately free of three.js and DOM dependencies so it can be tested in Node and
// reused by workers, the renderer, navigation and audio.

export const TILE_FORMAT = 'gtl-tiles/1';
export const TILE_MAGIC = 'LTL1';
const HEADER_SIZE = 24;
const SECTION_SIZE = 16;
const FLAGS_GZIP = 1;
const SECTION_NAMES = ['meta', 'buildings', 'roads', 'trees', 'places', 'props', 'terrain', 'landscape'];
const SECTION_ENCODINGS = { 0: 'json', 1: 'gzip' };

export function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('tile data must be an ArrayBuffer or typed array');
}

export function parseTileHeader(input) {
  const bytes = toBytes(input);
  if (bytes.byteLength < HEADER_SIZE) throw new Error('tile truncated: missing header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== TILE_MAGIC) throw new Error('not a London tile: bad magic ' + JSON.stringify(magic));
  const version = view.getUint16(4, true);
  if (version !== 1) throw new Error('unsupported London tile version ' + version);
  const flags = view.getUint16(6, true);
  const count = view.getUint16(8, true);
  if (HEADER_SIZE + count * SECTION_SIZE > bytes.byteLength) throw new Error('tile truncated: section table');
  const sections = [];
  for (let i = 0; i < count; i++) {
    const at = HEADER_SIZE + i * SECTION_SIZE;
    const type = view.getUint16(at, true);
    const encoding = view.getUint16(at + 2, true);
    const offset = view.getUint32(at + 4, true);
    const byteLength = view.getUint32(at + 8, true);
    const rawLength = view.getUint32(at + 12, true);
    if (offset + byteLength > bytes.byteLength) throw new Error('tile truncated: section ' + i + ' out of range');
    sections.push({ type, name: SECTION_NAMES[type] || ('unknown-' + type), encoding, encodingName: SECTION_ENCODINGS[encoding] || 'unknown', offset, byteLength, rawLength });
  }
  return {
    format: TILE_FORMAT, version, flags, compressed: !!(flags & FLAGS_GZIP),
    originX: view.getFloat32(12, true), originZ: view.getFloat32(16, true), size: view.getFloat32(20, true),
    sections,
  };
}

async function gunzip(bytes) {
  if (typeof DecompressionStream === 'undefined' || typeof Blob === 'undefined' || typeof Response === 'undefined') {
    throw new Error('gzip tile sections need DecompressionStream; pass a decompress function in this environment');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function decodeJson(bytes, encoding, decompress) {
  let raw = bytes;
  if (encoding === 1) {
    raw = decompress ? await decompress(bytes, 'gzip') : await gunzip(bytes);
    raw = toBytes(raw);
  } else if (encoding !== 0) {
    throw new Error('unsupported tile section encoding ' + encoding);
  }
  return JSON.parse(new TextDecoder().decode(raw));
}

// Parse one .ltl file into semantic layers. Coordinates are tile-local metres; use tileToWorld().
export async function parseTile(input, { decompress = null } = {}) {
  const bytes = toBytes(input);
  const header = parseTileHeader(bytes);
  const out = {
    format: TILE_FORMAT, version: header.version, header,
    ix: null, iz: null, x0: header.originX, z0: header.originZ, size: header.size,
    meta: null, buildings: [], roads: [], trees: [], places: { shops: [], landmarks: [] },
    props: {}, landscape: { water: [], green: [] }, terrain: null, sections: header.sections,
  };
  for (const sec of header.sections) {
    const payload = bytes.subarray(sec.offset, sec.offset + sec.byteLength);
    const value = await decodeJson(payload, sec.encoding, decompress);
    switch (sec.name) {
      case 'meta': out.meta = value; out.ix = value.ix; out.iz = value.iz; break;
      case 'buildings': out.buildings = value; break;
      case 'roads': out.roads = value; break;
      case 'trees': out.trees = value; break;
      case 'places': out.places = value; break;
      case 'props': out.props = value; break;
      case 'terrain': out.terrain = value; break;
      case 'landscape': out.landscape = value; break;
      default: break;
    }
  }
  return out;
}

// Fetch and decode a tile. `fetchImpl` and `decompress` are injectable for tests/workers.
export async function loadTile(url, { fetchImpl = fetch, decompress = null } = {}) {
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error('tile ' + url + ' returned ' + res.status);
  return parseTile(await res.arrayBuffer(), { decompress });
}

// manifest.tiles is a flat nx*ny row-major list (iz outer, ix inner); fall back to scanning if needed.
export function tileAt(manifest, x, z) {
  if (!manifest || manifest.format !== TILE_FORMAT) throw new Error('not a ' + TILE_FORMAT + ' manifest');
  const g = manifest.grid, size = manifest.tileSize;
  const ix = Math.max(0, Math.min(g.nx - 1, Math.floor((x - g.x0) / size)));
  const iz = Math.max(0, Math.min(g.nz - 1, Math.floor((z - g.z0) / size)));
  const direct = manifest.tiles[iz * g.nx + ix];
  if (direct && direct.ix === ix && direct.iz === iz) return direct;
  return manifest.tiles.find(t => t.ix === ix && t.iz === iz) || null;
}

export function tileToWorld(tile, localX, localZ) {
  return [tile.x0 + localX, tile.z0 + localZ];
}
