import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { deflateRawSync, gzipSync } from "node:zlib";
import { PMTiles, zxyToTileId } from "../lib/pmtiles/pmtiles-bundle.js";
import { checkRelease, mapNames } from "../build/check-release.mjs";
import { openArchive, verifyArchive, writeArchive } from "../build/pmtiles.mjs";
import { SplitArchive, inflateTile, readRange } from "../scripts/tiles/archive.js";
import { Localization } from "./i18n.js";

globalThis.window = { devicePixelRatio: 1 };
globalThis.document = Object.assign(new EventTarget(), { hidden: false });
globalThis.location = { origin: "https://game.example" };
const { candidates, localUrl, prepareMap, resolveBase, wikiStyle, lookupFactory, DATA, LEGACY, AUTO, MAPS } = await import("../scripts/tiles/providers.js");
const { MapSession, fallbackMessage, isFallback } = await import("../scripts/map.js");
const { describeMap } = await import("../scripts/map-info.js");
const { chosenMap, settingsFor, describeChoice } = await import("../scripts/map-picker.js");
const overview = readFileSync(new URL("../lib/pathfinder-wiki-maps/data/overview.pmtiles", import.meta.url));
const slice = (bytes, offset, length) => Uint8Array.from(bytes.subarray(offset, offset + length)).buffer;

// Fails on a text that is missing and on a placeholder without a value.
class CompleteTexts extends Localization {
    localize(key, data) {
        assert.ok(this.translations[key], key);
        if (data) for (const [, name] of this.translations[key].matchAll(/\{(\w+)\}/g)) assert.ok(data[name] !== undefined, key);
        return super.localize(key, data);
    }
}

// Serves the real overview file. `fail(range, options)` may return an error to throw.
async function withMapServer(fail, run, userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/159.0.0.0") {
    const saved = ["fetch", "navigator", "maplibregl"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
    const set = (key, value) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    const requests = [];
    let load;
    set("navigator", { userAgent });
    set("maplibregl", { addProtocol(_, fn) { load = fn; } });
    set("fetch", async (url, options) => {
        const range = options.headers?.Range;
        requests.push({ url, range, cache: options.cache });
        options.signal?.throwIfAborted();
        const error = fail(range, options);
        if (error) throw error;
        const [start, end] = range ? range.slice(6).split("-").map(Number) : [0, overview.length - 1];
        return new Response(slice(overview, start, end - start + 1), range ? { status: 206,
            headers: { "content-range": `bytes ${start}-${end}/${overview.length}` } } : { status: 200 });
    });
    try {
        return await run({ requests, tile: (map, path) => load({ url: map.style.sources.golarion.url + path }, new AbortController()) });
    } finally {
        for (const [key, old] of saved) old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key];
    }
}
const overviewCandidate = () => candidates({ mode: "local", local: "" })[0];
const [FULL, STANDARD] = MAPS.map(map => map.local);

test("source order is explicit and local mode never contacts an online provider", () => {
    const types = (mode,local) => candidates({mode,local}).map(c => c.type);
    assert.deepEqual(types("proxy",LEGACY), ["proxy","local","overview"]);
    assert.deepEqual(types("direct",LEGACY), ["direct","local","overview"]);
    assert.deepEqual(types("local",""), ["overview"]);
    assert.deepEqual(types("local","data/maps.pmtiles"), ["local","overview"]);
    assert.equal(localUrl(LEGACY), "https://game.example/modules/atlas-overlay/lib/pathfinder-wiki-maps/data/golarion.pmtiles");
    assert.equal(localUrl("pmtiles://https://cdn.example/my.pmtiles"), "https://cdn.example/my.pmtiles");
    assert.equal(resolveBase("/maps"), "https://game.example/maps/");
    assert.throws(() => resolveBase("http://other.example"));
    assert.throws(() => resolveBase("https://a:b@example.com/"));
});

test("the most detailed installed map is used, then the smaller ones, then the overview", () => {
    const [full, standard, light] = MAPS.map(map => map.id);
    const types = (local, ids, mode = "local") =>
        candidates({ mode, local, installed: id => ids.includes(id) }).map(c => c.type).join();
    assert.equal(types(AUTO, [full, standard]), "full,standard,overview");
    assert.equal(types(AUTO, [full]), "full,overview");
    assert.equal(types(AUTO, [standard]), "standard,overview");
    assert.equal(types(AUTO, [light]), "light,overview");
    assert.equal(types(AUTO, [light, standard, full]), "full,standard,light,overview");
    assert.equal(types(" auto ", []), "overview");
    assert.equal(types(AUTO, [standard], "proxy"), "proxy,standard,overview");
    // A file that the GM chose comes first, also when it is one of the two maps.
    assert.equal(types("maps/own.pmtiles", [full, standard]), "local,full,standard,overview");
    assert.equal(types(STANDARD, [full, standard]), "standard,full,overview");
    assert.equal(types(FULL, [full, standard]), "full,standard,overview");
    assert.equal(types("modules/atlas-overlay-map/golarion.pmtiles", [full, standard]), "full,standard,overview");
    // The full map was removed, but the setting still names it.
    assert.equal(types(FULL, [standard, light]), "standard,light,full,overview");
    assert.equal(types(FULL, []), "full,overview");
    assert.equal(types("", [full, standard]), "overview", "an empty field asks for the overview");
});

test("only an unexpected map counts as a fallback", () => {
    const [full, standard] = MAPS.map(map => map.id);
    const fallback = (type, local, ids, mode = "local") => isFallback(type, { mode, local, installed: id => ids.includes(id) });
    assert.equal(fallback("full", AUTO, [full, standard]), false);
    assert.equal(fallback("standard", AUTO, [standard]), false);
    assert.equal(fallback("standard", AUTO, [full, standard]), true, "the full map is damaged");
    assert.equal(fallback("overview", AUTO, []), true, "no map is installed");
    assert.equal(fallback("overview", "", [full]), false, "the GM asked for the overview");
    assert.equal(fallback("standard", STANDARD, [full, standard]), false);
    assert.equal(fallback("standard", AUTO, [standard], "proxy"), true);
    assert.equal(fallback("proxy", AUTO, [standard], "proxy"), false);
    // The GM removed the module of the chosen map and has another one.
    assert.equal(fallback("standard", FULL, [standard]), false);
    assert.equal(fallback("overview", FULL, []), true);
});

