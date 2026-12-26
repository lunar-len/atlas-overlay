import * as pm from "../../lib/pmtiles/pmtiles-bundle.js";
import layers from "../../lib/pathfinder-wiki-maps/src/layers.js";
import { SplitArchive, inflateTile, timedFetch, readRange, rangeCacheMode, combineSignals } from "./archive.js";
import { wikiRenderer } from "./renderer.js";

export const WIKI = "https://map.pathfinderwiki.com/";
export const DATA = "modules/atlas-overlay/lib/pathfinder-wiki-maps/data/";
// 0.2.x bundled the full map here. A module update removes it.
export const LEGACY = "pmtiles:///" + DATA + "golarion.pmtiles";
// Map File says "auto" unless the GM names a file.
export const AUTO = "auto";
// The maps are data modules of their own, so updates of the code stay small.
// Foundry serves their files even in worlds where they are not enabled.
// The first installed one is used.
export const MAPS = [["full", "atlas-overlay-map"], ["standard", "atlas-overlay-map-standard"], ["light", "atlas-overlay-map-light"]]
    .map(([type, id]) => ({ type, id, local: `pmtiles:///modules/${id}/golarion.pmtiles`,
        manifest: `https://github.com/lunar-len/atlas-overlay/releases/download/map/${id}.json` }));
// The license of the map asks for this. Everybody finds it in the settings window.
export const credits = '<a href="https://map.pathfinderwiki.com/">PathfinderWiki</a> · ' +
    '<a href="https://github.com/pf-wikis/mapping#acknowledgments">Credits</a> · ' +
    '<a href="https://paizo.com/licenses/communityuse">Paizo CUP</a> · ' +
    '<a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a>';

