"""Add real-world details from OpenStreetMap to a map: shop and pub names, and building colour/material/roof tags.

Usage: python3 tools/real_tags.py map.json <cache prefix>
Adds sh [[x, z, name, kind]] and bt {building index: {c colour, m material, rs roof shape, rc roof colour, l levels}}.
Map data (c) OpenStreetMap contributors, ODbL.
"""
import json, math, os, sys, time, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_osm import MIRRORS

AMENITY = 'pub|bar|cafe|restaurant|fast_food|bank|pharmacy|post_office|theatre|cinema|ice_cream'


def query(bb, cache):
    if os.path.exists(cache): return json.load(open(cache))
    q = f"""[out:json][timeout:90][maxsize:268435456];
(
  nwr["shop"]["name"]({bb});
  nwr["amenity"~"^({AMENITY})$"]["name"]({bb});
  way["building"]["building:colour"]({bb}); way["building"]["building:material"]({bb});
  way["building"]["roof:shape"]({bb}); way["building"]["roof:colour"]({bb}); way["building"]["building:levels"]({bb});
);
out tags center;"""
    for attempt in range(18):
        url = MIRRORS[attempt % len(MIRRORS)]
        try:
            req = urllib.request.Request(url, data=urllib.parse.urlencode({'data': q}).encode(), headers={'User-Agent': 'game-map-builder/1.0 (hobby project)'})
            r = json.loads(urllib.request.urlopen(req, timeout=150).read())
            if 'remark' in r and 'error' in r['remark']: raise RuntimeError(r['remark'])
            json.dump(r['elements'], open(cache, 'w')); return r['elements']
        except Exception as ex:
            print('  overpass busy (%s), retrying...' % ex, flush=True); time.sleep(min(30, 5 * (attempt + 1)))
    sys.exit('Overpass unavailable, try again later')


def main(path, prefix):
    m = json.load(open(path)); c = m['c']; half = c['half']
    kx = 111320 * math.cos(math.radians(c['lat'])); ky = 110540
    k = int(math.ceil(2 * half / 1500)); step = 2 * half / k; seen = {}
    for i in range(k):
        for j in range(k):
            x0, z0 = -half + i * step, -half + j * step
            bb = '%.5f,%.5f,%.5f,%.5f' % (c['lat'] - (z0 + step) / ky, c['lon'] + x0 / kx, c['lat'] - z0 / ky, c['lon'] + (x0 + step) / kx)
            for el in query(bb, '%s.%d_%d_of%d.json' % (prefix, i, j, k)): seen[(el['type'], el['id'])] = el
            print('tile', i * k + j + 1, 'of', k * k, flush=True)
    grid = {}
    for n, (poly, *_) in enumerate(m['b']):
        cx = sum(q[0] for q in poly) / len(poly); cz = sum(q[1] for q in poly) / len(poly)
        grid.setdefault((int(cx // 50), int(cz // 50)), []).append((cx, cz, n, poly))

    def inside(p, x, z):
        r = False
        for a, b in zip(p, p[-1:] + p[:-1]):
            if (a[1] > z) != (b[1] > z) and x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]: r = not r
        return r

    shops, tags = [], {}
    for el in seen.values():
        t = el.get('tags', {}); g = el.get('center', el)
        if 'lat' not in g: continue
        x = round((g['lon'] - c['lon']) * kx, 1); z = round(-(g['lat'] - c['lat']) * ky, 1)
        if abs(x) > half or abs(z) > half: continue
        kind = t.get('shop') or (t.get('amenity') if t.get('amenity', '') in AMENITY.split('|') else None)
        if kind and t.get('name'): shops.append([x, z, t['name'][:34], kind])
        if 'building' in t:
            v = {a: t[b] for a, b in (('c', 'building:colour'), ('m', 'building:material'), ('rs', 'roof:shape'), ('rc', 'roof:colour'), ('l', 'building:levels')) if b in t}
            if not v: continue
            best = None
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    for cx, cz, n, poly in grid.get((int(x // 50) + di, int(z // 50) + dj), []):
                        d = math.hypot(cx - x, cz - z)
                        if d < 25 and (d < 4 or inside(poly, x, z)) and (best is None or d < best[0]): best = (d, n)
            if best: tags[str(best[1])] = v
    m['sh'] = shops; m['bt'] = tags
    json.dump(m, open(path, 'w'), separators=(',', ':'))
    print(len(shops), 'named shops and venues,', len(tags), 'buildings with real tags,', sum(1 for v in tags.values() if 'c' in v or 'm' in v), 'with colour or material')


if __name__ == '__main__':
    main(*sys.argv[1:3])
