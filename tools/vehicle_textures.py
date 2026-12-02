"""Pulls the car pack's pictures out of car-pack.glb for the game.

Body pictures have their painted areas turned grey (alpha 128 marks them) so the game can paint
each car its own colour. Writes <game_dir>/vehicles/<n>.webp and the licence notes.
Usage: python -I tools/vehicle_textures.py <car-pack.glb> <CREDITS.txt> <bus LICENSE-MODEL> [game_dir=westminster]
"""
import colorsys, io, json, os, shutil, struct, sys
import numpy as np
from PIL import Image, ImageFilter

glb, credits, bus_licence = sys.argv[1:4]
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', sys.argv[4] if len(sys.argv) > 4 else 'westminster', 'vehicles')
os.makedirs(out, exist_ok=True)
d = open(glb, 'rb').read()
n = struct.unpack('<I', d[12:16])[0]
j = json.loads(d[20:20 + n])
start = 20 + n + 8


def picture(i):
    bv = j['bufferViews'][j['images'][i]['bufferView']]
    a = start + bv.get('byteOffset', 0)
    return d[a:a + bv['byteLength']]


def source(t):
    t = j['textures'][t]
    return t.get('extensions', {}).get('EXT_texture_webp', {}).get('source', t.get('source'))


bodies = set()
for m in j['materials']:
    t = m.get('pbrMetallicRoughness', {}).get('baseColorTexture')
    if t and m['name'].startswith('Body'):
        bodies.add(source(t['index']))

for i in range(len(j['images'])):
    raw = picture(i)
    path = os.path.join(out, f'{i}.webp')
    if i not in bodies:
        open(path, 'wb').write(raw)
        continue
    rgb = np.asarray(Image.open(io.BytesIO(raw)).convert('RGB'), dtype=np.float32) / 255
    hi, lo = rgb.max(2), rgb.min(2)
    sat = np.where(hi > 0, (hi - lo) / np.maximum(hi, 1e-6), 0)
    hsv = np.asarray(Image.open(io.BytesIO(raw)).convert('HSV'), dtype=np.float32) / 255
    hue = hsv[..., 0]
    strong = (sat > 0.6) & (hi > 0.08)
    if strong.mean() < 0.12:  # a black or grey car: leave its own colour
        open(path, 'wb').write(raw)
        print(i, 'kept as it is')
        continue
    hist, edges = np.histogram(hue[strong], bins=72, range=(0, 1))
    peak = edges[hist.argmax()] + 0.5 / 72
    near = np.minimum(np.abs(hue - peak), 1 - np.abs(hue - peak)) < (0.1 if 0.45 < peak < 0.65 else 0.045)
    paint = near & (sat > 0.5) & (hi > 0.025)
    ref = np.percentile(hi[paint], 88)
    grey = np.clip(hi / ref, 0, 1)
    res = rgb.copy()
    res[paint] = np.repeat(grey[paint][:, None], 3, axis=1)
    alpha = np.where(paint, 128, 255).astype(np.uint8)
    Image.fromarray(np.dstack([(res * 255).round().astype(np.uint8), alpha]), 'RGBA').save(path, quality=92, alpha_quality=100, exact=True, method=6)
    print(i, f'paint {paint.mean():.0%} hue {peak:.2f}')

shutil.copy(credits, os.path.join(out, 'CREDITS-cars.txt'))
shutil.copy(bus_licence, os.path.join(out, 'LICENSE-bus.txt'))
with open(os.path.join(out, 'CHANGES.txt'), 'w') as f:
    f.write('Changes made for this game (both works are CC BY 4.0, https://creativecommons.org/licenses/by/4.0/):\n'
            '- cars: separated, turned and rescaled; paint areas turned grey so they can be recoloured; glass made opaque;\n'
            '  one car repainted as a police car.\n'
            '- bus: parts merged and wheels separated; the maker\'s advert, logo and route sign replaced.\n')
print(len(os.listdir(out)), 'files')