test("one list stands for the map settings and leaves the stored values as they were", () => {
    const lang = JSON.parse(readFileSync(new URL("../languages/en.json", import.meta.url)));
    const before = globalThis.game, [full, standard, light] = MAPS.map(map => map.id);
    const own = "https://maps.example/own.pmtiles";
    // Every setting that a world can have from 0.2.x and 0.3.0.
    const stored = [
        ["auto", "local", AUTO], ["auto", "local", " auto "], ["overview", "local", ""], ["overview", "local", undefined],
        ["full", "local", FULL], ["standard", "local", STANDARD], ["standard", "local", "/modules/atlas-overlay-map-standard/golarion.pmtiles"],
        ["light", "local", MAPS[2].local], ["local", "local", own], ["local", "local", LEGACY], ["proxy", "proxy", AUTO], ["direct", "direct", own]
    ];
    for (const [choice, mode, local] of stored) assert.equal(chosenMap({ mode, local }), choice, `${mode} ${local}`);

    // Choosing an entry writes settings that show the same entry again.
    for (const choice of [AUTO, "full", "standard", "light", "overview", "proxy", "direct"])
        for (const local of [AUTO, own, FULL, ""]) assert.equal(chosenMap(settingsFor(choice, { local })), choice);
    assert.deepEqual(settingsFor(AUTO, { local: own }), { mode: "local", local: AUTO });
    assert.deepEqual(settingsFor("standard", { local: own }), { mode: "local", local: STANDARD });
    assert.deepEqual(settingsFor("overview", { local: own }), { mode: "local", local: "" });
    // The own file stays, also as the backup of an online source.
    assert.deepEqual(settingsFor("local", { local: own }), { mode: "local", local: own });
    assert.deepEqual(settingsFor("proxy", { local: own }), { mode: "proxy", local: own });

    try {
        globalThis.game = { i18n: new CompleteTexts(lang) };
        const source = type => lang["ATLAS.source." + type];
        const describe = (choice, ids, from = AUTO) => describeChoice(choice, { ...settingsFor(choice, { local: from }), installed: id => ids.includes(id) });
        assert.ok(describe(AUTO, [light, standard]).includes(source("standard")));
        assert.equal(describe(AUTO, []), lang["ATLAS.mapPicker.none"]);
        assert.equal(describe("full", [full]), lang["ATLAS.mapPicker.about.full"]);
        assert.ok(describe("full", [light]).endsWith(`: ${source("light")}.`), "the map that is really drawn");
        assert.ok(describe("full", []).endsWith(`: ${source("overview")}.`));
        assert.ok(describe("proxy", [standard]).endsWith(`: ${source("standard")}.`));
        assert.ok(describe("proxy", [], "").endsWith(`: ${source("overview")}.`));
        assert.equal(describe("local", [standard], own), lang["ATLAS.mapPicker.about.local"]);
        for (const choice of ["overview", "light", "standard", "direct"]) assert.ok(describe(choice, [light, standard]));
    } finally { globalThis.game = before; }
});

test("overview PMTiles decodes at both ends of the zoom range", async () => {
    const archive = new PMTiles({getKey: () => "overview",
        getBytes: async (start,length) => ({data:slice(overview,start,length)})});
    const h = await archive.getHeader();
    assert.equal(h.maxZoom,5);
    assert.equal(h.tileType,1);
    assert.equal(h.tileDataOffset+h.tileDataLength,overview.length);
    assert.ok((await archive.getZxy(0,0,0)).data.byteLength);
    assert.ok((await archive.getZxy(5,15,12)).data.byteLength);
    assert.equal(await archive.getZxy(6,30,24),undefined);
});

test("read across a nonstandard chunk boundary, cache and cancel", async () => {
    const bytes = Buffer.from(overview.subarray(0,20000));
    bytes[99] = 6;
    bytes.writeBigUInt64LE(16384n,56);
    bytes.writeBigUInt64LE(3616n,64);
    const parts = [bytes.subarray(0,17453),bytes.subarray(17453)];
    const requests = [];
    const read = async (url,start,length) => {
        requests.push([url,start,length]);
        const p = parts[url.includes("-0.") ? 0 : 1];
        return {size:p.length,data:slice(p,start,length)};
    };
    const storage = new Map(), controller = new AbortController();
    const cache = {read:k=>storage.get(k),write:(k,data)=>storage.set(k,data)};
    const split = new SplitArchive("https://game.example/1000000000/",controller.signal,cache,read);
    await split.open();
    const result = await split.getBytes(17450,10);
    assert.deepEqual(Buffer.from(result.data),bytes.subarray(17450,17460));
    assert.deepEqual(requests.map(r=>r.slice(1)),[[0,16384],[0,1],[17450,3],[0,7]]);
    await split.getBytes(17450,10);
    assert.equal(requests.length,4);
    await assert.rejects(split.getBytes(19999,2), /Invalid/);
    controller.abort();
    await assert.rejects(split.getBytes(17450,10), /abort/i);
});

test("wrong format, missing Content-Range and ignored ranges fail closed", async () => {
    for (const size of [undefined,overview.length]) {
        const archive = new SplitArchive("https://example/",new AbortController().signal,null,
            async () => ({size,data:slice(overview,0,16384)}));
        await assert.rejects(archive.open(),/Content-Range|MLT/);
    }
    const original = globalThis.fetch;
    try {
        let cancelled = false;
        globalThis.fetch = async () => ({ ok:true,status:200,headers:{get(){}},body:{cancel(){cancelled=true;}} });
        await assert.rejects(readRange("https://example/",0,10),/requested range/);
        assert.equal(cancelled,true);
    } finally { globalThis.fetch = original; }
});

test("map ranges bypass the Chromium cache on Windows and keep it elsewhere", async () => {
    const agents = [["Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/159.0.0.0 Safari/537.36", "no-store"],
        ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:148.0) Gecko/20100101 Firefox/148.0", "default"],
        ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/159.0.0.0 Safari/537.36", "default"]];
    for (const [agent, cache] of agents) await withMapServer(() => null, async ({ requests }) => {
        assert.equal((await readRange("https://example/", 5, 10)).data.byteLength, 10);
        assert.deepEqual(requests.map(r => r.cache), [cache]);
    }, agent);
});

test("a range lost in the browser is read once more without the cache", async () => {
    const lost = () => new TypeError("Failed to fetch");
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/159.0.0.0 Safari/537.36";
    await withMapServer((_, { cache }) => cache === "no-store" ? null : lost(), async ({ requests }) => {
        const { data, size } = await readRange("https://example/", 5, 10);
        assert.deepEqual(Buffer.from(data), overview.subarray(5, 15));
        assert.equal(size, overview.length);
        assert.deepEqual(requests.map(r => r.cache), ["default", "no-store"]);
    }, mac);
    await withMapServer(lost, async ({ requests }) => {
        await assert.rejects(readRange("https://example/", 5, 10), /Failed to fetch/);
        assert.equal(requests.length, 2);
    });
    // An answer from the server or a closed scene must not be asked for again.
    await withMapServer(() => Error("HTTP 404"), async ({ requests }) => {
        await assert.rejects(readRange("https://example/", 5, 10), /404/);
        assert.equal(requests.length, 1);
    });
    const scene = new AbortController();
    await withMapServer(() => { scene.abort(); return lost(); }, async ({ requests }) => {
        await assert.rejects(readRange("https://example/", 5, 10, scene.signal));
        assert.equal(requests.length, 1);
    });
});

