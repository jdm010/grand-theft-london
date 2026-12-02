"""Fetch extra OpenStreetMap detail for a map made by fetch_osm.py: bridges and street furniture.

Usage: python3 tools/fetch_extras.py map.json raw_cache.json
Map data (c) OpenStreetMap contributors, ODbL.
"""
import json, math, os, sys, time, urllib.parse, urllib.request


# Public Overpass instances (see wiki.openstreetmap.org/wiki/Overpass_API). One query at a time, small timeout and
# maxsize so the server can admit it, an identifying User-Agent, and backoff between retries.
MIRRORS = ['https://ovp.dresel.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass-api.de/api/interpreter']

def fetch(q):
    for attempt in range(24):
        url = MIRRORS[attempt % len(MIRRORS)]
        try:
            req = urllib.request.Request(url, data=urllib.parse.urlencode({'data': q}).encode(), headers={'User-Agent': 'game-map-builder/1.0 (hobby project)'})
            return json.loads(urllib.request.urlopen(req, timeout=180).read())
        except Exception as ex:
            print('  overpass busy (%s), retrying...' % ex); time.sleep(min(30, 5 * (attempt + 1)))
    sys.exit('Overpass unavailable, try again later')


def main(path, cache):
    m = json.load(open(path)); c = m['c']; lat0, lon0, half = c['lat'], c['lon'], c['half']
    kx = 111320 * math.cos(math.radians(lat0)); ky = 110540
    s, n = lat0 - (half + 100) / ky, lat0 + (half + 100) / ky; w, e = lon0 - (half + 100) / kx, lon0 + (half + 100) / kx
    k = max(1, int(math.ceil((n - s) * ky / 2100)))
    seen = {}
    for i in range(k):
        for j in range(k):
            part = '%s.%d_%d_of%d' % (cache, i, j, k)
            if os.path.exists(part): els = json.load(open(part))
            else:
                bb = '%.5f,%.5f,%.5f,%.5f' % (s + (n - s) * i / k, w + (e - w) * j / k, s + (n - s) * (i + 1) / k, w + (e - w) * (j + 1) / k)
                els = fetch(f'''[out:json][timeout:90][maxsize:268435456];
(
  way["bridge"]["highway"]({bb}); way["bridge"]["railway"~"^(rail|light_rail)$"]({bb});
  node["highway"~"^(street_lamp|traffic_signals|bus_stop)$"]({bb});
  node["amenity"~"^(bench|waste_basket)$"]({bb}); node["barrier"="bollard"]({bb});
  way["barrier"~"^(fence|wall|railing|guard_rail|hedge)$"]({bb});
  way["highway"="steps"]({bb});
);
out geom;''')['elements']
                json.dump(els, open(part, 'w'))
            for el in els: seen[(el['type'], el['id'])] = el
            print('  extras tile', i * k + j + 1, 'of', k * k, flush=True)
    d = {'elements': list(seen.values())}
    P = lambda g: [(g['lon'] - lon0) * kx, -(g['lat'] - lat0) * ky]
    inb = lambda q, p=0: abs(q[0]) < half + p and abs(q[1]) < half + p
    x = {'lamp': [], 'signal': [], 'bus': [], 'bench': [], 'bin': [], 'bollard': [], 'fence': [], 'wall': [], 'hedge': [], 'steps': []}
    bridges = []
    kinds = {'street_lamp': 'lamp', 'traffic_signals': 'signal', 'bus_stop': 'bus', 'bench': 'bench', 'waste_basket': 'bin', 'bollard': 'bollard'}
    for el in d['elements']:
        t = el.get('tags', {})
        if el['type'] == 'node':
            k = kinds.get(t.get('highway')) or kinds.get(t.get('amenity')) or kinds.get(t.get('barrier'))
            q = P(el)
            if k and inb(q): x[k].append([round(q[0], 1), round(q[1], 1)])
            continue
        if 'geometry' not in el: continue
        line = [P(g) for g in el['geometry']]
        if 'bridge' in t and t['bridge'] != 'no':
            bridges.append({'p': [q for q in line if inb(q, 60)], 'hw': t.get('highway'), 'rail': t.get('railway'), 'name': t.get('bridge:name') or t.get('name', '')})
        elif t.get('highway') == 'steps':
            p = [[round(a, 1), round(b, 1)] for a, b in line if inb([a, b])]
            if len(p) > 1: x['steps'].append(p)
        elif 'barrier' in t:
            k = {'fence': 'fence', 'railing': 'fence', 'guard_rail': 'fence', 'wall': 'wall', 'hedge': 'hedge'}[t['barrier']]
            p = [[round(a, 1), round(b, 1)] for a, b in line if inb([a, b])]
            if len(p) > 1: x[k].append(p)
    m['x'] = x; m['bw'] = bridges
    json.dump(m, open(path, 'w'), separators=(',', ':'))
    print({k: len(v) for k, v in x.items()}, 'bridge ways', len(bridges))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
