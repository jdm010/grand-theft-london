"""Download Panoramax street photos (token-free, CC BY-SA 4.0) for building fronts in London.

Modeled on tools/fetch_walls.py, using the federated Panoramax STAC API (https://api.panoramax.xyz).
No API token or account is required. Every downloaded photo retains its photographer credit
(`geovisio:producer` / `providers`), `license` (typically CC-BY-SA-4.0), and STAC item URL.

Standard library only.

Examples:
    python3 -I tools/fetch_panoramax.py westminster
    python3 -I tools/fetch_panoramax.py westminster --bbox -0.138,51.522,-0.130,51.527 --max-photos 12 --out out_dir --yes

Note on tools/photo_walls.py compatibility:
    Panoramax item IDs are UUID strings (e.g. "9aa7398f-46a9-4f4d-b7b4-96e9277fa671"), whereas
    photo_walls.py currently guards `if not pid.isdigit(): return None` for Mapillary IDs.
    Relaxing that check in photo_walls.py lets Panoramax UUID photos rectify directly via
    `compass` (radians from view:azimuth / GPSImgDirection) and `parameters` (`[f_norm, 0, 0]`).
"""
import argparse, json, math, os, sys, time, urllib.error, urllib.parse, urllib.request

DEFAULT_BOX = (150, -700, 460, 30)  # Whitehall in game metres: x min, z min, x max, z max
API = 'https://api.panoramax.xyz/api/search'
USER_AGENT = 'GrandTheftLondon/1.0 (https://github.com/grand-theft-london; token-free-panoramax-fetcher)'
PER_POINT = 4
STEP = 8.0
SEARCH_LIMIT = 200                  # api.panoramax.xyz caps results silently without rel=next; subdivide if full
MB_EACH = 0.55                      # SD (2048px wide) JPEG, roughly


class Refused(Exception):
    pass


def get(url, tries=4):
    headers = {'User-Agent': USER_AGENT}
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if i == tries - 1:
                raise Refused('HTTP %d' % e.code)
        except Exception as e:
            if i == tries - 1:
                raise Refused(type(e).__name__)
        time.sleep(2 * (i + 1))


def search(bbox, found, depth=0):
    """Fetch all STAC photo features in a lon/lat box, quad-splitting whenever the page hits SEARCH_LIMIT."""
    url = API + '?' + urllib.parse.urlencode({
        'bbox': ','.join('%.6f' % v for v in bbox),
        'limit': SEARCH_LIMIT,
    })
    try:
        features = json.loads(get(url, tries=3)).get('features', [])
    except Refused as e:
        if depth >= 4:
            print('  gave up on one small patch (%s)' % e)
            return
        features = None
    if features is not None:
        for ft in features:
            found[ft['id']] = ft
        if len(features) < SEARCH_LIMIT or depth >= 4:
            return
    w, s, e_, n = bbox
    mx, my = (w + e_) / 2, (s + n) / 2
    for part in ((w, s, mx, my), (mx, s, e_, my), (w, my, mx, n), (mx, my, e_, n)):
        search(part, found, depth + 1)


def _rational(val):
    """Parse an EXIF rational string like '3968297/14406' or numeric value to float."""
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip()
    if '/' in s:
        num, den = s.split('/', 1)
        d = float(den)
        return float(num) / d if d else None
    return float(s)


def crosses(a, b, c, d):
    def side(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    return side(a, b, c) * side(a, b, d) < 0 and side(c, d, a) * side(c, d, b) < 0


def wall_points(buildings, box):
    """Test points along every outward-facing wall in the box, each with its outward direction."""
    x0, z0, x1, z1 = box
    near, edges = [], []
    for b in buildings:
        p = b[0]
        if max(q[0] for q in p) < x0 - 60 or min(q[0] for q in p) > x1 + 60 or max(q[1] for q in p) < z0 - 60 or min(q[1] for q in p) > z1 + 60:
            continue
        near.append(p)
    for p in near:
        edges += [(p[i - 1], p[i]) for i in range(len(p))]
    points = []
    for p in near:
        area = sum(p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1] for i in range(len(p)))
        sign = 1 if area > 0 else -1
        for i in range(len(p)):
            a, b = p[i - 1], p[i]
            length = math.hypot(b[0] - a[0], b[1] - a[1])
            if length < 5:
                continue
            nx, nz = sign * (b[1] - a[1]) / length, -sign * (b[0] - a[0]) / length
            count = max(1, round(length / STEP))
            for k in range(count):
                t = (k + 0.5) / count
                x, z = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
                if x0 <= x <= x1 and z0 <= z <= z1:
                    points.append((x, z, nx, nz))
    return points, edges


