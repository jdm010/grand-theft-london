"""Mark the one-way streets in a map, from an Overpass download of the area's one-way ways and roundabouts.

Usage: python3 tools/one_way.py map.json oneway.json      adds ow {road index: 1 with the line, -1 against it}
The download is the answer to:  way["highway"]["oneway"~"^(yes|-1|1|true)$"] and
way["highway"]["junction"~"^(roundabout|circular)$"] over the map's square, printed with `out tags geom`.
Map data (c) OpenStreetMap contributors, ODbL.
"""
import json, math, sys

CELL = 40


def main(path, raw):
    m = json.load(open(path)); c = m['c']
    kx = 111320 * math.cos(math.radians(c['lat'])); ky = 110540
    grid, ways = {}, []
    for el in json.load(open(raw))['elements']:
        t = el.get('tags', {}); o = t.get('oneway')
        sign = -1 if o == '-1' else 1 if o in ('yes', '1', 'true') or (o is None and t.get('junction') in ('roundabout', 'circular')) else 0
        if not sign or el['type'] != 'way': continue
        p = [((g['lon'] - c['lon']) * kx, -(g['lat'] - c['lat']) * ky) for g in el.get('geometry', [])]
        if len(p) < 2: continue
        w = len(ways); ways.append((p, sign))
        for i in range(len(p) - 1):
            a, b = p[i], p[i + 1]
            for u in range(int(min(a[0], b[0]) - 3) // CELL, int(max(a[0], b[0]) + 3) // CELL + 1):
                for v in range(int(min(a[1], b[1]) - 3) // CELL, int(max(a[1], b[1]) + 3) // CELL + 1):
                    grid.setdefault((u, v), set()).add((w, i))

    def where(q):
        """every one-way within a metre and a half of a point: way -> distance travelled along it there"""
        found = {}
        for w, i in grid.get((int(q[0]) // CELL, int(q[1]) // CELL), ()):
            p = ways[w][0]; a, b = p[i], p[i + 1]; dx, dz = b[0] - a[0], b[1] - a[1]; l2 = dx * dx + dz * dz or 1
            k = max(0, min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / l2))
            d = math.hypot(a[0] + dx * k - q[0], a[1] + dz * k - q[1])
            if d < 1.5 and (w not in found or d < found[w][0]): found[w] = (d, i + k)
        return found

    out = {}
    for n, (line, *_) in enumerate(m['r']):
        pts = []
        for a, b in zip(line, line[1:]):                 # corners and halfway points: a crossing street cannot pass both
            pts += [a, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)]
        pts.append(line[-1])
        hits = [where(q) for q in pts]
        common = set(hits[0]).intersection(*hits[1:])
        if not common: continue
        w = min(common, key=lambda k: sum(h[k][0] for h in hits))
        run = hits[-1][w][1] - hits[0][w][1]
        if abs(run) < 1e-3:                              # a closed ring: judge by the first step instead
            run = hits[1][w][1] - hits[0][w][1]
        elif len(ways[w][0]) > 2 and ways[w][0][0] == ways[w][0][-1] and abs(run) > (len(ways[w][0]) - 1) / 2:
            run = -run
        if run: out[str(n)] = ways[w][1] * (1 if run > 0 else -1)
    m['ow'] = out
    json.dump(m, open(path, 'w'), separators=(',', ':'))
    print(len(out), 'of', len(m['r']), 'road pieces are one-way, from', len(ways), 'mapped ways')


if __name__ == '__main__':
    main(*sys.argv[1:3])
