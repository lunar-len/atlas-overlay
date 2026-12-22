// Shrink the full Golarion snapshot for the map module. Nothing visible changes:
// - MapLibre rounds every coordinate to 1/8192 of a tile, so finer digits are lost
//   on screen anyway. The most detailed level stored them at 1/1048576.
// - The "text" property repeats article data that Atlas does not read.
// - Tiles are stored uncompressed. The ZIP then packs neighbors together, which
//   halves the download, and the tiles themselves do not grow.
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { mkdirSync, openSync, writeSync, closeSync, renameSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { slimTile } from "./mvt.mjs";
import { directories, openArchive } from "./pmtiles.mjs";

const input = process.argv[2] ?? "lib/pathfinder-wiki-maps/data/golarion.pmtiles";
const output = process.argv[3] ?? "dist/golarion.pmtiles";
const options = { extent: 8192, drop: new Set(["text"]) };

const source = openArchive(input);
const entries = [], chunks = [], byOffset = new Map(), byContent = new Map();
let cursor = 0, addressed = 0;
for (const entry of source.entries()) {
    let place = byOffset.get(entry.offset);
    if (!place) {
        const tile = slimTile(source.tile(entry), options);
        const hash = createHash("sha256").update(tile).digest("base64");
        place = byContent.get(hash);
        if (!place) {
            byContent.set(hash, place = { offset: cursor, length: tile.length });
            chunks.push(tile);
            cursor += tile.length;
        }
        byOffset.set(entry.offset, place);
    }
    addressed += entry.runLength;
    if (!place.length) continue; // Nothing visible is left in this tile.
    const last = entries.at(-1);
    if (last?.offset === place.offset && last.tileId + last.runLength === entry.tileId) last.runLength += entry.runLength;
    else entries.push({ tileId: entry.tileId, runLength: entry.runLength, ...place });
}

const { root, leaves } = directories(entries);
const { vector_layers } = source.metadata();
const metadata = gzipSync(JSON.stringify({ name: "Golarion", format: "pbf",
    vector_layers: vector_layers.map(({ id, fields }) => {
        const { text, ...kept } = fields;
        return { id, fields: kept };
    }) }));
const header = Buffer.from(source.head);
const leafStart = 127 + root.length + metadata.length, dataStart = leafStart + leaves.length;
[127, root.length, 127 + root.length, metadata.length, leafStart, leaves.length, dataStart, cursor,
    addressed, entries.length, byContent.size].forEach((n, i) => header.writeBigUInt64LE(BigInt(n), 8 + i * 8));
header[98] = 1; // Tiles are not compressed.
mkdirSync(dirname(output), { recursive: true });
const fd = openSync(output + ".tmp", "w");
for (const part of [header, root, metadata, leaves, ...chunks]) writeSync(fd, part);
closeSync(fd);
renameSync(output + ".tmp", output);
console.log(output, statSync(output).size, "bytes,", byContent.size, "unique tiles,", addressed, "addresses");
