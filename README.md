# Grand Theft London

**Play now:** https://jdm010.github.io/grand-theft-london/

![Grand Theft London gameplay in Whitehall](og.jpg)

A free-roam driving and walking game set in central London, running entirely in the browser. A hobby project, not for sale.

Built from open data rather than invented streets: OpenStreetMap roads, parks, buildings and the Thames from Hyde Park to St Paul's and Southwark, building heights and setbacks from Environment Agency lidar, trees from the GLA/GiGL tree records, with photo-textured surfaces, photographed skies, skeletal people, black cabs, double-deckers, working traffic lights, one-way streets, the Tube and a phone.

## Features

- **1:1 central London** — real road layout, building footprints and heights, parks, the Thames and its bridges, named streets and places, and hand-modelled landmarks from Big Ben and St Paul's to the London Eye and UCL's Wilkins Building.
- **Free roam with a light city guide** — drive, walk, swim the Thames, explore and watch the city go by. Phone → City guide suggests five central landmarks; map **Travel here** jumps anywhere instantly; Phone → Settings covers graphics, reduced motion, brightness/gamma, contrast, subtitle size, remappable controls and sound; progress, car and all settings autosave and resume from the start screen.
- **Driving and walking** — get into almost any vehicle on the street, including black cabs, vans and double-deckers, or explore on foot. Third-person/first-person (**C**) camera, sprinting, jumping, collision-accurate archways and ground-floor building solids.
- **Swimming** — enter the Thames and swim prone with stroke animation, bobbing, kick boosts and splash audio, then climb out at the bank; bridges and piers remain walkable.
- **Traffic and streets** — cars keep left, obey OSM one-way streets and speed limits, cycle through working traffic lights and steer round parked cars/street furniture. AI cars spawn out of clear view beyond the detailed LOD (with a short collision grace period) and use a shared instanced far proxy so nothing pops in close. Parked cars face the right way. Buses pause at real TfL stop positions and show routes that serve nearby stops. OSM road metadata drives real lane counts/lane dividers, bus lanes and weekday/speed tags; **6,636 mapped crossings** render zebra stripes with Belisha beacons or signalised stud rows at their real positions. Roads stream in short sections; bridge decks/parapets meet banks, and London's road tunnels open through named portals.
- **Cycle hire and real stops** — Santander Cycles docking stations at TfL's published locations, with station names, available bikes and free docks in the HUD; bus stop flags moved to TfL bus stop positions and carry the published stop letter/indicator on a shared atlas, with names and route lists shown when nearby.
- **Tube** — station name plates carry TfL line colours and hints name the lines; choosing a destination plays an Underground carriage cutscene (line band, roundel, tunnel lights, “Mind the gap”) before emerging at the entrance, with a station chime and Underground rumble nearby.
- **Listed buildings** — 5,843 Historic England listed-building points; low listed buildings keep stone/brick styling instead of random modern upgrades, and nearby hints show listing grade/name.
- **London high streets** — matched OSM shops show their real cuisine and whether they are open now from `opening_hours` in the HUD hint; known UK chains get their real fascia/awning colour families (Pret burgundy, Tesco blue, Starbucks green, Boots navy, Caffè Nero navy/cream…) and generic shopfronts follow category palettes for cafés, pubs, chemists, bakeries and bookshops; real shop names render on canvas sign atlases with matching serif/sans lettering.
- **Walkable landmarks** — solid landmark podiums, steps, stair cheek walls, gate piers/leaves and benches use a general platform layer: you can climb steps onto porticos but cannot walk through walls or columns.
- **UCL & Bloomsbury** — the Grade I Wilkins Building and its quadrangle wings render as Portland-stone neoclassical ranges with the plain-pedimented decastyle Corinthian portico on its podium and Imperial steps, weathered grey dome, semicircular wing rotundas, the two copper-domed observatories, mapped OSM entrance steps and the red-brick Gothic Cruciform Building opposite; Gower Street has the stone lodges, gate piers and railings.
- **Building typology** — 24,929 buildings join raw OSM tags to a deterministic London typology classifier (Georgian/Victorian/Edwardian, mews, civic classical, Gothic revival, modern office, post-war estate, City tower, railway arch, place of worship, industrial); strong calls drive facade grammar (Gothic pointed surrounds, mews carriage doors, bay rhythm, service ground floors, classical/industrial/modern palettes).
- **The city** — full map with pan/zoom, waypoints/routes, **Travel here** fast travel, Tube travel, walk-in pubs/cafés/shops, and a phone for taxis, car drop-off, city guide and settings.
- **Atmosphere** — an automatic ~12-minute day/night cycle and weather state machine (dry spells/showers) run on their own; N/R/phone still override for two minutes. Photo skies, two graphics modes (`G`) and two art styles (`T`).
- **Phone version** — central 2 km playable on phones/tablets with touch controls; gamepad polling is also supported.
- **Synthesised audio** — generated engine, traffic, tyres, wind, footsteps, birds, water, rain, Underground rumble/chime and the Westminster Quarters; no audio files.

