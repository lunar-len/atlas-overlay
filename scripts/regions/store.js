import { MODULE_ID } from "../constants.js";
import { KeyError, vault } from "../secrets.js";

const OPEN = "regions", SEALED = "hiddenRegions";

/**
 * The only place that knows where regions are kept. Both are flags of the scene,
 * which every client receives:
 *
 *   regions        { <id>: <record> }
 *   hiddenRegions  { <id>: <text> }, the whole record encrypted with the key of the world
 *
 * Objects with the ids as keys, not arrays: Foundry merges the changes of several
 * GMs, while an array is always replaced as a whole. A sealed record is replaced as
 * a whole too, so when two GMs change one hidden region at once, the last one wins.
 *
 * Outside of this class a record has the field `hidden`, which is never saved.
 */
export class RegionStore {
    constructor(marker) {
        this.marker = marker;
        // Kept, because a write goes on when the map is closed meanwhile.
        this.scene = marker.scene;
        this.locked = 0;
    }

    _flag(key) { return this.scene.getFlag(MODULE_ID, key) ?? {}; }
    _reload() { if (this.marker.mapMarkers) this.marker.loadFromScene(); }

    /** All records that this user may see. `locked` counts hidden ones that this GM has no key for. */
    read() {
        const sealed = this._flag(SEALED), records = [];
        for (const [id, record] of Object.entries(foundry.utils.deepClone(this._flag(OPEN))))
            // What is hidden stays hidden, even if a late change left a part of it here.
            if (!(id in sealed)) records.push({ ...record, id, hidden: false });
        this.locked = 0;
        if (game.user.isGM) for (const [id, text] of Object.entries(sealed)) {
            const record = vault.open(text);
            if (record) records.push({ ...record, id, hidden: true });
            else this.locked++;
        }
        this._findKey(sealed);
        this._removeRemains();
        return records;
    }

    // Read the keys when the first hidden region appears, and again when another GM
    // may have made one a moment ago. Once per record. Players never get here.
    _findKey(sealed) {
        const unknown = Object.values(sealed).filter(text => !this._tried?.has(text));
        if (!this.locked || !unknown.length) return;
        this._tried = new Set(Object.values(sealed));
        (vault.loaded ? vault.reload() : vault.load()).then(() => this._reload());
    }

    // A GM saved a field while another one hid the region. Players have received
    // it by now, but nobody who joins later should. One GM is enough for that, but
    // one who has this scene open: the others do not get here.
    _removeRemains() {
        const remains = () => Object.keys(this._flag(OPEN)).filter(id => id in this._flag(SEALED));
        if (this._cleaning || !game.user.isGM || !remains().length) return;
        if (!game.users.getDesignatedUser(user => user.isGM && user.active && user.viewedScene === this.scene.id)?.isSelf) return;
        // In the queue, so that it never deletes a region that is just being shown again.
        this._cleaning = this._queue(async () => {
            const ids = remains();
            try { if (ids.length) await this._save({ [OPEN]: Object.fromEntries(ids.map(id => [id, deletion()])) }); }
            catch (error) { console.warn(`[${MODULE_ID}] A hidden region is still in the open data of the scene`, error); }
        }).finally(() => { this._cleaning = null; });
    }

    _save(flags) { return this.scene.update({ flags: { [MODULE_ID]: flags } }); }

    // Each resolves to true once the change is saved, and to false otherwise.
    create({ id, hidden, ...record }) {
        return this._queue(async () => {
            // Without a key nothing is saved, least of all in the open.
            if (hidden) await vault.ready();
            if (id in this._flag(OPEN) || id in this._flag(SEALED)) return false;
            await this._save(hidden ? { [SEALED]: { [id]: vault.seal(record) } } : { [OPEN]: { [id]: record } });
            this.marker.reportCreated();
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
            if (!hide && !was.hidden) await this._save({ [OPEN]: { [id]: patch } });
            else {
                // One update moves the record, so it is never in both places or in none.
                const record = { ...was.record, ...patch };
                await this._save(hide ? { [SEALED]: { [id]: vault.seal(record) }, ...id in this._flag(OPEN) && { [OPEN]: { [id]: deletion() } } }
                    : { [OPEN]: { [id]: record }, [SEALED]: { [id]: deletion() } });
            }
            return true;
        });
    }

    delete(id) {
        return this._queue(async () => {
            if (!this._find(id)) return false;
            await this._save(Object.fromEntries([OPEN, SEALED].filter(key => id in this._flag(key)).map(key => [key, { [id]: deletion() }])));
            return true;
        });
    }

    // Look where the record is now, not where it was when a window opened.
    _find(id) {
        const text = this._flag(SEALED)[id], record = text ? vault.open(text) : this._flag(OPEN)[id];
        if (record) return { record: foundry.utils.deepClone(record), hidden: !!text };
        // A record without a key stays as it is. Everything else is gone.
        if (text) throw new KeyError("keyMissing", "No key for this region");
        ui.notifications.warn(game.i18n.localize("ATLAS.notification.removed"));
        return null;
    }

    // One change after the other: a sealed record is read, changed and replaced.
    _queue(write) {
        const run = async () => {
            if (!this.marker.mapMarkers || !game.user.isGM) return false;
            try { return await write(); }
            catch (error) {
                this.marker.reportFailedWrite(OPEN, error);
                return false;
            }
        };
        return this._last = (this._last ?? Promise.resolve()).then(run);
    }

    /** Call `onChange` when any client has changed the regions of this scene. */
    watch(onChange) {
        this.marker.mapMarkers.addFoundryHook("updateScene", (scene, changes) => {
            if (scene.id !== this.scene.id) return;
            if ([OPEN, SEALED].some(key => foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${key}`))) onChange();
        });
    }
}

const deletion = () => new foundry.data.operators.ForcedDeletion();
