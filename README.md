# Grand Theft London

An open-world driving and walking game set in central London, running in the browser. A hobby project, not for sale.

## Controls

| Key | Action |
| --- | --- |
| WASD or arrows, mouse | Move, drive and look |
| E | Get in or out of cars, use doors and the Tube |
| Click or F | Attack |
| 1, 2, 3 | Fists, cricket bat, pistol |
| M | Map: drag, zoom, click to set a waypoint |
| P | Phone: jobs, taxi, car drop-off |
| Space | Handbrake or jump |
| U | Sound |

## Build

    npm i three@0.179.0 n8ao@2.0.1 postprocessing@6.37.0 esbuild@0.24.0
    node tools/build_game.mjs node_modules westminster

## Credits and licences

| What | Source | Licence |
| --- | --- | --- |
| Streets, buildings, water, names | © OpenStreetMap contributors | [ODbL](https://opendatacommons.org/licenses/odbl/); the map files here are derived from it and shared under the same licence |
| Ground and building heights, trees | Environment Agency LiDAR. Contains public sector information | [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/) |
| Tree species and extra trees | London Public Realm Trees, Greater London Authority / GiGL | [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/) |
| Surface textures | [Poly Haven](https://polyhaven.com) | CC0, see `westminster/surfaces/CREDITS.txt` |
| Leaf photos | [ambientCG](https://ambientcg.com) (cut out and recoloured) | CC0 |
| People | Microsoft Rocketbox avatars, © 2020 Microsoft (converted) | MIT, see `westminster/people/LICENSE.txt` |
| Cars | "[Generic passenger car pack](https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5)" by Comrade1280 (modified) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), see `westminster/vehicles/` |
| Bus | "[London Bus 3D](https://github.com/vasyl-pavlyuchok/london-bus-3d)" by Vasyl Pavlyuchok (modified) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Rendering libraries | three.js, N8AO, postprocessing | see `licences/` |

Sky photos: Poly Haven (CC0): kloofendal_48d_partly_cloudy_puresky, overcast_soil_puresky, qwantani_night_puresky.
