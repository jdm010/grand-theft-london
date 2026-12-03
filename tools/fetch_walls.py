"""Download the Mapillary street photos that best show each building front along Whitehall.

For every outward-facing wall in the area it looks for photos taken in front of that wall, looking at it,
with nothing built in between, and keeps the sharpest few. It then says how many photos and roughly how
many megabytes that is, and only downloads if you answer y.

Mapillary imagery is licensed CC BY-SA 4.0 (faces and number plates are already blurred by Mapillary):
each photo keeps its photographer's name. Standard library only.

Run from the project folder:
    python3 -I tools/fetch_walls.py westminster
It asks for your Mapillary client access token (hidden as you type; create one free at
https://www.mapillary.com/dashboard/developers). You can also set MAPILLARY_TOKEN instead.
Output: mapillary_walls/<id>.jpg and mapillary_walls/photos.json (camera details for each)
"""
import getpass, json, math, os, sys, time, urllib.error, urllib.parse, urllib.request

BOX = (150, -700, 460, 30)          # Whitehall in game metres: x min, z min, x max, z max (z runs south)
API = 'https://graph.mapillary.com/images'
FIELDS = ('id,computed_geometry,geometry,computed_compass_angle,compass_angle,computed_rotation,computed_altitude,'
          'camera_type,camera_parameters,width,height,captured_at,is_pano,creator,sequence')
MAX_PHOTOS = 400
PER_POINT = 4                       # photos wanted for each stretch of wall: several, so passing traffic can be voted out
STEP = 8.0                          # one test point per this many metres of wall
MB_EACH = 0.45                      # a 2048 pixel wide Mapillary picture, roughly


class Refused(Exception):
    pass


def get(url, token=None, tries=4):
    headers = {'User-Agent': 'game-map-builder/1.0 (hobby project)'}
    if token:
        headers['Authorization'] = 'OAuth ' + token
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                sys.exit('Mapillary refused the token (HTTP %d). Check it is a client access token starting with "MLY|".' % e.code)
            if i == tries - 1:
                raise Refused('HTTP %d' % e.code)
        except Exception as e:
            if i == tries - 1:
                raise Refused(type(e).__name__)
        time.sleep(2 * (i + 1))


def search(bbox, token, found, depth=0):
    """All photos in a lon/lat box, splitting it whenever the answer is full or the server gives up."""
    url = API + '?' + urllib.parse.urlencode({'fields': FIELDS, 'bbox': ','.join('%.6f' % v for v in bbox), 'limit': 2000})
    try:
        data = json.loads(get(url, token, tries=2)).get('data', [])
    except Refused as e:
        if depth >= 4:
            print('  gave up on one small patch (%s)' % e)
            return
        data = None
    if data is not None:
        for im in data:
            found[im['id']] = im
        if len(data) < 2000 or depth >= 4:
            return
    w, s, e_, n = bbox
    mx, my = (w + e_) / 2, (s + n) / 2
    for part in ((w, s, mx, my), (mx, s, e_, my), (w, my, mx, n), (mx, my, e_, n)):
        search(part, token, found, depth + 1)


