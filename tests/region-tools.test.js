// The tools, windows and menu of regions.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { format, lang, notices, open, opened, pings, settings, settle, tools } from "./page.js";
import { REGION_DEFAULTS } from "../scripts/markers/region.js";
import { canHide } from "../scripts/hiding.js";
import { vault } from "../scripts/secrets.js";

const circle = { ...REGION_DEFAULTS, shape: "circle", lng: 10, lat: 50, radius: 100 };
const square = { ...REGION_DEFAULTS, shape: "polygon", points: [[0, 0], [10, 0], [10, 10], [0, 10]] };
const FILL = "region-fill-layer", LABEL = "region-label-layer";
afterEach(() => { for (const node of [...document.body.children]) node.remove(); });

test("a circle takes two clicks, a live preview and a window", async () => {
    const page = open();
    page.tool("draw-circle");
    assert.equal(notices.length, 1);
    assert.equal(page.map.dragPan.off, true);
    page.click(100, 500);
    page.click(102, 500); // The second half of a double-click.
    page.move(100, 510);
    assert.equal(page.preview("label")[0].properties.label, "111.2 km");
    page.click(100, 510);
    assert.equal(page.map.dragPan.off, false);

    const window = await page.window("region:new");
    assert.deepEqual(page.saved(), [], "nothing is saved before the GM agrees");
    assert.equal(page.preview("fill")[0].properties.color, REGION_DEFAULTS.color);
    window.type("color", "#112233");
    window.type("label", '  "Shadow" <Court> ');
    window.type("borderWidth", "99");
    assert.equal(page.preview("fill")[0].properties.color, "#112233");
    assert.equal(page.preview("label")[0].properties.label, '"Shadow" <Court>');
    // A second region has to wait for the first.
    page.tool("draw-polygon");
    assert.equal(window.front, 1);
    assert.equal(page.mm.isDrawing, false);
    await window.press("ok");
    // Whether it is hidden is known from the place where it is kept.
    const { hidden, ...defaults } = REGION_DEFAULTS;
    assert.deepEqual(page.saved(), [{ ...defaults, shape: "circle", lng: 10, lat: 50, radius: 111.195,
        color: "#112233", label: '"Shadow" <Court>', borderWidth: 12 }]);
    assert.deepEqual(page.preview(), []);
});

test("a polygon ends at its first corner, with a double-click, Enter or its tool", async () => {
    const ends = {
        corner: page => page.click(4, 3),
        doubleClick: page => assert.equal(page.doubleClick(50, 100), true, "the map must not zoom in"),
        enter: page => page.key("Enter"),
        tool: page => page.tool("draw-polygon")
    };
    for (const [name, end] of Object.entries(ends)) {
        const page = open();
        page.tool("draw-polygon");
        for (const [x, y] of [[0, 0], [100, 0], [100, 100]]) page.click(x, y);
        end(page);
        const window = await page.window("region:new");
        assert.equal(window.element.querySelector('[name="radius"]'), null);
        await window.press("ok");
        assert.deepEqual(page.saved()[0].points, [[0, 0], [10, 0], [10, 10], ...name === "doubleClick" ? [[5, 10]] : []], name);
    }
});

test("an unfinished region leaves nothing behind", async () => {
    const page = open();
    for (const [tool, clicks, end] of [["draw-circle", 1, () => page.key("Escape")], ["draw-circle", 1, () => page.rightClick(0, 0)],
        ["draw-circle", 1, () => page.tool("draw-circle")], ["draw-circle", 0, () => page.key("Enter")], ["draw-polygon", 2, () => page.key("Enter")]]) {
        page.tool(tool);
        for (let i = 0; i < clicks; i++) page.click(i * 100, 500);
        page.move(50, 700);
        end();
        assert.equal(page.mm.isDrawing, false);
        assert.equal(page.map.dragPan.off, false);
        assert.deepEqual(page.preview(), []);
        assert.equal(await page.window("region:new"), null);
    }
    // The window can be cancelled too.
    page.tool("draw-circle");
    page.click(0, 0);
    page.move(0, 50);
    page.key("Enter");
    (await page.window("region:new")).close();
    assert.deepEqual(page.preview(), []);
    assert.deepEqual(page.scene.writes, []);
});

test("the toolbar follows the drawing, and only one thing is drawn", () => {
    const page = open(), state = () => ["draw-path", "draw-circle", "draw-polygon"].map(name => format(tools[name].title));
    const pressed = () => Object.values(tools).filter(tool => tool.active).map(tool => tool.name);
    assert.deepEqual(state(), ["Draw Path", "Draw Circle", "Draw Polygon"]);
    page.tool("draw-circle");
    assert.deepEqual(state(), ["Draw Path", "Cancel Circle", "Draw Polygon"]);
    assert.ok(pressed().includes("draw-circle"));
    page.tool("draw-polygon");
    assert.deepEqual(state(), ["Draw Path", "Draw Circle", "Finish Polygon"]);
    page.tool("draw-path");
    assert.deepEqual(state(), ["Finish Path", "Draw Circle", "Draw Polygon"]);
    page.tool("draw-circle");
    assert.deepEqual(state(), ["Draw Path", "Cancel Circle", "Draw Polygon"]);
    page.key("Escape");
    assert.deepEqual(state(), ["Draw Path", "Draw Circle", "Draw Polygon"]);
    assert.ok(!pressed().includes("draw-circle"));
});

