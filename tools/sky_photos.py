"""Turns the downloaded HDR sky photos into compact pictures the game can light itself with.

Skies: Poly Haven (CC0). Each is brought to a chosen average brightness and stored as
byte = (L / (1 + L)) ** (1 / 2.2), which keeps bright cloud without banding the blue.
Writes <game_dir>/skies/*.webp and <game_dir>/skies.json (where the sun is, the horizon colour).
Usage: python -I tools/sky_photos.py <hdr_dir> [game_dir=westminster]
"""
import json, math, os, sys
import numpy as np
from PIL import Image

src = sys.argv[1]
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', sys.argv[2] if len(sys.argv) > 2 else 'westminster')
out = os.path.join(root, 'skies')
os.makedirs(out, exist_ok=True)

# name: (file id, width in the game, average brightness of the sky without its sun)
SKIES = {'day': ('kloofendal_48d_partly_cloudy_puresky', 4096, 0.78),  'rain': ('overcast_soil_puresky', 2048, 0.62), 'night': ('qwantani_night_puresky', 4096, 0.018)}


def read_hdr(path):
    f = open(path, 'rb')
    assert f.readline().startswith(b'#?')
    while f.readline().strip():
        pass
    dims = f.readline().split()
    h, w = int(dims[1]), int(dims[3])
    data = f.read()
    px = np.zeros((h, 4, w), np.uint8)
    p = 0
    for y in range(h):
        assert data[p] == 2 and data[p + 1] == 2 and (data[p + 2] << 8 | data[p + 3]) == w
        p += 4
        for c in range(4):
            x = 0
            row = px[y, c]
            while x < w:
                n = data[p]
                if n > 128:
                    n -= 128
                    row[x:x + n] = data[p + 1]
                    p += 2
                else:
                    row[x:x + n] = np.frombuffer(data, np.uint8, n, p + 1)
                    p += 1 + n
                x += n
    e = px[:, 3, :].astype(np.int32)
    scale = np.where(e > 0, np.ldexp(1.0, e - 136), 0.0).astype(np.float32)
    return np.stack([px[:, i, :] * scale for i in range(3)], -1).astype(np.float32)


meta = {}
lum_of = np.array([0.2126, 0.7152, 0.0722], np.float32)
for name, (fid, width, target) in SKIES.items():
    img = read_hdr(os.path.join(src, f'{fid}_4k.hdr'))
    h, w = img.shape[:2]
    lum = img @ lum_of
    up = lum[:h // 2]
    weight = np.sin((np.arange(h // 2) + 0.5) / h * math.pi)[:, None] * np.ones(w)
    cap = np.percentile(up, 99.0)
    mean = float((np.minimum(up, cap) * weight).sum() / weight.sum())
    k = target / mean
    # the sun: the middle of the very brightest patch
    ys, xs = np.nonzero(up > up.max() * 0.5)
    wt = up[ys, xs]
    ang = (xs + 0.5) / w * math.tau
    az = math.atan2(float((np.sin(ang) * wt).sum()), float((np.cos(ang) * wt).sum()))
    sy = float((ys * wt).sum() / wt.sum())
    lin = np.minimum(img * k, 60.0)
    if width < w:
        f = w // width
        lin = lin.reshape(h // f, f, width, f, 3).mean((1, 3))
    enc = (lin / (1.0 + lin)) ** (1 / 2.2)
    rng = np.random.default_rng(3)
    byte = np.clip(enc * 255 + rng.random(enc.shape[:2])[..., None] - 0.5, 0, 255).round().astype(np.uint8)
    Image.fromarray(byte).save(os.path.join(out, f'{name}.webp'), quality=92, method=5)
    band = np.minimum(img[int(h * 0.475):int(h * 0.497)] * k, 3.0)
    meta[name] = {'source': fid, 'sunU': round((az / math.tau) % 1.0, 5), 'sunElevation': round(90 - (sy + 0.5) / h * 180, 2),
                  'sunRatio': round(float(up.max() / mean), 1), 'horizon': [round(float(v), 4) for v in np.median(band.reshape(-1, 3), 0)]}
    print(name, meta[name], os.path.getsize(os.path.join(out, f'{name}.webp')) // 1000, 'KB', flush=True)
    del img, lum, up, lin, enc, byte

json.dump(meta, open(os.path.join(root, 'skies.json'), 'w'), indent=1)
open(os.path.join(out, 'CREDITS.txt'), 'w').write(
    'Sky photos from Poly Haven (https://polyhaven.com), CC0: ' + ', '.join(s[0] for s in SKIES.values()) + '.\n'
    'Brightness adjusted and re-encoded.\n')
