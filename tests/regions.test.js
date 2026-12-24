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
globalThis.foundry = { utils: {
    deepClone: clone, hasProperty: (object, path) => path.split(".").reduce((value, key) => value?.[key], object) !== undefined
} };

// A scene that tells every open map about a change, as Foundry does.
function world(regions) {
    const hooks = [], flags = { regions, "custom-markers": [{ id: "m" }], paths: [{ id: "p" }] };
    const scene = { id: "s", getFlag: (_id, key) => flags[key], async setFlag(_id, key, value) {
        await Promise.resolve();
        flags[key] = clone(value);
        for (const fn of hooks) fn(scene, { flags: { "atlas-overlay": { [key]: value } } });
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
    const { flags, client } = world(undefined), gm = client(), player = client();
    const before = clone([flags.paths, flags["custom-markers"]]);
    let changes = 0;
    player.mapMarkers.markers.push({ onRegionsChanged: () => changes++ });
    assert.deepEqual(gm.regions.all, []);

    const id = await gm.regions.create({ ...circle, label: "Shadow Court" });
    assert.deepEqual(flags.regions, [{ ...REGION_DEFAULTS, ...circle, label: "Shadow Court", id }]);
    assert.deepEqual(player.regions.get(id), flags.regions[0]);
    assert.equal(changes, 1);
    const second = await gm.regions.create(square);
    assert.deepEqual(player.regions.all.map(region => region.id), [id, second]);

    // Two quick changes do not overwrite each other.
    await Promise.all([gm.regions.update(id, { radius: 150 }), gm.regions.update(id, { color: "#112233" })]);
    assert.equal(player.regions.get(id).radius, 150);
    assert.equal(player.regions.get(id).color, "#112233");
    assert.equal(player.regions.get(id).label, "Shadow Court");

    assert.equal(await gm.regions.delete(id), true);
    assert.equal(player.regions.get(id), null);
    assert.equal(await gm.regions.update(id, { label: "Late" }), false);
    assert.equal(warnings.at(-1), "ATLAS.notification.removed");
    assert.deepEqual([flags.paths, flags["custom-markers"]], before);
});
