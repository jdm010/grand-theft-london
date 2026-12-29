#!/usr/bin/env python3
"""Fetch local OpenStreetMap architectural & street-level detail across iconic London landmarks.

Usage:
    python3 tools/fetch_local_detail.py [--out westminster/layers/local_detail.json]
    python3 tools/fetch_local_detail.py --site trafalgar --site parliament_abbey --delay 2.5

Snapshots high-precision local OSM geometry (steps, building:part volumes with material/colour/roof
tags, barriers, gates/bollards, entrances, benches, trees, street furniture, and greens) across major
London landmarks and squares, normalised to game metres (x east, z south).

Data: (c) OpenStreetMap contributors, ODbL.
"""
import argparse
import datetime
import json
import math
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

MIRRORS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.openstreetmap.fr/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
]
UA = 'grand-theft-london-data-builder/1.0 (multi-landmark local detail layer)'

LAT0, LON0 = 51.5013, -0.1308
KY = 110540.0
KX = 111320.0 * math.cos(math.radians(LAT0))

SITES = [
    ('ucl', 51.5247, -0.1340, 240),
    ('british_museum', 51.5194, -0.1270, 200),
    ('trafalgar', 51.5084, -0.1281, 190),
    ('parliament_abbey', 51.4995, -0.1258, 230),
    ('somerset_house', 51.5111, -0.1171, 170),
    ('buckingham_palace', 51.5014, -0.1419, 220),
    ('st_pauls', 51.5138, -0.0984, 190),
]

BARRIER_WAYS = {'wall', 'fence', 'railing', 'retaining_wall', 'hedge', 'low_wall', 'kerb'}
GATE_BARRIERS = {'gate', 'lift_gate', 'bollard', 'bollards'}
FURNITURE_AMENITY = {'fountain', 'post_box', 'telephone'}
FURNITURE_HISTORIC = {'memorial', 'monument', 'statue'}
CATEGORIES = ('steps', 'parts', 'barriers', 'gates', 'entrances', 'benches', 'trees', 'furniture', 'greens')

NUM_RE = re.compile(r'^[-+]?\d+(?:\.\d+)?')


def P(g):
    """Convert OSM {lat, lon} dict to game-metre [x, z] rounded to 0.1 m."""
    return [round((g['lon'] - LON0) * KX, 1), round(-(g['lat'] - LAT0) * KY, 1)]


def compact_num(v, decimals=1):
    """Return int when whole after rounding, else float, to keep JSON compact."""
    r = round(v, decimals)
    if r == int(r):
        return int(r)
    return r


def parse_num(val, decimals=1):
    """Parse an OSM numeric tag (handling units like 'm' or 'ft') into rounded metres/units."""
    if val is None:
        return None
    s = str(val).strip().lower()
    if not s:
        return None
    s = s.lstrip('~≈ ').replace(',', '.')
    m = NUM_RE.match(s)
    if not m:
        return None
    v = float(m.group(0))
    rest = s[m.end():].strip()
    if rest.startswith(('ft', 'feet', "'")):
        v *= 0.3048
    if not math.isfinite(v):
        return None
    return compact_num(v, decimals)


def build_query(lat, lon, radius):
    """Build an Overpass QL query for all target local detail features around one site."""
    return (
        '[out:json][timeout:60];\n(\n'
        f'  way["highway"="steps"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  way["building:part"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  relation["building:part"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  way["barrier"~"^(wall|fence|railing|retaining_wall|hedge|low_wall|kerb)$"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  nwr["barrier"~"^(gate|lift_gate|bollard|bollards)$"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  node["entrance"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  node["amenity"="bench"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  node["natural"="tree"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  nwr["amenity"~"^(fountain|post_box|telephone)$"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  nwr["historic"~"^(memorial|monument|statue)$"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  node["highway"="street_lamp"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  way["leisure"~"^(garden|park)$"](around:{radius},{lat:.5f},{lon:.5f});\n'
        f'  way["landuse"="grass"](around:{radius},{lat:.5f},{lon:.5f});\n'
        ');\nout geom;'
    )


