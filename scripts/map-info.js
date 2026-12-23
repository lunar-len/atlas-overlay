import { MODULE_ID } from "./constants.js";
import { candidates, credits, plainPath } from "./tiles/providers.js";
import { isFallback, mapSettings } from "./map.js";

// What the open scene draws: `state` and `type` from MapSession, its settings
// and, once the map is ready, `version` and `maxZoom`.
let current = null;

export function sourceLabel(type) {
    // "local" is also a choice in Map Source, where it stands for any map on the server.
    return game.i18n.localize("ATLAS.source." + (type === "local" ? "file" : type));
}

// Describe the map of the open scene, or the one that the next scene will use.
export function describeMap(settings, { state, type, version, maxZoom } = {}) {
    const text = (key, data) => game.i18n.format("ATLAS.mapInfo." + key, data);
    // The setting may still name a map whose module was removed.
    const map = candidates(settings).find(c => type ? c.type === type : !c.id || settings.installed(c.id));
    const parts = [sourceLabel(map.type)], notes = [];
    if (map.type === "local") {
        parts.push(plainPath(map.local));
        if (maxZoom !== undefined) parts.push(text("zoom", { zoom: maxZoom }));
    }
    const build = version ?? game.modules.get(map.id)?.flags?.[MODULE_ID]?.build;
    if (build) parts.push(text("build", { build, date: new Date(build * 1000).toISOString().slice(0, 10) }));

    if (state === "failed") notes.push(game.i18n.localize("ATLAS.notification.mapLoadError"));
    else if (!type) notes.push(text("idle"));
    else if (state === "loading") notes.push(text("loading"));
    else if (state === "pending") notes.push(game.i18n.localize("ATLAS.source.pending"));
    else if (isFallback(type, settings)) notes.push(text("fallback"));
    // A path from an older version hides the map modules, and nothing else tells.
    if (map.type === "local" && candidates(settings).some(c => c.id)) notes.push(text("auto"));
    return { map: parts.join(" · "), notes };
}

function fill(row) {
    const { map, notes } = describeMap(current?.settings ?? mapSettings(), current ?? {});
    row.querySelector(".atlas-map-name").textContent = map;
    row.querySelector(".atlas-map-notes").textContent = notes.join(" ");
}

export function setCurrentMap(next) {
    current = next;
    for (const row of document.querySelectorAll(".atlas-map-info")) fill(row);
}

// Players do not see the settings of the world and so not the row below. They get
// a row of their own with a button that shows who made the map.
export function registerCredits() {
    if (game.user.can("SETTINGS_MODIFY")) return;
    const text = key => game.i18n.localize("ATLAS.credits." + key), { DialogV2 } = foundry.applications.api;
    game.settings.registerMenu(MODULE_ID, "credits", {
        name: "ATLAS.credits.name", hint: "ATLAS.credits.hint", label: "ATLAS.credits.show", icon: "fa-solid fa-circle-info", restricted: false,
        type: class extends DialogV2 {
            constructor() {
                super({ window: { title: text("name") }, content: `<p>${text("hint")}</p><p>${credits}</p>`,
                    buttons: [{ action: "ok", label: text("close") }] });
            }
        }
    });
}

// The row goes above Map File in the settings window. Only GMs see these settings.
export function addMapInfo(root) {
    const group = root.querySelector(`[name="${MODULE_ID}.mapLocalFile"]`)?.closest(".form-group");
    if (!group || root.querySelector(".atlas-map-info")) return;
    const row = document.createElement("div");
    row.className = "form-group atlas-map-info";
    row.innerHTML = `<label></label><div class="form-fields"><span class="atlas-map-name"></span></div>
        <p class="hint"><span class="atlas-map-notes"></span> <span class="atlas-map-credits"></span></p>`;
    row.querySelector("label").textContent = game.i18n.localize("ATLAS.mapInfo.name");
    row.querySelector(".atlas-map-credits").innerHTML = credits;
    fill(row);
    group.before(row);
}
