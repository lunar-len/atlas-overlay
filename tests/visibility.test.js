// What the GM hides from players, and what users switch off on their own screen.
// Regions have more tests of the same storage in regions.test.js.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { files, format, lang, notices, open, report, settings, tools } from "./page.js";
import { ForcedDeletion, clone, merge } from "./scene.js";
import { SHOWN } from "../scripts/constants.js";
import { Vault, vault } from "../scripts/secrets.js";
import { RecordStore } from "../scripts/store.js";

const settle = () => new Promise(resolve => setTimeout(resolve, 20));
const HIDDEN = lang["ATLAS.label.hidden"];
const FilePicker = foundry.applications.apps.FilePicker.implementation;
// Another browser, or the same one after a reload.
function newBrowser() {
    vault.keys.clear();
    vault.loaded = false;
    vault._loading = null;
}
function newWorld() {
    newBrowser();
    files.clear();
    game.scenes.contents.length = 0;
    delete settings.browserKeys;
}
// Run something that fails, without its reports in the console.
async function quietly(run) {
    const { error, warn } = console;
    console.error = console.warn = () => {};
    try { return await run(); } finally { Object.assign(console, { error, warn }); }
}
afterEach(() => { for (const node of [...document.body.children]) node.remove(); });

// The two kinds that are kept in arrays, as 0.3.1 saved them, and how a GM makes one.
const MARKER = { label: "Secret cult", icon: null, color: "#e0b040", textColor: "#ffffff", haloColor: "#000000", showLabel: true, hideIcon: false,
    locked: false, iconScale: 1, labelScale: 1, journalId: null, lng: 7, lat: 8 };
const PATH = { label: "Secret cult", points: [[0, 0], [7, 8]], totalDistance: 0, color: "#e0b040", textColor: "#ffffff", haloColor: "#000000",
    showDistance: true, showLabel: true };
const KINDS = {
    markers: {
        record: MARKER, open: "custom-markers", sealed: "hiddenMarkers", icons: "custom-source", labels: "custom-label-source", create: "marker:new", editor: "marker:",
        of: page => page.mm.custom, all: page => page.mm.custom.data, draw: page => page.rightClick(70, 80), manage: "manage-markers"
    },
    paths: {
        record: PATH, open: "paths", sealed: "hiddenPaths", icons: "path-source", labels: "path-label-source", create: "path:new", editor: "path:",
        of: page => page.mm.path, all: page => page.mm.path.paths, manage: "manage-paths",
        draw: page => { page.tool("draw-path"); page.click(0, 0); page.click(70, 80); page.key("Enter"); }
    }
};
const without = ({ totalDistance, ...record }) => record;