## Controls

| Key | Action |
| --- | --- |
| WASD or arrows, mouse | Move, drive and look |
| E | Get in or out of cars, use doors and the Tube |
| M | Map: drag, zoom, click waypoint, **Travel here** (or Shift+click) |
| P | Phone: taxi, car drop-off, city guide, settings |
| Space | Handbrake or jump / swim kick |
| Q | Horn |
| Shift | Sprint / swim faster |
| C | First-person camera toggle |
| N / R / U | Day–night / rain manual override (auto cycles resume after 2 min) / sound |
| J | Jump to Whitehall |
| V | Street-level photo near you |
| G / T | Graphics quality / art style |
| H | Hide the help panel |
| Gamepad | Left stick move, right stick look, A interact, B handbrake/jump, X horn, Y map, Start phone, LB sprint, Back first-person |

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

### Performance and the London compiler

The accuracy/performance programme is written up in [PLAN.md](PLAN.md). The tools it introduces:

```sh
npm run perf          # 9 fixed camera spots, 40 frames each: p50/p95/max calls, triangles, frame time, memory
npm run perf:check    # same, gating on the regression ceilings in tools/perf_budgets.json
npm run perf:hitch    # teleport to Whitehall, then measure the blocking call and the next 120 frames
npm run compile       # map.json -> westminster/tiles/ (gtl-tiles/1: manifest + spine + 400 self-contained .ltl tiles)
npm run fetch:bus     # refresh the TfL bus route snapshot in westminster/layers/bus_routes.json
npm run fetch:tube    # refresh central Tube stations, lines and entrances from the TfL API
npm run fetch:stops   # refresh central bus stops (33 paginated TfL requests, ~30 s)
npm run fetch:cycles  # refresh central Santander Cycles docking stations + bike/dock counts
npm run fetch:listed  # refresh Historic England listed-building points (4 paginated requests)
npm run fetch:osmtags # refresh raw OSM building tags (16 tiled Overpass requests, resumable cache)
npm run fetch:roads   # refresh OSM road rules/lane counts/bus lanes/maxspeed joined to map roads
npm run fetch:crossings # refresh mapped pedestrian crossings (zebra/pelican/toucan/signal)
npm run fetch:ucl     # local OSM detail around UCL (steps, building parts, barriers, entrances)
npm run test:typology # Node checks for the typology classifier
npm run fetch:layers  # all eight layers (TfL + Historic England + OSM buildings/roads/crossings)
npm run test:tiles    # compile twice, verify all tiles + worker tile store / terrain cache tests
npm run bake:facades  # re-bake Whitehall/Soho/City facade render cells + manifest (needs game.html built)
npm run bake:ao       # rebuild the 2-channel 8 m ground AO + sky-visibility map
npm run shots         # fixed-camera golden screenshots to shots/latest (--compare <dir> adds ffmpeg SSIM)
```

`npm run compile` is deterministic and needs only Python's standard library; the generated `westminster/tiles/` directory is a build artifact and is git-ignored. `westminster/src/tiles.js` is the dependency-free runtime decoder (`parseTile`, `loadTile`, `tileAt`), and `tileAdapter.js` rebuilds the legacy city object from the spine + tiles.

Append `?tiles=1` to load the game from compiled output instead of `world-*.json`: `http://localhost:8765/westminster/game.html?tiles=1` (uses 4 decode workers with transferable terrain buffers). Append `&pilot=1` to boot the Whitehall pilot district from only 36 tiles with cropped terrain instead of all 400. Precompiled facade render districts stream on demand (Whitehall at boot, Soho/City when approached). See `TODO.md` for playtest feedback status and `PLAN.md` for remaining scale/performance work.

## Project layout

