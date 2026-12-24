#!/usr/bin/env python3
"""Compile the legacy map.json into the first-generation London tile format (gtl-tiles/1).

Usage:
    python3 tools/compile_london.py westminster/map.json westminster/tiles [--tile-size 300]

Input is the flat, index-keyed map produced by the fetch_* / lidar_* / terrain scripts. Output is a
manifest plus one self-contained binary tile per grid cell. Every tile carries all semantic layers
that touch it (buildings with their parts and tags, road pieces, landscape, trees, places, street
furniture and a terrain patch), so no tile depends on index-keyed side tables in the map.

This is the seam for the larger programme in PLAN.md: later compiler passes add richer authoritative
layers and precompiled render LODs, while the tile contract and runtime loader stay stable.

Tile file layout (little endian):
    0..3    magic "LTL1"
    4..5    u16 version (1)
    6..7    u16 flags (bit 0: sections are gzip-compressed)
    8..9    u16 section count
    10..11  u16 reserved
    12..15  f32 tile origin x (world metres)
    16..19  f32 tile origin z (world metres)
    20..23  f32 tile size (metres)
    then sectionCount x 16-byte entries:
        u16 type, u16 encoding (1 = gzip JSON), u32 offset, u32 byteLength, u32 rawLength
    Section payloads follow immediately, in table order.

Coordinates inside a tile are tile-local metres (world x/z minus origin) so geometry is small and
tile records are independent. World metadata lives in the manifest.

Map data: (c) OpenStreetMap contributors, ODbL; EA LiDAR and GLA trees, OGL v3.
"""
import argparse
import base64
import gzip
import hashlib
import json
import math
import os
import re
import struct
import sys
import time

FORMAT = 'gtl-tiles/1'
SPINE_FORMAT = 'gtl-spine/1'
VERSION = 1
MAGIC = b'LTL1'
FLAGS_GZIP = 1
BASE_Y = 4.6
SECTION_TYPES = {
    'meta': 0,
    'buildings': 1,
    'roads': 2,
    'trees': 3,
    'places': 4,
    'props': 5,
    'terrain': 6,
    'landscape': 7,
}
HEADER_FMT = '<4sHHHHfff'
SECTION_FMT = '<HHIII'
HEADER_SIZE = struct.calcsize(HEADER_FMT)
SECTION_SIZE = struct.calcsize(SECTION_FMT)

GOTHIC_RE = re.compile(r'Palace of Westminster|Westminster Abbey|Houses of Parliament|Victoria Tower|Westminster Hall|St\.? Stephen|St Margaret')
CIVIC_RE = re.compile(r'Cathedral|Church|Abbey|Chapel|Museum|Gallery|Palace|Royal Courts|Station|Library|Theatre|Banqueting House')
USE_RULES = [
    ('place_of_worship', re.compile(r'Church|Cathedral|Abbey|Chapel|Synagogue|Mosque|Temple')),
    ('museum', re.compile(r'Museum|Gallery')),
    ('theatre', re.compile(r'Theatre|Opera House|Concert Hall')),
    ('education', re.compile(r'School|College|University|Library')),
    ('healthcare', re.compile(r'Hospital|Clinic')),
    ('hotel', re.compile(r'Hotel')),
    ('transport', re.compile(r'Station|Bus Garage|Pier')),
]


def area(poly):
    a = 0.0
    for i, (x0, z0) in enumerate(poly):
        x1, z1 = poly[(i + 1) % len(poly)]
        a += x0 * z1 - z0 * x1
    return abs(a) * 0.5


def centroid(poly):
    return (sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly))


def bbox(poly):
    xs = [p[0] for p in poly]
    zs = [p[1] for p in poly]
    return min(xs), min(zs), max(xs), max(zs)


def r2(v):
    return round(float(v), 2)


def classify_use(name):
    for kind, rx in USE_RULES:
        if rx.search(name or ''):
            return kind
    return 'unknown'


def style_hint(name, height, tags, bb):
    if GOTHIC_RE.search(name or '') or (bb[0] > 345 and bb[2] < 500 and bb[1] > 45 and bb[3] < 360):
        return 'gothic'
    material = str((tags or {}).get('m', '')).lower()
    if (height >= 40 or material in ('glass', 'metal', 'steel')) and not CIVIC_RE.search(name or ''):
        return 'modern'
    return 'classic'


