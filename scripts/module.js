import { MapMarkers } from "./markers-on-globe.js";
import { MapSession, fallbackMessage, isFallback, mapSettings, projection } from "./map.js";
import { addMapInfo, registerCredits, setCurrentMap, sourceLabel } from "./map-info.js";
import { addMapPicker } from "./map-picker.js";
import { LEGACY, AUTO } from "./tiles/providers.js";
import { Path } from "./markers/index.js";
import { addHooks } from "./hooks.js";
import { refreshControls } from "./utils.js";
import { vault } from "./secrets.js";
import { isPartial, showVisibility } from "./visibility.js";

import { MODULE_ID, SHOWN } from "./constants.js";
// ── Settings registration ─────────────────────────────────────────────
// Saving the settings window can change three of them, one after the other.
const changeMap = foundry.utils.debounce(() => session?.change(mapSettings()), 500);

function registerSettings() {
    // The map path from 0.2.x, read-only. It supplies the default below.
    game.settings.register(MODULE_ID, "mapTilesUrl", {
        scope: "world", config: false, type: String, default: LEGACY
    });
    const oldPath = game.settings.get(MODULE_ID, "mapTilesUrl");
    game.settings.register(MODULE_ID, "mapLocalFile", {
        name: "ATLAS.settings.mapTilesUrl.name",
        hint: "ATLAS.settings.mapTilesUrl.hint",
        scope: "world",
        config: true,
        type: String,
        restricted: true,
        default: oldPath === LEGACY ? AUTO : oldPath,
        onChange: changeMap
    });
    game.settings.register(MODULE_ID, "mapSource", {
        name: "ATLAS.settings.mapSource.name", hint: "ATLAS.settings.mapSource.hint",
        scope: "world", config: true, restricted: true, type: String,
        choices: { local: "ATLAS.source.local", proxy: "ATLAS.source.proxy", direct: "ATLAS.source.direct" },
        default: "local", onChange: changeMap
    });
    game.settings.register(MODULE_ID, "mapProxy", {
        name: "ATLAS.settings.mapProxy.name", hint: "ATLAS.settings.mapProxy.hint",
        scope: "world", config: true, restricted: true, type: String,
        default: "/atlas-map/", onChange: changeMap
    });

    game.settings.register(MODULE_ID, "wikiAccess", {
        name: "ATLAS.settings.wikiAccess.name",
        hint: "ATLAS.settings.wikiAccess.hint",
        scope: "world",
        config: true,
        restricted: true,
        type: String,
        choices: {
            gm: "ATLAS.settings.wikiAccess.gm",
            trusted: "ATLAS.settings.wikiAccess.trusted",
            all: "ATLAS.settings.wikiAccess.all"
        },
        default: "trusted",
        onChange: () => game.modules.get(MODULE_ID)?.mapMarkers?.wiki?.refreshHover()
    });

    game.settings.register(MODULE_ID, "pathStyle", {
        name: "ATLAS.settings.pathStyle.name",
        hint: "ATLAS.settings.pathStyle.hint",
        scope: "world",
        config: true,
        type: String,
        choices: {
            "solid": "ATLAS.settings.pathStyle.solid",
            "dashed": "ATLAS.settings.pathStyle.dashed"
        },
        default: "solid",
        onChange: () => game.modules.get(MODULE_ID)?.mapMarkers?.refreshPathStyle?.()
    });

    game.settings.register(MODULE_ID, "distanceUnits", {
        name: "ATLAS.settings.distanceUnits.name",
        hint: "ATLAS.settings.distanceUnits.hint",
        scope: "world",
        config: true,
        type: String,
        choices: { km: "ATLAS.settings.distanceUnits.km", mi: "ATLAS.settings.distanceUnits.mi" },
        default: "km",
        onChange: () => game.modules.get(MODULE_ID)?.mapMarkers?.refreshDistances?.()
    });

    // Keys that the GM pasted and that could not be saved in the world folder, by
    // world. They stay in this browser: other settings are sent to all players.
    game.settings.register(MODULE_ID, "browserKeys", { scope: "client", config: false, type: Object, default: {} });

    // Each user chooses what to see in a window, see visibility.js.
    for (const key of Object.values(SHOWN)) game.settings.register(MODULE_ID, key, {
        scope: "client", config: false, type: Boolean, default: true,
        onChange: () => {
            game.modules.get(MODULE_ID)?.mapMarkers?.refreshShown();
            refreshControls();
        }
    });
}

