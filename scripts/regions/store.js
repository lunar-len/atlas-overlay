import { MODULE_ID } from "../constants.js";

const FLAG_KEY = "regions";

/**
 * The only place that knows where regions are kept: the scene flag `regions`,
 * which every client receives. Another place, for example one that players do not
 * receive, has to be added here and nowhere else.
 */
export class RegionStore {
    constructor(marker) { this.marker = marker; }

    read() { return foundry.utils.deepClone(this.marker.scene.getFlag(MODULE_ID, FLAG_KEY) ?? []); }

    // Each resolves to true once the change is saved, and to false otherwise.
    create(record) { return this.marker.commitRecord(FLAG_KEY, record.id, record, "create"); }
    update(id, patch) { return this.marker.commitRecord(FLAG_KEY, id, patch); }
    delete(id) { return this.marker.commitRecord(FLAG_KEY, id, null, "delete"); }

    /** Call `onChange` when any client has changed the regions of this scene. */
    watch(onChange) {
        this.marker.mapMarkers.addFoundryHook("updateScene", (scene, changes) => {
            if (scene.id !== this.marker.scene.id) return;
            if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`)) onChange();
        });
    }
}