for (const [name, kind] of Object.entries(KINDS)) {
    // Foundry replaces the array as a whole, so each of these saves one that was made
    // before the change of the other GM arrived.
    const record = (id, more) => ({ ...kind.record, id, label: id, ...more });
    // Three open objects and two hidden ones, "x" and "z".
    async function twoGMs() {
        newWorld();
        const page = open({ [name]: ["x", "z", "a", "b", "c"].map(id => record(id)) }), { store } = kind.of(page);
        for (const id of ["x", "z"]) await store.update(id, { hidden: true });
        page.scene.writes.length = 0;
        return { ...page, store, labels: () => Object.fromEntries(page.flags[kind.open].map(({ id, label }) => [id, label])),
            other: (records, sealed, options) => page.scene.overtaking.push([{ [kind.open]: records, ...sealed && { [kind.sealed]: sealed } }, options]) };
    }
    // Foundry tells the other browsers about the options of a change, but does not save them.
    const deleted = id => ({ "atlas-overlay": { deleted: { [kind.open]: id } } });
    const [a, b, c, x] = ["a", "b", "c", "x"].map(id => record(id));

    test(`${name}: what one GM shows to players stays when another GM saves at the same moment`, async () => {
        const all = { a: "a", b: "b", c: "c", x: "x" }, { a: _a, ...others } = all;
        const changes = {
            edit: [store => store.update("a", { label: "New" }), { ...all, a: "New" }, ["z"]],
            hide: [store => store.update("a", { hidden: true }), others, ["a", "z"]],
            show: [store => store.update("z", { hidden: false }), { ...all, z: "z" }, []],
            delete: [store => store.delete("a"), others, ["z"]],
            create: [store => store.create(record("n")), { ...all, n: "n" }, ["z"]]
        };
        for (const [change, [run, shown, hidden]] of Object.entries(changes)) {
            const page = await twoGMs();
            page.other([a, b, c, x], { x: new ForcedDeletion() });
            assert.equal(await run(page.store), true);
            assert.deepEqual([page.labels(), Object.keys(page.flags[kind.sealed]).sort()], [shown, hidden], change);
            assert.deepEqual(page.flags[kind.open].find(({ id }) => id === "x"), x, "complete");
            assert.deepEqual(kind.all(page).map(({ id }) => id).sort(), [...Object.keys(shown), ...hidden].sort(), "and on the map");
            assert.deepEqual(page.scene.writes.map(Object.keys).slice(1), [[kind.open]], "with one more change");
        }
    });

    test(`${name}: what was shown stays even if that GM goes on before it is back`, async () => {
        const page = await twoGMs();
        page.other([a, b, c, x], { x: new ForcedDeletion() });
        // Our late change has just removed "x" from the screen of the other GM, who now
        // saves something else, without "x". Twice.
        page.other([a, { ...b, label: "Theirs" }, c]);
        page.other([a, { ...b, label: "Theirs" }], undefined, deleted("c"));
        await page.store.update("a", { label: "Ours" });
        assert.deepEqual(page.labels(), { a: "Ours", b: "Theirs", x: "x" });

        // Also if it is in our first array and missing in our second one.
        page.other([a, { ...b, label: "Theirs" }]);
        page.other([a, { ...b, label: "Theirs" }, x]);
        page.other([a, { ...b, label: "Theirs" }]);
        await page.store.update("a", { label: "Ours", color: "#111111" });
        assert.deepEqual(page.labels(), { a: "Ours", b: "Theirs", x: "x" });

        // But not in the open, if it was hidden again.
        page.scene.overtaking.length = 0;
        page.other([...page.flags[kind.open], record("y")]);
        page.other(page.flags[kind.open], { y: "v1.key.secret" });
        await page.store.update("a", { label: "Again" });
        assert.deepEqual([page.labels(), Object.keys(page.flags[kind.sealed]).sort()], [{ a: "Again", b: "Theirs", x: "x" }, ["y", "z"]]);
    });

    test(`${name}: hiding does not remove what another GM shows again meanwhile`, async () => {
        const page = await twoGMs();
        // Our change has to be repeated because of "b", and by then "a" is open again.
        page.other([a, { ...b, label: "Theirs" }, c]);
        page.other([{ ...a, label: "Shown" }, { ...b, label: "Theirs" }, c], { a: new ForcedDeletion() });
        await page.store.update("a", { hidden: true });
        assert.deepEqual([page.labels(), Object.keys(page.flags[kind.sealed]).sort()], [{ a: "Shown", b: "Theirs", c: "c" }, ["x", "z"]]);

        // Nor does removing the rest of a hidden object, if that arrives late.
        page.other([...page.flags[kind.open], x], { x: new ForcedDeletion() });
        page.flags[kind.open].push(x);
        report("updateScene", page.scene, { flags: { "atlas-overlay": { [kind.open]: page.flags[kind.open] } } }, {}, "other");
        await settle();
        assert.deepEqual([page.labels(), Object.keys(page.flags[kind.sealed])], [{ a: "Shown", b: "Theirs", c: "c", x: "x" }, ["z"]]);
    });

    test(`${name}: two GMs do not answer each other for ever`, async () => {
        const page = await twoGMs();
        // The other GM repeats their change as well, and then has ours too. The order of
        // the objects and of their fields may differ. There is nothing left to repeat.
        const reversed = record => Object.fromEntries(Object.entries(record).reverse());
        const both = [c, { ...b, label: "Theirs" }, { ...a, label: "Ours" }].map(reversed);
        page.other([a, { ...b, label: "Theirs" }, c]);
        for (let i = 0; i < 9; i++) page.other(both);
        await page.store.update("a", { label: "Ours", unset: undefined });
        assert.equal(page.scene.writes.length, 2);
        assert.deepEqual(page.labels(), { a: "Ours", b: "Theirs", c: "c" });
        // Both changed the same field: the last one stays, and nobody insists.
        page.scene.overtaking.length = 0;
        for (let i = 0; i < 9; i++) page.other([{ ...a, label: "Theirs" }, { ...b, label: "Theirs" }, c]);
        await page.store.update("a", { label: "Mine" });
        assert.equal(page.scene.writes.length, 3);
    });

    test(`${name}: two GMs who change different things at the same moment keep both`, async () => {
        const page = await twoGMs();
        // The same object, then another one, then one that is new, each while ours was on its way.
        page.other([{ ...a, color: "#111111" }, b, c]);
        page.other([a, { ...b, label: "Theirs" }, c]);
        page.other([a, { ...b, label: "Theirs" }, c, record("n")]);
        assert.equal(await page.store.update("a", { label: "Ours" }), true);
        assert.deepEqual(page.labels(), { a: "Ours", b: "Theirs", c: "c", n: "n" });
        assert.equal(page.scene.writes.length, 4);
        page.other([{ ...a, color: "#111111" }, b, c]);
        await page.store.update("a", { label: "Again" });
        assert.deepEqual(page.flags[kind.open][0], { ...a, label: "Again", color: "#111111" });
    });

    test(`${name}: a late change brings back nothing that another GM deleted or hid`, async () => {
        for (const sealed of [undefined, { a: "v1.key.secret" }]) {
            const page = await twoGMs();
            page.other([b, c], sealed, sealed ? {} : deleted("a"));
            // A third GM had not heard of it either.
            page.other([a, b, c]);
            await page.store.update("a", { label: "Ours" });
            assert.deepEqual(page.flags[kind.open], [b, c]);
            assert.deepEqual(Object.keys(page.flags[kind.sealed]).sort(), sealed ? ["a", "x", "z"] : ["x", "z"]);
        }
        // The other browsers hear from us what was deleted.
        const page = await twoGMs(), heard = [];
        const hook = Hooks.on("updateScene", (_scene, _changes, options) => heard.push(options));
        for (const id of ["a", "x"]) await page.store.delete(id);
        await page.store.update("b", { hidden: true });
        Hooks.off("updateScene", hook);
        assert.deepEqual(heard, [deleted("a"), deleted("x"), {}]);
    });

    test(`${name}: without another change nothing is saved twice`, async () => {
        const page = await twoGMs(), other = Object.values(KINDS).find(({ open }) => open !== kind.open);
        await page.store.update("a", { label: "New" });
        assert.equal(page.scene.writes.length, 1);
        // Of another kind, or before ours.
        page.scene.overtaking.push([{ [other.open]: [{ ...other.record, id: "o" }] }]);
        await page.store.update("a", { label: "Newer" });
        page.flags[kind.open] = [a, b, c, record("n")];
        report("updateScene", page.scene, { flags: { "atlas-overlay": { [kind.open]: page.flags[kind.open] } } }, {}, "other");
        await page.store.update("b", { label: "New" });
        assert.equal(page.scene.writes.length, 3);
        assert.deepEqual(page.labels(), { a: "a", b: "New", c: "c", n: "n" });
    });

    test(`${name}: what is not hidden is saved as before`, async () => {
        newWorld();
        const page = open({ [name]: [{ ...kind.record, id: "old", extra: "kept" }] });
        kind.draw(page);
        const window = await page.window(kind.create);
        window.type("label", " Secret cult ");
        assert.deepEqual(page.scene.writes, [], "nothing is saved before the GM agrees");
        await window.press("ok");
        assert.equal(window.rendered, false);
        const [old, created] = page.flags[kind.open];
        assert.deepEqual(old, { ...kind.record, id: "old", extra: "kept" });
        assert.deepEqual(without(created), { ...without(kind.record), id: created.id });
        assert.deepEqual(Object.keys(page.flags), ["regions", "paths", "custom-markers"], "no other data appears");
        assert.equal(files.size, 0, "and no key");

        // The editor and the list keep to it as well.
        kind.of(page).showEditDialog("old");
        const editor = await page.window(kind.editor + "old");
        editor.type("label", "New name");
        await editor.press("ok");
        assert.deepEqual(page.flags[kind.open], [{ ...kind.record, id: "old", extra: "kept", label: "New name" }, created]);
        assert.deepEqual(page.scene.writes.map(Object.keys), [[kind.open], [kind.open]]);
    });

    test(`${name}: what is hidden is unreadable for players and complete for the GM`, async () => {
        newWorld();
        let page = open();
        const { flags } = page;
        kind.draw(page);
        const window = await page.window(kind.create);
        window.type("label", "Secret cult");
        window.type("hidden", true);
        await window.press("ok");
        const [{ id }] = kind.all(page), sent = () => JSON.stringify([page.scene.writes, flags]);
        assert.deepEqual(Object.keys(flags[kind.sealed]), [id]);
        assert.deepEqual(flags[kind.open], []);
        assert.deepEqual(without(kind.all(page)[0]), { ...without(kind.record), id, hidden: true });
        assert.doesNotMatch(sent(), /Secret|e0b040|lng|points|\[7,8\]/);
        // The GM sees at once that players do not see it.
        assert.equal(page.drawn(kind.icons)[0].properties.hidden, true);
        assert.match(page.drawn(kind.labels)[0].properties.label, new RegExp(`^Secret cult\\n.*${HIDDEN.replace(/[()]/g, "\\$&")}$`, "s"));

        // A change stays hidden, whatever it is.
        await kind.of(page).store.update(id, { label: "Secret order" });
        assert.doesNotMatch(sent(), /Secret/);

        newBrowser();
        page = open({ flags, isGM: false });
        await settle();
        assert.deepEqual([kind.all(page), page.drawn(kind.icons), page.drawn(kind.labels), page.mm.lockedCount], [[], [], [], 0]);
        assert.deepEqual([vault.keys.size, page.scene.writes, notices], [0, [], []]);

        newBrowser();
        page = open({ flags });
        await settle();
        assert.equal(kind.all(page)[0].label, "Secret order");
        assert.equal(await kind.of(page).store.delete(id), true);
        assert.deepEqual([kind.all(page), flags[kind.sealed], flags[kind.open]], [[], {}, []]);
    });

    test(`${name}: the list hides and shows with one change each, and its rows stay in place`, async () => {
        newWorld();
        const records = ["a", "b", "c"].map(id => ({ ...kind.record, id, label: id.toUpperCase() }));
        const page = open({ [name]: records }), { flags, scene } = page;
        page.tool(kind.manage);
        const list = await page.window("manager:" + name);
        const rows = () => list.element.querySelectorAll("tr[data-id]").map(row => [row.dataset.id, row.children[0].querySelectorAll(".fa-eye-slash").length, row.querySelector('[data-atlas-action="toggle-hidden"]').attributes.title]);
        const [hide, show] = ["ATLAS.manager.hide", "ATLAS.manager.show"].map(key => lang[key]);
        assert.deepEqual(rows(), [["a", 0, hide], ["b", 0, hide], ["c", 0, hide]]);

        await list.pressRow("a", "toggle-hidden");
        await settle();
        assert.deepEqual([flags[kind.open], Object.keys(flags[kind.sealed])], [records.slice(1), ["a"]]);
        assert.deepEqual(scene.writes.map(Object.keys), [[kind.sealed, kind.open]], "never in both places and never in none");
        // The same place now has the opposite button for the same object, not a button of the next one.
        assert.deepEqual(rows(), [["a", 1, show], ["b", 0, hide], ["c", 0, hide]]);

        await list.pressRow("a", "toggle-hidden");
        await settle();
        assert.deepEqual([flags[kind.open], flags[kind.sealed]], [[...records.slice(1), records[0]], {}]);
        assert.equal(scene.writes.length, 2);
        assert.deepEqual(rows().map(([id]) => id), ["a", "b", "c"]);
    });

    test(`${name}: without a saved key nothing is saved in the open`, async () => {
        newWorld();
        const page = open({ [name]: [{ ...kind.record, id: "a" }] }), { upload } = FilePicker;
        kind.draw(page);
        const window = await page.window(kind.create);
        window.type("hidden", true);
        kind.of(page).showEditDialog("a");
        const editor = await page.window(kind.editor + "a");
        editor.type("hidden", true);
        FilePicker.upload = async () => false;
        try {
            await quietly(async () => { for (const form of [window, editor]) await form.press("ok"); });
        } finally { FilePicker.upload = upload; }
        assert.deepEqual(notices.slice(-2), Array(2).fill(lang["ATLAS.notification.keyFailed"]));
        assert.deepEqual([page.scene.writes, page.flags[kind.open].length], [[], 1]);
        // Nothing that was typed is lost, and the next attempt works.
        assert.deepEqual([window.rendered, editor.rendered], [true, true]);
        for (const form of [window, editor]) await form.press("ok");
        assert.deepEqual([window.rendered, editor.rendered], [false, false]);
        assert.deepEqual([page.flags[kind.open], Object.keys(page.flags[kind.sealed]).length], [[], 2]);
    });

    test(`${name}: what is left of an object that was hidden meanwhile is not shown and goes away`, async () => {
        newWorld();
        const other = new Vault();
        await other.ready();
        const flags = { [kind.open]: [{ ...kind.record, id: "a", label: "Late change" }, { ...kind.record, id: "b" }], [kind.sealed]: { a: other.seal(kind.record) } };
        let page = open({ flags, isGM: false });
        assert.deepEqual(kind.all(page).map(({ id }) => id), ["b"]);
        page = open({ flags });
        await settle();
        assert.deepEqual(flags[kind.open], [{ ...kind.record, id: "b" }]);
        assert.equal(page.scene.writes.length, 1);
        assert.deepEqual(kind.all(page).map(({ id, label, hidden }) => [id, label, hidden]).sort(), [["a", "Secret cult", true], ["b", "Secret cult", false]]);
    });

    test(`${name}: the list counts what has no key, and one key opens everything`, async () => {
        newWorld();
        const other = new Vault();
        await other.ready();
        const key = other.exportKey(), sealed = { x: other.seal(kind.record) };
        newWorld();
        const page = open({ flags: { [kind.sealed]: clone(sealed), hiddenRegions: { r: other.seal({ shape: "circle", lng: 0, lat: 0, radius: 50 }) } } });
        await settle();
        assert.equal(page.mm.lockedCount, 2);
        page.tool(kind.manage);
        const list = await page.window("manager:" + name);
        assert.equal(list.element.textContent.trim(), format("ATLAS.manager.unreadable", { count: 1 }));
        await quietly(async () => {
            for (const patch of [{ hidden: false }, { label: "?" }]) assert.equal(await kind.of(page).store.update("x", patch), false);
            assert.equal(await kind.of(page).store.delete("x"), false);
        });
        assert.deepEqual([page.scene.writes, page.flags[kind.sealed]], [[], sealed]);

        await list.press("key");
        const window = await page.window("key");
        window.type("key", key);
        await window.press("ok");
        assert.equal(notices.at(-1), lang["ATLAS.dialog.key.added"]);
        assert.deepEqual([page.mm.lockedCount, page.mm.regions.all.length, kind.all(page)[0].label], [0, 1, "Secret cult"]);
        // The open list follows.
        assert.equal(list.element.querySelectorAll("tr[data-id]").length, 1);
        assert.doesNotMatch(list.element.textContent, /without a key/);
    });
}

