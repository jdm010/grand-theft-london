#!/usr/bin/env python3
"""Fetch raw OpenStreetMap building tags for the game map and write a compact layer.

Usage:
    python3 tools/fetch_osm_building_tags.py [--map westminster/map.json] [--out westminster/layers/osm_building_tags.json]

The map already carries a handful of OSM tags (colour, material, roof shape, levels) but discards the
signals needed for London typology: building class, listed/heritage status, start date, amenity/use and
address context. This script queries Overpass in ~800 m tiles using the lightweight `out tags center`
form, keeps only buildings with one of those useful tags, converts each way's bbox centre to game metres
and caches every raw tile response so an interrupted run resumes.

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

MIRRORS = ['https://overpass.openstreetmap.fr/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter']
UA = 'grand-theft-london-data-builder/1.0'
CACHE_DIR = None

WANTED = [
    'building', 'building:levels', 'building:material', 'building:colour',
    'roof:shape', 'roof:colour', 'start_date',
    'heritage', 'listed_status', 'amenity', 'tourism', 'historic', 'office',
    'addr:street', 'addr:housenumber', 'addr:postcode', 'name', 'ref:GB:nhle', 'wikidata',
]
BUILDING_YES = {'', 'yes', 'true', '1'}
USEFUL_EXTRA = ('listed_status', 'heritage', 'start_date', 'building:material', 'amenity', 'tourism', 'historic', 'office')


def fetch(ql, cache_path=None, attempts=14):
    if cache_path and cache_path.exists():
        try:
            d = json.loads(cache_path.read_text())
            if d.get('elements') is not None:
                return d
        except Exception:  # noqa: BLE001
            cache_path.unlink(missing_ok=True)
    for i in range(attempts):
        host = MIRRORS[i % len(MIRRORS)]
        try:
            req = urllib.request.Request(host, data=urllib.parse.urlencode({'data': ql}).encode(), headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=55) as r:
                data = json.loads(r.read())
            if cache_path:
                cache_path.write_text(json.dumps(data, separators=(',', ':')))
            return data
        except urllib.error.HTTPError as e:
            print('    %s busy (%s), retrying' % (host.split('/')[2], e.code), flush=True)
            time.sleep(min(15, (3 if e.code in (429, 504) else 1.2) * (1 + i % 3)))
        except Exception as e:  # noqa: BLE001
            print('    %s busy (%s), retrying' % (host.split('/')[2], str(e)[:60]), flush=True)
            time.sleep(min(15, 1.5 + i % 3))
    raise RuntimeError('Overpass unavailable after %d attempts' % attempts)


def bbox_center(poly):
    xs, zs = [p[0] for p in poly], [p[1] for p in poly]
    return (min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2


def build(map_path, tile_m):
    m = json.load(open(map_path))
    lat0, lon0, half = m['c']['lat'], m['c']['lon'], m['c']['half']
    kx = 111320 * math.cos(math.radians(lat0))
    ky = 110540
    n = max(1, int(math.ceil(2 * half / tile_m)))
    step = 2 * half / n
    ways = {}
    for iz in range(n):
        for ix in range(n):
            x0, z0 = -half + ix * step, -half + iz * step
            x1, z1 = x0 + step, z0 + step
            s, west = lat0 - (z1 + 8) / ky, lon0 + (x0 - 8) / kx
            north, e = lat0 - (z0 - 8) / ky, lon0 + (x1 + 8) / kx
            bb = '%.6f,%.6f,%.6f,%.6f' % (s, west, north, e)
            ql = '[out:json][timeout:40];way["building"](%s);out tags center;' % bb
            t0 = time.time()
            cache = (Path(CACHE_DIR) / ('tags-%d-%dx%d-%d-%d.json' % (int(tile_m), n, n, ix, iz))) if CACHE_DIR else None
            els = fetch(ql, cache).get('elements', [])
            new = 0
            for el in els:
                if el.get('type') != 'way':
                    continue
                wid = el['id']
                if wid in ways:
                    continue
                c = el.get('center')
                tags = el.get('tags') or {}
                if not c or not tags:
                    continue
                x, z = (c['lon'] - lon0) * kx, (lat0 - c['lat']) * ky
                if abs(x) > half - 10 or abs(z) > half - 10:
                    continue
                keep = {k: str(tags[k]).strip()[:90] for k in WANTED if k in tags and str(tags[k]).strip()}
                if not keep:
                    continue
                kind = keep.get('building', '').lower()
                if kind in BUILDING_YES and not any(k in keep for k in USEFUL_EXTRA):
                    continue
                ways[wid] = {'id': wid, 'x': round(x, 1), 'z': round(z, 1), 'tags': keep}
                new += 1
            if not cache or not cache.exists() or new or len(els) == 0:
                print('  tile %d/%d: %d elements, +%d tagged (%.1fs)' % (iz * n + ix + 1, n * n, len(els), new, time.time() - t0), flush=True)
            time.sleep(0.3)
    recs = sorted(ways.values(), key=lambda r: r['id'])

    grid = {}
    for b in m['b']:
        cx, cz = bbox_center(b[0])
        grid.setdefault((int(math.floor(cx / 50)), int(math.floor(cz / 50))), []).append((cx, cz))
    matched = 0
    for r in recs:
        gx, gz = int(math.floor(r['x'] / 50)), int(math.floor(r['z'] / 50))
        best = min((math.hypot(cx - r['x'], cz - r['z']) for dx in (-1, 0, 1) for dz in (-1, 0, 1) for cx, cz in grid.get((gx + dx, gz + dz), ())), default=99)
        if best <= 12:
            matched += 1
    meta = {}
    for k in ('building', 'listed_status', 'heritage', 'building:material', 'start_date', 'amenity', 'tourism', 'historic'):
        meta[k] = sum(1 for r in recs if k in r['tags'])
    return {
        'format': 'gtl-layers/osm-building-tags/1', 'version': 1,
        'source': 'OpenStreetMap via Overpass API', 'attribution': '(c) OpenStreetMap contributors, ODbL',
        'fetched': datetime.date.today().isoformat(),
        'map': {'lat': lat0, 'lon': lon0, 'half': half},
        'stats': {'records': len(recs), 'matchable': matched, 'tags': meta},
        'buildings': recs,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--map', default='westminster/map.json')
    ap.add_argument('--out', default='westminster/layers/osm_building_tags.json')
    ap.add_argument('--tile', type=float, default=800.0, help='Overpass tile edge in metres')
    ap.add_argument('--cache', default='westminster/layers/.cache-osmtags', help='per-tile Overpass response cache (resumable)')
    args = ap.parse_args(argv)
    global CACHE_DIR
    CACHE_DIR = args.cache
    if CACHE_DIR:
        os.makedirs(CACHE_DIR, exist_ok=True)
    data = build(args.map, args.tile)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, separators=(',', ':'), ensure_ascii=False)
        fh.write('\n')
    s = data['stats']
    print('wrote %d tagged buildings (%d matchable to map footprints) to %s (%.1f KB)' % (s['records'], s['matchable'], args.out, os.path.getsize(args.out) / 1e3))
    print('top tags:', s['tags'])


if __name__ == '__main__':
    main()
