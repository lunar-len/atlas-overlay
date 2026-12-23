# Golarion map: sources and license

This module contains a copy of the [interactive map of Golarion](https://map.pathfinderwiki.com)
by the PathfinderWiki mapping project and its contributors.

- Source: <https://github.com/pf-wikis/mapping>
- License: [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-nc-sa/4.0/)
  (CC BY-NC-SA 4.0). The full text is in `LICENSE.txt`. You may share this copy
  free of charge, under the same license and with this notice.
- Changes: the map archive is joined into one file. Its data, the style, the
  icons, the article links and the list of names (`search.json`) are the files of
  the Wiki build named in `module.json`. The fonts include only the characters
  that Atlas Overlay needs.
- Changes in the standard map (`atlas-overlay-map-standard`) only: the tiles of
  zoom levels 15 and 16 are left out, except around city districts, landmarks and
  other small named areas. The remaining tiles are unchanged. The full map
  (`atlas-overlay-map`) keeps all tiles.
- Changes in the light map (`atlas-overlay-map-light`) only: the tiles of zoom
  levels 13 to 16 are left out, except around the same areas and a few places
  whose names appear nowhere else. The remaining tiles are unchanged.

The mapping project builds on GIS data first compiled by
[John Mechalas](https://www.dungeonetics.com/golarion-geography/index.html) and
on contributions to it by Oznogon, who made the first interactive map from that
data. More names are in the project's
[acknowledgments](https://github.com/pf-wikis/mapping#acknowledgments).

The labels use [Noto Sans](https://notofonts.github.io) under the
[SIL Open Font License 1.1](https://openfontlicense.org).

This module uses trademarks and/or copyrights owned by Paizo Inc., used under
Paizo's Community Use Policy (<https://paizo.com/licenses/communityuse>). We are
expressly prohibited from charging you to use or access this content. This
module is not published, endorsed, or specifically approved by Paizo. For more
information about Paizo Inc. and Paizo products, visit <https://paizo.com>.
The PathfinderWiki mapping project does not endorse this module either.
