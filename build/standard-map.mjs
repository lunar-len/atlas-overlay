// Make the standard map in dist/map-standard from the full one in dist/map.
// The two deepest zoom levels take two thirds of the full map, although most of
// it is wilderness that looks the same one level up. Keep them only where cities
// have details that show up nowhere else. The renderer enlarges zoom 14 elsewhere.
import { cpSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { zxyToTileId } from "../lib/pmtiles/pmtiles-bundle.js";
import { openArchive, verifyArchive, writeArchive } from "./pmtiles.mjs";

const full = process.argv[2] ?? "dist/map", out = process.argv[3] ?? "dist/map-standard";
const DEEP = 15;
// In degrees. Districts, islands and landmarks are smaller, regions are larger.
const SMALL = 0.2;

const read = name => JSON.parse(readFileSync(name, "utf8"));
const info = read(join(full, "module.json"));

// The tiles around every small named area. Cities and other places in the
// category "locations" are points, and their parts are listed on their own.
function detailTiles(search, maxZoom) {
    const ids = new Set();
    const column = (lng, z) => Math.floor((lng + 180) / 360 * 2 ** z);
    const row = (lat, z) => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
    for (const { category, entries } of search) {
        if (category === "locations") continue;
        for (const { bbox: [west, south, east, north] } of entries.flatMap(entry => entry.timed)) {
            if (Math.max(east - west, north - south) >= SMALL) continue;
            for (let z = DEEP; z <= maxZoom; z++) {
                const size = 2 ** z;
                for (let x = column(west, z) - 1; x <= column(east, z) + 1; x++)
                    for (let y = Math.max(0, row(north, z) - 1); y <= Math.min(size - 1, row(south, z) + 1); y++)
                        ids.add(zxyToTileId(z, (x + size) % size, y));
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

// Everything but the tiles and the manifest is the same in both modules.
rmSync(out, { recursive: true, force: true });
cpSync(full, out, { recursive: true, filter: path => !/\.(pmtiles|part)$/.test(path) });
const source = openArchive(join(full, "golarion.pmtiles")), part = join(out, "golarion.part");
try {
    writeArchive(part, source, choose(source.entries(), detailTiles(read(join(full, "search.json")), source.header.maxZoom)));
} finally { source.close(); }
const { header, size } = verifyArchive(part);
renameSync(part, join(out, "golarion.pmtiles"));
const manifest = read(fileURLToPath(new URL("../map-module/standard.json", import.meta.url)));
Object.assign(manifest, { version: info.version, flags: info.flags });
writeFileSync(join(out, "module.json"), JSON.stringify(manifest, null, 4) + "\n");
console.log(`${manifest.id} ${manifest.version}: ${header.numTileContents} of ${source.header.numTileContents} unique tiles, ${size} bytes`);
