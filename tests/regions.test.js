import test from "node:test";
import assert from "node:assert/strict";
import { MapMarkers } from "../scripts/markers-on-globe.js";
import { Region } from "../scripts/markers/index.js";
import { REGION_DEFAULTS } from "../scripts/markers/region.js";
import { MAX_RADIUS, distanceKm, moveShape, openLine, regionGeometry } from "../scripts/regions/geometry.js";

const clone = data => JSON.parse(JSON.stringify(data));
const settings = { showRegions: true };
globalThis.game = {
    user: { isGM: true },
    settings: { get: (_id, key) => settings[key], set: async (_id, key, value) => { settings[key] = value; } },
    i18n: { localize: key => key }
};
const warnings = [];
globalThis.ui = { notifications: { warn: key => warnings.push(key), info() {}, error() {} } };
class ForcedDeletion {}
let ids = 0;
globalThis.foundry = { data: { operators: { ForcedDeletion } }, utils: {
    deepClone: clone, randomID: () => "id" + ids++,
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
function world(regions) {
    const hooks = [], flags = { "custom-markers": [{ id: "m" }], paths: [{ id: "p" }], ...regions && { regions } };
    const scene = { id: "s", writes: [], getFlag: (_id, key) => flags[key], async update(changes) {
        scene.writes.push(changes);
        await Promise.resolve();
        if (scene.offline) throw Error("offline");
        merge({ flags: { "atlas-overlay": flags } }, changes);
        for (const fn of hooks) fn(scene, changes);
    } };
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

test("regions are created, changed and deleted for every client, other data stays", async () => {
    const { flags, scene, client } = world(), gm = client(), other = client(), player = client();
    const before = clone([flags.paths, flags["custom-markers"]]);
    let changes = 0;
    player.mapMarkers.markers.push({ onRegionsChanged: () => changes++ });
    assert.deepEqual(gm.regions.all, []);

    const id = await gm.regions.create({ ...circle, label: "Shadow Court" });
    assert.deepEqual(flags.regions, { [id]: { ...REGION_DEFAULTS, ...circle, label: "Shadow Court" } });
    assert.deepEqual(player.regions.get(id), { ...flags.regions[id], id });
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
