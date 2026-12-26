import test from "node:test";
import assert from "node:assert/strict";
import { MapMarkers } from "../scripts/markers-on-globe.js";
import { Region } from "../scripts/markers/index.js";
import { REGION_DEFAULTS } from "../scripts/markers/region.js";
import { Vault, vault } from "../scripts/secrets.js";
import { MAX_RADIUS, distanceKm, moveShape, openLine, regionGeometry } from "../scripts/regions/geometry.js";
import { Localization } from "./i18n.js";

const clone = data => JSON.parse(JSON.stringify(data));
const settings = { showRegions: true, browserKeys: {} }, scenes = [];
// Another GM comes first when Foundry has to choose one, but is somewhere else.
const boss = { isGM: true, active: true, viewedScene: "elsewhere", isSelf: false }, me = { isGM: true, active: true, viewedScene: "s", isSelf: true };
globalThis.game = {
    user: { isGM: true }, users: { getDesignatedUser: condition => [boss, me].find(condition) ?? null }, world: { id: "w" }, modules: new Map(), scenes: { contents: scenes },
    settings: { get: (_id, key) => settings[key], set: async (_id, key, value) => { settings[key] = value; } },
    i18n: new Localization()
};
const warnings = [];
globalThis.ui = { notifications: { warn: key => warnings.push(key), info() {}, error() {} } };
class ForcedDeletion {}
let ids = 0;
// The world folder on the server. `fail` names a step that goes wrong.
const disk = { files: new Map(), exists: false, private: false, leaked: false, fail: null };
const FilePicker = {
    async createDirectory(_source, folder) {
        assert.equal(folder, "worlds/w/atlas-overlay");
        if (disk.exists || disk.fail === "folder") throw Error("EEXIST");
        disk.exists = true;
    },
    async configurePath(_source, _folder, { private: mark }) { if (disk.fail !== "private") disk.private = mark; },
    async browse() {
        if (!disk.exists) throw Error("The folder does not exist");
        return { files: [...disk.files.keys()], private: disk.private };
    },
    async upload(_source, folder, file) {
        if (disk.fail === "upload") return false;
        // Foundry would save it. The folder has to be closed before the key arrives.
        disk.leaked ||= !disk.private;
        const path = `${folder}/${file.name}`;
        disk.files.set(path, disk.fail === "content" ? "{}" : await file.text());
        return { path };
    }
};
globalThis.fetch = async path => ({ ok: disk.files.has(path), json: async () => JSON.parse(disk.files.get(path)) });
globalThis.foundry = { data: { operators: { ForcedDeletion } }, applications: { apps: { FilePicker: { implementation: FilePicker } } }, utils: {
    deepClone: clone, randomID: () => "id" + ids++, getRoute: path => path,
    hasProperty: (object, path) => path.split(".").reduce((value, key) => value?.[key], object) !== undefined
} };
// Foundry merges nested objects and replaces everything else, arrays too.
function merge(target, changes) {
    for (const [key, value] of Object.entries(changes)) {
        if (value instanceof ForcedDeletion) delete target[key];
        else if (value?.constructor === Object) merge(target[key] ??= {}, value);
        else target[key] = clone(value);
    }
}

// A scene that tells every open map about a change, as Foundry does.
function world(regions, hiddenRegions) {
    const hooks = [], flags = { "custom-markers": [{ id: "m" }], paths: [{ id: "p" }], ...regions && { regions }, ...hiddenRegions && { hiddenRegions } };
    const scene = { id: "s", writes: [], getFlag: (_id, key) => flags[key], async update(changes) {
        scene.writes.push(changes);
        await Promise.resolve();
        if (scene.offline) throw Error("offline");
        merge({ flags: { "atlas-overlay": flags } }, changes);
        for (const fn of hooks) fn(scene, changes);
    } };
    scenes.splice(0, 1, scene);
    const client = () => {
        const layers = new Map([["ocean", { id: "ocean", type: "fill", source: "golarion" }], ["names", { id: "names", type: "symbol", source: "golarion" }]]);
        const order = [...layers.keys()], sources = {}, canvas = { style: {} };
        const map = {
            canvas, layers, order, sources, getCanvas: () => canvas, dragPan: { enable() { this.off = false; }, disable() { this.off = true; } },
            getStyle: () => ({ layers: order.map(id => layers.get(id)) }), getLayer: id => layers.get(id),
            addLayer: (layer, before) => { layers.set(layer.id, layer); order.splice(before ? order.indexOf(before) : order.length, 0, layer.id); },
            addSource: (id, { data }) => { sources[id] = { data, setData(next) { this.data = next; } }; }, getSource: id => sources[id],
            setLayoutProperty: (id, key, value) => { layers.get(id).layout[key] = value; }, unproject: ({ x, y }) => ({ lng: x, lat: y })
        };
        const mapMarkers = Object.assign(Object.create(MapMarkers.prototype), { map, scene, isFar: false, addFoundryHook: (_name, fn) => hooks.push(fn) });
        mapMarkers.markers = [mapMarkers.regions = new Region(mapMarkers)];
        mapMarkers.regions.addFoundryHooks();
        mapMarkers.regions.loadFromScene();
        return { map, mapMarkers, regions: mapMarkers.regions, features: () => sources["region-source"].data.features };
    };
    return { flags, scene, client };
}
const circle = { shape: "circle", lng: 10, lat: 50, radius: 100 };
const square = { shape: "polygon", points: [[0, 0], [10, 0], [10, 10], [0, 10]] };

