"""Flattens street photos onto building walls.

Takes the photos fetched by fetch_walls.py and a list of walls exported from the game, and for each wall
works out what every point of it looks like in each photo that saw it. Where three or more photos saw a
point, the one nearest their middle value is used, which votes out passing buses and people. Trees and
other things that never move stay in the picture; the printed coverage and the contact sheet are for
judging which walls are good enough to use.

Needs numpy and Pillow.
Usage: python -I tools/photo_walls.py <walls.json> <photo_dir> <out_dir> [game_dir=westminster]
  walls.json  [{"name", "a":[x,z], "b":[x,z], "y0", "y1"}], wall running a to b as seen from the street
Camera model and rotation follow OpenSfM, which Mapillary's computed_rotation and camera_parameters come from.
Photos (c) their Mapillary contributors, CC BY-SA 4.0; so are the wall pictures made from them.
"""
import base64, json, math, os, re, sys
import numpy as np
from PIL import Image

PPM = 14.0             # wall picture detail: pixels per metre
EYE = 2.4              # assumed camera height above the street, metres (the photos' own altitude is too rough to use)
BEST = 5               # photos blended per wall


def terrain(data):
    h = data['hg']
    v = np.frombuffer(base64.b64decode(h['b']), '<i2').reshape(h['n'], h['n']) / 100.0

    def at(x, z):
        i = min(max((x - h['x0']) / h['step'], 0), h['n'] - 1.001)
        j = min(max((z - h['x0']) / h['step'], 0), h['n'] - 1.001)
        a, b, u, w = int(i), int(j), i % 1, j % 1
        top = v[b, a] * (1 - u) + v[b, a + 1] * u
        bottom = v[b + 1, a] * (1 - u) + v[b + 1, a + 1] * u
        return float(top * (1 - w) + bottom * w)
    return at


def rotation_of(photo):
    """World (east, north, up) to camera (right, down, forward)."""
    r = photo.get('rotation')
    if r:
        r = np.array(r, float)
        angle = np.linalg.norm(r)
        if angle < 1e-9:
            return np.eye(3)
        k = r / angle
        K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
        return np.eye(3) + math.sin(angle) * K + (1 - math.cos(angle)) * K @ K
    c = photo['compass']                       # no solved pose: assume a level camera on its compass bearing
    return np.array([[math.cos(c), -math.sin(c), 0], [0, 0, -1], [math.sin(c), math.cos(c), 0]])


def project(photo, p, size):
    """Camera-frame points (..., 3) to pixel positions in a picture of the given (width, height)."""
    w, h = size
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    kind = photo.get('camera') or 'perspective'
    big = max(w, h)
    if photo.get('pano') or kind in ('spherical', 'equirectangular'):
        lon = np.arctan2(x, z)
        lat = np.arctan2(-y, np.hypot(x, z))
        return (lon / math.tau + 0.5) * w - 0.5, h / 2 - lat / math.tau * w - 0.5, np.ones(x.shape, bool)
    f, k1, k2 = (photo.get('parameters') or [0.85, 0.0, 0.0])[:3]
    if kind.startswith('fisheye'):
        r = np.hypot(x, y)
        theta = np.arctan2(r, z)
        d = theta * (1 + k1 * theta ** 2 + k2 * theta ** 4) / np.maximum(r, 1e-9)
        u, v, ok = f * d * x, f * d * y, theta < math.radians(80)
    else:
        safe = np.maximum(z, 1e-6)
        xn, yn = x / safe, y / safe
        r2 = xn ** 2 + yn ** 2
        d = 1 + k1 * r2 + k2 * r2 ** 2
        u, v = f * d * xn, f * d * yn
        ok = (z > 0.5) & (r2 < 2.2) & (d > 0.5)          # far outside the lens the distortion formula folds back on itself
    px, py = u * big + w / 2 - 0.5, v * big + h / 2 - 0.5
    return px, py, ok & (px >= 0) & (px <= w - 1) & (py >= 0) & (py <= h - 1)