// Several GMs, each with a copy of the scene. All messages take equally long, so the
// browsers keep in step, which is the worst case for changes that answer each other.
function office(count, flags, limit) {
    const server = clone(flags), gms = [], later = fn => setTimeout(fn, 3);
    let writes = 0;
    for (let i = 0; i < count; i++) {
        const copy = clone(flags), scene = { id: "gm" + i, getFlag: (_id, key) => copy[key], update: (changes, options = {}) => new Promise((resolve, reject) => {
            later(() => {
                if (++writes > limit) return reject(Error("Too many changes"));
                merge({ flags: { "atlas-overlay": server } }, changes);
                for (const gm of gms) later(() => {
                    merge({ flags: { "atlas-overlay": gm.copy } }, changes);
                    report("updateScene", gm.scene, changes, options, gm.scene === scene ? game.user.id : "other");
                    if (gm.scene === scene) resolve();
                });
            });
        }) };
        gms.push({ copy, scene, store: new RecordStore({ scene, mapMarkers: {}, loadFromScene() {}, reportCreated() {}, reportFailedWrite() {} }, "markers") });
    }
    return { server, gms, writes: () => writes };
}

for (const count of [2, 3]) test(`${count} GMs who are busy at the same time come to an end and lose nothing`, async () => {
    newWorld();
    open();
    await vault.ready();
    const ids = [...Array(count * 3).keys()].map(String), sealed = Object.fromEntries(ids.map(id => ["h" + id, vault.seal({ label: "h" + id })]));
    const { server, gms, writes } = office(count, { "custom-markers": ids.map(id => ({ id, label: id })), hiddenMarkers: sealed }, 400);
    // Every GM changes, shows and hides other objects than the others, without a pause.
    const done = await Promise.all(gms.flatMap(({ store }, i) => [0, 1, 2].flatMap(round => {
        const id = String(i * 3 + round);
        return [store.update(id, { label: "new" + id }), store.update("h" + id, { hidden: false }), store.create({ id: "c" + id, label: "c" + id }), store.update(id, { hidden: true })];
    })));
    assert.ok(done.every(Boolean), `${writes()} changes`);
    assert.deepEqual([server["custom-markers"].map(({ id }) => id).sort(), Object.keys(server.hiddenMarkers).sort()], [ids.flatMap(id => ["c" + id, "h" + id]).sort(), ids]);
    // The others hear of the last change a moment later.
    await settle();
    for (const { copy } of gms) assert.deepEqual(copy, server);
});

