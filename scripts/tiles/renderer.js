// The upstream sparse MLT style requires the v6 renderer. Published builds
// vendor these two standalone modules. A source checkout can use the exact
// same npm package with browser-enforced subresource integrity.
export const packageUrl = "https://registry.npmjs.org/maplibre-gl/-/maplibre-gl-6.19.0.tgz";
export const integrity = "sha512-3bOrnfddggUYudLGJFsYFvqulUyvSxy4iQzd/uURI7ZhgYEZifdSrECujRSghaCpc+v/ZsFI0Y6ZsGSilEtE+w==";
const main = "maplibre-gl.mjs";
const worker = "maplibre-gl-worker.mjs";

export function extractModules(buffer) {
    const files = new Map();
    const text = (offset, size) => new TextDecoder().decode(buffer.slice(offset, offset + size)).split("\0")[0];
    for (let i = 0; i + 512 <= buffer.byteLength;) {
        const name = text(i, 100);
        if (!name) break;
        const size = parseInt(text(i + 124, 12), 8);
        if (!Number.isSafeInteger(size) || size < 0 || i + 512 + size > buffer.byteLength) throw Error("Invalid npm archive");
        for (const file of [main, worker, "maplibre-gl.css", "LICENSE.txt"]) {
            if (file === "LICENSE.txt" ? /^package\/LICENSE(?:\.txt|\.md)?$/i.test(name) : name === "package/dist/" + file)
                files.set(file, buffer.slice(i + 512, i + 512 + size));
        }
        i += 512 + Math.ceil(size / 512) * 512;
    }
    if (!files.has(main) || !files.has(worker)) throw Error("MapLibre distribution incomplete");
    return files;
}

let instance;
export async function onlineRenderer(signal) {
    if (instance) return instance;
    let engine, workerUrl;
    try {
        engine = await import("../../lib/maplibre-6/maplibre-gl.mjs");
        workerUrl = new URL("../../lib/maplibre-6/maplibre-gl-worker.mjs", import.meta.url).href;
    } catch (error) {
        if (!globalThis.isSecureContext || !("integrity" in Request.prototype)) throw error;
        const response = await fetch(packageUrl, { integrity, credentials: "omit", signal });
        if (!response.ok) throw Error("MapLibre package unavailable");
        const files = extractModules(await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
        const moduleUrl = file => URL.createObjectURL(new Blob([files.get(file)], { type: "text/javascript" }));
        const entry = moduleUrl(main);
        try { engine = await import(entry); }
        finally { URL.revokeObjectURL(entry); }
        workerUrl = moduleUrl(worker);
    }
    if (engine.getVersion() !== "6.19.0") throw Error("Unexpected MapLibre version");
    engine.setWorkerUrl(workerUrl);
    instance = engine;
    return engine;
}
