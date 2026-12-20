#!/usr/bin/env python3
"""Sanity checks on westminster/map.json before publishing.

Usage: python3 tools/validate_map.py westminster/map.json

Catches the data problems that make the 3D city visibly wrong:
  * very tall, very slender auto-extruded buildings (usually OSM structures such as masts or the London Eye wheel)
  * buildings whose footprints stand in the river or a lake (piers over the Thames are legitimate but worth listing)
  * landmark points that disagree with the building polygon of the same name
  * the Thames surface sitting at or above the banks (it should be clearly lower)
  * (duplicate footprints are handled by tools/dedupe_buildings.py)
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
    tall = [q for q in inwater if q[2] > 4.5]
    for i, n, h, cx, cz in tall[:12]:
        note('in-water', f'building #{i} {n!r} h={h} at ({cx},{cz}) — pier/boarding structure? keep low or subtract from water')
    if len(tall) > 12: print(f'  … and {len(tall) - 12} more')
    if not tall: print(f'  ok — {len(inwater)} low river structures (<= 4.5 m), none towering over the water')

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

    # 5. road/bridge/tunnel sanity
    print('Roads, bridges and tunnels:')
    rt = m.get('rt', [])
    print(f'  {len(rt)} tunnel ways recorded ({sum(1 for r in rt if r[2])} named), {len(m.get("br", {}))} bridge deck profiles')
    wide_wet = []
    for i, (line, w) in enumerate(m.get('r', [])):
        if w < 9 or str(i) in m.get('br', {}): continue
        for k in range(len(line) - 1):
            a, b = line[k], line[k + 1]; mx, mz = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
            if any(bb[0] <= mx <= bb[2] and bb[1] <= mz <= bb[3] and pip(wp, mx, mz) for wp, bb in waters):
                wide_wet.append(i); break
    if wide_wet: note('bridge', f'{len(wide_wet)} main roads cross water without a bridge deck profile (e.g. #{wide_wet[:5]})')
    else: print('  ok — every main road crossing water has a bridge deck profile')
    print(f'\n{issues} thing(s) worth checking')

if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'westminster/map.json')
