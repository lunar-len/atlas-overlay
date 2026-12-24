# Third-Party Notices

Atlas Overlay bundles or depends on the following open-source projects. The
copyright lines below are reproduced verbatim from each upstream's authoritative
LICENSE file. Full license texts ship in `lib/` alongside the bundled code, as
required by BSD-3-Clause for binary redistribution.

---

## MapLibre GL JS

- Repository: <https://github.com/maplibre/maplibre-gl-js>
- License: BSD-3-Clause
- Bundled at: `lib/maplibre-gl/maplibre-gl.js`, `lib/maplibre-gl/maplibre-gl.css`
- Full license: [`lib/maplibre-gl/LICENSE.txt`](lib/maplibre-gl/LICENSE.txt)

> Copyright (c) 2023, MapLibre contributors
>
> All rights reserved.

---

## MapLibre GL JS 6.19.0

Online maps and the Golarion Map modules use the ES module and worker from the
same upstream project.
Release packages include its license in `lib/maplibre-6/LICENSE.txt`.
Preview builds without these modules can load the pinned distribution
from [npm](https://www.npmjs.com/package/maplibre-gl/v/6.19.0).

---

## PMTiles

- Repository: <https://github.com/protomaps/PMTiles>
- License: BSD-3-Clause (reference implementation)
- PMTiles specification itself is public domain / CC0 where applicable
- Bundled at: `lib/pmtiles/pmtiles-bundle.js`
- Full license: [`lib/pmtiles/LICENSE`](lib/pmtiles/LICENSE)

> Copyright 2021 Protomaps LLC

---

## Turf.js

- Repository: <https://github.com/Turfjs/turf>
- License: MIT
- Bundled at: `lib/turf/turf-bundle.js`
- Full license: [`lib/turf/LICENSE`](lib/turf/LICENSE)

> The MIT License (MIT)
>
> Copyright (c) 2017 TurfJS

---

## TweetNaCl.js

- Repository: <https://github.com/dchest/tweetnacl-js>
- License: The Unlicense (public domain)
- Bundled at: `lib/tweetnacl/tweetnacl-bundle.js`
- Full license: [`lib/tweetnacl/LICENSE`](lib/tweetnacl/LICENSE)

Encrypts the regions that are hidden from players.

---

## PathfinderWiki Mapping

- Repository: <https://github.com/pf-wikis/mapping>
- Live map: <https://map.pathfinderwiki.com>
- Map data and a portion of the rendering layer code are derived from this
  project. Bundled assets reside under `lib/pathfinder-wiki-maps/`.
  The included overview contains the original MVT tile payloads at zoom
  0 through 5 from the project's local Golarion snapshot.
- The separate Golarion Map modules contain copies of a current build of the live
  map under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
  The full map is unchanged. The standard map leaves out the two deepest zoom
  levels outside cities, the light map the four deepest. Their own `NOTICE.md` and
  `LICENSE.txt` have the details.
- The cartographic data is community-contributed under the terms described in
  the upstream repository.

---

## Pathfinder / Golarion Intellectual Property

> Atlas Overlay uses trademarks and/or copyrights owned by Paizo Inc., used
> under Paizo's Community Use Policy
> (<https://paizo.com/licenses/communityuse>). We are expressly prohibited
> from charging you to use or access this content. Atlas Overlay is not
> published, endorsed, or specifically approved by Paizo. For more
> information about Paizo Inc. and Paizo products, visit <https://paizo.com>.

Pathfinder, the Pathfinder logo, Golarion, and related place names and concepts
are trademarks of Paizo Inc.

---

## Foundry Virtual Tabletop

This is a Foundry VTT module and depends on the Foundry VTT runtime, which is
distributed under its own End User License Agreement. Foundry VTT is a trademark
of Foundry Gaming, LLC. See <https://foundryvtt.com/article/license/>.