def choose(points, edges, photos):
    """Rank and pick the best unoccluded photos facing each wall point."""
    ranked = []
    for x, z, nx, nz in points:
        face = (x + nx * 0.4, z + nz * 0.4)
        options = []
        for q in photos:
            dx, dz = q['x'] - x, q['z'] - z
            out = dx * nx + dz * nz
            if not 5 <= out <= 45:
                continue
            dist = math.hypot(dx, dz)
            square = out / dist
            if square < 0.5:
                continue
            if not q['pano']:
                look = (math.sin(q['compass']), -math.cos(q['compass']))
                # Account for wide-angle lenses (e.g. 13mm ultrawide ~ 108deg FOV)
                f = (q.get('parameters') or [0.85])[0]
                reach = 0.25 if f < 0.55 else 0.45
                if (-dx * look[0] - dz * look[1]) / dist < reach:
                    continue
            sharp = min(q['width'], 2048) / (2 * math.pi if q['pano'] else 1.25)
            score = sharp / max(dist, 9) * square * square * (1.0 + 0.04 * max(0, q['year'] - 2016))
            options.append((score, q))
        options.sort(key=lambda o: -o[0])
        picked = []
        for _, q in options:
            if any(math.hypot(q['x'] - o['x'], q['z'] - o['z']) < 3 for o in picked):
                continue
            if any(crosses((q['x'], q['z']), face, a, b) for a, b in edges):
                continue
            picked.append(q)
            if len(picked) == PER_POINT:
                break
        ranked.append(picked)
    return ranked


def budget(groups, max_photos):
    """Distribute photo budget evenly across wall stretches before adding extra angles per stretch."""
    chosen = {}
    for ranked in groups:
        for turn in range(PER_POINT):
            for picked in ranked:
                if turn < len(picked) and len(chosen) < max_photos:
                    chosen[picked[turn]['id']] = picked[turn]
    covered = sum(1 for picked in groups[0] if any(q['id'] in chosen for q in picked)) if groups else 0
    return list(chosen.values()), covered


def spread_pick(photos, max_photos):
    """Pick up to max_photos evenly spaced along spatial/sequence order when wall matching is bypassed."""
    if len(photos) <= max_photos:
        return list(photos)
    ordered = sorted(photos, key=lambda q: (q.get('sequence') or '', q['x'], q['z']))
    step = len(ordered) / max_photos
    return [ordered[min(int(i * step), len(ordered) - 1)] for i in range(max_photos)]


def tidy(ft, lat0, lon0, kx, ky, asset_key='sd'):
    geom = ft.get('geometry') or {}
    coords = geom.get('coordinates') or []
    if len(coords) < 2:
        return None
    lon, lat = coords[0], coords[1]
    props = ft.get('properties') or {}
    exif = props.get('exif') or {}
    io = props.get('pers:interior_orientation') or {}

    az = _rational(exif.get('Exif.GPSInfo.GPSImgDirection'))
    if az is None:
        az = props.get('view:azimuth')
    if az is None:
        return None

    dims = io.get('sensor_array_dimensions') or []
    w = int(dims[0]) if len(dims) >= 2 else int(exif.get('Exif.Image.ImageWidth') or 2048)
    h = int(dims[1]) if len(dims) >= 2 else int(exif.get('Exif.Image.ImageLength') or 1536)

    fov = io.get('field_of_view')
    fl_35 = _rational(exif.get('Exif.Photo.FocalLengthIn35mmFilm'))
    # Equirectangular panoramas have ~2:1 aspect and either 360 FOV or no perspective 35mm focal length
    pano = (fov == 360) or (fl_35 is None and h > 0 and abs(w / h - 2.0) < 0.15)
    camera = 'equirectangular' if pano else 'perspective'

    # photo_walls.py projects px = f * (x/z) * max(w, h) + w/2 - 0.5; 35mm film diagonal is 43.27mm
    if pano:
        params = None
    elif fl_35 and w > 0 and h > 0:
        f_norm = fl_35 * math.hypot(w, h) / (43.2666 * max(w, h))
        params = [round(f_norm, 4), 0.0, 0.0]
    else:
        params = [0.85, 0.0, 0.0]

    assets = ft.get('assets') or {}
    chosen_asset = assets.get(asset_key) or assets.get('sd') or assets.get('hd') or assets.get('thumb')
    if not chosen_asset or not chosen_asset.get('href'):
        return None

    dt = props.get('datetime') or props.get('datetimetz') or ''
    date = dt[:10] if len(dt) >= 10 else '1970-01-01'
    year = int(date[:4]) if date[:4].isdigit() else 1970

    providers = ft.get('providers') or []
    creator = props.get('geovisio:producer') or (providers[0].get('name') if providers else None) or 'Panoramax contributor'
    lic = props.get('license') or 'CC-BY-SA-4.0'
    self_link = next((l.get('href') for l in (ft.get('links') or []) if l.get('rel') == 'self'), None)
    if not self_link and ft.get('collection'):
        self_link = 'https://api.panoramax.xyz/api/collections/%s/items/%s' % (ft['collection'], ft['id'])

    return {
        'id': str(ft['id']),
        'x': round((lon - lon0) * kx, 2),
        'z': round(-(lat - lat0) * ky, 2),
        'compass': round(math.radians(az % 360.0), 5),
        'rotation': None,
        'altitude': _rational(exif.get('Exif.GPSInfo.GPSAltitude')),
        'camera': camera,
        'parameters': params,
        'width': w,
        'height': h,
        'pano': pano,
        'date': date,
        'year': year,
        'sequence': ft.get('collection'),
        'creator': creator,
        'license': lic,
        'source': 'panoramax',
        'asset_url': chosen_asset['href'],
        'feature_url': self_link,
        'solved': False,
    }


