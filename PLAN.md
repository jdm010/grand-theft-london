# Grand Theft London — Accuracy & Performance Plan

**Status:** active. Phase 0 (instrumentation + compiler foundation) is largely complete and the first P1 render/streaming increment has landed. This document is the working plan for making the game both more faithful to London and fast enough to scale. It is updated as each phase lands.

**Thesis:** stop generating and drawing London at runtime. Compile a semantic, multi-resolution London offline, stream it, and spend the runtime budget on what the player can actually see and interact with.

---

## 1. Where we are

The current build is a strong prototype: 36 km² of central London from OpenStreetMap, EA LiDAR and GLA tree data, 38,538 buildings, 49,303 road lines, 66,608 trees, 305 tunnels, hand-modelled landmarks, procedural facades, traffic, people and interiors. It also has a clear structural ceiling.

Measured on an Apple M3 (headless Chrome, 1152×720, default “smart” quality) on 2026-12-24. “Probe” numbers are the nine fixed spots from `tools/probe.js` sampled over 40 frames each; draw calls/triangles are p50 of per-frame totals (mean across spots) or worst-spot p95/max.

| Measure | Before | After first increment | Latest (optimised) | Programme target |
| --- | ---: | ---: | ---: | ---: |
| Frame time (mean of spot medians) | 17–18.7 ms clean; 52 ms median under load | 12.4 ms median (quiet window); 25.5 ms on loaded re-run | **6.9 ms** p50 clean (10.3 ms p95) | ≤ 16.7 ms (60 fps) |
| Draw calls, p50 / p95 / max frame | 3,070 / 3,630 / 5,370 | **2,021 / 2,456 / 3,039** | **1,099 / 1,410 / 1,410** | < 800 |
| Triangles / frame, p50 / p95 / max | 9.75 / 18.23 / 22.73 M | **7.70 / 8.52 / 12.34 M** | **7.92 / 8.99 / 8.99 M** | < 3 M |
| Scene meshes (instanced) | 11,015 (6,607) | **~7,000–7,800 (2,892)** | **3,451 (932)** | compiled tiles |
| Lazy detail tasks registered | 80,795 | **70,125** | **61,168** | precompiled tiles |
| Teleport blocking call | 769 ms | **106 ms** | **54–63 ms** (50 ms stream budget; resumable builds) | < 50 ms |
| Worst frame in 120 after teleport | 983 ms | **233 ms** | **133–200 ms** first GPU-upload frame; build stalls ≤ ~40 ms | < 50 ms |
| Ready time (local server) | 6–8 s | 5.7 s | 6.6 s | < 2 s to playable |
| Geometry kept on GPU | 276 MB | 251 MB | 261 MB | < 350 MB |

Notes: frame time and ready time are sensitive to ambient load on the shared workstation; the “after” run happened in a quieter window and is not a clean A/B timing. Draw calls, triangles and object counts from the same probe configuration are the reliable evidence. Rolling back the first increment (or comparing against `git show HEAD:westminster/game.html`) reproduces the “before” column. `npm run perf` records all metrics, and `npm run perf:hitch` records the teleport scenario. The phone profile (`--page 'game.html?phone=1'`) measured 953 draw calls p50 / 1,465 max, 9.5 M tris p50, 75 MB geometry and 4.3 ms median frame time on the same machine.

Why the ceiling exists:

- **Everything loads first.** `loadData()` fetches 15 `world-*.json` parts (~30 MB) and concatenates them into one in-memory map before the Start button enables. The city is an array of flat, index-keyed tables (`lb`, `bp`, `bt` keyed to `b` index; `rn`, `ow`, `br` keyed to `r` index). Every filter or reindex has to patch side tables by hand.
- **The browser invents the detail.** 80,795 lazy tasks generate facades, decoration, roofs, street markings and props on the main thread as the player moves. A teleport or fast drive exposes 1–5 second construction stalls.
- **Detail was built far too widely.** Every building cell within about 1.5 km streamed full facade geometry. At the Whitehall benchmark spot the scene held ~11,000 visible meshes (about 6,600 of them separate `InstancedMesh` batches) and ~400 materials. Far switches to the cheap window-shader proxy only beyond that radius.
- **Data is thin where accuracy needs it most.** Height provenance is lost, OSM IDs and most tags are discarded, building age/use/listed status are absent, roads lose class/lanes/restrictions, POIs are just name + kind, and typology is mostly height + random. The result is recognisably London in massing and landmarks, but generic at street level.
- **The city is a single 6 km square.** Scaling to Greater London with this load-everything model is not viable.

The good news: the existing world is already built from real open data, and the codebase has useful seams — `loadData()`, `addLazy()`/`stream()`, the `detail.js` kit, `lod.js`, and the offline Python pipeline. We can evolve rather than restart.

**What the first increment changed (P1, landed):**