const settle = () => new Promise(resolve => setTimeout(resolve, 20));
// Another browser of a GM, or the same one after a reload.
function newBrowser() {
    vault.keys.clear();
    vault.loaded = false;
    vault._loading = null;
}
function newWorldFolder() {
    newBrowser();
    Object.assign(disk, { files: new Map(), exists: false, private: false, leaked: false, fail: null });
    settings.browserKeys = {};
    scenes.length = 0;
}
async function asPlayer(run) {
    game.user.isGM = false;
    try { return await run(); } finally { game.user.isGM = true; }
}
// Run something that fails, and return the texts that the GM sees.
async function errorsOf(run) {
    const shown = [], { error, warn } = console;
    ui.notifications.error = key => shown.push(key);
    console.error = console.warn = () => {};
    try { await run(); } finally { Object.assign(console, { error, warn }); }
    return shown;
}
// `hidden` is never saved.
const { hidden: _hidden, ...SAVED_DEFAULTS } = REGION_DEFAULTS;

test("regions are created, changed and deleted for every client, other data stays", async () => {
    const { flags, scene, client } = world(), gm = client(), other = client(), player = client();
    const before = clone([flags.paths, flags["custom-markers"]]);
    let changes = 0;
    player.mapMarkers.markers.push({ onRegionsChanged: () => changes++ });
    assert.deepEqual(gm.regions.all, []);

    const id = await gm.regions.create({ ...circle, label: "Shadow Court" });
    assert.deepEqual(flags.regions, { [id]: { ...SAVED_DEFAULTS, ...circle, label: "Shadow Court" } });
    assert.deepEqual(player.regions.get(id), { ...flags.regions[id], id, hidden: false });
    assert.equal(changes, 1);
    const second = await other.regions.create(square);
    // The order depends on the size, not on who came first.
    for (const { regions } of [gm, player]) assert.deepEqual(regions.all.map(region => region.id), [second, id]);

    // Two GMs change one region at once, and each sends only what changed.
    await Promise.all([gm.regions.update(id, { radius: 150 }), other.regions.update(id, { color: "#112233" })]);
    assert.deepEqual(scene.writes.at(-1), { flags: { "atlas-overlay": { regions: { [id]: { color: "#112233" } } } } });
    assert.deepEqual(player.regions.get(id), { ...REGION_DEFAULTS, ...circle, label: "Shadow Court", radius: 150, color: "#112233", id });

    assert.equal(await gm.regions.delete(id), true);
    assert.deepEqual(Object.keys(flags.regions), [second]);
    assert.equal(player.regions.get(id), null);
    // A late change must not bring back a part of a deleted region.
    assert.equal(await other.regions.update(id, { label: "Late" }), false);
    assert.equal(warnings.at(-1), "ATLAS.notification.removed");
    assert.deepEqual(Object.keys(flags.regions), [second]);
    assert.deepEqual([flags.paths, flags["custom-markers"]], before);
});

test("damaged input is not saved, and a damaged record does not hide the others", async () => {
    const { flags, client } = world({ good: circle, empty: {}, half: { radius: 5 }, line: { shape: "polygon", points: [[0, 0], [1, 1]] } });
    const gm = client();
    assert.deepEqual(gm.regions.all.map(region => region.id), ["good"]);
    assert.equal(gm.regions.centerOf({}), null);
    for (const shape of [{ shape: "circle", lng: 0, lat: 0, radius: 0 }, { shape: "circle", lng: NaN, lat: 0, radius: 5 }, { ...square, points: [[0, 0], [1, 1]] }, { shape: "star" }])
        assert.equal(await gm.regions.create(shape), false);
    assert.equal(await gm.regions.update("good", { radius: -1 }), false);
    assert.equal(Object.keys(flags.regions).length, 4);
    const id = await gm.regions.create({ shape: "circle", lng: 190, lat: 95, radius: 1e6 });
    assert.deepEqual([flags.regions[id].lng, flags.regions[id].lat, flags.regions[id].radius], [-170, 90, MAX_RADIUS]);
});