def stitch_outer_rings(members):
    """Stitch outer way geometries of an OSM relation into closed coordinate rings."""
    segments = []
    for m in members or []:
        if m.get('type') == 'way' and m.get('role', '') in ('outer', '') and m.get('geometry'):
            pts = [P(g) for g in m['geometry']]
            if len(pts) >= 2:
                segments.append(pts)
    if not segments:
        return []
    rings = []
    unused = list(segments)
    while unused:
        ring = list(unused.pop(0))
        changed = True
        while changed and ring[0] != ring[-1]:
            changed = False
            for i, seg in enumerate(unused):
                if seg[0] == ring[-1]:
                    ring.extend(seg[1:])
                    unused.pop(i)
                    changed = True
                    break
                if seg[-1] == ring[-1]:
                    ring.extend(reversed(seg[:-1]))
                    unused.pop(i)
                    changed = True
                    break
        if len(ring) >= 3:
            rings.append(ring)
    return rings


def extract_polygon_rings(el):
    """Return list of point rings for a way or multipolygon relation."""
    etype = el.get('type')
    if etype == 'way':
        geo = el.get('geometry')
        if geo and len(geo) >= 3:
            return [[P(g) for g in geo]]
    elif etype == 'relation':
        return stitch_outer_rings(el.get('members'))
    return []


def extract_centroid(el):
    """Return [x, z] for a node, way, or relation element."""
    if 'lat' in el and 'lon' in el:
        return P(el)
    if el.get('center'):
        return P(el['center'])
    rings = extract_polygon_rings(el)
    if rings:
        pts = rings[0]
        # Exclude duplicate closing vertex when averaging polygon vertices
        use = pts[:-1] if len(pts) > 3 and pts[0] == pts[-1] else pts
        return [
            round(sum(pt[0] for pt in use) / len(use), 1),
            round(sum(pt[1] for pt in use) / len(use), 1),
        ]
    geo = el.get('geometry')
    if geo:
        pts = [P(g) for g in geo]
        return [
            round(sum(pt[0] for pt in pts) / len(pts), 1),
            round(sum(pt[1] for pt in pts) / len(pts), 1),
        ]
    return None


def fetch_site(name, lat, lon, radius, mirrors, cache_dir=None, max_attempts=12):
    """Query Overpass for a single site with mirror rotation, cooldowns, and optional caching."""
    cache_path = Path(cache_dir) / f'{name}_{radius}.json' if cache_dir else None
    if cache_path and cache_path.exists():
        try:
            d = json.loads(cache_path.read_text(encoding='utf-8'))
            if isinstance(d, dict) and isinstance(d.get('elements'), list) and not d.get('remark'):
                return d['elements'], 'cached', []
        except Exception:
            pass

    q = build_query(lat, lon, radius)
    failures = []
    cooldown = {}
    for attempt in range(max_attempts):
        host = min(mirrors, key=lambda m: cooldown.get(m, 0.0))
        wait = cooldown.get(host, 0.0) - time.time()
        if wait > 0:
            time.sleep(min(wait, 20.0))
        short = host.split('/')[2]
        t0 = time.time()
        try:
            req = urllib.request.Request(
                host,
                data=urllib.parse.urlencode({'data': q}).encode(),
                headers={'User-Agent': UA, 'Accept': 'application/json'},
            )
            with urllib.request.urlopen(req, timeout=90) as r:
                raw = r.read()
                d = json.loads(raw)
            if isinstance(d, dict) and isinstance(d.get('elements'), list) and not d.get('remark'):
                if cache_path:
                    cache_path.parent.mkdir(parents=True, exist_ok=True)
                    tmp = cache_path.with_suffix('.tmp')
                    tmp.write_bytes(raw)
                    os.replace(tmp, cache_path)
                return d['elements'], f'{short} ({time.time() - t0:.2f}s)', failures
            remark = d.get('remark', 'unexpected shape') if isinstance(d, dict) else 'non-dict'
            msg = f'{short}: {str(remark)[:80]}'
            failures.append(msg)
            print(f'  [{name}] {msg}, retrying...', flush=True)
            cooldown[host] = time.time() + min(45, 8 + 5 * attempt)
        except Exception as ex:
            msg = f'{short}: {str(ex)[:80]}'
            failures.append(msg)
            print(f'  [{name}] {msg}, retrying...', flush=True)
            cooldown[host] = time.time() + min(45, 6 + 4 * attempt)
        time.sleep(min(15, 2 + attempt))
    raise RuntimeError(f'Overpass failed for {name} after {max_attempts} attempts: {failures}')


