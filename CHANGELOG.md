# Changelog

All notable changes to Atlas Overlay are documented here.

## 0.3.0

- Requires Foundry 14. Foundry 13 refuses this update and keeps 0.2.2, the last
  version for it.
- Added world settings for PathfinderWiki via a reverse proxy, direct access
  and local Golarion maps. Reads versioned split MLT archives on demand.
- Added a browser cache, source status and fallback to a local map
  and a bundled zoom 0–5 overview. Saved scene data remains in place.
- The full Golarion map is the default and needs no setup. It moved into a
  separate data module, **Atlas Overlay: Golarion Map**, which Foundry offers
  during installation and updates. Updates of Atlas itself no longer repeat it.
- The map in that module is a complete copy of the current PathfinderWiki map
  from December 2026 instead of May 2026. It has 2,754 places instead of 2,004,
  district borders and zoom levels up to 16 instead of 12.
- The map is larger: 211 MB to download and 715 MB on disk. Version 0.2.2 with
  its map took 169 MB and 251 MB. The new zoom levels 13–16, the close-up views
  of cities, take about 600 MB of that. Levels 0–12 became smaller.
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
  removed. They use the new map module, and the GM is told how to install it if
  it is missing.
- Alt-click opens PathfinderWiki from the Foundry desktop app again. The article
  opens in the system browser. If a browser blocks the new tab, Atlas shows a
  window with an ordinary link instead of an error.
- The marker and path managers stay open after you pan to, edit or delete an
  item. If a manager covers the middle of the map, the item is centered beside it.
- Alt-click opens the right article when its name contains an apostrophe.
- Names of markers, pins, tokens and paths no longer pile up when zoomed out.
  Like the names on the map itself, they hide when there is no room and return
  as you zoom in. Icons and lines stay visible.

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
