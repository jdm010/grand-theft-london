#!/usr/bin/env python3
"""Bake a simple ground ambient-occlusion map from building footprints.

Usage:
    python3 tools/bake_ground_ao.py [--map westminster/map.json] [--out westminster/layers/ground_ao.json]

Rasterises building outlines onto an 8 m grid, runs a bounded chamfer distance transform and stores a
byte AO map (0.68 near walls → 1.0 in open space). The runtime samples it once per ground fragment, so
contact darkening around London's street walls costs no extra geometry or runtime light loops.

Data: derived from OpenStreetMap building footprints, ODbL.
"""
import argparse
import base64
import datetime
import json
import math
import os


def build(map_path, step=8.0):
    m = json.load(open(map_path))
    half = m['c']['half']
    x0 = -half
    n = int(round(2 * half / step)) + 1
    occ = bytearray(n * n)
    for b in m['b']:
        poly = b[0]
        for i, a in enumerate(poly):
            c = poly[(i + 1) % len(poly)]
            dx, dz = c[0] - a[0], c[1] - a[1]
            L = math.hypot(dx, dz)
            if L < 0.05:
                continue
            samples = max(1, int(L / 3.5))
            for k in range(samples):
                t = k / samples
                x = a[0] + dx * t
                z = a[1] + dz * t
                ix = int(round((x - x0) / step))
                iz = int(round((z - x0) / step))
                if 0 <= ix < n and 0 <= iz < n:
                    occ[iz * n + ix] = 1
    MAXD = 5   # cells (40 m): open beyond this
    INF = 99
    dist = [0 if occ[k] else INF for k in range(n * n)]
    # two-pass chamfer distance (cell units, 10/14 weights then quantised)
    W = n
    for j in range(n):
        row = j * W
        for i in range(n):
            k = row + i
            d = dist[k]
            if d == 0:
                continue
            v = d
            if i > 0: v = min(v, dist[k - 1] + 10)
            if j > 0:
                v = min(v, dist[k - W] + 10)
                if i > 0: v = min(v, dist[k - W - 1] + 14)
                if i + 1 < n: v = min(v, dist[k - W + 1] + 14)
            dist[k] = v
    for j in range(n - 1, -1, -1):
        row = j * W
        for i in range(n - 1, -1, -1):
            k = row + i
            d = dist[k]
            v = d
            if i + 1 < n: v = min(v, dist[k + 1] + 10)
            if j + 1 < n:
                v = min(v, dist[k + W] + 10)
                if i > 0: v = min(v, dist[k + W - 1] + 14)
                if i + 1 < n: v = min(v, dist[k + W + 1] + 14)
            dist[k] = v
    maxw = MAXD * 10
    data = bytearray(n * n)
    for k, d in enumerate(dist):
        t = min(1.0, d / maxw)
        t = t * t * (3 - 2 * t)
        val = 0.68 + 0.32 * t
        data[k] = max(0, min(255, int(round(val * 255))))
    # Sky visibility channel: stamp building edge heights onto the grid and estimate horizon blockage along 8 rays.
    bh = [0.0] * (n * n)
    for b in m['b']:
        poly, h = b[0], float(b[1] if len(b) > 1 and b[1] else 8.0)
        for i, a in enumerate(poly):
            c = poly[(i + 1) % len(poly)]
            dx, dz = c[0] - a[0], c[1] - a[1]
            L = math.hypot(dx, dz)
            if L < 0.05:
                continue
            samples = max(1, int(L / 4.0) + 1)
            for k in range(samples):
                t = k / max(1, samples - 1)
                ix = int(round((a[0] + dx * t - x0) / step))
                iz = int(round((a[1] + dz * t - x0) / step))
                for u in (0, 1):
                    for v in (0, 1):
                        q = ix + u
                        r = iz + v
                        if 0 <= q < n and 0 <= r < n and bh[r * n + q] < h:
                            bh[r * n + q] = h
    sky = bytearray(n * n)
    coarse = 2  # evaluate every second cell (16 m) and upsample; plenty for ambient sky visibility
    dirs = [(math.cos(k * math.pi / 4), math.sin(k * math.pi / 4)) for k in range(8)]
    for cj in range(0, n, coarse):
        for ci in range(0, n, coarse):
            occ_amt = 0.0
            for dx, dz in dirs:
                best = 0.0
                for d in range(1, 13):
                    q = int(round(ci + dx * d * coarse))
                    r = int(round(cj + dz * d * coarse))
                    if q < 0 or q >= n or r < 0 or r >= n:
                        break
                    h = bh[r * n + q]
                    if h > 0:
                        ratio = h / (d * step * coarse) * 1.7
                        if ratio > best:
                            best = ratio
                occ_amt += min(1.0, best)
            vis = max(0.0, min(1.0, 1.0 - occ_amt / 8.0))
            val = int(round((0.58 + 0.42 * (vis ** 0.8)) * 255))
            for u in range(coarse):
                for v in range(coarse):
                    q = ci + u
                    r = cj + v
                    if q < n and r < n:
                        sky[r * n + q] = val
    out = bytearray(n * n * 2)
    for k in range(n * n):
        out[2 * k] = data[k]
        out[2 * k + 1] = sky[k]
    return {
        'format': 'gtl-layers/ground-ao/2', 'version': 2, 'channels': 2,
        'source': 'Baked from OpenStreetMap building footprints and heights', 'attribution': '(c) OpenStreetMap contributors, ODbL',
        'fetched': datetime.date.today().isoformat(),
        'x0': x0, 'step': step, 'n': n,
        'data': base64.b64encode(bytes(out)).decode('ascii'),
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--map', default='westminster/map.json')
    ap.add_argument('--out', default='westminster/layers/ground_ao.json')
    args = ap.parse_args(argv)
    d = build(args.map)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, 'w', encoding='utf-8') as fh:
        json.dump(d, fh, separators=(',', ':'))
        fh.write('\n')
    print('wrote ground AO %dx%d step %.0f m to %s (%.1f KB)' % (d['n'], d['n'], d['step'], args.out, os.path.getsize(args.out) / 1e3))


if __name__ == '__main__':
    main()