// ── Settings UI: inject a FilePicker button next to the Map Tiles URL field ──
Hooks.on("renderSettingsConfig", (app, html) => {
    const root = (html instanceof HTMLElement) ? html : html[0];
    const input = root.querySelector(`input[name="${MODULE_ID}.mapLocalFile"]`);
    if (!input || input.dataset.atlasFpWired) return;
    input.dataset.atlasFpWired = "1";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "atlas-fp-btn";
    btn.title = game.i18n.localize("ATLAS.settings.mapTilesUrl.browse");
    btn.innerHTML = `<i class="fa-solid fa-folder-open"></i>`;
    btn.addEventListener("click", (e) => {
        e.preventDefault();
        const FP = foundry.applications?.apps?.FilePicker?.implementation
            ?? foundry.applications?.apps?.FilePicker
            ?? globalThis.FilePicker;
        const raw = input.value.trim() === AUTO ? "" : input.value.replace(/^pmtiles:\/+/, "");
        new FP({
            type: "any",
            current: /^https?:/.test(raw) ? "" : raw,
            callback: (path) => {
                input.value = /^https?:/.test(path) ? path : `pmtiles:///${path.replace(/^\/+/, "")}`;
                input.dispatchEvent(new Event("change", { bubbles: true }));
            }
        }).browse();
    });

    // Wrap input + button so they sit on one row
    const wrap = document.createElement("div");
    wrap.className = "atlas-fp-wrap";
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    wrap.appendChild(btn);
    addMapInfo(root);
    addMapPicker(root);
});

// ── Foundry hooks ─────────────────────────────────────────────────────
Hooks.once("init", registerSettings);
Hooks.once("setup", registerCredits);
Hooks.once("ready", addHooks);
// Not only when something hidden is drawn: a world that was moved to another server
// has an open folder with the key until a GM closes it.
Hooks.once("ready", () => vault.load());

Hooks.on("getSceneControlButtons", (controls) => {
    if (!canvas?.scene?.getFlag(MODULE_ID, "enabled")) return;

    const mod = game.modules.get(MODULE_ID);
    const drawing = mod?.mapMarkers?.drawing instanceof Path;
    const is2D = mod?.mapMarkers?.is2D ?? false;

    // Foundry v13 introduced ApplicationV2-based SceneControls with the modern API:
    // tools as { [name]: tool } and `onChange(event, active)` callback. Both v13
    // and v14 use this same shape, so no version branching is needed.
    const tools = {
        "toggle-projection": {
            name: "toggle-projection",
            order: 1,
            title: "ATLAS.button.toggleProjection",
            icon: "fa-solid fa-map",
            toggle: true,
            visible: true,
            active: is2D,
            onChange: () => { mod?.mapMarkers?.toggleProjection?.(); refreshControls(); }
        }
    };

    if (game.user.isGM) {
        tools["draw-path"] = {
            name: "draw-path",
            order: 2,
            title: drawing ? "ATLAS.button.finishPath" : "ATLAS.button.drawPath",
            icon: drawing ? "fa-solid fa-flag-checkered" : "fa-solid fa-route",
            button: true,
            visible: true,
            onChange: () => { mod?.mapMarkers?.togglePathDraw?.(); refreshControls(); }
        };
        tools["manage-markers"] = {
            name: "manage-markers",
            order: 3,
            title: "ATLAS.button.manageMarkers",
            icon: "fa-solid fa-list",
            button: true,
            visible: true,
            onChange: () => mod?.mapMarkers?.showMarkerManager?.()
        };
        tools["manage-paths"] = {
            name: "manage-paths",
            order: 4,
            title: "ATLAS.button.managePaths",
            icon: "fa-solid fa-list-ol",
            button: true,
            visible: true,
            onChange: () => mod?.mapMarkers?.showPathManager?.()
        };
        const shape = mod?.mapMarkers?.regionTools.drawnShape;
        tools["draw-circle"] = {
            name: "draw-circle",
            order: 5,
            title: shape === "circle" ? "ATLAS.button.cancelCircle" : "ATLAS.button.drawCircle",
            icon: "fa-regular fa-circle",
            toggle: true,
            visible: true,
            active: shape === "circle",
            onChange: () => mod?.mapMarkers?.regionTools.toggleDrawing("circle")
        };
        tools["draw-polygon"] = {
            name: "draw-polygon",
            order: 6,
            title: shape === "polygon" ? "ATLAS.button.finishPolygon" : "ATLAS.button.drawPolygon",
            icon: shape === "polygon" ? "fa-solid fa-flag-checkered" : "fa-solid fa-draw-polygon",
            toggle: true,
            visible: true,
            active: shape === "polygon",
            onChange: () => mod?.mapMarkers?.regionTools.toggleDrawing("polygon")
        };
        tools["manage-regions"] = {
            name: "manage-regions",
            order: 7,
            title: "ATLAS.button.manageRegions",
            icon: "fa-solid fa-layer-group",
            button: true,
            visible: true,
            onChange: () => mod?.mapMarkers?.regionTools.showManager()
        };
    }

    // For everyone, and only on their own screen. It is lit while something is off,
    // so that nobody looks for a marker that they have switched off themselves.
    tools["visibility"] = {
        name: "visibility",
        order: 8,
        title: "ATLAS.button.visibility",
        icon: "fa-solid fa-display",
        toggle: true,
        visible: true,
        active: isPartial(mod?.mapMarkers),
        onChange: () => {
            if (mod?.mapMarkers) showVisibility(mod.mapMarkers);
            refreshControls();
        }
    };

    const group = {
        name: "globe-map",
        order: 99,
        title: "ATLAS.controls.globeMap",
        icon: "fa-solid fa-globe",
        layer: "controls",
        tools
    };

    // `controls` is a Map in current Foundry; older builds may pass a plain object.
    if (controls instanceof Map) controls.set("globe-map", group);
    else controls["globe-map"] = group;
});

