import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SceneDialogs } from "../scripts/dialogs.js";
import { MapMarkers } from "../scripts/markers-on-globe.js";
import { PlanetLabel } from "../scripts/planet-label.js";
import { Wiki, Custom, Path, Note, Token } from "../scripts/markers/index.js";
import { articleUrl, canOpenWiki } from "../scripts/markers/wiki.js";
import * as markerModule from "../scripts/markers/marker.js";
import { openJournal, journalFieldHtml } from "../scripts/utils.js";

let access = "trusted";
const warnings = [];
const clone = data => JSON.parse(JSON.stringify(data));
// Like a Collection of Foundry, it iterates over the documents, not over pairs.
function journals(...entries) {
    const map = new Map(entries.map(entry => [entry.id, entry]));
    return Object.assign(map, { [Symbol.iterator]: () => map.values() });
}
globalThis.CONST = {
    USER_ROLES: { TRUSTED: 2 },
    TOKEN_DISPLAY_MODES: { NONE: 0, CONTROL: 10, OWNER_HOVER: 20, HOVER: 30, OWNER: 40, ALWAYS: 50 }
};
globalThis.game = {
    user: { role: 1, isGM: false }, world: { id: "w" },
    settings: { get: () => access },
    i18n: { localize: key => key, format: (key, args) => key + args.name },
    journal: journals()
};
globalThis.ui = { notifications: { warn: key => warnings.push(key) } };
globalThis.$ = value => value;
globalThis.window = new EventTarget();
globalThis.window.devicePixelRatio = 1;
globalThis.document = Object.assign(new EventTarget(), { hidden: false });

class TestDialog extends EventTarget {
    constructor(options) {
        super();
        this.options = options;
        this.element = { on() {}, find: () => ({ each() {}, on() {} }) };
        this.front = 0;
    }
    async render() {
        await Promise.resolve();
        this.rendered = true;
        this.dispatchEvent(new Event("render"));
    }
    close() {
        this.rendered = false;
        this.dispatchEvent(new Event("close"));
    }
    maximize() { this.minimized = false; }
    bringToFront() { this.front++; }
    submit(action, form) {
        return this.options.buttons.find(b => b.action === action).callback({}, { form });
    }
}
globalThis.foundry = { applications: { api: { DialogV2: TestDialog } }, utils: { deepClone: clone, debounce: fn => fn, randomID: () => "random" } };

test("register world access on init, preserving trusted default", async () => {
    const hooks = {}, registered = {};
    globalThis.Hooks = { on() {}, once: (key, fn) => { hooks[key] = fn; } };
    game.settings.register = (_mod, key, spec) => { registered[key] = spec; };
    await import("../scripts/module.js");
    hooks.init();
    assert.equal(registered.mapLocalFile.default, access);
    assert.equal(registered.mapLocalFile.restricted, true);
    assert.equal(registered.mapSource.default, "local");
    assert.equal(registered.mapSource.restricted, true);
    assert.deepEqual(Object.keys(registered.mapSource.choices), ["local", "proxy", "direct"]);
    assert.equal(registered.mapProxy.default, "/atlas-map/");
    // Without an open scene there is no map to change, and nobody has to reload.
    for (const key of ["mapLocalFile", "mapSource", "mapProxy"]) registered[key].onChange();
    const get = game.settings.get;
    game.settings.get = (_, key) => registered[key].default;
    try {
        hooks.init();
        assert.equal(registered.mapSource.default, "local");
        // 0.2.x kept the map inside the module, and updates remove it from there.
        assert.equal(registered.mapTilesUrl.default, "pmtiles:///modules/atlas-overlay/lib/pathfinder-wiki-maps/data/golarion.pmtiles");
        assert.equal(registered.mapLocalFile.default, "auto");
    } finally { game.settings.get = get; }
    const setting = registered.wikiAccess;
    assert.equal(setting.scope, "world");
    assert.equal(setting.restricted, true);
    assert.equal(setting.default, "trusted");
    assert.deepEqual(Object.keys(setting.choices), ["gm", "trusted", "all"]);
    const lang = JSON.parse(readFileSync(new URL("../languages/en.json", import.meta.url)));
    for (const key of [setting.name, setting.hint, ...Object.values(setting.choices)]) assert.ok(lang[key]);
});

test("Wiki policy for ordinary, trusted, assistant and GM roles", () => {
    for (const [mode, expected] of [["gm", [3, 4]], ["trusted", [2, 3, 4]], ["all", [1, 2, 3, 4]]]) {
        access = mode;
        for (const role of [1, 2, 3, 4]) {
            game.user = { role, isGM: role >= 3 };
            assert.equal(canOpenWiki(), expected.includes(role));
        }
    }
});

const url = "https://pathfinderwiki.com/wiki/Absalom";
test("tile links only resolve to real PathfinderWiki article paths", () => {
    assert.equal(articleUrl(url), url);
    assert.equal(articleUrl("/wiki/Absalom"), url);
    for (const link of [undefined, "", "javascript:void(0)", "http://pathfinderwiki.com/wiki/A",
        "https://pathfinderwiki.com.example.org/wiki/A", "https://other.invalid/wiki/A", "/wiki/", "/api.php"]) {
        assert.equal(articleUrl(link), null);
    }
});

