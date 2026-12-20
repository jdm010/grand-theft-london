"""Fetch an OpenStreetMap area and convert it to the game's compact map format (metres, x east, z south).

Usage: python3 tools/fetch_osm.py <lat> <lon> <half_size_m> <out.json>
Output keys: b buildings [[poly, height, name?]], r roads [[line, width]], rt road tunnels [[line, width, name, kind, layer]],
             w water polys, g green polys, rl elevated light rail lines, pts named landmarks [[name, x, z, kind]], c {lat, lon, half},
             wr indices of the water polygons that are the tidal river
Large areas are fetched as a grid of smaller queries (cached beside the output) and merged.
Map data (c) OpenStreetMap contributors, ODbL.
"""
import json, math, os, sys, time, urllib.parse, urllib.request

LANDMARKS = ["St Paul's Cathedral", "Tate Modern", "The Shard", "Marble Arch", "Wellington Arch", "Covent Garden", "Piccadilly Circus", "Leicester Square", "British Museum", "Lambeth Bridge", "Waterloo Bridge", "Blackfriars Bridge", "Vauxhall Bridge", "Elizabeth Tower", "Nelson's Column", "London Eye", "Victoria Memorial", "Westminster Abbey",
             "Buckingham Palace", "Palace of Westminster", "Houses of Parliament", "Horse Guards", "The Cenotaph",
             "Admiralty Arch", "National Gallery", "Westminster Bridge", "Big Ben", "10 Downing Street",
             "Trafalgar Square", "St James's Park", "Parliament Square", "Downing Street", "Westminster Cathedral",
             "One Canada Square"]
ROAD_W = {'motorway': 14, 'trunk': 14, 'primary': 12, 'secondary': 10, 'tertiary': 9, 'residential': 7,
          'unclassified': 7, 'living_street': 6, 'service': 5, 'pedestrian': 6, 'footway': 3}


# Public Overpass instances (see wiki.openstreetmap.org/wiki/Overpass_API). One query at a time, small timeout and
# maxsize so the server can admit it, an identifying User-Agent, and backoff between retries.
MIRRORS = ['https://ovp.dresel.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass-api.de/api/interpreter']

def query(bb, names, cache):
    if os.path.exists(cache): return json.load(open(cache))
    q = f"""[out:json][timeout:90][maxsize:268435456];
(
  way["building"]({bb}); relation["building"]({bb});
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|service|pedestrian|living_street|footway|motorway_link|trunk_link|primary_link|secondary_link)$"]({bb});
  way["natural"="water"]({bb}); relation["natural"="water"]({bb});
  way["leisure"~"^(park|garden)$"]({bb}); way["landuse"="grass"]({bb}); relation["leisure"="park"]({bb});
  way["railway"="light_rail"]({bb});
  nwr["name"~"^({names})$"]({bb});
);
out geom;"""
    for attempt in range(24):  # public Overpass servers are busy at times: retry and rotate mirrors
        url = MIRRORS[attempt % len(MIRRORS)]
        try:
            req = urllib.request.Request(url, data=urllib.parse.urlencode({'data': q}).encode(), headers={'User-Agent': 'game-map-builder/1.0 (hobby project)'})
            els = json.loads(urllib.request.urlopen(req, timeout=200).read())['elements']
            json.dump(els, open(cache, 'w')); return els
        except Exception as ex:
            print('  overpass busy (%s), retrying...' % ex, flush=True); time.sleep(min(30, 5 * (attempt + 1)))
    sys.exit('Overpass unavailable, try again later')


