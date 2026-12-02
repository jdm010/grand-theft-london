"""Download OpenStreetMap's 3D building parts for a map's area.

Usage: python3 -I tools/fetch_parts.py <map.json> <out building_parts.json>
Parts are how mappers describe towers, domes, wings and setbacks (Simple 3D Buildings).
Map data (c) OpenStreetMap contributors, ODbL.
"""
import json, math, sys, time, urllib.parse, urllib.request

MIRRORS = ['https://ovp.dresel.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass-api.de/api/interpreter']
c = json.load(open(sys.argv[1]))['c']
kx, ky = 111320 * math.cos(math.radians(c['lat'])), 110540
bb = '%.5f,%.5f,%.5f,%.5f' % (c['lat'] - c['half'] / ky, c['lon'] - c['half'] / kx, c['lat'] + c['half'] / ky, c['lon'] + c['half'] / kx)
q = f"""[out:json][timeout:180][maxsize:268435456];
(way["building:part"]({bb}); relation["building:part"]({bb}););
out geom;"""
for attempt in range(18):
    url = MIRRORS[attempt % len(MIRRORS)]
    try:
        req = urllib.request.Request(url, data=urllib.parse.urlencode({'data': q}).encode(), headers={'User-Agent': 'game-map-builder/1.0 (hobby project)'})
        raw = urllib.request.urlopen(req, timeout=240).read()
        els = json.loads(raw)['elements']
        if not els: raise ValueError('empty answer')
        open(sys.argv[2], 'wb').write(raw)
        print(len(els), 'parts,', round(len(raw) / 1e6, 2), 'MB from', url.split('/')[2]); break
    except Exception as ex:
        print('  busy (%s), retrying...' % ex, flush=True); time.sleep(min(30, 5 * (attempt + 1)))
else:
    sys.exit('Overpass unavailable, try again later')
