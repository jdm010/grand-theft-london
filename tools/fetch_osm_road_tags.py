#!/usr/bin/env python3
"""Fetch real OpenStreetMap road attributes and join them to map.json road lines.

Usage:
    python3 tools/fetch_osm_road_tags.py [--map westminster/map.json] [--out westminster/layers/osm_road_tags.json]

The base map stores only line geometry + a class-derived width. This layer adds real lane counts, one-way
rules, speed limits, bus lanes/busways, cycle/sidewalk/surface tags and junction/roundabout flags so the
compiler/runtime can draw lane markings, red bus lanes and drive rules from data instead of guesses.

Overpass requests use 1500 m tiles (4x4) with a resumable cache. Ways are matched to map road lines by exact
rounded geometry first, then by endpoints/midpoint within a small tolerance. Data: (c) OpenStreetMap contributors, ODbL.
"""
import argparse
import datetime
import json
import math
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

MIRRORS = [
    'https://overpass.atownsend.org.uk/api/interpreter',
    'https://overpass.openstreetmap.fr/api/interpreter',
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
]
UA = 'grand-theft-london-data-builder/1.0 (OSM road tag layer; resumable tiled fetch)'
CACHE_DIR = None
PAD_M = 8.0
HIGHWAY_RE = '^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|service|pedestrian|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$'
KEEP = ('highway', 'name', 'lanes', 'lanes:forward', 'lanes:backward', 'oneway', 'maxspeed', 'busway', 'busway:left', 'busway:right',
        'bus:lanes', 'lanes:bus', 'lanes:psv', 'lanes:psv:forward', 'lanes:psv:backward', 'cycleway', 'cycleway:left', 'cycleway:right',
        'sidewalk', 'sidewalk:left', 'sidewalk:right', 'surface', 'junction', 'bridge', 'tunnel', 'access', 'width', 'lit')


class FetchError(RuntimeError):
    pass


def tile_query(bbox):
    return '[out:json][timeout:90];way["highway"~"%s"](%s);out geom tags;' % (HIGHWAY_RE, bbox)


def load_cache(path):
    if not path.exists():
        return None
    try:
        d = json.loads(path.read_text(encoding='utf-8'))
    except Exception:
        return None
    els = d.get('elements') if isinstance(d, dict) else None
    if not isinstance(els, list) or not els or 'remark' in d:
        return None
    return els


def save_cache(path, data):
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(data, separators=(',', ':'), ensure_ascii=False), encoding='utf-8')
    os.replace(tmp, path)