def classify_element(el):
    """Convert one OSM element into (category, record_or_list) or None."""
    t = el.get('tags') or {}
    etype = el.get('type')
    geo = el.get('geometry')

    # 1. Steps
    if t.get('highway') == 'steps' and etype == 'way' and geo and len(geo) >= 2:
        rec = {'p': [P(g) for g in geo]}
        sc = t.get('step_count', '').strip()
        if sc.isdigit():
            rec['n'] = int(sc)
        w = parse_num(t.get('width'))
        if w is not None:
            rec['w'] = w
        if t.get('incline'):
            rec['inc'] = str(t['incline']).strip()[:8]
        if (
            t.get('handrail') not in (None, '', 'no')
            or t.get('handrail:left') == 'yes'
            or t.get('handrail:right') == 'yes'
        ):
            rec['rail'] = 1
        if t.get('tactile_paving') and t.get('tactile_paving') != 'no':
            rec['tactile'] = 1
        if t.get('surface'):
            rec['surf'] = str(t['surface']).strip()[:24]
        if t.get('indoor') == 'yes' or t.get('tunnel') == 'yes':
            rec['indoor'] = 1
        if t.get('conveying') and t.get('conveying') != 'no':
            rec['conv'] = 1
        return 'steps', rec

    # 2. Building parts (ways and outer rings of multipolygon relations)
    if 'building:part' in t:
        rings = extract_polygon_rings(el)
        if rings:
            base = {'p': rings[0], 'k': str(t.get('building:part', 'yes')).strip()[:20]}
            if t.get('name'):
                base['n'] = str(t['name']).strip()[:48]
            for tag_key, out_key in (
                ('building:levels', 'lv'),
                ('height', 'h'),
                ('min_height', 'mh'),
                ('roof:height', 'rh'),
            ):
                val = parse_num(t.get(tag_key))
                if val is not None:
                    base[out_key] = val
            for tag_key, out_key, maxlen in (
                ('roof:shape', 'rs', 16),
                ('roof:colour', 'rc', 20),
                ('roof:material', 'rm', 20),
                ('building:material', 'bm', 20),
                ('building:colour', 'bc', 20),
            ):
                val = t.get(tag_key)
                if val and str(val).strip():
                    base[out_key] = str(val).strip()[:maxlen]
            return 'parts', base

    # 3. Barriers (linear ways)
    barrier = t.get('barrier')
    if barrier in BARRIER_WAYS and etype == 'way' and geo and len(geo) >= 2:
        rec = {'k': barrier, 'p': [P(g) for g in geo]}
        h = parse_num(t.get('height'))
        if h is not None:
            rec['h'] = h
        return 'barriers', rec

    # 4. Gates & bollards (nodes or ways)
    if barrier in GATE_BARRIERS:
        k = 'bollard' if barrier == 'bollards' else barrier
        if etype == 'node' and 'lat' in el:
            x, z = P(el)
            return 'gates', {'k': k, 'x': x, 'z': z}
        if etype == 'way' and geo and len(geo) >= 2:
            return 'gates', {'k': k, 'p': [P(g) for g in geo]}

    # 5. Entrances (nodes)
    if t.get('entrance') and etype == 'node' and 'lat' in el:
        x, z = P(el)
        rec = {'k': str(t['entrance']).strip()[:12], 'x': x, 'z': z}
        if t.get('name'):
            rec['n'] = str(t['name']).strip()[:40]
        return 'entrances', rec

    # 6. Benches (nodes)
    if t.get('amenity') == 'bench' and etype == 'node' and 'lat' in el:
        x, z = P(el)
        rec = {'x': x, 'z': z}
        if t.get('direction'):
            dval = parse_num(t.get('direction'), 0)
            rec['dir'] = dval if dval is not None else str(t['direction']).strip()[:10]
        return 'benches', rec

    # 7. Trees (nodes)
    if t.get('natural') == 'tree' and etype == 'node' and 'lat' in el:
        x, z = P(el)
        rec = {'x': x, 'z': z}
        h = parse_num(t.get('height'))
        if h is not None:
            rec['h'] = h
        sp = t.get('species') or t.get('genus')
        if sp and str(sp).strip():
            rec['sp'] = str(sp).strip()[:32]
        circ = parse_num(t.get('circumference'), 2)
        if circ is not None:
            rec['c'] = circ
        return 'trees', rec

    # 8. Street furniture (fountains, post boxes, telephones, memorials, monuments, statues, street lamps)
    fk = None
    if t.get('amenity') in FURNITURE_AMENITY:
        fk = t['amenity']
    elif t.get('historic') in FURNITURE_HISTORIC:
        fk = t['historic']
    elif t.get('highway') == 'street_lamp' and etype == 'node':
        fk = 'street_lamp'
    if fk:
        c = extract_centroid(el)
        if c:
            rec = {'k': fk, 'x': c[0], 'z': c[1]}
            rings = extract_polygon_rings(el)
            if rings:
                rec['p'] = rings[0]
            if t.get('name'):
                rec['n'] = str(t['name']).strip()[:48]
            h = parse_num(t.get('height'))
            if h is not None:
                rec['h'] = h
            return 'furniture', rec

    # 9. Greens (gardens, parks, grass)
    if (t.get('leisure') in ('garden', 'park') or t.get('landuse') == 'grass') and etype == 'way' and geo and len(geo) >= 3:
        k = t.get('leisure') if t.get('leisure') in ('garden', 'park') else 'grass'
        rec = {'k': k, 'p': [P(g) for g in geo]}
        if t.get('name'):
            rec['n'] = str(t['name']).strip()[:48]
        return 'greens', rec

    return None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', default='westminster/layers/local_detail.json')
    ap.add_argument('--delay', type=float, default=2.5, help='Polite delay (seconds) between site queries')
    ap.add_argument('--site', action='append', help='Fetch only named site(s) (repeatable)')
    ap.add_argument('--cache', default=None, help='Optional directory to cache raw Overpass responses')
    ap.add_argument('--mirror', action='append', help='Override Overpass mirror URL(s)')
    args = ap.parse_args()

    mirrors = args.mirror if args.mirror else MIRRORS
    sites = SITES
    if args.site:
        wanted = set(args.site)
        sites = [s for s in SITES if s[0] in wanted]
        if not sites:
            raise SystemExit(f'Unknown site(s): {sorted(wanted)}; valid: {[s[0] for s in SITES]}')

    buckets = {cat: [] for cat in CATEGORIES}
    seen_ids = set()
    sites_meta = {}
    all_failures = {}

    for idx, (name, lat, lon, radius) in enumerate(sites):
        if idx > 0 and args.delay > 0:
            time.sleep(args.delay)
        print(f'[{idx + 1}/{len(sites)}] Fetching {name} ({lat}, {lon}, r={radius}m)...', flush=True)
        els, via, failures = fetch_site(name, lat, lon, radius, mirrors, cache_dir=args.cache)
        if failures:
            all_failures[name] = failures

        site_counts = {cat: 0 for cat in CATEGORIES}
        site_unique = {cat: 0 for cat in CATEGORIES}
        for el in els:
            parsed = classify_element(el)
            if not parsed:
                continue
            cat, rec = parsed
            site_counts[cat] += 1
            osm_key = (cat, el.get('type'), el.get('id'))
            if osm_key in seen_ids:
                continue
            seen_ids.add(osm_key)
            buckets[cat].append(rec)
            site_unique[cat] += 1

        sites_meta[name] = {
            'lat': lat,
            'lon': lon,
            'radius': radius,
            'counts': site_counts,
        }
        print(
            f'  {name} via {via}: raw={len(els)}, '
            + ', '.join(f'{c}={site_counts[c]}' for c in CATEGORIES if site_counts[c]),
            flush=True,
        )

    total_counts = {cat: len(buckets[cat]) for cat in CATEGORIES}
    fetched_at = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace('+00:00', 'Z')
    out = {
        'format': 'gtl-layers/local_detail/1',
        'version': 1,
        'source': 'OpenStreetMap via Overpass API',
        'license': 'ODbL (c) OpenStreetMap contributors',
        'fetchedAt': fetched_at,
        'origin': {'lat': LAT0, 'lon': LON0, 'ky': KY, 'kx': round(KX, 3)},
        'sites': sites_meta,
        'counts': total_counts,
        **buckets,
    }

    path = Path(args.out)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(out, separators=(',', ':'), ensure_ascii=False), encoding='utf-8')
    os.replace(tmp, path)
    size_kb = path.stat().st_size / 1024.0
    print(f'\nWrote {path} ({size_kb:.1f} KB / {size_kb / 1024:.2f} MB)')
    print('Total unique counts:', total_counts)
    if all_failures:
        print('Overpass transient failures:', all_failures)


if __name__ == '__main__':
    main()
