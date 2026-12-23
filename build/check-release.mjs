// Checks the links that Foundry follows to install the module and its maps.
// node build/check-release.mjs v0.3.0             the version and the map modules
// node build/check-release.mjs v0.3.0 --attached  also the files of this release
// node build/check-release.mjs v0.3.0 --latest    also the links in module.json, once it is the latest release
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const mapNames = ["standard", "light", "full"];

// `maps` are the manifests of the map modules, also those that Foundry does not offer.
export async function checkRelease(manifest, maps, tag, stage) {
    const { id, version } = manifest;
    if (tag.replace(/^v\.?/, "") !== version) throw Error(`Tag ${tag} does not match version ${version} in module.json`);
    const request = async (url, options) => {
        const response = await fetch(url, options);
        if (!response.ok) throw Error(`HTTP ${response.status} for ${url}`);
        return response;
    };
    // Foundry reads the manifest first and then downloads the ZIP it names.
    const check = async (id, url) => {
        const found = await (await request(url)).json(), { download } = found;
        if (found.id !== id) throw Error(`${url} describes ${found.id} instead of ${id}`);
        const size = Number((await request(download, { method: "HEAD" })).headers.get("content-length"));
        if (!size) throw Error(`Empty file ${download}`);
        return { id, version: found.version, download, size };
    };
    const result = [];
    for (const map of maps) {
        const found = await check(map.id, map.manifest);
        if (found.download !== map.download) throw Error(`${map.manifest} links to ${found.download}`);
        result.push(found);
    }
    if (new Set(result.map(map => map.version)).size > 1) throw Error("The maps come from different Wiki builds");
    const link = url => stage === "--attached" ? url.replace("/latest/download/", `/download/${tag}/`) : url;
    if (stage) {
        const found = await check(id, link(manifest.manifest));
        if (found.version !== version) throw Error(`Found version ${found.version} instead of ${version}`);
        if (found.download !== manifest.download) throw Error(`The manifest links to ${found.download}`);
        result.push(found);
    }
    return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const [tag, stage] = process.argv.slice(2);
    if (!tag || ![undefined, "--attached", "--latest"].includes(stage)) throw Error("Usage: check-release.mjs <tag> [--attached | --latest]");
    const read = file => JSON.parse(readFileSync(new URL("../" + file, import.meta.url), "utf8"));
    const maps = mapNames.map(name => read(`map-module/${name}.json`));
    for (const { id, version, download, size } of await checkRelease(read("module.json"), maps, tag, stage))
        console.log(`${id} ${version}: ${download}, ${size} bytes`);
}
