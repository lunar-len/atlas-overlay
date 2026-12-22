// Run with Node.js 22+ against the externally visible proxy URL.
if (!process.argv[2]) throw Error("Usage: node check-map.mjs https://foundry.example.org/atlas-map/");
const root = new URL(process.argv[2]);
if (!root.pathname.endsWith("/")) root.pathname += "/";
if (!["https:", "http:"].includes(root.protocol) || root.search || root.hash || root.username || root.password)
    throw Error("Provide an HTTP(S) base URL without parameters or credentials");

async function get(path, length) {
    const headers = length ? { Range: "bytes=0-" + (length - 1) } : {};
    const response = await fetch(new URL(path, root), { headers, signal: AbortSignal.timeout(15000), redirect: "error" });
    if (response.status !== (length ? 206 : 200)) {
        await response.body?.cancel();
        throw Error(path + " returned HTTP " + response.status);
    }
    if (!length) return response.json();
    const [range, total] = (response.headers.get("content-range") ?? "").split("/");
    if (range !== "bytes 0-" + (length - 1) || !Number.isSafeInteger(+total) || +total < length)
        throw Error(path + " invalid Content-Range");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== length) throw Error(path + " truncated");
    return { bytes, size: +total };
}

const version = String(await get("latest.json"));
if (!/^\d{10,13}$/.test(version)) throw Error("Invalid build identifier");
const base = version + "/";
const style = await get(base + "style.json");
if (style?.sources?.golarion?.encoding !== "mlt" || !style.layers?.some(l => l.id === "location-icons"))
    throw Error("Unexpected style");
const { bytes, size } = await get(base + "golarion-0.pmtiles", 16384);
if (bytes.toString("ascii", 0, 7) !== "PMTiles" || bytes[7] !== 3 || bytes[99] !== 6 ||
    bytes[97] !== 2 || bytes[98] !== 0) throw Error("Unexpected archive format");
const extent = Math.max(...[24, 40, 56].map(i => Number(bytes.readBigUInt64LE(i) + bytes.readBigUInt64LE(i + 8))));
let total = size, parts = 1;
while (total < extent && parts < 128) {
    total += (await get(base + "golarion-" + parts++ + ".pmtiles", 1)).size;
}
if (total !== extent) throw Error("Part sizes do not match the archive");
await get(base + "sprites/sprites.json");
console.log("OK", version, parts, "parts,", total, "bytes. HTTP 206 and Content-Range verified.");