def main():
    ap = argparse.ArgumentParser(description='Fetch token-free Panoramax street imagery for Grand Theft London.')
    ap.add_argument('game_dir', nargs='?', default='westminster', help='Game folder containing map.json (default: westminster)')
    ap.add_argument('--bbox', help='Explicit lon/lat bbox: minlon,minlat,maxlon,maxlat')
    ap.add_argument('--box', help='Explicit game-metre box: x0,z0,x1,z1')
    ap.add_argument('--out', help='Output directory (default: <root>/panoramax_walls)')
    ap.add_argument('--max-photos', type=int, default=400, help='Maximum photos to download (default: 400)')
    ap.add_argument('--asset', choices=('sd', 'hd', 'thumb'), default='sd', help='Asset quality tier (default: sd)')
    ap.add_argument('--all', action='store_true', help='Do not restrict to wall-facing geometry; sample evenly from all found photos')
    ap.add_argument('-y', '--yes', action='store_true', help='Download without interactive prompt')
    args = ap.parse_args()

    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
    map_path = os.path.join(root, args.game_dir, 'map.json')
    data = json.load(open(map_path))
    lat0, lon0 = data['c']['lat'], data['c']['lon']
    kx, ky = 111320 * math.cos(math.radians(lat0)), 110540
    out = args.out or os.path.join(root, 'panoramax_walls')

    if args.bbox:
        bbox = tuple(float(v) for v in args.bbox.split(','))
        box = (
            round((bbox[0] - lon0) * kx, 1),
            round(-(bbox[3] - lat0) * ky, 1),
            round((bbox[2] - lon0) * kx, 1),
            round(-(bbox[1] - lat0) * ky, 1),
        )
    else:
        box = tuple(float(v) for v in args.box.split(',')) if args.box else DEFAULT_BOX
        x0, z0, x1, z1 = box
        bbox = (lon0 + (x0 - 45) / kx, lat0 - (z1 + 45) / ky, lon0 + (x1 + 45) / kx, lat0 - (z0 - 45) / ky)

    found = {}
    print('Querying Panoramax (token-free) for bbox %s…' % (','.join('%.5f' % v for v in bbox)), flush=True)
    search(bbox, found)
    photos = [q for q in (tidy(ft, lat0, lon0, kx, ky, args.asset) for ft in found.values()) if q]
    print('%d usable photos returned by Panoramax.' % len(photos), flush=True)
    if not photos:
        sys.exit('No usable Panoramax photos found in bbox.')

    if args.all:
        chosen = spread_pick(photos, args.max_photos)
    else:
        points, edges = wall_points(data['b'], box)
        ranked = choose(points, edges, photos)
        chosen, covered = budget([ranked], args.max_photos)
        print('Wall stretches with >=1 facing Panoramax view: %d of %d (%d%%).' % (
            covered, len(points), 100 * covered // max(1, len(points))))
        if not chosen:
            print('No wall-matched photos found; falling back to spatial sample (--all).')
            chosen = spread_pick(photos, args.max_photos)

    print('To download: %d photos (asset=%s, roughly %.1f MB) into %s/' % (
        len(chosen), args.asset, len(chosen) * MB_EACH, out))
    if not args.yes:
        if input('Download them? [y/N] ').strip().lower() != 'y':
            sys.exit('Nothing downloaded.')

    os.makedirs(out, exist_ok=True)
    kept, total = [], 0
    for k, q in enumerate(chosen):
        path = os.path.join(out, '%s.jpg' % q['id'])
        if not os.path.exists(path):
            try:
                blob = get(q['asset_url'])
                with open(path, 'wb') as f:
                    f.write(blob)
            except Refused as e:
                print('  skipped %s: %s' % (q['id'], e))
                continue
        total += os.path.getsize(path)
        kept.append(q)
        if (k + 1) % 25 == 0:
            print('  %d/%d (%.1f MB)' % (k + 1, len(chosen), total / 1e6), flush=True)

    meta = {
        'source': 'Panoramax (api.panoramax.xyz)',
        'license': 'CC-BY-SA-4.0',
        'bbox': list(bbox),
        'box': list(box),
        'photos': kept,
    }
    with open(os.path.join(out, 'photos.json'), 'w') as f:
        json.dump(meta, f, indent=2)
    print('Done: %d photos, %.2f MB in %s/' % (len(kept), total / 1e6, out))


if __name__ == '__main__':
    main()
