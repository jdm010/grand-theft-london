"""Download the free art assets Wharf Rush uses into assets/.

Poly Haven (CC0): sky HDRIs and scanned PBR textures.  https://polyhaven.com/license
three.js example models: ferrari.glb (Ferrari 458 Italia by vicent091036, CC BY 4.0) and
Soldier.glb (character and animations from mixamo.com).
Run from the game folder:  python3 tools/fetch_assets.py
"""
import json, os, urllib.request

OUT = 'assets'
UA = {'User-Agent': 'wharf-rush-asset-fetch'}
HDRIS = {  # name: resolution
    'kloofendal_48d_partly_cloudy_puresky': '2k',   # day sky + lighting
    'canary_wharf': '1k',                           # glass reflections: shot at Canary Wharf
    'kloppenheim_02_puresky': '1k',                 # night sky
}
TEXTURES = {  # name: maps
    'asphalt_02': ['diff', 'nor_gl', 'rough'],
    'large_grey_tiles': ['diff', 'nor_gl', 'rough'],
    'concrete_wall_003': ['diff', 'nor_gl', 'rough'],
    'red_brick_03': ['diff', 'nor_gl', 'rough'],
    'concrete_floor_02': ['diff', 'rough'],
}
THREE_MODELS = 'https://raw.githubusercontent.com/mrdoob/three.js/r179/examples/models/gltf/'
MODELS = ['ferrari.glb', 'ferrari_ao.png', 'Soldier.glb']


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        return r.read()


def save(name, data):
    open(os.path.join(OUT, name), 'wb').write(data)
    print('  %-48s %6.1f MB' % (name, len(data) / 1e6))


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, res in HDRIS.items():
        files = json.loads(get('https://api.polyhaven.com/files/' + name))
        save(name + '.hdr', get(files['hdri'][res]['hdr']['url']))
    for name, maps in TEXTURES.items():
        files = json.loads(get('https://api.polyhaven.com/files/' + name))
        keys = {'diff': ['Diffuse', 'diff'], 'nor_gl': ['nor_gl'], 'rough': ['Rough', 'rough']}
        for m in maps:
            entry = next((files[k] for k in keys[m] if k in files), None)
            if not entry:
                print('  (no %s map for %s)' % (m, name)); continue
            save('%s_%s.jpg' % (name, m), get(entry['1k']['jpg']['url']))
    for f in MODELS:
        save(f, get(THREE_MODELS + f))


if __name__ == '__main__':
    main()
