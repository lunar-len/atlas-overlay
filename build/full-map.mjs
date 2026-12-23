// Copy the current PathfinderWiki map into dist/map. build/smaller-map.mjs makes
// the standard and the light map from it, build/package.py --map packs all three.
// Tiles are not converted: the archive is byte for byte the one the Wiki serves,
// joined from its parts. An interrupted download continues where it stopped.
import { copyFileSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, truncateSync,
    writeFileSync, writeSync, closeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SplitArchive, timedFetch } from "../scripts/tiles/archive.js";
import { verifyArchive } from "./pmtiles.mjs";

globalThis.window ??= { devicePixelRatio: 1 };
const { WIKI, wikiStyle } = await import("../scripts/tiles/providers.js");
const wiki = process.argv[2] ?? WIKI, out = process.argv[3] ?? "dist/map";
const source = name => fileURLToPath(new URL("../map-module/" + name, import.meta.url));
const { signal } = new AbortController();
const STEP = 8 * 1024 * 1024;

// The CDN of the Wiki can serve this file for hours after a new build, a query skips it.
const build = await (await timedFetch(`${wiki}latest.json?${Date.now()}`, { signal })).json();
if (!/^\d{10}$/.test(String(build))) throw Error("Invalid map build identifier");
const base = wiki + build + "/";
const get = async file => Buffer.from(await (await timedFetch(base + file, { signal })).arrayBuffer());
const save = (file, bytes) => {
    mkdirSync(dirname(join(out, file)), { recursive: true });
    writeFileSync(join(out, file), bytes);
};

// Everything the archive needs to be drawn comes from the same build.
const style = await get("style.json");
const { layers } = wikiStyle(JSON.parse(style), base);
save("style.json", style);
for (const file of ["sprites.json", "sprites.png", "sprites@2x.json", "sprites@2x.png"])
    save("sprites/" + file, await get("sprites/" + file));
for (let i = 0; i < 10; i++) {
    const articles = await get(`extra/${i}.json`);
    JSON.parse(articles);
    save(`extra/${i}.json`, articles);
}
// Letters for the names on the map, plus Latin, Greek, Cyrillic and punctuation
// for the names of markers and paths.
const search = await get("search.json");
save("search.json", search);
const names = JSON.parse(search).flatMap(group => group.entries.map(entry => entry.label));
const ranges = new Set([0, 1, 2, 3, 4, 5, 6, 7, 32, ...names.flatMap(name => [...name].map(c => c.codePointAt(0) >> 8))]);
for (const font of new Set(layers.flatMap(layer => layer.layout?.["text-font"] ?? [])))
    for (const range of ranges) {
        const file = `fonts/${font}/${range * 256}-${range * 256 + 255}.pbf`;
        save(file, await get(file));
    }

const archive = new SplitArchive(base, signal, null);
await archive.open();
const part = join(out, `golarion-${build}.part`);
let done = existsSync(part) ? statSync(part).size : 0;
if (done > archive.length) truncateSync(part, done = 0);
const fd = openSync(part, "a");
for (; done < archive.length; done += STEP) {
    const { data } = await archive.getBytes(done, Math.min(STEP, archive.length - done));
    writeSync(fd, new Uint8Array(data));
    if (process.stdout.isTTY) process.stdout.write(`\r${Math.round(done / archive.length * 100)}%`);
}
closeSync(fd);
const { header } = verifyArchive(part);
renameSync(part, join(out, "golarion.pmtiles"));

// The version is the date of the Wiki build, so a newer map is always an update.
const manifest = JSON.parse(readFileSync(source("full.json"), "utf8"));
manifest.version = new Date(build * 1000).toISOString().slice(0, 10).split("-").map(Number).join(".");
manifest.flags = { "atlas-overlay": { build } };
save("module.json", JSON.stringify(manifest, null, 4) + "\n");
for (const file of ["LICENSE.txt", "NOTICE.md"]) copyFileSync(source(file), join(out, file));
console.log(`${manifest.id} ${manifest.version}, build ${build}: zoom ${header.minZoom}-${header.maxZoom},`,
    `${header.numTileContents} unique tiles, ${archive.length} bytes`);