test("players have no drawing tools", async () => {
    const page = open({ isGM: false, regions: { a: circle } });
    assert.deepEqual(Object.keys(tools), ["toggle-projection", "visibility"]);
    page.mm.regionTools.toggleDrawing("circle");
    page.mm.path.toggleDrawMode();
    assert.equal(page.mm.isDrawing, false);
});

test("the region editor sends only what was changed", async () => {
    const page = open({ regions: { a: { ...circle, label: "Old", journalId: "gone" } }, units: "mi" });
    const edit = async () => { page.mm.regionTools.showEditDialog("a"); return page.window("region:a"); };
    // 100 km are 62.137 miles. The rounding in the field is not a change.
    let window = await edit();
    assert.equal(window.element.querySelector('[name="radius"]').value, "62.137");
    await window.press("ok");
    assert.deepEqual(page.scene.writes, []);

    window = await edit();
    window.type("radius", "10");
    window.type("fillOpacity", "40");
    // Meanwhile another GM paints the region.
    await page.mm.regions.update("a", { color: "#abcdef" });
    await window.press("ok");
    assert.deepEqual(page.scene.writes.at(-1), { regions: { a: { fillOpacity: 0.4, radius: 16.09344 } } });
    assert.deepEqual(page.flags.regions.a, { ...circle, label: "Old", journalId: "gone", color: "#abcdef", fillOpacity: 0.4, radius: 16.09344 });

    // Nonsense in a number field changes nothing.
    window = await edit();
    window.type("radius", "-5");
    window.type("borderWidth", "");
    await window.press("ok");
    assert.equal(page.scene.writes.length, 2);
});

test("the list of regions follows changes and finds hidden regions", async () => {
    const page = open({ regions: { big: { ...square, label: "<b>War</b>" }, a: circle } });
    page.tool("manage-regions");
    const window = await page.window("manager:regions");
    const rows = () => window.element.querySelectorAll("tr[data-id]").map(row => row.children.slice(0, 2).map(cell => cell.textContent.trim()));
    assert.deepEqual(rows(), [["<b>War</b>", "Polygon, corners: 4"], ["unnamed region", "Circle, radius 100.0 km"]]);
    await page.mm.regions.update("a", { label: "Court" });
    settings.distanceUnits = "mi";
    page.mm.regionTools.refreshDistances();
    assert.deepEqual(rows()[1], ["Court", "Circle, radius 62.1 mi"]);

    settings.showRegions = false;
    window.element.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
    await window.pressRow("a", "pan-to");
    assert.equal(settings.showRegions, true);
    assert.deepEqual(page.map.flights.map(({ center }) => center.map(Math.round)), [[10, 50]]);
    await window.pressRow("big", "edit");
    assert.ok(await page.window("region:big"));

    await window.pressRow("a", "delete");
    await (await page.window("delete:region:a")).press("no");
    assert.equal(page.saved().length, 2);
    for (const id of ["a", "big"]) {
        await window.pressRow(id, "delete");
        await (await page.window("delete:region:" + id)).press("yes");
        await settle();
    }
    assert.deepEqual(page.saved(), []);
    assert.equal(window.element.textContent.trim(), format("ATLAS.manager.noRegions"));
});

test("a right click in a region offers to edit it or to create a marker", async () => {
    const page = open({ regions: { a: circle, big: { ...square, label: "War", journalId: "public" } } });
    const items = () => { page.rightClick(70, 80); return page.menu().map(item => item.textContent); };
    page.under([FILL, "a"]);
    assert.deepEqual(items(), ["Edit Region", "Create Marker Here"]);
    page.menu()[0].dispatchEvent(new Event("click"));
    assert.ok(await page.window("region:a"));

    let place;
    page.mm.custom.showCreateDialog = lngLat => { place = lngLat; };
    items();
    page.menu()[1].dispatchEvent(new Event("click"));
    assert.deepEqual(place, { lng: 7, lat: 8 });
    // The name tells two regions apart. A region is hit by its border too.
    page.under([FILL, "a"], [FILL, "big"], ["region-border-layer", "a"]);
    assert.deepEqual(items(), ["Open Journal: War", "Edit Region: unnamed region", "Edit Region: War", "Create Marker Here"]);
    page.menu()[0].dispatchEvent(new Event("click"));
    assert.deepEqual(opened, ["public"]);
    // Outside a region the click still belongs to the markers.
    page.under();
    place = null;
    page.rightClick(70, 80);
    assert.deepEqual(place, { lng: 7, lat: 8 });
});