test("a region beyond the edge of the map is not saved, and the GM hears why", async () => {
    const far = { shape: "circle", lng: 0, lat: 87.5, radius: 79 }, row = { shape: "polygon", points: [[0, 86], [20, 88], [40, 87]] };
    const { flags, scene, client } = world({ a: { shape: "circle", lng: 0, lat: 78, radius: 200, label: "A" } }), { regions } = client();
    const refused = async run => {
        warnings.length = 0;
        assert.equal(await run(), false);
        assert.deepEqual(warnings, ["ATLAS.notification.regionOutside"]);
    };
    for (const shape of [far, row]) await refused(() => regions.create(shape));
    for (const patch of [{ lat: 88 }, { lat: 88, label: "B" }]) await refused(() => regions.update("a", patch));
    // Dragged there by its label, it goes back to its place.
    const at = (x, y) => ({ point: { x, y } });
    regions.onGrab(at(0, 78), { id: "a", part: "label" });
    regions.onMouseMove(at(0, 88), []);
    assert.ok(regions.get("a").lat > 87);
    await refused(async () => { regions.onRelease(); await settle(); return false; });
    assert.equal(regions.get("a").lat, 78);
    assert.deepEqual([scene.writes.length, flags.regions.a.lat], [0, 78]);
    // Around the pole or across the edge there is enough to see.
    assert.equal(await regions.update("a", { lat: 88, radius: 500 }), true);
    assert.ok(await regions.create({ ...far, radius: 300 }));
});

test("a region that got beyond the edge of the map can be hidden, brought back and deleted", async () => {
    newWorldFolder();
    const lost = { shape: "circle", lng: 0, lat: 88, radius: 200, label: "Lost" };
    const { flags, client } = world({ a: lost, b: circle }), { regions, features } = client();
    assert.deepEqual(regions.all.map(region => region.id), ["b", "a"]);
    assert.equal(regions.centerOf(regions.get("a")), null);
    assert.ok(features().every(f => f.properties.id === "b"));
    assert.equal(await regions.update("a", { hidden: true }), true);
    assert.deepEqual([Object.keys(flags.regions), regions.get("a").label], [["b"], "Lost"]);
    assert.equal(await regions.update("a", { radius: 1000 }), true);
    assert.ok(regions.centerOf(regions.get("a")));
    assert.equal(await regions.delete("a"), true);
});

test("a polygon whose halves cancel each other out is saved, drawn and listed", async () => {
    const { client } = world(), { regions, features } = client();
    // A symmetric bow tie, and three corners on one line.
    for (const points of [[[0, -10], [20, 10], [20, -10], [0, 10]], [[0, 10], [10, 10], [20, 10]]]) {
        const id = await regions.create({ shape: "polygon", points, label: "X" });
        assert.ok(regions.get(id));
        assert.deepEqual(features().filter(f => f.properties.id === id).map(f => f.properties.part), ["fill", "border", "label"]);
        const [lng, lat] = regions.centerOf(regions.get(id));
        assert.ok(lng >= 0 && lng <= 20 && Math.abs(lat) <= 10.001, `${lng}, ${lat}`);
    }
    // The name of the bow tie lies in one of its halves, not in a corner.
    const [lng, lat] = regionGeometry({ shape: "polygon", points: [[0, -10], [20, 10], [20, -10], [0, 10]] }).center;
    assert.ok(Math.abs(lat) < 9 && (lng < 9 || lng > 11) && lng > 0 && lng < 20, `${lng}, ${lat}`);
});

test("players cannot write, and a failed write is reported", async () => {
    const { flags, scene, client } = world({ a: circle }), { regions } = client(), errors = [], { error } = console;
    game.user.isGM = false;
    assert.equal(await regions.create(square), false);
    assert.equal(await regions.update("a", { label: "Mine" }), false);
    assert.equal(await regions.delete("a"), false);
    assert.equal(scene.writes.length, 0);
    game.user.isGM = true;
    scene.offline = true;
    ui.notifications.error = key => errors.push(key);
    console.error = () => {};
    try { assert.equal(await regions.update("a", { label: "Mine" }), false); } finally { console.error = error; }
    assert.deepEqual(errors, ["ATLAS.notification.saveFailed"]);
    assert.deepEqual(flags.regions, { a: circle });
});

