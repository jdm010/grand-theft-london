#!/usr/bin/env python3
"""Fetch central London bus stops from the TfL Unified API.

Usage:
    python3 tools/fetch_bus_stops.py [--map westminster/map.json] [--out westminster/layers/bus_stops.json]

The TfL bus stop endpoint is paginated (~33 pages of 1,000). Pages are requested sequentially with a
small delay and 429/5xx backoff to stay within the public API limits. Only stops inside the playable
map square are kept, deduplicated by location, and reduced to the fields the game needs: name, stop
letter, direction, coordinates and route IDs.

Licence/attribution: bus stop data (c) Transport for London, via the TfL Unified API.
"""
import argparse
import datetime
import json
import math
import os
import re
import time
import urllib.error
import urllib.request

API = 'https://api.tfl.gov.uk'
UA = 'grand-theft-london-data-builder/1.0'


def fetch_json(url, attempts=8):
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=45) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            last = e
            if e.code == 404:
                raise
            # 429s from the public API can last a little while; back off generously.
            time.sleep(min(40, (6 if e.code == 429 else 2) * (i + 1)))
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(min(20, 2 * (i + 1)))
    raise RuntimeError('could not fetch %s: %s' % (url, last))


# TfL stop records sometimes include rail/tram line names alongside bus routes; route IDs are short codes such as
# 24, N3, SL6, P5, C10, BL1 or X140. Keep only those so HUD hints and route matching never offer "Bakerloo" as a bus.
BUS_ROUTE = re.compile(r'^(?:[A-Z]{1,3}\d+[A-Z]?|\d+[A-Z]?)$')


def route_lines(stop):
    out = set()
    for l in stop.get('lines') or []:
        n = l.get('name')
        if n and BUS_ROUTE.match(str(n)):
            out.add(str(n))
    return sorted(out, key=lambda s: (int(''.join(ch for ch in s if ch.isdigit()) or 0), s))


def build(map_path):
    m = json.load(open(map_path))
    lat0, lon0, half = m['c']['lat'], m['c']['lon'], m['c']['half']
    kx = 111320 * math.cos(math.radians(lat0))
    ky = 110540
    first = fetch_json(API + '/StopPoint/Mode/bus?page=1')
    total, page_size = first['total'], len(first['stopPoints'])
    pages = int(math.ceil(total / max(1, page_size)))
    raw = list(first['stopPoints'])
    for page in range(2, pages + 1):
        if page % 8 == 0:
            print('  fetched page %d / %d' % (page - 1, pages), flush=True)
        time.sleep(0.25)
        raw.extend(fetch_json(API + '/StopPoint/Mode/bus?page=%d' % page).get('stopPoints', []))
    kept = {}
    for s in raw:
        lat, lon = s.get('lat'), s.get('lon')
        if lat is None or lon is None:
            continue
        x, z = (lon - lon0) * kx, (lat0 - lat) * ky
        if abs(x) > half - 30 or abs(z) > half - 30:   # same playable square as the runtime (WORLD - 30)
            continue
        key = (round(lat, 5), round(lon, 5))
        rec = {
            'id': s.get('naptanId') or '', 'name': (s.get('commonName') or '').strip(),
            'letter': (s.get('stopLetter') or '').strip(), 'indicator': (s.get('indicator') or '').strip(),
            'towards': (s.get('towards') or '').strip(), 'lat': lat, 'lon': lon,
            'lines': route_lines(s),
        }
        old = kept.get(key)
        if old is None:
            kept[key] = rec
        else:
            # Same spot published twice: keep the record with more information, merging route lists.
            merged = sorted(set(old['lines']) | set(rec['lines']), key=lambda t: (int(''.join(ch for ch in t if ch.isdigit()) or 0), t))
            better = rec if (len(rec['lines']), bool(rec['letter'])) > (len(old['lines']), bool(old['letter'])) else old
            better['lines'] = merged
            kept[key] = better
    stops = sorted(kept.values(), key=lambda s: (s['name'], s['letter'], s['id']))
    return {
        'format': 'gtl-layers/bus-stops/1', 'version': 1,
        'source': 'Transport for London Unified API (api.tfl.gov.uk), StopPoint/Mode/bus',
        'attribution': 'Bus stop data (c) Transport for London',
        'fetched': datetime.date.today().isoformat(),
        'map': {'lat': lat0, 'lon': lon0, 'half': half},
        'totalFetched': len(raw), 'pages': pages, 'stops': stops,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--map', default='westminster/map.json')
    ap.add_argument('--out', default='westminster/layers/bus_stops.json')
    args = ap.parse_args(argv)
    data = build(args.map)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, separators=(',', ':'), ensure_ascii=False)
        fh.write('\n')
    named = sum(1 for s in data['stops'] if s['name'])
    with_lines = sum(1 for s in data['stops'] if s['lines'])
    print('wrote %d stops (%d named, %d with routes) from %d fetched in %d pages to %s (%.1f KB)' % (
        len(data['stops']), named, with_lines, data['totalFetched'], data['pages'], args.out, os.path.getsize(args.out) / 1e3))


if __name__ == '__main__':
    main()
