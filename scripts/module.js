import { MapMarkers } from "./markers-on-globe.js";
import { MapSession, fallbackMessage, mapSettings, projection } from "./map.js";
import { LEGACY, OFFLINE } from "./tiles/providers.js";
import { addHooks } from "./hooks.js";

import { MODULE_ID } from "./constants.js";
// ── Settings registration ─────────────────────────────────────────────
function registerSettings() {
    // Keep the 0.2.x value read-only so a new fallback file cannot silently
    // change the default source from proxy to local on the next launch.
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
        default: oldPath === LEGACY ? OFFLINE : oldPath,
        onChange: () => ui.notifications.info(game.i18n.localize("ATLAS.settings.mapTilesUrl.reload"))
    });

    const reload = () => ui.notifications.info(game.i18n.localize("ATLAS.settings.mapTilesUrl.reload"));
    game.settings.register(MODULE_ID, "mapSource", {
        name: "ATLAS.settings.mapSource.name", hint: "ATLAS.settings.mapSource.hint",
        scope: "world", config: true, restricted: true, type: String,
        choices: { proxy: "ATLAS.source.proxy", direct: "ATLAS.source.direct", local: "ATLAS.source.local" },
        default: oldPath && oldPath !== LEGACY ? "local" : "proxy", onChange: reload
    });
    game.settings.register(MODULE_ID, "mapProxy", {
        name: "ATLAS.settings.mapProxy.name", hint: "ATLAS.settings.mapProxy.hint",
        scope: "world", config: true, restricted: true, type: String,
        default: "/atlas-map/", onChange: reload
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
        const raw = (input.value || "").replace(/^pmtiles:\/+/, "");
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
});

// ── Foundry hooks ─────────────────────────────────────────────────────
Hooks.once("init", registerSettings);
Hooks.once("ready", addHooks);

Hooks.on("getSceneControlButtons", (controls) => {
    if (!canvas?.scene?.getFlag(MODULE_ID, "enabled")) return;

    const mod = game.modules.get(MODULE_ID);
    const drawing = mod?.mapMarkers?.isPathDrawing ?? false;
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
            onChange: () => { mod?.mapMarkers?.toggleProjection?.(); ui.controls.render(); }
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
            onChange: () => { mod?.mapMarkers?.togglePathDraw?.(); ui.controls.render(); }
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
    }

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
    document.getElementById("atlas-source-status")?.remove();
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
    const status = document.createElement("div");
    status.id = "atlas-source-status";
    status.setAttribute("role", "status");
    document.body.append(container, status);
    const settings = mapSettings();
    session = new MapSession(container, settings, (map, lookup, view) => {
        mod.mapMarkers = new MapMarkers(map, scene, projection, lookup, view);
        ui.controls.render();
        return mod.mapMarkers;
    }, (state, type, version) => {
        if (state === "pending") {
            status.hidden = false;
            status.classList.add("fallback");
            status.textContent = game.i18n.localize("ATLAS.source.pending");
            return;
        }
        if (state !== "ready") mod.mapMarkers = null;
        if (state === "failed") {
            container.remove();
            status.remove();
            ui.notifications.error(game.i18n.localize("ATLAS.notification.mapLoadError"));
            ui.controls.render();
            return;
        }
        const loading = state === "loading";
        const fallback = !loading && type !== settings.mode &&
            !(settings.mode === "local" && !settings.local.trim());
        status.hidden = !game.user.isGM && !loading && !fallback;
        status.classList.toggle("fallback", fallback);
        const label = game.i18n.localize("ATLAS.source." + type);
        status.textContent = (loading ? game.i18n.localize("ATLAS.source.loading") + " " : "") +
            label + (version ? " · " + version : "");
        if (fallback) ui.notifications.warn(game.i18n.format(fallbackMessage(type, game.user.isGM), { source: label }));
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
