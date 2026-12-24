#!/usr/bin/env python3
"""Fetch central London bus route identities from the Transport for London Unified API.

Usage:
    python3 tools/fetch_bus_routes.py [--out westminster/layers/bus_routes.json]

The game only needs a compact, stable snapshot for bus destination blinds: route number, a cleaned
"towards" label, and the official section origins/destinations for provenance. The script uses the
public TfL API without a key, retries transient failures, and writes a small JSON layer.

Licence/attribution: bus route data (c) Transport for London, via the TfL Unified API.
"""
import argparse
import datetime
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

API = 'https://api.tfl.gov.uk'
UA = 'grand-theft-london-data-builder/1.0'

# Routes that run through central London (Westminster, West End, City, South Bank and inner ring).
# Kept as an explicit list so the snapshot is reproducible and small; unknown IDs are skipped.
CENTRAL_ROUTES = [
    '3', '6', '8', '9', '11', '12', '13', '14', '15', '19', '23', '24', '26', '29', '38',
    '53', '55', '73', '87', '88', '98', '133', '139', '148', '159', '176', '188', '242', '390', '453',
]

STATION_SUFFIX = re.compile(r'\s+(?:Bus Station|Bus Garage|Underground Station|Interchange|Station|Stn)$', re.I)


def clean_towards(name):
    """Turn an official destination string into something a bus blind can show."""
    s = re.sub(r'\s+', ' ', name or '').strip()
    s = s.split(' / ')[0].strip(' -')
    prev = None
    while s and s != prev:
        prev = s
        s = STATION_SUFFIX.sub('', s).strip(' -')
    return s or re.sub(r'\s+', ' ', name or '').strip()


def fetch_json(url, attempts=5):
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=45) as r:
                return json.loads(r.read())
        except Exception as e:  # noqa: BLE001 - network errors are retried
            last = e
            time.sleep(min(12, 1.5 * (i + 1)))
    raise RuntimeError('could not fetch %s: %s' % (url, last))


def build(routes):
    out = []
    for rid in routes:
        d = fetch_json('%s/Line/%s/Route' % (API, rid))
        sections = d.get('routeSections') or []
        if not sections:
            print('  skip', rid, '(no route sections)', file=sys.stderr)
            continue
        origin, dest = sections[0].get('originationName', ''), sections[0].get('destinationName', '')
        towards = clean_towards(dest)
        out.append({
            'id': str(d.get('id') or rid),
            'towards': towards,
            'label': '%s  %s' % (str(d.get('id') or rid), towards),
            'origin': origin,
            'destination': dest,
            'sections': [{'direction': s.get('direction'), 'origin': s.get('originationName'), 'destination': s.get('destinationName')} for s in sections],
        })
        print('  %-4s %-24s <- %s' % (out[-1]['id'], towards, origin), flush=True)
    out.sort(key=lambda r: (int(re.sub(r'\D.*$', '', r['id']) or 0), r['id']))
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', default='westminster/layers/bus_routes.json')
    ap.add_argument('--routes', default=','.join(CENTRAL_ROUTES), help='comma-separated TfL route IDs')
    args = ap.parse_args(argv)
    routes = [r.strip() for r in args.routes.split(',') if r.strip()]
    data = {
        'format': 'gtl-layers/bus-routes/1', 'version': 1,
        'source': 'Transport for London Unified API (api.tfl.gov.uk)',
        'attribution': 'Bus route data (c) Transport for London',
        'fetched': datetime.date.today().isoformat(),
        'routes': build(routes),
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, separators=(',', ':'), ensure_ascii=False)
        fh.write('\n')
    print('wrote %d routes to %s (%.1f KB)' % (len(data['routes']), args.out, os.path.getsize(args.out) / 1e3))


if __name__ == '__main__':
    main()
