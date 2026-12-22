import { MODULE_ID } from "../constants.js";

export class Marker {
    constructor(mapMarkers) {
        this.mapMarkers = mapMarkers;
        this.reset();
    }

    reset() {}

    // Array flags are replaced as a whole. Serialize local writes and re-read
    // the flag at commit time, including after dialogs and async icon loads.
    commitRecord(flag, id, patch, operation = "edit") {
        const commit = async () => {
            if (!this.mapMarkers || !game.user.isGM) return false;
            const scene = this.scene;
            const records = foundry.utils.deepClone(scene.getFlag(MODULE_ID, flag) ?? []);
            const index = records.findIndex(record => record.id === id);
            if (operation === "create") {
                if (index >= 0) return false;
                records.push(patch);
            } else if (index < 0) {
                ui.notifications.warn(game.i18n.localize("ATLAS.notification.removed"));
                return false;
            } else if (operation === "delete") {
                records.splice(index, 1);
            } else {
                Object.assign(records[index], patch);
            }
            await scene.setFlag(MODULE_ID, flag, records);
            return true;
        };
        this._write = (this._write ?? Promise.resolve()).then(commit).catch(error => {
            console.error(`[${MODULE_ID}] Failed to update ${flag}`, error);
            ui.notifications.error(game.i18n.localize("ATLAS.notification.saveFailed"));
            if (this.mapMarkers) this.loadFromScene();
            return false;
        });
        return this._write;
    }

    destroy() {
        this.mapMarkers = null;
    }

    // ── Getters ──────────────────────────────────────────────────────
    get map() { return this.mapMarkers.map; }
    get scene() { return this.mapMarkers.scene; }
    get sourceIDs() { return []; }
    get layerIDs() { return []; }

    sceneToLngLat(...args) { return this.mapMarkers.sceneToLngLat(...args); }
    lngLatToScene(...args) { return this.mapMarkers.lngLatToScene(...args); }

    // ── Lifecycle hooks ───────────────────────────────────────────────
    addFoundryHooks() {}
    addMapListeners() {}

    // ── Click consumption (for draw-mode markers) ─────────────────────
    consumesClicks() { return false; }
    onConsumedClick(event) {}

    // ── Event handlers ────────────────────────────────────────────────
    onMouseMove(event, markerFeatures) {}
    onLeaveMap(event) {}
    onClick(event, properties) {}
    onGrab(event, properties) {}
    onRelease(event, properties) {}

    /**
     * Called on right-click. Return true if the event was handled
     * (prevents lower-priority markers from handling it).
     * @param {MapMouseEvent} event
     * @param {Object.<string, GeoJSONFeature[]>} features  grouped by layer ID
     */
    onContextMenu(event, features) { return false; }
}
