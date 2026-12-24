import test from "node:test";
import assert from "node:assert/strict";
import { MapMarkers } from "../scripts/markers-on-globe.js";
import { Region } from "../scripts/markers/index.js";
import { REGION_DEFAULTS } from "../scripts/markers/region.js";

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