test("a hidden region is unreadable for players and complete for the GM", async () => {
    newWorldFolder();
    const { flags, scene, client } = world(), gm = client(), secret = { ...circle, lng: 12.345, label: "Тайный культ", journalId: "secretJournal" };
    await settle();
    assert.equal(vault.state, "none");
    const id = await gm.regions.create({ ...secret, hidden: true });
    assert.equal(vault.state, "ready");
    assert.deepEqual([disk.private, disk.files.size], [true, 1]);
    const all = { ...REGION_DEFAULTS, ...secret, id, hidden: true };
    assert.deepEqual(gm.regions.all, [all]);
    assert.equal(gm.features().find(f => f.properties.part === "label").properties.label, "Тайный культ\nATLAS.region.hidden");
    assert.equal(await gm.regions.update(id, { label: "Тайный орден" }), true);
    assert.equal(gm.regions.get(id).label, "Тайный орден");

    const readable = () => /Тайный|secretJournal|12\.345|circle|#8a5cc2/.test(JSON.stringify([scene.writes, flags, [...settingsOfWorld()]]));
    assert.equal(readable(), false);
    await asPlayer(async () => {
        const player = client();
        await settle();
        assert.deepEqual([player.regions.all, player.features(), player.regions.lockedCount], [[], [], 0]);
    });

    // Showing and hiding again are one update each: never both copies, never none.
    let writes = scene.writes.length;
    assert.equal(await gm.regions.update(id, { hidden: false, radius: 200 }), true);
    assert.deepEqual(flags.regions, { [id]: { ...SAVED_DEFAULTS, ...secret, label: "Тайный орден", radius: 200 } });
    assert.deepEqual(flags.hiddenRegions, {});
    assert.equal(gm.regions.get(id).hidden, false);
    assert.equal(scene.writes.length, ++writes);
    assert.equal(await gm.regions.update(id, { hidden: true }), true);
    assert.deepEqual([flags.regions, Object.keys(flags.hiddenRegions)], [{}, [id]]);
    assert.equal(scene.writes.length, ++writes);
    assert.deepEqual(gm.regions.get(id), { ...all, label: "Тайный орден", radius: 200 });

    // After a reload of the page the key comes from the world folder.
    newBrowser();
    const later = client();
    await settle();
    assert.equal(later.regions.get(id).label, "Тайный орден");
    assert.equal(await later.regions.delete(id), true);
    assert.deepEqual([flags.regions, flags.hiddenRegions, later.regions.all], [{}, {}, []]);
    assert.equal(disk.files.size, 1);
});
// Everything but the private file and the settings of this browser reaches the players.
const settingsOfWorld = () => Object.entries(settings).filter(([key]) => key !== "browserKeys");

test("without a saved key nothing is hidden halfway and nothing is saved in the open", async () => {
    for (const fail of ["folder", "private", "upload", "content"]) {
        newWorldFolder();
        disk.fail = fail;
        const { flags, scene, client } = world({ a: { ...circle, label: "A" } }), { regions } = client();
        const errors = await errorsOf(async () => {
            assert.equal(await regions.create({ ...square, label: "Secret", hidden: true }), false);
            assert.equal(await regions.update("a", { hidden: true, label: "Secret" }), false);
        });
        assert.deepEqual(errors, ["ATLAS.notification.keyFailed", "ATLAS.notification.keyFailed"], fail);
        assert.equal(scene.writes.length, 0);
        assert.equal(disk.leaked, false);
        assert.deepEqual(flags.regions, { a: { ...circle, label: "A" } });
        // The next attempt works without a reload, and open regions never needed a key.
        assert.equal(await regions.update("a", { label: "B" }), true);
        disk.fail = null;
        assert.equal(await regions.update("a", { hidden: true }), true);
        assert.deepEqual(flags.regions, {});
    }
});

test("one key for the whole world, also when two regions are hidden at once", async () => {
    newWorldFolder();
    const { flags, client } = world(), first = client(), second = client();
    await Promise.all([first, second].map(({ regions }) => regions.create({ ...circle, hidden: true })));
    assert.equal(disk.files.size, 1);
    assert.equal(new Set(Object.values(flags.hiddenRegions).map(text => text.split(".")[1])).size, 1);
    // The oldest key wins if two GMs were equally fast.
    const other = new Vault();
    await other.load();
    const old = { name: "older", key: new Uint8Array(32), created: 1 };
    other.keys.set(old.name, old);
    assert.equal(other.current, old);
});

