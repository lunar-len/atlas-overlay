# Changelog

All notable changes to Atlas Overlay are documented here.

## 0.4.0

- Added regions: circles with a radius in kilometers or miles, and polygons. Each has
  a fill, a border, a name and an optional journal entry. New tools draw and list
  them, a right click in a region edits it or creates a marker there.
- Regions, markers and paths can be hidden from players, in their editors or with one
  click in the lists. The scene then contains only encrypted data, and the key stays in
  the folder of the world. See **Hidden regions, markers and paths** in the README.
- New button **What to Show on My Screen**: every user, players too, can switch off
  regions, markers, paths, tokens or notes for themselves.
- A finished path opens a window with its name, colors and **Hide from players**. It is
  saved when you press **Create**.
- Players no longer see pins without a journal that the GM placed. Foundry does not show
  them to players either.
- Journal entries are chosen from a list grouped by folder instead of typing an ID,
  for regions and for markers.
- Fixed: while a path is drawn, the tool now shows **Finish Path**, and Escape cancels
  only the drawing and no longer closes other windows or opens the menu of Foundry.
- Fixed: the buttons in the lists of markers and paths are in one row again.
- Fixed: when two GMs change markers or paths at the same moment, one change no longer
  undoes the other.
- Fixed: tokens and notes with an SVG picture have their icon on the globe. Foundry uses
  SVG for notes by default, and only their names were shown. White icons have a dark
  edge, so that they can be seen on light land.
- Fixed: a long press pings again while a marker is on the screen. Only on the marker
  itself, or on the name of a region that the GM can drag, it does not.

## 0.3.1

- One list, **Golarion Map**, replaces the settings Map Source and Map File. By
  default Atlas uses the installed map and asks nothing. If several are installed,
  choose one in the list. Each map has a short description, and maps that are not
  installed have a button that copies their manifest URL. Saved settings and your
  own map files keep working.
- Another map is drawn for everybody as soon as the GM saves the settings, without
  a reload and in the same place. Unsaved work in Atlas windows is not lost: the
  map changes after they are closed.
- If the module of the chosen map was removed, Atlas uses another installed map
  instead of reporting an error.
- Added a smaller map, **Atlas Overlay: Golarion Map (Light)**: 63 MB to download
  and 93 MB on disk instead of 101 MB and 220 MB. It has every place and name of
  the other maps and street level detail in the cities, but simpler lines between
  them. Its manifest URL is in the settings and in the README.
- A small globe shows one name, Golarion, instead of the names on the map, which
  covered the planet when you zoomed far out.
- The scene no longer shows the credits of the map in its corner, where the
  interface of Foundry covered them. The GM finds them in the module settings under
  **Current Map** as before, players under the new entry **Map Authors**.
- Added the world setting **Distance Units**: path lengths in kilometers and meters
  (default) or in miles and feet. Saved paths do not change.
- Added a Russian interface. The names on the map stay English, except for the one on
  a small globe.

## 0.3.0

- Requires Foundry 14. Foundry 13 refuses this update and keeps 0.2.2, the last
  version for it.
- Added world settings for PathfinderWiki via a reverse proxy, direct access
  and local Golarion maps. Reads versioned split MLT archives on demand.
- Added a browser cache and a fallback to a local map and a bundled zoom 0–5
  overview. Saved scene data remains in place.
- The module settings show the **Current Map**: its source and size, the
  PathfinderWiki build and the credits.
- The Golarion map needs no setup. It moved into a separate data module, **Atlas
  Overlay: Golarion Map**, which Foundry offers during installation and updates.
  Updates of Atlas itself no longer repeat it.
- The map is the PathfinderWiki map from December 2026 instead of May 2026. It has
  2,754 places instead of 2,004 and district borders. It reaches zoom level 14
  everywhere and 16 in cities instead of 12, and still takes less space: 101 MB to
  download and 220 MB on disk instead of 169 MB and 251 MB.
- Added an optional second module, **Atlas Overlay: Golarion Map (Full)**, with
  zoom levels 0–16 everywhere: 211 MB to download and 715 MB on disk. It is not
  offered by Foundry, the README has its manifest URL.
- Atlas uses the best installed map: the full one, otherwise the standard one,
  otherwise the included overview. A file chosen in **Map File** comes first.
- The PathfinderWiki proxy is optional and meant for advanced users. Added Nginx
  and Caddy examples and a connectivity check in the server package. The examples
  also let a Foundry on the GM's own computer read the map through the server.

