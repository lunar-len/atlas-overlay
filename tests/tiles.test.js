import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PMTiles } from "../lib/pmtiles/pmtiles-bundle.js";
import { roundGeometry } from "../build/mvt.mjs";
import { openArchive } from "../build/pmtiles.mjs";
import { SplitArchive, readRange } from "../scripts/tiles/archive.js";

globalThis.window = { devicePixelRatio: 1 };
globalThis.document = Object.assign(new EventTarget(), { hidden: false });
globalThis.location = { origin: "https://game.example" };
const { candidates, localUrl, prepareMap, resolveBase, wikiStyle, lookupFactory, DATA, LEGACY, FULL } = await import("../scripts/tiles/providers.js");
const { MapSession, fallbackMessage } = await import("../scripts/map.js");
const overview = readFileSync(new URL("../lib/pathfinder-wiki-maps/data/overview.pmtiles", import.meta.url));
const slice = (bytes, offset, length) => Uint8Array.from(bytes.subarray(offset, offset + length)).buffer;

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
    assert.ok(text.includes(lang["ATLAS.settings.mapSource.name"]));
    assert.ok(text.includes(lang["ATLAS.settings.mapTilesUrl.name"]));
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

const manifest = path => JSON.parse(readFileSync(new URL("../" + path, import.meta.url)));

test("Foundry offers the full map module, and the default path leads into it", () => {
    const main = manifest("module.json"), map = manifest("map-module/module.json");
    const offered = main.relationships.recommends.find(m => m.id === map.id);
    assert.equal(offered.manifest, map.manifest);
    assert.ok(offered.reason);
    // As a requirement it would block module settings in worlds that do not enable it.
    assert.ok(!main.relationships.requires.some(m => m.id === map.id));
    assert.equal(FULL, `pmtiles:///modules/${map.id}/golarion.pmtiles`);
    // The map has its own release. "latest" always points at the code.
    for (const url of [map.manifest, map.download]) assert.match(url, /\/releases\/download\/map\//);
    assert.ok(main.manifest.includes("/releases/latest/"));
    const lang = manifest("languages/en.json");
    assert.ok(lang["ATLAS.notification.overview"].includes(map.title));
    assert.ok(lang["ATLAS.settings.mapTilesUrl.hint"].includes(map.title));
});

test("rounding map geometry drops only what no longer has a size", () => {
    const zigzag = n => n < 0 ? -n * 2 - 1 : n * 2;
    const ring = (...points) => {
        const out = [];
        let [x, y] = ring.at;
        points.forEach(([px, py], i) => {
            if (i === 0) out.push(9); else if (i === 1) out.push(2 | (points.length - 1) * 8);
            out.push(zigzag(px - x), zigzag(py - y));
            [x, y] = [px, py];
        });
        ring.at = [x, y];
        return [...out, 15];
    };
    const shape = (...rings) => { ring.at = [0, 0]; return rings.flatMap(points => ring(...points)); };
    const square = [[0, 0], [1280, 0], [1280, 1280], [0, 1280]], hole = [[256, 256], [256, 512], [512, 512], [512, 256]];
    const speck = [[2000, 2000], [2010, 2000], [2010, 2010], [2000, 2010]], speckHole = [[2002, 2002], [2002, 2006], [2006, 2006]];
    const scale = 1 / 128, small = points => points.map(p => p.map(n => n * scale));
    assert.deepEqual(roundGeometry(shape(square, hole), 3, scale), shape(small(square), small(hole)));
    assert.deepEqual(roundGeometry(shape(speck, speckHole, square), 3, scale), shape(small(square)));
    assert.equal(roundGeometry(shape(speck), 3, scale), null);
    // A point always stays, and a line keeps its distinct vertices.
    assert.deepEqual(roundGeometry([9, zigzag(130), zigzag(-130)], 1, scale), [9, zigzag(1), zigzag(-1)]);
    assert.deepEqual(roundGeometry([9, 0, 0, 2 | 2 * 8, zigzag(10), 0, zigzag(1270), 0], 2, scale), [9, 0, 0, 2 | 8, zigzag(10), 0]);
});

// An independent reader: every feature with its attributes and untouched geometry.
function readTile(data) {
    const fields = bytes => {
        const list = [];
        for (let p = 0; p < bytes.length;) {
            const varint = () => {
                let n = 0, shift = 1, byte;
                do { byte = bytes[p++]; n += (byte & 127) * shift; shift *= 128; } while (byte & 128);
                return n;
            };
            const key = varint(), value = varint();
            list.push([key >> 3, key & 7 ? bytes.subarray(p, p += value) : value]);
        }
        return list;
    };
    const varints = bytes => fields(Buffer.concat([...bytes].map((byte, i) =>
        i === 0 || bytes[i - 1] < 128 ? Buffer.from([8, byte]) : Buffer.from([byte])))).map(([, n]) => n);
    return fields(Buffer.from(data)).flatMap(([, layer]) => {
        const parts = fields(layer), all = id => parts.filter(([field]) => field === id).map(([, value]) => value);
        const keys = all(3).map(String), values = all(4).map(value => value.toString("latin1"));
        return all(2).map(feature => {
            const found = Object.fromEntries(fields(feature)), tags = varints(found[2] ?? []);
            return { layer: String(all(1)[0]), extent: all(5)[0], id: found[1], type: found[3], geometry: found[4].toString("hex"),
                tags: Object.fromEntries(tags.filter((_, i) => i % 2 === 0).map((key, i) => [keys[key], values[tags[i * 2 + 1]]])) };
        });
    });
}

test("the full map builder keeps every address and drops only unused data", async () => {
    const dir = mkdtempSync(join(tmpdir(), "atlas-map-"));
    try {
        const input = fileURLToPath(new URL("../lib/pathfinder-wiki-maps/data/overview.pmtiles", import.meta.url));
        const output = join(dir, "golarion.pmtiles");
        execFileSync(process.execPath, [fileURLToPath(new URL("../build/full-map.mjs", import.meta.url)), input, output]);
        const before = openArchive(input), after = openArchive(output), bytes = readFileSync(output);
        assert.equal(after.header.tileCompression, 1);
        assert.equal(after.header.maxZoom, before.header.maxZoom);
        assert.equal(after.header.numAddressedTiles, before.header.numAddressedTiles);
        const ids = archive => [...archive.entries()].flatMap(e => Array.from({ length: e.runLength }, (_, i) => e.tileId + i));
        assert.deepEqual(ids(after), ids(before));
        // Read it back the way the browser does.
        const read = archive => new PMTiles({ getKey: () => "test", getBytes: async (start, length) => ({ data: slice(archive, start, length) }) });
        const [oldMap, newMap] = [read(overview), read(bytes)];
        for (const [z, x, y] of [[0, 0, 0], [3, 4, 3], [5, 15, 12]]) {
            const old = readTile((await oldMap.getZxy(z, x, y)).data), slim = readTile((await newMap.getZxy(z, x, y)).data);
            for (const feature of old) delete feature.tags.text;
            assert.ok(old.some(f => f.tags.link || z === 0));
            assert.deepEqual(slim, old);
        }
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
