#!/usr/bin/env python3
"""Fetch central London Underground station points and entrances from the TfL Unified API.

Usage:
    python3 tools/fetch_tube_entrances.py [--map westminster/map.json] [--out westminster/layers/tube_entrances.json]

The layer keeps every station inside (or just outside) the map square, its official station point,
the lines that serve it, and every entrance TfL publishes for it. The game uses the entrance nearest
the station point as the visitable spot; the full list is retained for future multi-entrance access.

Licence/attribution: station and entrance data (c) Transport for London, via the TfL Unified API.
"""
import argparse
import datetime
import json
import math
import os
import re
import sys
import time
import urllib.request

API = 'https://api.tfl.gov.uk'
UA = 'grand-theft-london-data-builder/1.0'
STATION_SUFFIX = re.compile(r'\s+(?:Underground|DLR)\s+Station$', re.I)


def fetch_json(url, attempts=5):
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=45) as r:
                return json.loads(r.read())
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(min(12, 1.5 * (i + 1)))
    raise RuntimeError('could not fetch %s: %s' % (url, last))


def clean_name(name):
    """Strip TfL's mode suffix once, so proper names like 'Battersea Power Station' survive."""
    s = re.sub(r'\s+', ' ', name or '').strip()
    stripped = STATION_SUFFIX.sub('', s).strip()
    if stripped == s:                       # no 'Underground Station' suffix: allow a plain ' Station'
        stripped = re.sub(r'\s+Station$', '', s, flags=re.I).strip()
    return stripped or s


TUBE_LINES = {'Bakerloo', 'Central', 'Circle', 'District', 'Hammersmith & City', 'Jubilee', 'Metropolitan',
              'Northern', 'Piccadilly', 'Victoria', 'Waterloo & City'}


def lines_of(stop):
    out = []
    for l in stop.get('lines') or []:
        n = l.get('name')
        if n in TUBE_LINES and n not in out:
            out.append(n)
    return sorted(out)


def build(map_path):
    m = json.load(open(map_path))
    lat0, lon0, half = m['c']['lat'], m['c']['lon'], m['c']['half']
    kx = 111320 * math.cos(math.radians(lat0))
    ky = 110540
    all_stops = fetch_json(API + '/StopPoint/Mode/tube').get('stopPoints', [])
    stations, entrances = {}, {}
    for s in all_stops:
        lat, lon = s.get('lat'), s.get('lon')
        if lat is None or lon is None:
            continue
        x, z = (lon - lon0) * kx, (lat0 - lat) * ky
        # keep stations and entrances in the map square plus a small margin (the runtime clips to WORLD)
        if abs(x) > half + 60 or abs(z) > half + 60:
            continue
        kind = s.get('stopType')
        if kind == 'NaptanMetroStation':
            stations[s['naptanId']] = {
                'id': s['naptanId'], 'name': clean_name(s.get('commonName')),
                'lat': lat, 'lon': lon, 'lines': lines_of(s),
            }
        elif kind == 'NaptanMetroEntrance':
            home = s.get('stationNaptan')
            if home:
                entrances.setdefault(home, []).append({
                    'id': s['naptanId'], 'lat': lat, 'lon': lon,
                    'stopLetter': s.get('stopLetter') or s.get('indicator') or '',
                })
    out = []
    for sid, st in stations.items():
        ents = entrances.get(sid, [])
        ents.sort(key=lambda e: (math.hypot((e['lon'] - st['lon']) * kx, (e['lat'] - st['lat']) * ky), e['id']))
        out.append({**st, 'entrances': ents})
    out.sort(key=lambda s: s['name'])
    return {
        'format': 'gtl-layers/tube-entrances/1', 'version': 1,
        'source': 'Transport for London Unified API (api.tfl.gov.uk), StopPoint/Mode/tube',
        'attribution': 'Station and entrance data (c) Transport for London',
        'fetched': datetime.date.today().isoformat(),
        'map': {'lat': lat0, 'lon': lon0, 'half': half},
        'stations': out,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--map', default='westminster/map.json')
    ap.add_argument('--out', default='westminster/layers/tube_entrances.json')
    args = ap.parse_args(argv)
    data = build(args.map)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, separators=(',', ':'), ensure_ascii=False)
        fh.write('\n')
    with_ent = sum(1 for s in data['stations'] if s['entrances'])
    n_ent = sum(len(s['entrances']) for s in data['stations'])
    print('wrote %d stations (%d with entrances, %d entrances total) to %s (%.1f KB)' % (
        len(data['stations']), with_ent, n_ent, args.out, os.path.getsize(args.out) / 1e3))


if __name__ == '__main__':
    main()