test("one Wiki action per Alt-click, reuses tab, no journal or draw conflict", () => {
    access = "all";
    game.user = { role: 1, isGM: false };
    const tabs = [];
    window.open = href => {
        const tab = { url: href, focus() { this.focused = true; } };
        tabs.push(tab);
        return tab;
    };
    const mm = Object.create(MapMarkers.prototype);
    mm.wiki = new Wiki(mm);
    let notes = 0, drawings = 0, drawing = false;
    mm.markers = [{ layerIDs: ["note"], onClick: () => notes++, consumesClicks: () => drawing,
        onConsumedClick: () => drawings++ }, mm.wiki];
    mm.map = { getLayer: () => true, queryRenderedFeatures: () => ["location-icons", "location-labels", "note", "note"]
        .map(id => ({ layer: { id }, properties: { link: url } })) };
    const click = altKey => mm._onMapClick({ point: {}, originalEvent: { altKey } });
    click(true);
    assert.equal(tabs.length, 1);
    assert.equal(tabs[0].url, url);
    assert.equal(tabs[0].opener, null);
    assert.equal(tabs[0].focused, undefined);
    click(true);
    assert.equal(tabs[0].focused, true);
    assert.equal(notes, 0);
    tabs[0].closed = true;
    click(true);
    assert.equal(tabs.length, 2);
    click(false);
    assert.equal(notes, 1);
    drawing = true;
    click(true);
    assert.equal(drawings, 1);
    assert.equal(tabs[1].focused, undefined);
    drawing = false;
    access = "gm";
    click(true);
    assert.equal(tabs[1].focused, undefined);
});

test("Wiki cursor responds to Alt release, policy changes and teardown", () => {
    const style = {};
    const wiki = new Wiki({ map: { getCanvas: () => ({ style }) } });
    wiki.addMapListeners();
    access = "all";
    wiki.onMouseMove({ originalEvent: { altKey: true } }, [{ properties: { link: url } }]);
    assert.equal(style.cursor, "pointer");
    access = "gm";
    wiki.refreshHover();
    assert.equal(style.cursor, "");
    access = "all";
    wiki.refreshHover();
    window.dispatchEvent(Object.assign(new Event("keyup"), { key: "Alt" }));
    assert.equal(style.cursor, "");
    wiki.destroy();
    window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Alt" }));
    assert.equal(style.cursor, "");
});

test("manager, new marker and per-document scale dialogs have stable independent keys", async () => {
    const dialogs = new SceneDialogs();
    const item = { getFlag: () => 1 };
    const mm = { dialogs, scene: { notes: new Map([["x", item]]), tokens: new Map([["x", item]]) } };
    const custom = Object.assign(Object.create(Custom.prototype), { mapMarkers: mm, data: [] });
    const path = Object.assign(Object.create(Path.prototype), { mapMarkers: mm, paths: [] });
    const note = Object.assign(Object.create(Note.prototype), { mapMarkers: mm });
    const token = Object.assign(Object.create(Token.prototype), { mapMarkers: mm });
    for (let n = 0; n < 2; n++) {
        custom.showManager();
        path.showManager();
        custom.showCreateDialog({ lng: n, lat: n });
        note.showScaleDialog("x");
        token.showScaleDialog("x");
    }
    assert.equal(dialogs.windows.size, 5);
    await Promise.resolve();
    const first = dialogs.windows.get("marker:new");
    first.minimized = true;
    first.element.draft = "keep";
    custom.showCreateDialog({});
    assert.equal(first.front, 1);
    assert.equal(first.minimized, false);
    assert.equal(first.element.draft, "keep");
    first.close();
    custom.showCreateDialog({});
    assert.notEqual(dialogs.windows.get("marker:new"), first);
    dialogs.closeAll();
    await Promise.resolve();
    assert.equal(dialogs.windows.size, 0);
});

test("closing the scene cancels outstanding confirmations", async () => {
    const dialogs = new SceneDialogs();
    const answer = dialogs.confirm("delete:1", "Delete", "Sure?");
    await Promise.resolve();
    assert.equal(await dialogs.confirm("delete:1", "Delete", "Sure?"), false);
    dialogs.closeAll();
    assert.equal(await answer, false);
});

function fixture(Type) {
    game.user = { role: 4, isGM: true };
    const scene = {
        rows: [{ id: "1", label: "Old", color: "#112233", lng: 1, lat: 1, points: [[1, 2], [3, 4]], totalDistance: 314 }],
        getFlag() { return this.rows; },
        async setFlag(_mod, _key, rows) { await Promise.resolve(); this.rows = clone(rows); }
    };
    const dialogs = new SceneDialogs();
    const marker = Object.assign(Object.create(Type.prototype), {
        mapMarkers: { dialogs, scene }, dragging: {}, _refreshFeatures() {}, _refreshPaths() {},
        _wireDialog() {}, _readForm: form => ({ label: form.label ?? "Old", color: form.color ?? "#112233" })
    });
    return { marker, scene, dialogs };
}

for (const [Type, key] of [[Path, "path"], [Custom, "marker"]]) {
    test(key + " editor preserves synced coordinates, new records and untouched fields", async () => {
        const { marker, scene, dialogs } = fixture(Type);
        await marker.loadFromScene();
        marker.showEditDialog("1");
        await Promise.resolve();
        const editor = dialogs.windows.get(key + ":1");
        marker.showEditDialog("1");
        assert.equal(editor.front, 1);
        scene.rows[0].color = "#ffffff";
        scene.rows[0].lng = 50;
        scene.rows.push({ ...scene.rows[0], id: "2" });
        await marker.loadFromScene();
        marker.showEditDialog("2");
        assert.equal(dialogs.windows.size, 2);
        await editor.submit("ok", { label: "Edited" });
        assert.equal(scene.rows.length, 2);
        assert.equal(scene.rows[0].label, "Edited");
        assert.equal(scene.rows[0].lng, 50);
        assert.equal(scene.rows[0].color, "#ffffff");
        assert.equal(scene.rows[1].label, "Old");
        dialogs.closeAll();
    });
}

test("queued updates preserve nearby edits, deletion wins over stale editors", async () => {
    const { marker, scene } = fixture(Path);
    await Promise.all([marker.commitRecord("paths", "1", { label: "New" }),
        marker.commitRecord("paths", "1", { color: "#123456" })]);
    assert.equal(scene.rows[0].label, "New");
    assert.equal(scene.rows[0].color, "#123456");
    await marker.commitRecord("paths", "1", null, "delete");
    assert.equal(await marker.commitRecord("paths", "1", { label: "Stale" }), false);
    assert.equal(warnings.at(-1), "ATLAS.notification.removed");
    assert.deepEqual(scene.rows, []);
});

