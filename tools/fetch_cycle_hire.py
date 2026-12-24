#!/usr/bin/env python3
"""Fetch central London Santander Cycles (TfL Cycle Hire) docking stations.

Usage:
    python3 tools/fetch_cycle_hire.py [--map westminster/map.json] [--out westminster/layers/cycle_hire.json]

One TfL Unified API request returns every docking station with live bike/dock counts. The layer keeps
the playable square only (plus a tiny margin), drops removed/uninstalled points, and stores a small
snapshot of location, name, dock capacity and availability.

Licence/attribution: cycle hire data (c) Transport for London, via the TfL Unified API.
"""
import argparse
import datetime
import json
import math
import os
import time
import urllib.request

API = 'https://api.tfl.gov.uk/BikePoint'
UA = 'grand-theft-london-data-builder/1.0'


def fetch_json(url, attempts=6):
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=45) as r:
                return json.loads(r.read())
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(min(15, 2 * (i + 1)))
    raise RuntimeError('could not fetch %s: %s' % (url, last))


def props(stop):
    return {a.get('key'): a.get('value') for a in stop.get('additionalProperties') or []}


def num(p, key, default=0):
    try:
        return int(float(p.get(key, default)))
    except Exception:  # noqa: BLE001
        return default


def build(map_path):
    m = json.load(open(map_path))
    lat0, lon0, half = m['c']['lat'], m['c']['lon'], m['c']['half']
    kx = 111320 * math.cos(math.radians(lat0))
    ky = 110540
    raw = fetch_json(API)
    out, seen = [], set()
    for s in raw:
        lat, lon = s.get('lat'), s.get('lon')
        if lat is None or lon is None:
            continue
        x, z = (lon - lon0) * kx, (lat0 - lat) * ky
        if abs(x) > half - 30 or abs(z) > half - 30:
            continue
        p = props(s)
        if str(p.get('Installed', 'true')).lower() == 'false' or p.get('RemovalDate'):
            continue
        if str(p.get('Locked', 'false')).lower() == 'true':
            continue
        name = (s.get('commonName') or '').strip()
        key = s.get('id') or name
        if key in seen:
            continue
        seen.add(key)
        out.append({
            'id': s.get('id') or '', 'name': name, 'lat': lat, 'lon': lon,
            'docks': num(p, 'NbDocks'), 'bikes': num(p, 'NbBikes'), 'empty': num(p, 'NbEmptyDocks'),
            'ebikes': num(p, 'NbEBikes'), 'temporary': str(p.get('Temporary', 'false')).lower() == 'true',
        })
    out.sort(key=lambda r: (r['name'], r['id']))
    return {
        'format': 'gtl-layers/cycle-hire/1', 'version': 1,
        'source': 'Transport for London Unified API (api.tfl.gov.uk), BikePoint',
        'attribution': 'Cycle hire data (c) Transport for London',
        'fetched': datetime.date.today().isoformat(),
        'map': {'lat': lat0, 'lon': lon0, 'half': half},
        'stops': out,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--map', default='westminster/map.json')
    ap.add_argument('--out', default='westminster/layers/cycle_hire.json')
    args = ap.parse_args(argv)
    data = build(args.map)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, separators=(',', ':'), ensure_ascii=False)
        fh.write('\n')
    s = data['stops']
    print('wrote %d docking stations (%d bikes, %d free docks, %d docks total) to %s (%.1f KB)' % (
        len(s), sum(x['bikes'] for x in s), sum(x['empty'] for x in s), sum(x['docks'] for x in s),
        args.out, os.path.getsize(args.out) / 1e3))


if __name__ == '__main__':
    main()
