#!/usr/bin/env python3
"""Fetch raw OpenStreetMap building tags for the game map and write a compact layer.

Usage:
    python3 tools/fetch_osm_building_tags.py [--map westminster/map.json] [--out westminster/layers/osm_building_tags.json]

The map already carries a handful of OSM tags (colour, material, roof shape, levels) but discards the
signals needed for London typology: building class, listed/heritage status, start date, amenity/use and
address context. This script queries Overpass in ~1500 m tiles (4x4 for the default map square) using the
lightweight `out tags center` form, keeps only buildings with useful tags, converts each way's bbox centre
to game metres and caches every successful raw tile response so an interrupted run resumes.

Public Overpass instances rate-limit aggressively, so requests are spaced out, rotated across mirrors and
retried with backoff. The output file is only written once every tile is present.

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
    # Britain/Ireland Overpass instance: current data for this map and responsive when the main mirrors
    # are overloaded or refuse connections.
    'https://overpass.atownsend.org.uk/api/interpreter',
    'https://overpass.openstreetmap.fr/api/interpreter',
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
]
UA = 'grand-theft-london-data-builder/1.0 (OSM building tag layer; resumable tiled fetch)'
CACHE_DIR = None
TILE_PAD_M = 8.0

WANTED = [
    'building', 'building:levels', 'building:material', 'building:colour',
    'roof:shape', 'roof:colour', 'start_date',
    'heritage', 'listed_status', 'amenity', 'tourism', 'historic', 'office',
    'shop', 'brand', 'cuisine', 'opening_hours', 'leisure', 'craft',
    'addr:street', 'addr:housenumber', 'addr:postcode', 'name', 'ref:GB:nhle', 'wikidata',
]
BUILDING_YES = {'', 'yes', 'true', '1'}
USEFUL_EXTRA = ('listed_status', 'heritage', 'start_date', 'building:material', 'amenity', 'tourism', 'historic', 'office', 'shop', 'brand')


class FetchError(RuntimeError):
    pass


def tile_query(bbox):
    return '[out:json][timeout:45];way["building"](%s);out tags center;' % bbox


def load_cache(path):
    """Return cached elements list if the file is a complete, successful Overpass response."""
    if not path.exists():
        return None
    try:
        d = json.loads(path.read_text(encoding='utf-8'))
    except Exception:  # noqa: BLE001 - broken cache entry, refetch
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
    """Fetch one tile across mirrors with spacing, per-mirror cooldown and backoff.

    Returns the parsed Overpass response dict, or raises FetchError when the overall deadline expires.
    """
    cached = load_cache(cache_path)
    if cached is not None:
        return cached
    attempts = 0
    while True:
        now = time.time()
        if now >= deadline:
            raise FetchError('deadline reached')
        # Pick the mirror that will be free soonest; keep rotating so one blocked mirror cannot stall us.
        host = min(MIRRORS, key=lambda m: state['cooldown'].get(m, 0.0))
        ready = max(state['next_request'], state['cooldown'].get(host, 0.0))
        if ready > deadline:
            raise FetchError('deadline reached while waiting for mirror cooldown')
        if now < ready:
            time.sleep(ready - now)
            now = time.time()
            if now >= deadline:
                raise FetchError('deadline reached')
        attempts += 1
        state['next_request'] = now + spacing
        short = host.split('/')[2]
        req = urllib.request.Request(
            host,
            data=urllib.parse.urlencode({'data': ql}).encode(),
            headers={'User-Agent': UA, 'Accept': 'application/json'},
        )
        try:
            with urllib.request.urlopen(req, timeout=50) as r:
                raw = r.read()
            data = json.loads(raw)
            if not isinstance(data, dict) or not isinstance(data.get('elements'), list):
                raise ValueError('unexpected response shape')
            if data.get('remark') or not data['elements']:
                # Overpass sometimes answers 200 with a remark (timeout / out of slots) and no data.
                state['cooldown'][host] = time.time() + min(90, 20 + 8 * (attempts % 6))
                print('    %s empty/remark (%s), cooling down' % (short, str(data.get('remark', 'no elements'))[:70]), flush=True)
                time.sleep(min(2.0, max(0.0, deadline - time.time())))
                continue
            save_cache(cache_path, data)
            state['cooldown'].pop(host, None)
            print('    %s ok: %d elements (attempt %d)' % (short, len(data['elements']), attempts), flush=True)
            return data
        except urllib.error.HTTPError as e:
            retry_after = 0.0
            try:
                retry_after = float(e.headers.get('Retry-After') or 0)
            except Exception:  # noqa: BLE001
                pass
            wait = min(120.0, max(retry_after, 25.0 + 10.0 * (attempts % 5))) if e.code in (429, 504, 503, 502) else 15.0
            state['cooldown'][host] = time.time() + wait
            print('    %s HTTP %s, cooling %ds' % (short, e.code, round(wait)), flush=True)
        except Exception as e:  # noqa: BLE001 - connection reset, timeout, bad JSON, empty tile
            wait = min(90.0, 12.0 + 8.0 * (attempts % 6))
            state['cooldown'][host] = time.time() + wait
            print('    %s error (%s), cooling %ds' % (short, str(e)[:70], round(wait)), flush=True)


def bbox_center(poly):
    xs, zs = [p[0] for p in poly], [p[1] for p in poly]
    return (min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2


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
            s, west = lat0 - (z1 + TILE_PAD_M) / ky, lon0 + (x0 - TILE_PAD_M) / kx
            north, e = lat0 - (z0 - TILE_PAD_M) / ky, lon0 + (x1 + TILE_PAD_M) / kx
            bb = '%.6f,%.6f,%.6f,%.6f' % (s, west, north, e)
            ql = tile_query(bb)
            cache = Path(CACHE_DIR) / ('tags-%d-%dx%d-%d-%d.json' % (int(round(tile_m)), n, n, ix, iz)) if CACHE_DIR else None
            t0 = time.time()
            was_cached = bool(cache and load_cache(cache) is not None)
            try:
                d = fetch_tile(ql, cache, state, spacing, deadline) if cache else fetch_tile(ql, Path('/nonexistent'), state, spacing, deadline)
            except FetchError as e:
                raise FetchError('tile %d/%d could not be fetched: %s' % (iz * n + ix + 1, total, e)) from None
            els = d.get('elements', []) if isinstance(d, dict) else d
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
            print('  tile %d/%d (%s): %d elements, +%d tagged (%.1fs)' % (
                iz * n + ix + 1, total, 'cached' if was_cached else 'fetched', len(els), new, time.time() - t0), flush=True)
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
    tag_counts = {k: sum(1 for r in recs if k in r['tags']) for k in WANTED}
    return {
        'format': 'gtl-layers/osm-building-tags/1', 'version': 1,
        'source': 'OpenStreetMap via Overpass API', 'attribution': '(c) OpenStreetMap contributors, ODbL',
        'fetched': datetime.date.today().isoformat(),
        'map': {'lat': lat0, 'lon': lon0, 'half': half},
        'stats': {'records': len(recs), 'matchable': matched, 'tags': tag_counts},
        'buildings': recs,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--map', default='westminster/map.json')
    ap.add_argument('--out', default='westminster/layers/osm_building_tags.json')
    ap.add_argument('--tile', type=float, default=1500.0, help='Overpass tile edge in metres (default 1500 -> 4x4 tiles)')
    ap.add_argument('--spacing', type=float, default=3.5, help='seconds between Overpass requests')
    ap.add_argument('--max-seconds', type=float, default=660.0, help='overall wall-clock budget before giving up')
    ap.add_argument('--cache', default='westminster/layers/.cache-osmtags', help='per-tile Overpass response cache (resumable)')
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
    print('wrote %d tagged buildings (%d matchable to map footprints) to %s (%.1f KB)' % (s['records'], s['matchable'], args.out, os.path.getsize(args.out) / 1e3))
    print('tag counts:', s['tags'])
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
