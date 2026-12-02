"""Turn Environment Agency LiDAR (DSM - DTM, 1 m) into stepped building shapes and tree positions.

Inputs : map.json from tools/fetch_osm.py (its "c" gives the centre and half-size). The Environment Agency
         1 m composite DSM and DTM for that area are downloaded from the EA WCS into <cache_dir>.
Output : merged into map.json as "lb" (stepped tiers per footprint) and "t" (tree crowns).

LiDAR: Environment Agency, Open Government Licence v3.0.
Usage  : python lidar_buildings.py map.json <cache_dir>
"""
import json, math, sys
import numpy as np, tifffile
from pyproj import Transformer
from skimage.draw import polygon as rasterize
from skimage.measure import find_contours
from skimage.feature import peak_local_max
from scipy_free import median3  # local helper below (no scipy dependency)

LAT0 = LON0 = KX = E0 = N1 = None
KY = 110540
HALF = 1050               # local grid covers -HALF..HALF metres (set from the map)
WCS = {'dsm': ('lidar-composite-digital-surface-model-first-return-dsm-1m', 'df4e3ec3-315e-48aa-aaaf-b5ae74d7b2bb__Lidar_Composite_Elevation_FZ_DSM_1m'),
       'dtm': ('lidar-composite-digital-terrain-model-dtm-1m', '13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m')}


def setup(c, cache):
    """Set the local frame from the map centre and download the EA rasters that cover it."""
    import os, time, urllib.request
    global LAT0, LON0, KX, E0, N1, HALF
    LAT0, LON0 = c['lat'], c['lon']; KX = 111320 * math.cos(math.radians(LAT0)); HALF = int(c['half']) + 50
    t = Transformer.from_crs(4326, 27700, always_xy=True)
    pts = [t.transform(LON0 + x / KX, LAT0 - z / KY) for x in (-HALF - 50, HALF + 50) for z in (-HALF - 50, HALF + 50)]
    E0 = int(min(p[0] for p in pts)) // 10 * 10; E1 = int(max(p[0] for p in pts)) // 10 * 10 + 10
    N0 = int(min(p[1] for p in pts)) // 10 * 10; N1 = int(max(p[1] for p in pts)) // 10 * 10 + 10
    os.makedirs(cache, exist_ok=True); paths = {}
    for k, (svc, cov) in WCS.items():
        path = os.path.join(cache, '%s_%d_%d_%d_%d.npy' % (k, E0, N0, E1, N1)); paths[k] = path
        if os.path.exists(path): continue
        whole = np.full((N1 - N0, E1 - E0), np.nan, np.float32)
        T = 2000                                     # the service is happiest with tiles of a couple of kilometres
        for e in range(E0, E1, T):
            for nn in range(N0, N1, T):
                e1, n1 = min(e + T, E1), min(nn + T, N1)
                tp = os.path.join(cache, '%s_tile_%d_%d_%d_%d.tif' % (k, e, nn, e1, n1))
                if not os.path.exists(tp):
                    url = ('https://environment.data.gov.uk/spatialdata/%s/wcs?service=WCS&version=2.0.1&request=GetCoverage&CoverageId=%s'
                           '&format=image/tiff&subset=E(%d,%d)&subset=N(%d,%d)' % (svc, cov, e, e1, nn, n1))
                    print('downloading', k, e, nn, '...', flush=True)
                    for attempt in range(5):
                        try:
                            blob = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'lidar-fetch'}), timeout=600).read(); break
                        except Exception as ex:
                            print('  retrying:', ex); time.sleep(5 * (attempt + 1))
                    open(tp, 'wb').write(blob)
                a = load_tif(tp); h, w = a.shape
                r = N1 - n1; c = e - E0
                whole[r:r + h, c:c + w] = a[:whole.shape[0] - r, :whole.shape[1] - c]
        np.save(path, whole)
    return paths
STEP = 3.0                # tier quantisation (about one storey)


def load_tif(path):
    a = tifffile.imread(path).astype(np.float32)
    a[a < -1000] = np.nan
    return a


def load(path):
    return np.load(path)


def local_grid(dsm, dtm):
    """Resample nDSM (height above ground) onto the game's local grid, 1 m cells, x east / z south."""
    n = 2 * HALF
    xs = np.arange(n) - HALF + 0.5
    tf = Transformer.from_crs(4326, 27700, always_xy=True)
    out = np.zeros((n, n), np.float32)
    for z0 in range(0, n, 500):                     # in strips, to keep memory modest
        X, Z = np.meshgrid(xs, xs[z0:z0 + 500])
        E, N = tf.transform(LON0 + X / KX, LAT0 - Z / KY)
        c = np.clip(np.floor(E - E0).astype(int), 0, dsm.shape[1] - 1)
        r = np.clip(np.floor(N1 - N).astype(int), 0, dsm.shape[0] - 1)
        out[z0:z0 + 500] = np.nan_to_num(dsm[r, c] - dtm[r, c], nan=0.0)
    return out


def to_cells(p):  # local metres -> (rows, cols)
    return np.array([q[1] + HALF for q in p]), np.array([q[0] + HALF for q in p])


def contour_polys(mask, r0, c0, tol=0.9):
    """Outer contours of a boolean mask (in a bbox crop) as simplified local-metre polygons."""
    from shapely.geometry import Polygon
    pad = np.pad(mask, 1).astype(float)
    out = []
    for cnt in find_contours(pad, 0.5):
        pts = [(c - 1 + c0 - HALF + 0.5, r - 1 + r0 - HALF + 0.5) for r, c in cnt]   # cell centres -> metres
        if len(pts) < 4: continue
        poly = Polygon(pts).buffer(0)
        if poly.is_empty: continue
        polys = [poly] if poly.geom_type == 'Polygon' else list(poly.geoms)
        out += [g.simplify(tol, preserve_topology=True) for g in polys]
    return out