test("the settings say which map is drawn, from which build, and why", () => {
    const lang = JSON.parse(readFileSync(new URL("../languages/en.json", import.meta.url)));
    const before = globalThis.game, [full, standard] = MAPS.map(map => map.id), build = 1797967072;
    const flags = { "atlas-overlay": { build } };
    const describe = (local, ids, state, mode = "local") => describeMap({ mode, local, installed: id => ids.includes(id) }, state);
    try {
        globalThis.game = { i18n: new CompleteTexts(lang), modules: new Map([[full, { flags }], [standard, { flags }]]) };
        const wiki = "PathfinderWiki build 1797967072 of 2026-12-22";
        assert.deepEqual(describe(AUTO, [full, standard], { state: "ready", type: "full", maxZoom: 16 }),
            { map: "Full map (zoom 0-16) · " + wiki, notes: [] });
        assert.deepEqual(describe(AUTO, [standard], { state: "ready", type: "standard", maxZoom: 16 }),
            { map: "Standard map (zoom 0-14, cities up to 16) · " + wiki, notes: [] });
        assert.deepEqual(describe(AUTO, [full, standard], { state: "ready", type: "standard" }).notes, [lang["ATLAS.mapInfo.fallback"]]);
        assert.deepEqual(describe(AUTO, [], { state: "ready", type: "overview" }),
            { map: lang["ATLAS.source.overview"], notes: [lang["ATLAS.mapInfo.fallback"]] });
        assert.deepEqual(describe("", [full], { state: "ready", type: "overview" }).notes, []);
        assert.equal(describe(AUTO, [full], { state: "ready", type: "proxy", version: build }, "proxy").map,
            lang["ATLAS.source.proxy"] + " · " + wiki);
        // An old map file keeps the installed module out of sight.
        const own = { state: "ready", type: "local", maxZoom: 12 };
        assert.deepEqual(describe("pmtiles:///atlas-overlay/golarion.pmtiles", [full], own),
            { map: "Own map file · atlas-overlay/golarion.pmtiles · zoom 0-12", notes: [lang["ATLAS.mapInfo.auto"]] });
        assert.deepEqual(describe("maps/own.pmtiles", [], own).notes, []);
        // Without an open scene the row names the map that the next one will use.
        assert.deepEqual(describe(AUTO, [standard]).notes, [lang["ATLAS.mapInfo.idle"]]);
        assert.match(describe(AUTO, [standard]).map, /^Standard map/);
        assert.match(describe(FULL, []).map, /^Offline overview/, "the full map was removed");
        assert.deepEqual(describe(AUTO, [full], { state: "loading", type: "full" }).notes, [lang["ATLAS.mapInfo.loading"]]);
        assert.deepEqual(describe(AUTO, [full], { state: "failed" }).notes, [lang["ATLAS.notification.mapLoadError"]]);
    } finally { globalThis.game = before; }
});