test("a region without its key is counted and never changed, and the key can be pasted", async () => {
    newWorldFolder();
    const origin = world(), gm = origin.client();
    const id = await gm.regions.create({ ...circle, label: "Secret", hidden: true }), key = vault.exportKey(), { hiddenRegions } = origin.flags;
    assert.match(key, /^atlas-key\.[\w-]{12}\.[\w+/=]{44}$/);

    // The scene moves to another world.
    newWorldFolder();
    const { flags, scene, client } = world({ open: square }, clone(hiddenRegions)), { regions } = client();
    await settle();
    assert.equal(vault.state, "missing");
    assert.equal(vault.exportKey(), null);
    assert.equal(regions.lockedCount, 1);
    assert.deepEqual(regions.all.map(region => region.id), ["open"]);
    const errors = await errorsOf(async () => {
        assert.equal(await regions.update(id, { label: "Lost" }), false);
        assert.equal(await regions.update(id, { hidden: false }), false);
        assert.equal(await regions.delete(id), false);
        assert.equal(await regions.create({ ...circle, hidden: true }), false);
        assert.equal(await regions.update("open", { hidden: true }), false);
    });
    assert.deepEqual(errors, Array(5).fill("ATLAS.notification.keyMissing"));
    assert.deepEqual([scene.writes.length, disk.files.size, flags.hiddenRegions], [0, 0, hiddenRegions]);
    assert.equal(await regions.update("open", { label: "Still works" }), true);

    game.modules.set("atlas-overlay", { mapMarkers: { regions } });
    try {
        for (const text of ["", "atlas-key", key.slice(0, -3), key.replace(/.=$/, end => end === "A=" ? "E=" : "A="), key.replace("key.", "key.x")]) assert.equal(await vault.importKey(text), false, text);
        assert.equal(regions.lockedCount, 1);
        assert.equal(await vault.importKey(`  ${key}\n`), true);
        assert.deepEqual([regions.lockedCount, regions.get(id).label, vault.state], [0, "Secret", "ready"]);
        assert.deepEqual([disk.files.size, settings.browserKeys], [1, {}]);
        assert.equal(await vault.importKey(key), true);
        assert.equal(disk.files.size, 1);

        // Without access to the folder the key stays in this browser, for this world.
        newWorldFolder();
        disk.fail = "upload";
        const moved = client();
        game.modules.set("atlas-overlay", moved);
        await settle();
        assert.equal(moved.regions.lockedCount, 1);
        await errorsOf(async () => assert.equal(await vault.importKey(key), true));
        assert.equal(moved.regions.lockedCount, 0);
        assert.deepEqual([Object.keys(settings.browserKeys), disk.files.size], [["w"], 0]);
        newBrowser();
        const later = client();
        await settle();
        assert.equal(later.regions.get(id).label, "Secret");
    } finally { game.modules.clear(); }
});

test("the copied text opens the regions of every world that the scene came through", async () => {
    // The first world, then a second one with a key of its own, then a third.
    newWorldFolder();
    const first = world().client();
    await first.regions.create({ ...circle, label: "First", hidden: true });
    const firstKey = vault.exportKey(), fromFirst = clone(scenes[0].getFlag("", "hiddenRegions"));

    newWorldFolder();
    const second = world().client();
    await second.regions.create({ ...circle, label: "Second", hidden: true });
    assert.equal(await vault.importKey(firstKey), true);
    const both = vault.exportKey(), all = { ...fromFirst, ...clone(scenes[0].getFlag("", "hiddenRegions")) };

    newWorldFolder();
    const third = world({}, all).client();
    await settle();
    assert.equal(third.regions.lockedCount, 2);
    // Half a text would open only a part, and the GM would not know why.
    assert.equal(await vault.importKey(both.slice(0, -5)), false);
    assert.equal(disk.files.size, 0);
    assert.equal(await vault.importKey(both), true);
    third.regions.loadFromScene();
    assert.equal(third.regions.lockedCount, 0);
    assert.deepEqual(third.regions.all.map(region => region.label).sort(), ["First", "Second"]);
    assert.equal(disk.files.size, 2);
});

test("a key that another GM has just made is found without a reload", async () => {
    newWorldFolder();
    const { scene, client } = world(), { regions } = client();
    await vault.load();
    // The other GM hides a region in another browser.
    const other = new Vault();
    await other.ready();
    await scene.update({ flags: { "atlas-overlay": { hiddenRegions: { x: other.seal({ ...circle, label: "Theirs" }) } } } });
    assert.equal(regions.lockedCount, 1);
    await settle();
    assert.deepEqual([regions.lockedCount, regions.get("x").label], [0, "Theirs"]);
    // An unknown record does not make every change ask the server again.
    const { browse } = FilePicker, stranger = new Vault(), bytes = new Uint8Array(32).fill(7);
    stranger.keys.set("stranger", { name: "stranger", key: bytes, created: 1 });
    let asked = 0;
    FilePicker.browse = (...args) => { asked++; return browse(...args); };
    try {
        await scene.update({ flags: { "atlas-overlay": { hiddenRegions: { y: stranger.seal(circle), z: "damaged" } } } });
        await settle();
        for (const label of ["1", "2", "3"]) await regions.update("x", { label });
        await settle();
    } finally { FilePicker.browse = browse; }
    assert.equal(regions.lockedCount, 2);
    assert.ok(asked <= 4, `${asked} requests`);
});