```
index.html              redirects to the game, carries social preview metadata
og.jpg                  social preview image
PLAN.md                 accuracy + performance programme, budgets and roadmap
TODO.md                 playtest feedback backlog and status
westminster/
  game.html             built desktop/offline page
  src/                  game source (ES modules, three.js)
    main.js             engine, world building, vehicles, HUD, audio
    city.js citymap.js  phone, interiors, Tube, full map and routing
    detail.js landmarks.js people.js vehicles.js surfaces.js skies.js lod.js taa.js
    tiles.js            decoder for compiled gtl-tiles/1 semantic tiles
    tileAdapter.js      rebuilds the legacy data object from spine + tiles (?tiles=1, pilot mode)
    tileStore.js        worker tile store (transferables, LRU, retry) + lazy terrain cache
    typology.js         deterministic London building typology classifier
    template.html       page shell and HUD markup/CSS
    retry.js            download retry helpers
  map.json phone.json world-*.json   map data (OSM/lidar derived)
  layers/               fetched semantic layers (TfL, listed buildings, OSM building/road tags, crossings, baked AO)
  render-tiles/         precompiled facade render payloads + manifest (Whitehall, Soho, City; loaded on demand)
  people/ vehicles/ surfaces/ skies/  assets
tools/                  build script, data-conversion scripts and map validation
  compile_london.py     map.json -> semantic tiles + manifest
  perf_budget.mjs       repeatable perf probe and budget gate (npm run perf)
  hitch_probe.mjs       teleport hitch probe (npm run perf:hitch)
  probe.js              in-page per-frame probe used by perf_budget.mjs
  golden_shots.mjs      fixed-view screenshots + optional SSIM comparison (npm run shots)
  fetch_bus_routes.py       TfL bus route snapshot -> westminster/layers/bus_routes.json
  fetch_tube_entrances.py   TfL central Tube stations + entrances -> tube_entrances.json
  fetch_bus_stops.py        TfL central bus stops (names, letters, routes) -> bus_stops.json
  fetch_cycle_hire.py       TfL Santander Cycles docking stations -> cycle_hire.json
  fetch_listed_buildings.py Historic England NHLE listed-building points -> listed_buildings.json
  fetch_osm_building_tags.py OSM building class/material/date/use tags -> osm_building_tags.json
  fetch_osm_road_tags.py    OSM lane/oneway/bus-lane/maxspeed tags joined to map roads -> osm_road_tags.json
  fetch_osm_crossings.py    OSM pedestrian crossings (zebra/pelican/toucan/signal) -> osm_crossings.json
  fetch_ucl_detail.py       local OSM detail around UCL (steps, building parts, barriers, benches) -> ucl_detail.json
  typology_check.mjs   Node checks for the typology classifier
  bake_facade_tiles.mjs     precompiles one district's facade instance batches -> render-tiles/*.json.gz
  bake_render_tiles.mjs     bakes Whitehall/Soho/City districts + render-tiles/manifest.json
  tile_store_check.mjs      Node checks for worker tile store and lazy terrain cache
  bake_ground_ao.py         builds 2-channel ground AO + sky-visibility layer
```

## How it is made

- **Streets, buildings, water, names:** © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/). Map data in `westminster/map.json`, `phone.json` and `world-*.json` is derived from it and shared under the same licence.
- **Ground and building heights, trees:** Environment Agency lidar, [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- **Tree species and extra trees:** London Public Realm Trees, Greater London Authority / GiGL, OGL v3.
- **Bus routes, stops, Tube stations and cycle hire:** Transport for London Unified API snapshots in `westminster/layers/` — 158 central bus routes including night routes (`bus_routes.json`), 52 central stations with 148 entrances and line memberships (`tube_entrances.json`), 1,024 central bus stops with names, letters and filtered bus-route lists (`bus_stops.json`), and 320 Santander Cycles docking stations with bike/dock capacity (`cycle_hire.json`) — fetched by `tools/fetch_bus_routes.py`, `tools/fetch_tube_entrances.py`, `tools/fetch_bus_stops.py` and `tools/fetch_cycle_hire.py`. © Transport for London.
- **Listed buildings:** Historic England National Heritage List for England (NHLE) points, [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/), fetched by `tools/fetch_listed_buildings.py` into `westminster/layers/listed_buildings.json`. Contains Historic England data © Crown copyright and database right.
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