test("every interface text used in the code exists", () => {
    const lang = JSON.parse(readFileSync(new URL("../languages/en.json", import.meta.url)));
    const folder = new URL("../scripts/", import.meta.url);
    const code = readdirSync(folder, { recursive: true }).filter(file => file.endsWith(".js"))
        .map(file => readFileSync(new URL(file.replaceAll("\\", "/"), folder), "utf8")).join("\n");
    const keys = [...code.matchAll(/["'`](ATLAS(?:\.\w+)+)["'`]/g)].map(match => match[1]);
    assert.ok(keys.length > 40);
    assert.deepEqual([...new Set(keys)].filter(key => !lang[key]), []);
    assert.ok(!code.includes("atlas-source-status"), "nothing about the map source is drawn over the scene");
});

test("every language has all texts with the same placeholders", () => {
    const { languages } = manifest("module.json"), en = manifest("languages/en.json");
    assert.deepEqual(languages.map(({ lang, path }) => [lang, path]), [["en", "languages/en.json"], ["ru", "languages/ru.json"]]);
    const marks = text => [...text.matchAll(/\{\w+\}|<\/?\w+>/g)].map(([mark]) => mark).sort();
    for (const { path } of languages) {
        const lang = manifest(path);
        assert.deepEqual(Object.keys(lang), Object.keys(en), path);
        for (const [key, text] of Object.entries(lang)) {
            assert.ok(text.trim(), `${path} ${key}`);
            assert.deepEqual(marks(text), marks(en[key]), `${path} ${key}`);
        }
    }
    // Only names stay as they are in English.
    const same = Object.entries(manifest("languages/ru.json")).filter(([key, text]) => text === en[key]).map(([key]) => key);
    assert.deepEqual(same, ["ATLAS.dialog.wikiLink.title"]);
});

test("the overview still opens when the browser refuses any of its ranges", async () => {
    let broken = false;
    await withMapServer(range => broken && range ? new TypeError("Failed to fetch") : null, async ({ requests, tile }) => {
        const map = await prepareMap(overviewCandidate(), new AbortController().signal);
        // The header has arrived. Now every tile range fails, as on a second scene.
        broken = true;
        const tiles = await Promise.all(["/0/0/0", "/5/15/12", "/3/4/3"].map(path => tile(map, path)));
        for (const { data } of tiles) assert.ok(data.byteLength > 0);
        assert.equal(requests.filter(r => !r.range).length, 1, "one shared download of the small file");
        const before = requests.length;
        assert.ok((await tile(map, "/4/8/6")).data.byteLength > 0);
        assert.equal(requests.length, before, "later tiles come from memory");
    });
});

test("a failed range of a custom map never downloads the whole archive", async () => {
    let broken = false;
    await withMapServer(() => broken ? new TypeError("Failed to fetch") : null, async ({ requests, tile }) => {
        const map = await prepareMap(candidates({ mode: "local", local: FULL })[0], new AbortController().signal);
        broken = true;
        await assert.rejects(tile(map, "/5/15/12"), /Failed to fetch/);
        assert.ok(requests.every(r => r.range));
    });
});

test("bundled fonts and sprites resolve with Foundry's own path helper", async () => {
    // Same rules as foundry.utils.getRoute in Foundry 14, which drops a trailing slash.
    const before = globalThis.foundry;
    try {
        for (const prefix of ["", "/vtt"]) {
            globalThis.foundry = { utils: { getRoute: path => prefix + "/" + path.replace(/(^\/+)|(\/+$)/g, "") } };
            await withMapServer(() => null, async () => {
                const { style } = await prepareMap(overviewCandidate(), new AbortController().signal);
                const root = "https://game.example" + prefix + "/modules/atlas-overlay/";
                const fonts = new Set(style.layers.flatMap(l => l.layout?.["text-font"] ?? []));
                assert.ok(fonts.size);
                const files = [style.sprite + ".json", style.sprite + ".png", ...[...fonts].map(font =>
                    style.glyphs.replace("{fontstack}", font).replace("{range}", "0-255"))];
                for (const file of files) {
                    assert.ok(file.startsWith(root), file);
                    assert.ok(existsSync(new URL("../" + file.slice(root.length), import.meta.url)), file);
                }
            });
        }
    } finally { globalThis.foundry = before; }
});

test("labels without an angle are drawn straight instead of failing the style", async () => {
    await withMapServer(() => null, async () => {
        const { style } = await prepareMap(overviewCandidate(), new AbortController().signal);
        const rotated = style.layers.filter(l => l.layout?.["text-rotate"] !== undefined);
        assert.deepEqual(rotated.map(l => l.id), ["symbol_labels"]);
        assert.deepEqual(rotated[0].layout["text-rotate"], ["coalesce", ["get", "angle"], 0]);
        // The vendored layers stay untouched.
        const { default: vendored } = await import("../lib/pathfinder-wiki-maps/src/layers.js");
        assert.equal(style.layers.length, vendored().length);
        assert.deepEqual(vendored().find(l => l.id === "symbol_labels").layout["text-rotate"], ["get", "angle"]);
    });
});

test("the GM learns how to restore the full map, players get the short notice", () => {
    const lang = JSON.parse(readFileSync(new URL("../languages/en.json", import.meta.url)));
    assert.equal(fallbackMessage("overview", true), "ATLAS.notification.overview");
    assert.equal(fallbackMessage("overview", false), "ATLAS.notification.fallback");
    assert.equal(fallbackMessage("local", true), "ATLAS.notification.fallback");
    const text = lang["ATLAS.notification.overview"];
    assert.ok(text.includes(`${lang["ATLAS.mapPicker.name"]} setting`));
});

test("style rewrites assets to the proxy and refuses unrelated layers", () => {
    const style = {version:8,sources:{golarion:{type:"vector",encoding:"mlt"}},
        layers:[{"source-layer":"geometry"},{id:"location-icons"}]};
    const base="https://game.example/atlas-map/1797940800/";
    const result=wikiStyle(style,base);
    assert.equal(result.sources.golarion.url,"pmtiles://"+base+"golarion.pmtiles");
    assert.equal(result.sources.golarion.sparse,true);
    assert.equal(result.sprite,base+"sprites/sprites");
    assert.ok(result.glyphs.startsWith(base));
    assert.throws(()=>wikiStyle({...style,layers:[]},base));
});

test("labels without an angle are drawn straight on the Wiki maps too", () => {
    const rotated = ["boolean", ["global-state", "rotated"]], text = { id: "symbol_labels", layout: { "text-rotate": ["case", rotated, 0, ["get", "angle"]], "text-size": 16 } };
    const style = { version: 8, sources: { golarion: { type: "vector", encoding: "mlt" } }, layers: [{ "source-layer": "geometry" }, { id: "location-icons" }, text] };
    const { layers } = wikiStyle(style, "https://game.example/atlas-map/1797940800/");
    assert.deepEqual(layers[2], { id: "symbol_labels", layout: { "text-rotate": ["case", rotated, 0, ["coalesce", ["get", "angle"], 0]], "text-size": 16 } });
    assert.deepEqual(layers.slice(0, 2), style.layers.slice(0, 2));
});

test("article text shards use fid modulo 10, reuse requests and never mount HTML", async () => {
    const original=globalThis.fetch;
    try {
        const urls=[];
        globalThis.fetch=async url=>{
            urls.push(url);
            return {ok:true,json:async()=>({12:'<h3><a href="https://pathfinderwiki.com/wiki/A" target="_blank">A</a></h3><p>More</p>'})};
        };
        const lookup=lookupFactory("https://game.example/v1/",new AbortController().signal);
        assert.equal(await lookup(12),"https://pathfinderwiki.com/wiki/A");
        assert.equal(await lookup(22),null);
        assert.deepEqual(urls,["https://game.example/v1/extra/2.json"]);
    } finally {globalThis.fetch=original;}
});

test("an apostrophe in an article address does not cut it short", async () => {
    const original = globalThis.fetch;
    const title = (href, quote = '"') => `<h3><a href=${quote}${href}${quote} target="_blank">Name</a></h3>`;
    try {
        globalThis.fetch = async () => ({ ok: true, json: async () => ({
            10: title("https://pathfinderwiki.com/wiki/Alyssia's"),
            20: title("https://pathfinderwiki.com/wiki/Rock_&amp;_Rye", "'"),
            30: "<p>No title</p>"
        }) });
        const lookup = lookupFactory("https://game.example/v1/", new AbortController().signal);
        assert.equal(await lookup(10), "https://pathfinderwiki.com/wiki/Alyssia's");
        assert.equal(await lookup(20), "https://pathfinderwiki.com/wiki/Rock_&_Rye");
        assert.equal(await lookup(30), undefined);
    } finally { globalThis.fetch = original; }
});

// A small Wiki build: two tiles at zoom 1 and none for the other two.
// The payloads are opaque here, only the renderer understands MLT.
function wikiBuild(id = 1797940800) {
    const tiles = [Buffer.from("root tile"), Buffer.from("north west"), Buffer.from("south west")];
    const packed = tiles.map(tile => deflateRawSync(tile)), data = Buffer.concat(packed);
    // Tile IDs 0, 1 and 2. PMTiles stores differences, then runs, lengths and offsets.
    const root = gzipSync(Buffer.from([3, 0, 1, 1, 1, 1, 1, ...packed.map(p => p.length), 1, 0, 0]));
    const metadata = gzipSync("{}"), start = 16384, archive = Buffer.alloc(start);
    archive.write("PMTiles"); archive[7] = 3;
    [127, root.length, start + data.length, metadata.length, start + data.length + metadata.length, 0,
        start, data.length, 3, 3, 3].forEach((n, i) => archive.writeBigUInt64LE(BigInt(n), 8 + i * 8));
    archive.set([1, 2, 0, 6, 0, 1], 96);
    root.copy(archive, 127);
    const whole = Buffer.concat([archive, data, metadata]), cut = start + 5;
    const style = { version: 8, sources: { golarion: { type: "vector", encoding: "mlt" } }, layers: [
        { id: "fill_geometry", "source-layer": "geometry" },
        { id: "location-icons", "source-layer": "locations", layout: { "text-font": ["NotoSans-Medium"] } }] };
    const articles = { 7: '<h3><a href="https://pathfinderwiki.com/wiki/Alyssia\'s">Alyssia\'s</a></h3>' };
    const files = { "style.json": JSON.stringify(style), "search.json": JSON.stringify([{ entries: [{ label: "Hokkōshi 山" }] }]),
        "golarion-0.pmtiles": whole.subarray(0, cut), "golarion-1.pmtiles": whole.subarray(cut) };
    for (const file of ["sprites.json", "sprites.png", "sprites@2x.json", "sprites@2x.png"]) files["sprites/" + file] = file;
    for (let i = 0; i < 10; i++) files[`extra/${i}.json`] = JSON.stringify(i === 7 ? articles : {});
    return { id, archive: whole, files, tiles };
}

test("a Wiki map copied to this server is drawn from its own folder", async () => {
    const { archive, files, tiles } = wikiBuild(), folder = "https://game.example/modules/atlas-overlay-map/";
    const saved = globalThis.fetch, requests = [], signal = new AbortController().signal;
    let load;
    const engine = { addProtocol(_, fn) { load = fn; } };
    try {
        globalThis.fetch = async (url, { headers } = {}) => {
            requests.push(url);
            assert.ok(url.startsWith(folder), "no request may leave this server: " + url);
            const body = url === folder + "golarion.pmtiles" ? archive : Buffer.from(files[url.slice(folder.length)]);
            if (!headers?.Range) return new Response(body);
            const [start, last] = headers.Range.slice(6).split("-").map(Number), end = Math.min(last, body.length - 1);
            return new Response(slice(body, start, end - start + 1), { status: 206,
                headers: { "content-range": `bytes ${start}-${end}/${body.length}` } });
        };
        const map = await prepareMap(candidates({ mode: "local", local: FULL })[0], signal, async () => engine);
        assert.equal(map.engine, engine, "MLT tiles need the newer renderer");
        const { url, sparse, encoding } = map.style.sources.golarion;
        assert.deepEqual([url, sparse, encoding], ["pmtiles://" + folder + "golarion.pmtiles", true, "mlt"]);
        assert.equal(map.style.sprite, folder + "sprites/sprites");
        assert.equal(map.style.glyphs, folder + "fonts/{fontstack}/{range}.pbf");
        const tile = path => load({ url: url + path, type: "arrayBuffer" }, new AbortController());
        assert.deepEqual(Buffer.from((await tile("/0/0/0")).data), tiles[0]);
        assert.deepEqual(Buffer.from((await tile("/1/0/0")).data), tiles[1]);
        // The renderer asks for the parent tile only after a 404.
        await assert.rejects(tile("/1/1/1"), { status: 404 });
        assert.equal(await map.lookup(7), "https://pathfinderwiki.com/wiki/Alyssia's");
    } finally { globalThis.fetch = saved; }
});

test("a failing provider falls back exactly once and only attaches the active scene", async () => {
    const steps=[];
    let load;
    const engine={Map: class {
        keyboard={disable(){}};
        dragRotate={disable(){}};
        on(){}
        once(event,fn){load=fn;}
        remove(){}
    }};
    const session = new MapSession({}, {mode:"proxy",local:LEGACY},()=>({destroy:()=>steps.push("destroy")}),
        (state,type)=>steps.push(state+" "+type),async ({type})=>{
            if(type==="proxy")throw Error("simulated outage");
            return {engine};
        });
    await session.start();
    await Promise.resolve();
    load();
    session.close();
    load();
    assert.deepEqual(steps,["loading proxy","loading local","ready local","destroy"]);
});

test("runtime failover preserves the view and waits for an unsaved dialog", async () => {
    const steps = [], handlers = {}, windows = new Map([["draft", {}]]);
    const engine = { Map: class {
        keyboard = {disable(){}};
        dragRotate = {disable(){}};
        on(name, fn) { handlers[name] = fn; }
        once(name, fn) { handlers[name] = fn; }
        getCenter() { return [12, 14]; }
        getZoom() { return 7; }
    }};
    let restored;
    const session = new MapSession({}, {mode:"proxy", local:""}, (_map, _lookup, view) => {
        restored = view;
        return {is2D:true, dialogs:{windows}, destroy:()=>steps.push("destroy")};
    }, (state,type)=>steps.push(state+" "+type), async ()=>({engine}));
    try {
        await session.start();
        handlers.load();
        const outage = {sourceId:"golarion", error:Error("offline")};
        for (let i=0; i<3; i++) handlers.error(outage);
        await Promise.resolve();
        assert.deepEqual(steps, ["loading proxy","ready proxy","pending proxy"]);
        windows.clear();
        handlers.error(outage);
        await new Promise(resolve=>setImmediate(resolve));
        handlers.load();
        assert.deepEqual(steps.slice(-3), ["destroy","loading overview","ready overview"]);
        assert.deepEqual(restored, {center:[12,14], zoom:7, is2D:true});
    } finally { session.close(); }
});

test("time spent in a background tab does not count towards the load timeout", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const setHidden = hidden => {
        document.hidden = hidden;
        document.dispatchEvent(new Event("visibilitychange"));
    };
    const steps = [], loads = [];
    const engine = { Map: class {
        keyboard = {disable(){}};
        dragRotate = {disable(){}};
        on() {}
        once(name, fn) { loads.push(fn); }
        remove() {}
    }};
    const session = () => new MapSession({}, {mode:"proxy", local:""}, () => ({destroy(){}}),
        (state,type) => steps.push([state,type].filter(Boolean).join(" ")), async () => ({engine}));
    const settle = () => new Promise(resolve => setImmediate(resolve));
    const first = session(), second = session();
    try {
        // Opened in the background: nothing is drawn, so "load" cannot arrive.
        document.hidden = true;
        await first.start();
        t.mock.timers.tick(10 * 60 * 1000);
        await settle();
        assert.deepEqual(steps, ["loading proxy"]);
        setHidden(false);
        loads[0]();
        assert.deepEqual(steps, ["loading proxy", "ready proxy"]);
        // Once loaded, switching tabs must not bring the timeout back.
        setHidden(true);
        setHidden(false);
        t.mock.timers.tick(10 * 60 * 1000);
        await settle();
        assert.deepEqual(steps, ["loading proxy", "ready proxy"]);
        first.close();

        // A map that hangs while the tab is visible still falls back.
        steps.length = 0;
        await second.start();
        t.mock.timers.tick(39000);
        setHidden(true);
        t.mock.timers.tick(39000);
        setHidden(false);
        t.mock.timers.tick(39000);
        await settle();
        assert.deepEqual(steps, ["loading proxy"]);
        t.mock.timers.tick(1000);
        await settle();
        assert.deepEqual(steps, ["loading proxy", "loading overview"]);
        // A closed scene leaves no listener that could restart the timeout.
        second.close();
        setHidden(true);
        setHidden(false);
        t.mock.timers.tick(10 * 60 * 1000);
        await settle();
        assert.deepEqual(steps, ["loading proxy", "loading overview"]);
    } finally {
        first.close();
        second.close();
        document.hidden = false;
    }
});

test("changing scenes during preparation cancels the request without fallback", async () => {
    let finish, active;
    const steps = [];
    const session = new MapSession({}, {mode:"proxy",local:LEGACY}, ()=>assert.fail("stale overlay"),
        (state,type)=>steps.push(state+" "+type), (_, signal)=>{
            active = signal;
            return new Promise(resolve=>{finish=resolve;});
        });
    const load = session.start();
    session.close();
    finish({});
    await load;
    assert.equal(active.aborted,true);
    assert.deepEqual(steps,["loading proxy"]);
});

test("another map is drawn without a reload, in the same place and after unsaved work", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const steps = [], windows = new Map(), views = [];
    let load, failing = false;
    const engine = { Map: class {
        keyboard = { disable() {} };
        dragRotate = { disable() {} };
        on() {}
        once(_name, fn) { load = fn; }
        getCenter() { return [12, 14]; }
        getZoom() { return 7; }
    }};
    const settings = (local, mode = "local") => ({ mode, local, installed: () => true });
    const session = new MapSession({}, settings(FULL), (_map, _lookup, view) => {
        views.push(view);
        return { is2D: true, dialogs: { windows }, destroy: () => steps.push("destroy") };
    }, (state, type) => steps.push(type ? `${state} ${type}` : state), async () => { if (failing) throw Error("gone"); return { engine }; });
    const settle = () => new Promise(resolve => setImmediate(resolve));
    const taken = () => steps.splice(0);
    await session.start();
    load();
    assert.deepEqual(taken(), ["loading full", "ready full"]);

    session.change(settings(STANDARD));
    await settle();
    load();
    assert.deepEqual(taken(), ["destroy", "loading standard", "ready standard"]);
    assert.deepEqual(views.at(-1), { center: [12, 14], zoom: 7, is2D: true });
    assert.equal(session.settings.local, STANDARD);

    // An open window keeps the old map, and the notice comes once.
    windows.set("draft", {});
    session.change(settings(""));
    t.mock.timers.tick(500);
    t.mock.timers.tick(500);
    assert.deepEqual(taken(), ["waiting"]);
    assert.equal(session.settings.local, STANDARD);
    // Taking the choice back leaves the map alone, and the next choice is announced again.
    session.change(settings(STANDARD));
    windows.clear();
    t.mock.timers.tick(1000);
    await settle();
    assert.deepEqual(taken(), []);
    windows.set("draft", {});
    session.change(settings(""));
    assert.deepEqual(taken(), ["waiting"]);
    // The last choice counts.
    session.change(settings("", "proxy"));
    windows.clear();
    t.mock.timers.tick(500);
    await settle();
    load();
    assert.deepEqual(taken(), ["destroy", "loading proxy", "ready proxy"]);

    // Settings that lead to the same map do not draw it again.
    session.change({ ...settings("", "proxy") });
    await settle();
    assert.deepEqual(taken(), []);

    // A choice also helps after every map has failed, and does nothing in a closed scene.
    failing = true;
    session.change(settings(""));
    await settle();
    assert.deepEqual(taken(), ["destroy", "loading overview", "failed"]);
    failing = false;
    session.change(settings(AUTO));
    await settle();
    load();
    assert.deepEqual(taken(), ["loading full", "ready full"]);
    assert.deepEqual(views.at(-1), { center: [12, 14], zoom: 7, is2D: true });
    windows.set("draft", {});
    session.change(settings(""));
    session.close();
    windows.clear();
    t.mock.timers.tick(1000);
    session.change(settings(""));
    await settle();
    assert.deepEqual(taken(), ["waiting", "destroy"]);
});

const manifest = path => JSON.parse(readFileSync(new URL("../" + path, import.meta.url)));

test("Foundry offers the standard map module, and the settings lead to the others", () => {
    const main = manifest("module.json"), map = manifest("map-module/standard.json"), full = manifest("map-module/full.json"), light = manifest("map-module/light.json");
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const offered = main.relationships.recommends.find(m => m.id === map.id);
    // Foundry 13 keeps 0.2.2. It never installs a module with a higher minimum.
    for (const { compatibility } of [main, map, full, light]) assert.equal(compatibility.minimum, "14");
    assert.equal(offered.manifest, map.manifest);
    assert.ok(offered.reason);
    // As a requirement it would block module settings in worlds that do not enable it.
    assert.ok(!main.relationships.requires.some(m => m.id === map.id));
    // Foundry ticks every recommended module that is missing. One map is enough,
    // so the others are only in the README and in the settings.
    assert.equal(main.relationships.recommends.length, 1);
    for (const { manifest } of [map, full, light]) assert.ok(readme.includes(manifest));
    assert.deepEqual(MAPS.map(({ type, id, manifest }) => [type, id, manifest]),
        [["full", full.id, full.manifest], ["standard", map.id, map.manifest], ["light", light.id, light.manifest]]);
    // The maps have their own release. "latest" always points at the code.
    const links = [map, full, light].flatMap(({ manifest, download }) => [manifest, download]);
    for (const url of links) assert.match(url, /\/releases\/download\/map\//);
    assert.equal(new Set(links).size, 6);
    assert.ok(main.manifest.includes("/releases/latest/"));
    // The ZIP of this very version. A link to the latest one would install another
    // version from the manifest of a release that is still being checked.
    assert.equal(main.download, `https://github.com/lunar-len/atlas-overlay/releases/download/v${main.version}/module.zip`);
    const lang = manifest("languages/en.json");
    assert.ok(lang["ATLAS.notification.overview"].includes(map.title));
    assert.ok(lang["ATLAS.settings.mapTilesUrl.hint"].includes(`"${AUTO}"`));
    for (const { type } of MAPS) assert.ok(lang["ATLAS.source." + type]);
});

test("the full map builder copies one Wiki build unchanged and resumes a broken download", async () => {
    const dir = mkdtempSync(join(tmpdir(), "atlas-map-")), out = join(dir, "map");
    const { id, archive, files } = wikiBuild(), ranges = [];
    const server = createServer((request, response) => {
        const name = decodeURIComponent(request.url).slice(1).replace(id + "/", "").replace(/^latest\.json\?\d+$/, "latest");
        // Without a query the CDN of the Wiki may still name an older build.
        const body = name === "latest" ? String(id) : name === "latest.json" ? String(id - 9999) : name.startsWith("fonts/") ? name : files[name];
        if (body === undefined) return response.writeHead(404).end();
        const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? "");
        if (!range) return response.end(body);
        ranges.push(name + ":" + range[1]);
        const part = body.subarray(+range[1], +range[2] + 1);
        response.writeHead(206, { "content-range": `bytes ${range[1]}-${+range[1] + part.length - 1}/${body.length}` }).end(part);
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const build = () => promisify(execFile)(process.execPath, [fileURLToPath(new URL("../build/full-map.mjs", import.meta.url)),
        `http://127.0.0.1:${server.address().port}/`, out]);
    const read = file => readFileSync(join(out, file));
    try {
        await build();
        assert.deepEqual(read("golarion.pmtiles"), archive);
        for (const file of Object.keys(files).filter(f => /^(style|search|sprites|extra)/.test(f))) assert.equal(String(read(file)), files[file]);
        // Names on the map and names typed by the GM: Latin, Cyrillic, dashes, one Chinese character.
        for (const range of ["0-255", "256-511", "1024-1279", "8192-8447", "23552-23807"])
            assert.ok(existsSync(join(out, "fonts/NotoSans-Medium", range + ".pbf")), range);
        const made = JSON.parse(read("module.json")), source = manifest("map-module/full.json");
        assert.deepEqual({ ...made, version: source.version, flags: undefined }, { ...source, flags: undefined });
        assert.equal(made.version, "2026.12.22");
        assert.equal(made.flags["atlas-overlay"].build, id);
        assert.match(String(read("LICENSE.txt")), /^Attribution-NonCommercial-ShareAlike 4\.0 International/);
        for (const text of ["github.com/pf-wikis/mapping", "by-nc-sa/4.0", "Changes:", "Community Use Policy"])
            assert.ok(String(read("NOTICE.md")).includes(text), text);

        // Everything except the last ten bytes has already arrived.
        rmSync(join(out, "golarion.pmtiles"));
        writeFileSync(join(out, `golarion-${id}.part`), archive.subarray(0, -10));
        ranges.length = 0;
        await build();
        assert.deepEqual(read("golarion.pmtiles"), archive);
        const position = archive.length - 10 - files["golarion-0.pmtiles"].length;
        assert.ok(ranges.includes("golarion-1.pmtiles:" + position));
        assert.equal(ranges.length, 3, "two size checks and the missing end");
    } finally {
        server.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

test("the smaller maps drop the deepest levels outside cities and keep every name", async () => {
    const dir = mkdtempSync(join(tmpdir(), "atlas-map-")), full = join(dir, "full"), out = join(dir, "standard");
    const { archive, files, tiles, id } = wikiBuild(), signal = new AbortController().signal;
    const save = (file, content) => {
        mkdirSync(dirname(join(full, file)), { recursive: true });
        writeFileSync(join(full, file), content);
    };
    const at = (lng, lat, z) => [z, Math.floor((lng + 180) / 360 * 2 ** z),
        Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z)];
    const box = (lng, lat, size) => ({ label: "Area", timed: [{ bbox: [lng, lat, lng + size, lat + size] }] });
    const place = (label, ...bbox) => ({ label, timed: [{ bbox }] });
    const search = [{ category: "districts", entries: [box(-0.2, 30.8, 0.01), box(-28, 43.9, 0.01)] },
        // The names are the contents of the tiles below. The last two places share a name, and with it one box.
        { category: "locations", entries: [place("north west", 60, 10), place("root", 100, 20), place("nowhere", 100, 20), place("south west", 120, -20, 140, 5)] }, { category: "regions", entries: [box(60, 10, 20)] }];
    try {
        for (const file of Object.keys(files).filter(f => !f.startsWith("golarion"))) save(file, files[file]);
        for (const file of ["LICENSE.txt", "NOTICE.md"]) save(file, readFileSync(new URL("../map-module/" + file, import.meta.url)));
        save("search.json", JSON.stringify(search));
        save("module.json", JSON.stringify({ ...manifest("map-module/full.json"), version: "2026.12.22", flags: { "atlas-overlay": { build: id } } }));
        // Tiles of the small build, moved to other places of a map with levels 0-16.
        save("small.pmtiles", archive);
        const small = openArchive(join(full, "small.pmtiles")), [a, b, c] = small.entries();
        const level15 = zxyToTileId(15, 0, 0), city = at(-0.195, 30.805, 16), village = at(60, 10, 16), town = at(-27.995, 43.905, 15);
        const deep = [{ ...a, tileId: 0 }, { ...b, tileId: zxyToTileId(...at(60, 10, 14)) },
            // One entry for equal tiles on both sides of the border between the levels.
            { ...c, tileId: level15 - 2, runLength: 4 },
            { ...a, tileId: zxyToTileId(...town) }, { ...b, tileId: zxyToTileId(...at(60, 10, 15)) },
            { ...c, tileId: zxyToTileId(...city) - 1, runLength: 3 }, { ...b, tileId: zxyToTileId(...village) },
            // Around one place the root tile has the name already, at the other it comes on level 13.
            { ...a, tileId: zxyToTileId(...at(100, 20, 14)) }, { ...c, tileId: zxyToTileId(...at(120, 5, 13)) }]
            .sort((x, y) => x.tileId - y.tileId);
        small.head[101] = 16;
        writeArchive(join(full, "golarion.pmtiles"), small, deep);
        small.close();
        rmSync(join(full, "small.pmtiles"));

        const make = (name, out) => promisify(execFile)(process.execPath, [fileURLToPath(new URL("../build/smaller-map.mjs", import.meta.url)), name, full, out]);
        const open = out => {
            const bytes = readFileSync(join(out, "golarion.pmtiles"));
            const map = new PMTiles({ getKey: () => out, getBytes: async (o, n) => ({ data: slice(bytes, o, Math.min(n, bytes.length - o)) }) },
                undefined, inflateTile);
            return { map, tile: async place => { const found = await map.getZxy(...place, signal); return found && Buffer.from(found.data).toString(); } };
        };
        await assert.rejects(make("tiny", out), /Usage/);
        assert.doesNotMatch((await make("standard", out)).stdout, /Details/, "level 14 has every name");
        const { map, tile } = open(out);
        const [root, north, south] = tiles.map(String);
        assert.equal((await map.getHeader()).maxZoom, 16);
        assert.equal(await tile([0, 0, 0]), root);
        assert.equal(await tile(at(60, 10, 14)), north, "level 14 is complete");
        assert.equal(await tile(town), root);
        assert.equal(await tile(city), south);
        for (const place of [at(60, 10, 15), village, [15, 0, 0]]) assert.equal(await tile(place), undefined, "level " + place[0]);

        for (const file of ["style.json", "search.json", "NOTICE.md", "LICENSE.txt", "sprites/sprites.png", "extra/7.json"])
            assert.deepEqual(readFileSync(join(out, file)), readFileSync(join(full, file)), file);
        const made = JSON.parse(readFileSync(join(out, "module.json"))), source = manifest("map-module/standard.json");
        assert.deepEqual(made, { ...source, version: "2026.12.22", flags: { "atlas-overlay": { build: id } } });
        // The license of the map asks for a note of the changes.
        const notice = String(readFileSync(join(out, "NOTICE.md"))).replace(/\s+/g, " ");
        assert.match(notice, new RegExp(`Changes in the standard map \\(\`${source.id}\`\\) only:`));

        // The light map keeps levels 0-12, the cities and the names that come later.
        const small2 = join(dir, "light"), { stdout } = await make("light", small2), light = open(small2);
        assert.deepEqual([...stdout.matchAll(/Details around (.+?),/g)].map(match => match[1]), ["north west", "south west"]);
        assert.equal((await light.map.getHeader()).maxZoom, 16);
        assert.equal(await light.tile([0, 0, 0]), root);
        assert.equal(await light.tile(town), root);
        assert.equal(await light.tile(city), south);
        assert.equal(await light.tile(at(60, 10, 14)), north);
        assert.equal(await light.tile(village), north);
        assert.equal(await light.tile(at(120, 5, 13)), south);
        for (const place of [at(100, 20, 14), [15, 0, 0]]) assert.equal(await light.tile(place), undefined, "level " + place[0]);
        const { id: lightId } = manifest("map-module/light.json");
        assert.equal(JSON.parse(readFileSync(join(small2, "module.json"))).id, lightId);
        assert.match(notice, new RegExp(`Changes in the light map \\(\`${lightId}\`\\) only:`));
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a damaged or incomplete map archive is refused", () => {
    const dir = mkdtempSync(join(tmpdir(), "atlas-map-")), path = join(dir, "golarion.pmtiles");
    const check = change => {
        const { archive } = wikiBuild(), bytes = Buffer.from(archive);
        writeFileSync(path, change(bytes) ?? bytes);
        return () => verifyArchive(path);
    };
    try {
        assert.equal(check(() => {})().header.numTileContents, 3);
        assert.throws(check(bytes => bytes.subarray(0, -1)), /size/);
        assert.throws(check(bytes => Buffer.concat([bytes, Buffer.alloc(1)])), /size/);
        assert.throws(check(bytes => { bytes[16384] = 0xff; }), /invalid|block|header/i);
        assert.throws(check(bytes => { bytes.writeBigUInt64LE(4n, 88); }), /header/);
        assert.throws(check(bytes => { bytes[99] = 1; }), /MLT/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the proxy examples start without DNS and serve a Foundry on another address", () => {
    const read = file => readFileSync(new URL("../server/" + file, import.meta.url), "utf8").replace(/^\s*#.*$/gm, "");
    const nginx = read("atlas-nginx.conf"), caddy = read("atlas-caddy.conf");
    // Nginx resolves a plain name once at startup and refuses to start without an answer.
    assert.match(nginx, /^\s*resolver \S+/m);
    assert.match(nginx, /set \$atlas_host map\.pathfinderwiki\.com;/);
    assert.deepEqual(nginx.match(/proxy_pass \S+/g), ["proxy_pass https://$atlas_host;"]);
    for (const text of [nginx, caddy]) {
        assert.match(text, /Access-Control-Allow-Origin "http:\/\/localhost:30000"/);
        assert.match(text, /Access-Control-Allow-Headers "Range"/);
        assert.match(text, /Access-Control-Expose-Headers "Content-Range"/);
        assert.match(text, /OPTIONS\W.*204/s);
    }
    // Two values of this header would make the browser refuse the answer.
    assert.match(nginx, /proxy_hide_header Access-Control-Allow-Origin;/);
    assert.match(caddy, /header_down -Access-Control-Allow-Origin/);
});

test("the release check follows the links that Foundry uses", async () => {
    const read = file => JSON.parse(readFileSync(new URL("../" + file, import.meta.url), "utf8"));
    const main = read("module.json"), tag = "v" + main.version;
    const [map, full] = ["standard", "full"].map(name => ({ ...read(`map-module/${name}.json`), version: "2026.12.22" }));
    assert.deepEqual(mapNames.map(name => read(`map-module/${name}.json`).id).sort(), MAPS.map(({ id }) => id).sort());
    const check = (tag, stage) => checkRelease(main, [map, full], tag, stage);
    const attached = name => `https://github.com/lunar-len/atlas-overlay/releases/download/${tag}/${name}`;
    const saved = globalThis.fetch, files = new Map();
    globalThis.fetch = async (url, options) => !files.has(url) ? new Response(null, { status: 404 })
        : options?.method === "HEAD" ? new Response(null, { headers: { "content-length": files.get(url) } })
            : Response.json(files.get(url));
    try {
        await assert.rejects(check("v0.2.2"), /does not match/);
        await assert.rejects(check(tag), /404 for .*atlas-overlay-map-standard\.json/);
        files.set(map.manifest, map);
        await assert.rejects(check(tag), /404 for .*atlas-overlay-map-standard\.zip/);
        files.set(map.download, 101);
        // Only the README links to the full map, but a dead link there is as bad.
        await assert.rejects(check(tag), /404 for .*atlas-overlay-map\.json/);
        files.set(full.manifest, { ...full, version: "2027.1.1" }).set(full.download, 211);
        await assert.rejects(check(tag), /different Wiki builds/);
        files.set(full.manifest, { ...full, download: map.download });
        await assert.rejects(check(tag), /links to .*standard\.zip/);
        files.set(full.manifest, full);
        assert.deepEqual((await check(tag)).map(m => m.id), [map.id, full.id]);
        assert.equal((await check("v." + main.version)).length, 2);

        files.set(main.manifest, { ...main, version: "0.2.2" }).set(main.download, 169);
        await assert.rejects(check(tag, "--latest"), /0\.2\.2 instead of/);
        await assert.rejects(check(tag, "--attached"), /404/);
        files.set(attached("module.json"), main).set(attached("module.zip"), 10);
        assert.deepEqual((await check(tag, "--attached")).map(m => m.size), [101, 211, 10]);
        files.set(attached("module.json"), { ...main, download: map.download });
        await assert.rejects(check(tag, "--attached"), /links to .*standard\.zip/);
        files.set(attached("module.json"), main);
        files.set(main.manifest, main).set(main.download, 0);
        await assert.rejects(check(tag, "--latest"), /Empty file/);
    } finally { globalThis.fetch = saved; }
});