def sample(img, px, py):
    h, w = img.shape[:2]
    px, py = np.clip(px, 0, w - 1.001), np.clip(py, 0, h - 1.001)
    i, j = px.astype(int), py.astype(int)
    u, v = (px - i)[..., None], (py - j)[..., None]
    return (img[j, i] * (1 - u) * (1 - v) + img[j, i + 1] * u * (1 - v) + img[j + 1, i] * (1 - u) * v + img[j + 1, i + 1] * u * v)


def hidden(cam, xs, zs, ys, walls, own):
    """Which wall points have another wall standing between them and the camera."""
    out = np.zeros((len(ys), len(xs)), bool)
    for k, other in enumerate(walls):
        if k == own:
            continue
        (ax, az), (bx, bz) = other['a'], other['b']
        dx, dz = xs - cam[0], zs - cam[1]
        ex, ez = bx - ax, bz - az
        den = dx * ez - dz * ex
        den = np.where(np.abs(den) < 1e-9, 1e-9, den)
        t = ((ax - cam[0]) * ez - (az - cam[1]) * ex) / den        # how far along the sight line the other wall is
        s = ((ax - cam[0]) * dz - (az - cam[1]) * dx) / den        # and whether the line passes within it
        cut = (t > 0.02) & (t < 0.985) & (s >= 0) & (s <= 1)
        if cut.any():
            height = cam[2] + (ys[:, None] - cam[2]) * t[None, :]  # height of the sight line where it crosses
            out |= cut[None, :] & (height < other['y1']) & (height > other['y0'] - 1)
    return out


def flatten(wall, index, walls, photos, load, ground):
    (ax, az), (bx, bz) = wall['a'], wall['b']
    length = math.hypot(bx - ax, bz - az)
    nx, nz = -(bz - az) / length, (bx - ax) / length                # outward, for a wall running a to b seen from the street
    height = wall['y1'] - wall['y0']
    cols, rows = max(8, round(length * PPM)), max(8, round(height * PPM))
    t = (np.arange(cols) + 0.5) / cols
    xs, zs = ax + (bx - ax) * t, az + (bz - az) * t
    ys = wall['y1'] - (np.arange(rows) + 0.5) / rows * height       # top row first
    ranked = []
    for photo in photos:
        mx, mz = (ax + bx) / 2, (az + bz) / 2
        out = (photo['x'] - mx) * nx + (photo['z'] - mz) * nz
        dist = math.hypot(photo['x'] - mx, photo['z'] - mz)
        if not (3 < out and dist < 55 + length / 2):
            continue
        cam = (photo['x'], photo['z'], ground(photo['x'], photo['z']) + EYE)
        R = rotation_of(photo)
        # east, north, up offsets of every wall point from the camera; the game's z runs south
        rel = np.stack(np.broadcast_arrays(xs[None, :] - cam[0], -(zs[None, :] - cam[1]), ys[:, None] - cam[2]), -1)
        p = rel @ R.T
        size = (photo['width'], photo['height'])
        _, _, seen = project(photo, p, size)
        seen &= ~hidden(cam, xs, zs, ys, walls, index)
        if seen.mean() < 0.04:
            continue
        sharp = min(photo['width'], 2048) / (math.tau if photo.get('pano') else 1.2)
        ranked.append((seen.mean() * sharp / max(dist, 9) * (out / dist) ** 2, photo, p, seen))
    ranked.sort(key=lambda r: -r[0])
    layers, masks, used = [], [], []
    for _, photo, p, seen in ranked[:BEST]:
        img = load(photo)
        if img is None:
            continue
        px, py, _ = project(photo, p, (img.shape[1], img.shape[0]))    # the lens figures are relative, so any picture size works
        colour = sample(img, px, py)
        if layers:                                                   # match exposure to the best photo where both see
            both = seen & masks[0]
            if both.sum() > 200:
                gain = np.median(layers[0][both], 0) / np.maximum(np.median(colour[both], 0), 1)
                colour = colour * np.clip(gain, 0.7, 1.4)
        layers.append(colour)
        masks.append(seen)
        used.append(photo)
    if not layers:
        return None
    stack, have = np.stack(layers), np.stack(masks)
    count = have.sum(0)
    middle = np.nanmedian(np.where(have[..., None], stack, np.nan)[:, count > 0], axis=0)
    full = np.zeros((rows, cols, 3))
    full[count > 0] = middle
    odd = np.where(have, np.abs(stack - full[None]).sum(-1), np.inf)
    first = np.argmax(have, 0)                                       # the best photo that saw each point
    nearest = np.argmin(odd + np.arange(len(layers))[:, None, None] * 4.0, 0)
    pick = np.where(count >= 3, nearest, first)
    pic = np.take_along_axis(stack, pick[None, ..., None], 0)[0]
    pic[count == 0] = 0
    return np.clip(pic, 0, 255).astype(np.uint8), (count > 0), used