- Tree batches were pooled from 70 m cells to 210 m super-cells, with near leaf-card detail limited to 160 m desktop / 74 m phone effective (`VIEW(105,160)` × phone `REACH` 0.7). This alone cut the scene from ~11k meshes / 6.6k instanced batches to ~7.4k / 3.0k and removed roughly 900 draw calls from typical views. Near detail and far proxies share the super-cell, so swaps stay aligned.
- Full-facade kit cells went from 60 m to 120 m, with ranges set to 55/90 so the new cells cover the same 115/155 m from the player's cell edge as the old 60 m cells. That keeps the detail reach while cutting batches and ~5,500 lazy tasks.
- Kit window modules are quantised to a 0.4 m size grid (matrices scale the difference, so drawn window dimensions stay exact). This collapsed near-identical batch variants and removed another ~110 draw calls at Whitehall, ~60 in Soho and 96 instanced batches from the scene.
- Gothic *fine* relief (traceried windows, gablets, crocketed pinnacles around Parliament and the Abbey) is now built only within a 40 m cell-edge reach instead of 100 m. It was the single largest triangle source near Parliament: at the square and river spots it had accounted for 7.3 M and 11.3 M triangles; the 100→60 m cut took the square from 14.3 M to 9.0 M and the river from 18.0 M to 10.6 M, and tightening to 40 m brings measured p95/max triangles down to 8.8 M / 12.6 M with no visible loss in golden views.
- Building full-detail radius went from 1.5 km to 800 m desktop / 294 m phone effective (420 m before `REACH`), with far window-shader proxies taking over beyond.
- Shadow maps: near map 4096² → 2048², far map 4096² → 1024² and its box reduced from 600 m to 250 m desktop / 220 m phone, far refresh from every 21 near updates to every 41. The worst-frame calls (typically the frame that refreshes the far shadow) fell from 5,370 to 3,175, from smaller shadows plus tree batch pooling; golden views show no meaningful loss at Whitehall/Soho and only softer far shadows at Parliament Square.
- Near shadows now refresh on every second frame in all modes (previously every frame while walking or driving), halving the moving-shadow pass cost with at most one frame of lag; far-shadow cadence is kept at ~40 frames by counting 20 near updates.
- Quality modes now change geometry reach as well as resolution/post effects: desktop smart ×1.0, full ×1.08, low ×0.68; phone full ×1.0, low ×0.78. Switching re-bases every lazy/cull range and lets the streamer settle over the next frames; smoke test cycles full → low → smart and checks the scales.
- Smart mode has a frame-time governor: after a sustained slow window (EMA > 20.5 ms) it drops the composer resolution share by 0.06 (floor 0.58) and recovers by 0.04 when under ~14.8 ms, with caps at the original 0.75 share. Resets whenever the quality mode changes.
- Close-up vehicle LOD: wheels are hidden beyond 70 m (phone) / 150 m (desktop) and drivers beyond 70 / 140 m; buses keep their existing near/far body swap.
- `lod.js` now thins more small repeated pieces at distance: qualification lowered from 270 triangles / 3 m size to **100 triangles / 5 m** (max scaled size 6 m). This catches shopfronts and larger mouldings, trimming p50 triangles from 7.95→7.70 M and p95 from 8.77→8.52 M with Whitehall/Soho golden views unchanged.
- Streaming now checks the frame budget *before* starting the next cell, catches build errors so one bad task cannot loop forever, and teleport blocks for at most 50 ms instead of 900 ms; the rest of the destination fills over subsequent frames. The heaviest lazy tasks — detailed Whitehall government fronts (~196 wall segments), road cells, standard building detail cells and posed crowds — are now resumable generators stepped inside the frame budget, so a single cell cannot stall a frame: the teleport blocking call fell from ~141 ms to ~54–63 ms and individual build stalls from ~130 ms to ≤ ~40 ms. The remaining first-frame upload spike (~133–200 ms) is GPU geometry upload/shader work rather than JS generation.
- Accuracy was preserved in golden screenshots at Whitehall, Parliament Square, Trafalgar Square, the Thames and Soho (no visible geometry regressions; river differences are water-animation phase).

Triangles are now down to 8.0 M p50 / 8.8 M p95. At Whitehall the largest remaining source is the full-facade kit (roughly 420 draw calls / 3 M triangles in view after the changes), followed by regular mesh draws (~680 calls), roads/pavement and the far-shadow frame. The long pole remains the target 3 M: that needs P2/P4 compiled LODs, not more range tuning.

---

## 2. Target architecture

```
Authoritative sources            Offline compiler                     Runtime (browser)
──────────────────────           ────────────────                     ─────────────────
OSM / OS Open Data / NGD    ─┐
EA LiDAR DSM + DTM           │  1. normalise + key by stable ID     ┌─ streamer (worker decode, prefetch)
GLA trees, Historic England  ├─▶ 2. semantic City Knowledge Base ──▶ ├─ semantic tiles (collision, nav, POIs,
TfL buses, stops, stations   │  3. London grammar + bake            │  audio zones, lighting)
Street imagery (licensed)    │  4. LOD ladder + HLODs + impostors   ├─ render tiles (LOD0–LOD3, GLB/KTX2)
Traffic counts, roadworks   ─┘  5. validation + provenance          └─ renderer (culling, shadows, reflections)
```

Two products come out of the same knowledge base:

1. **Semantic tiles** (`.ltl`, `gtl-tiles/1`): compact, self-contained truth used by simulation, navigation, audio, UI and gameplay. No renderer required.
2. **Render tiles** (later): precompiled GLB/meshopt + KTX2 geometry at several LODs, generated offline from the same records, plus baked lighting/AO data.

The runtime stops deciding what London *is*. It fetches the right representation of the London that was already compiled and picks a LOD by projected screen-space error.

### Design rules

- **Accuracy is earned from data, not polygons.** Authoritative attributes beat heuristics. Heuristics are allowed only with an explicit confidence/source marker and a fallback.
- **Detail where the player is, implication everywhere else.** Hero detail near the camera; exact massing, silhouette, skyline and landmark identity at distance; never uniform high detail.
- **One source of truth, many consumers.** A building record drives its geometry, collision, signage, audio and map. No parallel hand-maintained copies.
- **Stable IDs and provenance from day one.** Every feature carries a source and ID (OSM `type/id`, UPRN/TOID when available) so layers can be joined, updated and audited.
- **Budgets are gates.** Draw calls, triangles, memory and tile bytes are enforced in `npm run perf:check`; timing targets are reported and tracked on a quiet machine.
- **Open and licence-cleared only.** OSM ODbL, OGL sources, TfL open data (with its attribution terms), and imagery with compatible licences.