test("a marker inside a region keeps its own menu", () => {
    const page = open({ regions: { a: circle } }), { custom } = page.mm, layer = custom.layerIDs[0];
    custom.data = [{ id: "m" }];
    page.under([layer, "m"], [FILL, "a"]);
    page.rightClick(70, 80);
    assert.deepEqual(page.menu().map(item => item.textContent), ["Edit", "Delete"]);
});

test("players open only the journals that they may read", () => {
    const page = open({ isGM: false, regions: { a: { ...circle, journalId: "secret" }, b: { ...circle, journalId: "public" }, c: circle } });
    for (const [id, expected] of [["a", []], ["c", []], ["b", ["Open Journal"]]]) {
        page.under([FILL, id]);
        page.rightClick(70, 80);
        assert.deepEqual(page.menu().map(item => item.textContent), expected, id);
    }
});

test("a double-click on the name of a region opens its journal", () => {
    const page = open({ regions: { a: { ...circle, journalId: "public" }, b: circle } });
    page.under([LABEL, "a"]);
    assert.equal(page.doubleClick(100, 500), true);
    assert.deepEqual(opened, ["public"]);
    // Anywhere else the map zooms in as usual.
    for (const hit of [[FILL, "a"], [LABEL, "b"]]) {
        page.under(hit);
        assert.equal(page.doubleClick(100, 500), false);
    }
    assert.deepEqual(opened, ["public"]);
});

test("a long press pings, but not on a marker or on a name that can be dragged or is hidden", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const press = page => page.longPress(t.mock.timers);
    const regions = { a: circle, locked: { ...circle, locked: true }, secret: { ...circle, locked: true } };
    for (const isGM of [true, false]) {
        const page = open({ isGM, regions }), layer = page.mm.custom.layerIDs[0];
        page.mm.regions.get("secret").hidden = true;
        // A marker or a name somewhere else on the screen does not matter.
        page.elsewhere([layer, "m"], [LABEL, "a"], [LABEL, "secret"]);
        assert.equal(press(page), 1);
        assert.deepEqual([pings[0].x, pings[0].y, pings[0].zoom].map(Math.round), [1870, 820, 6]);
        page.under([layer, "m"]);
        assert.equal(press(page), 0);
        for (const [hit, expected] of [[[FILL, "a"], 1], [[FILL, "secret"], 1], [[LABEL, "locked"], 1], [[LABEL, "a"], isGM ? 0 : 1], [[LABEL, "secret"], 0]]) {
            page.under(hit);
            assert.equal(press(page), expected, `${isGM} ${hit}`);
        }
    }
});

test("a region beyond the edge of the map stays in its window or in the list", async () => {
    const page = open({ regions: { lost: { ...circle, lat: 88, label: "Lost" }, a: circle } });
    page.tool("draw-circle");
    page.click(0, 873);
    page.click(0, 880);
    const editor = await page.window("region:new");
    await editor.press("ok");
    assert.equal(notices.at(-1), lang["ATLAS.notification.regionOutside"]);
    assert.equal(editor.rendered, true);
    editor.type("radius", "500");
    await editor.press("ok");
    assert.equal(editor.rendered, false);
    assert.equal(page.saved().length, 3);

    page.tool("manage-regions");
    const list = await page.window("manager:regions");
    const row = id => list.element.querySelectorAll("tr[data-id]").find(({ dataset }) => dataset.id === id);
    for (const [id, onMap] of [["a", true], ["lost", false]]) {
        assert.equal(row(id).querySelectorAll(".fa-triangle-exclamation").length, onMap ? 0 : 1);
        assert.equal(!!row(id).querySelector('[data-atlas-action="pan-to"]'), onMap);
    }
    await list.pressRow("lost", "delete");
    await (await page.window("delete:region:lost")).press("yes");
    await settle();
    assert.equal(page.saved().length, 2);
});

// Keys and encryption have their own tests. Here only the windows count.
function withKeys(page, { state = "ready", locked = 0 } = {}) {
    const calls = [], { regions } = page.mm;
    Object.defineProperty(regions, "lockedCount", { get: () => locked, configurable: true });
    Object.defineProperty(vault, "state", { get: () => state, configurable: true });
    Object.assign(vault, {
        load: async () => {}, reload: async () => {}, exportKey: () => state === "ready" ? "key1" : null,
        async createKey() {
            calls.push("createKey");
            if (page.offline) throw Object.assign(Error("offline"), { notification: "ATLAS.notification.keyFailed" });
            state = "ready";
        },
        async importKey(text) {
            if (!text.trim().startsWith("key")) return false;
            state = "ready";
            if (text.trim() === "key2") locked = 0;
            return true;
        }
    });
    Object.assign(regions, {
        create: async region => { calls.push(["create", region]); return "id"; },
        update: async (id, patch) => { calls.push(["update", id, patch]); return true; }
    });
    return calls;
}
const drawn = async page => {
    page.tool("draw-circle");
    page.click(0, 0);
    page.click(0, 100);
    return page.window("region:new");
};

