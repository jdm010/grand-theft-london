#!/usr/bin/env python3
"""Remove duplicate and hidden-contained buildings from westminster/map.json.

OpenStreetMap sometimes maps the same building twice (a relation outline plus a way, or a
building plus an overlapping wing). Left alone these render as two coincident or nested
blocks. This script removes a building when:
  * it has the same footprint as another building (intersection >= 95% of the smaller,
    similar area), keeping the taller one and any name; or
  * it lies almost entirely inside a larger building and is no taller than that building
    (+2.5 m), so it is completely hidden anyway.

A tower or spire standing on a lower podium is kept: it is taller than the podium.

Usage: uv run --with shapely python tools/dedupe_buildings.py westminster/map.json [--dry]
"""
import json, sys
from collections import defaultdict
from shapely.geometry import Polygon

def main(path, dry=False):
    m = json.load(open(path)); B = m['b']
    polys, boxes = {}, {}
    for i, b in enumerate(B):
        p = Polygon(b[0]).buffer(0)
        if p.is_empty: continue
        polys[i] = p; boxes[i] = p.bounds
    grid = defaultdict(list)
    for i, bb in boxes.items():
        if polys[i].area < 150: continue
        for gx in range(int(bb[0] // 60), int(bb[2] // 60) + 1):
            for gz in range(int(bb[1] // 60), int(bb[3] // 60) + 1):
                grid[(gx, gz)].append(i)
    # larger first so duplicates are always tested against the surviving building
    order = sorted(polys, key=lambda i: -polys[i].area)
    removed = {}
    for i in order:
        if i in removed: continue
        a = polys[i]
        if a.area < 150: continue
        bb = boxes[i]
        cands = set()
        for gx in range(int(bb[0] // 60), int(bb[2] // 60) + 1):
            for gz in range(int(bb[1] // 60), int(bb[3] // 60) + 1):
                cands.update(grid.get((gx, gz), ()))
        for j in cands:
            if j == i or j in removed: continue
            if j < i: continue   # test each pair once, when the larger is processed first
            b = polys[j]
            if a.area < b.area: continue
            bbj = boxes[j]
            if bb[2] <= bbj[0] or bbj[2] <= bb[0] or bb[3] <= bbj[1] or bbj[3] <= bb[1]: continue
            if not a.intersects(b): continue
            inter = a.intersection(b).area
            frac = inter / b.area
            if frac < 0.85: continue
            hi, hj = B[i][1], B[j][1]
            same = frac > 0.95 and a.area / b.area < 1.12
            if same or hj <= hi + 2.5:
                removed[j] = ('duplicate' if same else 'contained', i)
    # keep the informative name if a removed twin had one and the survivor does not
    for j, (why, i) in removed.items():
        nj = B[j][2] if len(B[j]) > 2 else ''
        ni = B[i][2] if len(B[i]) > 2 else ''
        if nj and (not ni or why == 'duplicate'):
            if len(B[i]) < 3: B[i].append(nj)
            else: B[i][2] = nj
        if why == 'contained' and nj and len(B[j]) > 2 and B[j][1] > B[i][1]:
            pass
    print(f'{len(removed)} of {len(B)} buildings marked/removed')
    by = defaultdict(int)
    for j, (why, i) in removed.items(): by[why] += 1
    print(' ', dict(by))
    for j, (why, i) in list(removed.items())[:8]:
        print(f"  drop #{j} {B[j][2] if len(B[j])>2 else ''!r} h={B[j][1]} ({why} of #{i} {B[i][2] if len(B[i])>2 else ''!r} h={B[i][1]})")
    if dry: return
    # Remove the dropped entries. Building-part / tag tables are keyed by building index, so remap them.
    keep = [i for i in range(len(B)) if i not in removed]
    remap = {old: new for new, old in enumerate(keep)}
    m['b'] = [B[i] for i in keep]
    m['lb'] = [[remap[i], top, pr] for i, top, pr in m.get('lb', []) if i in remap]
    m['bp'] = [[remap[i], whole, parts] for i, whole, parts in m.get('bp', []) if i in remap]
    m['bt'] = {str(remap[int(k)]): v for k, v in m.get('bt', {}).items() if int(k) in remap}
    json.dump(m, open(path, 'w'), separators=(',', ':'))

if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    main(args[0] if args else 'westminster/map.json', dry='--dry' in sys.argv)