export function resolveBase(value, origin = location.origin) {
    if (!value?.trim()) throw Error("Missing proxy address");
    const url = new URL(value.trim().replace(/\/*$/, "/"), origin);
    if (url.username || url.password || url.search || url.hash ||
        !(url.protocol === "https:" || (url.protocol === "http:" && url.origin === origin))) {
        throw Error("Use an HTTPS proxy or a same-origin path");
    }
    return url.href;
}

function asset(path) {
    const route = globalThis.foundry?.utils?.getRoute?.(path) ?? "/" + path;
    return new URL(route, location.origin).href;
}

export function localUrl(setting) {
    const path = setting.trim().replace(/^pmtiles:\/\//, "");
    if (/^https?:\/\//i.test(path)) return new URL(path).href;
    if (!path || /^[a-z]+:/i.test(path)) throw Error("Invalid PMTiles path");
    return asset(path.replace(/^\/+/, ""));
}

// The same file with and without "pmtiles:///" or a leading slash.
export const plainPath = path => path.trim().replace(/^(pmtiles:)?\/+/, "");

// The map module that a path belongs to, installed or not.
export const moduleOf = path => MAPS.find(map => plainPath(map.local) === plainPath(path));

// All maps to try, best first. `installed(id)` tells whether a module is there.
export function candidates({ mode, local, proxy, installed = () => false }) {
    const result = [], file = local?.trim();
    if (mode === "proxy" || mode === "direct") result.push({ type: mode, proxy });
    if (file) {
        const maps = MAPS.filter(map => installed(map.id)), chosen = moduleOf(file);
        // A map that the GM chose comes before the others, also when it is a
        // smaller one. If its module is gone, the installed ones come first.
        if (file === AUTO) result.push(...maps);
        else if (chosen && !maps.includes(chosen)) result.push(...maps, chosen);
        else result.push(...new Set([chosen ?? { type: "local", local: file }, ...maps]));
    }
    result.push({ type: "overview", local: DATA + "overview.pmtiles" });
    return result;
}

// Some labels in the archives have no angle. Without a default, MapLibre warns
// "Expected value to be of type number, but found null instead". The default has
// to stand next to the angle: inside a "case", MapLibre checks it there.
function straightLabels(layers) {
    const complete = value => !Array.isArray(value) ? value :
        value[0] === "get" && value[1] === "angle" ? ["coalesce", value, 0] : value.map(complete);
    return layers.map(layer => layer.layout?.["text-rotate"] === undefined ? layer :
        { ...layer, layout: { ...layer.layout, "text-rotate": complete(layer.layout["text-rotate"]) } });
}

export function wikiStyle(style, base, archive = base + "golarion.pmtiles") {
    const source = style?.sources?.golarion;
    if (style?.version !== 8 || source?.type !== "vector" || source.encoding !== "mlt" ||
        !Array.isArray(style.layers) || !style.layers.some(l => l["source-layer"] === "geometry") ||
        !style.layers.some(l => l.id === "location-icons") ||
        style.layers.some(l => l.source && l.source !== "golarion")) throw Error("Incompatible PathfinderWiki style");
    // All assets must come from the same immutable build, including sprites
    // and fonts when the configured URL points at a reverse proxy.
    return {
        version: 8, state: style.state, layers: straightLabels(style.layers), sky: style.sky,
        sources: { golarion: { type: "vector", encoding: "mlt", sparse: true,
            url: "pmtiles://" + archive } },
        sprite: base + "sprites/sprites",
        glyphs: base + "fonts/{fontstack}/{range}.pbf",
        transition: { duration: 300, delay: 0 }
    };
}

export function lookupFactory(base, signal) {
    const slices = new Map();
    return async id => {
        if (!Number.isSafeInteger(id) || id < 0) return null;
        const key = id % 10;
        if (!slices.has(key)) {
            const load = timedFetch(base + "extra/" + key + ".json", { signal })
                .then(r => r.json()).catch(err => { slices.delete(key); throw err; });
            slices.set(key, load);
        }
        // Only extract the title link. Never mount remote article HTML.
        const html = (await slices.get(key))[id];
        // The other kind of quote may be part of the address, as in "Alyssia's".
        return typeof html === "string" ? html.match(/^\s*<h3>\s*<a\s+href=(["'])(.+?)\1/i)?.[2].replaceAll("&amp;", "&") : null;
    };
}

async function online(candidate, signal, renderer) {
    const root = candidate.type === "direct" ? WIKI : resolveBase(candidate.proxy);
    const version = await (await timedFetch(root + "latest.json", { signal, cache: "no-store" }, 6000)).json();
    if (!/^\d{10,13}$/.test(String(version))) throw Error("Invalid map build identifier");
    const base = root + version + "/";
    const raw = await (await timedFetch(base + "style.json", { signal })).json();
    const style = wikiStyle(raw, base);
    const archive = await new SplitArchive(base, signal).open();
    const header = await archive.getHeader();
    if (header.tileCompression !== pm.Compression.Unknown || header.internalCompression !== pm.Compression.Gzip)
        throw Error("Unsupported MLT compression");
    const engine = await renderer(signal);
    return { archive, engine, style, version, maxZoom: header.maxZoom, lookup: lookupFactory(base, signal) };
}

// A copy of one Wiki build, such as the map module: the style, sprites, fonts and
// article links lie next to the archive, so all parts come from the same build.
async function wikiCopy(archive, url, signal, renderer) {
    const base = new URL(".", url).href;
    const raw = await (await timedFetch(base + "style.json", { signal })).json();
    return { archive, style: wikiStyle(raw, base, url), engine: await renderer(signal), lookup: lookupFactory(base, signal) };
}

async function offline(candidate, signal, renderer) {
    const url = localUrl(candidate.local);
    let overview;
    const download = async () => (await timedFetch(url, { signal, cache: rangeCacheMode() })).arrayBuffer();
    const getBytes = async (start, length, tileSignal) => {
        const abort = combineSignals(tileSignal, signal);
        if (!overview) {
            try { return await readRange(url, start, length, abort); }
            catch (err) {
                // Some Foundry hosts ignore Range, and a browser may refuse one
                // at any time. Nothing is left to fall back to after the overview,
                // so read this small, known file whole. Never do that with the
                // large custom archive. Tiles that fail together share one GET.
                if (candidate.type !== "overview" || abort.aborted) throw err;
                overview ??= download().catch(error => { overview = null; throw error; });
            }
        }
        return { data: (await overview).slice(start, start + length) };
    };
    const archive = new pm.PMTiles({ getKey: () => url, getBytes }, undefined, inflateTile);
    const h = await archive.getHeader();
    const { maxZoom } = h;
    if (h.specVersion === 3 && h.tileType === pm.TileType.Mlt) return { ...await wikiCopy(archive, url, signal, renderer), maxZoom };
    if (h.specVersion !== 3 || h.tileType !== pm.TileType.Mvt) throw Error("Expected a single PMTiles v3 archive with MVT or MLT tiles");
    const style = {
        version: 8, layers: straightLabels(layers()), sky: { "atmosphere-blend": 0.5 },
        sources: { golarion: { type: "vector", url: "pmtiles://" + url } },
        sprite: asset(DATA + "sprites"), glyphs: asset(DATA + "fonts") + "/{fontstack}/{range}.pbf",
        transition: { duration: 300, delay: 0 }
    };
    return { archive, engine: maplibregl, style, maxZoom };
}

export async function prepareMap(candidate, signal, renderer = wikiRenderer) {
    const prepared = await (candidate.local ? offline : online)(candidate, signal, renderer);
    signal.throwIfAborted();
    const { engine, archive, lookup } = prepared;
    const protocol = new pm.Protocol();
    protocol.add(archive);
    engine.addProtocol("pmtiles", async (params, controller) => {
        const response = await protocol.tilev4(params, controller);
        if (lookup && params.type === "arrayBuffer" && !response.data?.byteLength)
            throw Object.assign(Error("Sparse tile"), { status: 404 });
        return response;
    });
    return prepared;
}