test("permissions prevent drawing or opening inaccessible notes and remove labels on revocation", () => {
    game.user = { role: 1, isGM: false };
    let allowed = false, opens = 0;
    const entry = { testUserPermission: () => allowed, sheet: { render: () => opens++ } };
    const item = { id: "n", parent: { id: "s" }, entry, label: "Hidden", x: 1, y: 1 };
    const hooks = {};
    const note = Object.assign(Object.create(Note.prototype), {
        ids: new Set(), labels: [], features: [], scalableLabels: [], scalableFeatures: [],
        _createImage() {}, mapMarkers: { scene: { id: "s", notes: new Map([["n", item]]) },
            map: { getSource() {} }, sceneToLngLat: () => ({ lng: 1, lat: 2 }),
            addFoundryHook: (key, fn) => { hooks[key] = fn; } }
    });
    note.addFoundryHooks();
    const update = () => note.updateMarker({ id: "n", item });
    note.updateAll = update;
    update();
    note.onClick({}, item);
    openJournal(entry);
    assert.equal(opens, 0);
    assert.equal(note.ids.size, 0);
    allowed = true;
    update();
    assert.equal(note.scalableLabels.length, 1);
    note.onClick({}, item);
    assert.equal(opens, 1);
    allowed = false;
    hooks.updateJournalEntry();
    assert.equal(note.scalableLabels.length, 0);
    assert.equal(note.scalableFeatures.length, 0);
    allowed = true;
    item.pageId = "secret";
    item.page = { testUserPermission: () => false };
    assert.equal(note._itemVisible({ item }), false);
    item.page = entry;
    item.object = { isVisible: false };
    assert.equal(note._itemVisible({ item }), false);
    game.user.isGM = true;
    assert.equal(note._itemVisible({ item }), true);
});

test("scene pins without a journal are visible to players", () => {
    game.user = { role: 1, isGM: false };
    const item = { id: "n", parent: { id: "s" }, entry: null, label: "Camp", x: 1, y: 1 };
    const note = Object.assign(Object.create(Note.prototype), {
        ids: new Set(), labels: [], features: [], scalableLabels: [], scalableFeatures: [],
        _createImage() {}, mapMarkers: { scene: { id: "s", notes: new Map([["n", item]]) },
            map: { getSource() {} }, sceneToLngLat: () => ({ lng: 1, lat: 2 }) }
    });
    note.updateMarker({ id: "n", item });
    assert.equal(note.scalableFeatures.length, 1);
    assert.equal(note.scalableLabels[0].properties.label, "Camp");
    note.onClick({}, item);
    // Other reasons to hide a pin still apply.
    for (const [key, value] of [["hidden", true], ["object", { isVisible: false }]]) {
        item[key] = value;
        note.updateMarker({ id: "n", item });
        assert.equal(note.scalableFeatures.length, 0);
        assert.equal(note.scalableLabels.length, 0);
        delete item[key];
        note.updateMarker({ id: "n", item });
        assert.equal(note.scalableFeatures.length, 1);
    }
});

function tokenFixture(item) {
    const hooks = {};
    item.parent = { id: "s" };
    // Foundry collections are Maps with array-style helpers.
    const tokens = new Map([["t", item]]);
    tokens.map = fn => [...tokens.values()].map(fn);
    const token = Object.assign(Object.create(Token.prototype), {
        ids: new Set(), labels: [], features: [], scalableLabels: [], scalableFeatures: [],
        _createImage() {}, mapMarkers: { scene: { id: "s", tokens },
            map: { getSource() {} }, sceneToLngLat: () => ({ lng: 1, lat: 2 }),
            addFoundryHook: (key, fn) => { hooks[key] = fn; } }
    });
    token.addFoundryHooks();
    return { token, hooks, label: () => token.scalableLabels[0]?.properties.label ?? null };
}

test("token names follow the display mode for players and stay visible to the GM", () => {
    const { NONE, CONTROL, OWNER_HOVER, HOVER, OWNER, ALWAYS } = CONST.TOKEN_DISPLAY_MODES;
    const item = { id: "t", name: "Secret villain", x: 1, y: 1 };
    const { token } = tokenFixture(item);
    const visible = (isGM, isOwner, isSecret = false) => {
        game.user = { role: isGM ? 4 : 1, isGM };
        Object.assign(item, { isOwner, isSecret });
        return [NONE, CONTROL, OWNER_HOVER, HOVER, OWNER, ALWAYS].filter(mode => {
            item.displayName = mode;
            const name = token.getName("t");
            assert.ok(name === null || name === "Secret villain");
            return name !== null;
        });
    };
    assert.deepEqual(visible(false, false), [HOVER, ALWAYS]);
    assert.deepEqual(visible(false, true), [CONTROL, OWNER_HOVER, HOVER, OWNER, ALWAYS]);
    assert.deepEqual(visible(false, false, true), []);
    assert.deepEqual(visible(true, true), [NONE, CONTROL, OWNER_HOVER, HOVER, OWNER, ALWAYS]);
    assert.equal(token.getName("missing"), null);
});

test("token changes on another scene never touch the open map", () => {
    game.user = { role: 4, isGM: true };
    foundry.utils.hasProperty = () => false;
    const item = { id: "t", name: "Here", x: 1, y: 1 };
    const { token, hooks } = tokenFixture(item);
    const shown = () => token.scalableFeatures.map(f => f.properties.id);
    const foreign = id => ({ id, name: "Elsewhere", parent: { id: "other" }, x: 5, y: 5 });
    const positions = [];
    token.sceneToLngLat = (x, y) => { positions.push([x, y]); return { lng: x, lat: y }; };
    hooks.createToken(foreign("x"));
    hooks.updateToken(foreign("x"), { x: 5 });
    hooks.refreshToken({ document: foreign("x") });
    assert.deepEqual(shown(), []);
    hooks.createToken(item);
    // Copied scenes can share token ids, so the same id may exist twice.
    hooks.updateToken(foreign("t"), { x: 5 });
    hooks.refreshToken({ document: foreign("t") });
    hooks.deleteToken(foreign("t"));
    assert.deepEqual(shown(), ["t"]);
    assert.deepEqual(positions, [[1, 1]]);
    item.x = 2;
    hooks.updateToken(item, { x: 2 });
    assert.deepEqual(token.scalableFeatures[0].geometry.coordinates, [2, 1]);
    hooks.deleteToken(item);
    assert.deepEqual(shown(), []);
});