def building_tiers(h, foot):
    from shapely.geometry import Polygon
    rr, cc = to_cells(foot)
    r_idx, c_idx = rasterize(rr, cc, h.shape)
    if len(r_idx) < 12:
        return None
    vals = h[r_idx, c_idx]
    vals = vals[np.isfinite(vals)]
    top = float(np.percentile(vals, 97))
    if top < 2.5:
        return None
    fp = Polygon(foot).buffer(0)
    if fp.is_empty: return None
    if len(r_idx) < 150:                                       # small: one solid block
        return top, [[foot, 0.0, round(float(np.percentile(vals, 85)), 1)]]
    # crop to the footprint bbox
    r0, r1, c0, c1 = r_idx.min(), r_idx.max() + 1, c_idx.min(), c_idx.max() + 1
    inside = np.zeros((r1 - r0, c1 - c0), bool); inside[r_idx - r0, c_idx - c0] = True
    hh = median3(np.where(inside, h[r0:r1, c0:c1], 0.0))
    area = inside.sum()
    # candidate tier tops: levels where the covered area changes by a meaningful amount
    levels = np.arange(STEP, top + STEP, STEP)
    cover = np.array([(hh >= L).sum() for L in levels]) / area
    tops = []
    for i, L in enumerate(levels):
        nxt = cover[i + 1] if i + 1 < len(levels) else 0.0
        if cover[i] > 0.03 and cover[i] - nxt > max(0.06, cover[i] * 0.18):
            tops.append(float(L))
    if not tops or tops[-1] < top - STEP:
        tops.append(round(top, 1))
    tops = tops[-6:]                                           # keep at most six tiers
    prisms, y0 = [], 0.0
    for t in tops:
        region = hh >= (t - STEP * 0.5)
        frac = region.sum() / area
        if frac < 0.02: continue
        if frac > 0.9:
            shapes = [fp]
        else:
            # contours include hole outlines; fill and merge so each tier is one clean outline set
            from shapely.ops import unary_union
            merged = unary_union([Polygon(g.exterior) for g in contour_polys(region, r0, c0)]).intersection(fp)
            shapes = [merged]
        for g in shapes:
            parts = [g] if g.geom_type == 'Polygon' else [x for x in getattr(g, 'geoms', []) if x.geom_type == 'Polygon']
            for part in parts:
                if part.area < 25: continue
                ring = [[round(x, 1), round(z, 1)] for x, z in list(part.exterior.coords)[:-1]]
                if len(ring) >= 3:
                    prisms.append([ring, round(y0, 1), round(t, 1)])
        y0 = t
    return (top, prisms) if prisms else None


def trees(h, data):
    """Tree crowns: local maxima of 4-30 m vegetation outside buildings, water and the DLR."""
    veg = (h > 4) & (h < 30)
    block = np.zeros(h.shape, bool)
    for p in [b[0] for b in data['b']] + data['w']:
        rr, cc = to_cells(p); r, c = rasterize(rr, cc, h.shape); block[r, c] = True
    for line in data['rl']:                                    # viaduct: mask a 6 m corridor
        for a, b in zip(line, line[1:]):
            n = int(max(abs(b[0] - a[0]), abs(b[1] - a[1]))) + 1
            for t in np.linspace(0, 1, n):
                x = a[0] + (b[0] - a[0]) * t + HALF; z = a[1] + (b[1] - a[1]) * t + HALF
                block[max(0, int(z) - 3):int(z) + 4, max(0, int(x) - 3):int(x) + 4] = True
    # grow the building mask by 2 m so wall edges don't read as trees
    grown = block.copy()
    for d in (1, 2):
        grown[d:] |= block[:-d]; grown[:-d] |= block[d:]; grown[:, d:] |= block[:, :-d]; grown[:, :-d] |= block[:, d:]
    cand = np.where(veg & ~grown, h, 0)
    peaks = peak_local_max(cand, min_distance=4, threshold_abs=5)
    # a crown is rough; reject flat plateaus (canopies, bus shelters, parked lorries)
    out = []
    for r, c in peaks:
        win = cand[max(0, r - 2):r + 3, max(0, c - 2):c + 3]
        if (win > 0).sum() < 12 or win.std() < 0.5: continue
        out.append([round(c - HALF + 0.5, 1), round(r - HALF + 0.5, 1), round(float(h[r, c]), 1)])
    return out


def main(map_path, cache):
    data = json.load(open(map_path))
    paths = setup(data['c'], cache) if 'c' in data else None
    if paths is None:  # older Canary Wharf map without a centre record
        sys.exit('map has no "c" centre; regenerate it with tools/fetch_osm.py')
    h = local_grid(load(paths['dsm']), load(paths['dtm']))
    blds, changed = [], 0
    for i, (foot, osm_h, *_) in enumerate(data['b']):
        if (i + 1) % 1000 == 0: print('  buildings', i + 1, flush=True)
        res = building_tiers(h, foot)
        if not res: continue
        top, prisms = res
        blds.append([i, round(top, 1), prisms])
        if abs(top - osm_h) > 3: changed += 1
    tr = trees(h, data)
    data['lb'] = blds; data['t'] = tr
    json.dump(data, open(map_path, 'w'), separators=(',', ':'))
    tiers = sum(len(b[2]) for b in blds)
    print(f'{len(blds)} buildings, {tiers} prisms, {changed} with height corrected >3 m, {len(tr)} trees')


if __name__ == '__main__':
    main(*sys.argv[1:3])