test("a hidden marker can be dragged, and only what is hidden is written", async () => {
    newWorld();
    const page = open({ markers: [{ ...MARKER, id: "a" }] }), { custom } = page.mm;
    await custom.store.update("a", { hidden: true });
    page.under([custom.iconSdfLayerID, "a"]);
    const press = (x, y) => page.mm._onMouseDown({ point: { x, y }, originalEvent: { button: 0 } });
    press(70, 80);
    page.move(200, 300);
    page.mm._onMouseUp({});
    await settle();
    assert.deepEqual(page.scene.writes.map(Object.keys).at(-1), ["hiddenMarkers"]);
    assert.deepEqual([custom.data[0].lng, custom.data[0].lat, page.flags["custom-markers"]], [20, 30, []]);
});

test("a hidden marker without a name still tells the GM that it is hidden", async () => {
    newWorld();
    const page = open({ markers: [{ ...MARKER, id: "a", label: "" }, { ...MARKER, id: "b", showLabel: false }] });
    assert.deepEqual(page.drawn("custom-label-source"), []);
    for (const id of ["a", "b"]) await page.mm.custom.store.update(id, { hidden: true });
    await settle();
    assert.deepEqual(page.drawn("custom-label-source").map(({ properties }) => properties.label), [HIDDEN, HIDDEN]);
});

