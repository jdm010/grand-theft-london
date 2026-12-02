"""Turns the downloaded photo textures and leaf photos into the game's surface pictures.

Surfaces: Poly Haven (CC0). Leaves: ambientCG (CC0).
Writes <game_dir>/surfaces/*.webp and <game_dir>/surfaces.json (each picture's average colour, in
linear light, so the game can tint it to any colour without changing the overall shade).
Usage: python -I tools/surface_textures.py <polyhaven_dir> <leaf_zip_dir> [game_dir=westminster]
"""
import io, json, math, os, random, sys, zipfile
import numpy as np
from PIL import Image, ImageDraw

tex_dir, leaf_dir = sys.argv[1:3]
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', sys.argv[3] if len(sys.argv) > 3 else 'westminster')
out = os.path.join(root, 'surfaces')
os.makedirs(out, exist_ok=True)

# name: (file id, metres the picture covers)
SURFACES = {'road': ('asphalt_04', 4.0), 'pave': ('concrete_pavement', 1.8), 'ashlar': ('sandstone_blocks_08', 3.0),
            'river': ('white_sandstone_blocks_02', 2.0), 'brick': ('red_bricks_04', 2.5), 'slate': ('roof_slates_03', 3.0),
            'grass': ('leafy_grass', 2.0), 'gravel': ('gravel_floor_02', 2.0), 'bark': ('bark_platanus', 1.5)}


def to_linear(a):
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def to_srgb(a):
    return np.where(a <= 0.0031308, a * 12.92, 1.055 * np.maximum(a, 0) ** (1 / 2.4) - 0.055)


meta = {}
for name, (fid, size) in SURFACES.items():
    col = Image.open(os.path.join(tex_dir, f'{fid}_diff_2k.jpg')).convert('RGB').resize((1024, 1024), Image.LANCZOS)
    nor = Image.open(os.path.join(tex_dir, f'{fid}_nor_gl_2k.jpg')).convert('RGB').resize((1024, 1024), Image.LANCZOS)
    if name in ('ashlar', 'river'):
        col = Image.blend(col, col.convert('L').convert('RGB'), 0.45)
    col.save(os.path.join(out, f'{name}.webp'), quality=84, method=6)
    nor.save(os.path.join(out, f'{name}_n.webp'), quality=88, method=6)
    mean = to_linear(np.asarray(col, np.float32) / 255).reshape(-1, 3).mean(0)
    meta[name] = {'size': size, 'mean': [round(float(v), 4) for v in mean], 'source': fid}


