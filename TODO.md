# Grand Theft London — Playtest feedback backlog

Captured from the owner's playtest notes (2026-12-25). These are player-facing quality issues to tackle alongside or after the P1–P4 roadmap in [PLAN.md](PLAN.md).

## Open items

- [ ] **1. Instant travel to any point on the map.**
  Add click-to-teleport directly from the full map (and a small "Travel here" confirmation), preserving map zoom/pan state and closing the map cleanly. Should reuse `teleport()`/`place()` instead of restarting the world. Also useful for testing: expose a coordinate jump in debug or search box.

- [ ] **2. No surprise traffic pop-in / getting hit by cars that just appeared close.**
  Traffic currently spawns/respawns on the network around the player and vehicle LODs swap at short range. Prevent cars spawning inside the player's view or stopping distance; reserve clear space on the road near the player; keep collision-relevant cars simulated even while their detailed mesh is hidden by LOD; give a small grace window / warning before a newly spawned car can collide; make far-car proxies read clearly rather than appearing as full cars only at the last second.

- [ ] **3. Actually ride the Tube (quick cutscene is fine).**
  Entering a station should offer a real journey: pick a line and destination station, play a short fade-to-black/Underground carriage cutscene (with audio/announcement), then emerge at the chosen station entrance. Reuse `layers/tube_entrances.json` stations/line colours and the existing station entrance geometry. Cancel/return path should be handled.

- [ ] **4. Better movement physics, including actual swimming.**
  Water should not just be walkable ground. Add buoyancy/swim state with slower movement, bobbing at the surface, stamina or recovery, entering/exiting via banks/boats/stairs, and a splash/drown-safe fallback. Check `groundAt`/`inWater`/`player.swim` logic and deck interactions (Thames bridges/piers) so the player cannot stand on water or fall through decks.

- [ ] **5. Fix building collision / clipping: cannot walk through some places that should be passable.**
  Audit `collide()` and building footprints/eGrid/archways/landmark models. Some blocking volumes extend past visual walls or across passages/doors/archways; walkable gaps, station entrances, courtyards and narrow pavements get stuck. Separate visual meshes from conservative collision polygons and add regression checks for known pinch points (Whitehall/Parliament Square/Soho).

- [ ] **6. Reduce visual "gauntness"/pop-in as detail streams in while approaching.**
  Distant massing reads as flat/empty and then suddenly gains facades/details. Improve far LODs/HLODs so silhouettes, window/wall tone, roofs and street-level cues remain convincing at distance; hide swaps behind distance hysteresis, longer fade/streaming radius, or impostor/atlas proxies. Make coarse geometry match near geometry colour/brightness and keep streaming hysteresis so reversing direction doesn't flicker.

- [ ] **7. Automatic time-of-day and weather cycling.**
  Day/night and rain should progress on their own without pressing N/R: slow clock (e.g. full day/night cycle on the order of ~15–25 minutes, or a configurable default), weather state machine with dry/cloudy/rain showers and natural transitions driven by elapsed time, while keeping manual toggles as debug overrides. Update sky, fog, lights, wet surfaces, bus/pedestrian activity and HUD time display consistently.

## Suggested additions

1. **Save / resume + persistent settings.** Store player position, vehicle, time-of-day/weather, graphics quality and key bindings so a reload doesn't dump you back at the spawn. Add a "Continue" button on the start screen.
2. **Onboarding and a light objective loop.** A short controls tutorial, a few waypoint destinations (e.g. "Drive to Battersea", "Take the Tube to Bank") and a taxi/phone destination picker give the sandbox direction without turning it into a mission game. Pairs naturally with instant map travel.
3. **Touch and gamepad polish.** Phones are already detected; make sure the touch controls, map and photo mode are fully usable, and add standard gamepad mapping for driving/walking/camera.
4. **Streaming/performance budget guardrails for the new render tiles.** The Soho/City facade pilot is now ~23 MB gzip; load districts on demand (near-player/prefetch) rather than all at boot, and add a smoke/perf check that a district only loads when approached.
5. **Trustworthy traffic and pedestrian rules.** With surprise spawns fixed, make sure signals/one-ways/zebra crossings are respected by AI, add collision avoidance around parked cars and bus stops, and prevent AI cars from driving through newly spawned obstacles.
6. **Spatial audio and announcements.** Bus engine pass-bys, Underground rumble/doors/announcements, rain on pavement and street ambience tied to location would add a lot of London feel for little rendering cost.
7. **Camera and movement feel.** Add camera collision/corner push-in (currently the third-person camera can clip into walls), a first-person toggle, configurable FOV/head-bob, and smoother step-up/landing behaviour for walking and swimming.
8. **Accessibility and options menu.** Remappable keys, gamma/contrast, reduced motion (disable head-bob/TAA jitter), subtitle/caption size, language-ready strings, and a "reset tutorial" option.
9. **Regression checks for the playtest fixes.** Automated browser checks for map teleport, no close-spawn collisions, swimming depth/deck transitions, collision pinch points, automatic time/weather progression and stable LOD swaps.

## Related files

- `westminster/src/main.js` — map/teleport, traffic spawning/LOD, player movement/water, collision, streaming/LOD, `setNight`/`setRain`/weather.
- `westminster/src/city.js`, `citymap.js`, `menu.js` — Tube stations/journeys, map UI, phone/controls.
- `westminster/src/lod.js`, `detail.js`, `tileStore.js` — LOD swaps and streaming.
- `westminster/layers/tube_entrances.json` — station entrances and line memberships for Tube travel.
- `tools/smoke_test.mjs` — add regression coverage for teleporting, swimming, collision pinch points, and time/weather progression.
