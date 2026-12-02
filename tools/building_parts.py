"""Merge OpenStreetMap 3D building parts into a map: towers, domes, wings, setbacks, roof shapes and colours.

Usage: python3 -I tools/building_parts.py <building_parts.json> [game_dir=westminster]
Adds bp = [[building index, replaces (1) or adds to (0) the survey shape, [part, ...]]] to map.json, where
part = [outline, from_height, eaves_height, top_height, roof shape, wall colour, roof colour, slope bearing].
Map data (c) OpenStreetMap contributors, ODbL. Safe to run again.
"""
import collections, json, math, os, re, sys

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', sys.argv[2] if len(sys.argv) > 2 else 'westminster', 'map.json')
M = json.load(open(path))
els = json.load(open(sys.argv[1]))['elements']
c = M['c']
kx, ky = 111320 * math.cos(math.radians(c['lat'])), 110540
NAMED = {'white': '#e8e4da', 'cream': '#e2d6b8', 'beige': '#d6c4a0', 'brown': '#8f5e45', 'red': '#a9503c', 'orange': '#bd6f48',
         'yellow': '#d9bf80', 'grey': '#b3b2ac', 'gray': '#b3b2ac', 'lightgrey': '#cfcec8', 'lightgray': '#cfcec8',
         'darkgrey': '#76777a', 'darkgray': '#76777a', 'black': '#57575a', 'blue': '#8aa0b4', 'green': '#8aa58a',
         'pink': '#d9b0a4', 'tan': '#c9ab7c', 'silver': '#c8cdd0', 'gold': '#c9a84c', 'maroon': '#7a3b36'}
WALL = {'brick': '#a8583f', 'stone': '#d4c9ae', 'limestone': '#ddd5bf', 'sandstone': '#d2b98a', 'concrete': '#bdbab2',
        'plaster': '#e8e3d4', 'stucco': '#e8e3d4', 'glass': '#b9c6cd', 'metal': '#b9bec1', 'wood': '#8a6a4c'}
ROOF = {'copper': '#6f9f8a', 'lead': '#8b9499', 'metal': '#8b9499', 'slate': '#5d636b', 'tiles': '#8a5a48', 'roof_tiles': '#8a5a48',
        'glass': '#4a6270', 'stone': '#c9bea3', 'concrete': '#9c9a94', 'gold': '#c9a84c', 'thatch': '#8d7a55'}
COMPASS = {k: i * 22.5 for i, k in enumerate('N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW'.split())}


def num(v):
    m = re.match(r"\s*(-?\d+(?:\.\d+)?)", str(v or ''))
    return float(m.group(1)) if m else None


def colour(raw, material, table):
    r = str(raw or '').lower().replace(' ', '').replace('_', '').replace('-', '')
    if re.fullmatch(r'#[0-9a-f]{6}', r):
        return r
    if re.fullmatch(r'#[0-9a-f]{3}', r):
        return '#' + ''.join(x * 2 for x in r[1:])
    return NAMED.get(r) or table.get(str(material or '').lower())


def pip(p, x, z):
    hit = False
    for i in range(len(p)):
        a, b = p[i], p[i - 1]
        if (a[1] > z) != (b[1] > z) and x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]:
            hit = not hit
    return hit


def area(p):
    return abs(sum(p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1] for i in range(len(p)))) / 2


def rings(e):
    if e['type'] == 'way':
        return [e.get('geometry') or []]
    segs = [[(g['lon'], g['lat']) for g in m['geometry']] for m in e.get('members', []) if m.get('role') in ('outer', '') and m.get('geometry')]
    out = []
    while segs:
        ring = segs.pop()
        grew = True
        while ring[0] != ring[-1] and grew:
            grew = False
            for i, s in enumerate(segs):
                if s[0] == ring[-1] or s[-1] == ring[-1]:
                    ring += (s if s[0] == ring[-1] else s[::-1])[1:]
                    segs.pop(i)
                    grew = True
                    break
        if ring[0] == ring[-1]:
            out.append([{'lon': a, 'lat': b} for a, b in ring])
    return out


