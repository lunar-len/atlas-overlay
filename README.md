# Atlas Overlay

An interactive 3D globe / 2D map overlay for **Foundry Virtual Tabletop v14**.
Drape a vector world map over any scene, drop persistent markers, draw measured
paths and regions, and ping locations for the whole party to see.

The Golarion map works out of the box and comes in three sizes, see
[Choosing a map](#choosing-a-map). Advanced users can stream the latest map from
PathfinderWiki instead, or supply their own file.

> **Updating from 0.2.x?** Back up your world first. The map is now a module of
> its own: accept it when Foundry offers it during the update.
>
> **Foundry 13:** Atlas Overlay 0.3 needs Foundry 14. Foundry 13 refuses the
> update and keeps 0.2.2, see [Foundry 13](#foundry-13).

---

## Features

- **3D globe / 2D mercator toggle** — switch projection from the toolbar. On a
  small globe one name, Golarion, replaces the names on the map, which would
  cover it.
- **Per-scene activation** — enable the overlay only on scenes you choose.
- **Custom markers** with FilePicker-selected images, per-marker text color,
  outline, toggleable labels. Drag to reposition (GM), double-click to open
  a linked Journal Entry.
- **Measured paths** — click to lay waypoints, double-click / Enter to finish,
  Escape / right-click to cancel. Edit line color, label color, halo, and
  show/hide name and distance independently. **Module Settings → Atlas Overlay →
  Distance Units** shows lengths in kilometers (default) or miles for the world.
- **Regions** — circles and polygons for realms, zones and areas of effect, with
  a fill, a border, a name and a linked Journal Entry. A circle keeps its radius
  in kilometers or miles at every zoom level, on the globe and on the flat map.
- **Hide from players** — regions, markers and paths can be
  [hidden](#hidden-regions-markers-and-paths). Players receive only encrypted data.
- **What to Show on My Screen** — every user, players too, can switch off
  [regions, markers, paths, tokens or notes](#what-to-show-on-my-screen) for themselves.
- **Pings** — long-press the globe (500 ms) to ping for the entire table;
  Alt = alert ping, Shift = pull camera (GM).
- **Manager dialogs** — list, pan to, edit, or delete every marker / path / region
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
  Entry if the user has at least Limited permission on it. A pin
  without a journal is visible to players only if a player placed it, as in Foundry.
- **English and Russian interface** — follows the language of Foundry. The names
  on the map are English, except for the one on a small globe.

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
   If you want the light or the full map instead, untick the map here and see
   [Choosing a map](#choosing-a-map).
3. Open your world and enable **Atlas Overlay** and **libWrapper** under
   **Manage Modules**. The map module works without being enabled.

No other setup is needed.

### Choosing a map

You need one map. Atlas uses the one that is installed, without any setup, and it
does not have to be enabled in the world.

| Map | What you get | Zoom levels | Download | On disk |
| --- | --- | --- | --- | --- |
| Overview, included in Atlas | All of Golarion with its nations and most cities, as of May 2026. About a thousand smaller places are missing, and coastlines and cities turn into rough shapes when you zoom in. | 0–5 | 10 MB with Atlas | 12 MB with Atlas |
| **Light** | The current map with every place and detailed cities. Between the cities the lines are simpler, and names of forests and mountains repeat less often. | 0–12, cities up to 16 | 63 MB | 93 MB |
| **Standard** (recommended) | The same, but it differs from the full map only when you zoom in very close outside the cities. | 0–14, cities up to 16 | 101 MB | 220 MB |
| **Full** | An exact copy of the PathfinderWiki map with every detail everywhere. | 0–16 | 211 MB | 715 MB |

Foundry offers the standard map together with Atlas. Install another one like any
module, with its address in **Manifest URL**:

- Light:
  `https://github.com/lunar-len/atlas-overlay/releases/download/map/atlas-overlay-map-light.json`
- Standard:
  `https://github.com/lunar-len/atlas-overlay/releases/download/map/atlas-overlay-map-standard.json`
- Full:
  `https://github.com/lunar-len/atlas-overlay/releases/download/map/atlas-overlay-map.json`

The settings of Atlas have buttons that copy these addresses. When you change to
another map, uninstall the old one to save space. Foundry may offer the standard
map again when Atlas Overlay is updated: untick it there if you use another one.
If several maps are installed, Atlas takes the most detailed one. To use another,
choose it in the list, see [Map settings](#map-settings).

### Manual

1. Download `module.zip` from the
   [latest release](https://github.com/lunar-len/atlas-overlay/releases/latest)
   and extract it into `<FoundryUserData>/Data/modules/atlas-overlay/`.
2. Download one of the maps from the
   [map release](https://github.com/lunar-len/atlas-overlay/releases/tag/map) and
   extract it into a folder of the same name in `<FoundryUserData>/Data/modules/`:
   `atlas-overlay-map-standard.zip` into `atlas-overlay-map-standard/`,
   `atlas-overlay-map-light.zip` into `atlas-overlay-map-light/`, or the full map
   `atlas-overlay-map.zip` into `atlas-overlay-map/`.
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
- **Atlas Overlay: Golarion Map (Light)** or **(Full)** (optional) — a smaller or
  larger map instead of the standard one, see [Choosing a map](#choosing-a-map).

### Map size

The light, the standard and the full map come from the same PathfinderWiki build
and have the same 2,754 places, names, icons and article links. The full map is so
large because of its deepest levels: the last two take about 475 of the 715 MB,
mostly for wilderness that looks the same one level up. The smaller maps keep these
levels only around city districts, landmarks and other small named areas, and
enlarge the last common level elsewhere: 14 in the standard map, 12 in the light
one. For comparison, 0.2.2 with its map (levels 0–12) took 169 MB to download and
251 MB on disk.

Allow for the download and the installed size together while Foundry installs a
map: about 160 MB for the light one, 330 MB for the standard one and 1 GB for the
full one. The files are on the server only: players load just the parts of the map
they look at. The maps are modules of their own, so updates of Atlas Overlay stay
around 10 MB.

Some Foundry hosts limit the space for modules. The smallest plan of The Forge has
[500 MB of game data](https://forge-vtt.com/plans), so use the light or the standard
map there. Atlas has not been tested on The Forge yet: please report what you find.
If even the light map is too much, skip the map modules and use the overview.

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
| Draw Circle | GM | Click the center, then click again at the radius you want |
| Draw Polygon | GM | Click the corners (icon swaps to a flag while drawing) |
| Manage Regions | GM | Open the regions manager dialog |
| What to Show on My Screen | All players | Choose [what you see](#what-to-show-on-my-screen). The button is lit while something is switched off |

You draw one thing at a time: choosing another drawing tool finishes a path or a
polygon and cancels a circle.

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
| Right-click | In a region (GM) | Edit Region / Create Marker Here, and Open Journal if one is linked |
| Right-click | In a region with a Journal (players) | Open Journal, if permitted |
| Right-click | On a mirrored token / note (GM) | Adjust globe icon & label scale |
| Double-click | Custom marker or name of a region with Journal | Open the linked Journal Entry |
| Left-click | On a mirrored scene note | Open the linked Journal Entry (if permitted) |
| Left-click + drag | Custom marker (GM) | Move marker; release auto-saves. Suppressed when the marker is locked. |
| Left-click + drag | Name of a region (GM) | Move the region; release auto-saves. Suppressed when the region is locked. |
| Escape / right-click | While drawing | Cancel without saving |
| Double-click / Enter | While drawing a path | Finish it and open its window |
| Double-click / Enter / click on the first corner | While drawing a polygon | Finish it and open its window |
| Second click / Enter | While drawing a circle | Finish it and open its window |

### Marker editor

- Label + show/hide label toggle
- **Render label only (hide icon)** — turn a marker into a text-only annotation
- **Lock position (prevent drag)** — guard against accidentally moving a placed marker
- **Hide from players**, [see below](#hidden-regions-markers-and-paths)
- Icon (FilePicker; auto-resizes any image to 48 px maximum dimension)
- Pin color, text color, outline/halo color
- **Icon scale / Label scale** — manual size, 1%–200% (default 100%)
- Journal entry (optional), chosen from a list grouped by folder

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
- **Hide from players**, [see below](#hidden-regions-markers-and-paths)

A new path is saved only when you press **Create**. Until then its line stays on your
own map.

> Pin color and outline apply to the **default circle marker only**. Custom
> uploaded images render with their original colors.

### Region editor

- Name + show/hide name toggle
- Radius of a circle, in the unit of **Distance Units**
- Colors of the fill, the border, the name and its outline
- Fill opacity, border width (0–12 pixels, 0 draws no border), solid or dashed border
- **Lock position** — the GM cannot drag the region by its name
- **Hide from players**, [see below](#hidden-regions-markers-and-paths)
- Journal entry (optional), chosen from a list grouped by folder

A new region is saved only when you press **Create**. Until then the map shows how
it will look. Smaller regions are drawn over larger ones. If several overlap, the
right-click menu lists all of them by name. The map ends at about 85° north and south:
Atlas does not save a region that would lie completely beyond that.

### Hidden regions, markers and paths

Foundry sends everything that is saved in a scene to every player, so an object that
is merely not drawn could still be found. Atlas encrypts hidden objects instead.
Tick **Hide from players** in the editor, or use the eye button in the lists
(**Manage Regions**, **Manage Markers**, **Manage Paths**) to hide an object or to show
it during the game. The GM sees hidden objects paler and with a note under the name.

Atlas creates the key when you first hide something and keeps it in the folder of the
world, where players cannot list it. A backup of the world includes the key. There is
one key for all kinds. **Key…** in any of the three lists copies it and adds another:

- To use a scene with hidden objects in another world, copy the key in the old world
  and add it in the new one.
- Without the key, hidden objects cannot be restored. Keep a copy in a safe place.
- Anyone who has the key can read the hidden objects. Do not send it to players.

Players can still find out how many hidden regions, markers and paths a scene has and
when they were changed. An object that was visible before may be remembered. Hiding it
does **not** hide the text of its Journal Entry: Foundry sends every entry to all
players, even those they are not allowed to open. The picture of a marker also stays in
the files of the server, where a player who knows its address can open it.

Tokens and notes have no such switch, because Foundry has its own. Atlas does not draw a
token for players while it is hidden on the scene, or a note they may not see.

### What to Show on My Screen

The last button of the toolbar opens a window with a switch for regions, markers,
paths, tokens and notes. It changes only your own screen and stays as you left it in
this browser, for all scenes and worlds of this Foundry. It never shows players what the
GM has hidden. Creating an object, or finding one with the crosshairs button in a list,
switches its kind on again.

---

## Map settings

The GM chooses the map of the world in **Module Settings → Atlas Overlay →
Golarion Map**. After **Save** every client changes to it at once and stays in the
same place. If somebody is drawing or has an Atlas window open, the map
changes when they finish. **Current Map** below the list shows what is drawn now
and from which PathfinderWiki build. Each client handles outages independently, so
a player may see a different level of detail.

The authors and the license of the map are named in the settings window: for the
GM under **Current Map**, for players under **Map Authors**.

| Golarion Map | Behavior |
| --- | --- |
| Automatic (recommended) | Default. The installed map, and the most detailed one if there are several: full, standard, light. Without any of them, the included overview. |
| Full, Standard, Light | This map, if it is installed. If you remove it later, Atlas takes another installed one. |
| Offline overview | The rough map that comes with Atlas. |
| Own map file | A PMTiles file of your own. Choose it in **Map File**, which appears below. |
| PathfinderWiki via server proxy (advanced) | Always the latest Wiki map. Configure the reverse proxy first. The default **PathfinderWiki Proxy** path is `/atlas-map/` on the Foundry origin. |
| PathfinderWiki direct (advanced) | Requests map assets from the Wiki in each player's browser. Requires CORS and access to the Content-Range header. If blocked, use the proxy or an installed map. |

All but the last two work without an Internet connection.

The proxy is installed separately. See the [server examples and Russian setup guide](https://github.com/lunar-len/atlas-overlay/tree/main/server)
or the server ZIP for Nginx, Caddy and a Node.js connectivity check.

When opening a scene online, Atlas reads the current build ID and requests
the style, fonts, sprites, article links and PMTiles ranges for that build.
A browser cache of up to 48 MiB stores tile ranges by version. A failed
connection tries the maps on this server, then the included Golarion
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
with their own map file keep it. The maps change only with updates of their
modules, the overview with updates of Atlas Overlay.

### Development checks

With Node.js 22 or newer and Python 3.10+ run `npm test`. For a browser check, run
`python tests/preview.py` and open the printed URL. Add `?source=proxy`
to simulate a missing relay or `?source=direct&full` to try the Wiki with
a full local fallback at the legacy path. `?map=light`, `standard` or `full` draws
that map from `dist/`, `&at=0.5,30,0` opens it at a zoom, latitude and longitude,
and `&lang=ru&units=mi` changes the language and the units. Run `python tests/fixture.py`
and use `?source=proxy&fixture` for the split MLT example. The preview uses a simulated
Foundry scene. In Foundry itself, verify as GM and player in separate
sessions, change Wiki Link Access, revoke journal access, create markers,
edit a path, draw a path and a region, hide and show one object of each kind, switch
kinds off as GM and as player, switch projections and reload the scene. Check **Current Map** in
the settings and confirm that edits persist across a source change.

Run `node build/vendor-maplibre.mjs` then `python build/package.py --require-renderer`
to build the two release ZIPs. The vendoring step verifies the pinned npm
package. Without it, `python build/package.py` creates a preview that can
fetch the integrity-checked MapLibre 6 package from registry.npmjs.org
on first online use in a secure context (HTTPS or localhost). Restrictive
content policies may block this. The Golarion Map modules need MapLibre 6 too.
The overview and MVT maps use the included MapLibre 5.
To build the map modules, run `node build/full-map.mjs`, then
`node build/smaller-map.mjs standard` and `node build/smaller-map.mjs light`, then
`python build/package.py --map`. The first step downloads the current Wiki build (about 710 MB) into `dist/map`, continues
an interrupted download and unpacks every tile once to check it. Do not run it
more often than you need a new map: the Wiki is run by volunteers. The next two
steps make the smaller maps from it in `dist/map-standard` and `dist/map-light`.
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
