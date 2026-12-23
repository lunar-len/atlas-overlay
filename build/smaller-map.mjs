// Make a smaller map from the full one in dist/map:
//   node build/smaller-map.mjs standard   in dist/map-standard, levels 0-14
//   node build/smaller-map.mjs light      in dist/map-light, levels 0-12
// The deepest levels take most of the space, although most of it is wilderness
// that looks the same one level up. Keep them only where they have details or
// names that show up nowhere else. The renderer enlarges the last level elsewhere.
import { cpSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { zxyToTileId } from "../lib/pmtiles/pmtiles-bundle.js";
import { openArchive, verifyArchive, writeArchive } from "./pmtiles.mjs";

const [name, full = "dist/map", out = `dist/map-${name}`] = process.argv.slice(2);
// The first level that is not kept everywhere.
const DEEP = { standard: 15, light: 13 }[name];
if (!DEEP) throw Error("Usage: smaller-map.mjs <standard | light> [full map] [output]");
// In degrees. Districts, islands and landmarks are smaller, regions are larger.
const SMALL = 0.2;

const read = path => JSON.parse(readFileSync(path, "utf8"));
const info = read(join(full, "module.json"));
const column = (lng, z) => Math.floor((lng + 180) / 360 * 2 ** z);
const row = (lat, z) => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);

// Tells whether the tile of one level at a point holds a name. Tiles store names
// as plain text. The archive leaves out a tile that looks the same as the one
// above it, so without a tile the answer is undefined.
function nameFinder(source, entries) {
    const tiles = new Map();
    return (label, id) => {
        let low = 0, high = entries.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            if (entries[middle].tileId + entries[middle].runLength > id) high = middle; else low = middle + 1;
        }
        const entry = entries[low];
        if (!(entry?.tileId <= id)) return undefined;
        if (!tiles.has(entry)) tiles.set(entry, source.tile(entry));
        return tiles.get(entry).includes(label);
    };
}

// The tiles around every small named area, and around the few places whose names
// would be lost otherwise.
function detailTiles(search, maxZoom, hasName) {
    const ids = new Set();
    const add = ([west, south, east = west, north = south]) => {
        for (let z = DEEP; z <= maxZoom; z++) {
            const size = 2 ** z;
            for (let x = column(west, z) - 1; x <= column(east, z) + 1; x++)
                for (let y = Math.max(0, row(north, z) - 1); y <= Math.min(size - 1, row(south, z) + 1); y++)
                    ids.add(zxyToTileId(z, (x + size) % size, y));
        }
    };
    // Cities and other places in the category "locations" are points, and the
    // parts of a city are listed on their own.
    const places = search.filter(({ category }) => category === "locations").flatMap(({ entries }) => entries);
    const areas = search.filter(({ category }) => category !== "locations").flatMap(({ entries }) => entries);
    for (const { bbox } of areas.flatMap(({ timed }) => timed)) {
        const [west, south, east, north] = bbox;
        if (Math.max(east - west, north - south) < SMALL) add(bbox);
    }
    for (const { label, timed } of places) {
        // Places of the same name share one box, so look in all of its corners.
        for (const [west, south, east = west, north = south] of timed.map(({ bbox }) => bbox)) {
            for (const [lng, lat] of [[west, south], [east, north], [west, north], [east, south]]) {
                const id = z => zxyToTileId(z, (column(lng, z) + 2 ** z) % 2 ** z, row(lat, z));
                let last = DEEP - 1;
                while (last > 0 && hasName(label, id(last)) === undefined) last--;
                if (hasName(label, id(last))) continue;
                let level = DEEP;
                while (level <= maxZoom && !hasName(label, id(level))) level++;
                if (level > maxZoom || ids.has(id(level))) continue;
                console.log(`Details around ${label}, whose name comes after level ${DEEP - 1}`);
                add([lng, lat]);
            }
        }
    }
    return [...ids].sort((a, b) => a - b);
}

function* choose(entries, details) {
    const end = zxyToTileId(DEEP, 0, 0);
    let i = 0;
    for (const entry of entries) {
        const { tileId, runLength } = entry, next = tileId + runLength;
        // One entry can cover a run of equal tiles, also across zoom levels.
        if (tileId < end) yield { ...entry, runLength: Math.min(next, end) - tileId };
        while (i < details.length && details[i] < tileId) i++;
        for (; i < details.length && details[i] < next; i++) yield { ...entry, tileId: details[i], runLength: 1 };
    }
}

// Everything but the tiles and the manifest is the same in all modules. The
// notice lists what is left out here, so take the current one.
rmSync(out, { recursive: true, force: true });
cpSync(full, out, { recursive: true, filter: path => !/\.(pmtiles|part)$/.test(path) });
cpSync(fileURLToPath(new URL("../map-module/NOTICE.md", import.meta.url)), join(out, "NOTICE.md"));
const source = openArchive(join(full, "golarion.pmtiles")), part = join(out, "golarion.part");
try {
    const entries = [...source.entries()], search = read(join(full, "search.json"));
    writeArchive(part, source, choose(entries, detailTiles(search, source.header.maxZoom, nameFinder(source, entries))));
} finally { source.close(); }
const { header, size } = verifyArchive(part);
renameSync(part, join(out, "golarion.pmtiles"));
const manifest = read(fileURLToPath(new URL(`../map-module/${name}.json`, import.meta.url)));
Object.assign(manifest, { version: info.version, flags: info.flags });
writeFileSync(join(out, "module.json"), JSON.stringify(manifest, null, 4) + "\n");
console.log(`${manifest.id} ${manifest.version}: ${header.numTileContents} of ${source.header.numTileContents} unique tiles, ${size} bytes`);