test("a drawn path waits in its window", async () => {
    newWorld();
    const page = open(), line = () => page.drawn("path-preview-source").map(({ geometry }) => geometry.coordinates);
    KINDS.paths.draw(page);
    page.move(300, 300);
    const window = await page.window("path:new");
    assert.deepEqual(line(), [[[0, 0], [7, 8]]], "the line stays without the piece to the mouse");
    // A second path has to wait for the first, and nothing is lost.
    page.tool("draw-path");
    assert.equal(window.front, 1);
    assert.equal(page.mm.isDrawing, false);
    assert.deepEqual(line(), [[[0, 0], [7, 8]]]);
    await window.press("cancel");
    assert.deepEqual([line(), page.flags.paths, page.scene.writes], [[], [], []]);

    // One point is no path, and Escape ends without a window.
    page.tool("draw-path");
    page.click(0, 0);
    page.key("Enter");
    assert.equal(await page.window("path:new"), null);
    page.tool("draw-path");
    page.click(0, 0);
    page.click(70, 80);
    page.key("Escape");
    assert.equal(await page.window("path:new"), null);
    assert.deepEqual([line(), page.scene.writes], [[], []]);

    // A double-click ends it too, without a second point in the same place.
    page.tool("draw-path");
    page.click(0, 0);
    assert.equal(page.doubleClick(70, 80), true);
    await (await page.window("path:new")).press("ok");
    assert.deepEqual([page.flags.paths[0].points, line()], [[[0, 0], [7, 8]], []]);
    assert.ok(Math.abs(page.flags.paths[0].totalDistance - 1180.6) < 1);
});

