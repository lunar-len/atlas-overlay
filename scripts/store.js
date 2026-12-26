import { MODULE_ID, STORED } from "./constants.js";
import { KeyError, vault } from "./secrets.js";

/**
 * The only place that knows where regions, markers and paths are kept. Each kind has
 * two flags of the scene, which every client receives:
 *
 *   regions                  { <id>: <record> }
 *   custom-markers, paths    [<record with its id>, …]
 *   hiddenRegions, hiddenMarkers, hiddenPaths
 *                            { <id>: <text> }, the whole record encrypted with the key of the world
 *
 * In objects with the ids as keys Foundry merges the changes of several GMs. The
 * arrays are older and always replaced as a whole, so of two changes to markers at
 * the same moment only the last one stays. A sealed record is replaced as a whole too.
 *
 * Outside of this class a record has the field `hidden`, which is never saved.
 */
export class RecordStore {
    constructor(marker, kind) {
        Object.assign(this, STORED[kind]);
        this.marker = marker;
        // Kept, because a write goes on when the map is closed meanwhile.
        this.scene = marker.scene;
        this.locked = 0;
    }

    _flag(key) { return this.scene.getFlag(MODULE_ID, key) ?? {}; }
    _reload() { if (this.marker.mapMarkers) this.marker.loadFromScene(); }

    /** How many hidden records of this scene the GM cannot read, because the key is missing. */
    get lockedCount() { return vault.loaded ? this.locked : 0; }

    // ── The open records, in either form ──────────────────────────────
    _records() {
        const flag = foundry.utils.deepClone(this.scene.getFlag(MODULE_ID, this.open) ?? (this.list ? [] : {}));
        return this.list ? flag : Object.entries(flag).map(([id, record]) => ({ ...record, id }));
    }
    _isOpen(id) { return this._records().some(record => record.id === id); }

    // What to save as `open`, to add a record or some fields of one, and to remove some.
    _with(id, fields) {
        if (!this.list) return { [id]: fields };
        const records = this._records(), record = records.find(record => record.id === id);
        if (record) Object.assign(record, fields);
        else records.push({ ...fields, id });
        return records;
    }
    _without(ids) {
        return this.list ? this._records().filter(record => !ids.includes(record.id))
            : Object.fromEntries(ids.map(id => [id, deletion()]));
    }

    // ── Reading ───────────────────────────────────────────────────────
    /** All records that this user may see. */
    read() {
        const sealed = this._flag(this.sealed);
        // What is hidden stays hidden, even if a late change left a part of it here.
        const records = this._records().filter(({ id }) => !(id in sealed)).map(record => ({ ...record, hidden: false }));
        this.locked = 0;
        if (game.user.isGM) for (const [id, text] of Object.entries(sealed)) {
            const record = vault.open(text);
            if (record) records.push({ ...record, id, hidden: true });
            else this.locked++;
        }
        this._findKey(sealed);
        this._removeRemains();
        return this._inOrder(records);
    }

    // Hiding moves a record to another place. In an open list the next click would
    // then hit another row, and could show players something else.
    _inOrder(records) {
        const last = this._order ?? new Map(), place = ({ id }) => last.get(id) ?? last.size;
        records.sort((a, b) => place(a) - place(b));
        this._order = new Map(records.map(({ id }, i) => [id, i]));
        return records;
    }

    // Read the keys when the first hidden record appears, and again when another GM
    // may have made one a moment ago. Once per record. Players never get here.
    _findKey(sealed) {
        const unknown = Object.values(sealed).filter(text => !this._tried?.has(text));
        if (!this.locked || !unknown.length) return;
        this._tried = new Set(Object.values(sealed));
        (vault.loaded ? vault.reload() : vault.load()).then(() => this._reload());
    }

    // A GM saved a change while another one hid the record. Players have received
    // it by now, but nobody who joins later should. One GM is enough for that, but
    // one who has this scene open: the others do not get here.
    _removeRemains() {
        const remains = () => this._records().map(({ id }) => id).filter(id => id in this._flag(this.sealed));
        if (this._cleaning || !game.user.isGM || !remains().length) return;
        if (!game.users.getDesignatedUser(user => user.isGM && user.active && user.viewedScene === this.scene.id)?.isSelf) return;
        // In the queue, so that it never deletes a record that is just being shown again.
        this._cleaning = this._queue(async () => {
            const ids = remains();
            try { if (ids.length) await this._save({ [this.open]: this._without(ids) }); }
            catch (error) { console.warn(`[${MODULE_ID}] A hidden object is still in the open data of the scene`, error); }
        }).finally(() => { this._cleaning = null; });
    }

    // ── Writing ───────────────────────────────────────────────────────
    _save(flags) { return this.scene.update({ flags: { [MODULE_ID]: flags } }); }

    // Each resolves to true once the change is saved, and to false otherwise.
    create({ id, hidden, ...record }) {
        return this._queue(async () => {
            // Without a key nothing is saved, least of all in the open.
            if (hidden) await vault.ready();
            if (this._isOpen(id) || id in this._flag(this.sealed)) return false;
            await this._save(hidden ? { [this.sealed]: { [id]: vault.seal(record) } } : { [this.open]: this._with(id, record) });
            await this.marker.reportCreated();
            return true;
        });
    }

    update(id, { hidden, ...patch }) {
        return this._queue(async () => {
            // Get the key first. After this the record is read and sent without a pause.
            if (hidden) await vault.ready();
            const was = this._find(id);
            if (!was) return false;
            const hide = hidden ?? was.hidden;
            // Only here can Foundry merge the fields.
            if (!hide && !was.hidden) await this._save({ [this.open]: this._with(id, patch) });
            else {
                // One update moves the record, so it is never in both places or in none.
                const record = { ...was.record, ...patch };
                await this._save(hide ? { [this.sealed]: { [id]: vault.seal(record) }, ...this._isOpen(id) && { [this.open]: this._without([id]) } }
                    : { [this.open]: this._with(id, record), [this.sealed]: { [id]: deletion() } });
            }
            return true;
        });
    }

    delete(id) {
        return this._queue(async () => {
            if (!this._find(id)) return false;
            await this._save({ ...this._isOpen(id) && { [this.open]: this._without([id]) }, ...id in this._flag(this.sealed) && { [this.sealed]: { [id]: deletion() } } });
            return true;
        });
    }

    // Look where the record is now, not where it was when a window opened.
    _find(id) {
        const text = this._flag(this.sealed)[id], found = text ? vault.open(text) : this._records().find(record => record.id === id);
        if (found) {
            const { id: _id, ...record } = found;
            return { record, hidden: !!text };
        }
        // A record without a key stays as it is. Everything else is gone.
        if (text) throw new KeyError("keyMissing", "No key for this record");
        ui.notifications.warn(game.i18n.localize("ATLAS.notification.removed"));
        return null;
    }

    // One change after the other: arrays and sealed records are read, changed and replaced.
    _queue(write) {
        const run = async () => {
            if (!this.marker.mapMarkers || !game.user.isGM) return false;
            try { return await write(); }
            catch (error) {
                this.marker.reportFailedWrite(this.open, error);
                return false;
            }
        };
        return this._last = (this._last ?? Promise.resolve()).then(run);
    }

    /** Call `onChange` when any client has changed the records of this scene. */
    watch(onChange) {
        this.marker.mapMarkers.addFoundryHook("updateScene", (scene, changes) => {
            if (scene.id !== this.scene.id) return;
            if ([this.open, this.sealed].some(key => foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${key}`))) onChange();
        });
    }
}

const deletion = () => new foundry.data.operators.ForcedDeletion();
