// The settings window and how its changes reach the open scene, with scripts/module.js as Foundry loads it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TestElement, testDocument } from "./dom.js";
import { Localization } from "./i18n.js";

const ID = "atlas-overlay";
const lang = JSON.parse(readFileSync(new URL("../languages/en.json", import.meta.url)));
const overview = readFileSync(new URL("../lib/pathfinder-wiki-maps/data/overview.pmtiles", import.meta.url));
const hooks = {}, specs = new Map(), stored = new Map(), notices = [], copied = [], maps = [];
const notify = kind => text => notices.push([kind, text]);
const format = (key, data = {}) => (lang[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => data[name]);
let broken = false;

globalThis.HTMLElement = TestElement;
globalThis.document = testDocument();
globalThis.window = { devicePixelRatio: 1 };
globalThis.location = { origin: "https://game.example" };
globalThis.Hooks = { on: (name, fn) => { hooks[name] = fn; }, once: (name, fn) => { hooks[name] = fn; }, call() {} };
globalThis.foundry = { utils: { debounce: fn => fn } };
globalThis.ui = { controls: { render() {} }, notifications: { info: notify("info"), warn: notify("warn"), error: notify("error") } };
globalThis.game = {
    user: { isGM: true }, modules: new Map([[ID, {}]]), i18n: new Localization(lang),
    clipboard: { copyPlainText: async text => { copied.push(text); } },
    settings: { register: (_id, key, spec) => specs.set(key, spec), get: (_id, key) => stored.has(key) ? stored.get(key) : specs.get(key).default }
};
// Serves the overview for every address, as if it were the wanted map.
globalThis.fetch = async (_url, { headers }) => {
    if (broken) throw Error("offline");
    const [start, end] = headers.Range.slice(6).split("-").map(Number);
    return new Response(overview.subarray(start, end + 1), { status: 206, headers: { "content-range": `bytes ${start}-${end}/${overview.length}` } });
};
globalThis.maplibregl = { addProtocol() {}, Map: class {
    keyboard = { disable() {} };
    dragRotate = { disable() {} };
    constructor({ container, style, attributionControl }) {
        maps.push(this);
        Object.assign(this, { container, attributionControl, url: style.sources.golarion.url });
    }
    on() {}
    once() {}
    remove() { this.removed = true; }
} };
await import("../scripts/module.js");
hooks.init();

const { MAPS } = await import("../scripts/tiles/providers.js");
const [FULL, STANDARD, LIGHT] = MAPS.map(map => map.local);
const OWN = "pmtiles:///atlas-overlay/golarion.pmtiles";
// Opening a map reads and unpacks parts of a real file, which takes a moment.
async function until(done) {
    for (let i = 0; i < 500 && !done(); i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(done(), String(done));
}

function world(values = {}, installed = []) {
    stored.clear();
    for (const [key, value] of Object.entries(values)) stored.set(key, value);
    game.modules = new Map([[ID, {}], ...MAPS.filter(map => installed.includes(map.type)).map(map => [map.id, {}])]);
    for (const list of [notices, copied, maps]) list.length = 0;
}

// Foundry 14 saves every setting of the window. It creates those that were never
// saved, which calls onChange with the default too, and skips the unchanged rest.
function save(values) {
    for (const [key, { config, onChange }] of specs) {
        if (!config) continue;
        const value = values[key] ?? game.settings.get(ID, key), known = stored.has(key) && stored.get(key) === value;
        stored.set(key, value);
        if (!known) onChange?.(value);
    }
}

function openSettings() {
    const root = new TestElement("form");
    root.innerHTML = [...specs].filter(([, { config }]) => config).map(([key, { choices }]) => `<div class="form-group"><label>${key}</label><div class="form-fields">` +
        (choices ? `<select name="${ID}.${key}">${Object.keys(choices).map(value => `<option value="${value}">${value}</option>`).join("")}</select>` : `<input type="text" name="${ID}.${key}">`) +
        `</div><p class="hint">hint</p></div>`).join("");
    const field = key => root.querySelector(`[name="${ID}.${key}"]`);
    for (const [key, { config }] of specs) if (config) field(key).value = game.settings.get(ID, key);
    hooks.renderSettingsConfig({}, root);
    const list = root.querySelector("#atlas-map-picker");
    const change = (input, value) => { input.value = value; input.dispatchEvent(new Event("change")); };
    return {
        root, list, change, field,
        choose: value => {
            assert.ok(list.options.some(o => o.value === value && !o.disabled), value);
            change(list, value);
        },
        // The entry of the list, the values that Foundry will save, and the fields on screen.
        state: () => [list.value, field("mapSource").value, field("mapLocalFile").value,
            ["mapSource", "mapLocalFile", "mapProxy"].filter(key => !field(key).closest(".form-group").classList.contains("atlas-unused")).join()]
    };
}

test("the settings window has one list that fills in the stored map settings", () => {
    world({}, ["standard", "light"]);
    const { root, list, choose, state } = openSettings();
    assert.ok(root.querySelector(".atlas-map-info"));
    assert.equal(list.name, undefined, "Foundry must not take the list for a setting");
    assert.deepEqual(list.options.map(o => [o.value, o.disabled]), [["auto", false], ["full", true], ["standard", false], ["light", false],
        ["overview", false], ["local", false], ["proxy", false], ["direct", false]]);
    assert.deepEqual(state(), ["auto", "local", "auto", ""]);
    choose("light");
    assert.deepEqual(state(), ["light", "local", LIGHT, ""]);
    choose("proxy");
    assert.deepEqual(state(), ["proxy", "proxy", LIGHT, "mapProxy"]);
    choose("direct");
    assert.deepEqual(state(), ["direct", "direct", LIGHT, ""]);
    choose("overview");
    assert.deepEqual(state(), ["overview", "local", "", ""]);
    choose("local");
    assert.equal(state()[3], "mapLocalFile");
    choose("auto");
    assert.deepEqual(state(), ["auto", "local", "auto", ""]);
    // The search of Foundry counts hidden rows, so it has to find the list as well.
    assert.ok(list.matches("[data-searchable]") && /proxy/i.test(list.textContent));

    // Rendering the window again must not add a second list.
    hooks.renderSettingsConfig({}, root);
    assert.equal(root.querySelectorAll(".atlas-map-picker").length, 1);
});

test("opening the settings window changes no stored value", () => {
    for (const mapSource of ["local", "proxy", "direct"])
        for (const mapLocalFile of ["auto", "", OWN, "https://maps.example/own.pmtiles", FULL, STANDARD]) {
            world({ mapSource, mapLocalFile }, ["standard"]);
            assert.deepEqual(openSettings().state().slice(1, 3), [mapSource, mapLocalFile]);
        }
});

test("the path to an own map survives a look at the other entries", () => {
    for (const mode of ["local", "proxy", "direct"]) {
        world({ mapSource: mode, mapLocalFile: OWN }, ["standard"]);
        const { choose, state, field, change } = openSettings(), start = state();
        for (const other of ["auto", "standard", "overview"]) {
            choose(other);
            assert.equal(state()[0], other);
            choose("local");
            assert.deepEqual(state(), ["local", "local", OWN, "mapLocalFile"], `${mode}, ${other}`);
            choose(mode);
            assert.deepEqual(state(), start, "the own file is the backup again");
        }
        // A path typed a moment ago is kept as well.
        change(field("mapLocalFile"), "maps/new.pmtiles");
        choose("overview");
        choose("local");
        assert.equal(field("mapLocalFile").value, "maps/new.pmtiles");
    }
});

test("an online source takes the map chosen just before it as its backup", () => {
    for (const mode of ["proxy", "direct"]) for (const mapLocalFile of ["auto", OWN, FULL]) {
        world({ mapSource: mode, mapLocalFile }, ["full", "standard"]);
        const { root, choose, state } = openSettings();
        for (const [other, path] of [["standard", STANDARD], ["overview", ""], ["auto", "auto"], ["full", FULL]]) {
            choose(other);
            choose(mode);
            assert.deepEqual(state().slice(0, 3), [mode, mode, path], `${mode} from ${mapLocalFile}`);
        }
        choose("standard");
        choose(mode);
        assert.ok(root.querySelector(".atlas-map-picker").querySelector(".hint").textContent.includes(lang["ATLAS.source.standard"]));
    }
});

test("the list follows a typed path and Reset Defaults", () => {
    world({ mapSource: "proxy", mapLocalFile: OWN }, ["standard"]);
    const { field, change, choose, state } = openSettings();
    // Foundry resets the fields one by one and sends "change" to each.
    for (const key of ["mapLocalFile", "mapSource", "mapProxy"]) change(field(key), specs.get(key).default);
    assert.deepEqual(state(), ["auto", "local", "auto", ""]);
    choose("local");
    assert.equal(field("mapLocalFile").value, OWN, "the path is still there until the window closes");
    change(field("mapLocalFile"), "/modules/atlas-overlay-map-standard/golarion.pmtiles");
    assert.equal(state()[0], "standard");
    change(field("mapLocalFile"), "maps/own.pmtiles");
    assert.deepEqual(state(), ["local", "local", "maps/own.pmtiles", "mapLocalFile"]);
});

test("the settings copy the links of the maps that are not installed", async () => {
    world({}, ["standard"]);
    const buttons = openSettings().root.querySelector(".atlas-more-maps").querySelectorAll("button");
    for (const button of buttons) button.dispatchEvent(new Event("click"));
    await until(() => notices.length === 2);
    assert.deepEqual(copied, [MAPS[0].manifest, MAPS[2].manifest]);
    world({}, ["full", "standard", "light"]);
    assert.equal(openSettings().root.querySelector(".atlas-more-maps").hidden, true);
});

test("everybody can see who made the map, but not on top of the scene", async t => {
    world();
    t.after(() => hooks.canvasTearDown());
    hooks.canvasReady({ scene: { id: "s", getFlag: () => true } });
    await until(() => maps.length === 1);
    assert.equal(maps[0].attributionControl, false);

    const authors = ["map.pathfinderwiki.com", "pf-wikis/mapping", "paizo.com/licenses/communityuse", "creativecommons.org/licenses/by-nc-sa/4.0"];
    const menus = [], named = html => authors.every(link => html.includes(link));
    game.settings.registerMenu = (id, key, menu) => menus.push([id, key, menu]);
    foundry.applications = { api: { DialogV2: class { constructor(options) { this.options = options; } } } };
    // The GM reads them in the settings of the world, which players do not see.
    game.user.can = () => true;
    hooks.setup();
    assert.equal(menus.length, 0);
    const links = openSettings().root.querySelector(".atlas-map-credits").querySelectorAll("a").map(a => a.attributes.href);
    assert.ok(named(links.join(" ")));

    game.user.can = permission => { assert.equal(permission, "SETTINGS_MODIFY"); return false; };
    hooks.setup();
    const [[id, , menu]] = menus;
    assert.equal(id, ID);
    assert.equal(menu.restricted, false);
    assert.ok(menu.type.prototype instanceof foundry.applications.api.DialogV2);
    assert.ok(named(new menu.type().options.content));
    assert.ok(new menu.type().options.buttons.length);
});

test("saving the settings draws another map in the open scene, but never the same one again", async t => {
    world();
    // An open map waits 40 seconds before it gives up.
    t.after(() => hooks.canvasTearDown());
    const canvas = { scene: { id: "s", getFlag: () => true } }, container = () => document.getElementById("maplibre-container");
    hooks.canvasReady(canvas);
    await until(() => maps.length === 1);
    assert.equal(maps[0].container, container());
    assert.ok(container().isConnected);

    // A world that saves its settings for the first time reports all of them.
    // A map that is drawn anew is removed at once.
    save({ pathStyle: "dashed" });
    save({ mapProxy: "/another/" });
    assert.ok(!maps[0].removed);

    save({ mapLocalFile: OWN });
    assert.ok(maps[0].removed);
    await until(() => maps.length === 2);
    assert.match(maps[1].url, /\/atlas-overlay\/golarion\.pmtiles$/);
    assert.equal(document.querySelectorAll("#maplibre-container").length, 1);

    // The container goes when every map has failed, and returns for the next choice.
    broken = true;
    save({ mapLocalFile: "" });
    await until(() => notices.at(-1)?.[0] === "error");
    assert.equal(container(), null);
    broken = false;
    save({ mapLocalFile: OWN });
    await until(() => maps.length === 3);
    assert.equal(maps[2].container, container());
    assert.ok(container().isConnected);

    // Without a scene there is nothing to draw.
    hooks.canvasTearDown();
    save({ mapLocalFile: "" });
    assert.equal(container(), null);
    assert.equal(maps.length, 3);
});

test("the overview is reported anew when the GM chooses it instead of a missing map", async t => {
    world();
    t.after(() => hooks.canvasTearDown());
    hooks.canvasReady({ scene: { id: "s", getFlag: () => true } });
    await until(() => maps.length === 1);
    // Both settings draw the overview, but the first one calls it a fallback.
    save({ mapLocalFile: "" });
    await until(() => maps.length === 2);
});

test("the folder with the key is closed again when a GM enters a world from another server", async () => {
    const asked = [], { user, world: before } = game;
    foundry.applications = { apps: { FilePicker: { implementation: {
        browse: async (_source, folder) => { asked.push(folder); return { private: false, files: [folder + "/key-abc.json"] }; },
        configurePath: async (_source, folder, options) => { asked.push([folder, options]); }
    } } } };
    foundry.utils.getRoute = path => path;
    game.world = { id: "moved" };
    try {
        game.user = { isGM: false };
        await hooks.ready();
        assert.deepEqual(asked, []);
        const { vault } = await import("../scripts/secrets.js");
        vault._loading = null;
        game.user = { isGM: true };
        await hooks.ready();
        assert.deepEqual(asked, ["worlds/moved/atlas-overlay", ["worlds/moved/atlas-overlay", { private: true }]]);
    } finally {
        Object.assign(game, { user, world: before });
        delete foundry.applications;
    }
});
