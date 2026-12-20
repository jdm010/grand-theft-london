# Grand Theft London

**Play now:** https://jdm010.github.io/grand-theft-london/

![Grand Theft London gameplay in Whitehall](og.jpg)

A free-roam driving and walking game set in central London, running entirely in the browser. A hobby project, not for sale.

Built from open data rather than invented streets: OpenStreetMap roads, parks, buildings and the Thames from Hyde Park to St Paul's and Southwark, building heights and setbacks from Environment Agency lidar, trees from the GLA/GiGL tree records, with photo-textured surfaces, photographed skies, skeletal people, black cabs, double-deckers, working traffic lights, one-way streets, the Tube and a phone.

## Features

- **1:1 central London** — real road layout, building footprints and heights, parks, the Thames and its bridges, named streets and places, and hand-modelled landmarks from Big Ben and St Paul's to the London Eye and UCL's Wilkins Building.
- **Free roam** — no missions or scores. Drive, walk, explore and watch the city go by.
- **Driving and walking** — get into almost any vehicle on the street, including black cabs, vans and double-deckers, or explore on foot. Third-person camera, sprinting and jumping.
- **Traffic and streets** — cars keep left, obey one-way streets and cycle through working traffic lights. Parked cars face the right way. Roads stream in short sections so long streets never vanish, bridge decks and parapets meet the banks cleanly, and London's road tunnels (Strand, Piccadilly, Euston underpasses and more) open through proper portal mouths with named signs instead of ending abruptly.
- **The city** — full map with pan and zoom, waypoints and routes, Tube travel, walk-in pubs, cafés and shops, and a phone for taxis, car drop-off, day/night and rain.
- **Atmosphere** — day/night, rain, photographic skies, two graphics quality modes (`G`) and two art styles (`T`).
- **Phone version** — the central 2 km is playable on phones and tablets with on-screen touch controls.
- **Synthesised audio** — generated engine, traffic, tyres, wind, footsteps, birds, water and the Westminster Quarters; no audio files.

## Controls

| Key | Action |
| --- | --- |
| WASD or arrows, mouse | Move, drive and look |
| E | Get in or out of cars, use doors and the Tube |
| M | Map: drag, zoom, click to set a waypoint |
| P | Phone: taxi, car drop-off, day/night, rain |
| Space | Handbrake or jump |
| Q | Horn |
| Shift | Sprint |
| N / R / U | Day–night / rain / sound |
| J | Jump to Whitehall |
| V | Street-level photo near you |
| G / T | Graphics quality / art style |
| H | Hide the help panel |

## Running locally

Requires Node.js 18+ and Python 3 (any static file server will do).

```sh
npm install
npm run build
npm run serve        # http://localhost:8765/
```

The game is served at http://localhost:8765/westminster/game.html. `npm run build` compiles `westminster/src/` into `westminster/game.html`, splits the map into `world-*.json` parts and writes the phone map `phone.json`.

### Tests

```sh
npm run build
npm test
```

`npm test` launches a local server and headless Chrome, loads the game, checks that it starts and renders without console or page errors, and checks the loading retry path. It needs Google Chrome installed (`CHROME_PATH` overrides the binary).

`python3 tools/validate_map.py westminster/map.json` runs data sanity checks on the map (suspicious height-to-footprint outliers, buildings standing in water, landmarks sitting inside unrelated blocks, and the Thames water level against the banks). `uv run --with shapely python tools/dedupe_buildings.py westminster/map.json --dry` reports duplicate or fully hidden OSM buildings before they are merged.

## Project layout

```
index.html              redirects to the game, carries social preview metadata
og.jpg                  social preview image
westminster/
  game.html             built desktop/offline page
  src/                  game source (ES modules, three.js)
    main.js             engine, world building, vehicles, HUD, audio
    city.js citymap.js  phone, interiors, Tube, full map and routing
    detail.js landmarks.js people.js vehicles.js surfaces.js skies.js lod.js taa.js
    template.html       page shell and HUD markup/CSS
    retry.js            download retry helpers
  map.json phone.json world-*.json   map data (OSM/lidar derived)
  people/ vehicles/ surfaces/ skies/  assets
tools/                  build script, data-conversion scripts and map validation
```

## How it is made

- **Streets, buildings, water, names:** © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/). Map data in `westminster/map.json`, `phone.json` and `world-*.json` is derived from it and shared under the same licence.
- **Ground and building heights, trees:** Environment Agency lidar, [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- **Tree species and extra trees:** London Public Realm Trees, Greater London Authority / GiGL, OGL v3.
- **Surface textures:** [Poly Haven](https://polyhaven.com), CC0. Leaf photos from [ambientCG](https://ambientcg.com), CC0.
- **People:** Microsoft Rocketbox avatars, © Microsoft, MIT.
- **Cars:** ["Generic passenger car pack"](https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5) by Comrade1280, CC BY 4.0, modified.
- **Bus:** ["London Bus 3D"](https://github.com/vasyl-pavlyuchok/london-bus-3d) by Vasyl Pavlyuchok, CC BY 4.0, modified.
- **Sky photos:** Poly Haven, CC0.
- **Rendering:** three.js, N8AO.

### Keeping the map accurate

OpenStreetMap sometimes maps structures that are not plain blocks: the London Eye is several `building=yes` ways with `attraction=big_wheel` and dozens of 3D parts, and a few OSM buildings sit over the Thames as piers. The build treats the London Eye wheel, boarding base and A-frame as hand-modelled landmarks, carves the terrain floor below the river surface inside water polygons, and uses OSM's `building:part`, `height`, `roof:shape` and lidar tiers elsewhere. UCL's Wilkins Building is given its Portland-stone front, portico and dome by hand, with the Main Quad lawn added to the park data.

Tunnels follow OSM's `tunnel=yes` ways (recorded in `rt` by `fetch_osm.py` / `tools/merge_tunnels.py`) and are rendered as real portals; `tunnel=building_passage` / `covered` ways stay surface streets so streets pass under buildings through arches. Duplicate or hidden OSM footprints are removed with `tools/dedupe_buildings.py`.

To extend this, prefer authoritative attributes over heuristics: OSM `building:part` / `attraction` / `man_made` / `3dmr` tags, OSM heights, EA lidar DSM/DTM for roof steps, and official listed-building/registry data for landmark architecture. `tools/validate_map.py` flags the usual failure modes before publishing.

## Licence

The game source code (`westminster/src/`, `tools/`) is released under the MIT licence — see [LICENSE](LICENSE). The map data derived from OpenStreetMap stays under ODbL, and the third-party assets above remain under their own licences.