test("a region is hidden and shown in its window and in the list", async () => {
    const page = open({ regions: { a: { ...circle, label: "Secret" } } }), calls = withKeys(page);
    page.mm.regionTools.showEditDialog("a");
    const editor = await page.window("region:a");
    assert.equal(editor.element.querySelector('[name="hidden"]').checked, false);
    editor.type("hidden", true);
    await editor.press("ok");
    assert.deepEqual(calls.splice(0), [["update", "a", { hidden: true }]]);

    page.tool("manage-regions");
    const list = await page.window("manager:regions");
    await list.pressRow("a", "toggle-hidden");
    page.mm.regions.get("a").hidden = true;
    page.mm.regionTools.onRegionsChanged();
    assert.equal(list.element.querySelector("td").querySelectorAll(".fa-eye-slash").length, 1);
    await list.pressRow("a", "toggle-hidden");
    assert.deepEqual(calls, [["update", "a", { hidden: true }], ["update", "a", { hidden: false }]]);
});

test("a region that was not saved stays in its window", async () => {
    const page = open(), calls = withKeys(page);
    page.mm.regions.create = async () => false;
    const window = await drawn(page);
    window.type("label", "Secret");
    window.type("hidden", true);
    await window.press("ok");
    assert.equal(window.rendered, true);
    assert.equal(window.element.querySelector('[name="label"]').value, "Secret");
    assert.equal(page.preview("fill").length, 1);
    page.mm.regions.create = async region => { calls.push(region.hidden); return "id"; };
    await window.press("ok");
    assert.equal(window.rendered, false);
    assert.deepEqual(calls, [true]);
});

test("before the first hidden region of a copied scene the GM chooses a key", async () => {
    const page = open(), calls = withKeys(page, { state: "missing" });
    const window = await drawn(page);
    window.type("hidden", true);
    for (const answer of ["cancel", "create", "create"]) {
        page.offline = !page.offline && answer === "create";
        const saving = window.press("ok"), choice = await page.window("key:first");
        assert.match(choice.element.textContent, /not the key that opens them/);
        assert.ok(!calls.some(([name]) => name === "create"));
        // The list can ask for the same thing meanwhile. One question is enough.
        assert.equal(await canHide(page.mm), false);
        await choice.press(answer);
        if (page.offline) {
            // The question stays open. The GM can still add a key.
            assert.equal(notices.pop(), format("ATLAS.notification.keyFailed"));
            assert.equal(choice.rendered, true);
            await choice.press("cancel");
        }
        await saving;
        assert.equal(window.rendered, answer === "cancel" || page.offline);
    }
    assert.deepEqual(calls.slice(0, 2), ["createKey", "createKey"]);
    assert.deepEqual(calls.slice(2).map(([name, region]) => [name, region.hidden]), [["create", true]]);

    // A visible region needs no key.
    const other = open(), saved = withKeys(other, { state: "missing" });
    await (await drawn(other)).press("ok");
    assert.equal(saved[0][1].hidden, false);
});

test("the key is copied, and only a real key is accepted", async () => {
    const page = open(), copied = [];
    game.clipboard = { copyPlainText: async text => copied.push(text) };
    withKeys(page, { locked: 3 });
    page.tool("manage-regions");
    const list = await page.window("manager:regions");
    assert.match(list.element.textContent, /without a key: 3/);
    await list.press("key");
    assert.equal(list.rendered, true);
    let window = await page.window("key");
    window.element.delegated({ preventDefault() {} });
    await settle();
    assert.deepEqual(copied, ["key1"]);
    // The key itself is not on the screen, which the GM may be sharing.
    assert.doesNotMatch(window.element.textContent, /key1/);
    for (const text of ["", "nonsense"]) {
        window.type("key", text);
        await window.press("ok");
        assert.equal(notices.pop(), lang["ATLAS.dialog.key.invalid"]);
        assert.equal(window.rendered, true);
    }
    // The key of a third world is kept, but the GM hears that it does not help here.
    window.type("key", "key3");
    await window.press("ok");
    assert.equal(notices.pop(), format("ATLAS.dialog.key.still", { count: 3 }));
    await list.press("key");
    window = await page.window("key");
    window.type("key", " key2 ");
    await window.press("ok");
    assert.equal(window.rendered, false);
    assert.equal(notices.pop(), lang["ATLAS.dialog.key.added"]);
});
