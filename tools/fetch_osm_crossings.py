#!/usr/bin/env python3
"""Fetch mapped pedestrian crossings for the game map.

Usage:
    python3 tools/fetch_osm_crossings.py [--map westminster/map.json] [--out westminster/layers/osm_crossings.json]

Queries OSM crossing nodes/ways in 1500 m tiles (4x4, resumable cache), normalises the crossing type
(zebra, pelican, toucan, signalised, unmarked, other) and writes game-metre positions/orientations. The runtime
uses these to draw real zebra stripes, stop lines and Belisha beacons instead of inventing crossings.

Data: (c) OpenStreetMap contributors, ODbL.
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
UA = 'grand-theft-london-data-builder/1.0 (OSM crossings layer; resumable tiled fetch)'
CACHE_DIR = None
PAD_M = 12.0
KEEP = ('highway', 'footway', 'path', 'crossing', 'crossing_ref', 'crossing:markings', 'crossing:island', 'crossing:signal',
        'crossing:kerb_extension', 'tactile_paving', 'traffic_signals:sound', 'traffic_signals:vibration', 'lit', 'bicycle', 'segregated', 'name')


class FetchError(RuntimeError):
    pass


def tile_query(bbox):
    return ('[out:json][timeout:60];('
            'node["highway"="crossing"](%s);'
            'way["highway"="crossing"](%s);'
            'way["footway"="crossing"](%s);'
            'way["path"="crossing"](%s);'
            ');out geom tags;' % (bbox, bbox, bbox, bbox))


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
            with urllib.request.urlopen(req, timeout=90) as r:
                data = json.loads(r.read())
            if not isinstance(data, dict) or not isinstance(data.get('elements'), list):
                raise ValueError('unexpected response shape')
            if data.get('remark') or not data['elements']:
                state['cooldown'][host] = time.time() + min(90, 20 + 8 * (attempts % 6))
                print('    %s empty/remark (%s), cooling down' % (short, str(data.get('remark', 'no elements'))[:70]), flush=True)
                time.sleep(min(2.0, max(0.0, deadline - time.time())))
                continue
            save_cache(cache_path, data)
            state['cooldown'].pop(host, None)
            print('    %s ok: %d crossings (attempt %d)' % (short, len(data['elements']), attempts), flush=True)
            return data
        except urllib.error.HTTPError as e:
            wait = 25.0 + 10.0 * (attempts % 5) if e.code in (429, 504, 503, 502) else 15.0
            state['cooldown'][host] = time.time() + wait
            print('    %s HTTP %s, cooling %ds' % (short, e.code, round(wait)), flush=True)
        except Exception as e:
            wait = min(90.0, 12.0 + 8.0 * (attempts % 6))
            state['cooldown'][host] = time.time() + wait
            print('    %s error (%s), cooling %ds' % (short, str(e)[:70], round(wait)), flush=True)


def classify(tags):
    cr = (tags.get('crossing_ref') or '').lower().strip()
    c = (tags.get('crossing') or '').lower().strip()
    mk = (tags.get('crossing:markings') or '').lower().strip()
    if cr in ('zebra', 'pelican', 'toucan', 'pegasus') or c in ('zebra', 'pelican', 'toucan', 'pegasus'):
        return cr if cr in ('zebra', 'pelican', 'toucan', 'pegasus') else c
    if 'zebra' in mk:
        return 'zebra'
    if 'traffic_signals' in c or 'signal' in c or (tags.get('crossing:signal') or '').lower() in ('yes', 'true', '1'):
        return 'signal'
    if c in ('unmarked', 'informal') or mk in ('no', 'none'):
        return 'unmarked'
    if c in ('uncontrolled', 'marked'):
        return 'marked'
    return 'other'


def build(map_path, tile_m, spacing, max_seconds):
    m = json.load(open(map_path))
    lat0, lon0, half = m['c']['lat'], m['c']['lon'], m['c']['half']
    kx = 111320 * math.cos(math.radians(lat0))
    ky = 110540
    n = max(1, int(math.ceil(2 * half / tile_m)))
    step = 2 * half / n
    state = {'cooldown': {}, 'next_request': 0.0}
    deadline = time.time() + max_seconds
    seen = {}
    total = n * n
    for iz in range(n):
        for ix in range(n):
            x0, z0 = -half + ix * step, -half + iz * step
            x1, z1 = x0 + step, z0 + step
            s, west = lat0 - (z1 + PAD_M) / ky, lon0 + (x0 - PAD_M) / kx
            north, e = lat0 - (z0 - PAD_M) / ky, lon0 + (x1 + PAD_M) / kx
            bb = '%.6f,%.6f,%.6f,%.6f' % (s, west, north, e)
            cache = Path(CACHE_DIR) / ('crossings-%d-%dx%d-%d-%d.json' % (int(round(tile_m)), n, n, ix, iz)) if CACHE_DIR else None
            t0 = time.time()
            was_cached = bool(cache and load_cache(cache) is not None)
            try:
                d = fetch_tile(tile_query(bb), cache, state, spacing, deadline) if cache else fetch_tile(tile_query(bb), Path('/nonexistent'), state, spacing, deadline)
            except FetchError as e:
                raise FetchError('tile %d/%d could not be fetched: %s' % (iz * n + ix + 1, total, e)) from None
            els = d.get('elements', [])
            new = 0
            for el in els:
                key = (el.get('type'), el.get('id'))
                if key in seen:
                    continue
                tags = el.get('tags') or {}
                kind = classify(tags)
                if kind in ('unmarked',):
                    continue
                rec = {'k': kind}
                if el.get('type') == 'node':
                    if 'lat' not in el:
                        continue
                    x = round((el['lon'] - lon0) * kx, 1); z = round(-(el['lat'] - lat0) * ky, 1)
                    if abs(x) > half - 10 or abs(z) > half - 10:
                        continue
                    rec['x'] = x; rec['z'] = z
                else:
                    geo = [g for g in el.get('geometry') or [] if g]
                    if len(geo) < 2:
                        continue
                    pts = [[round((g['lon'] - lon0) * kx, 1), round(-(g['lat'] - lat0) * ky, 1)] for g in geo]
                    if not any(abs(p[0]) <= half - 10 and abs(p[1]) <= half - 10 for p in pts):
                        continue
                    rec['x'] = round((pts[0][0] + pts[-1][0]) / 2, 1); rec['z'] = round((pts[0][1] + pts[-1][1]) / 2, 1)
                seen[key] = rec
                new += 1
            print('  tile %d/%d (%s): %d elements, +%d crossings (%.1fs)' % (iz * n + ix + 1, total, 'cached' if was_cached else 'fetched', len(els), new, time.time() - t0), flush=True)
    recs = sorted(seen.values(), key=lambda r: str(r['id']))
    kinds = {}
    for r in recs:
        kinds[r['k']] = kinds.get(r['k'], 0) + 1
    return {
        'format': 'gtl-layers/osm-crossings/1', 'version': 1,
        'source': 'OpenStreetMap via Overpass API', 'attribution': '(c) OpenStreetMap contributors, ODbL',
        'fetched': datetime.date.today().isoformat(),
        'map': {'lat': lat0, 'lon': lon0, 'half': half},
        'stats': {'records': len(recs), 'kinds': kinds},
        'crossings': recs,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--map', default='westminster/map.json')
    ap.add_argument('--out', default='westminster/layers/osm_crossings.json')
    ap.add_argument('--tile', type=float, default=1500.0)
    ap.add_argument('--spacing', type=float, default=3.5)
    ap.add_argument('--max-seconds', type=float, default=900.0)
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
    print('wrote %d crossings %s to %s (%.1f KB)' % (s['records'], s['kinds'], args.out, os.path.getsize(args.out) / 1e3))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
