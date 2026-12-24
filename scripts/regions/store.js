import { MODULE_ID } from "../constants.js";

const FLAG_KEY = "regions";

/**
 * The only place that knows where regions are kept: the scene flag `regions`,
 * which every client receives. Another place, for example one that players cannot
 * read, has to be added here and nowhere else.
 *
 * The flag is an object with the ids as keys, not an array. Foundry then merges
 * changes of several GMs, while an array is always replaced as a whole.
 */
export class RegionStore {
    constructor(marker) { this.marker = marker; }

    get _saved() { return this.marker.scene.getFlag(MODULE_ID, FLAG_KEY) ?? {}; }

    read() { return Object.entries(foundry.utils.deepClone(this._saved)).map(([id, record]) => ({ ...record, id })); }

    // Each resolves to true once the change is saved, and to false otherwise.
    create({ id, ...record }) { return this._write(id, record, false); }
    update(id, patch) { return this._write(id, patch, true); }
    delete(id) { return this._write(id, new foundry.data.operators.ForcedDeletion(), true); }

    async _write(id, value, exists) {
        const { marker } = this;
        if (!marker.mapMarkers || !game.user.isGM) return false;
        // A change of a deleted region would leave a part of it behind.
        if (id in this._saved !== exists) {
            if (exists) ui.notifications.warn(game.i18n.localize("ATLAS.notification.removed"));
            return false;
        }
        try {
            await marker.scene.update({ flags: { [MODULE_ID]: { [FLAG_KEY]: { [id]: value } } } });
        } catch (error) {
            marker.reportFailedWrite(FLAG_KEY, error);
            return false;
        }
        if (!exists) marker.reportCreated();
        return true;
    }

    /** Call `onChange` when any client has changed the regions of this scene. */
    watch(onChange) {
        this.marker.mapMarkers.addFoundryHook("updateScene", (scene, changes) => {
            if (scene.id !== this.marker.scene.id) return;
            if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`)) onChange();
        });
    }
}
