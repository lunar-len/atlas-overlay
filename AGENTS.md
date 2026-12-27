# Atlas Overlay: instructions for AI agents

Foundry VTT module (id `atlas-overlay`, Foundry 14) that draws a MapLibre globe or 2D map over a scene, with markers, paths, pings and PathfinderWiki links. `README.md` describes the features and has the user-facing reference.

In the maintainer's local copy, read `../../../HANDOFF.md` for work in progress and `../ROADMAP.md` for the plan. Talk to the maintainer in Russian. Write code, comments, commits and docs in this repository in English, except `server/README.md`, which is in Russian.

## Commands

| Command | Notes |
|---|---|
| `npm test` | Required before every commit. Node 22. Needs no `npm install` |
| `python tests/preview.py` | Serves a browser preview with a simulated scene. The README lists the source and fixture options |
| `python build/package.py` | Builds the ZIPs in `dist/` and overwrites those with the same version. `--map` adds the three map modules from `dist/map-standard/`, `dist/map-light/` and `dist/map/`, `--map light` only that one |
| `node build/check-release.mjs <tag> [--attached \| --latest]` | Follows the links that Foundry uses to install the published modules |
| `node build/full-map.mjs` | Copies the current Wiki map (710 MB) into `dist/map/` and checks every tile. Run it only for a new map, not as a test |
| `node build/smaller-map.mjs <standard \| light>` | Makes a smaller map in `dist/map-standard/` or `dist/map-light/` from `dist/map/`. Takes up to five minutes and downloads nothing |
| `node build/vendor-maplibre.mjs` | Downloads MapLibre 6 into `lib/maplibre-6/`, which is not in git |
| `node --check <file>` | Syntax check. There is no linter or bundler |
| `npm ci` | Only for updating vendored libraries. Its `postinstall` rewrites files in `lib/`, so check `git status lib/` afterwards |

Do not run `npm run link`. It is interactive and can delete an existing `modules/atlas-overlay` folder in the Foundry data directory. The maintainer runs it.

## Layout

The browser loads `scripts/` as native ES modules, so relative imports need the `.js` extension and edits need no build.

There are two renderers. MapLibre 5 in `lib/maplibre-gl` is a global script and draws MVT maps, such as the bundled overview. MapLibre 6 is an ES module and draws MLT maps: the Golarion Map modules and the online sources. Without `lib/maplibre-6`, the module downloads it from npm on first use and verifies its hash.

| Path | Role |
|---|---|
| `scripts/module.js` | Entry point: settings, scene controls, `canvasReady` and `canvasTearDown` |
| `scripts/map.js` | `MapSession`: one map per open scene, with fallback from one source to the next |
| `scripts/map-info.js` | The **Current Map** row in the module settings |
| `scripts/map-picker.js` | The **Golarion Map** list in the module settings. It fills in the fields of `mapSource` and `mapLocalFile` and hides them |
| `scripts/planet-label.js` | The single name over a small globe |
| `scripts/tiles/` | Map sources, split MLT archives, browser cache, MapLibre 6 loader |
| `scripts/markers-on-globe.js` | `MapMarkers`: owns the markers, dispatches map events, converts coordinates |
| `scripts/markers/` | One class per kind of object. `marker.js` is the base class, `item.js` the base for tokens and notes |
| `scripts/regions/` | `geometry.js`: circles and polygons on the planet |
| `scripts/constants.js` | `SHOWN`: the kinds of objects and their client settings. `STORED`: the kinds that Atlas saves and their scene flags |
| `scripts/store.js` | `RecordStore`: reads and writes regions, markers and paths, open or hidden |
| `scripts/secrets.js` | `vault`: the key of the world and the encryption of what players must not read |
| `scripts/hiding.js` | Interface for hidden objects: the checkbox, the eye button, the window of the key |
| `scripts/visibility.js` | The window in which every user chooses what to see on their own screen |
| `scripts/dialogs.js` | `SceneDialogs`: one window per key, closed with the scene |
| `scripts/utils.js` | Escaping, colors, scale fields, context menu, journal access |
| `lib/` | Vendored or generated code. Do not edit by hand, except the entry files `lib/turf/turf-entry.js` and `lib/tweetnacl/tweetnacl-entry.js`. `rollup.config.js` builds both |
| `map-module/` | Manifests, license and notice of the data modules: `atlas-overlay-map-standard`, which the main manifest recommends, and the optional `atlas-overlay-map-light` and `atlas-overlay-map` (full), which the settings and the README link to. Foundry ticks every recommended module that is missing, so recommend only one. The build scripts fill in the version |
| `build/` | Packaging and map tools |
| `server/` | Nginx and Caddy proxy examples and a connectivity check, shipped as a separate ZIP |
| `tests/` | Automated tests with stand-ins for Foundry and MapLibre, plus the browser preview. `scene.js` saves flags like Foundry, `page.js` runs the real `MapMarkers` on a simulated page. `npm test` runs only the files listed in `package.json` |