def main():
    walls_path, photo_dir, out = sys.argv[1:4]
    game = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', sys.argv[4] if len(sys.argv) > 4 else 'westminster')
    ground = terrain(json.load(open(os.path.join(game, 'map.json'))))
    walls = json.load(open(walls_path))
    photos = json.load(open(os.path.join(photo_dir, 'photos.json')))['photos']
    os.makedirs(out, exist_ok=True)
    cache = {}

    def load(photo):
        pid = str(photo['id'])
        if not re.fullmatch(r'[A-Za-z0-9_-]+', pid):
            return None
        if pid not in cache:
            path = os.path.join(photo_dir, pid + '.jpg')
            cache[pid] = np.asarray(Image.open(path).convert('RGB'), np.float32) if os.path.exists(path) else None
            if len(cache) > 40:
                cache.pop(next(iter(cache)))
        return cache[pid]

    index, thumbs = [], []
    for k, wall in enumerate(walls):
        if not wall.get('wanted', True) or math.dist(wall['a'], wall['b']) < 5:
            continue
        made = flatten(wall, k, walls, photos, load, ground)
        if made is None:
            continue
        pic, seen, used = made
        cover = float(seen.mean())
        if cover < 0.25:
            continue
        name = 'wall%04d' % k
        rgba = np.dstack([pic, (seen * 255).astype(np.uint8)])
        Image.fromarray(rgba).save(os.path.join(out, name + '.webp'), quality=86, method=4)
        index.append({'file': name + '.webp', 'wall': k, 'name': wall.get('name', ''), 'a': wall['a'], 'b': wall['b'], 'y0': wall['y0'], 'y1': wall['y1'],
                      'cover': round(cover, 3), 'photos': [[p['id'], p.get('creator', ''), p.get('date', '')] for p in used]})
        small = Image.fromarray(pic)
        small.thumbnail((460, 300))
        thumbs.append((small, '%s %s %d%%' % (name, wall.get('name', '')[:34], round(cover * 100))))
        print(thumbs[-1][1], '(%d photos)' % len(used), flush=True)
    json.dump(index, open(os.path.join(out, 'index.json'), 'w'), indent=1)
    if thumbs:
        from PIL import ImageDraw
        for page in range((len(thumbs) + 11) // 12):
            sheet = Image.new('RGB', (1440, 1280), (40, 0, 60))
            draw = ImageDraw.Draw(sheet)
            for n, (small, label) in enumerate(thumbs[page * 12:page * 12 + 12]):
                x, y = (n % 3) * 480 + 10, (n // 3) * 320 + 4
                sheet.paste(small, (x, y + 14))
                draw.text((x, y), label, fill=(255, 255, 255))
            sheet.save(os.path.join(out, 'sheet%02d.jpg' % page), quality=88)
    print(len(index), 'walls made')


if __name__ == '__main__':
    main()
