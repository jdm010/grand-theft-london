"""Gives every tree in the map a species, and adds the ones the laser survey missed.

Data: "London Public Realm Trees", Greater London Authority / GiGL, Open Government Licence v3.
Each tree becomes [x, z, height, kind] (found by laser survey) or [x, z, height, kind, 1] (added from
the council records). Safe to run again. Kinds: 0 plane or maple, 1 other tall broadleaf,
2 small round tree (cherry, apple, whitebeam), 3 narrow light tree (birch, poplar).
Usage: python -I tools/tree_species.py <Borough_tree_list.csv> [game_dir=westminster]
"""
import collections, csv, json, math, os, re, sys

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', sys.argv[2] if len(sys.argv) > 2 else 'westminster', 'map.json')
data = json.load(open(path))
c = data['c']
kx, ky = 111320 * math.cos(math.radians(c['lat'])), 110540
KIND = {'plane': 0, 'maple': 0, 'sycamore': 0, 'cherry': 2, 'apple': 2, 'pear': 2, 'plum': 2, 'whitebeam': 2, 'rowan': 2,
        'hawthorn': 2, 'thorn': 2, 'magnolia': 2, 'crab': 2, 'birch': 3, 'poplar': 3}


def hash01(a, b):
    s = math.sin(a * 12.9898 + b * 78.233) * 43758.5453
    return s - math.floor(s)


def metres(text):
    nums = [float(v) for v in re.findall(r'\d+(?:\.\d+)?', text or '')]
    return sum(nums[:2]) / len(nums[:2]) if nums else None


def kind_of(row):
    g = (row.get('common_genus') or '').strip().lower()
    if g in ('', 'na', 'not provided', 'unknown', 'other'):
        return None
    return next((k for word, k in KIND.items() if word in g), 1)


class Grid:
    def __init__(self):
        self.cells = collections.defaultdict(list)

    def add(self, x, z, v):
        self.cells[(int(x // 15), int(z // 15))].append((x, z, v))

    def nearest(self, x, z, reach):
        best, bd, r = None, reach, int(reach // 15) + 1
        for i in range(-r, r + 1):
            for j in range(-r, r + 1):
                for a, b, v in self.cells.get((int(x // 15) + i, int(z // 15) + j), ()):
                    d = math.hypot(a - x, b - z)
                    if d < bd:
                        best, bd = v, d
        return best


rows = []
for r in csv.DictReader(open(sys.argv[1], encoding='utf-8-sig', errors='replace')):
    try:
        x, z = (float(r['lon']) - c['lon']) * kx, -(float(r['lat']) - c['lat']) * ky
    except (ValueError, KeyError):
        continue
    if abs(x) < c['half'] and abs(z) < c['half']:
        h = metres(r.get('height_m'))
        if not h:
            w = metres(r.get('canopy_m'))
            h = w * 1.3 if w else 6
        rows.append((round(x, 1), round(z, 1), round(min(max(h, 4), 28)), kind_of(r)))

survey = [t[:3] for t in data['t'] if len(t) < 5]
records, scanned = Grid(), Grid()
for x, z, h, k in rows:
    if k is not None:
        records.add(x, z, k)
for x, z, h in survey:
    scanned.add(x, z, 1)


def usual(x, z):
    v = hash01(x, z)
    return 0 if v < 0.45 else 1 if v < 0.79 else 2 if v < 0.95 else 3


trees = []
for x, z, h in survey:
    k = records.nearest(x, z, 8)
    if k is None:  # no record for this one: take after a neighbour, but not always
        k = records.nearest(x, z, 30)
        if k is None or hash01(z, x) < 0.2:
            k = usual(x, z)
    trees.append([x, z, h, k])
added = 0
for x, z, h, k in rows:
    if scanned.nearest(x, z, 5.5) is None:
        trees.append([x, z, h, usual(x, z) if k is None else k, 1])
        scanned.add(x, z, 1)
        added += 1
data['t'] = trees
json.dump(data, open(path, 'w'), separators=(',', ':'))
print(len(rows), 'records in the map;', len(survey), 'survey trees;', added, 'added; total', len(trees))
print('kinds', sorted(collections.Counter(t[3] for t in trees).items()))