## Stored data

Existing scenes must keep working. Ask the maintainer before changing a shape below, and ship a migration with the change.

| Where | Key | Content |
|---|---|---|
| Scene flag | `enabled` | Boolean |
| Scene flag | `custom-markers` | Array of records with `id`, `lng`, `lat` and style fields |
| Scene flag | `paths` | Array of records with `id`, `points`, `totalDistance` in kilometers and style fields |
| Scene flag | `regions` | Object of records with their ids as keys, so that Foundry merges the changes of several GMs. The comment above `RegionMarker` in `scripts/markers/region.js` lists the fields. `radius` in kilometers |
| Scene flags | `hiddenRegions`, `hiddenMarkers`, `hiddenPaths` | Objects of encrypted records by id, `v1.<name of the key>.<base64>`. The same id never stays in the open flag of its kind |
| File | `worlds/<world>/atlas-overlay/key-<random>.json` | The key for all hidden objects. The folder is private in Foundry |
| Hidden client setting | `browserKeys` | Object: world id to keys that could not be saved in the world folder |
| Token and Note flags | `iconScale`, `labelScale` | Multiplier from 0.01 to 2 |
| World settings | `mapSource`, `mapProxy`, `mapLocalFile`, `wikiAccess`, `pathStyle`, `distanceUnits` | See `scripts/module.js` |
| Hidden client settings | `showRegions`, `showMarkers`, `showPaths` | Boolean. Whether this user sees that kind. Test builds of 0.4.0 also had `showTokens` and `showNotes`, and browsers may still have them switched off: do not use these names again |
| Hidden world setting | `mapTilesUrl` | Map path from 0.2.x. Read-only, supplies the defaults for the new settings. The old bundled path is replaced by `auto`, which stands for the best installed map (`MAPS` in `scripts/tiles/providers.js`) |

Scene flags and world settings reach every connected client. Hiding something in the interface does not keep it secret from players. Foundry checks no read permission: journals without access, locked compendiums and the settings of the GM arrive in every browser too. Secret data goes through `vault` in `scripts/secrets.js`. Never write it in the open, not even for a moment or as a fallback when the key fails.

## Rules that prevent known bugs

- **Writes.** Change regions, markers and paths only through `create()`, `update()` and `delete()` of the `store` of their class. Only `RecordStore` knows where they are kept. It queues writes, re-reads the flags and moves an object between the open and the hidden flag in one update. Foundry replaces the arrays `custom-markers` and `paths` as a whole, so a change made without that of another GM undoes it. `_save()` notices that and saves again what both have. No object gets lost that way, unless that browser is closed in the same instant. While several GMs save without a pause, a changed field still can. Whoever deletes says so in the options of the update, because an object that is missing in an array may only be unknown there. Editors save only the fields that changed (`changedFields()`).
- **Hidden or switched off.** Hidden from players means encrypted, for everybody. Switched off (`shown`) concerns only the screen of one user and protects nothing. Never use one for the other.
- **Dialogs.** Open them with `mapMarkers.dialogs.open(key, …)` and a stable key such as `marker:<id>`. A button callback that returns `false` keeps its window open, for example when nothing was saved. A direct `new DialogV2` brings back duplicate windows and lost drafts.
- **Teardown.** Register Foundry hooks with `mapMarkers.addFoundryHook()`. After every `await`, check that `this.mapMarkers` still exists, since the scene may have closed.
- **Drawing modes.** A marker that draws has `isDrawingMode`. Everything else checks `mapMarkers.isDrawing` and leaves the mouse to it. Never start a second mode while one is on.
- **Permissions.** Decide whether a note is visible before building its map features, not when it is clicked. Open journals through `openJournal()`.
- **Untrusted text.** Pass names and labels through `escapeHtml()` and colors through `safeColor()` before inserting them into HTML. Tile data can come from third parties, so wiki links go through `articleUrl()`.
- **Event order.** The order of `MapMarkers.markers` is the right-click priority. `Path` and `RegionTools` stay before `Custom`, which treats a click on empty space as "create a marker". `Region` is first, because the order is also the drawing order: later objects cover earlier ones.
- **MapLibre.** Load pictures with `loadPicture()`. `map.loadImage()` cannot read SVG, the default of Foundry for notes and tokens. Keep SDF and raster icons in separate symbol layers. Use `["zoom"]` only as the direct input of a top-level `interpolate` or `step`.
- **Map sources.** Pass the session's `signal` to every request. A source that fails must leave no second map and no Foundry hooks behind. Take the style, fonts, sprites and tiles from the same map build.
- **Text.** Put interface strings in `languages/en.json` under `ATLAS.*` and translate them in `languages/ru.json`. A test compares the keys.

