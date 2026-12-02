"""Add street names to a map from the raw OpenStreetMap pieces cached by fetch_osm.py.

Usage: python3 tools/street_names.py map.json <cache prefix>      adds rn {road index: name}
Map data (c) OpenStreetMap contributors, ODbL.
"""
import glob, json, math, sys


def main(path, prefix):
    m = json.load(open(path)); c = m['c']
    kx = 111320 * math.cos(math.radians(c['lat'])); ky = 110540
    pad = c['half'] + 60
    index = {}
    for i, (line, w) in enumerate(m['r']):
        index.setdefault((tuple(line[0]), tuple(line[-1]), len(line)), []).append(i)
    names, seen = {}, set()
    for f in glob.glob(prefix + '.part*.json'):
        for el in json.load(open(f)):
            t = el.get('tags', {})
            if el['type'] != 'way' or 'highway' not in t or 'name' not in t or el['id'] in seen: continue
            seen.add(el['id'])
            p = [[round((g['lon'] - c['lon']) * kx, 1), round(-(g['lat'] - c['lat']) * ky, 1)] for g in el.get('geometry', [])]
            p = [(round(x), round(z)) for x, z in p if abs(x) < pad and abs(z) < pad]
            if len(p) < 2: continue
            for i in index.get((p[0], p[-1], len(p)), []): names[str(i)] = t['name']
    m['rn'] = names
    json.dump(m, open(path, 'w'), separators=(',', ':'))
    print(len(names), 'road pieces named,', len(set(names.values())), 'distinct streets')


if __name__ == '__main__':
    main(*sys.argv[1:3])