test("changing the name display mode or actor ownership updates the token label in place", () => {
    game.user = { role: 1, isGM: false };
    foundry.utils.hasProperty = () => false;
    const { ALWAYS, NONE, OWNER } = CONST.TOKEN_DISPLAY_MODES;
    const item = { id: "t", name: "Guard", displayName: ALWAYS, isOwner: false, x: 1, y: 1 };
    const { token, hooks, label } = tokenFixture(item);
    hooks.createToken(item);
    assert.equal(label(), "Guard");
    item.displayName = NONE;
    hooks.updateToken(item, { displayName: NONE });
    assert.equal(label(), null);
    assert.equal(token.scalableFeatures.length, 1);
    item.displayName = OWNER;
    hooks.updateToken(item, { displayName: OWNER });
    assert.equal(label(), null);
    item.isOwner = true;
    hooks.updateActor({}, { ownership: { player: 3 } });
    assert.equal(label(), "Guard");
    item.isOwner = false;
    hooks.updateActor({}, { ownership: { player: 0 } });
    assert.equal(label(), null);
    assert.equal(token.scalableFeatures.length, 1);
});

test("create, drag and delete preserve other synchronized marker changes", async () => {
    const { marker, scene } = fixture(Custom);
    await marker.commitRecord("custom-markers", "2", { id: "2", lng: 1, lat: 1 }, "create");
    await marker.loadFromScene();
    marker.dragging = { id: "2", active: true, position: { lng: 30, lat: 60 } };
    scene.rows[1].label = "Updated elsewhere";
    await marker.loadFromScene();
    const canvas = { style: {} };
    marker.mapMarkers.map = { dragPan: { enable() {} }, getCanvas: () => canvas };
    marker.onRelease();
    await marker._write;
    assert.deepEqual(scene.rows[1], { id: "2", lng: 30, lat: 60, label: "Updated elsewhere" });
    await marker.deleteMarker("2", { confirm: false });
    assert.equal(scene.rows.length, 1);
    assert.equal(scene.rows[0].id, "1");
});

test("cancelled and confirmed delete actions resolve independently", async () => {
    const { marker, scene, dialogs } = fixture(Path);
    await marker.loadFromScene();
    const first = marker.deletePath("1");
    await Promise.resolve();
    const cancel = dialogs.windows.get("delete:path:1");
    cancel.close();
    assert.equal(await first, false);
    assert.equal(scene.rows.length, 1);
    const second = marker.deletePath("1");
    await Promise.resolve();
    const dialog = dialogs.windows.get("delete:path:1");
    dialog.submit("yes", {});
    dialog.close();
    assert.equal(await second, true);
    assert.deepEqual(scene.rows, []);
});

test("path drawing suppresses dragging and a single topmost object owns a drag", () => {
    const mm = Object.create(MapMarkers.prototype);
    const custom = Object.create(Custom.prototype);
    const path = Object.create(Path.prototype);
    const token = Object.create(Token.prototype);
    mm.markers = [token, path, custom];
    mm._featuresAt = () => ({ [custom.iconImgLayerID]: [{ properties: { id: "marker" } }],
        [token.layerID]: [{ properties: { id: "token" } }] });
    const grabbed = [];
    for (const m of [custom, token]) {
        m.onGrab = (_, props) => { grabbed.push(props.id); m.dragging = props; };
        m.onRelease = () => { grabbed.push("released"); };
    }
    const event = { originalEvent: { button: 0 } };
    path.isDrawingMode = true;
    mm._onMouseDown(event);
    assert.deepEqual(grabbed, []);
    path.isDrawingMode = false;
    mm._onMouseDown(event);
    mm._onMouseUp(event);
    assert.deepEqual(grabbed, ["marker", "released"]);
});

test("a map that finishes loading after teardown cannot attach to the next scene", async () => {
    const { MapSession } = await import("../scripts/map.js");
    let loaded, removed = 0, attachments = 0;
    const engine = { Map: class {
        keyboard = { disable() {} };
        dragRotate = { disable() {} };
        on() {}
        once(event, callback) { if (event === "load") loaded = callback; }
        remove() { removed++; }
    } };
    const session = new MapSession({}, { mode: "local" }, () => attachments++, () => {}, async () => ({engine}));
    await session.start();
    session.close();
    assert.equal(removed, 1);
    loaded();
    assert.equal(attachments, 0);
});

test("reuses a pending Wiki tab for a numeric fid, including zero", async () => {
    access = "all";
    const tabs = [];
    window.open = () => {
        const tab = { focus() {this.focused = true;}, close(){this.closed = true;},
            location: {replace: value => { tab.url = value; }} };
        tabs.push(tab);
        return tab;
    };
    const wiki = new Wiki({lookup: async fid => "https://pathfinderwiki.com/wiki/Test" + fid});
    const event = { originalEvent: { altKey: true } };
    const features = [{properties:{ fid:0 }}];
    assert.equal(wiki.handleClick(event, features), true);
    assert.equal(wiki.handleClick(event, features), true);
    await Promise.resolve();
    assert.equal(tabs.length, 1);
    assert.equal(tabs[0].url, "https://pathfinderwiki.com/wiki/Test0");
    assert.equal(tabs[0].focused, true);
    wiki.destroy();
});