class Tile:
    def __init__(self, ix, iz, x0, z0, size):
        self.ix, self.iz, self.x0, self.z0, self.size = ix, iz, x0, z0, size
        self.buildings = []
        self.roads = []
        self.trees = []
        self.shops = []
        self.landmarks = []
        self.props = {}        # layer -> list of [x,z] or list of [[x,z],...]
        self.water = []
        self.green = []

    def local(self, x, z):
        return [r2(x - self.x0), r2(z - self.z0)]

    def local_poly(self, poly):
        return [self.local(x, z) for x, z in poly]


class Compiler:
    def __init__(self, map_path, out_dir, tile_size=300.0):
        self.map_path = map_path
        self.out_dir = out_dir
        self.tile_size = float(tile_size)
        with open(map_path, 'rb') as fh:
            self.source_bytes = fh.read()
        self.m = json.loads(self.source_bytes)
        c = self.m['c']
        self.lat, self.lon, self.half = c['lat'], c['lon'], c['half']
        self.nx = int(math.ceil(2 * self.half / self.tile_size))
        self.nz = self.nx
        self.x0 = -self.half
        self.z0 = -self.half
        self.tiles = {}
        for iz in range(self.nz):
            for ix in range(self.nx):
                self.tiles[(ix, iz)] = Tile(ix, iz, self.x0 + ix * self.tile_size, self.z0 + iz * self.tile_size, self.tile_size)
        self.counts = {k: 0 for k in ['buildings', 'roads', 'tunnels', 'trees', 'shops', 'landmarks', 'props', 'water', 'green', 'terrainCells']}
        self.skipped = {'zeroLengthRoads': 0, 'emptyRoadNames': 0, 'emptyBridgeDecks': 0}

    @staticmethod
    def line_length(line):
        return sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(line, line[1:]))

    # ---------- tile grid helpers
    def index_of(self, x, z):
        ix = int(math.floor((x - self.x0) / self.tile_size))
        iz = int(math.floor((z - self.z0) / self.tile_size))
        return max(0, min(self.nx - 1, ix)), max(0, min(self.nz - 1, iz))

    def tile_at(self, x, z):
        return self.tiles[self.index_of(x, z)]

    def split_polyline(self, line):
        """Split a world-space polyline at tile boundaries. Returns {(ix,iz): [local piece, ...]}."""
        out = {}
        ts_grid_x = [self.x0 + k * self.tile_size for k in range(1, self.nx)]
        ts_grid_z = [self.z0 + k * self.tile_size for k in range(1, self.nz)]
        for a, b in zip(line, line[1:]):
            ax, az = a[0], a[1]
            bx, bz = b[0], b[1]
            dx, dz = bx - ax, bz - az
            if abs(dx) < 1e-9 and abs(dz) < 1e-9:
                continue
            ts = [0.0, 1.0]
            if abs(dx) > 1e-9:
                lo, hi = (ax, bx) if ax < bx else (bx, ax)
                for gx in ts_grid_x:
                    if lo < gx < hi:
                        ts.append((gx - ax) / dx)
            if abs(dz) > 1e-9:
                lo, hi = (az, bz) if az < bz else (bz, az)
                for gz in ts_grid_z:
                    if lo < gz < hi:
                        ts.append((gz - az) / dz)
            ts = sorted(set(round(t, 9) for t in ts if 0.0 <= t <= 1.0))
            for t0, t1 in zip(ts, ts[1:]):
                if t1 - t0 < 1e-9:
                    continue
                p0 = (ax + dx * t0, az + dz * t0)
                p1 = (ax + dx * t1, az + dz * t1)
                mx, mz = (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2
                key = self.index_of(mx, mz)
                tile = self.tiles[key]
                pieces = out.setdefault(key, [])
                q0, q1 = tile.local(*p0), tile.local(*p1)
                if pieces and pieces[-1][-1] == q0:
                    if pieces[-1][-1] != q1:
                        pieces[-1].append(q1)
                else:
                    pieces.append([q0, q1])
        return out

    # ---------- compilers per layer
    def compile_buildings(self):
        bp = {e[0]: e for e in self.m.get('bp', [])}
        bt = self.m.get('bt', {})
        lb = {e[0]: e for e in self.m.get('lb', [])}
        for i, b in enumerate(self.m['b']):
            poly, height = b[0], float(b[1])
            name = b[2] if len(b) > 2 and b[2] else ''
            cx, cz = centroid(poly)
            tile = self.tile_at(cx, cz)
            bb_w = bbox(poly)
            tags = bt.get(str(i)) or {}
            part_e = bp.get(i)
            lidar_e = lb.get(i)
            rec = {
                'id': 'b:%d' % i,
                'sourceIndex': i,
                'footprint': tile.local_poly(poly),
                'height': r2(height),
                'name': name,
                'areaM2': round(area(poly), 1),
            }
            if tags:
                rec['tags'] = {k2: tags[k] for k, k2 in (('c', 'colour'), ('m', 'material'), ('rs', 'roofShape'), ('rc', 'roofColour'), ('l', 'levels')) if k in tags}
            if part_e:
                rec['partsWhole'] = bool(part_e[1])
                rec['parts'] = [[tile.local_poly(q[0]), r2(q[1]), r2(q[2]), r2(q[3]), q[4], q[5], q[6], q[7]] for q in part_e[2]]
            if lidar_e:
                rec['lidar'] = {'top': r2(lidar_e[1]), 'tiers': [[tile.local_poly(q[0]), r2(q[1]), r2(q[2])] for q in lidar_e[2]]}
            bb_local = [r2(bb_w[0] - tile.x0), r2(bb_w[1] - tile.z0), r2(bb_w[2] - tile.x0), r2(bb_w[3] - tile.z0)]
            rec['centroid'] = tile.local(cx, cz)
            rec['bbox'] = bb_local
            rec['storeys'] = max(1, int(round(height / 3.4)))
            rec['useHint'] = classify_use(name)
            rec['styleHint'] = style_hint(name, height, tags, bb_w)
            tile.buildings.append(rec)
            self.counts['buildings'] += 1
            if part_e:
                self.counts.setdefault('buildingParts', 0)
                self.counts['buildingParts'] += len(part_e[2])

    def compile_roads(self):
        # flat road pieces are kept per tile, with source index so a runtime can re-stitch a whole way
        rn = self.m.get('rn', {})
        ow = self.m.get('ow', {})
        br = self.m.get('br', {})
        for i, road in enumerate(self.m.get('r', [])):
            line, width = road[0], float(road[1])
            key = str(i)
            if len(line) < 2 or self.line_length(line) < 1e-6:
                self.skipped['zeroLengthRoads'] += 1
                if rn.get(key): self.skipped['emptyRoadNames'] += 1
                if key in br: self.skipped['emptyBridgeDecks'] += 1
                continue
            meta = {'width': r2(width)}
            if rn.get(key):
                meta['name'] = rn[key]
            if ow.get(key):
                meta['oneWay'] = int(ow[key])
            if key in br:
                meta['isBridge'] = True
            for (ix, iz), pieces in self.split_polyline(line).items():
                tile = self.tiles[(ix, iz)]
                deck = None
                if key in br:
                    deck = [[r2(x - tile.x0), r2(z - tile.z0), r2(y)] for x, z, y in br[key]]
                for line_local in pieces:
                    rec = {'id': 'r:%d' % i, 'sourceIndex': i, 'line': line_local, **meta}
                    if deck:
                        rec['bridgeDeck'] = deck
                    tile.roads.append(rec)
            self.counts['roads'] += 1
        for i, tun in enumerate(self.m.get('rt', [])):
            line, width = tun[0], float(tun[1])
            name = tun[2] if len(tun) > 2 else ''
            kind = tun[3] if len(tun) > 3 else 'yes'
            layer = tun[4] if len(tun) > 4 else None
            if len(line) < 2 or self.line_length(line) < 1e-6:
                self.skipped['zeroLengthRoads'] += 1
                continue
            for (ix, iz), pieces in self.split_polyline(line).items():
                tile = self.tiles[(ix, iz)]
                for line_local in pieces:
                    tile.roads.append({'id': 't:%d' % i, 'sourceIndex': i, 'line': line_local, 'width': r2(width), 'name': name, 'tunnel': {'kind': kind, 'layer': layer}})
            self.counts['tunnels'] += 1

    def compile_trees(self):
        for t in self.m.get('t', []):
            x, z = t[0], t[1]
            tile = self.tile_at(x, z)
            # [localX, localZ, height, kind, recorded]
            tile.trees.append([r2(x - tile.x0), r2(z - tile.z0), r2(t[2]), int(t[3]), 1 if len(t) > 4 and t[4] else 0])
            self.counts['trees'] += 1

    def compile_places(self):
        for s in self.m.get('sh', []):
            tile = self.tile_at(s[0], s[1])
            tile.shops.append([r2(s[0] - tile.x0), r2(s[1] - tile.z0), s[2], s[3]])
            self.counts['shops'] += 1
        for p in self.m.get('pts', []):
            name, x, z = p[0], p[1], p[2]
            tile = self.tile_at(x, z)
            tile.landmarks.append([r2(x - tile.x0), r2(z - tile.z0), name, p[3] if len(p) > 3 else ''])
            self.counts['landmarks'] += 1

    def compile_props(self):
        x = self.m.get('x', {})
        point_layers = ['lamp', 'signal', 'bus', 'bench', 'bin', 'bollard']
        line_layers = ['fence', 'wall', 'hedge', 'steps']
        for layer in point_layers:
            for q in x.get(layer, []):
                tile = self.tile_at(q[0], q[1])
                tile.props.setdefault(layer, []).append(tile.local(q[0], q[1]))
                self.counts['props'] += 1
        for layer in line_layers:
            for line in x.get(layer, []):
                if len(line) < 2:
                    continue
                for key, pieces in self.split_polyline(line).items():
                    tile = self.tiles[key]
                    tile.props.setdefault(layer, []).extend(pieces)
                    self.counts['props'] += 1

    def compile_landscape(self):
        wl = self.m.get('wl', [])
        tidal = set(self.m.get('wr', []))
        for i, poly in enumerate(self.m.get('w', [])):
            self.clip_polygon_into_tiles(poly, lambda tile, lp, i=i: tile.water.append({'id': 'w:%d' % i, 'poly': lp, 'level': wl[i] if i < len(wl) else None, 'tidal': i in tidal}))
        for i, poly in enumerate(self.m.get('g', [])):
            self.clip_polygon_into_tiles(poly, lambda tile, lp, i=i: tile.green.append({'poly': lp}))
        self.counts['water'] = len(self.m.get('w', []))
        self.counts['green'] = len(self.m.get('g', []))

    def clip_polygon_into_tiles(self, poly, emit):
        """Sutherland-Hodgman clip a world polygon to every tile it overlaps."""
        if len(poly) < 3:
            return
        bx0, bz0, bx1, bz1 = bbox(poly)
        ix0, iz0 = self.index_of(bx0, bz0)
        ix1, iz1 = self.index_of(bx1, bz1)
        for iz in range(iz0, iz1 + 1):
            for ix in range(ix0, ix1 + 1):
                tile = self.tiles[(ix, iz)]
                x0, z0, x1, z1 = tile.x0, tile.z0, tile.x0 + tile.size, tile.z0 + tile.size

                def clip_edge(pts, inside, intersect):
                    out = []
                    if not pts:
                        return out
                    prev = pts[-1]
                    for cur in pts:
                        ci, pi = inside(cur), inside(prev)
                        if ci:
                            if not pi:
                                out.append(intersect(prev, cur))
                            out.append(cur)
                        elif pi:
                            out.append(intersect(prev, cur))
                        prev = cur
                    return out

                def isect_x(v):
                    return lambda a, b: (v, a[1] + (b[1] - a[1]) * (v - a[0]) / (b[0] - a[0]))

                def isect_z(v):
                    return lambda a, b: (a[0] + (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]), v)

                pts = [(float(p[0]), float(p[1])) for p in poly]
                for inside, inter in [
                    (lambda p: p[0] >= x0, isect_x(x0)),
                    (lambda p: p[0] <= x1, isect_x(x1)),
                    (lambda p: p[1] >= z0, isect_z(z0)),
                    (lambda p: p[1] <= z1, isect_z(z1)),
                ]:
                    pts = clip_edge(pts, inside, inter)
                    if not pts:
                        break
                # drop duplicate closing/adjacent points and degenerate slivers
                clean = []
                for p in pts:
                    if not clean or abs(p[0] - clean[-1][0]) > 1e-6 or abs(p[1] - clean[-1][1]) > 1e-6:
                        clean.append(p)
                if len(clean) > 2 and abs(clean[0][0] - clean[-1][0]) < 1e-6 and abs(clean[0][1] - clean[-1][1]) < 1e-6:
                    clean.pop()
                if len(clean) >= 3 and area(clean) > 0.5:
                    emit(tile, tile.local_poly(clean))

    def compile_terrain(self):
        hg = self.m['hg']
        x0, step, n = hg['x0'], hg['step'], hg['n']
        raw = base64.b64decode(hg['b'])
        vals = struct.unpack('<%dh' % (len(raw) // 2), raw)
        for tile in self.tiles.values():
            x1, z1 = tile.x0 + tile.size, tile.z0 + tile.size
            i0 = max(0, int(math.floor((tile.x0 - x0) / step)) - 1)
            i1 = min(n - 1, int(math.ceil((x1 - x0) / step)) + 1)
            j0 = max(0, int(math.floor((tile.z0 - x0) / step)) - 1)
            j1 = min(n - 1, int(math.ceil((z1 - x0) / step)) + 1)
            data = [vals[j * n + i] for j in range(j0, j1 + 1) for i in range(i0, i1 + 1)]
            tile.terrain = {
                'x0': r2(x0 + i0 * step), 'z0': r2(x0 + j0 * step), 'step': step,
                'nx': i1 - i0 + 1, 'nz': j1 - j0 + 1, 'baseY': BASE_Y, 'data': data,
            }
            self.counts['terrainCells'] += len(data)

    # ---------- serialisation
    def tile_sections(self, tile):
        return {
            'meta': {'ix': tile.ix, 'iz': tile.iz, 'x0': tile.x0, 'z0': tile.z0, 'size': tile.size, 'sources': ['map.json']},
            'buildings': tile.buildings,
            'roads': tile.roads,
            'trees': tile.trees,
            'places': {'shops': tile.shops, 'landmarks': tile.landmarks},
            'props': tile.props,
            'landscape': {'water': tile.water, 'green': tile.green},
            'terrain': tile.terrain,
        }

    def pack_tile(self, tile):
        section_names = ['meta', 'buildings', 'roads', 'trees', 'places', 'props', 'landscape', 'terrain']
        payloads = self.tile_sections(tile)
        parts = []
        table = []
        offset = HEADER_SIZE + SECTION_SIZE * len(section_names)
        for name in section_names:
            raw = json.dumps(payloads[name], separators=(',', ':'), ensure_ascii=False).encode('utf-8')
            packed = gzip.compress(raw, compresslevel=6, mtime=0)
            table.append(struct.pack(SECTION_FMT, SECTION_TYPES[name], FLAGS_GZIP, offset, len(packed), len(raw)))
            parts.append(packed)
            offset += len(packed)
        head = struct.pack(HEADER_FMT, MAGIC, VERSION, FLAGS_GZIP, len(section_names), 0, float(tile.x0), float(tile.z0), float(tile.size))
        return head + b''.join(table) + b''.join(parts)

    def build_spine(self):
        """The small(ish) global truth that the legacy runtime and non-render systems need up front.

        Roads, landscape, furniture and terrain stay global while the runtime migrates; buildings, trees,
        places and render payloads increasingly live in tiles. Keeping this explicit makes the split visible
        instead of hiding it inside an adapter.
        """
        m = self.m
        return {
            'format': SPINE_FORMAT, 'version': VERSION,
            'world': {'lat': self.lat, 'lon': self.lon, 'half': self.half, 'baseY': BASE_Y, 'tideY': m.get('th')},
            'th': m.get('th'),
            'roads': {
                'r': m.get('r', []), 'rn': m.get('rn', {}), 'ow': m.get('ow', {}), 'br': m.get('br', {}),
                'rt': m.get('rt', []), 'bw': m.get('bw', []), 'rb': m.get('rb', []),
            },
            'landscape': {'w': m.get('w', []), 'wl': m.get('wl', []), 'wr': m.get('wr', []), 'g': m.get('g', []), 'rl': m.get('rl', [])},
            'props': m.get('x', {}),
            'places': {'pts': m.get('pts', []), 'ph': m.get('ph', [])},
        }

    def run(self):
        t0 = time.time()
        self.compile_buildings()
        self.compile_roads()
        self.compile_trees()
        self.compile_places()
        self.compile_props()
        self.compile_landscape()
        self.compile_terrain()
        os.makedirs(self.out_dir, exist_ok=True)
        for f in os.listdir(self.out_dir):
            if f.startswith('tile-') and f.endswith('.ltl'):
                os.remove(os.path.join(self.out_dir, f))
        spine_bytes = json.dumps(self.build_spine(), separators=(',', ':'), ensure_ascii=False).encode('utf-8')
        with open(os.path.join(self.out_dir, 'spine.json'), 'wb') as fh:
            fh.write(spine_bytes)
        manifest_tiles = []
        total_bytes = 0
        for iz in range(self.nz):
            for ix in range(self.nx):
                tile = self.tiles[(ix, iz)]
                blob = self.pack_tile(tile)
                rel = 'tile-%02d-%02d.ltl' % (ix, iz)
                with open(os.path.join(self.out_dir, rel), 'wb') as fh:
                    fh.write(blob)
                total_bytes += len(blob)
                manifest_tiles.append({
                    'id': '%d,%d' % (ix, iz), 'ix': ix, 'iz': iz,
                    'x0': tile.x0, 'z0': tile.z0, 'size': tile.size,
                    'file': rel, 'bytes': len(blob), 'sha256': hashlib.sha256(blob).hexdigest(),
                    'counts': {
                        'buildings': len(tile.buildings), 'roads': len(tile.roads), 'trees': len(tile.trees),
                        'shops': len(tile.shops), 'landmarks': len(tile.landmarks),
                        'water': len(tile.water), 'green': len(tile.green),
                        'props': sum(len(v) for v in tile.props.values()),
                    },
                })
        manifest = {
            'format': FORMAT, 'version': VERSION, 'generator': 'tools/compile_london.py',
            'crs': 'local metres; x east, z south, y up', 'origin': {'lat': self.lat, 'lon': self.lon},
            'half': self.half, 'tileSize': self.tile_size, 'grid': {'nx': self.nx, 'nz': self.nz, 'x0': self.x0, 'z0': self.z0},
            'baseY': BASE_Y, 'tideY': self.m.get('th'), 'tileCount': len(manifest_tiles), 'totalBytes': total_bytes,
            # legacy terrain grid metadata: the runtime rebuilds the full grid from tile patches (spine no longer carries it)
            'terrain': {'x0': self.m['hg']['x0'], 'step': self.m['hg']['step'], 'n': self.m['hg']['n']},
            'spine': {'file': 'spine.json', 'bytes': len(spine_bytes), 'sha256': hashlib.sha256(spine_bytes).hexdigest()},
            'source': {'file': os.path.basename(self.map_path), 'bytes': len(self.source_bytes), 'sha256': hashlib.sha256(self.source_bytes).hexdigest()},
            'attribution': ['(c) OpenStreetMap contributors, ODbL', 'Environment Agency LiDAR, OGL v3', 'GLA/GiGL trees, OGL v3'],
            'counts': self.counts, 'skipped': self.skipped, 'tiles': manifest_tiles,
        }
        with open(os.path.join(self.out_dir, 'manifest.json'), 'w') as fh:
            json.dump(manifest, fh, separators=(',', ':'))
        print('compiled %d tiles (%d buildings, %d roads, %d tunnels, %d trees, %d places, %d prop pieces, %d water, %d green) in %.2fs' % (
            len(manifest_tiles), self.counts['buildings'], self.counts['roads'], self.counts['tunnels'], self.counts['trees'],
            self.counts['shops'] + self.counts['landmarks'], self.counts['props'], self.counts['water'], self.counts['green'], time.time() - t0))
        print('output %s: %d tiles + spine.json,%.1f MB tiles + %.1f MB spine' % (self.out_dir, len(manifest_tiles), total_bytes / 1e6, len(spine_bytes) / 1e6))
        print('manifest %s (%.1f KB)' % (os.path.join(self.out_dir, 'manifest.json'), os.path.getsize(os.path.join(self.out_dir, 'manifest.json')) / 1e3))
        return manifest


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('map', help='path to map.json')
    ap.add_argument('out', help='output directory for manifest.json and tile-*.ltl')
    ap.add_argument('--tile-size', type=float, default=300.0, help='tile edge in metres (default 300)')
    args = ap.parse_args(argv)
    if args.tile_size <= 0:
        ap.error('--tile-size must be positive')
    Compiler(args.map, args.out, args.tile_size).run()


if __name__ == '__main__':
    main()