test("what is left of a region that was hidden meanwhile is not shown and goes away", async () => {
    newWorldFolder();
    const sealed = new Vault();
    await sealed.ready();
    const { flags, scene, client } = world({ a: { ...circle, label: "Late change" }, c: { label: "Late change" }, b: square }, { a: sealed.seal({ ...circle, label: "Secret" }), c: sealed.seal(circle) });
    boss.viewedScene = "s";
    try {
        await asPlayer(async () => assert.deepEqual(client().regions.all.map(region => region.id), ["b"]));
        client();
        await settle();
        assert.equal(scene.writes.length, 0, "one GM is enough");
        // One who looks at another scene does not count, and neither does one who left.
        boss.viewedScene = "elsewhere";
        const { regions } = client();
        await settle();
        assert.deepEqual([scene.writes.length, Object.keys(flags.regions)], [1, ["b"]]);
        assert.equal(regions.get("a").label, "Secret");
    } finally { boss.viewedScene = "elsewhere"; }
});

test("encryption: a new text every time, its length tells little, and changes are noticed", async () => {
    newWorldFolder();
    await vault.ready();
    const texts = ["", "A", "Тайный культ"].map(label => vault.seal({ ...circle, label }));
    assert.equal(new Set(texts.map(text => text.length)).size, 1);
    assert.notEqual(vault.seal(circle), vault.seal(circle));
    const [version, name, data] = texts[2].split("."), at = data.length >> 1;
    assert.equal(vault.open(texts[2]).label, "Тайный культ");
    const changed = data.slice(0, at) + (data[at] === "A" ? "B" : "A") + data.slice(at + 1);
    for (const text of [[version, name, changed], ["v2", name, data], [version, "other", data], [version, name, "%"], [version, name, "AAAA"], [version]])
        assert.equal(vault.open(text.join(".")), null);
    for (const text of [null, undefined, {}, 5]) assert.equal(vault.open(text), null);
});

const lines = geometry => geometry.border.coordinates, ringOf = geometry => geometry.fill.coordinates[0];
const range = (points, axis) => [Math.min(...points.map(p => p[axis])), Math.max(...points.map(p => p[axis]))];

test("every point of a circle has the distance that paths measure", () => {
    for (const [lng, lat, radius] of [[-7, 35, 100], [10, 70, 100], [179.9, 0, 100], [20, -40, 3000], [-120, 5, MAX_RADIUS]]) {
        const [border] = lines(regionGeometry({ shape: "circle", lng, lat, radius }));
        // The line starts and ends between two corners, a few meters inside a small circle.
        for (const point of border.slice(1, -1))
            assert.ok(Math.abs(distanceKm([lng, lat], point) / radius - 1) < 1e-9, `${lng}, ${lat}`);
        for (const point of [border[0], border.at(-1)]) assert.ok(Math.abs(distanceKm([lng, lat], point) / radius - 1) < 5e-4);
    }
});

test("shapes across the 180th meridian stay in one piece", () => {
    // From either side, and with corners as the globe or the flat map reports them.
    for (const points of [[[170, 10], [-170, 10], [-170, -10], [170, -10]], [[-170, 10], [170, 10], [170, -10], [-170, -10]], [[170, 10], [190, 10], [190, -10], [170, -10]]]) {
        const geometry = regionGeometry({ shape: "polygon", points }), [west, east] = range(ringOf(geometry), 0);
        assert.ok(Math.abs(east - west - 20) < 1e-9);
        assert.ok(Math.abs(Math.abs(geometry.center[0]) - 180) < 1e-9 && Math.abs(geometry.center[1]) < 1e-9);
        assert.equal(lines(geometry).length, 1);
    }
    for (const lng of [179.5, -179.5]) {
        const [west, east] = range(ringOf(regionGeometry({ shape: "circle", lng, lat: 0, radius: 500 })), 0);
        assert.ok(Math.abs(west - lng + 4.4966) < 1e-3 && Math.abs(east - lng - 4.4966) < 1e-3);
    }
    assert.deepEqual(range(openLine([[175, 0], [-175, 5]]).coordinates[0], 0), [175, 185]);
});

