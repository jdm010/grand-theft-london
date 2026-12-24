#!/usr/bin/env python3
"""Fetch central London bus route identities from the Transport for London Unified API.

Usage:
    python3 tools/fetch_bus_routes.py [--out westminster/layers/bus_routes.json]

Routes are the union of the curated central list and every bus route ID published on the stops in
`westminster/layers/bus_stops.json` (when present), filtered to short TfL route codes. Each route's
/Line/{id}/Route response is cached per route so an interrupted run resumes and only new routes are
requested. Output is a compact layer for destination blinds and context-aware bus route choice.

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
from pathlib import Path

API = 'https://api.tfl.gov.uk'
UA = 'grand-theft-london-data-builder/1.0'
CACHE_DIR = None
BUS_ROUTE = re.compile(r'^(?:[A-Z]{1,3}\d+[A-Z]?|\d+[A-Z]?)$')

# Curated fallback routes that run through central London; the stop-derived list normally adds the rest.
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


def fetch_json(url, cache_path, attempts=6):
    if cache_path and cache_path.exists():
        try:
            return json.loads(cache_path.read_text())
        except Exception:  # noqa: BLE001
            cache_path.unlink(missing_ok=True)
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=40) as r:
                d = json.loads(r.read())
            if cache_path:
                cache_path.write_text(json.dumps(d, separators=(',', ':')))
            return d
        except urllib.error.HTTPError as e:
            last = e
            if e.code == 404:
                raise
            time.sleep(min(15, (3 if e.code == 429 else 1.2) * (i + 1)))
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(min(12, 1.5 * (i + 1)))
    raise RuntimeError('could not fetch %s: %s' % (url, last))


def routes_from_stops(path):
    try:
        d = json.load(open(path))
    except Exception:  # noqa: BLE001
        return []
    ids = set()
    for s in d.get('stops', []):
        for r in s.get('lines', []):
            if BUS_ROUTE.match(str(r)):
                ids.add(str(r))
    return sorted(ids)


def build(routes):
    out = []
    for rid in routes:
        cache = (Path(CACHE_DIR) / ('route-%s.json' % re.sub(r'[^A-Za-z0-9]', '_', rid))) if CACHE_DIR else None
        cached = cache and cache.exists()
        d = fetch_json('%s/Line/%s/Route' % (API, rid), cache)
        sections = d.get('routeSections') or []
        if not sections:
            print('  skip', rid, '(no route sections)', file=sys.stderr)
            continue
        origin, dest = sections[0].get('originationName', ''), sections[0].get('destinationName', '')
        towards = clean_towards(dest)
        rid_out = str(d.get('id') or rid).upper()
        out.append({
            'id': rid_out,
            'towards': towards,
            'label': '%s  %s' % (rid_out, towards),
            'origin': origin,
            'destination': dest,
            'sections': [{'direction': s.get('direction'), 'origin': s.get('originationName'), 'destination': s.get('destinationName')} for s in sections],
        })
        if not cached:
            print('  %-4s %-26s <- %s' % (out[-1]['id'], towards, origin), flush=True)
            time.sleep(0.12)
    out.sort(key=lambda r: (int(re.sub(r'\D.*$', '', r['id']) or 0), r['id']))
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', default='westminster/layers/bus_routes.json')
    ap.add_argument('--routes', default=','.join(CENTRAL_ROUTES), help='comma-separated TfL route IDs')
    ap.add_argument('--routes-from', default='westminster/layers/bus_stops.json', help='stop layer to harvest route IDs from')
    ap.add_argument('--cache', default='westminster/layers/.cache-busroutes', help='per-route response cache (resumable)')
    args = ap.parse_args(argv)
    global CACHE_DIR
    CACHE_DIR = args.cache
    if CACHE_DIR:
        os.makedirs(CACHE_DIR, exist_ok=True)
    ids = set(r.strip() for r in args.routes.split(',') if r.strip())
    ids.update(routes_from_stops(args.routes_from))
    routes = sorted((r for r in ids if BUS_ROUTE.match(r)), key=lambda s: (int(re.sub(r'\D.*$', '', s) or 0), s))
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
    print('wrote %d routes (from %d candidates) to %s (%.1f KB)' % (len(data['routes']), len(routes), args.out, os.path.getsize(args.out) / 1e3))


if __name__ == '__main__':
    main()
