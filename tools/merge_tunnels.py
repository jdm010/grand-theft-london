#!/usr/bin/env python3
"""Merge OSM tunnel ways into westminster/map.json.

OpenStreetMap queries for road tunnels are fetched separately (Overpass: way["highway"]["tunnel"] in the map bbox).
This script:
  * adds missing short passages (tunnel=building_passage / covered) to the surface roads `r` so streets
    continue through arches instead of stopping either side of a building;
  * records vehicular tunnels (tunnel=yes) in `rt` as [line, width, name, kind, layer] so the renderer
    can build real tunnel portals and covered mouths instead of surface roads ending abruptly.

Usage: python3 tools/merge_tunnels.py westminster/map.json tunnels_overpass.json
"""
import json, math, sys
from collections import defaultdict

ROAD_W = {'motorway': 14, 'trunk': 14, 'primary': 12, 'secondary': 10, 'tertiary': 9, 'residential': 7, 'unclassified': 7,
          'living_street': 6, 'service': 5, 'pedestrian': 6, 'motorway_link': 14, 'trunk_link': 14, 'primary_link': 12,
          'secondary_link': 10, 'tertiary_link': 9}

def main(path, tunnels_path):
    m = json.load(open(path)); d = json.load(open(tunnels_path))
    lat0, lon0 = m['c']['lat'], m['c']['lon']
    kx = 111320 * math.cos(math.radians(lat0)); ky = 110540; half = m['c']['half']
    vset = defaultdict(set)
    for i, (line, w) in enumerate(m['r']):
        for q in line: vset[(round(q[0]), round(q[1]))].add(w)
    rt = m.setdefault('rt', [])
    existing_rt = {(r[2], round(r[0][0][0]), round(r[0][0][1]), round(r[0][-1][0]), round(r[0][-1][1])) for r in rt}
    added_roads = 0; added_tunnels = 0
    rn = m.setdefault('rn', {})
    for el in d.get('elements', []):
        t = el.get('tags', {}); hw = t.get('highway')
        if hw not in ROAD_W: continue
        w = ROAD_W[hw]
        if w < 5: continue
        tun = t.get('tunnel', '')
        if tun not in ('yes', 'building_passage', 'covered', 'passage'): continue
        geo = el.get('geometry') or []
        if len(geo) < 2: continue
        pts = [(round((g['lon'] - lon0) * kx, 1), round(-(g['lat'] - lat0) * ky, 1)) for g in geo]
        if not any(abs(x) < half + 60 and abs(z) < half + 60 for x, z in pts): continue
        pts = [(x, z) for x, z in pts if abs(x) < half + 60 and abs(z) < half + 60]
        if len(pts) < 2: continue
        name = t.get('name', '')
        layer = t.get('layer')
        if tun == 'yes':
            key = (name, round(pts[0][0]), round(pts[0][1]), round(pts[-1][0]), round(pts[-1][1]))
            if key in existing_rt: continue
            existing_rt.add(key)
            rt.append([[[round(x, 1), round(z, 1)] for x, z in pts], w, name, tun, layer])
            added_tunnels += 1
        else:
            hits = sum(1 for x, z in pts if w in vset.get((round(x), round(z)), set()))
            if hits >= max(1, len(pts) // 2): continue   # already present as a surface road
            idx = len(m['r'])
            m['r'].append([[[round(x, 1), round(z, 1)] for x, z in pts], w])
            if name: rn[str(idx)] = name
            for x, z in pts: vset[(round(x), round(z))].add(w)
            added_roads += 1
    json.dump(m, open(path, 'w'), separators=(',', ':'))
    print(f'added {added_roads} surface passages to roads, {added_tunnels} tunnel ways to rt (total rt {len(rt)})')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