test("a shape around a pole covers it and has no line along it", () => {
    const edge = 85.0511;
    for (const [shape, side] of [[{ shape: "circle", lng: 40, lat: 78, radius: 2000 }, 1], [{ shape: "circle", lng: -150, lat: -60, radius: 5000 }, -1],
        [{ shape: "polygon", points: [[0, 70], [90, 65], [180, 70], [-90, 65]] }, 1], [{ shape: "polygon", points: [[0, -70], [-90, -65], [180, -70], [90, -65]] }, -1]]) {
        const geometry = regionGeometry(shape), [west, east] = range(ringOf(geometry), 0), poles = ringOf(geometry).filter(([, lat]) => lat * side > edge);
        assert.ok(Math.abs(east - west - 360) < 1e-9);
        assert.ok(Math.abs(range(poles, 0)[1] - range(poles, 0)[0] - 360) < 1e-9, "the whole edge of the map is inside");
        assert.ok(lines(geometry).flat().every(([, lat]) => Math.abs(lat) < edge));
    }
    // A shape beside the pole ends at the edge of the map, and its border is open there.
    const beside = regionGeometry({ shape: "polygon", points: [[0, 80], [20, 88], [40, 80]] }), [border, ...others] = lines(beside);
    assert.ok(range(ringOf(beside), 1)[1] < 85.052);
    assert.equal(others.length, 0);
    for (const [, lat] of [border[0], border.at(-1)]) assert.ok(Math.abs(lat - edge) < 1e-3);
    assert.ok(border[0][0] - border.at(-1)[0] > 1);
});

test("the label lies inside the shape, and the size matches the planet", () => {
    const bent = { shape: "polygon", points: [[30, 0], [60, 0], [60, 30], [55, 30], [55, 5], [35, 5], [35, 30], [30, 30]] };
    const [lng, lat] = regionGeometry(bent).center;
    assert.ok(lat > 0 && lat < 5 && lng > 30 && lng < 60 || lat < 30 && (lng > 30 && lng < 35 || lng > 55 && lng < 60), `${lng}, ${lat}`);
    const earth = 6371.0088;
    for (const [at, radius] of [[0, 100], [78, 2000], [-60, 5000]]) {
        const { area } = regionGeometry({ shape: "circle", lng: 0, lat: at, radius });
        assert.ok(Math.abs(area / (2 * Math.PI * earth ** 2 * (1 - Math.cos(radius / earth))) - 1) < 1e-3);
    }
});

test("moving a shape keeps its distances, also far north and across the 180th meridian", () => {
    const points = [[0, 0], [10, 0], [10, 10]], moved = moveShape({ shape: "polygon", points }, [5, 5], [178, 60]).points;
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) assert.ok(Math.abs(distanceKm(moved[a], moved[b]) / distanceKm(points[a], points[b]) - 1) < 1e-9);
    assert.ok(moved.every(([lng]) => lng >= -180 && lng < 180));
    const { lng, lat } = moveShape(circle, [10, 50], [-179, 20]);
    assert.ok(Math.abs(lng + 179) < 1e-9 && Math.abs(lat - 20) < 1e-9);
});

test("areas lie under the names of the map, and drawing follows the style of each region", () => {
    const { client } = world({
        a: { ...circle, label: "Court", color: "#112233", fillOpacity: 5, borderStyle: "dashed", borderWidth: 99 },
        b: { ...square, label: "Hidden name", showLabel: false, borderWidth: 0, color: "red;", fillOpacity: "x" }
    });
    const { map, features } = client();
    assert.deepEqual(map.order.slice(0, 4), ["ocean", "region-fill-layer", "region-border-layer", "names"]);
    assert.ok(map.order.indexOf("region-label-layer") > 3);
    // Each layer takes only its own part, whatever the kind of geometry.
    for (const part of ["fill", "border", "label"]) assert.deepEqual(map.layers.get(`region-${part}-layer`).filter, ["==", ["get", "part"], part]);
    const parts = id => features().filter(f => f.properties.id === id).map(f => f.properties.part);
    assert.deepEqual(parts("a"), ["fill", "border", "label"]);
    assert.deepEqual(parts("b"), ["fill"]);
    const [fillB, fillA, borderA, labelA] = features().map(f => f.properties);
    assert.equal(fillB.id, "b", "the larger region is below");
    assert.deepEqual([fillB.color, fillB.fillOpacity], [REGION_DEFAULTS.color, REGION_DEFAULTS.fillOpacity]);
    assert.deepEqual([fillA.color, fillA.fillOpacity, borderA.dashed, borderA.borderWidth, labelA.label], ["#112233", 1, true, 12, "Court"]);
});

