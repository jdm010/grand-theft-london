# Grand Theft London — Playtest feedback backlog

Captured from the owner's playtest notes (2026-12-25) and updated as fixes land.

- [x] **Data-driven road rules and crossings.** `npm run fetch:roads` / `fetch:crossings` add OSM lane counts, one-way/bus-lane/maxspeed tags joined to map roads and 6,636 mapped crossings; lane dividers, red bus lanes, AI speed limits and zebra/Belisha/signalised crossing markings (with kerbside signal poles) come from data. `fetch:osmtags` carries shop/brand/cuisine/opening_hours for 24,929 buildings.

## Items

- [x] **1. Instant travel to any point on the map.**
  Full map has a **Travel here** toggle (also Shift+click): clicking teleports the player/car to the nearest open spot, exits the map, streams the destination immediately and shows a confirmation. `cityMap.travelTo(x,z)` is exposed for tests. Cars are snapped to the nearest lane and reset.

- [x] **2. No surprise traffic pop-in / getting hit by cars that just appeared close.**
  AI cars spawn at 115–235 m, outside the detailed-car LOD, away from existing vehicles, and skip unobstructed spawns in the camera's forward view. New cars get a 3 s collision grace period; regular cars switch to a shared instanced far proxy beyond 140 m (155 m hysteresis) so they don't pop into full detail close by; collision simulation continues for far-proxy cars.

- [x] **3. Actually ride the Tube (quick cutscene is fine).**
  Choosing a station plays a ~3.25 s Underground carriage cutscene: line-colour band, roundel, origin → destination, animated tunnel lights and “Mind the gap” announcement, with a two-tone chime; the player then emerges at the destination entrance. Uses TfL line colours/station layer. `town.tubeMenu()` can be opened directly in tests.

- [x] **4. Better movement physics, including actual swimming.**
  Water now has a proper swim state: prone body pose, surface bobbing, arm/leg stroke animation, slower swim speed with Shift/Kick (Space) boosts, splash sounds/transition, no standing on water, and climbing out at banks. Deck/bridge logic and `inWater`/`groundAt` still keep piers and bridges walkable.

- [x] **5. Fix building collision / clipping.**
  Collision now uses **ground-level prism solids** (after archway cuts, roof splitting and mapped-part assembly) instead of the raw OSM outline. Archways/passages stay open, overhanging upper tiers no longer block pavements, landmark arches (Marble Arch/Wellington Arch) expose their real pier/opening solids, and the camera uses the same solids for corner push-in. Smoke test asserts Marble Arch centre is open.

- [x] **6. Reduce visual “gauntness”/pop-in as detail streams in.**
  Far building proxies got a richer procedural shader (bay variation, string courses, glazed shopfront band with coloured fascia), far trees share low-cost crown/trunk batches with species tint, detail streaming looks ahead of heading, facade cells are prefetched, Soho/City precompiled facade districts stream on approach instead of all loading at boot, and a frozen sky sphere bug that clipped a giant black hole in the sky was fixed.

- [x] **7. Automatic time-of-day and weather cycling.**
  A 12-minute automatic day/night cycle (night roughly 0.72–1.0 phase) and weather state machine (dry spells 45–100 s, showers 22–48 s) now run by themselves. Manual N/R/phone toggles still work as overrides and pause the relevant automatic cycle for two minutes. HUD/lighting/sky/wet materials update through the existing atmosphere path.

## Suggested additions

1. **Save / resume + persistent settings.** ✅ Implemented: position, car, world phase/night/rain, graphics quality, style, reduced motion and sound persist in `localStorage`; autosave every 15 s/on page hide; start screen shows **Continue saved game**; Phone → Settings has Save/Load/graphics/reduced motion/sound. (Key rebinding now included under Phone → Settings → Controls.)
2. **Onboarding and a light objective loop.** ✅ Partly implemented: Phone → **City guide** lists five central landmarks with distances/visited ticks and sets the map waypoint/fast-travel target; arrival is acknowledged. Existing start-screen key guide/touch hints remain the onboarding.
3. **Touch and gamepad polish.** ✅ Gamepad polling added (left stick move, right stick look, A interact, B handbrake/jump, X horn, Y map, LB sprint, Start phone, RB jump/Whitehall, Back first-person). Touch controls remain active; phone Settings reachable via Phone. Every keyboard action can be rebound in Phone → Settings → Controls.
4. **Streaming/performance guardrails for render tiles.** ✅ Soho/City facade files load only when the player comes within ~700 m of their district box; Whitehall loads at boot. Smoke test checks the pending/loaded transition. (Pilot district mode `?tiles=1&pilot=1` also boots 36 tiles instead of 400.)
5. **Trustworthy traffic and pedestrian rules.** ✅ Existing signals/one-ways/crossings kept; AI now scans the collision grid for parked cars, lamps and street furniture, slows and steers round obstacles instead of driving through them; close-spawn grace prevents spawn-camping hits.
6. **Spatial audio and announcements.** ✅ Added rain ambience, Underground rumble + periodic two-tone station chime near Tube entrances, and cutscene chime; buses/engine/traffic/water/birds/bells remain synthesised.
7. **Camera and movement feel.** ✅ First-person toggle (**C**), camera collision uses ground solids, reduced-motion option disables shake/bob/transition animations and temporal smoothing, river sky clipping fixed. Configurable FOV and step-up smoothing remain optional polish.
8. **Accessibility and options menu.** ✅ Implemented: Phone → Settings (graphics, reduced motion, brightness/gamma, contrast, subtitle size, sound, save/load), CSS reduced-motion support, focus-visible outlines on start buttons, touch/gamepad input. Phone → Settings → **Controls** rebinds every keyboard action (with conflict swap, reset-to-defaults, persisted bindings and updated HUD/start-screen key labels). Localisation of copy remains optional polish.
9. **Regression checks for the playtest fixes.** ✅ Smoke test now covers map travel, on-demand district streaming, ground-solid arch collision, first-person camera, save/apply, Settings/reduced motion, auto day/night + weather clock, swimming, Tube cutscene, sky/AO channels, traffic spawn distance/grace and the 36-tile pilot mode.

## Related files

- `westminster/src/main.js` — map/teleport, traffic spawning/LOD, player movement/water, collision, streaming/LOD, `setNight`/`setRain`/weather, settings/save.
- `westminster/src/city.js`, `citymap.js`, `menu.js` — Tube cutscenes/guide, map UI, phone/settings.
- `westminster/src/lod.js`, `detail.js`, `tileStore.js` — LOD swaps and streaming.
- `westminster/layers/tube_entrances.json` — station entrances and line memberships for Tube travel.
- `tools/smoke_test.mjs`, `tools/tile_store_check.mjs` — browser + Node regression checks.
