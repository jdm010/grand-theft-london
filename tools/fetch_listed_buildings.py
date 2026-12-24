#!/usr/bin/env python3
"""Fetch Historic England listed-building points for the game map from the NHLE ArcGIS service.

Usage:
    python3 tools/fetch_listed_buildings.py [--map westminster/map.json] [--out westminster/layers/listed_buildings.json]

The National Heritage List for England point layer is paginated at 2,000 features per request; the map
square has ~6,000 points, so this takes a handful of quick requests. Each entry is projected into game
metres and gets a readable title-cased name, grade (I, II* or II), list-entry number and coordinates.

Data: Historic England, National Heritage List for England (NHLE), Open Government Licence v3.0.
"""
import argparse
import datetime
import json
import math
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

QUERY = 'https://services-eu1.arcgis.com/ZOdPfBS3aqqDYPUQ/arcgis/rest/services/National_Heritage_List_for_England_NHLE_v02_VIEW/FeatureServer/0/query'
UA = 'grand-theft-london-data-builder/1.0'
SMALL = {'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'including', 'of', 'on', 'or', 'the', 'to', 'with'}


def title_name(name):
    s = re.sub(r'\s+', ' ', name or '').strip()
    if not s:
        return ''
    words = s.split(' ')
    out = []
    for i, w in enumerate(words):
        low = w.lower()
        if i > 0 and low in SMALL:
            out.append(low)
        elif w.isupper():
            t = w.title().replace("'S", "'s").replace("'T", "'t").replace("'Re", "'re")
            out.append(t)
        else:
            out.append(w)
    return ' '.join(out)


def fetch_page(offset, bbox, attempts=6):
    params = {
        'where': '1=1', 'geometry': '%.6f,%.6f,%.6f,%.6f' % bbox,
        'geometryType': 'esriGeometryEnvelope', 'inSR': '4326', 'spatialRel': 'esriSpatialRelIntersects',
        'outFields': 'ListEntry,Name,Grade,hyperlink,Easting,Northing', 'returnGeometry': 'true', 'outSR': '4326',
        'orderByFields': 'OBJECTID ASC', 'resultOffset': offset, 'resultRecordCount': 2000, 'f': 'geojson',
    }
    url = QUERY + '?' + urllib.parse.urlencode(params)
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                d = json.loads(r.read())
            if 'features' not in d:
                raise RuntimeError('unexpected response: %s' % str(d)[:160])
            return d['features']
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(min(15, 2 + i * 2))
    raise RuntimeError('could not fetch NHLE page at offset %d: %s' % (offset, last))


def build(map_path):
    m = json.load(open(map_path))
    lat0, lon0, half = m['c']['lat'], m['c']['lon'], m['c']['half']
    kx = 111320 * math.cos(math.radians(lat0))
    ky = 110540
    s, north = lat0 - (half + 10) / ky, lat0 + (half + 10) / ky
    west, e = lon0 - (half + 10) / kx, lon0 + (half + 10) / kx
    bbox = (west, s, e, north)
    points, pages, seen = [], 0, set()
    while True:
        fs = fetch_page(pages * 2000, bbox)
        pages += 1
        for f in fs:
            pr = f.get('properties') or {}
            geom = f.get('geometry') or {}
            coords = geom.get('coordinates') or []
            if geom.get('type') == 'Point':
                coords = [coords]
            for lon, lat in coords:
                x, z = (lon - lon0) * kx, (lat0 - lat) * ky
                if abs(x) > half - 10 or abs(z) > half - 10:
                    continue
                key = (pr.get('ListEntry'), round(x, 1), round(z, 1))
                if key in seen:
                    continue
                seen.add(key)
                points.append({
                    'id': pr.get('ListEntry') or 0, 'name': title_name(pr.get('Name') or ''),
                    'grade': (pr.get('Grade') or '').strip(), 'x': round(x, 1), 'z': round(z, 1),
                })
        print('  page %d: %d features, %d points in map so far' % (pages, len(fs), len(points)), flush=True)
        if len(fs) < 2000:
            break
        time.sleep(0.2)
    points.sort(key=lambda r: (r['id'], r['x'], r['z']))
    return {
        'format': 'gtl-layers/listed-buildings/1', 'version': 1,
        'source': 'Historic England National Heritage List for England (NHLE), ArcGIS FeatureServer',
        'attribution': 'Contains Historic England data (c) Crown copyright and database right. Open Government Licence v3.0.',
        'fetched': datetime.date.today().isoformat(),
        'map': {'lat': lat0, 'lon': lon0, 'half': half},
        'stats': {'points': len(points), 'pages': pages, 'grades': {g: sum(1 for p in points if p['grade'] == g) for g in sorted(set(p['grade'] for p in points))}},
        'buildings': points,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--map', default='westminster/map.json')
    ap.add_argument('--out', default='westminster/layers/listed_buildings.json')
    args = ap.parse_args(argv)
    data = build(args.map)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, separators=(',', ':'), ensure_ascii=False)
        fh.write('\n')
    print('wrote %d listed points across %d pages to %s (%.1f KB)' % (data['stats']['points'], data['stats']['pages'], args.out, os.path.getsize(args.out) / 1e3))
    print('grades:', data['stats']['grades'])


if __name__ == '__main__':
    main()
