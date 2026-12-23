// Read a PMTiles v3 archive of the PathfinderWiki map entry by entry and write a smaller one.
import { openSync, readSync, closeSync, fstatSync, writeSync } from "node:fs";
import { gunzipSync, gzipSync, inflateRawSync } from "node:zlib";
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
        header, head, read, entries,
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
function directories(entries) {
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

// Write chosen entries of an open archive to a new one. Tiles are copied as they
// are, and the header keeps the zoom range, bounds and compression of the source.
export function writeArchive(path, source, chosen) {
    const { header, head, read } = source;
    const offsets = new Map(), contents = [], entries = [];
    let length = 0, addressed = 0;
    for (const entry of chosen) {
        let offset = offsets.get(entry.offset);
        if (offset === undefined) {
            offsets.set(entry.offset, offset = length);
            contents.push(entry);
            length += entry.length;
        }
        entries.push({ ...entry, offset });
        addressed += entry.runLength;
    }
    const { root, leaves } = directories(entries);
    const metadata = read(header.jsonMetadataOffset, header.jsonMetadataLength);
    const start = Buffer.from(head), leafOffset = 127 + root.length + metadata.length, tileOffset = leafOffset + leaves.length;
    [127, root.length, 127 + root.length, metadata.length, leafOffset, leaves.length, tileOffset, length,
        addressed, entries.length, contents.length].forEach((n, i) => start.writeBigUInt64LE(BigInt(n), 8 + i * 8));
    const fd = openSync(path, "w");
    try {
        for (const bytes of [start, root, metadata, leaves]) writeSync(fd, bytes);
        for (const { offset, length } of contents) writeSync(fd, read(header.tileDataOffset + offset, length));
    } finally { closeSync(fd); }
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