// Alt-click on a feature that carries a direct link or a numeric article id.
function wikiClick({ open, agent, lookup, properties }) {
    access = "all";
    game.user = { role: 4, isGM: true };
    const opened = [], saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { value: { userAgent: agent ?? "Chrome/159.0.0.0" }, configurable: true });
    window.open = (href, target) => { opened.push([href, target]); return open(href); };
    const wiki = new Wiki({ lookup, dialogs: new SceneDialogs() });
    wiki.handleClick({ originalEvent: { altKey: true } }, [{ properties }]);
    return { wiki, opened, restore: () => Object.defineProperty(globalThis, "navigator", saved) };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const desktopApp = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FoundryVirtualTabletop/14.371.0 Chrome/146.0.0.0 Electron/41.0.0 Safari/537.36";

test("the Foundry desktop app receives the article address, never a blank tab", async () => {
    // The app denies every window and hands web addresses to the system browser.
    warnings.length = 0;
    const article = "https://pathfinderwiki.com/wiki/Oppara";
    for (const setup of [{ properties: { link: article } },
        { properties: { fid: 7 }, lookup: async () => article }]) {
        const { wiki, opened, restore } = wikiClick({ ...setup, agent: desktopApp, open: () => null });
        try {
            await settle();
            assert.deepEqual(opened, [[article, "_blank"]]);
            assert.equal(wiki.mapMarkers.dialogs.windows.size, 0);
            assert.deepEqual(warnings, []);
            // A second click opens the article again: there is no tab to focus.
            wiki.handleClick({ originalEvent: { altKey: true } }, [{ properties: setup.properties }]);
            assert.equal(opened.length, 2);
        } finally { restore(); }
    }
});

test("a blocked tab turns into a dialog with an ordinary link", async () => {
    const article = "https://pathfinderwiki.com/wiki/Taldor_%26_Friends?a=1&b=%22";
    for (const setup of [{ properties: { link: article } },
        { properties: { fid: 8 }, lookup: async () => article }]) {
        const { wiki, restore } = wikiClick({ ...setup, open: () => null });
        try {
            await settle();
            const [dialog] = wiki.mapMarkers.dialogs.windows.values();
            assert.match(dialog.options.content, /<a href="https:\/\/pathfinderwiki\.com\/wiki\/Taldor_%26_Friends\?a=1&amp;b=%22" target="_blank" rel="noopener noreferrer">/);
            wiki.mapMarkers.dialogs.closeAll();
        } finally { restore(); }
    }
    const lang = JSON.parse(readFileSync(new URL("../languages/en.json", import.meta.url)));
    for (const key of ["ATLAS.dialog.wikiLink.title", "ATLAS.dialog.wikiLink.body"]) assert.ok(lang[key]);
});

for (const [Type, kind] of [[Custom, "markers"], [Path, "paths"]]) {
    test(kind + " manager stays open after panning, editing and deleting", async () => {
        const { marker, dialogs } = fixture(Type);
        const flights = [];
        marker.mapMarkers.map = { getZoom: () => 6, flyTo: options => flights.push(options),
            getContainer: () => ({ getBoundingClientRect: () => ({ left: 0, right: 1600, top: 0, bottom: 900 }) }) };
        await marker.loadFromScene();
        marker.showManager();
        await Promise.resolve();
        const manager = dialogs.windows.get("manager:" + kind);
        let click;
        const list = {};
        manager.element = { on: (_event, _selector, fn) => { click = fn; }, find: () => ({ html() {} }),
            querySelector: () => list, getBoundingClientRect: () => ({ left: 300, right: 860, top: 200, bottom: 700 }) };
        marker._wireManagerActions(manager.element, manager);
        const press = action => click({ preventDefault() {},
            currentTarget: { dataset: { atlasAction: action }, closest: () => ({ dataset: { id: "1" }, remove() {} }) } });
        await press("pan-to");
        assert.equal(manager.rendered, true);
        // The manager covers the middle, so the target goes to the wider free side.
        const [lng, lat] = Type === Path ? [3, 4] : [1, 1];
        assert.deepEqual(flights[0].center, [lng - ((860 + 1600) / 2 - 800) * 360 / (512 * 2 ** 6), lat]);
        await press("edit");
        assert.equal(manager.rendered, true);
        assert.ok(dialogs.windows.get((Type === Path ? "path" : "marker") + ":1"));
        const removal = press("delete");
        await settle();
        const question = [...dialogs.windows].find(([key]) => key.startsWith("delete:"))[1];
        question.submit("yes", {});
        await removal;
        await marker.loadFromScene();
        assert.equal(manager.rendered, true);
        assert.match(list.innerHTML, /globe-manager-empty/);
        dialogs.closeAll();
    });
}

test("panning keeps the target centered when the manager does not cover it", () => {
    let flight, zoom = 6;
    const marker = Object.assign(Object.create(Custom.prototype), { mapMarkers: { map: { flyTo: o => { flight = o; }, getZoom: () => zoom,
        getContainer: () => ({ getBoundingClientRect: () => ({ left: 0, right: 1600, top: 0, bottom: 900 }) }) } } });
    const at = (left, right, top, bottom) => ({ element: { getBoundingClientRect: () => ({ left, right, top, bottom }) } });
    marker.panBeside(at(20, 560, 100, 600), [1, 2]);
    assert.deepEqual(flight, { center: [1, 2], duration: 800 });
    marker.panBeside(at(900, 1500, 100, 600), [1, 2]);
    assert.deepEqual(flight.center, [1, 2]);
    marker.panBeside(at(700, 1400, 100, 600), [1, 2]);
    assert.deepEqual(flight.center, [1 + 450 * 360 / (512 * 2 ** 6), 2]);
    marker.panBeside(at(50, 1550, 100, 600), [1, 2]);
    assert.deepEqual(flight.center, [1, 2], "a small screen leaves no useful side");
    // The globe needs a larger turn than the flat map, but never past the horizon.
    zoom = 3;
    marker.panBeside(at(700, 1400, 100, 600), [1, 2]);
    assert.ok(Math.abs(Math.sin((flight.center[0] - 1) * Math.PI / 180) - 450 * 2 * Math.PI / 4096) < 1e-9);
    zoom = 1;
    marker.panBeside(at(700, 1400, 100, 600), [1, 2]);
    assert.ok(flight.center[0] - 1 < 45);
    marker.mapMarkers.is2D = true;
    zoom = 3;
    marker.panBeside(at(700, 1400, 100, 600), [1, 2]);
    assert.deepEqual(flight.center, [1 + 450 * 360 / 4096, 2]);
});