test("a long press on the name of a hidden path is no ping", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const page = open({ paths: [{ ...PATH, id: "a" }, { ...PATH, id: "secret" }] });
    page.mm.path.paths[1].hidden = true;
    for (const [hit, expected] of [[["path-label-layer", "a"], 1], [["path-label-layer", "secret"], 0], [["path-layer", "secret"], 1]]) {
        page.under(hit);
        assert.equal(page.longPress(t.mock.timers), expected, hit.join(" "));
    }
});

// ── On the user's own screen ─────────────────────────────────────────
const LAYERS = { regions: "region-", markers: "custom-", paths: "path-" };
// Tokens and notes belong to the scene and have no switch.
const mirrored = page => ["token-", "note-"].map(start => page.visible(start));
const token = more => ({ id: "t", name: "Guard", x: 0, y: 0, texture: {}, displayName: CONST.TOKEN_DISPLAY_MODES.ALWAYS, ...more });
const pin = more => ({ id: "n", label: "Camp", x: 0, y: 0, texture: {}, entry: null, ...more });

test("everyone chooses by kind what to see, on their own screen only", async () => {
    assert.deepEqual(Object.keys(LAYERS), Object.keys(SHOWN));
    for (const isGM of [true, false]) {
        const page = open({ isGM }), before = JSON.stringify(page.flags);
        const all = Object.fromEntries(Object.entries(LAYERS).map(([kind, start]) => [kind, page.visible(start)])), scene = mirrored(page);
        assert.ok(scene.every(layers => layers.length));
        assert.equal(tools.visibility.active, false);
        page.tool("visibility");
        const window = await page.window("visibility"), box = kind => window.element.querySelector(`[name="${kind}"]`);
        assert.deepEqual(window.element.querySelectorAll("input").map(input => [input.name, input.checked]), Object.keys(LAYERS).map(kind => [kind, true]));
        // Only a GM can hide something from others, and learns here where.
        assert.equal(window.element.textContent.includes(lang["ATLAS.dialog.visibility.gmHint"]), isGM);
        assert.equal(tools.visibility.active, false, "an open window alone does not light the button");

        for (const [kind, start] of Object.entries(LAYERS)) {
            window.type(kind, false);
            // What is being drawn stays on the map.
            assert.deepEqual(page.visible(start).filter(id => !id.includes("preview")), [], kind);
            for (const other of Object.keys(LAYERS)) if (other !== kind) assert.deepEqual(page.visible(LAYERS[other]), all[other], `${kind} ${other}`);
            assert.deepEqual(mirrored(page), scene, kind);
            assert.equal(tools.visibility.active, true, "lit while something is off");
            window.type(kind, true);
            assert.deepEqual(page.visible(start), all[kind]);
            assert.equal(tools.visibility.active, false);
        }
        // Another press on the button brings the same window to the front.
        page.tool("visibility");
        assert.equal(window.front, 1);
        assert.equal(box("regions").checked, true);
        assert.deepEqual([page.scene.writes, JSON.stringify(page.flags), notices], [[], before, []]);
    }
});

