// The icons of tokens and notes. Foundry uses SVG files for them by default.
import test from "node:test";
import assert from "node:assert/strict";
import { open, report, settle } from "./page.js";

const ALWAYS = CONST.TOKEN_DISPLAY_MODES.ALWAYS;
const pin = more => ({ id: "n", label: "Camp", x: 0, y: 0, texture: { src: "icons/svg/book.svg" }, entry: null, ...more });
const token = more => ({ id: "t", name: "Guard", x: 0, y: 0, texture: { src: "icons/svg/mystery-man.svg" }, displayName: ALWAYS, ...more });
const drawn = (page, id) => page.map.images.get(id)?.picture;
const size = (page, id) => page.map.images.get(id)?.width;
// The console of the browser, without printing it.
const warnings = t => { const { mock } = t.mock.method(console, "warn", () => {}); return () => mock.calls.map(({ arguments: [text] }) => text); };

test("notes and tokens with an SVG picture have an icon", async () => {
    // No loadImage() here: that of MapLibre refuses SVG.
    const page = open({ notes: [pin()], tokens: [token({ width: 2 })] });
    await settle();
    assert.deepEqual([drawn(page, "note-img-n").url, size(page, "note-img-n")], ["icons/svg/book.svg", 64]);
    assert.deepEqual([drawn(page, "token-img-t").url, size(page, "token-img-t")], ["icons/svg/mystery-man.svg", 128]);
    for (const [source, id] of [["note-scalable-source", "note-img-n"], ["token-scalable-source", "token-img-t"]])
        assert.deepEqual(page.drawn(source).map(({ properties }) => properties.imageID), [id]);
});

test("another picture or size replaces the icon", async () => {
    const guard = token(), page = open({ tokens: [guard] });
    await settle();
    guard.texture = { src: "tokens/knight.webp" };
    report("updateToken", guard, { texture: { src: "tokens/knight.webp" } });
    await settle();
    assert.equal(drawn(page, "token-img-t").url, "tokens/knight.webp");
    guard.width = 3;
    report("updateToken", guard, { width: 3 });
    await settle();
    assert.deepEqual([drawn(page, "token-img-t").url, size(page, "token-img-t")], ["tokens/knight.webp", 192]);
});

test("only SVG icons, white in Foundry, get a dark edge that stays inside the image", async () => {
    const sources = { "icons/svg/book.svg": true, "https://example.com/A.SVG?v=2": true, "data:image/svg+xml;base64,AA": true,
        "tokens/knight.webp": false, "maps/x.svg.png": false };
    const page = open({ notes: Object.keys(sources).map(src => pin({ id: src, texture: { src } })) });
    await settle();
    for (const [src, outlined] of Object.entries(sources)) {
        const edge = outlined ? 4 : 0;
        assert.deepEqual(drawn(page, "note-img-" + src), { url: src, x: edge, y: edge, width: 64 - 2 * edge, height: 64 - 2 * edge, outlined }, src);
    }
});

test("a slow picture never replaces a newer one", async () => {
    const camp = pin({ texture: { src: "slow.svg" } }), waiting = [], { Image } = globalThis;
    globalThis.Image = class { set src(url) { this.url = url; waiting.push(this); } };
    try {
        const page = open({ notes: [camp] });
        camp.texture = { src: "new.svg" };
        report("updateNote", camp, { texture: { src: "new.svg" } });
        assert.deepEqual(waiting.map(({ url }) => url), ["slow.svg", "new.svg"]);
        for (const picture of waiting.reverse()) { picture.onload(); await settle(); }
        assert.equal(drawn(page, "note-img-n").url, "new.svg");
    } finally { globalThis.Image = Image; }
});

test("without its picture an object keeps its name on the map", async t => {
    const warned = warnings(t), page = open({ notes: [pin({ texture: { src: "missing.svg" } }), pin({ id: "empty", texture: { src: null } })] });
    await settle();
    assert.deepEqual(page.drawn("note-scalable-label-source").map(({ properties }) => properties.id), ["n", "empty"]);
    assert.equal(page.map.images.has("note-img-n"), false);
    assert.deepEqual(warned(), ["[atlas-overlay] Failed to load the icon of a note: missing.svg"]);
});

test("a picture that arrives after the scene was closed or the note deleted is ignored", async t => {
    // The second map closes the first one.
    const warned = warnings(t), camp = pin(), closed = open({ notes: [pin()] }), page = open({ notes: [camp] });
    assert.equal(closed.mm.markers.every(marker => !marker.mapMarkers), true);
    report("deleteNote", camp);
    await settle();
    for (const { map } of [closed, page]) assert.equal(map.images.has("note-img-n"), false);
    assert.deepEqual(warned(), []);
});