def crosses(a, b, c, d):
    def side(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    return side(a, b, c) * side(a, b, d) < 0 and side(c, d, a) * side(c, d, b) < 0


def wall_points(buildings):
    """Test points along every outward-facing wall in the area, each with its outward direction."""
    x0, z0, x1, z1 = BOX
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


def street_fronts(points, data):
    """Splits the test points into the fronts that face Whitehall itself, and everything else."""
    line = []
    for k, name in (data.get('rn') or {}).items():
        if name in ('Whitehall', 'Parliament Street'):
            p = data['r'][int(k)][0]
            line += [(a[0] + (b[0] - a[0]) * t / 8, a[1] + (b[1] - a[1]) * t / 8) for a, b in zip(p, p[1:]) for t in range(9)]
    front, rest = [], []
    for x, z, nx, nz in points:
        near = min(line, key=lambda q: (q[0] - x) ** 2 + (q[1] - z) ** 2, default=None)
        d = math.hypot(near[0] - x, near[1] - z) if near else 1e9
        facing = d < 45 and ((near[0] - x) * nx + (near[1] - z) * nz) / max(d, 0.1) > 0.6
        (front if facing else rest).append((x, z, nx, nz))
    return front, rest


def choose(points, edges, photos):
    """The photos wanted by each test point, best first."""
    ranked = []
    for x, z, nx, nz in points:
        face = (x + nx * 0.4, z + nz * 0.4)
        options = []
        for q in photos:
            dx, dz = q['x'] - x, q['z'] - z
            out = dx * nx + dz * nz                      # how far in front of the wall the camera stood
            if not 5 <= out <= 45:
                continue
            dist = math.hypot(dx, dz)
            square = out / dist                          # 1 = looking straight at the wall
            if square < 0.5:
                continue
            if not q['pano']:
                look = (math.sin(q['compass']), -math.cos(q['compass']))
                reach = 0.45 if q['camera'] == 'perspective' else 0.15
                if (-dx * look[0] - dz * look[1]) / dist < reach:
                    continue
            sharp = (q['width'] / (2 * math.pi) if q['pano'] else q['width'] * 0.8)
            sharp = min(sharp, 2048 / (2 * math.pi) if q['pano'] else 2048 * 0.8)
            score = sharp / max(dist, 9) * square * square * (1.0 + 0.04 * max(0, q['year'] - 2016)) * (1.0 if q['solved'] else 0.5)
            options.append((score, q))
        options.sort(key=lambda o: -o[0])
        picked = []
        for score, q in options:
            if any(math.hypot(q['x'] - o['x'], q['z'] - o['z']) < 3 for o in picked):
                continue
            if any(crosses((q['x'], q['z']), face, a, b) for a, b in edges):
                continue
            picked.append(q)
            if len(picked) == PER_POINT:
                break
        ranked.append(picked)
    return ranked


def budget(groups):
    """Spends the photo allowance on the groups in order; in each, every stretch gets a first photo before any gets a second."""
    chosen = {}
    for ranked in groups:
        for turn in range(PER_POINT):
            for picked in ranked:
                if turn < len(picked) and len(chosen) < MAX_PHOTOS:
                    chosen[picked[turn]['id']] = picked[turn]
    covered = [sum(1 for picked in ranked if any(q['id'] in chosen for q in picked)) for ranked in groups]
    return list(chosen.values()), covered


def tidy(im, lat0, lon0, kx, ky):
    g = im.get('computed_geometry') or im.get('geometry')
    if not g:
        return None
    lon, lat = g['coordinates'][:2]
    compass = im.get('computed_compass_angle', im.get('compass_angle'))
    camera = im.get('camera_type') or 'perspective'
    pano = bool(im.get('is_pano')) or camera in ('spherical', 'equirectangular')
    if compass is None and not im.get('computed_rotation'):
        return None
    taken = time.gmtime((im.get('captured_at') or 0) / 1000)
    return {'id': str(im['id']), 'x': round((lon - lon0) * kx, 2), 'z': round(-(lat - lat0) * ky, 2), 'compass': math.radians(compass or 0),
            'rotation': im.get('computed_rotation'), 'altitude': im.get('computed_altitude'), 'camera': camera,
            'parameters': im.get('camera_parameters'), 'width': im.get('width') or 2048, 'height': im.get('height') or 1536,
            'pano': pano, 'date': time.strftime('%Y-%m-%d', taken), 'year': taken.tm_year, 'sequence': im.get('sequence'),
            'creator': (im.get('creator') or {}).get('username', 'Mapillary contributor'),
            'solved': bool(im.get('computed_rotation') and im.get('computed_geometry'))}


def main():
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
    data = json.load(open(os.path.join(root, sys.argv[1] if len(sys.argv) > 1 else 'westminster', 'map.json')))
    lat0, lon0 = data['c']['lat'], data['c']['lon']
    kx, ky = 111320 * math.cos(math.radians(lat0)), 110540
    out = os.path.join(root, 'mapillary_walls')
    token = os.environ.get('MAPILLARY_TOKEN') or getpass.getpass('Mapillary client access token (hidden): ').strip()
    if not token:
        sys.exit('No token given.')
    x0, z0, x1, z1 = BOX
    bbox = (lon0 + (x0 - 45) / kx, lat0 - (z1 + 45) / ky, lon0 + (x1 + 45) / kx, lat0 - (z0 - 45) / ky)
    found = {}
    print('Asking Mapillary which photos exist along Whitehall…', flush=True)
    step = 4
    for i in range(step):
        for j in range(step):
            w, s, e, n = bbox
            search((w + (e - w) * i / step, s + (n - s) * j / step, w + (e - w) * (i + 1) / step, s + (n - s) * (j + 1) / step), token, found)
        print('  %d%%: %d photos listed' % (100 * (i + 1) // step, len(found)), flush=True)
    photos = [q for q in (tidy(im, lat0, lon0, kx, ky) for im in found.values()) if q]
    points, edges = wall_points(data['b'])
    front, rest = street_fronts(points, data)
    chosen, covered = budget([choose(front, edges, photos), choose(rest, edges, photos)])
    if not chosen:
        sys.exit('No usable photos found (%d listed).' % len(photos))
    print('\n%d photos listed.' % len(photos))
    print('Fronts facing Whitehall with at least one good view: %d of %d stretches (%d%%).' % (covered[0], len(front), 100 * covered[0] // max(1, len(front))))
    print('Other walls in the area: %d of %d stretches.' % (covered[1], len(rest)))
    print('To download: %d photos from Mapillary, roughly %d MB, into mapillary_walls/' % (len(chosen), round(len(chosen) * MB_EACH)))
    if input('Download them? [y/N] ').strip().lower() != 'y':
        sys.exit('Nothing downloaded.')
    os.makedirs(out, exist_ok=True)
    kept, total = [], 0
    for k, q in enumerate(chosen):
        path = os.path.join(out, '%s.jpg' % q['id'])
        if not q['id'].isdigit():
            continue
        if not os.path.exists(path):
            try:
                url = json.loads(get('https://graph.mapillary.com/%s?fields=thumb_2048_url' % q['id'], token))['thumb_2048_url']
                blob = get(url)                          # the picture's own address needs no token
                open(path, 'wb').write(blob)
            except (Refused, KeyError, ValueError) as e:
                print('  skipped %s: %s' % (q['id'], e))
                continue
        total += os.path.getsize(path)
        kept.append(q)
        json.dump({'box': BOX, 'photos': kept}, open(os.path.join(out, 'photos.json'), 'w'), separators=(',', ':'))
        if (k + 1) % 25 == 0:
            print('  %d/%d (%.0f MB)' % (k + 1, len(chosen), total / 1e6), flush=True)
    print('Done: %d photos, %.0f MB in mapillary_walls/' % (len(kept), total / 1e6))


if __name__ == '__main__':
    main()
