#!/usr/bin/env python3
"""Sanity checks on westminster/map.json before publishing.

Usage: python3 tools/validate_map.py westminster/map.json

Catches the data problems that make the 3D city visibly wrong:
  * very tall, very slender auto-extruded buildings (usually OSM structures such as masts or the London Eye wheel)
  * buildings whose footprints stand in the river or a lake (piers over the Thames are legitimate but worth listing)
  * landmark points that disagree with the building polygon of the same name
  * the Thames surface sitting at or above the banks (it should be clearly lower)
  * building footprints that overlap substantially with another building
"""
import base64, json, math, struct, sys
from collections import defaultdict

def area(p):
    a = 0.0
    for i in range(len(p)):
        u, v = p[i], p[(i + 1) % len(p)]
        a += u[0] * v[1] - v[0] * u[1]
    return abs(a) / 2

def pip(poly, x, z):
    c = False
    j = len(poly) - 1
    for i in range(len(poly)):
        a, b = poly[i], poly[j]
        if ((a[1] > z) != (b[1] > z)) and (x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]):
            c = not c
        j = i
    return c

def bbox(p):
    xs = [q[0] for q in p]; zs = [q[1] for q in p]
    return min(xs), min(zs), max(xs), max(zs)

def centroid(p):
    return sum(q[0] for q in p) / len(p), sum(q[1] for q in p) / len(p)

def main(path):
    m = json.load(open(path))
    B = m['b']; issues = 0
    def note(kind, text):
        nonlocal issues
        issues += 1
        print(f'  [{kind}] {text}')

    # 1. automatically extruded structures that are suspiciously tall for their footprint
    print('Tall, slender buildings (height > 45 m and mean width < 15 m):')
    slender = []
    for i, b in enumerate(B):
        poly = b[0]; a = area(poly); h = b[1]
        perim = sum(math.hypot(poly[(k + 1) % len(poly)][0] - poly[k][0], poly[(k + 1) % len(poly)][1] - poly[k][1]) for k in range(len(poly)))
        w = 2 * a / max(perim, 1)     # mean width of the footprint
        if h > 45 and w < 14:
            slender.append((h, a, i, b[2] if len(b) > 2 else ''))
    slender.sort(reverse=True)
    for h, a, i, n in slender[:12]:
        note('slender', f'building #{i} {n!r} height {h} m, footprint {a:.0f} m² — check OSM tags (big_wheel / 3dmr / building:part)')
    if not slender: print('  none')

    # 2. buildings standing in water
    waters = [(w, bbox(w)) for w in m['w']]
    print('Buildings whose centre lies in a water polygon:')
    inwater = []
    for i, b in enumerate(B):
        cx, cz = centroid(b[0])
        for w, bb in waters:
            if bb[0] <= cx <= bb[2] and bb[1] <= cz <= bb[3] and pip(w, cx, cz):
                inwater.append((i, b[2] if len(b) > 2 else '', b[1], round(cx), round(cz)))
                break
    for i, n, h, cx, cz in inwater[:12]:
        note('in-water', f'building #{i} {n!r} h={h} at ({cx},{cz}) — pier/boarding structure? keep low or subtract from water')
    if len(inwater) > 12: print(f'  … and {len(inwater) - 12} more')

    # 3. landmark points against named building polygons
    pts = {p[0]: (p[1], p[2]) for p in m.get('pts', [])}
    print('Landmark points far from the building of the same name:')
    bad = 0
    for i, b in enumerate(B):
        n = b[2] if len(b) > 2 else ''
        if n in pts:
            cx, cz = centroid(b[0]); px, pz = pts[n]
            d = math.hypot(cx - px, cz - pz)
            if d > 35:
                note('anchor', f'{n!r} point is {d:.0f} m from its building polygon (#{i})')
                bad += 1
    if not bad: print('  none')

    # 4. Thames water surface vs banks
    h = m['hg']; raw = base64.b64decode(h['b']); H = struct.unpack('<%dh' % (len(raw) // 2), raw); n = h['n']; x0 = h['x0']; step = h['step']
    def hAt(x, z):
        i = min(max((x - x0) / step, 0), n - 1.001); j = min(max((z - x0) / step, 0), n - 1.001)
        a, b = int(i), int(j); u, v = i - a, j - b; k = b * n + a
        return (H[k] + (H[k + 1] - H[k]) * u + (H[k + n] - H[k]) * v) / 100
    th = m['th']; banks = []
    for wi in m.get('wr', []):
        w = m['w'][wi]
        for k in range(0, len(w), max(1, len(w) // 600)):
            a, b = w[k], w[(k + 1) % len(w)]; dx, dz = b[0] - a[0], b[1] - a[1]; l = math.hypot(dx, dz)
            if l < 4: continue
            tx, tz = dx / l, dz / l
            for side in (1, -1):
                nx, nz = -tz * side, tx * side
                if not pip(w, a[0] + nx * 5, a[1] + nz * 5):   # step out to land
                    v = hAt(a[0] + nx * 8, a[1] + nz * 8)
                    banks.append(v)
                    break
    print(f'Thames surface {th:.2f} m vs sampled bank ground heights:')
    if banks:
        banks.sort()
        low = [v for v in banks if v <= th + 1.0]
        print(f'  sampled {len(banks)} bank points: median {banks[len(banks)//2]:.2f} m, min {banks[0]:.2f} m, clearance {banks[len(banks)//2] - th:.2f} m')
        if low: note('level', f'{len(low)} bank samples are at or within 1 m of the water surface (min {low[0]:.2f} m) — water should sit below the banks')
        else: print('  ok — water is clearly below the banks')
    else: print('  no bank samples found')

    # 5. gross building overlaps
    grid = defaultdict(list); big = []
    for i, b in enumerate(B):
        a = area(b[0])
        if a < 250: continue
        bb = bbox(b[0]); big.append((i, bb, a))
        for gx in range(int(bb[0] // 60), int(bb[2] // 60) + 1):
            for gz in range(int(bb[1] // 60), int(bb[3] // 60) + 1):
                grid[(gx, gz)].append(i)
    byi = {i: (b, bb, a) for i, bb, a in big}
    seen = set(); overlaps = []
    for key, ids in grid.items():
        for u in range(len(ids)):
            for v in range(u + 1, len(ids)):
                i, j = ids[u], ids[v]
                if (i, j) in seen: continue
                seen.add((i, j))
                bi, bbi, ai = byi[i]; bj, bbj, aj = byi[j]
                if bbi[2] <= bbj[0] or bbj[2] <= bbi[0] or bbi[3] <= bbj[1] or bbj[3] <= bbi[1]: continue
                ci, cj = centroid(bi[0]), centroid(bj[0])
                if pip(bi[0], *cj) and pip(bj[0], *ci) and min(ai, aj) > 500:
                    overlaps.append((min(ai, aj), i, j, bi[2] if len(bi) > 2 else '', bj[2] if len(bj) > 2 else ''))
    print('Buildings whose centres lie inside each other (possible duplicate footprints):')
    overlaps.sort(reverse=True)
    for a, i, j, ni, nj in overlaps[:10]:
        note('overlap', f'#{i} {ni!r} and #{j} {nj!r} overlap ({a:.0f} m²)')
    if not overlaps: print('  none')
    print(f'\n{issues} thing(s) worth checking')

if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'westminster/map.json')
