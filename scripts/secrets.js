import { hash, secretbox } from "../lib/tweetnacl/tweetnacl-bundle.js";
import { MODULE_ID } from "./constants.js";

// Scene flags with sealed records, { <id of the record>: <text> }.
export const SEALED_FLAGS = ["hiddenRegions"];

const encode = bytes => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
const decode = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));
// Part of the hash of a key. It finds the key for a record and mistakes in a pasted key.
const nameOf = key => encode(hash(key).slice(0, 9)).replace(/\+/g, "-").replace(/\//g, "_");

/** Something went wrong with the key. `notification` is the text for the GM. */
export class KeyError extends Error {
    constructor(notification, message, cause) {
        super(message, { cause });
        this.notification = "ATLAS.notification." + notification;
    }
}

/**
 * Keeps data of the GM secret. Foundry sends every flag, setting and document to
 * all players, so secret records are encrypted there. The key of the world is in
 * `worlds/<world>/atlas-overlay/key-<random name>.json`. The folder is private:
 * only GMs can list it. A file is served to everyone who knows its address, which
 * is why the name is random.
 *
 * A sealed record is the text `v1.<name of the key>.<base64 of nonce and data>`.
 * It opens in every scene and world that has the key.
 */
export class Vault {
    keys = new Map();
    loaded = false;

    /** Read the keys and close their folder, once per session. Only GMs have any. Wait for it before you use `state` or `exportKey()`. */
    load() { return this._loading ??= this._read(); }

    /** The key for new records: the oldest one, so that all GMs use the same. */
    get current() {
        return [...this.keys.values()].sort((a, b) => a.created - b.created || (a.name < b.name ? -1 : 1))[0] ?? null;
    }

    /**
     * "ready"    there is a key
     * "none"     nothing was hidden in this world yet, the first use makes a key
     * "missing"  this world has hidden records, but this GM has no key
     */
    get state() {
        if (this.keys.size) return "ready";
        const sealed = game.scenes.contents.some(scene => SEALED_FLAGS.some(flag => Object.keys(scene.getFlag(MODULE_ID, flag) ?? {}).length));
        return sealed ? "missing" : "none";
    }

    /** Resolves when records can be sealed. Makes a key if the world never had one. */
    async ready() {
        await this.load();
        if (this.state === "missing") await this.reload();
        if (this.state === "missing") throw new KeyError("keyMissing", "The world has a key that this GM does not have");
        if (this.state === "none") await this.createKey();
    }

    /** Look for keys again, for example one that another GM has just made. */
    reload() { return this._loading = this._read(); }

    seal(record) {
        const { name, key } = this.current, nonce = crypto.getRandomValues(new Uint8Array(secretbox.nonceLength));
        // Spaces round the size up, so that it tells less about the content.
        const text = new TextEncoder().encode(JSON.stringify(record)), data = new Uint8Array(Math.ceil(text.length / 256) * 256).fill(32);
        data.set(text);
        const box = secretbox(data, nonce, key), all = new Uint8Array(nonce.length + box.length);
        all.set(nonce);
        all.set(box, nonce.length);
        return `v1.${name}.${encode(all)}`;
    }

    /** The record, or null without its key or if the text is damaged. */
    open(text) {
        const [version, name, data] = String(text).split("."), key = this.keys.get(name)?.key;
        if (version !== "v1" || !key || !data) return null;
        try {
            const all = decode(data), opened = secretbox.open(all.slice(secretbox.nonceLength), all.slice(0, secretbox.nonceLength), key);
            return opened ? JSON.parse(new TextDecoder().decode(opened)) : null;
        } catch { return null; }
    }

    // ── For the settings ──────────────────────────────────────────────
    /**
     * The key as a text to copy, or null if there is none. Whoever has it can read everything hidden.
     * A world that received scenes from others has several keys. The text holds them all.
     */
    exportKey() {
        return [...this.keys.values()].map(({ name, key }) => `atlas-key.${name}.${encode(key)}`).join(" ") || null;
    }

    /** Add a copied text, for a scene from another world or a GM on another host. False if a part of it is not a key. */
    async importKey(text) {
        const entries = String(text).trim().split(/\s+/).map(part => parseKey(part.match(/^atlas-key\.([^.]+)\.([^.]+)$/)));
        if (entries.includes(null)) return false;
        await this.load();
        for (const entry of entries) {
            if (this.keys.has(entry.name)) continue;
            try { await this._store(entry); }
            catch (error) {
                // The world folder is out of reach. Then the key lives in this browser.
                console.warn(`[${MODULE_ID}] The key stays in this browser`, error);
                const all = game.settings.get(MODULE_ID, "browserKeys");
                await game.settings.set(MODULE_ID, "browserKeys", { ...all, [game.world.id]: [...all[game.world.id] ?? [], toFile(entry)] });
            }
            this.keys.set(entry.name, entry);
        }
        this._changed();
        return true;
    }

    /**
     * Make a key. `ready()` does it when the world has none. If the old one is lost,
     * the GM can ask for a new one, and what was hidden before stays closed.
     */
    createKey() { return this._creating ??= this._create().finally(() => { this._creating = null; }); }

    async _create() {
        try {
            const files = picker(), folder = keyFolder();
            // Fails if the folder exists.
            await files.createDirectory("data", folder).catch(() => {});
            await files.configurePath("data", folder, { private: true });
            // Another GM may have been faster.
            await this.reload();
            if (!this.keys.size) {
                const key = crypto.getRandomValues(new Uint8Array(secretbox.keyLength)), entry = { name: nameOf(key), key, created: Date.now() };
                await this._store(entry);
                this.keys.set(entry.name, entry);
            }
        } catch (error) { throw new KeyError("keyFailed", "No key could be saved", error); }
        this._changed();
    }

    // Never rely on a key that could not be read back from the disk.
    async _store(entry) {
        const files = picker(), folder = keyFolder();
        await files.createDirectory("data", folder).catch(() => {});
        await files.configurePath("data", folder, { private: true });
        if ((await files.browse("data", folder)).private !== true) throw Error("The folder is not private");
        const file = new File([JSON.stringify(toFile(entry))], `key-${foundry.utils.randomID(32)}.json`, { type: "application/json" });
        const { path } = await files.upload("data", folder, file, {}, { notify: false }) || {};
        if (!path || (await readKey(path))?.name !== entry.name) throw Error("The key was not saved");
    }

    async _read() {
        if (!game.user.isGM) return;
        const found = [...game.settings.get(MODULE_ID, "browserKeys")?.[game.world.id] ?? []].map(fromFile);
        try {
            const files = picker(), folder = keyFolder(), listing = await files.browse("data", folder);
            const paths = listing.files.filter(path => /\/key-\w+\.json$/.test(path));
            found.push(...await Promise.all(paths.map(readKey)));
            // A world that was moved to another server loses the mark.
            if (paths.length && !listing.private) await files.configurePath("data", folder, { private: true });
        } catch (error) {
            // Usually there is no folder, because nothing was ever hidden here.
            console.debug(`[${MODULE_ID}] The world folder has no keys or cannot be made private: ${error.message}`);
        }
        for (const entry of found) if (entry) this.keys.set(entry.name, entry);
        this.loaded = true;
    }

    _changed() { game.modules.get(MODULE_ID)?.mapMarkers?.regions?.loadFromScene(); }
}

export const vault = new Vault();

const picker = () => foundry.applications.apps.FilePicker.implementation;
const keyFolder = () => `worlds/${game.world.id}/atlas-overlay`;
const toFile = ({ name, key, created }) => ({ version: 1, name, key: encode(key), created });
const fromFile = data => data?.version === 1 ? parseKey([null, data.name, data.key], data.created) : null;

function parseKey(match, created = Date.now()) {
    try {
        const [, name, text] = match, key = decode(text);
        return key.length === secretbox.keyLength && nameOf(key) === name ? { name, key, created } : null;
    } catch { return null; }
}

async function readKey(path) {
    try {
        const response = await fetch(/^https?:/.test(path) ? path : foundry.utils.getRoute(path), { cache: "no-store" });
        return response.ok ? fromFile(await response.json()) : null;
    } catch { return null; }
}