let session;
function closeSession() {
    session?.close();
    session = null;
    game.modules.get(MODULE_ID).mapMarkers = null;
    document.getElementById("maplibre-container")?.remove();
    document.getElementById("globe-context-menu")?.remove();
    setCurrentMap(null);
}

Hooks.on("canvasTearDown", () => {
    closeSession();
    ui.controls.render();
});

Hooks.on("canvasReady", (canvas) => {
    if (!canvas.scene.getFlag(MODULE_ID, "enabled")) return;
    closeSession();
    const scene = canvas.scene;
    const mod = game.modules.get(MODULE_ID);
    const container = document.createElement("div");
    container.id = "maplibre-container";
    session = new MapSession(container, mapSettings(), (map, lookup, view) => {
        mod.mapMarkers = new MapMarkers(map, scene, projection, lookup, view);
        refreshControls();
        return mod.mapMarkers;
    }, (state, type, prepared) => {
        // Another map was chosen, but the current one stays while something is open.
        if (state === "waiting") return ui.notifications.info(game.i18n.localize("ATLAS.source.waiting"));
        const { version, maxZoom } = prepared ?? {}, { settings } = session;
        setCurrentMap({ state, type, version, maxZoom, settings });
        if (state === "pending") return ui.notifications.warn(game.i18n.localize("ATLAS.source.pending"));
        if (state !== "ready") mod.mapMarkers = null;
        // Taken away when no map could be drawn, needed again for the next one.
        if (state === "loading" && !container.isConnected) document.body.append(container);
        if (state === "failed") {
            container.remove();
            ui.notifications.error(game.i18n.localize("ATLAS.notification.mapLoadError"));
            refreshControls();
            return;
        }
        if (state === "ready" && isFallback(type, settings))
            ui.notifications.warn(game.i18n.format(fallbackMessage(type, game.user.isGM), { source: sourceLabel(type) }));
    });
    session.start();
});

Hooks.on("renderSceneConfig", (app, html) => {
    const $html = $(html);
    // ApplicationV2 sheets re-render on form changes — guard against appending
    // the checkbox more than once.
    if ($html.find(`input[name="flags.${MODULE_ID}.enabled"]`).length) return;
    const current = foundry.utils.getProperty(app.document, `flags.${MODULE_ID}.enabled`);
    $html.find("div[data-tab='basics']").append(`
        <div class="form-group">
            <label>${game.i18n.localize("ATLAS.scene.enableGlobe")}</label>
            <input type="checkbox" name="flags.${MODULE_ID}.enabled" ${current ? "checked" : ""} />
        </div>
    `);
});