def cut_leaves(zname):
    z = zipfile.ZipFile(os.path.join(leaf_dir, f'{zname}_1K-JPG.zip'))
    read = lambda k, mode: Image.open(io.BytesIO(z.read(f'{zname}_1K-JPG_{k}.jpg'))).convert(mode)
    col, op = read('Color', 'RGB'), read('Opacity', 'L')
    W, H = op.size
    S = 256
    small = np.asarray(op.resize((S, S))) > 110
    seen = np.zeros_like(small)
    leaves = []
    for sy in range(S):
        for sx in range(S):
            if not small[sy, sx] or seen[sy, sx]:
                continue
            todo, px = [(sx, sy)], []
            seen[sy, sx] = True
            while todo:
                x, y = todo.pop()
                px.append((x, y))
                for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                    if 0 <= nx < S and 0 <= ny < S and small[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        todo.append((nx, ny))
            if len(px) < 150:
                continue
            mask = np.zeros((S, S), np.uint8)
            for x, y in px:
                mask[y, x] = 255
            # widen by a pixel so the soft rim of this leaf is kept, and no neighbour's
            wide = np.maximum.reduce([np.roll(mask, (i, j), (0, 1)) for i in (-1, 0, 1) for j in (-1, 0, 1)])
            alpha = Image.fromarray(np.minimum(np.asarray(op), np.asarray(Image.fromarray(wide).resize((W, H), Image.NEAREST))))
            leaf = col.copy()
            leaf.putalpha(alpha)
            leaves.append(leaf.crop(alpha.point(lambda v: 255 if v > 60 else 0).getbbox()))
    return leaves


def spray(zname, count, lo, hi, target=(172, 184, 142), seed=5):
    """A bunch of real leaves on twigs, brought to the pale green the game tints per tree."""
    rnd = random.Random(seed)
    leaves = cut_leaves(zname)
    S = 512
    can = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(can)
    for _ in range(7):
        ex, ey = 256 + rnd.uniform(-180, 180), 256 + rnd.uniform(-180, 180)
        d.line([(256, 256), ((256 + ex) / 2 + rnd.uniform(-50, 50), (256 + ey) / 2 + rnd.uniform(-50, 50)), (ex, ey)], fill=(86, 78, 52, 255), width=4)
    for i in range(count):
        a, r = rnd.uniform(0, math.tau), math.sqrt(rnd.random()) * 205
        x, y = 256 + math.cos(a) * r, 256 + math.sin(a) * r
        leaf = rnd.choice(leaves)
        k = rnd.uniform(lo, hi) / max(leaf.size)
        leaf = leaf.resize((max(2, int(leaf.width * k * rnd.uniform(0.75, 1))), max(2, int(leaf.height * k))), Image.LANCZOS)
        # point the tip away from the middle of the bunch (PIL turns anticlockwise)
        leaf = leaf.rotate(-math.degrees(a) - 90 + rnd.uniform(-50, 50), expand=True, resample=Image.BICUBIC)
        shade = 0.72 + 0.4 * i / count + rnd.uniform(-0.08, 0.08)
        arr = np.asarray(leaf, np.float32).copy()
        arr[..., :3] = np.clip(arr[..., :3] * shade, 0, 255)
        leaf = Image.fromarray(arr.astype(np.uint8), 'RGBA')
        can.alpha_composite(leaf, (int(x - leaf.width / 2), int(y - leaf.height / 2)))
    arr = np.asarray(can, np.float32) / 255
    solid = arr[..., 3] > 0.5
    lin = to_linear(arr[..., :3])
    # keep each leaf's light and shade (and a little of its own colour), in one even leaf green
    weights = np.array([0.2126, 0.7152, 0.0722])
    lum = lin @ weights
    mean = max(lum[solid].mean(), 1e-4)
    goal = to_linear(np.array(target) / 255)
    toned = goal * (lum / mean)[..., None]
    own = lin * (goal @ weights) / mean
    rgb = to_srgb(np.clip(toned * 0.75 + own * 0.25, 0, 1))
    rgb[arr[..., 3] < 0.02] = np.array(target) / 255  # no dark fringe when the picture is shrunk
    print(zname, len(leaves), 'leaves cut, cover', f'{solid.mean():.0%}')
    return Image.fromarray((np.dstack([rgb, arr[..., 3]]) * 255).round().astype(np.uint8), 'RGBA')


for name, z, n, lo, hi in (('leaf_plane', 'LeafSet010', 175, 52, 86), ('leaf_lime', 'LeafSet004', 200, 46, 76), ('leaf_small', 'LeafSet024', 175, 40, 68)):
    spray(z, n, lo, hi).save(os.path.join(out, f'{name}.webp'), quality=90, alpha_quality=100, exact=True, method=6)

json.dump(meta, open(os.path.join(root, 'surfaces.json'), 'w'), indent=1)
open(os.path.join(out, 'CREDITS.txt'), 'w').write(
    'Surface textures from Poly Haven (https://polyhaven.com), CC0: ' + ', '.join(s[0] for s in SURFACES.values()) + '.\n'
    'Leaf photos from ambientCG (https://ambientcg.com), CC0: LeafSet004, LeafSet010, LeafSet024.\n'
    'Resized; leaves cut out, regrouped into bunches and recoloured.\n')
print({k: v['mean'] for k, v in meta.items()})
print(sum(os.path.getsize(os.path.join(out, f)) for f in os.listdir(out)) / 1e6, 'MB')
