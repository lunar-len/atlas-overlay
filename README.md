# Atlas Overlay

An interactive 3D globe / 2D map overlay for **Foundry Virtual Tabletop v14**.
Drape a vector world map over any scene, drop persistent markers, draw measured
paths, and ping locations for the whole party to see.

The Golarion map works out of the box and comes in two sizes, see
[Map size](#map-size). Advanced users can stream the latest map from
PathfinderWiki instead, or supply their own file.

> **Updating from 0.2.x?** Back up your world first. The map is now a module of
> its own: accept it when Foundry offers it during the update.
>
> **Foundry 13:** Atlas Overlay 0.3.0 needs Foundry 14. Foundry 13 refuses the
> update and keeps 0.2.2, see [Foundry 13](#foundry-13).

---

## Features

- **3D globe / 2D mercator toggle** — switch projection from the toolbar.
- **Per-scene activation** — enable the overlay only on scenes you choose.
- **Custom markers** with FilePicker-selected images, per-marker text color,
  outline, toggleable labels. Drag to reposition (GM), double-click to open
  a linked Journal Entry.
- **Measured paths** — click to lay waypoints, double-click / Enter to finish,
  Escape / right-click to cancel. Edit line color, label color, halo, and
  show/hide name and distance independently.
- **Pings** — long-press the globe (500 ms) to ping for the entire table;
  Alt = alert ping, Shift = pull camera (GM).
- **Manager dialogs** — list, pan to, edit, or delete every marker / path
  on the current scene from a single GM-only panel. The panel stays open until
  you close it.
- **Wiki links** - Alt-click a location with a PathfinderWiki article to open
  it. The GM can set **Module Settings → Atlas Overlay → Wiki Link Access**
  to **GM only**, **Trusted Players and above** (default), or **All players**.
  The setting takes effect without a reload. The same article reuses its tab
  when the browser permits it. If the browser blocks the tab, Atlas shows a
  window with a link. The Foundry desktop app opens articles in your system
  browser. Custom tiles must link to HTTPS articles on
  pathfinderwiki.com under /wiki/.
- **Window management** - reopening a manager, draft, or editor brings the
  existing window to the front. Different items can be edited side by side.
  Changing scenes closes Atlas dialogs, so save edits before switching.
- **Scene token & note mirroring** — every token placed on the underlying
  Foundry scene, and each accessible journal pin (note), is automatically reflected
  as a marker on the globe and stays in sync with the source (create,
  move, update, delete). Clicking a mirrored note opens the linked Journal
  Entry if the user has at least Limited permission on it. Pins without a
  journal are visible to everyone.

---

## Installation

### Manifest URL (recommended)

1. On the setup screen of Foundry open **Add-on Modules → Install Module**, paste
   this address into **Manifest URL** and press **Install**:

   ```
   https://github.com/lunar-len/atlas-overlay/releases/latest/download/module.json
   ```

2. Foundry offers two more modules, **libWrapper** and **Atlas Overlay: Golarion
   Map**. Keep both ticked. The map is about 100 MB, so give it a few minutes.
3. Open your world and enable **Atlas Overlay** and **libWrapper** under
   **Manage Modules**. The map module works without being enabled.

No other setup is needed.

### Full map (optional)

The standard map has every place of the Wiki map. The two maps look the same until
you zoom in very close outside the marked districts and landmarks. There the
standard map draws slightly simpler lines and repeats fewer names of large
regions. If you want an exact copy of the Wiki map and have 715 MB to spare,
install the full map the same way, with this **Manifest URL**:

```
https://github.com/lunar-len/atlas-overlay/releases/download/map/atlas-overlay-map.json
```

Atlas uses the full map as soon as it is installed. There is nothing to set up,
and it does not have to be enabled. You can then uninstall **Atlas Overlay:
Golarion Map** to save space. Foundry may offer it again when Atlas Overlay is
updated: untick it there. To go back, install the standard map again and
uninstall the full one.

### Manual

1. Download `module.zip` from the
   [latest release](https://github.com/lunar-len/atlas-overlay/releases/latest)
   and extract it into `<FoundryUserData>/Data/modules/atlas-overlay/`.
2. Download one of the maps from the
   [map release](https://github.com/lunar-len/atlas-overlay/releases/tag/map).
   Extract `atlas-overlay-map-standard.zip` into
   `<FoundryUserData>/Data/modules/atlas-overlay-map-standard/`, or the full map
   `atlas-overlay-map.zip` into `<FoundryUserData>/Data/modules/atlas-overlay-map/`.
3. Install [libWrapper](https://foundryvtt.com/packages/lib-wrapper), restart
   Foundry and enable both modules in your world.

### Foundry 13

The last version for Foundry 13 is
[0.2.2](https://github.com/lunar-len/atlas-overlay/releases/tag/v.0.2.2). If it is
installed, it stays as it is. For a new installation, download `module.zip` from
that release and extract it into `<FoundryUserData>/Data/modules/atlas-overlay/`.
Do not use its `module.json` as the manifest URL, because it leads to the latest
version.

### Dependencies

- **[libWrapper](https://foundryvtt.com/packages/lib-wrapper)** (required) —
  Foundry will prompt you to install it on first activation.
- **Atlas Overlay: Golarion Map** (recommended) — the PathfinderWiki map. Its
  version is the date of the copy. Foundry offers it together with Atlas Overlay
  and also when you update from an older version: keep it ticked and choose the
  automatic installation. Without it, Atlas shows the included overview (zoom
  levels 0–5).
- **Atlas Overlay: Golarion Map (Full)** (optional) — replaces the standard map,
  see [Full map](#full-map-optional).

### Map size

| | Zoom levels | Download | On disk |
| --- | --- | --- | --- |
| Overview, included in Atlas Overlay | 0–5 | 10 MB with Atlas | 12 MB with Atlas |
| **Golarion Map** (standard) | 0–14, cities up to 16 | 101 MB | 220 MB |
| **Golarion Map (Full)** | 0–16 | 211 MB | 715 MB |
| For comparison: 0.2.2 with its map | 0–12 | 169 MB | 251 MB |

Both maps come from the same PathfinderWiki build and have the same 2,754 places,
names, icons and article links. The full map is so large because of its two
deepest levels: they take about 475 of the 715 MB, mostly for wilderness that
looks the same one level up. The standard map keeps them only around city
districts, landmarks and other small named areas, and enlarges level 14 elsewhere.

Allow for the download and the installed size together while Foundry installs a
map: about 330 MB for the standard one and 1 GB for the full one. The files are on
the server only: players load just the parts of the map they look at. The maps are
modules of their own, so updates of Atlas Overlay stay around 10 MB.

Some Foundry hosts limit the space for modules. The smallest plan of The Forge has
[500 MB of game data](https://forge-vtt.com/plans), so use the standard map there.
Atlas 0.3.0 has not been tested on The Forge yet: please report what you find.
If even the standard map is too much, skip the map module and use the overview.

---

## Getting Started

1. Enable the module in your world.
2. Open a scene's **Scene Configuration** dialog and tick **Enable Globe Map**
   under Basic settings.
3. Reload the canvas. A **Globe Map** group appears in the left toolbar.

### Toolbar

| Tool | Visibility | Action |
|---|---|---|
| Toggle 2D / 3D | All players | Switch between globe and mercator projection |
| Draw Path | GM | Enter path-drawing mode (icon swaps to a flag while drawing) |
| Manage Markers | GM | Open the markers manager dialog |
| Manage Paths | GM | Open the paths manager dialog |

### Interactions

| Input | Context | Effect |
|---|---|---|
| Left-click + drag | Empty space | Pan the globe |
| Long-press 500 ms | Empty space | Ping (broadcast to all players) |
| Long-press + Alt | Empty space | Alert ping |
| Long-press + Shift | Empty space | Pull camera (GM) |
| Alt + click | On a bundled PathfinderWiki POI | Open the article if allowed by Wiki Link Access |
| Right-click | Empty space (GM) | New marker dialog |
| Right-click | On a custom marker (GM) | Edit / Delete / Open Journal |
| Right-click | On a path (GM) | Edit Path / Delete |
| Right-click | On a mirrored token / note (GM) | Adjust globe icon & label scale |
| Double-click | Custom marker with Journal | Open the linked Journal Entry |
| Left-click | On a mirrored scene note | Open the linked Journal Entry (if permitted) |
| Left-click + drag | Custom marker (GM) | Move marker; release auto-saves. Suppressed when the marker is locked. |
| Escape / right-click | While drawing a path | Cancel without saving |
| Double-click / Enter | While drawing a path | Finish and save the path |

### Marker editor

- Label + show/hide label toggle
- **Render label only (hide icon)** — turn a marker into a text-only annotation
- **Lock position (prevent drag)** — guard against accidentally moving a placed marker
- Icon (FilePicker; auto-resizes any image to 48 px maximum dimension)
- Pin color, text color, outline/halo color
- **Icon scale / Label scale** — manual size, 1%–200% (default 100%)
- Journal Entry ID (optional)

> Saving a marker with both *Show label* off **and** *Render label only* on
> will make it invisible on the map. A confirmation dialog warns you before
> committing this combination.

Names of markers, tokens, pins and paths hide when they would overlap and
return as you zoom in, like the names on the map itself. A label-only marker
goes first.

Zoomed far out, all markers, tokens, pins and paths disappear, about where the
map stops showing cities: when the globe is less than 650 pixels wide or the
flat map less than 2,050. They return as you zoom in.

### Token & note markers

Tokens and journal pins mirrored from the scene shrink as the globe zooms out
so they don't clutter the map, capping at a fixed on-screen size when zoomed
in. **Right-click a mirrored token or note (GM)** to adjust its icon and label
scale individually; the values persist as document flags. Use *Reset* in that
dialog to return to the defaults.

Players see a token's name if its **Display Name** setting would let them reveal
it on the scene: always for *Hovered by Anyone* and *Always for Everyone*, only
to owners for the owner and control modes, never for *Never Displayed*. The GM
sees every name.

### Path editor

- Label + show/hide label toggle
- Line color, text color, outline/halo color
- Show/hide distance label

> Pin color and outline apply to the **default circle marker only**. Custom
> uploaded images render with their original colors.

---

## Map Tiles

Atlas picks the best installed map by itself: the full one, otherwise the standard
one, otherwise the included overview. None of them needs an Internet connection.
To use another source, choose
**Module Settings → Atlas Overlay → Map Source** for the world, save and reload
each client. **Current Map** in the same settings shows which map is drawn, its
size and the PathfinderWiki build. Each client handles outages independently, so a
player may see a different level of detail.

| Map Source | Behavior |
| --- | --- |
| Map on this server | Default. Uses **Map File**. The value `auto` stands for the installed Golarion map. A file that you choose there comes before it, and an empty field means the built-in overview. |
| PathfinderWiki via server proxy (advanced) | Always the latest Wiki map. Configure the reverse proxy first. The default **PathfinderWiki Proxy** path is `/atlas-map/` on the Foundry origin. |
| PathfinderWiki direct (advanced) | Requests map assets from the Wiki in each player's browser. Requires CORS and access to the Content-Range header. If blocked, use the proxy or local mode. |

The proxy is installed separately. See the [server examples and Russian setup guide](https://github.com/lunar-len/atlas-overlay/tree/main/server)
or the server ZIP for Nginx, Caddy and a Node.js connectivity check.

When opening a scene online, Atlas reads the current build ID and requests
the style, fonts, sprites, article links and PMTiles ranges for that build.
A browser cache of up to 48 MiB stores tile ranges by version. A failed
connection tries the map on this server, then the included Golarion
overview (detail levels 0–5). Finish drafts and close Atlas dialogs if the
overlay is waiting to switch. Reopen the scene to retry the primary source.

Your own **Map File** must be a single PMTiles v3 archive on a server that
supports HTTP range requests. An archive with MVT tiles is drawn with the
bundled Golarion layers. An archive with MLT tiles, the current format of the
Wiki, needs its `style.json`, `sprites`, `fonts` and `extra` in the same folder.
Keep your files outside the module folders, because updates replace them.

**Updating from 0.2.x:** the map moved from the module into the Golarion Map
module, and the update removes the old copy. Accept the module that Foundry
offers during the update. It does not have to be enabled in the world. Worlds
with their own map file keep it. The standard and the full map change only with
updates of their modules, the overview with updates of Atlas Overlay.

### Development checks

With Node.js 22 or newer and Python 3.10+ run `npm test`. For a browser check, run
`python tests/preview.py` and open the printed URL. Add `?source=proxy`
to simulate a missing relay or `?source=direct&full` to try the Wiki with
a full local fallback at the legacy path. Run `python tests/fixture.py`
and use `?source=proxy&fixture` for the split MLT example. The preview uses a simulated
Foundry scene. In Foundry itself, verify as GM and player in separate
sessions, change Wiki Link Access, revoke journal access, create markers,
edit a path, switch projections and reload the scene. Check **Current Map** in
the settings and confirm that edits persist across a source change.

Run `node build/vendor-maplibre.mjs` then `python build/package.py --require-renderer`
to build the two release ZIPs. The vendoring step verifies the pinned npm
package. Without it, `python build/package.py` creates a preview that can
fetch the integrity-checked MapLibre 6 package from registry.npmjs.org
on first online use in a secure context (HTTPS or localhost). Restrictive
content policies may block this. Both Golarion Map modules need MapLibre 6 too.
The overview and MVT maps use the included MapLibre 5.
To build the two map modules, run `node build/full-map.mjs`, then
`node build/standard-map.mjs`, then `python build/package.py --map`. The first
step downloads the current Wiki build (about 710 MB) into `dist/map`, continues
an interrupted download and unpacks every tile once to check it. Do not run it
more often than you need a new map: the Wiki is run by volunteers. The second
step makes the standard map from it in `dist/map-standard`.
Use `node build/overview.mjs path/to/golarion.pmtiles` to rebuild the
overview from a compatible single-file MVT snapshot.

---

## Acknowledgments

- The [PathfinderWiki mapping project](https://github.com/pf-wikis/mapping) and
  its contributors for the map of Golarion and the rendering layer definitions.
  You can browse the [original map](https://map.pathfinderwiki.com) online. The
  project does not endorse this module.
- [Ikaguia/fvtt-globe-map](https://github.com/Ikaguia/fvtt-globe-map) — the
  original Foundry-VTT-on-a-globe concept that inspired this module.
- [MapLibre](https://maplibre.org),
  [Protomaps PMTiles](https://protomaps.com), and
  [Turf.js](https://turfjs.org) for the rendering and geo stack.
- Paizo Inc. for the Pathfinder setting, used here under the
  [Community Use Policy](https://paizo.com/licenses/communityuse).

### Note on AI assistance

Substantial portions of this module were drafted with the help of an
AI coding assistant.

---

## License

Source code: **MIT** — see [LICENSE](./LICENSE).

Third-party libraries retain their own licenses; see
[NOTICE.md](./NOTICE.md) for the full list. The separate Golarion Map module is
licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)
like the PathfinderWiki map it contains: share it free of charge, with credit and
under the same license.

Atlas Overlay uses trademarks and/or copyrights owned by Paizo Inc., used under
Paizo's Community Use Policy
([paizo.com/licenses/communityuse](https://paizo.com/licenses/communityuse)). We
are expressly prohibited from charging you to use or access this content. Atlas
Overlay is not published, endorsed, or specifically approved by Paizo. For more
information about Paizo Inc. and Paizo products, visit
[paizo.com](https://paizo.com).
