#!/usr/bin/env python3
"""Fetch local OpenStreetMap detail around UCL (Gower Street / Bloomsbury) for the game.

Usage:
    python3 tools/fetch_ucl_detail.py [--out westminster/layers/ucl_detail.json]

Captures mapped steps, building parts, barriers, gates, entrances, benches and trees in a 240 m radius around the
UCL Main Building, normalised to game metres (x east, z south). The runtime uses the steps layer to build real
walkable entrance steps with platform collision; the other arrays stay available for future detail passes.

Data: (c) OpenStreetMap contributors, ODbL.
"""
import argparse
import datetime
import json
import math
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

MIRRORS = [
    'https://overpass.atownsend.org.uk/api/interpreter',
    'https://overpass.openstreetmap.fr/api/interpreter',
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
]
UA = 'grand-theft-london-data-builder/1.0 (UCL local detail layer)'
LAT0, LON0 = 51.5013, -0.1308
KY = 110540.0
KX = 111320.0 * math.cos(math.radians(LAT0))
CENTER = (51.5247, -0.1340)
RADIUS = 240


def query():
    q = '''[out:json][timeout:60];
(
  way["highway"="steps"](around:%d,%.5f,%.5f);
  way["building:part"](around:%d,%.5f,%.5f);
  way["barrier"](around:%d,%.5f,%.5f);
  node["barrier"="gate"](around:%d,%.5f,%.5f);
  node["entrance"](around:%d,%.5f,%.5f);
  node["amenity"="bench"](around:%d,%.5f,%.5f);
  node["natural"="tree"](around:%d,%.5f,%.5f);
  way["leisure"~"garden|park"](around:%d,%.5f,%.5f);
);
out geom tags;''' % ((RADIUS, CENTER[0], CENTER[1]) * 8)
    for attempt in range(24):
        host = MIRRORS[attempt % len(MIRRORS)]
        try:
            req = urllib.request.Request(host, data=urllib.parse.urlencode({'data': q}).encode(),
                                         headers={'User-Agent': UA, 'Accept': 'application/json'})
            with urllib.request.urlopen(req, timeout=90) as r:
                d = json.loads(r.read())
            if isinstance(d, dict) and isinstance(d.get('elements'), list) and not d.get('remark'):
                return d['elements']
        except Exception as ex:
            print('  %s failed (%s), retrying' % (host.split('/')[2], str(ex)[:70]), flush=True)
        time.sleep(min(30, 5 + 3 * attempt))
    raise SystemExit('Overpass unavailable, try again later')


def P(g):
    return [round((g['lon'] - LON0) * KX, 1), round(-(g['lat'] - LAT0) * KY, 1)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='westminster/layers/ucl_detail.json')
    args = ap.parse_args()
    els = query()
    steps, parts, barriers, gates, entrances, benches, trees, greens = [], [], [], [], [], [], [], []
    for e in els:
        t = e.get('tags') or {}
        geo = e.get('geometry')
        if t.get('highway') == 'steps' and e.get('type') == 'way' and geo and len(geo) >= 2:
            pts = [P(g) for g in geo]
            rec = {'p': pts}
            if t.get('step_count', '').isdigit(): rec['n'] = int(t['step_count'])
            if t.get('width'):
                try: rec['w'] = round(float(str(t['width']).split()[0].replace('m', '')), 1)
                except Exception: pass
            if t.get('incline'): rec['inc'] = t['incline'][:5]
            if t.get('handrail') == 'yes': rec['rail'] = 1
            if t.get('tactile_paving') and t['tactile_paving'] != 'no': rec['tactile'] = 1
            if t.get('surface'): rec['surf'] = t['surface'][:24]
            if t.get('indoor') == 'yes' or t.get('tunnel') == 'yes': rec['indoor'] = 1
            if t.get('conveying'): rec['conv'] = 1
            steps.append(rec)
        elif 'building:part' in t and e.get('type') == 'way' and geo and len(geo) >= 3:
            pts = [P(g) for g in geo]
            rec = {'p': pts, 'k': t.get('building:part', 'yes')[:20]}
            if t.get('name'): rec['n'] = t['name'][:48]
            if t.get('building:levels'):
                try: rec['lv'] = round(float(t['building:levels']), 1)
                except Exception: pass
            if t.get('height'):
                try: rec['h'] = round(float(str(t['height']).split()[0].replace('m', '')), 1)
                except Exception: pass
            if t.get('min_height'):
                try: rec['mh'] = round(float(str(t['min_height']).split()[0].replace('m', '')), 1)
                except Exception: pass
            if t.get('roof:shape'): rec['rs'] = t['roof:shape'][:16]
            parts.append(rec)
        elif t.get('barrier') in ('wall', 'fence') and e.get('type') == 'way' and geo and len(geo) >= 2:
            barriers.append({'k': t['barrier'], 'p': [P(g) for g in geo]})
        elif t.get('barrier') == 'gate' and 'lat' in e:
            gates.append(P(e))
        elif t.get('entrance') and 'lat' in e:
            rec = {'k': t['entrance'][:10], 'x': P(e)[0], 'z': P(e)[1]}
            if t.get('name'): rec['n'] = t['name'][:40]
            entrances.append(rec)
        elif t.get('amenity') == 'bench' and 'lat' in e:
            benches.append(P(e))
        elif t.get('natural') == 'tree' and 'lat' in e:
            rec = P(e)
            if t.get('height'):
                try: rec.append(round(float(str(t['height']).split()[0].replace('m', '')), 1))
                except Exception: pass
            trees.append(rec)
        elif t.get('leisure') in ('garden', 'park') and e.get('type') == 'way' and geo and len(geo) >= 3:
            rec = {'p': [P(g) for g in geo]}
            if t.get('name'): rec['n'] = t['name'][:48]
            greens.append(rec)
    out = {
        'format': 'gtl-layers/ucl_detail/1',
        'source': 'OpenStreetMap contributors, ODbL',
        'centre': {'lat': CENTER[0], 'lon': CENTER[1]},
        'radius': RADIUS,
        'fetched': datetime.date.today().isoformat(),
        'counts': {'steps': len(steps), 'building_parts': len(parts), 'barriers': len(barriers), 'gates': len(gates),
                   'entrances': len(entrances), 'benches': len(benches), 'trees': len(trees), 'greens': len(greens)},
        'steps': steps, 'building_parts': parts, 'barriers': barriers, 'gates': gates,
        'entrances': entrances, 'benches': benches, 'trees': trees, 'greens': greens,
    }
    path = Path(args.out)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, separators=(',', ':'), ensure_ascii=False), encoding='utf-8')
    print('wrote', len(steps), 'steps,', len(parts), 'building parts,', len(barriers), 'barriers,',
          len(entrances), 'entrances,', len(benches), 'benches,', len(trees), 'trees ->', args.out,
          '(%.1f KB)' % (path.stat().st_size / 1024))


if __name__ == '__main__':
    main()
