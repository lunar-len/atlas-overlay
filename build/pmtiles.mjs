// Read a PMTiles v3 archive entry by entry and write directories for a new one.
import { openSync, readSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { bytesToHeader } from "../lib/pmtiles/pmtiles-bundle.js";

export function openArchive(path) {
    const fd = openSync(path, "r");
    const read = (offset, length) => {
        const bytes = Buffer.alloc(length);
        if (readSync(fd, bytes, 0, length, offset) !== length) throw Error("Truncated input");
        return bytes;
    };
    const head = read(0, 127);
    const header = bytesToHeader(head.buffer.slice(head.byteOffset, head.byteOffset + 127));
    if (header.specVersion !== 3 || header.tileType !== 1 || header.internalCompression !== 2)
        throw Error("Expected gzip directories and MVT tiles");
    function* entries(offset = header.rootDirectoryOffset, length = header.rootDirectoryLength) {
        for (const entry of parseDirectory(gunzipSync(read(offset, length)))) {
            if (entry.runLength) yield entry;
            else yield* entries(header.leafDirectoryOffset + entry.offset, entry.length);
        }
    }
    return {
        header, head, entries,
        metadata: () => JSON.parse(gunzipSync(read(header.jsonMetadataOffset, header.jsonMetadataLength))),
        tile(entry) {
            const bytes = read(header.tileDataOffset + entry.offset, entry.length);
            return header.tileCompression === 2 ? gunzipSync(bytes) : bytes;
        }
    };
}

function parseDirectory(bytes) {
    let p = 0;
    const varint = () => {
        let result = 0, scale = 1, byte;
        do {
            byte = bytes[p++];
            result += (byte & 127) * scale;
            scale *= 128;
        } while (byte & 128);
        return result;
    };
    const entries = Array.from({ length: varint() }, () => ({}));
    let id = 0;
    for (const e of entries) e.tileId = id += varint();
    for (const e of entries) e.runLength = varint();
    for (const e of entries) e.length = varint();
    entries.forEach((e, i) => {
        const offset = varint();
        e.offset = offset ? offset - 1 : entries[i - 1].offset + entries[i - 1].length;
    });
    return entries;
}

function encodeDirectory(entries) {
    const out = [];
    const varint = n => {
        for (; n > 127; n = Math.floor(n / 128)) out.push(n % 128 | 128);
        out.push(n);
    };
    varint(entries.length);
    entries.forEach((e, i) => varint(e.tileId - (entries[i - 1]?.tileId ?? 0)));
    for (const e of entries) varint(e.runLength);
    for (const e of entries) varint(e.length);
    entries.forEach((e, i) => {
        const last = entries[i - 1];
        varint(last && e.offset === last.offset + last.length ? 0 : e.offset + 1);
    });
    return gzipSync(Buffer.from(out), { level: 9 });
}

// The header and the root directory must fit in the first 16 KiB.
export function directories(entries) {
    for (let size = 4096; ; size *= 2) {
        const roots = [], leaves = [];
        let offset = 0;
        for (let i = 0; i < entries.length; i += size) {
            const leaf = encodeDirectory(entries.slice(i, i + size));
            roots.push({ tileId: entries[i].tileId, runLength: 0, length: leaf.length, offset });
            leaves.push(leaf);
            offset += leaf.length;
        }
        const root = encodeDirectory(roots);
        if (root.length + 127 <= 16384) return { root, leaves: Buffer.concat(leaves) };
    }
}
