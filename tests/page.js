// An open map with all its objects, windows, menus and settings, and with the toolbar
// as scripts/module.js builds it. Only Foundry and MapLibre are stand-ins.
import { readFileSync } from "node:fs";
import { TestElement, testDocument } from "./dom.js";
import { Localization } from "./i18n.js";
import { ForcedDeletion, clone, hasProperty, testScene } from "./scene.js";

const ID = "atlas-overlay";
export const lang = JSON.parse(readFileSync(new URL("../languages/en.json", import.meta.url)));
export const settle = () => new Promise(resolve => setImmediate(resolve));
export const format = (key, data = {}) => (lang[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => data[name]);
export const settings = {}, notices = [], opened = [], pings = [];
const specs = {}, hooks = new Map(), once = {};
export let tools = {};
let ids = 0;

globalThis.document = testDocument();
globalThis.window = Object.assign(new EventTarget(), { devicePixelRatio: 1, innerWidth: 1000, innerHeight: 800 });
globalThis.canvas = { scene: { getFlag: () => true }, ping: place => pings.push(place) };
globalThis.CONST = { TOKEN_DISPLAY_MODES: { NONE: 0, HOVER: 30, ALWAYS: 50 } };
Math.clamp ??= (x, min, max) => Math.max(min, Math.min(max, x));
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
// A picture arrives a little later, or not at all if its address says "missing".
globalThis.Image = class {
    naturalWidth = 512;
    naturalHeight = 512;
    set src(url) { this.url = url; setImmediate(() => url.includes("missing") ? this.onerror() : this.onload()); }
};
const watchers = name => hooks.get(name) ?? hooks.set(name, []).get(name);
globalThis.Hooks = {
    on: (name, fn) => { watchers(name).push(fn); return fn; }, once: (name, fn) => { once[name] ??= fn; },
    off: (name, fn) => { watchers(name).splice(watchers(name).indexOf(fn), 1); }
};
/** Foundry reports a change of a document. */
export const report = (name, ...args) => { for (const fn of [...watchers(name)]) fn(...args); };
globalThis.ui = {
    notifications: { info: text => notices.push(text), warn: text => notices.push(text), error: text => notices.push(text) },
    // Like Foundry 14: only a reset builds the tools again.
    controls: { render({ reset } = {}) {
        if (!reset) return;
        const controls = {};
        report("getSceneControlButtons", controls);
        ({ tools } = controls["globe-map"]);
    } }
};
class Dialog extends EventTarget {
    constructor(options) { super(); Object.assign(this, { options, front: 0 }); }
    async render() {
        await Promise.resolve();
        this.element = new TestElement("dialog");
        this.element.innerHTML = this.options.content;
        this.rendered = true;
        this.dispatchEvent(new Event("render"));
    }
    close() { this.rendered = false; this.dispatchEvent(new Event("close")); }
    bringToFront() { this.front++; }

    // What the user does.
    type(name, value) {
        const field = this.element.querySelector(`[name="${name}"]`);
        if (typeof value === "boolean") field.checked = value; else field.value = value;
        for (const type of ["input", "change"]) for (const target of [field, this.element]) target.dispatchEvent(new Event(type));
    }
    async press(action) {
        await this.options.buttons.find(button => button.action === action).callback({}, { form: this.element });
        if (this.options.form.closeOnSubmit) this.close();
    }
    async pressRow(id, action) {
        const button = this.element.querySelectorAll("tr[data-id]").find(row => row.dataset.id === id)
            .querySelector(`[data-atlas-action="${action}"]`);
        this.element.delegated({ preventDefault() {}, currentTarget: button });
        await settle();
    }
}
// The few parts of jQuery that the windows use.
globalThis.$ = nodes => new Query([nodes].flat());
class Query {
    jquery = true;
    constructor(nodes) { this.nodes = nodes; }
    get length() { return this.nodes.length; }
    find(selector) { return new Query(this.nodes.flatMap(node => node.querySelectorAll(selector))); }
    each(fn) { this.nodes.forEach((node, i) => fn(i, node)); }
    prop(name) { return !!this.nodes[0]?.[name]; }
    val(value) { return value === undefined ? this.nodes[0]?.value : this.each((_, node) => { node.value = value; }); }
    html(text) { return this.each((_, node) => { node.innerHTML = text; }); }
    on(types, selector, fn) {
        if (fn) return this.each((_, node) => { node.delegated = fn; });
        this.each((_, node) => types.split(" ").forEach(type => node.addEventListener(type, selector)));
    }
}
// The world folder on the server, for the key of what is hidden.
export const files = new Map();
const FilePicker = {
    async createDirectory() {}, async configurePath() {}, browse: async () => ({ files: [...files.keys()], private: true }),
    async upload(_source, folder, file) {
        files.set(`${folder}/${file.name}`, await file.text());
        return { path: `${folder}/${file.name}` };
    }
};
globalThis.fetch = async path => ({ ok: files.has(path), json: async () => JSON.parse(files.get(path)) });
globalThis.foundry = { applications: { api: { DialogV2: Dialog }, apps: { FilePicker: { implementation: FilePicker } } }, data: { operators: { ForcedDeletion } }, utils: {
    deepClone: clone, debounce: fn => fn, randomID: () => "id" + ids++, getRoute: path => path, hasProperty
} };
const entry = (id, readable = true) => [id, { id, name: id, testUserPermission: () => readable, sheet: { render: () => opened.push(id) } }];
const journal = new Map([entry("public"), entry("secret", false)]);
const collection = (documents = []) => Object.assign(new Map(documents.map(document => [document.id, document])), { map: fn => documents.map(fn) });
const scenes = [];
globalThis.game = {
    user: { isGM: true }, users: { getDesignatedUser: () => ({ isSelf: true }) }, world: { id: "w" }, scenes: { contents: scenes }, modules: new Map([[ID, {}]]), i18n: new Localization(lang),
    journal: Object.assign(journal, { [Symbol.iterator]: () => journal.values() }),
    // As in Foundry, a change of a setting is reported to the module.
    settings: {
        register: (_id, key, spec) => { specs[key] = spec; }, get: (_id, key) => key in settings ? settings[key] : specs[key].default,
        async set(_id, key, value) { settings[key] = value; specs[key].onChange?.(value); }
    }
};
await import("../scripts/module.js");
once.init();
const { MapMarkers } = await import("../scripts/markers-on-globe.js");
const { SHOWN } = await import("../scripts/constants.js");

// Like MapLibre: only a Point or an array is a place. Anything else is the whole screen.
class Point { constructor(x, y) { Object.assign(this, { x, y }); } }
const isPlace = place => place instanceof Point || Array.isArray(place);

let last;
// An open map on which one degree is ten pixels. Everyone in this browser sees the same `flags`.
export function open({ regions = {}, markers = [], paths = [], flags = { regions: clone(regions), paths: clone(paths), "custom-markers": clone(markers) },
    tokens, notes, isGM = true, units = "km" } = {}) {
    last?.destroy();
    for (const key of Object.values(SHOWN)) delete settings[key];
    settings.distanceUnits = units;
    game.user = { id: "me", isGM };
    for (const list of [notices, opened, pings]) list.length = 0;
    const listeners = {}, scene = testScene(flags, { width: 3600, height: 1800, padding: 0, grid: { sizeX: 0 }, watchers: watchers("updateScene"),
        tokens: collection(tokens), notes: collection(notes) });
    for (const document of [...tokens ?? [], ...notes ?? []]) document.parent = scene;
    scenes.splice(0, 1, scene);
    const layers = new Map(), sources = {}, canvas = Object.assign(new EventTarget(), { style: {} });
    const map = {
        flights: [], getCanvas: () => canvas, dragPan: { enable() { this.off = false; }, disable() { this.off = true; } },
        getStyle: () => ({ layers: [] }), addLayer: layer => layers.set(layer.id, clone(layer)), getLayer: id => layers.get(id), removeLayer: id => layers.delete(id),
        setLayoutProperty: (id, key, value) => { (layers.get(id).layout ??= {})[key] = value; }, setPaintProperty() {}, remove() {},
        // Like MapLibre: an image must be removed before another one takes its name.
        images: new Map(), hasImage: id => map.images.has(id), removeImage: id => { map.images.delete(id); },
        addImage(id, image) { if (this.hasImage(id)) throw Error(`An image named "${id}" already exists`); this.images.set(id, image); },
        removeSource: id => { delete sources[id]; }, addSource: (id, { data }) => { sources[id] = { data, setData(next) { this.data = next; } }; }, getSource: id => sources[id],
        project: ([lng, lat]) => ({ x: lng * 10, y: lat * 10 }),
        unproject: place => { const { x, y } = Array.isArray(place) ? new Point(...place) : place; return { lng: x / 10, lat: y / 10 }; },
        on: (type, fn) => { (listeners[type] ??= []).push(fn); }, queryRenderedFeatures: (place, { layers }) => (isPlace(place) ? hits : [...hits, ...elsewhere]).filter(hit => layers.includes(hit.layer.id)),
        getContainer: () => ({ getBoundingClientRect: () => ({ left: 0, right: 1000, top: 0, bottom: 800 }) }),
        getZoom: () => 6, getCenter: () => ({ lng: 0, lat: 0 }), flyTo: flight => map.flights.push(flight)
    };
    const mm = last = new MapMarkers(map, scene, "globe", null, { is2D: true });
    game.modules.get(ID).mapMarkers = mm;
    ui.controls.render({ reset: true });

    let hits = [], elsewhere = [];
    const feature = ([layer, id]) => ({ layer: { id: layer }, properties: { id, ...layer.startsWith("region-") && { part: layer.split("-")[1] } } });
    const at = (x, y) => ({ point: new Point(x, y), originalEvent: { clientX: x, clientY: y, preventDefault() {} }, preventDefault() { this.defaultPrevented = true; } });
    const move = (x, y) => { mm._pendingMove = at(x, y); mm._flushMove(); };
    const click = (x, y) => { move(x, y); mm._onMapClick(at(x, y)); };
    return {
        flags, scene, map, mm, move, click,
        saved: () => Object.values(flags.regions),
        under: (...found) => { hits = found.map(feature); },
        elsewhere: (...found) => { elsewhere = found.map(feature); },
        tool: name => tools[name].onChange({}, !tools[name].active),
        doubleClick: (x, y) => { click(x, y); click(x, y); const event = at(x, y); for (const fn of listeners.dblclick) fn(event); return !!event.defaultPrevented; },
        rightClick: (x, y) => mm._onContextMenu(at(x, y)),
        key: name => mm._onKeyDown({ key: name, stopPropagation() {} }),
        // Hold the left button for longer than half a second. Needs mock timers.
        longPress(timers) {
            const event = type => Object.assign(new Event(type), { button: 0, pointerType: "mouse", offsetX: 70, offsetY: 80, clientX: 70, clientY: 80 });
            pings.length = 0;
            canvas.dispatchEvent(event("pointerdown"));
            timers.tick(600);
            canvas.dispatchEvent(event("pointerup"));
            return pings.length;
        },
        async window(key) { await settle(); return mm.dialogs.windows.get(key) ?? null; },
        menu: () => document.querySelectorAll("#globe-context-menu").flatMap(menu => menu.children),
        /** What the source of a layer holds, for the features of that layer. */
        drawn: source => sources[source].data.features,
        /** The layers that this user has not switched off, by the start of their names. */
        visible: name => [...layers.values()].filter(layer => layer.id.startsWith(name) && layer.layout?.visibility !== "none").map(layer => layer.id),
        preview: part => sources["region-preview-source"].data.features.filter(({ properties }) => !part || properties.part === part)
    };
}
