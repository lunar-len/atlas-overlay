import { PMTiles, Compression, TileType, bytesToHeader } from "../../lib/pmtiles/pmtiles-bundle.js";

const MAX_RANGE = 16 * 1024 * 1024;
const CACHE_LIMIT = 48 * 1024 * 1024;
let database;
function db() {
    if (!database) database = new Promise((resolve, reject) => {
        const request = indexedDB.open("atlas-overlay-ranges", 1);
        request.onupgradeneeded = () => {
            const store = request.result.createObjectStore("ranges", { keyPath: "key" });
            store.createIndex("created", "created");
        };
        request.onblocked = request.onerror = () => reject(Error("Cache unavailable"));
        request.onsuccess = () => resolve(request.result);
    });
    return database;
}

// A bounded FIFO of immutable ranges. Never use an ETag from one part for
// another. Versioned URLs isolate builds and prevent mixing generations.
export const rangeCache = {
    async read(key) {
        try {
            const store = (await db()).transaction("ranges").objectStore("ranges");
            return await new Promise(resolve => {
                const req = store.get(key);
                req.onsuccess = () => resolve(req.result?.data);
                req.onerror = () => resolve();
            });
        } catch { return undefined; }
    },
    async write(key, data) {
        try {
            const tx = (await db()).transaction("ranges", "readwrite");
            const store = tx.objectStore("ranges");
            const old = store.get(key);
            old.onsuccess = () => {
                if (old.result) return;
                const count = store.get("size");
                count.onsuccess = () => {
                    let total = (count.result?.value ?? 0) + data.byteLength;
                    const save = () => {
                        store.put({ key, data, created: Date.now() });
                        store.put({ key: "size", value: total });
                    };
                    if (total <= CACHE_LIMIT) return save();
                    const cursor = store.index("created").openCursor();
                    cursor.onsuccess = () => {
                        const row = cursor.result;
                        if (!row || total <= CACHE_LIMIT) return save();
                        total -= row.value.data.byteLength;
                        row.delete();
                        row.continue();
                    };
                };
            };
        } catch { /* Private browsing and disk quota must not prevent rendering. */ }
    }
};

export async function inflateTile(bytes, compression) {
    if (compression === Compression.None) return bytes;
    const mode = compression === Compression.Gzip ? "gzip" :
        compression === Compression.Unknown ? "deflate-raw" : null;
    if (!mode) throw Error("Unsupported archive compression " + compression);
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(mode))).arrayBuffer();
}

// Older embedded browsers do not implement AbortSignal.any.
export function combineSignals(...signals) {
    const active = signals.filter(Boolean);
    if (active.length === 1) return active[0];
    if (AbortSignal.any) return AbortSignal.any(active);
    const controller = new AbortController();
    const abort = event => {
        for (const signal of active) signal.removeEventListener("abort", abort);
        controller.abort(event.target.reason);
    };
    for (const signal of active) {
        if (signal.aborted) { abort({ target: signal }); break; }
        signal.addEventListener("abort", abort, { once: true });
    }
    return controller.signal;
}

export async function timedFetch(url, options = {}, timeout = 15000) {
    const signal = combineSignals(options.signal, AbortSignal.timeout(timeout));
    const response = await fetch(url, { credentials: "same-origin", ...options, signal });
    if (!response.ok) throw Error("HTTP " + response.status + " for " + url);
    return response;
}

// Chromium on Windows can refuse repeated ranges of one cached file with
// ERR_CACHE_OPERATION_NOT_SUPPORTED, usually after a scene change. PMTiles
// skips the browser cache there for its own requests, so do the same.
export function rangeCacheMode(agent = globalThis.navigator?.userAgent ?? "") {
    return /Windows/.test(agent) && /Chrome|Chromium|Edg|OPR|Brave/.test(agent) ? "no-store" : "default";
}