test("markers, paths, pins and tokens disappear when the planet is small and return", async () => {
    game.user = { role: 4, isGM: true };
    const before = { hooks: globalThis.Hooks, get: game.settings.get, info: ui.notifications.info };
    const layers = new Map(), sources = new Map(), on = {}, view = { zoom: 3, lat: 32 }, infos = [];
    let changes = 0, flight;
    const map = {
        on: (name, fn) => (on[name] ??= []).push(fn), off() {}, remove() {}, hasImage: () => true, setProjection() {},
        getCanvas: () => Object.assign(new EventTarget(), { style: {} }), getContainer: () => ({ getBoundingClientRect: () => ({ left: 0, right: 1600, top: 0, bottom: 900 }) }),
        getZoom: () => view.zoom, getCenter: () => ({ lng: 0, lat: view.lat }), flyTo: options => { flight = options; },
        getLayer: id => layers.get(id), removeLayer: id => layers.delete(id),
        addLayer: layer => { assert.ok(!layers.has(layer.id)); layers.set(layer.id, { ...layer, visibility: layer.layout?.visibility ?? "visible" }); },
        setLayoutProperty: (id, key, value) => { assert.equal(key, "visibility"); layers.get(id).visibility = value; changes++; },
        getSource: id => sources.get(id), addSource: id => sources.set(id, { setData() {} }), removeSource: id => sources.delete(id),
        getStyle: () => ({ layers: [...layers.values()] }), getLayoutProperty: (id, key) => layers.get(id).layout?.[key], setPaintProperty() {}
    };
    // The map's own layers and the shape being drawn stay.
    for (const id of new Wiki({ map }).layerIDs) layers.set(id, { id, visibility: "visible" });
    const kept = id => /^(location|symbol)|(path|region)-preview/.test(id);
    const scene = { id: "s", padding: 0, width: 4000, height: 2000, grid: { sizeX: 0 }, rows: [], tokens: [], notes: [],
        getFlag() { return this.rows; }, async setFlag(_mod, _key, rows) { this.rows = rows; } };
    const look = (zoom, lat = 32) => {
        Object.assign(view, { zoom, lat });
        for (const fn of on.move) fn();
        const ours = [...layers.values()].filter(layer => !kept(layer.id) && layer.id !== "planet-label"), shown = ours.filter(layer => layer.visibility === "visible");
        assert.equal(ours.length, 17);
        assert.ok(shown.length === 0 || shown.length === ours.length, "all together");
        assert.ok([...layers.values()].filter(layer => kept(layer.id)).every(layer => layer.visibility === "visible"));
        return shown.length > 0;
    };
    let markers;
    try {
        globalThis.Hooks = { on() {}, off() {} };
        globalThis.canvas = { app: { view: { style: {} } } };
        game.settings.get = () => "solid";
        ui.notifications.info = key => infos.push(key);
        // A map that opens far out, for example after a change of the source, starts without them.
        view.zoom = 1;
        markers = new MapMarkers(map, scene, "globe", null, { is2D: false });
        assert.equal(look(1), false);
        assert.equal(look(3), true);
        changes = 0;
        assert.equal(look(2.5), true);
        assert.equal(changes, 0, "layers change only when the limit is crossed");
        assert.equal(look(1.2), false);
        // The globe lowers the zoom towards the poles while the planet keeps its size.
        assert.equal(look(2.2, 10), true);
        assert.equal(look(-0.44, 80.9), true);
        assert.equal(look(-1.5, 80.9), false);
        // The flat map has the same scale everywhere on the screen.
        assert.equal(look(1.9), true);
        markers.toggleProjection();
        assert.equal(look(1.9), false);
        assert.equal(look(2.1, 80), true);
        markers.toggleProjection();
        // One name replaces those of the map on a small globe, but never on the flat map.
        const planet = () => layers.get("planet-label").visibility;
        assert.equal(planet(), "none");
        look(0.7);
        assert.equal(planet(), "visible");
        markers.toggleProjection();
        assert.equal(planet(), "none");
        markers.toggleProjection();
        assert.equal(planet(), "visible");
        look(-1.7, 80.9);
        assert.equal(planet(), "visible");
        look(-1.6, 80.9);
        assert.equal(planet(), "none");

        // Actions from far out must not end with nothing on the map.
        const custom = markers.markers.find(m => m instanceof Custom);
        const dialog = { element: { getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 100 }) } };
        look(1);
        custom.panBeside(dialog, [10, 76]);
        assert.deepEqual(flight, { center: [10, 76], duration: 800, zoom: 3 });
        await custom.commitRecord("custom-markers", "1", { id: "1", label: "A" }, "create");
        assert.deepEqual(infos, ["ATLAS.notification.zoomIn"]);
        await custom.commitRecord("custom-markers", "1", { label: "B" });
        look(3);
        custom.panBeside(dialog, [10, 76]);
        assert.deepEqual(flight, { center: [10, 76], duration: 800 });
        await custom.commitRecord("custom-markers", "2", { id: "2", label: "C" }, "create");
        assert.equal(infos.length, 1);
    } finally {
        markers?.destroy();
        delete globalThis.canvas;
        globalThis.Hooks = before.hooks;
        game.settings.get = before.get;
        ui.notifications.info = before.info;
    }
});