test("the smaller region under the mouse is found, and the preview never is", async () => {
    const { client } = world({ a: circle, b: square }), { regions, map } = client();
    const hit = (...ids) => ids.map(id => ({ properties: { id } }));
    assert.equal(regions.regionAt({ "region-fill-layer": hit("a", "b") }).id, "a");
    assert.equal(regions.regionAt({ "region-fill-layer": hit("b"), "region-border-layer": hit("a") }).id, "a");
    assert.equal(regions.regionAt({ "region-fill-layer": hit("gone") }), null);
    assert.equal(regions.regionAt({}), null);
    const draw = draft => { regions.setPreview(draft); return map.sources["region-preview-source"].data.features.map(f => f.properties.part); };
    assert.deepEqual(draw({ shape: "circle", lng: 1, lat: 2 }), ["corner"]);
    assert.deepEqual(draw({ shape: "circle", lng: 1, lat: 2, radius: 50, label: "50 km" }), ["fill", "border", "label", "corner"]);
    assert.deepEqual(draw({ shape: "polygon", points: [[0, 0]] }), ["corner"]);
    assert.deepEqual(draw({ shape: "polygon", points: [[0, 0], [1, 1]] }), ["border", "corner", "corner"]);
    assert.deepEqual(draw({ shape: "polygon", points: [[0, 0], [1, 1], [0, 1]] }), ["fill", "border", "corner", "corner", "corner"]);
    assert.deepEqual(draw(null), []);
    assert.ok(!regions.layerIDs.some(id => id.includes("preview")));
    assert.equal(regions.all.length, 2);
});

test("the GM drags a region by its label unless it is locked", async () => {
    const { flags, scene, client } = world({ a: { ...circle, label: "A" }, b: { ...square, label: "B", locked: true } });
    const gm = client(), other = client(), { regions, map, mapMarkers } = gm;
    const at = (x, y) => ({ point: { x, y } }), over = (id, part = "label") => [{ properties: { id, part } }];
    for (const [id, part] of [["b", "label"], ["a", "fill"]]) {
        regions.onMouseMove(at(10, 50), over(id, part));
        regions.onGrab(at(10, 50), { id, part });
        assert.equal(regions.dragging.id, null, part);
    }
    game.user.isGM = false;
    regions.onGrab(at(10, 50), { id: "a", part: "label" });
    game.user.isGM = true;
    mapMarkers.markers.push({ isDrawingMode: true });
    regions.onGrab(at(10, 50), { id: "a", part: "label" });
    mapMarkers.markers.pop();
    assert.equal(regions.dragging.id, null, "neither a player nor while drawing");

    regions.onMouseMove(at(10, 50), over("a"));
    assert.equal(map.canvas.style.cursor, "grab");
    regions.onGrab(at(10, 50), { id: "a", part: "label" });
    assert.equal(map.dragPan.off, true);
    // A click with an unsteady hand moves nothing.
    regions.onMouseMove(at(12, 50), []);
    regions.onRelease();
    assert.equal(scene.writes.length, 0);
    assert.equal(map.dragPan.off, false);

    regions.onGrab(at(10, 50), { id: "a", part: "label" });
    regions.onMouseMove(at(20, 40), []);
    // Another GM renames the region meanwhile. The drag goes on.
    await other.regions.update("a", { label: "Renamed" });
    assert.ok(Math.abs(regions.get("a").lng - 20) < 1e-9);
    regions.onMouseMove(at(30, 45), []);
    regions.onRelease();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(Object.keys(scene.writes.at(-1).flags["atlas-overlay"].regions.a), ["lng", "lat"]);
    assert.ok(Math.abs(flags.regions.a.lng - 30) < 1e-9 && Math.abs(flags.regions.a.lat - 45) < 1e-9);
    assert.deepEqual([flags.regions.a.label, flags.regions.a.radius], ["Renamed", 100]);
});

test("a user can switch the regions off, and a new one brings them back", async () => {
    const { client } = world({ a: circle }), { mapMarkers, regions, map } = client();
    const visible = id => map.layers.get(id).layout.visibility === "visible", shown = () => regions.layerIDs.filter(visible).length;
    const { set } = game.settings;
    // Foundry reports the change of a setting. See registerSettings() in module.js.
    game.settings.set = async (...args) => { await set(...args); mapMarkers.refreshRegionsShown(); };
    try {
        assert.equal(shown(), 3);
        await mapMarkers.toggleRegions();
        assert.equal(mapMarkers.regionsShown, false);
        assert.equal(shown(), 0);
        assert.ok(regions.previewLayerIDs.every(visible), "drawing stays visible");
        // Coming back from far out does not show them, and the choice survives a new map.
        mapMarkers.isFar = true;
        mapMarkers._applyVisibility();
        mapMarkers.isFar = false;
        mapMarkers._applyVisibility();
        assert.equal(shown(), 0);
        assert.equal(client().map.layers.get("region-fill-layer").layout.visibility, "none");
        await regions.create(square);
        assert.equal(shown(), 3);
    } finally {
        game.settings.set = set;
        settings.showRegions = true;
    }
});
