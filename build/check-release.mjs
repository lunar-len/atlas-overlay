// Checks the links that Foundry follows to install the module and its map.
// node build/check-release.mjs v0.3.0             the version and the map module
// node build/check-release.mjs v0.3.0 --attached  also the files of this release
// node build/check-release.mjs v0.3.0 --latest    also the links in module.json, once it is the latest release
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export async function checkRelease(manifest, tag, stage) {
    const { id, version } = manifest;
    if (tag.replace(/^v\.?/, "") !== version) throw Error(`Tag ${tag} does not match version ${version} in module.json`);
    const request = async (url, options) => {
        const response = await fetch(url, options);
        if (!response.ok) throw Error(`HTTP ${response.status} for ${url}`);
        return response;
    };
    // Foundry reads the manifest first and then downloads the ZIP it names.
    const check = async (id, url, download) => {
        const found = await (await request(url)).json();
        if (found.id !== id) throw Error(`${url} describes ${found.id} instead of ${id}`);
        download ??= found.download;
        const size = Number((await request(download, { method: "HEAD" })).headers.get("content-length"));
        if (!size) throw Error(`Empty file ${download}`);
        return { id, version: found.version, download, size };
    };
    const result = [];
    for (const module of manifest.relationships.recommends) result.push(await check(module.id, module.manifest));
    const link = url => stage === "--attached" ? url.replace("/latest/download/", `/download/${tag}/`) : url;
    if (stage) {
        result.push(await check(id, link(manifest.manifest), link(manifest.download)));
        if (result.at(-1).version !== version) throw Error(`Found version ${result.at(-1).version} instead of ${version}`);
    }
    return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const [tag, stage] = process.argv.slice(2);
    if (!tag || ![undefined, "--attached", "--latest"].includes(stage)) throw Error("Usage: check-release.mjs <tag> [--attached | --latest]");
    const manifest = JSON.parse(readFileSync(new URL("../module.json", import.meta.url), "utf8"));
    for (const { id, version, download, size } of await checkRelease(manifest, tag, stage))
        console.log(`${id} ${version}: ${download}, ${size} bytes`);
}
