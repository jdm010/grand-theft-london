"""Download a spread of Mapillary street photos around Canary Wharf for Wharf Rush.

Mapillary imagery is licensed CC BY-SA 4.0: each photo keeps its photographer's name and a link
back to Mapillary, and the game shows both. Uses only the Python standard library (plus macOS `sips`
to shrink the JPEGs if it is available).

Run from the game folder:
    python3 tools/fetch_mapillary.py [game_dir]
When <game_dir> is given (e.g. westminster), centre/size are read from <game_dir>/map.json and photos are written to <game_dir>/photos.
It asks for your Mapillary client access token (hidden as you type; create one free at
https://www.mapillary.com/dashboard/developers). You can also set MAPILLARY_TOKEN instead.
Output: photos/<id>.jpg and photos/photos.json  ([[x, z, heading, id, date, creator], ...] in game metres)
"""
import getpass, json, math, os, shutil, subprocess, sys, time, urllib.parse, urllib.request

LAT0, LON0 = 51.5048, -0.0195
HALF = 1000            # game area is +-1000 m around LAT0/LON0
OUT = 'photos'
if len(sys.argv) > 1:
    game_dir = sys.argv[1]
    c = json.load(open(os.path.join(game_dir, 'map.json'))).get('c', {})
    LAT0 = c.get('lat', LAT0); LON0 = c.get('lon', LON0); HALF = int(c.get('half', HALF))
    OUT = os.path.join(game_dir, 'photos')
KX = 111320 * math.cos(math.radians(LAT0)); KY = 110540
CELL = 35              # keep at most one photo per 35 m square
MAX_PHOTOS = 450       # keeps the published game under its file limits
API = 'https://graph.mapillary.com/images'
FIELDS = 'id,computed_geometry,geometry,compass_angle,computed_compass_angle,captured_at,is_pano,creator,thumb_1024_url'


def get(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'wharf-rush-photo-fetch'}), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                sys.exit('Mapillary refused the token (HTTP %d). Check it is a client access token starting with "MLY|".' % e.code)
            if i == tries - 1: raise
        except Exception:
            if i == tries - 1: raise
        time.sleep(2 * (i + 1))


def to_local(lon, lat):
    return (lon - LON0) * KX, -(lat - LAT0) * KY


def main():
    token = os.environ.get('MAPILLARY_TOKEN') or getpass.getpass('Mapillary client access token (hidden): ').strip()
    if not token:
        sys.exit('No token given.')
    lon0, lon1 = LON0 - HALF / KX, LON0 + HALF / KX
    lat0, lat1 = LAT0 - HALF / KY, LAT0 + HALF / KY
    n = 4                                          # split into 4x4 boxes; the API caps results per call
    found = {}
    for i in range(n):
        for j in range(n):
            bb = [lon0 + (lon1 - lon0) * i / n, lat0 + (lat1 - lat0) * j / n, lon0 + (lon1 - lon0) * (i + 1) / n, lat0 + (lat1 - lat0) * (j + 1) / n]
            url = API + '?' + urllib.parse.urlencode({'access_token': token, 'fields': FIELDS, 'bbox': ','.join('%.6f' % v for v in bb), 'limit': 2000})
            pages = 0
            while url and pages < 5:
                d = json.loads(get(url)); pages += 1
                for im in d.get('data', []):
                    found[im['id']] = im
                url = (d.get('paging') or {}).get('next')
            print('  box %d/%d: %d photos so far' % (i * n + j + 1, n * n, len(found)), flush=True)
    # one photo per cell: prefer normal (non-360) photos, then the most recent
    cells = {}
    for im in found.values():
        g = im.get('computed_geometry') or im.get('geometry')
        if not g or not im.get('thumb_1024_url'): continue
        x, z = to_local(*g['coordinates'][:2])
        if abs(x) > HALF or abs(z) > HALF: continue
        key = (int((x + HALF) // CELL), int((z + HALF) // CELL))
        score = (0 if im.get('is_pano') else 1, im.get('captured_at') or 0)
        if key not in cells or score > cells[key][0]:
            cells[key] = (score, x, z, im)
    picks = sorted(cells.values(), key=lambda c: math.hypot(c[1], c[2]))[:MAX_PHOTOS]   # nearest the centre first
    print('Downloading %d photos (one per %d m square)…' % (len(picks), CELL), flush=True)
    os.makedirs(OUT, exist_ok=True)
    sips = shutil.which('sips')
    rows = []
    for k, (_, x, z, im) in enumerate(picks):
        path = os.path.join(OUT, '%s.jpg' % im['id'])
        if not os.path.exists(path):
            try:
                open(path, 'wb').write(get(im['thumb_1024_url']))
                if sips:  # shrink to 800 px, quality 40: about 60 KB each
                    subprocess.run([sips, '-Z', '800', '-s', 'formatOptions', '40', path], capture_output=True)
            except Exception as e:
                print('  skipped %s: %s' % (im['id'], e)); continue
        comp = im.get('computed_compass_angle', im.get('compass_angle')) or 0
        heading = math.pi - math.radians(comp)        # Mapillary compass (clockwise from north) -> game heading
        date = time.strftime('%Y-%m-%d', time.gmtime((im.get('captured_at') or 0) / 1000))
        creator = (im.get('creator') or {}).get('username', 'Mapillary contributor')
        rows.append([round(x, 1), round(z, 1), round(heading, 3), str(im['id']), date, creator, 1 if im.get('is_pano') else 0])
        if (k + 1) % 50 == 0: print('  %d/%d' % (k + 1, len(picks)), flush=True)
    json.dump(rows, open(os.path.join(OUT, 'photos.json'), 'w'), separators=(',', ':'))
    size = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print('Done: %d photos, %.1f MB in %s/' % (len(rows), size / 1e6, OUT))


if __name__ == '__main__':
    main()