B = M['b']
grid = collections.defaultdict(list)
for i, b in enumerate(B):
    xs, zs = [q[0] for q in b[0]], [q[1] for q in b[0]]
    for gx in range(int(min(xs) // 50), int(max(xs) // 50) + 1):
        for gz in range(int(min(zs) // 50), int(max(zs) // 50) + 1):
            grid[gx, gz].append(i)
survey = {e[0]: e[1] for e in M.get('lb', [])}
found = collections.defaultdict(list)
for e in els:
    t = e.get('tags', {})
    if t.get('building:part') == 'no' or t.get('location') == 'underground' or str(t.get('layer', '0')).startswith('-'):
        continue
    for ring in rings(e):
        p = [[round((g['lon'] - c['lon']) * kx, 1), round(-(g['lat'] - c['lat']) * ky, 1)] for g in ring]
        if len(p) > 1 and p[0] == p[-1]:
            p = p[:-1]
        if len(p) < 3 or area(p) < 1.5:
            continue
        # the owner is whichever outline holds most of the part's corners (pulled slightly inwards)
        cx, cz = sum(q[0] for q in p) / len(p), sum(q[1] for q in p) / len(p)
        votes = collections.Counter()
        for q in p + [[cx, cz]]:
            x, z = q[0] * 0.92 + cx * 0.08, q[1] * 0.92 + cz * 0.08
            for i in grid.get((int(x // 50), int(z // 50)), ()):
                if pip(B[i][0], x, z):
                    votes[i] += 1
                    break
        if not votes or votes.most_common(1)[0][1] < len(p) * 0.4:
            continue
        i = votes.most_common(1)[0][0]
        xs, zs = [q[0] for q in p], [q[1] for q in p]
        width = max(2.0, min(max(xs) - min(xs), max(zs) - min(zs)))
        shape = (t.get('roof:shape') or 'flat').lower()
        rise = num(t.get('roof:height'))
        if rise is None and num(t.get('roof:levels')):
            rise = num(t.get('roof:levels')) * 3.0
        if shape == 'flat':
            rise = 0.0
        elif rise is None:
            rise = {'dome': width / 2, 'onion': width * 0.7, 'pyramidal': min(width * 0.6, 8), 'skillion': 1.4}.get(shape, min(width * 0.3, 4.5))
        low = num(t.get('min_height'))
        if low is None:
            low = (num(t.get('building:min_level')) or 0) * 3.4
        top = num(t.get('height'))
        told = top is not None
        if top is None and num(t.get('building:levels')) is not None:
            top = num(t.get('building:levels')) * 3.4 + rise + 0.6
            told = True
        if top is None:
            top = survey.get(i, B[i][1])
        top = min(top, 320.0)
        if top - low < 0.4:
            continue
        rise = min(rise, top - low)
        mat, rmat = t.get('building:material'), t.get('roof:material')
        bearing = t.get('roof:direction')
        bearing = COMPASS.get(str(bearing).upper(), num(bearing))
        found[i].append((told, [p, round(low, 1), round(top - rise, 1), round(top, 1), shape if rise > 0.2 else 'flat',
                                colour(t.get('building:colour'), mat, WALL) or 0,
                                colour(t.get('roof:colour'), rmat, ROOF) or 0, -1 if bearing is None else round(bearing)]))

out = []
whole = 0
for i, parts in sorted(found.items()):
    foot = B[i][0]
    xs, zs = [q[0] for q in foot], [q[1] for q in foot]
    step = max(1.0, math.sqrt(area(foot) / 400))
    inside = covered = 0
    z = min(zs) + step / 2
    while z < max(zs):
        x = min(xs) + step / 2
        while x < max(xs):
            if pip(foot, x, z):
                inside += 1
                covered += any(told and q[1] < 6 and pip(q[0], x, z) for told, q in parts)
            x += step
        z += step
    full = inside > 0 and covered / inside >= 0.72
    if full:
        keep = [q for _, q in parts]
        whole += 1
    else:  # only some of it is described: add the pieces that stand proud of the surveyed shape
        keep = [q for told, q in parts if told and q[3] > survey.get(i, B[i][1]) + 1.5]
    if keep:
        keep.sort(key=lambda q: -area(q[0]))
        out.append([i, 1 if full else 0, keep])
M['bp'] = out
json.dump(M, open(path, 'w'), separators=(',', ':'))
print(len(found), 'buildings have parts;', whole, 'fully described;', len(out), 'used;', sum(len(o[2]) for o in out), 'parts')