---

## 3. Workstream A — City Knowledge Base

Goal: a joinable, provenance-aware dataset for London, richer than the current map arrays.

| Layer | Source (initial) | Fields that matter | Accuracy use |
| --- | --- | --- | --- |
| Buildings | OSM + OS Open Data/NGD, EA LiDAR, Historic England, GLA | OSM ID, footprint, height + `heightSource`, levels, roof shape, material, colour, `building=*`, use, age/era, listed grade, conservation area, borough, address/postcode | Correct massing, roofscape, typology, materials, landmark treatment |
| Building parts | OSM `building:part` + LiDAR tiers | per-part footprint, base/top/eaves, roof shape, wall/roof colour, bearing | Real towers, domes, wings, roof steps |
| Roads | OSM + OS Open Roads | stable ID, class, width, lanes, one-way, turn restrictions, bus lane, red route, speed limit, bridge/tunnel/layer, deck profile | Legal, believable traffic; correct look and markings |
| Crossings/signals | OSM + TfL | crossing type, signal heads, phase groups, pedestrian crossings | Zebra/pelican/toucan behaviour, not invented zebras |
| Transport | TfL bus routes/stops, NaPTAN, station entrances, cycle hire | route, destination, stop, frequency, entrance, roundel | Buses with real routes; Tube entrances; cycle docks |
| POIs/places | OSM (brand, opening hours), optional open POI data | name, category, brand, address, opening hours, coordinates | Recognisable shopfronts, menus, phone/map entries |
| Landscape | OSM + OS + GLA | water subtype/name/level, park/garden/grass, paths, rail lines | Named places, correct ground and water treatment |
| Trees/furniture | GLA/GiGL + OSM | species, height, source; lamp/signal/bus/bench/bin/bollard/barrier subtype and orientation | Right species, right street furniture |
| Terrain | EA LiDAR DTM/DSM | ground grid, bridge decks, embankments, tidal level | Grounding, slopes, waterline |
| Imagery | Mapillary / cleared street photos | rectified facade imagery with attribution | Real fronts on walkable streets |

**Immediate data-pipeline fixes**

- Fetch and keep OSM IDs and raw tags; stop discarding `building=*`, `height` provenance, `roof:levels`, road class, lanes, `maxspeed`, crossings, and `addr:*`.
- Ingest TfL bus routes/stops and station entrances; replace hard-coded Tube coordinates.
- Join Historic England listed-building points/polygons and conservation areas to building records.
- Export a coverage report: how many buildings have authoritative height/use/age/material, how many roads have names/class/lanes, how many stops have routes.

