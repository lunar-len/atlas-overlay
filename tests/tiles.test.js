import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PMTiles } from "../lib/pmtiles/pmtiles-bundle.js";
import { SplitArchive, readRange } from "../scripts/tiles/archive.js";

globalThis.window = { devicePixelRatio: 1 };
globalThis.document = Object.assign(new EventTarget(), { hidden: false });
globalThis.location = { origin: "https://game.example" };
const { candidates, localUrl, resolveBase, wikiStyle, lookupFactory, LEGACY } = await import("../scripts/tiles/providers.js");
const { MapSession } = await import("../scripts/map.js");
const overview = readFileSync(new URL("../lib/pathfinder-wiki-maps/data/overview.pmtiles", import.meta.url));
const slice = (bytes, offset, length) => Uint8Array.from(bytes.subarray(offset, offset + length)).buffer;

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