test("a small globe shows one name in the middle instead of the names of the map", () => {
    const layers = new Map([
        { id: "ocean", type: "fill", source: "golarion" }, { id: "nations", type: "symbol", source: "golarion" },
        { id: "off", type: "symbol", source: "golarion", layout: { visibility: "none" } }, { id: "pins", type: "symbol", source: "scene" }
    ].map(layer => [layer.id, { ...layer, layout: { ...layer.layout } }]));
    const center = { lng: 0, lat: 0 }, data = [];
    let zoom = 3, shift, changes = 0;
    const map = {
        getStyle: () => ({ layers: [...layers.values()] }), getLayoutProperty: (id, key) => layers.get(id).layout[key],
        setLayoutProperty: (id, key, value) => { layers.get(id).layout[key] = value; changes++; },
        addSource() {}, getSource: () => ({ setData: value => data.push(value) }), addLayer: layer => layers.set(layer.id, layer),
        getCenter: () => center, getZoom: () => zoom, setPaintProperty: (id, key, value) => { assert.deepEqual([id, key], ["planet-label", "text-translate"]); shift = value; }
    };
    const { localize } = game.i18n, planet = lang => JSON.parse(readFileSync(new URL(`../languages/${lang}.json`, import.meta.url)))["ATLAS.planet"];
    // The name follows the language of the interface.
    game.i18n.localize = key => key === "ATLAS.planet" ? planet("ru") : key;
    const label = new PlanetLabel(map);
    game.i18n.localize = localize;
    assert.deepEqual(["en", "ru"].map(planet), ["Golarion", "Голарион"]);
    const visible = () => [...layers.values()].filter(layer => layer.layout.visibility !== "none").map(layer => layer.id);
    const update = diameter => { zoom = Math.log2(diameter * Math.PI / 512 * Math.cos(center.lat * Math.PI / 180)); label.update(diameter); };

    update(900);
    assert.deepEqual(visible(), ["ocean", "nations", "pins"]);
    assert.equal(changes, 0, "nothing to do on a big globe");
    update(200);
    assert.deepEqual(visible(), ["ocean", "pins", "planet-label"]);
    assert.equal(layers.get("planet-label").layout["text-field"], "Голарион");
    // The letters shrink with the planet but stay readable, and the word stays on the disc.
    assert.equal(data.at(-1).properties.size, 30);
    update(80);
    assert.equal(data.at(-1).properties.size, 12);
    update(41);
    assert.equal(data.at(-1).properties.size, 10);

    // The point never moves, only its shift, which turns with the globe at once.
    const sent = data.length;
    const middle = () => [shift[0] / (512 * 2 ** zoom) * 360, 360 / Math.PI * Math.atan(Math.exp(-shift[1] / (512 * 2 ** zoom) * 2 * Math.PI)) - 90];
    for (const [lng, lat] of [[0, 0], [35, -7], [-179, 60], [179.9, -84]]) {
        Object.assign(center, { lng, lat });
        update(41);
        const [x, y] = middle();
        assert.ok(Math.abs(x - lng) < 1e-6 && Math.abs(y - lat) < 1e-6, `${lng}, ${lat}`);
    }
    assert.equal(data.length, sent);

    // The names come back as they were, also on the flat map.
    update(327);
    assert.deepEqual(visible(), ["ocean", "nations", "pins"]);
    update(100);
    label.update(Infinity);
    assert.deepEqual(visible(), ["ocean", "nations", "pins"]);
});

test("path lengths are shown in kilometers or miles without changing the saved path", () => {
    const before = { get: game.settings.get, i18n: game.i18n }, labels = [];
    const text = lang => JSON.parse(readFileSync(new URL(`../languages/${lang}.json`, import.meta.url)));
    const use = (lang, units) => {
        const texts = text(lang);
        game.settings.get = (_, key) => { assert.equal(key, "distanceUnits"); return units; };
        game.i18n = { lang, localize: key => texts[key], format: (key, { distance }) => texts[key].replace("{distance}", distance) };
    };
    const saved = [{ id: "1", label: "Road", points: [[0, 0], [10, 0]], totalDistance: 1609.344 }];
    const manager = { rendered: true, element: { querySelector: () => manager }, innerHTML: "" };
    const path = Object.assign(Object.create(Path.prototype), { mapMarkers: {
        map: { getSource: id => ({ setData: data => { if (id === "path-label-source") labels.push(data.features[0].properties.label); } }) },
        scene: { getFlag: () => saved }, dialogs: { windows: new Map([["manager:paths", manager]]) } } });
    try {
        use("en", "km");
        assert.deepEqual([0, 0.4567, 1, 1234.56].map(km => path._formatDistance(km)), ["0 m", "457 m", "1.0 km", "1234.6 km"]);
        path.refreshDistances();
        use("en", "mi");
        assert.deepEqual([0.3048, 1.609344, 160.9344].map(km => path._formatDistance(km)), ["1000 ft", "1.0 mi", "100.0 mi"]);
        path.refreshDistances();
        assert.match(manager.innerHTML, />1000\.0 mi</, "an open list changes too");
        use("ru", "km");
        assert.equal(path._formatDistance(12.34), "12,3 км");
        use("ru", "mi");
        path.refreshDistances();
        assert.deepEqual(labels, ["Road\n1609.3 km", "Road\n1000.0 mi", "Road\n1000,0 мили"]);
        assert.equal(saved[0].totalDistance, 1609.344);
    } finally {
        game.settings.get = before.get;
        game.i18n = before.i18n;
    }
});