def main(lat0, lon0, half, out, cache=None):
    kx = 111320 * math.cos(math.radians(lat0)); ky = 110540
    pad = half + 150
    s, n = lat0 - pad / ky, lat0 + pad / ky
    w, e = lon0 - pad / kx, lon0 + pad / kx
    names = '|'.join(x.replace("'", "\\'") for x in LANDMARKS)
    k = max(1, int(math.ceil((n - s) * ky / 1600)))
    seen = {}
    for i in range(k):
        for j in range(k):
            bb = '%.5f,%.5f,%.5f,%.5f' % (s + (n - s) * i / k, w + (e - w) * j / k, s + (n - s) * (i + 1) / k, w + (e - w) * (j + 1) / k)
            for el in query(bb, names, '%s.part%d_%d_of%d.json' % (cache or out, i, j, k)):
                seen[(el['type'], el['id'])] = el
            print('  tile', i * k + j + 1, 'of', k * k, flush=True)
    d = {'elements': list(seen.values())}

    P = lambda g: [round((g['lon'] - lon0) * kx, 1), round(-(g['lat'] - lat0) * ky, 1)]

    def stitch(ways):
        rings, ws = [], [list(x) for x in ways if len(x) > 1]
        while ws:
            r = ws.pop(0); changed = True
            while r[0] != r[-1] and changed:
                changed = False
                for i, x in enumerate(ws):
                    if x[0] == r[-1]: r += x[1:]
                    elif x[-1] == r[-1]: r += x[::-1][1:]
                    elif x[-1] == r[0]: r = x + r[1:]
                    elif x[0] == r[0]: r = x[::-1] + r[1:]
                    else: continue
                    ws.pop(i); changed = True; break
            rings.append(r)
        return rings

    def num(v):
        try: return float(str(v).split()[0].replace('m', ''))
        except Exception: return None

    def clip(poly, L):
        def c(pts, inside, inter):
            o = []
            for i in range(len(pts)):
                a, b = pts[i - 1], pts[i]
                if inside(b):
                    if not inside(a): o.append(inter(a, b))
                    o.append(b)
                elif inside(a): o.append(inter(a, b))
            return o
        ix = lambda v: (lambda a, b: [v, a[1] + (b[1] - a[1]) * (v - a[0]) / (b[0] - a[0])])
        iz = lambda v: (lambda a, b: [a[0] + (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]), v])
        p = poly
        for ins, it in [(lambda q: q[0] >= -L, ix(-L)), (lambda q: q[0] <= L, ix(L)), (lambda q: q[1] >= -L, iz(-L)), (lambda q: q[1] <= L, iz(L))]:
            if not p: break
            p = c(p, ins, it)
        return [[round(x, 1), round(z, 1)] for x, z in p]

    out_d = {'b': [], 'r': [], 'w': [], 'wr': [], 'g': [], 'rl': [], 'rt': [], 'pts': [], 'c': {'lat': lat0, 'lon': lon0, 'half': half}}
    inb = lambda p: all(abs(x) < half and abs(z) < half for x, z in p)
    seen_pts = set()
    for el in d['elements']:
        t = el.get('tags', {})
        if el['type'] == 'node':
            polys = [[P(el)]]
        elif el['type'] == 'way':
            if 'geometry' not in el: continue
            polys = [[P(g) for g in el['geometry']]]
        else:
            outs = [m['geometry'] for m in el.get('members', []) if m.get('role') in ('outer', '') and 'geometry' in m]
            polys = [[P(g) for g in r] for r in stitch([[{'lon': g['lon'], 'lat': g['lat']} for g in m] for m in outs])]
        name = t.get('name', '')
        if name in LANDMARKS and name not in seen_pts and polys and polys[0]:
            pts = [q for p in polys for q in p]
            cx = sum(q[0] for q in pts) / len(pts); cz = sum(q[1] for q in pts) / len(pts)
            if abs(cx) < half and abs(cz) < half:
                out_d['pts'].append([name, round(cx, 1), round(cz, 1), el['type']]); seen_pts.add(name)
        if el['type'] == 'node': continue
        if 'building' in t:
            if t.get('building') in ('roof', 'canopy') or t.get('location') == 'underground': continue
            h = num(t.get('height')) or ((num(t.get('building:levels')) or 0) * 3.6) or 12
            for p in polys:
                p = p[:-1] if len(p) > 1 and p[0] == p[-1] else p
                if len(p) >= 3 and inb(p):
                    row = [[[round(x), round(z)] for x, z in p], round(h, 1)]
                    if name: row.append(name)
                    out_d['b'].append(row)
        elif 'highway' in t:
            wdt = ROAD_W.get(t['highway'].replace('_link', ''))
            if not wdt: continue
            tun = t.get('tunnel', '')
            if tun == 'yes':
                # vehicular tunnels: recorded separately so the renderer can build real portals instead of cutting the road
                if wdt < 5: continue
                p = [q for q in polys[0] if abs(q[0]) < half + 60 and abs(q[1]) < half + 60]
                if len(p) > 1: out_d['rt'].append([[[round(x, 1), round(z, 1)] for x, z in p], wdt, name, tun, t.get('layer')])
                continue
            if tun in ('building_passage', 'covered', 'passage'):
                # passages under buildings stay surface streets: the game cuts an arch through the building instead
                if wdt < 5: continue
                p = [q for q in polys[0] if abs(q[0]) < half + 60 and abs(q[1]) < half + 60]
                if len(p) > 1: out_d['r'].append([[[round(x, 1), round(z, 1)] for x, z in p], wdt])
                continue
            if str(t.get('layer', '0')).startswith('-'): continue
            p = [q for q in polys[0] if abs(q[0]) < half + 60 and abs(q[1]) < half + 60]
            if len(p) > 1: out_d['r'].append([[[round(x), round(z)] for x, z in p], wdt])
        elif t.get('natural') == 'water':
            for p in polys:
                c = clip(p[:-1] if p[0] == p[-1] else p, half)
                if len(c) >= 3:
                    if t.get('water') == 'river' or 'Thames' in name: out_d['wr'].append(len(out_d['w']))
                    out_d['w'].append(c)
        elif t.get('railway') == 'light_rail':
            if t.get('tunnel') != 'yes' and t.get('bridge') == 'yes':
                p = [q for q in polys[0] if abs(q[0]) < half and abs(q[1]) < half]
                if len(p) > 1: out_d['rl'].append(p)
        elif t.get('leisure') in ('park', 'garden') or t.get('landuse') == 'grass':
            for p in polys:
                c = clip(p[:-1] if p[0] == p[-1] else p, half)
                if len(c) >= 3: out_d['g'].append(c)
    json.dump(out_d, open(out, 'w'), separators=(',', ':'))
    print({k: len(v) for k, v in out_d.items() if isinstance(v, list)})
    print('landmarks:', [p[0] for p in out_d['pts']])


if __name__ == '__main__':
    main(float(sys.argv[1]), float(sys.argv[2]), float(sys.argv[3]), sys.argv[4], sys.argv[5] if len(sys.argv) > 5 else None)