### Fixed

- Scene pins without a linked journal are visible to players again.
- Token names on the map follow the token's **Display Name** setting. Players
  see a name only if they could reveal it on the scene. The GM sees all names.
- A map opened in a background tab no longer times out and disappears. The
  loading countdown starts when the tab becomes visible.
- Tokens created, moved or deleted on another scene no longer appear on the
  open map or change its tokens.
- The map no longer disappears or drops to the overview when you switch scenes
  without reloading the page. Chrome and Edge on Windows could refuse to read a
  cached map file again. Atlas now skips that cache there, repeats a lost request
  once and can load the overview as a whole file.
- Offline map labels use the bundled font again, also when Foundry runs under a
  route prefix.
- Labels without a rotation angle no longer log "Expected value to be of type
  number, but found null instead".
- Worlds updated from 0.2.x no longer point at the map file that the update
  removed. They use the new map modules, and the GM is told how to install one if
  both are missing.
- Alt-click opens PathfinderWiki from the Foundry desktop app again. The article
  opens in the system browser. If a browser blocks the new tab, Atlas shows a
  window with an ordinary link instead of an error.
- The marker and path managers stay open after you pan to, edit or delete an
  item. If a manager covers the middle of the map, the item is centered beside it.
- Alt-click opens the right article when its name contains an apostrophe.
- Names of markers, pins, tokens and paths no longer pile up when zoomed out.
  Like the names on the map itself, they hide when there is no room and return
  as you zoom in.
- Markers, pins, tokens and paths disappear when you zoom far out, instead of
  covering the small planet, and return as you zoom in.

### Included from 0.2.3 (unreleased)

- Added a world setting for PathfinderWiki links. Trusted Players and above
  retain access by default. A single Alt-click selects at most one article.
- Migrated Atlas dialogs to DialogV2. Reopening an editor preserves its draft.
  Managers update in place. Switching scenes closes their dialogs.
- Marker and path editors merge changed fields into the latest scene flags.
  Deleted records stay deleted and local updates are queued per collection.
- Checked journal entry and page access before drawing notes and their labels.
  Permission changes refresh the overlay. Custom marker links respect journal access.
- Kept the existing MVT map format and scene data. No migration is required.

## 0.2.2

- Split custom marker icons into raster and SDF layers and aligned hit testing
  with their display order.

## 0.2.1

Bug-fix and reliability release.

### Fixed
- **Map tiles failures are now surfaced** with a one-time warning notification
  instead of a silent blank globe, covering incompatible, missing, or
  unreachable PMTiles sources (HTTP errors, decode errors, etc.).
- **Duplicate "Enable Globe Map" checkbox** no longer appears in Scene
  Configuration when the sheet re-renders.
- Quick custom-marker drags are no longer dropped (the new mousemove
  throttling now flushes the pending move before a drag release).
- Hardened scene teardown so it can't throw on an already-released map.

### Performance
- Globe hover/drag feature queries are coalesced to one per animation frame,
  reducing work on complex maps with many features.

### Internal / release pipeline
- The release workflow now validates the bundled tileset (PMTiles magic,
  version, MVT tile type, and size) and fails the build on an incompatible or
  truncated download — preventing a broken map from shipping. The tileset
  source URL is also pinnable via a repository variable.
- Centralized the module id, deduplicated dialog helpers, decoupled the ping
  marker from internals, and sanitized colors used in manager dialogs.

### Known issues
- Long-pressing to ping while fully zoomed out on the globe may not register;
  zooming in first works. Under investigation.

## 0.2.0

Feature release.

### Added
- **Text-only labels** — render a marker as a pure text annotation (hide icon).
- **Lock position** toggle to prevent accidentally dragging a placed marker.
- **Manual scale** for marker/label and token/note size (1%–200%), with a
  slider + percent input.
- **Zoom-scaled token & note markers** — icons and labels shrink when zoomed
  out so the map stays uncluttered.

### Fixed
- Live sync: players now see markers and paths the GM adds without switching
  scenes and back.
- Token icons/labels no longer disappear on some tilesets (invalid MapLibre
  size expression).
- Custom marker icons load correctly when hosted on The Forge (absolute CDN
  URLs are no longer host-prefixed).
- Right-clicking a marker/path that overlaps a token reaches the correct
  edit/delete menu.
