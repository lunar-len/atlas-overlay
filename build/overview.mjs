// Build a small self-contained MVT archive without changing any tile payload.
import { openSync, readSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { PMTiles } from "../lib/pmtiles/pmtiles-bundle.js";

const dir = "lib/pathfinder-wiki-maps/data/";
const fd = openSync(process.argv[2] ?? dir + "golarion.pmtiles", "r");
const read = (offset, length) => {
    const bytes = Buffer.alloc(length);
    if (readSync(fd, bytes, 0, length, offset) !== length) throw Error("Truncated input");
    return bytes;
};
const pm = new PMTiles({
    getKey: () => "input",
    getBytes: async (start, length) => ({ data: read(start, length).buffer })
});
const h = await pm.getHeader();
if (h.specVersion !== 3 || h.tileType !== 1 || h.internalCompression !== 2) throw Error("Expected gzip directory and MVT");
const zoom = 5, end = (4 ** (zoom + 1) - 1) / 3;
let cursor = 0, addressed = 0;
const entries = [], chunks = [], unique = new Map();
async function collect(offset, size, depth = 0) {
    if (depth > 3) throw Error("Invalid directory");
    const directory = await pm.cache.getDirectory(pm.source, offset, size, h);
    for (const e of directory) {
        if (e.tileId >= end) break;
        if (!e.runLength) {
            await collect(h.leafDirectoryOffset + e.offset, e.length, depth + 1);
            continue;
        }
        if (!unique.has(e.offset)) {
            unique.set(e.offset, cursor);
            chunks.push(read(h.tileDataOffset + e.offset, e.length));
            cursor += e.length;
        }
        const count = Math.min(e.runLength, end - e.tileId);
        entries.push({ ...e, runLength: count, offset: unique.get(e.offset) });
        addressed += count;
    }
}
await collect(h.rootDirectoryOffset, h.rootDirectoryLength);
const encoded = [];
function append(value) {
    while (value >= 128) {
        encoded.push(128 | (value & 127));
        value = Math.floor(value / 128);
    }
    encoded.push(value);
}
append(entries.length);
entries.forEach((e, i) => append(e.tileId - (entries[i - 1]?.tileId ?? 0)));
entries.forEach(e => append(e.runLength));
entries.forEach(e => append(e.length));
entries.forEach(e => append(e.offset + 1));
const root = gzipSync(Buffer.from(encoded));
if (root.length + 127 > 16384) throw Error("Overview directory too large");
const meta = await pm.getMetadata();
const metadata = gzipSync(JSON.stringify({name:"Golarion overview", format:"pbf",
    vector_layers: meta.vector_layers.map(({id, fields}) => ({ id, fields }))}));
const header = read(0, 127);
const start = 127 + root.length + metadata.length;
[127, root.length, 127 + root.length, metadata.length, start, 0, start, cursor,
    addressed, entries.length, chunks.length].forEach((n, i) => header.writeBigUInt64LE(BigInt(n), 8 + i * 8));
header[101] = header[118] = zoom;
writeFileSync(dir + "overview.pmtiles", Buffer.concat([header, root, metadata, ...chunks]));
console.log("Overview zoom 0-5,", addressed, "tile addresses,", cursor, "bytes of tile data");