def fetch_tile(ql, cache_path, state, spacing, deadline):
    cached = load_cache(cache_path)
    if cached is not None:
        return cached
    attempts = 0
    while True:
        now = time.time()
        if now >= deadline:
            raise FetchError('deadline reached')
        host = min(MIRRORS, key=lambda m: state['cooldown'].get(m, 0.0))
        ready = max(state['next_request'], state['cooldown'].get(host, 0.0))
        if ready > deadline:
            raise FetchError('deadline reached while waiting for mirror cooldown')
        if now < ready:
            time.sleep(ready - now)
        attempts += 1
        state['next_request'] = time.time() + spacing
        short = host.split('/')[2]
        req = urllib.request.Request(host, data=urllib.parse.urlencode({'data': ql}).encode(), headers={'User-Agent': UA, 'Accept': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                raw = r.read()
            data = json.loads(raw)
            if not isinstance(data, dict) or not isinstance(data.get('elements'), list):
                raise ValueError('unexpected response shape')
            if data.get('remark') or not data['elements']:
                state['cooldown'][host] = time.time() + min(90, 20 + 8 * (attempts % 6))
                print('    %s empty/remark (%s), cooling down' % (short, str(data.get('remark', 'no elements'))[:70]), flush=True)
                time.sleep(min(2.0, max(0.0, deadline - time.time())))
                continue
            save_cache(cache_path, data)
            state['cooldown'].pop(host, None)
            print('    %s ok: %d ways (attempt %d)' % (short, len(data['elements']), attempts), flush=True)
            return data
        except urllib.error.HTTPError as e:
            wait = 25.0 + 10.0 * (attempts % 5) if e.code in (429, 504, 503, 502) else 15.0
            state['cooldown'][host] = time.time() + wait
            print('    %s HTTP %s, cooling %ds' % (short, e.code, round(wait)), flush=True)
        except Exception as e:
            wait = min(90.0, 12.0 + 8.0 * (attempts % 6))
            state['cooldown'][host] = time.time() + wait
            print('    %s error (%s), cooling %ds' % (short, str(e)[:70], round(wait)), flush=True)


def line_key(line):
    return tuple((int(round(x)), int(round(z))) for x, z in line)


def compact(tags):
    out = {}
    mapping = [('l', 'lanes'), ('lf', 'lanes:forward'), ('lb', 'lanes:backward'), ('ow', 'oneway'), ('ms', 'maxspeed'),
               ('bp', 'busway'), ('bpl', 'busway:left'), ('bpr', 'busway:right'), ('ba', 'bus:lanes'), ('bl', 'lanes:bus'),
               ('bL', 'lanes:psv'), ('blf', 'lanes:psv:forward'), ('blb', 'lanes:psv:backward')]
    for short, key in mapping:
        v = tags.get(key)
        if v is None:
            continue
        v = str(v).strip()
        if v and v.lower() not in ('no', 'none', 'false', '0'):
            out[short] = v[:80]
    # Normalise common booleans/counts so runtime code stays simple.
    for k in ('l', 'lf', 'lb', 'bl', 'bL', 'blf', 'blb'):
        if k in out:
            try:
                out[k] = max(1, min(8, int(float(out[k].split(';')[0].split()[0]))))
            except Exception:
                out.pop(k, None)
    if 'ow' in out:
        if out['ow'].lower() in ('yes', 'true', '1'):
            out['ow'] = 1
        elif out['ow'].lower() in ('-1', 'reverse'):
            out['ow'] = -1
        else:
            out.pop('ow', None)
    for k in ('ms', 'h', 'n'):
        if k in out:
            out[k] = out[k][:32]
    return out


def build(map_path, tile_m, spacing, max_seconds):
    m = json.load(open(map_path))
    lat0, lon0, half = m['c']['lat'], m['c']['lon'], m['c']['half']
    kx = 111320 * math.cos(math.radians(lat0))
    ky = 110540
    n = max(1, int(math.ceil(2 * half / tile_m)))
    step = 2 * half / n
    state = {'cooldown': {}, 'next_request': 0.0}
    deadline = time.time() + max_seconds
    ways = {}
    total = n * n
    for iz in range(n):
        for ix in range(n):
            x0, z0 = -half + ix * step, -half + iz * step
            x1, z1 = x0 + step, z0 + step
            s, west = lat0 - (z1 + PAD_M) / ky, lon0 + (x0 - PAD_M) / kx
            north, e = lat0 - (z0 - PAD_M) / ky, lon0 + (x1 + PAD_M) / kx
            bb = '%.6f,%.6f,%.6f,%.6f' % (s, west, north, e)
            cache = Path(CACHE_DIR) / ('roads-%d-%dx%d-%d-%d.json' % (int(round(tile_m)), n, n, ix, iz)) if CACHE_DIR else None
            t0 = time.time()
            was_cached = bool(cache and load_cache(cache) is not None)
            try:
                d = fetch_tile(tile_query(bb), cache, state, spacing, deadline) if cache else fetch_tile(tile_query(bb), Path('/nonexistent'), state, spacing, deadline)
            except FetchError as e:
                raise FetchError('tile %d/%d could not be fetched: %s' % (iz * n + ix + 1, total, e)) from None
            els = d.get('elements', [])
            new = 0
            for el in els:
                if el.get('type') != 'way' or 'geometry' not in el:
                    continue
                wid = el['id']
                if wid in ways:
                    continue
                tags = el.get('tags') or {}
                if 'highway' not in tags:
                    continue
                line = [(int(round((g['lon'] - lon0) * kx)), int(round(-(g['lat'] - lat0) * ky))) for g in el['geometry']]
                if len(line) < 2 or not any(abs(x) <= half + 60 and abs(z) <= half + 60 for x, z in line):
                    continue
                ct = compact(tags)
                if not ct:
                    continue
                ways[wid] = {'id': wid, 'line': line, 'tags': ct}
                new += 1
            print('  tile %d/%d (%s): %d elements, +%d road ways (%.1fs)' % (iz * n + ix + 1, total, 'cached' if was_cached else 'fetched', len(els), new, time.time() - t0), flush=True)

    # Match OSM ways to map.r lines: exact rounded coordinate sequence (both directions) first, then geometric fallback.
    map_roads = m.get('r', [])
    exact = {}
    for i, row in enumerate(map_roads):
        line = row[0]
        key = line_key(line)
        exact.setdefault(key, []).append(i)
        exact.setdefault(tuple(reversed(key)), []).append(i)
    # endpoint/midpoint grid for clipped or slightly edited lines
    grid = {}
    for i, row in enumerate(map_roads):
        line = row[0]
        if len(line) < 2:
            continue
        mx = sum(p[0] for p in line) / len(line)
        mz = sum(p[1] for p in line) / len(line)
        grid.setdefault((int(math.floor(mx / 40)), int(math.floor(mz / 40))), []).append((i, line[0], line[-1], mx, mz))
    records = {}
    matched = 0
    fallback = 0
    for wid, w in sorted(ways.items()):
        line = w['line']
        tags = w['tags']
        # Only keep roads with attributes beyond the base highway/name fields, but include class/name on joined records too.
        extra = any(k not in ('lf', 'lb') for k in tags) or len(tags) >= 2
        if not extra:
            continue
        hits = exact.get(line_key(line))
        idx = hits[0] if hits else None
        if idx is None:
            pts = [(x, z) for x, z in line if abs(x) <= half + 60 and abs(z) <= half + 60]
            if len(pts) < 2:
                continue
            a, b = pts[0], pts[-1]
            mx = sum(p[0] for p in pts) / len(pts); mz = sum(p[1] for p in pts) / len(pts)
            best = None
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    for i, p0, p1, cmx, cmz in grid.get((int(math.floor(mx / 40)) + di, int(math.floor(mz / 40)) + dj), ()):
                        d = math.hypot(cmx - mx, cmz - mz)
                        de = min(math.hypot(p0[0] - a[0], p0[1] - a[1]) + math.hypot(p1[0] - b[0], p1[1] - b[1]),
                                 math.hypot(p0[0] - b[0], p0[1] - b[1]) + math.hypot(p1[0] - a[0], p1[1] - a[1]))
                        if d <= 60 and de <= 90 and (best is None or d + de < best[0]):
                            best = (d + de, i)
            if best:
                idx = best[1]
                fallback += 1
        if idx is None:
            continue
        # Merge tags if multiple OSM ways joined the same map line (rare); first joined record wins.
        if str(idx) not in records:
            records[str(idx)] = tags
        matched += 1
    stat_keys = ('l', 'lf', 'lb', 'ow', 'ms', 'bp', 'ba', 'bl', 'bL')
    counts = {k: sum(1 for r in records.values() if k in r) for k in stat_keys}
    return {
        'format': 'gtl-layers/osm-road-tags/1', 'version': 1,
        'source': 'OpenStreetMap via Overpass API', 'attribution': '(c) OpenStreetMap contributors, ODbL',
        'fetched': datetime.date.today().isoformat(),
        'map': {'lat': lat0, 'lon': lon0, 'half': half},
        'stats': {'fetched_ways': len(ways), 'records': len(records), 'matched': matched, 'fallback': fallback, 'tags': counts},
        'roads': records,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--map', default='westminster/map.json')
    ap.add_argument('--out', default='westminster/layers/osm_road_tags.json')
    ap.add_argument('--tile', type=float, default=1500.0)
    ap.add_argument('--spacing', type=float, default=3.5)
    ap.add_argument('--max-seconds', type=float, default=1200.0)
    ap.add_argument('--cache', default='westminster/layers/.cache-osmroads')
    args = ap.parse_args(argv)
    global CACHE_DIR
    CACHE_DIR = args.cache
    if CACHE_DIR:
        os.makedirs(CACHE_DIR, exist_ok=True)
    try:
        data = build(args.map, args.tile, args.spacing, args.max_seconds)
    except FetchError as e:
        print('failed: %s (no output written; cached tiles kept in %s)' % (e, CACHE_DIR), flush=True)
        return 1
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    tmp = args.out + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, separators=(',', ':'), ensure_ascii=False)
        fh.write('\n')
    os.replace(tmp, args.out)
    s = data['stats']
    print('wrote %d road records (%d matched, %d fallback) to %s (%.1f KB)' % (s['records'], s['matched'], s['fallback'], args.out, os.path.getsize(args.out) / 1e3))
    print('tag counts:', s['tags'])
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