To add a kind of object, extend `Marker`, export it from `scripts/markers/index.js`, and place it in the `MapMarkers.markers` list with the event order in mind.

## Checking a change

1. Run `npm test` before every commit and before you call the work done. All tests must pass. Add a test for each fixed bug and each new feature. Never delete, skip or weaken a test to make it pass. When new code calls a method the stand-ins lack, extend the stand-in, not the production code.
2. If the change touches the map, markers or styles, also open the browser preview.
3. Neither check runs Foundry. For anything visible, give the maintainer a short list to check in Foundry 14, as GM and as a player in a separate session. "Development checks" in the README is the starting point.
4. Report the commands you ran, how many tests passed and failed, and what remains unchecked.

Check Foundry APIs against the documentation: <https://foundryvtt.com/api/v14/>. All manifests require Foundry 14 since 0.3.0, and 0.2.2 is the last version for Foundry 13. Some code still handles 13. Do not extend it, and remove it only as a task of its own.

## Git and releases

- Work on a branch, never directly on `main`. Commit messages follow `fix(markers): …`, `feat(…)`, `chore(…)`, `ci(…)`, and `wip:` for unfinished work that has to be handed over.
- Run `git status` first. Uncommitted changes you did not make belong to someone else: do not stash, reset, clean or switch branches over them.
- Only one agent writes in a working copy. For parallel work use `git worktree`. The full map archive, `lib/maplibre-6` and `node_modules` are not in git and will be missing there, but the tests do not need them.
- Push, open pull requests, merge, tag and publish only when the maintainer asks.

A version bump touches `module.json` (twice: `version` and the link in `download`), `package.json`, `package-lock.json`, `server/README.md` and `CHANGELOG.md`.

A pull request runs `.github/workflows/test.yml`: the tests and a trial build. Publishing a GitHub release runs `.github/workflows/release.yml` as it is in the tagged commit. It runs the tests, bundles MapLibre 6, builds the ZIPs with `build/package.py`, and attaches `module.zip`, the server ZIP and `module.json`. The maps are not in git and are uploaded by hand to a release of its own with the tag `map`. The manifest URL of the module follows the latest release, so only a finished code release may be marked as latest. The manifest attached to a release installs exactly that version.

To let the maintainer try a version from GitHub before the merge, publish it from the pushed release branch as a pre-release, which can never become the latest one: `gh release create v0.3.1 --target release/0.3.1 --prerelease …`. The link for Foundry is `https://github.com/lunar-len/atlas-overlay/releases/download/v0.3.1/module.json`. When the maintainer approves, merge the branch with a merge commit and run `gh release edit v0.3.1 --prerelease=false --latest`. Otherwise the order is:

1. Merge the release branch into `main`. A tag on an older commit would run the older workflow.
2. For a new map, run `node build/full-map.mjs`, `node build/smaller-map.mjs standard`, `node build/smaller-map.mjs light` and `python build/package.py --map`, check the maps in Foundry and upload the ZIP and the JSON of all three together: `gh release upload map dist/atlas-overlay-map-standard.zip dist/atlas-overlay-map-standard.json dist/atlas-overlay-map-light.zip dist/atlas-overlay-map-light.json dist/atlas-overlay-map.zip dist/atlas-overlay-map.json --clobber`. The version is the date of the Wiki build. The light map of the build from 2026-12-22 came later than the other two, with 0.3.1: upload only its two files before that release.
3. `gh release create v0.3.0 --target main --latest=false --title v0.3.0 --notes-file <file>` and wait for the workflow. It fails if the tag does not match `module.json` or a map module is missing. After creating any release run `gh api repos/lunar-len/atlas-overlay/releases/latest --jq .tag_name`: GitHub once took a new release for the latest one in spite of `--latest=false`, and installed modules could not update until `gh release edit <last tag> --latest`.
4. `gh release edit v0.3.0 --latest`, then `node build/check-release.mjs v0.3.0 --latest`. Install Atlas Overlay and the maps in Foundry from their manifest URLs.

`build/package.py` packs a fixed list of files. A new file outside `scripts/`, `styles/` and the fonts folder ships only after you add it there.

## Licensing

Add every new bundled library or asset to `NOTICE.md` with its license. Keep the Paizo Community Use notice and the map attribution.