export async function readRange(url, offset, length, signal) {
    try { return await requestRange(url, offset, length, signal, rangeCacheMode()); }
    catch (err) {
        // fetch reports network and cache failures as TypeError. One lost piece
        // must not disable the whole map source, so ask once more.
        if (!(err instanceof TypeError) || signal?.aborted) throw err;
        return requestRange(url, offset, length, signal, "no-store");
    }
}

async function requestRange(url, offset, length, signal, cache) {
    const end = offset + length - 1;
    const res = await timedFetch(url, { signal, cache, headers: { Range: "bytes=" + offset + "-" + end } });
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get("content-range") ?? "");
    if (res.status !== 206 || (match && (+match[1] !== offset || +match[2] !== end))) {
        await res.body?.cancel();
        throw Error("Server did not return the requested range");
    }
    const data = await res.arrayBuffer();
    if (data.byteLength !== length) throw Error("Truncated PMTiles range");
    return { data, size: match ? +match[3] : undefined };
}

// The compiler numbers parts from zero. Read their actual sizes from
// Content-Range until their sum matches the archive extent in the v3 header.
export class SplitArchive {
    constructor(base, signal, cache = rangeCache, request = readRange) {
        this.base = base;
        this.signal = signal;
        this.cache = cache;
        this.request = request;
        this.parts = [];
    }
    getKey() { return this.base + "golarion.pmtiles"; }

    async open() {
        let start = 0;
        for (let i = 0; i < 128; i++) {
            const url = this.base + "golarion-" + i + ".pmtiles";
            const { data, size } = await this.request(url, 0, i ? 1 : 16384, this.signal);
            if (!Number.isSafeInteger(size) || size <= 0) throw Error("Content-Range must be exposed");
            if (!i) {
                this.headerBytes = data;
                const h = bytesToHeader(data);
                if (new TextDecoder().decode(data.slice(0, 7)) !== "PMTiles" ||
                    h.specVersion !== 3 || h.tileType !== TileType.Mlt || h.rootDirectoryOffset + h.rootDirectoryLength > 16384 ||
                    h.maxZoom < h.minZoom || h.maxZoom > 26) throw Error("Expected PMTiles v3 with MLT tiles");
                this.length = Math.max(h.tileDataOffset + h.tileDataLength, h.leafDirectoryOffset + h.leafDirectoryLength,
                    h.jsonMetadataOffset + h.jsonMetadataLength);
                if (!Number.isSafeInteger(this.length) || this.length < 16384) throw Error("Invalid PMTiles extent");
            }
            this.parts.push({ url, start, end: start + size });
            start += size;
            if (start === this.length) return new PMTiles(this, undefined, inflateTile);
            if (start > this.length) break;
        }
        throw Error("Inconsistent PMTiles part sizes");
    }

    async getBytes(offset, length, signal) {
        const abort = combineSignals(signal, this.signal);
        abort.throwIfAborted();
        const end = offset + length;
        if (offset < 0 || !Number.isSafeInteger(end) || length < 1 || length > MAX_RANGE || end > this.length)
            throw Error("Invalid PMTiles range");
        if (end <= this.headerBytes.byteLength) return { data: this.headerBytes.slice(offset, end) };
        const key = this.base + "|" + offset + ":" + length;
        const hit = await this.cache?.read(key);
        abort.throwIfAborted();
        if (hit?.byteLength === length) return { data: hit };
        const bytes = new Uint8Array(length);
        for (const part of this.parts) {
            const from = Math.max(offset, part.start), to = Math.min(end, part.end);
            if (from >= to) continue;
            const result = await this.request(part.url, from - part.start, to - from, abort);
            if (result.size !== part.end - part.start || result.data.byteLength !== to - from)
                throw Error("PMTiles part changed during read");
            bytes.set(new Uint8Array(result.data), from - offset);
        }
        this.cache?.write(key, bytes.buffer);
        return { data: bytes.buffer };
    }
}