test("what is switched off stays off on the next map and when zoomed out and back", async () => {
    // The line that is being drawn stays on the map.
    const page = open(), off = () => [...page.visible("custom-"), ...page.visible("path-")].filter(id => id !== "path-preview-layer");
    assert.ok(off().length);
    settings.showMarkers = settings.showPaths = false;
    page.mm.isFar = true;
    page.mm._applyVisibility();
    page.mm.isFar = false;
    page.mm._applyVisibility();
    assert.deepEqual(off(), []);
    assert.ok(page.visible("region-").length && mirrored(page).every(layers => layers.length));
    // The choice is kept in the browser. A new map starts with it.
    const { set } = game.settings, { MapMarkers } = await import("../scripts/markers-on-globe.js");
    const next = new MapMarkers(page.map, page.scene, "globe", null, { is2D: true });
    try { assert.deepEqual(off(), []); } finally { next.destroy(); }
    assert.equal(game.settings.set, set);
});

test("tokens and notes that a test build of 0.4.0 has switched off are back", async () => {
    // That build had switches for them, and the browser still remembers the choice.
    const page = open({ tokens: [token()], notes: [pin()] }), { get } = game.settings, asked = new Set(), all = mirrored(page);
    Object.assign(settings, { showTokens: false, showNotes: false });
    game.settings.get = (id, key) => { asked.add(key); return get(id, key); };
    try {
        page.mm.refreshShown();
        assert.deepEqual(mirrored(page), all);
        assert.ok(all.every(layers => layers.length));
        ui.controls.render({ reset: true });
        assert.equal(tools.visibility.active, false, "the button is not lit for something that no switch can bring back");
        // Foundry throws an error for a setting that is not registered.
        assert.deepEqual([...asked].filter(key => key.startsWith("show")).sort(), Object.values(SHOWN).sort());
    } finally {
        game.settings.get = get;
        delete settings.showTokens;
        delete settings.showNotes;
    }
});