test("marker, path, pin and token labels hide instead of overlapping", () => {
    game.user = { role: 4, isGM: true };
    const get = game.settings.get;
    game.settings.get = () => "solid";
    const layers = new Map(), sources = new Map();
    const map = { hasImage: () => true, getLayer: id => layers.get(id), getSource: id => sources.get(id),
        addLayer: layer => layers.set(layer.id, layer), addSource: id => sources.set(id, { setData(data) { this.data = data; } }) };
    const make = Type => Object.assign(Object.create(Type.prototype), { mapMarkers: { map } });
    try {
        make(Token)._createSourceLayers();
        make(Note)._createSourceLayers();
        make(Path)._createLayers();
        const custom = make(Custom);
        custom._createLayers();
        const labels = [...layers.values()].filter(layer => layer.layout?.["text-field"]);
        assert.equal(labels.length, 6);
        for (const { id, layout } of labels) {
            assert.equal(layout["text-allow-overlap"], false, id);
            assert.equal(layout["text-ignore-placement"], false, id);
        }
        // Between icons and text, only the text gives way.
        assert.equal(layers.get(custom.iconSdfLayerID).layout["icon-allow-overlap"], true);
        // A label-only marker would vanish completely, so it is placed first.
        custom.data = [{ id: "a", label: "A", lng: 0, lat: 0 }, { id: "b", label: "B", lng: 0, lat: 0, hideIcon: true }];
        custom._refreshFeatures();
        assert.deepEqual(sources.get(custom.labelSourceID).data.features.map(f => f.properties.labelOnly), [false, true]);
        assert.deepEqual(layers.get(custom.labelLayerID).layout["symbol-sort-key"], ["case", ["get", "labelOnly"], 0, 1]);
        assert.deepEqual(markerModule.labelAround(1)["text-variable-anchor-offset"].slice(0, 2), ["top", [0, 1]]);
    } finally { game.settings.get = get; }
});

test("a journal entry is chosen from a list, and a deleted one is kept", () => {
    const before = { i18n: game.i18n, journal: game.journal };
    const texts = JSON.parse(readFileSync(new URL("../languages/en.json", import.meta.url)));
    const nations = { name: "Nations", ancestors: [] }, cheliax = { name: "Cheliax & Co", ancestors: [nations] };
    try {
        game.i18n = { lang: "en", localize: key => texts[key], format: (key, { id }) => texts[key].replace("{id}", id) };
        game.journal = journals({ id: "j3", name: "Chapter 10", folder: cheliax }, { id: "j1", name: "Zon-Kuthon" },
            { id: "j2", name: "Chapter 2", folder: cheliax }, { id: "j4", name: "<b>Andoran</b>", folder: nations }, { id: "j5", name: "Absalom" });
        const html = value => journalFieldHtml({ labelText: "Journal", value });
        const options = text => [...text.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)|<optgroup label="([^"]*)">/g)]
            .map(([, id, selected, name, group]) => group ? [group] : [id, name, ...selected ? ["*"] : []]);
        assert.deepEqual(options(html("j2")), [["", "None"], ["j5", "Absalom"], ["j1", "Zon-Kuthon"],
            ["Nations"], ["j4", "&lt;b&gt;Andoran&lt;/b&gt;"], ["Nations / Cheliax &amp; Co"], ["j2", "Chapter 2", "*"], ["j3", "Chapter 10"]]);
        // Saving another field of the marker must not drop the link.
        assert.deepEqual(options(html('gone"')).slice(0, 2), [["", "None"], ["gone&quot;", "Deleted entry (gone&quot;)", "*"]]);
        for (const none of [null, undefined, ""]) assert.deepEqual(options(html(none))[0], ["", "None", "*"]);
        const form = Object.create(Custom.prototype)._buildForm({ journalId: "j1" });
        assert.match(form, /<select name="journalId">/);
        assert.match(form, /value="j1" selected/);
    } finally { Object.assign(game, before); }
});

test("starting and leaving path drawing rebuilds the toolbar", () => {
    game.user = { role: 4, isGM: true };
    const calls = [], info = ui.notifications.info;
    ui.controls = { render: options => calls.push(options) };
    ui.notifications.info = () => {};
    const path = Object.assign(Object.create(Path.prototype), { mapMarkers: { wiki: { refreshHover() {} },
        map: { dragPan: { enable() {}, disable() {} }, getSource() {} } } });
    try {
        path.toggleDrawMode();
        path.cancelDrawing();
        // Without a reset Foundry 14 keeps the old title and icon of the tool.
        assert.deepEqual(calls, [{ reset: true }, { reset: true }]);
    } finally { ui.notifications.info = info; delete ui.controls; }
});

test("only one object is drawn at a time, and the keys and the right button end it", async () => {
    const mm = Object.create(MapMarkers.prototype);
    const log = [];
    const drawer = name => ({ isDrawingMode: false, onContextMenu: () => log.push("menu"),
        finishDrawing() { log.push("finish " + name); this.isDrawingMode = false; }, cancelDrawing() { log.push("cancel " + name); this.isDrawingMode = false; } });
    const region = drawer("region"), path = Object.assign(Object.create(Path.prototype), { mapMarkers: mm, isDrawingMode: false });
    const info = ui.notifications.info;
    game.user = { role: 4, isGM: true };
    Object.assign(mm, { markers: [path, region], wiki: { refreshHover() {} }, _featuresAt: () => ({}),
        map: { dragPan: { enable() {}, disable() {} }, getSource() {} } });
    ui.controls = { render() {} };
    ui.notifications.info = () => {};
    const press = (key, target) => {
        let stopped = false;
        mm._onKeyDown({ key, target, stopPropagation: () => { stopped = true; } });
        return stopped;
    };
    const rightClick = () => mm._onContextMenu({ originalEvent: { preventDefault() {} } });
    try {
        assert.equal(mm.drawing, null);
        assert.equal(press("Escape"), false, "Foundry handles the key when nothing is drawn");
        region.isDrawingMode = true;
        path.toggleDrawMode();
        assert.deepEqual(log.splice(0), ["finish region"]);
        assert.equal(mm.drawing, path);
        // The same keys in a field of a window belong to that window.
        assert.equal(press("Enter", { closest: () => ({}) }), false);
        assert.equal(press("a"), false);
        assert.equal(mm.drawing, path);
        assert.equal(press("Enter"), true);
        assert.equal(mm.drawing, null);
        region.isDrawingMode = true;
        assert.equal(press("Escape"), true);
        region.isDrawingMode = true;
        rightClick();
        assert.deepEqual(log.splice(0), ["cancel region", "cancel region"]);
        rightClick();
        assert.deepEqual(log, ["menu"]);
    } finally { ui.notifications.info = info; delete ui.controls; }
});
