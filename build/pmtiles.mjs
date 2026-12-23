// Read a PMTiles v3 archive of the PathfinderWiki map entry by entry.
import { openSync, readSync, closeSync, fstatSync } from "node:fs";
import { gunzipSync, inflateRawSync } from "node:zlib";
import { bytesToHeader } from "../lib/pmtiles/pmtiles-bundle.js";

export function openArchive(path) {
    const fd = openSync(path, "r");
    const read = (offset, length) => {
        const bytes = Buffer.alloc(length);
        if (readSync(fd, bytes, 0, length, offset) !== length) throw Error("Truncated archive");
        return bytes;
    };
    const head = read(0, 127);
    const header = bytesToHeader(head.buffer.slice(head.byteOffset, head.byteOffset + 127));
    // The compiler marks raw deflate, which the format has no number for, as "unknown".
    if (header.specVersion !== 3 || header.tileType !== 6 || header.internalCompression !== 2 || header.tileCompression !== 0)
        throw Error("Expected gzip directories and deflated MLT tiles");
    function* entries(offset = header.rootDirectoryOffset, length = header.rootDirectoryLength) {
        for (const entry of parseDirectory(gunzipSync(read(offset, length)))) {
            if (entry.runLength) yield entry;
            else yield* entries(header.leafDirectoryOffset + entry.offset, entry.length);
        }
    }
    return {
        header, entries,
        size: fstatSync(fd).size,
        tile: entry => inflateRawSync(read(header.tileDataOffset + entry.offset, entry.length)),
        close: () => closeSync(fd)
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

// Unpack every tile once and compare the totals with the header. Contents are
// stored in the order of their first use, so a new one starts where the last ended.
export function verifyArchive(path) {
    const archive = openArchive(path), { header } = archive;
    try {
        const extent = Math.max(header.tileDataOffset + header.tileDataLength,
            header.leafDirectoryOffset + header.leafDirectoryLength, header.jsonMetadataOffset + header.jsonMetadataLength);
        if (archive.size !== extent) throw Error("Unexpected archive size");
        let next = 0, end = 0, addressed = 0, contents = 0;
        for (const entry of archive.entries()) {
            if (entry.tileId < next) throw Error("Directory out of order");
            next = entry.tileId + entry.runLength;
            addressed += entry.runLength;
            if (entry.offset === end) {
                if (!archive.tile(entry).length) throw Error("Empty tile " + entry.tileId);
                contents++;
                end += entry.length;
            } else if (entry.offset + entry.length > end) throw Error("Gap before tile " + entry.tileId);
        }
        if (end !== header.tileDataLength || addressed !== header.numAddressedTiles || contents !== header.numTileContents)
            throw Error("Tiles do not match the archive header");
    } finally { archive.close(); }
    return archive;
}