**Landed: TfL transport layers (first accuracy layers).**
- **Bus routes.** `tools/fetch_bus_routes.py` harvests every bus route ID on the central stop layer plus the curated list and caches each `/Line/{id}/Route` response, producing **158 routes including night routes** in `westminster/layers/bus_routes.json` (56.5 KB; route ID, cleaned destination, official `origin`/`destination`/sections for provenance). The game uses this layer for bus destination blinds; when a bus spawns, `chooseBusRoute()` picks among routes that actually serve stops within 260 m of the player (weighted by nearby stop count, night routes down-weighted), so buses around Whitehall display routes that belong there. Buses also pull in and wait 2.8 s when they pass a TfL stop directly ahead on their side of the kerb (scanned every 0.2 s, lateral tolerance 5.5 m, remembered last stop so they do not stop twice in a row). Offline HTML embeds the snapshot, and a missing layer falls back to the built-ins.
- **Tube stations and entrances.** `tools/fetch_tube_entrances.py` writes 52 central stations with 148 published entrances and filtered Tube-line memberships (`tube_entrances.json`). `city.js` now builds the visitable station set (49 inside the playable square) from the layer, choosing the published entrance nearest each station point, so Westminster, Charing Cross, Bank, Battersea Power Station and 45 others sit at real entrance coordinates instead of 20 hand-listed approximations. Entrances are placed with the existing `openSpot` collision avoidance and their meshes are merged by material (Westminster: ~25 → 5 draws). Station name plates carry a band of official TfL line colours for the lines serving that station, the nearby-station hint lists those lines (e.g. `Tube from Westminster · Circle, District, Jubilee`), and the Tube menu notes show line names plus distance. The full entrance list and line memberships are retained for multi-door access and line badges later. The 20 hard-coded stations remain only as a fallback.
- **Bus stops.** `tools/fetch_bus_stops.py` pages through the TfL bus stop dataset (33 pages, sequential with 429 backoff and dedupe by location) and writes 1,024 central stops (`bus_stops.json`, 166 KB) with name, stop letter, indicator, towards and sorted **bus-only** route IDs; 871 have route lists. Rail/DLR/Overground names that TfL mixes into stop records are filtered out by route-code pattern so HUD hints never offer “Bakerloo” as a bus. At boot the game replaces the un-named OSM bus-stop nodes with these TfL positions (1,005 survive the kerb-side filter and become flags/benches), and when the player is within 13 m of a stop the HUD hint shows its TfL name, letter and first routes. A 1024² atlas (16×16 cells) renders the published stop letter/indicator on both faces of each flag through one merged mesh per 200 m cell; this uses one extra draw call per visible cell instead of per-stop materials and adds ~2 draw calls to the probe baseline. The layer falls back to the map's own nodes if absent.
- **OSM raw building tags + London typology.** `tools/fetch_osm_building_tags.py` pages 16 tiled Overpass requests through a responsive Britain/Ireland mirror into `osm_building_tags.json` (**24,929 records, 4.10 MB; 24,755 matchable**), carrying building class, material, colour, roof shape, start date, listed/heritage, amenity and address context. At runtime 24,755 records join to map buildings by bbox centre (name-aware). The deterministic classifier in `westminster/src/typology.js` (13 typologies, 892 lines, 18 fixtures + 700 real names checked by `npm run test:typology`) produces a typology, era, wall/roof/facade grammar hints and confidence per building. Strong calls (confidence ≥ 0.55) steer modern vs classic style and brick walls, with listed low-rise protection winning over modern promotion. Runtime distribution: **3,729 Victorian, 3,431 civic classical, 253 places of worship, 138 City towers**, among all 38,538 buildings. This is the semantic base for typology-driven facade grammars.
- **OSM road rules + crossings.** `tools/fetch_osm_road_tags.py` joins 13,616 OSM road records to map lines (5,685 with real lane counts, 523 with bus lanes, 13k+ maxspeed values, one-way rules); lane dividers, red bus lanes, one-way stop lines/lane arrows and AI speed limits now come from data instead of guesses. `tools/fetch_osm_crossings.py` extracts 6,711 mapped crossings (877 zebra, 2,074 pelican, 1,572 signalised, 94 toucan); 6,636 snap to roads and render at real positions as zebra stripes with Belisha beacons or signalised stud rows/stop lines, replacing the invented zebra heuristic when present.
- **UCL local OSM detail layer.** `tools/fetch_ucl_detail.py` (`npm run fetch:ucl`) snapshots OSM within 240 m of the UCL Main Building into `westminster/layers/ucl_detail.json` (50 steps, 31 building parts including the mapped `Portico` and `Octagon`, 95 barriers, 26 benches, 93 trees, gates/entrances). The `Portico` building part was used to align the modelled portico footprint/outer face, and outdoor mapped step runs are rendered from the layer as stone treads with walkable `pGrid` collision (indoor/tunnel/long runs filtered; 7 street-level runs in the UCL area).
- **Generalised walkable platforms and landmark collision.** Added an engine-wide `pGrid`/`addPlatform` layer (oriented raised boxes with per-box step height) integrated into `groundAt`/`settle` and `collide`: steps and landings are climbable within the step rise, while podium faces, cheek walls, piers, gate leaves and benches block from the side. Every landmark portico now automatically registers its podium platform and column obstacles, and UCL's imperial steps, lamp piers, observatories/gate piers and quad benches register their own collision from the same numbers as their meshes. Smoke tests walk the player up the full UCL staircase onto the portico podium (+3.7 m) and verify the cheek walls block a side approach. Next data sources suggested by the Opus review: OSM `building:part`/`highway=steps`/`barrier=*`/`entrance=*` around UCL, EA LiDAR DSM−DTM nDSM checks, OS Open Data, Camden planning elevations and Panoramax/Geograph street-level reference.
- **UCL rotundas, dome and steps.** North and South Wings now carry their semicircular stone rotundas with giant column bays, entablature and parapet facing the quad; the main dome is weathered grey lead/stone (copper green stays on the observatories); the portico/Imperial-steps footprint is aligned to the OSM `Portico` building part; quad benches and mapped OSM entrance steps have platform collision.
- **UCL Main Building and Cruciform.** Triggered by playtests at UCL and checked against Historic England list entry 1113056, the Survey of London and Wikimedia reference photos: the quadrangle ranges (Wilkins Building, North Wing, South Wing, North-West Wing, Chadwick and Physics Building) use Portland-stone neoclassical facades with rusticated ground floors, console-bracketed sash windows, pilasters, cornices and flat parapets (no random chimneys/dormers); the Wilkins central block has its plain-pedimented 26 m decastyle Corinthian portico on a high podium placed on the local quad ground level (so the podium/steps sit at the real first-floor height), iron-Imperial steps with half-landing, central lower flight, stone cheek walls, piers and globe lamps, a panelled timber double door with stone surround behind the columns, and the octagonal stone drum + ribbed copper dome + lantern behind the pediment. The two Grade II observatories are octagonal banded-stone drums with doors/windows and ribbed copper domes on stone rings; dark timber benches line the Front Quad paths; the Gower Street lodges are stone with added stone gate piers and open iron gate leaves. The Cruciform Building opposite is red-brick Gothic revival with pointed stone surrounds. Smoke test asserts the UCL styles and portico dimensions.
- **London high-street fascia palettes.** `shopStyle(name, kind)` maps ~65 real UK chains seen in the map data (Pret, Tesco, Sainsbury's, Starbucks, Costa, Caffè Nero, Greggs, Boots, banks, bookshops…) to their actual fascia/awning colour families without reproducing logos, and falls back to category palettes for cafés, pubs, chemists, bakeries, booksellers and so on. It drives the painted fascia blocks, sign atlas text/ink/border (serif vs sans), shop awnings, full-facade shopfronts and pavement café umbrellas, in runtime detail and the precompiled render tiles.
- **Real cuisine and opening hours at shop doors.** Exact-name joins between map shops and raw OSM building tags within 25 m attach `cuisine` and/or `opening_hours` to **717 walk-in venues** (511 cuisine, 393 opening hours). The HUD hint beside a matched shop shows e.g. `enter St. James’s Café (café · open now)` or `enter Greggs (café · Sandwich · closed now)`; a compact OSM `opening_hours` evaluator handles weekday/range lists, multiple time ranges, `off`, `24/7` and overnight spill-over, returning unknown rather than guessing for seasonal/sunrise syntax.
- **Historic England listed buildings.** `tools/fetch_listed_buildings.py` pages through the NHLE listed-building point layer (4 ArcGIS requests, 5,843 points in the map square, 551 KB; grades I 310 / II* 568 / II 4,965) and writes `listed_buildings.json` with title-cased names, grades, list-entry IDs and game coordinates. At boot 5,769 points fall in the playable square and 5,263 join to map buildings. Low listed buildings (<40 m) keep the stone/brick palette instead of the random modern promotion; taller listed towers (40 m+) keep the height-driven modern style. Within 26 m of a listed point with no higher-priority hint, the HUD shows e.g. `Grade I listed: The Admiralty and the Admiralty Screen`. Data: Historic England, OGL v3.
- **Santander Cycles docking stations.** `tools/fetch_cycle_hire.py` snapshots TfL's BikePoint feed into `cycle_hire.json` (320 central stations, 49 KB; dock capacity, bikes, empty docks, e-bikes, temporary/locked filters). The game places a shared low-poly five-bike dock-row module along the nearest kerb at each site (detailed within 100 m, a two-box proxy further out) and the HUD reports the station's real name, available bikes and free docks when the player is within 16 m. Verified in-browser at Horse Guards Avenue: `Santander Cycles: Horse Guards Avenue, Westminster · 7 bikes · 18 free docks`. Adding the 320 stations left measured draw calls and triangles unchanged.

**Next data layers:** conservation areas, English Heritage blue plaques, and more complete opening-hours coverage (matched `opening_hours` and `cuisine` are now shown at shop doors; addresses are already carried in `osm_building_tags.json`). The layer schema is deliberately small and versioned (`gtl-layers/<name>/1`) so later layers follow the same fetch → snapshot → validate → consume pattern.

**Exit criteria:** a `westminster/layers/*.json` (or compressed equivalent) dataset with stable IDs, raw tags, provenance and coverage stats; `tools/validate_map.py`-style checks extended to reject implausible joins.

---

## 4. Workstream B — London architectural grammar

Goal: make ordinary streets read as London, not “generic European city”.

- **Typology classifier** using authoritative signals where available, with explicit fallbacks:
  - Georgian/early-Victorian terrace (brick/stucco, sash windows, parapet, chimney stacks)
  - Victorian/Edwardian mansion block and terrace (bay windows, gauged brick, stucco dressings)
  - Mews (low two-storey brick, carriage doors, cobbles/setts, narrow)
  - Civic Portland-stone classical (large ashlar bays, rusticated base, giant order, balustrade)
  - Gothic revival (pointed arches, tracery, stone polychromy) for Westminster Abbey/Parliament/St Pancras
  - Post-war/modern office and estate (concrete/glass, ribbon windows, pilotis, flat roofs, plant)
  - City towers (curtain wall grid, spandrels, fins, setbacks)
  - Railway arches, markets, pubs, theatres as façade-specific sub-typologies
- **Kit-driven assembly:** typology selects bay rhythm, window module, ground-floor treatment, cornice/parapet, roofscape, materials and weathering. Detail modules are shared, pre-atlased and instanced; uniqueness comes from composition, not unique assets.
- **Real facade atlas:** scale the existing `?walls=` experiment. Rectify street-facing photos from cleared imagery, de-light, atlas by tile/material, and apply them at L0 on walkable streets. Generated grammar covers everything else. Blur people/plates and keep attribution.
- **Tiered landmarks:**
  - Tier A (25–40 icons): hand-modelled / scanned hero assets, accurate proportions, materials, signs, lighting and (for a few) interiors.
  - Tier B (hundreds of significant buildings): OSM parts + LiDAR roofscape + photo atlas + bespoke kit treatment.
  - Tier C (background): grammar.
- **Street kit:** correct zebra/pelican/toucan crossings, signals, yellow/red lines, bus lanes, bus stop flags with route tiles, station roundels/entrances, cycle hire, pillar/phone boxes, borough street nameplates, pub signs, park signage, benches, bins, bollards, railings, roadworks.
- **Behavioural London:** buses on real routes; Tube station access; cycle-hire docks; black cabs; pedestrians queuing at stops and crossing at crossings; rush-hour and night-time schedules; market stalls; Royal Parks activity; spatial soundscape (buses, Underground rumble, announcements, bells, gulls).

**Exit criteria:** Whitehall/Soho/City pilot areas have typology-driven facades and real signage/transport; golden-view review shows a clear fidelity jump with no per-area bespoke runtime code.

---

## 5. Workstream C — London compiler and tile contract

### 5.1 `gtl-tiles/1` (implemented foundation)

`tools/compile_london.py` compiles `westminster/map.json` into 400 self-contained tiles at 300 m (4.9 s, 10.9 MB total gzipped, 115 KB manifest) and embeds every side table in its feature record:

- **Header:** magic `LTL1`, version, flags (gzip sections), tile origin and size, section table.
- **Sections:** `meta`, `buildings`, `roads`, `trees`, `places`, `props`, `terrain`, `landscape`.
- **Buildings:** source index, tile-local footprint, height, name, area, tags (`colour`, `material`, `roofShape`, `roofColour`, `levels`), OSM parts (footprint, base/eaves/top, shape, colours, bearing), LiDAR tiers, centroid/bbox, derived storeys, `useHint` and `styleHint` (explicit heuristics for now), `id`.
- **Roads:** split at tile boundaries while preserving total length; each piece carries source ID, name, width, one-way and bridge deck; tunnels are separate records with kind/layer.
- **Landscape:** water/green polygons clipped per tile; water carries level and tidal flag. `wr` is treated as a set of source indices, avoiding the stale-index bug in `phone.json`.
- **Terrain:** per-tile 4 m int16 height patch with a one-cell halo, base height.
- **Places/props/trees:** tile-local points/lines with types and recorded-tree flag.
- **Manifest:** format/version, origin, grid, base/tide, source sha256, spine sha256/bytes, attribution, counts, skipped degenerate records, per-tile hashes/bytes/counts.
- **Spine (`spine.json`, `gtl-spine/1`):** the global truth still needed up front by the migration runtime — tide, roads/names/one-way/bridges/tunnels and landmark points. Terrain, street furniture, buildings, trees and water/green live only in tiles: the adapter stitches the 4 m terrain patches, concatenates the furniture points and split line pieces, and rebuilds water/green from clipped polygons (preserving total area to within a few m²). Spine is now **4.2 MB raw JSON** (down from 11.4 MB originally), pinned by hash in the manifest, and explicitly temporary for non-tile systems until they stream or are compiled into render payloads.

`westminster/src/tiles.js` is a dependency-free runtime decoder (`parseTile`, `loadTile`, `tileAt`, `tileToWorld`) using `DecompressionStream('gzip')`, testable in Node and usable in workers. `tileAdapter.js` (`reconstructLegacyData`, `loadCityFromTiles`) rebuilds the legacy `data` object from the spine + tiles: global height grid stitched from 400 terrain patches, furniture points restored and line pieces preserved by total length, water/green restored from clipped polygons by area, and every building, tree, shop/venue, LiDAR tier and OSM part checked against `map.json`. `npm run test:tiles` compiles twice, decodes all 400 tiles and runs those equivalence checks; `?tiles=1` golden views were also compared with the default build (Parliament Square/Whitehall look equivalent; river differences are water animation phase).

**Runtime pilot (`?tiles=1`):** `main.js` boots from `tiles/manifest.json` + `tiles/spine.json` + all 400 `.ltl` files through the worker-backed `TileStore` (4 decode workers, `DecompressionStream`, transferable terrain `Int16Array` buffers, bounded priority queue, per-tile dedupe, retry and LRU cache), then runs the unchanged `init()`. `?tiles=1&pilot=1` boots only the 6×6 tiles around Whitehall (36 files) with a cropped 451² 4 m terrain grid via `reconstructPilotData`/`loadPilotFromTiles`; `TerrainCache` in `tileStore.js` provides on-demand 300 m terrain patches over a coarse fallback and seam tests. The smoke test covers the full mode, retry, and the 36-tile pilot; default hosted `game.html` still loads `world-*.json`.

### 5.2 Next compiler passes

1. **Make the runtime actually stream.** Replace the "all 400 tiles at boot" adapter with a tile store: a spine for global systems, render tiles requested by `stream()`/`addLazy`, and terrain patches behind `hAt()` with a coarse fallback. Remove the duplicate props/landscape/terrain payloads from the hot path once each consumer has moved.
2. **Terrain streaming.** Terrain patches are now the only source of the height grid; replace the boot-time stitch with a lazy tile cache plus a coarse global fallback and validate seam continuity across the 300 m grid.
3. **Precompiled render tiles.** Move facade/decoration/road-marking generation from `main.js`/`detail.js` into offline Node workers (using Three.js in Node or a headless GL context) so runtime only fetches buffers. Start with one pilot district (Whitehall), then Soho and the City.
4. **Multi-resolution render hierarchy.** L0 leaf 200 m; L1 400 m; L2 800 m; L3 1600 m HLOD/impostor. Output GLB with meshopt and KTX2 atlases, indexed/quantised, tile-local origins. Each tile records triangle/byte counts per layer and LOD.
5. **Baked data.** Per-tile ambient occlusion, sky-visibility spherical harmonics, static shadow pages, audio zones, navigation lanes/crossings, collision hulls.
6. **Phone/offline parity.** Manifest subset for the mobile radius; offline HTML embeds a selected tile set. Update retry/smoke tests to target tile URLs.

- **Precompiled render tiles (three districts).** `tools/bake_render_tiles.mjs` runs `tools/bake_facade_tiles.mjs` in headless Chrome per district and writes `westminster/render-tiles/manifest.json` + `whitehall-facades.json.gz`, `soho-facades.json.gz`, `city-facades.json.gz`. Each cell carries instanced module batches (canonical module keys/roles/matrices/tints) plus wall, glass and decor meshes as base64 Float32 attributes. Current bake: **67 cells across 3 districts, 2,466 instanced batches, 744,652 instances, 266 meshes; 23.02 MB gzip**. Whitehall loads at boot; Soho/City are fetched lazily when the player approaches within 700 m, upgrading unbuilt lazy cells to baked replay (`buildBakedFacades`). Modules were canonicalised to a handful of sizes (1.4 m width, two height buckets) scaled through instance matrices, cutting bake batches 43% and facade draw calls roughly 40%. `city.warmBaked()` recreates shared module geometry/materials. Verified by smoke test: 35 Whitehall cells on boot, 51 after approaching Soho, 67 total; golden screenshots match.
- **Baked ground AO + sky visibility.** `tools/bake_ground_ao.py` rasterises building footprints onto an 8 m grid (751×751, two channels, 1.5 MB), runs a chamfer distance transform for AO (0.68 near walls → 1.0) and stamps building-edge heights to estimate 8-direction horizon blockage for a sky-visibility factor. The terrain shader samples RG bytes once per fragment (`uAO`), darkening ground near walls and under tall street canyons with no extra geometry or runtime light loops.

**Exit criteria:** pilot district runs with the monolith loader disabled, no runtime facade generation, tile switches under 50 ms, and perf probe meets draw-call/triangle/memory gates.

---

## 6. Workstream D — Renderer, streaming and simulation

### 6.1 LOD and streaming

- LOD selected by projected pixel size / screen-space error, not distance. Landmarks get a budget bonus; tiny props (railings, bins) collapse aggressively.
- Stream tiles from a worker pool; prefetch along velocity and route; keep a resident radius and evict behind; always keep the current/spine tile to prevent holes.
- Replace runtime `addLazy` closures with tile requests. Keep the existing cheap far proxies until render tiles are ready.
- Gate LOD switches to avoid popping; cross-fade dithered transitions where needed.

### 6.2 Renderer budget

| Lever | Current | Action |
| --- | --- | --- |
| Building detail radius | ~1.5 km | Tiered (~500–700 m smart; lower on low); far proxies/HLODs beyond |
| Mesh/batch count | ~11k meshes, ~7k instanced batches | Precompiled tiles merge by material page; fewer, larger batches; instance only when it wins |
| Materials/textures | ~350–400 materials | Atlas to a handful of material pages; KTX2 compressed textures |
| Draw calls | 2.7k–4.3k | Target <800; GPU culling/indirect draws on WebGPU path |
| Triangles | 6–18.5 M | Target <3 M; impostors/HLODs beyond mid distance |
| Occlusion | Frustum only | Portal/visibility cells + Hi-Z occlusion culling |
| Shadows | Two 4096 maps; near every 2 frames, far every 20 | Cascaded + cached static pages; dynamic-only near cascade; smaller far maps |
| AO/SSAO | Full-res N8AO | Half-res/temporal near-only; baked AO beyond |
| Thames reflection | Mirrored scene copies | Half-res planar reflection clipped to river, or SSR + fallback |
| Resolution | 2–2.25 DPR, fixed 0.75 share | Dynamic smart-mode share 0.58–0.75 with a frame-time governor; full uses full DPR; TAA |
| Simulation | Main thread, near-only agents | Fixed-step near agents; statistical far traffic; worker/WASM offload where measured |

### 6.3 Performance harness

- `tools/probe.js` samples nine fixed camera spots frame by frame after warm-up (40 frames default) and reports per-spot p50/p95/max for frame time, draw calls and triangles, plus geometry bytes, scene census, GPU memory and heap. Unlike the legacy two-frame `bench*.js` probes, occasional far-shadow frames show up in the max/p95 columns instead of being averaged away.
- `npm run perf` runs `tools/perf_budget.mjs`: local server + headless Chrome, loads the built game, runs the probe, prints the target/ceiling table, and saves the full JSON with `--out`.
- `npm run perf:check` enforces `tools/perf_budgets.json`. Deterministic call/triangle/memory ceilings gate; timing metrics are report-only because ambient load on a shared machine can double frame times. Raise or lower ceilings only with a fresh `--out` report and a note in this plan.
- `npm run perf:hitch` runs `tools/hitch_probe.mjs`: starts the game, teleports to Whitehall, records the blocking call, the next 120 animation frames and the slowest lazy builds.
- `npm run shots` runs `tools/golden_shots.mjs`: captures the same nine fixed views as PNGs under `shots/latest/` (git-ignored); `--compare <dir>` prints per-view ffmpeg SSIM against a baseline and exits non-zero below `--threshold` (default 0.97).
- Legacy `tools/bench.js` / `tools/bench_hq.js` remain available for ad-hoc in-page runs; `bench.js` now also appends scene census fields.

---

## 7. Budgets and gates

| Metric | Target | Regression ceiling | Gate? |
| --- | ---: | ---: | --- |
| Ready to play (local) | 2.0 s | 15 s | report |
| Frame time, p50 (M3, 1152×720) | 16.7 ms | 34 ms | report* |
| Frame time, p95 | 23 ms | 50 ms | report* |
| Draw calls, p50 | 700 | 2,300 | gate |
| Draw calls, p95 | 800 | 2,800 | gate |
| Draw calls, max frame | 1,000 | 3,450 | gate |
| Triangles, p50 | 2.5 M | 8.9 M | gate |
| Triangles, p95 | 3.0 M | 9.8 M | gate |
| Triangles, max frame | 4.0 M | 14.2 M | gate |
| GPU geometry | 350 MB | 420 MB | gate |
| JS heap | 500 MB | 2,600 MB | gate |
| Blocking detail build (infinite budget) | 0.05 s | 2.5 s | report |

\*Enable timing gates only on a quiet machine/profile; ambient load on a shared workstation can double frame times. Geometry/count/memory gates are load-independent. Ceilings were set from the latest post-P1 probe (LOD thinning at 100 tris / 5 m, gothic fine at 40 m) plus roughly 15% headroom; tighten them as P2/P4 land. `drawCallsMax` / `trianglesMMax` capture the occasional far-shadow frame that p50 hides.

---

## 8. Accuracy validation

- **Data checks:** extend `tools/validate_map.py`; add coverage reports and join-confidence stats; reject orphaned side tables; report every skipped feature.
- **Geometric checks:** landmark anchor vs footprint, heights vs LiDAR, buildings in water, bridge decks, road graph connectivity and turn legality, tile seam continuity, terrain continuity at tile borders.
- **Golden views:** fixed camera positions with before/after screenshots and optional reference photos; review silhouettes, roofline, signage, crossings, materials.
- **Behavioural checks:** bus routes/destinations, crossing phases, one-way compliance, station entrances, POI names, street names.
- **Licence checks:** every fetched layer records source, licence and attribution in the manifest; imagery is cleared/blurred before atlasing.

---

## 9. Phases and exit criteria

| Phase | Scope | Exit criteria |
| --- | --- | --- |
| **P0 — Instrument** (landed) | Perf probe, budgets, baseline, scene stats, hitch probe, golden screenshots, tile compiler + decoder + adapter + roundtrip test, plan | `npm run perf`, `npm run perf:hitch`, `npm run shots`, `npm run test:tiles`, `npm test` pass; baseline recorded in plan |
| **P1 — First render win** (landed) | Tree super-cells, facade cell coarsening with matched reach, canonical facade modules, gothic-fine range cuts, detail radius, smaller/lazier far shadows, pre-checked streaming budget, 90 ms teleport, quality-scaled detail reach, merged station entrance meshes, far-car instanced proxy with detail hysteresis, loaded wheels/drivers LOD, fog-aware far culling, stream look-ahead | Calls p50 −63% and max −73% vs baseline; triangles p95 −51%; teleport block −86%; golden-view parity. Remaining: optional people far-proxy |
| **P2 — Compiler pilot** (pilot streaming landed) | **Landed:** spine + adapter + `?tiles=1` full boot, exact reconstruction tests; worker `TileStore` (transferables, retry, LRU) + `TerrainCache` seam tests; `?tiles=1&pilot=1` boots 36 tiles with cropped terrain; global coarse terrain; **precompiled facade render tiles for Whitehall/Soho/City loaded on demand**; **baked ground AO + sky visibility** (2-channel 8 m map). **Next:** full-city semantic streaming from a compact overview (only pilot avoids the 400-tile boot); GLB/KTX2 render tiles; terrain cache wired into runtime hAt for full mode | Pilot district runs from 36 tiles with monolith loader disabled, zero runtime facade build in pilot, tile switch <50 ms; perf ceilings pass |
| **P3 — Accuracy layers** (landed, atlas remaining) | Stable IDs + raw tags, TfL transport, heritage/typology, typology-driven grammar, street kit. Landed: TfL context-aware bus blinds (158 routes) and buses pausing at real stops, Tube stations/entrances (52 stations, 148 entrances; 49 in playable square) with line-colour plates/hints and carriage cutscenes, 1,024 named bus stops with bus-only route lists + flag letter atlas, 320 Santander Cycles docks, 5,843 Historic England listed points (5,263 joined), 24,929 OSM raw-tag buildings + 13-class typology classifier; grammar applies Gothic pointed surrounds, mews carriage doors, bay rhythms, service ground floors, classical/industrial/modern palettes (6,764 buildings); OSM road rules (13,616 roads, 5,685 lane counts, 523 bus lanes), 6,636 mapped crossings (zebra + Belisha/signal studs), AI maxspeed limits and obstacle avoidance; HUD city guide; road wear/red lanes/box junctions/signals/street plates. **Photo facade atlas remains experimental (`?walls=`) with no cleared street-image snapshot/token in the repo.** | Authoritative coverage targets met; Whitehall/Soho review shows clear fidelity jump |
| **P4 — Renderer leap** (partial) | Atlases, precompiled LODs/HLODs/impostors, baked AO/sky visibility, cascaded/cached shadows, occlusion culling, planar river reflection, dynamic resolution. Landed: smart-mode resolution governor, vehicle far proxies, fog-aware `camera.far` + sky scaling, fixed photo-sky sphere clipping bug, baked 2-channel ground AO/sky visibility, richer far-building proxy shader and shared far-tree batches, global coarse terrain mesh (terrain 118→5 draws), river/bridge static reflection copies, near-shadow 2-frame cadence + far 40-frame cadence, two-level distant tree/building HLOD proxies, reduced-motion option. **Still open toward programme targets:** draw calls <800 / <3 M tris (currently ~1,099 / ~8 M), texture/material atlas pages, Hi-Z occlusion culling, static shadow pages, dedicated far impostors beyond proxies | Perf targets met at 1080p; scenes hold 60 fps; draw calls <800 |
| **P5 — Scale and content** | Greater London tiling, Tier A landmarks, interiors, events/schedules, audio zones, mobile profile | Multiple London boroughs stream from one compiler; phone stable at target frame rate/memory |

---

## 10. Risks and non-goals

- **Compiler complexity:** moving scene generation offline can drift from the current renderer. Mitigate with golden screenshots and by reusing existing geometry-builder modules in Node rather than rewriting them.
- **Over-LODing:** aggressive impostors can make street canyons look flat. Keep real geometry for ground floors and silhouettes within mid distance; impostors mainly for upper/far masses.
- **Heuristic overreach:** typology/use guesses are not authoritative. Mark them, improve data, and never let a hint override a real tag.
- **Imagery licensing/privacy:** only cleared sources; blur faces/plates; attribution in manifest/UI.
- **Scope creep into simulation:** don't move everything to workers for its own sake; offload only measured costs.
- **Not doing now:** full path-traced GI, a from-scratch engine, or full London before the pilot proves the pipeline.

---

## 11. Working agreement

- Each change updates this plan's status/exit criteria and keeps `npm test` green.
- New data layers land behind a compiler/provenance step, never as ad-hoc runtime lookups.
- Performance claims cite a `npm run perf -- --out <file>` report; accuracy claims cite checks or golden views.
- Keep generated tile output out of git (`westminster/tiles/`); `npm run compile` reproduces it deterministically from `map.json`.
