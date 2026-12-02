"""Real ground heights, water levels and bridge deck profiles from Environment Agency LiDAR.

Usage: python tools/terrain.py map.json <lidar_cache_dir>     (run fetch_extras.py first)
Adds: hg  ground height grid (int16 centimetres, relative to `base` metres above sea level)
      th  River Thames surface, wl  per-water-polygon surface (null = Thames)
      br  {road index: [[x, z, y]...]} deck profiles for roads that are bridges, rb rail bridge decks
LiDAR: Environment Agency, Open Government Licence v3.0.
"""
import base64, json, math, os, sys
import numpy as np
from pyproj import Transformer
from shapely.geometry import Polygon, Point, LineString
from shapely.ops import unary_union
from shapely.prepared import prep
from skimage.draw import polygon as rasterize
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lidar_buildings as L
from scipy_free import median3

STEP = 4.0
BASE = 4.6        # metres above sea level that becomes y = 0 (Parliament Square)
TIDE = 0.4        # Thames surface, metres above sea level: a fairly low tide, so the river walls show


def main(path, cache):
    m = json.load(open(path)); half = m['c']['half']
    paths = L.setup(m['c'], cache); dtm = L.load(paths['dtm']); dsm = L.load(paths['dsm'])
    tf = Transformer.from_crs(4326, 27700, always_xy=True)

    def sample(a, x, z):
        E, N = tf.transform(L.LON0 + np.asarray(x) / L.KX, L.LAT0 - np.asarray(z) / 110540)
        r = np.clip(np.floor(L.N1 - N).astype(int), 0, a.shape[0] - 1); c = np.clip(np.floor(E - L.E0).astype(int), 0, a.shape[1] - 1)
        return a[r, c]

    x0 = -half - 10.0; n = int((2 * half + 20) / STEP) + 1
    xs = x0 + np.arange(n) * STEP
    X, Z = np.meshgrid(xs, xs)
    # median of a few 1 m samples round each grid point
    H = np.nanmedian(np.stack([sample(dtm, X + dx, Z + dz) for dx in (-1.3, 0, 1.3) for dz in (-1.3, 0, 1.3)]), axis=0)
    wet = np.zeros(H.shape, bool)
    polys = [Polygon(w).buffer(0) for w in m['w']]
    for P in polys:
        for g in getattr(P.buffer(2.5), 'geoms', [P.buffer(2.5)]):
            q = np.array(g.exterior.coords); rr, cc = rasterize((q[:, 1] - x0) / STEP, (q[:, 0] - x0) / STEP, H.shape); wet[rr, cc] = True
    # beside the Thames the survey still reads river level under bridge approaches and piers: treat that as water too
    river = unary_union([polys[i] for i in m['wr']]).buffer(35)
    nr = np.zeros(H.shape, bool)
    for g in getattr(river, 'geoms', [river]):
        q = np.array(g.exterior.coords); rr, cc = rasterize((q[:, 1] - x0) / STEP, (q[:, 0] - x0) / STEP, H.shape); nr[rr, cc] = True
    wet |= nr & (H < 3.45)
    H[wet | ~np.isfinite(H)] = np.nan
    while np.isnan(H).any():                      # grow land heights into the water so banks stay level to the edge
        p = np.pad(H, 1, mode='edge')
        s = np.stack([p[:-2, 1:-1], p[2:, 1:-1], p[1:-1, :-2], p[1:-1, 2:]])
        ok = np.isfinite(s).sum(0); fill = np.isnan(H) & (ok > 0)
        H[fill] = np.nansum(s, axis=0)[fill] / ok[fill]
    H = median3(H) - BASE
    # underpasses, car park ramps and lightwells show up as pits: fill anything well below its neighbourhood
    for r in (3, 6):
        pad = np.pad(H, r, mode='edge')
        ring = np.median(np.stack([pad[r + dj:r + dj + n, r + di:r + di + n] for dj in (-r, 0, r) for di in (-r, 0, r)]), axis=0)
        H = np.where(H < ring - 1.2, ring, H)
    H = np.maximum(H, -3.7)

    levels = []
    for P in polys:
        if P.is_empty: levels.append(None); continue
        if len(levels) in m['wr']: levels.append(None); continue     # the Thames
        edge = [c for g in getattr(P, 'geoms', [P]) for c in g.exterior.coords]
        bank = np.percentile([float(sample(dtm, x, z)) for x, z in edge], 20)
        rp = P.representative_point(); inside = float(sample(dtm, rp.x, rp.y))
        levels.append(round(float(min(inside, bank) - 0.25 - BASE), 2))

    thames = unary_union([polys[i] for i in m['wr']]).buffer(0.5).buffer(-0.5)

    def ground(x, z):
        i = min(max((x - x0) / STEP, 0), n - 1.001); j = min(max((z - x0) / STEP, 0), n - 1.001)
        a, b = int(i), int(j); u, v = i - a, j - b
        return float((H[b, a] * (1 - u) + H[b, a + 1] * u) * (1 - v) + (H[b + 1, a] * (1 - u) + H[b + 1, a + 1] * u) * v)

    def densify(line, step=4.0):
        s = LineString(line); k = max(1, int(math.ceil(s.length / step)))
        return [(s.interpolate(i / k, normalized=True)) for i in range(k + 1)]

    def profile(line):
        pts = densify(line)
        raw = []
        for p in pts:
            around = [(p.x + dx, p.y + dz) for dx in (-1, 0, 1) for dz in (-1, 0, 1)]
            top = float(np.median([sample(dsm, x, z) for x, z in around])) - BASE
            g = ground(p.x, p.y)
            if thames.contains(Point(p.x, p.y)): g = TIDE - BASE + 4.0     # deck sits at least this far above the water
            raw.append(min(max(top, g), g + 6.0))
        raw = np.array(raw)
        med = np.array([np.median(raw[max(0, i - 4):i + 5]) for i in range(len(raw))])
        sm = np.array([med[max(0, i - 3):i + 4].mean() for i in range(len(med))])
        # ends meet the ground unless they continue over water
        for end, rng in ((0, range(len(pts))), (-1, range(len(pts) - 1, -1, -1))):
            p = pts[end]
            if thames.buffer(8).contains(Point(p.x, p.y)): continue
            target = ground(p.x, p.y)
            for k, i in enumerate(rng):
                d = k * 4.0
                if d > 24: break
                w = d / 24.0; sm[i] = target * (1 - w) + sm[i] * w
        return [[round(p.x, 1), round(p.y, 1), round(float(h), 2)] for p, h in zip(pts, sm)]

    kx = L.KX
    br, rb = {}, []
    keys = {}
    for i, (line, w) in enumerate(m['r']):
        for q in line: keys.setdefault((q[0], q[1]), set()).add(i)
    for b in m.get('bw', []):
        if len(b['p']) < 2: continue
        if b['rail']:
            ln = LineString(b['p'])
            if ln.length > 18: rb.append([profile(b['p']), 4.6])
            continue
        rounded = [(round(round(x, 1)), round(round(z, 1))) for x, z in b['p']]
        cands = None
        for q in rounded:
            s = keys.get(q, set()); cands = s if cands is None else cands & s
        hit = [i for i in cands or [] if len(m['r'][i][0]) == len(rounded)]
        if not hit and b['hw']:      # allow a metre of rounding difference
            for i, (line, w) in enumerate(m['r']):
                if len(line) == len(rounded) and all(abs(p[0] - q[0]) <= 1.5 and abs(p[1] - q[1]) <= 1.5 for p, q in zip(line, rounded)): hit = [i]; break
        if hit: br[str(hit[0])] = profile(b['p'])

    # decks of parallel carriageways and pavements on the same bridge should agree
    allp = [(i, k, q) for i, pr in br.items() for k, q in enumerate(pr)]
    A = np.array([[q[0], q[1], q[2]] for _, _, q in allp])
    for j, (i, k, q) in enumerate(allp):
        if not thames.contains(Point(q[0], q[1])): continue
        near = (np.hypot(A[:, 0] - q[0], A[:, 1] - q[1]) < 14)
        br[i][k][2] = round(float(np.median(A[near, 2])), 2)

    # build up the abutments: where a deck crosses the river bank, raise the ground beneath it to meet it
    bank = thames.exterior if thames.geom_type == 'Polygon' else thames.boundary
    for i, pr in br.items():
        r = m['r'][int(i)][1] / 2 + 6
        for x, z, h in pr:
            if bank.distance(Point(x, z)) > 22: continue
            c0, c1 = max(0, int((x - r - x0) / STEP)), min(n, int((x + r - x0) / STEP) + 2); r0, r1 = max(0, int((z - r - x0) / STEP)), min(n, int((z + r - x0) / STEP) + 2)
            GX, GZ = np.meshgrid(xs[c0:c1], xs[r0:r1]); near = np.hypot(GX - x, GZ - z) < r
            H[r0:r1, c0:c1][near] = np.maximum(H[r0:r1, c0:c1][near], h - 0.03)

    m['hg'] = {'x0': x0, 'step': STEP, 'n': n, 'b': base64.b64encode(np.round(H * 100).astype('<i2').tobytes()).decode()}
    m['th'] = round(TIDE - BASE, 2); m['wl'] = levels; m['br'] = br; m['rb'] = rb
    json.dump(m, open(path, 'w'), separators=(',', ':'))
    print('grid', n, 'range', float(H.min()), float(H.max()), 'road bridges', len(br), 'rail bridges', len(rb))


if __name__ == '__main__':
    main(*sys.argv[1:3])