test("a new object and the way to one bring back its kind", async () => {
    for (const [name, kind] of Object.entries(KINDS)) {
        const page = open({ [name]: [{ ...kind.record, id: "a" }] });
        page.tool("visibility");
        const choice = await page.window("visibility"), checked = () => choice.element.querySelector(`[name="${name}"]`).checked;
        choice.type(name, false);
        kind.draw(page);
        await (await page.window(kind.create)).press("ok");
        assert.deepEqual([kind.of(page).shown, checked()], [true, true], "the open window follows");

        choice.type(name, false);
        page.tool(kind.manage);
        const list = await page.window("manager:" + name);
        list.element.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
        await list.pressRow("a", "pan-to");
        assert.deepEqual([kind.of(page).shown, checked(), page.map.flights.length], [true, true, 1]);
        // Nobody else is asked, and nothing else changes.
        assert.deepEqual(Object.entries(SHOWN).filter(([, key]) => settings[key] === false), []);
    }
});

test("no choice shows a player what the GM hid", async () => {
    newWorld();
    const gm = open({ markers: [{ ...MARKER, id: "a" }], paths: [{ ...PATH, id: "a" }], regions: { a: { shape: "circle", lng: 0, lat: 0, radius: 50 } } });
    for (const { store } of [gm.mm.custom, gm.mm.path, gm.mm.regions]) await store.update("a", { hidden: true });
    const { flags } = gm;
    newBrowser();
    const page = open({ flags, isGM: false, tokens: [token({ hidden: true })], notes: [pin({ entry: { testUserPermission: () => false } })] });
    page.tool("visibility");
    const window = await page.window("visibility");
    for (const on of [false, true]) for (const kind of Object.keys(LAYERS)) window.type(kind, on);
    await settle();
    for (const source of ["custom-source", "custom-label-source", "path-source", "path-label-source", "region-source", "token-source", "token-scalable-source",
        "token-label-source", "token-scalable-label-source", "note-source", "note-scalable-source", "note-label-source", "note-scalable-label-source"])
        assert.deepEqual(page.drawn(source), [], source);
    // The window does not even tell that there is something.
    assert.doesNotMatch(window.element.textContent, /\d/);
    assert.equal(page.mm.lockedCount, 0);
});

test("tokens follow the hiding of Foundry", () => {
    const guard = token({ hidden: true }), ids = page => page.drawn("token-scalable-source").map(({ properties }) => properties.id);
    assert.deepEqual(ids(open({ tokens: [guard] })), ["t"], "the GM always sees them");
    const page = open({ isGM: false, tokens: [guard] });
    assert.deepEqual(ids(page), []);
    for (const hidden of [false, true, false]) {
        guard.hidden = hidden;
        report("updateToken", guard, { hidden });
        assert.deepEqual(ids(page), hidden ? [] : ["t"]);
    }
});

test("a pin of a GM without a journal is only for GMs, as in Foundry", () => {
    const ids = page => page.drawn("note-scalable-source").map(({ properties }) => properties.id);
    const gm = { isGM: true }, player = { isGM: false };
    for (const [more, expected] of [[{ author: gm, _source: { author: "gm" } }, false], [{ author: player, _source: { author: "p" } }, true],
        [{ author: null, _source: { author: null } }, true], [{ author: null, _source: { author: "deleted" } }, false],
        // With a journal, its permission decides.
        [{ author: gm, _source: { author: "gm" }, entry: { testUserPermission: () => true } }, true]]) {
        assert.deepEqual(ids(open({ isGM: false, notes: [pin(more)] })), expected ? ["n"] : [], JSON.stringify(more));
        assert.deepEqual(ids(open({ notes: [pin(more)] })), ["n"]);
    }
});

test("no window shows the name of a text instead of the text", async () => {
    newWorld();
    const page = open({ markers: [{ ...MARKER, id: "a" }], paths: [{ ...PATH, id: "a" }] });
    for (const { store } of [page.mm.custom, page.mm.path]) await store.update("a", { hidden: true });
    page.rightClick(70, 80);
    KINDS.paths.draw(page);
    page.mm.custom.showEditDialog("a");
    page.mm.path.showEditDialog("a");
    for (const name of ["visibility", "manage-markers", "manage-paths", "manage-regions"]) page.tool(name);
    await (await page.window("manager:markers")).press("key");
    const { windows } = page.mm.dialogs;
    await page.window("key");
    assert.deepEqual([...windows.keys()].sort(), ["key", "manager:markers", "manager:paths", "manager:regions", "marker:a", "marker:new", "path:a", "path:new", "visibility"]);
    for (const [key, { options }] of windows) assert.doesNotMatch(JSON.stringify([options.window, options.content, options.buttons]), /ATLAS\./, key);
});
