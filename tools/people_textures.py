# Packs each Rocketbox character's textures into one colour sheet (with transparency) and one normal sheet.
# Usage: python -I tools/people_textures.py <download dir> <game dir>
import glob, os, sys
from PIL import Image
dl, game = sys.argv[1], sys.argv[2]
out = os.path.join(game, 'people'); os.makedirs(out, exist_ok=True)
PICKS = ['Male_Adult_01', 'Male_Adult_05', 'Male_Adult_08', 'Female_Adult_01', 'Female_Adult_07', 'Female_Adult_12', 'Business_Male_01', 'Business_Female_01']
SHEET = {'body': (0, 0, 1024, 1024), 'head': (1024, 0, 512, 512), 'opacity': (1024, 512, 512, 512)}
def find(name, part, kind):
    hit = glob.glob(os.path.join(dl, name, '*_%s_%s.tga' % (part, kind)))
    return Image.open(hit[0]) if hit else None
total = 0
for i, name in enumerate(PICKS):
    colour = Image.new('RGBA', (1536, 1024), (128, 128, 128, 255)); normal = Image.new('RGB', (1536, 1024), (128, 128, 255))
    for part, (x, y, w, h) in SHEET.items():
        c = find(name, part, 'color').convert('RGBA')
        if part != 'opacity': c.putalpha(255)
        colour.paste(c.resize((w, h), Image.LANCZOS), (x, y))
        n = find(name, part, 'normal')
        if n: normal.paste(n.convert('RGB').resize((w, h), Image.LANCZOS), (x, y))
    a, b = os.path.join(out, '%d.webp' % i), os.path.join(out, '%d_n.jpg' % i)
    colour.save(a, quality=88, method=6, exact=True); normal.resize((768, 512), Image.LANCZOS).save(b, quality=86)
    total += os.path.getsize(a) + os.path.getsize(b)
    print(name, os.path.getsize(a) // 1000, 'KB', os.path.getsize(b) // 1000, 'KB')
open(os.path.join(out, 'LICENSE.txt'), 'w').write(open(os.path.join(dl, 'LICENSE.md')).read() if os.path.exists(os.path.join(dl, 'LICENSE.md')) else open(os.path.join(dl, '.', 'LICENSE.md')).read())
print('textures', round(total / 1e6, 2), 'MB')
