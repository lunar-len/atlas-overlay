import { MODULE_ID } from "../constants.js";

// Labels follow the same rule as the names on the map itself: one that does not
// fit stays hidden until there is room for it. Upper layers are placed first, so
// scene labels win over map names.
export const LABEL_PLACEMENT = { "text-allow-overlap": false, "text-ignore-placement": false };

// Prefer the usual place under the icon, then try the other sides.
export function labelAround(offset) {
    return { ...LABEL_PLACEMENT, "text-variable-anchor-offset": [
        "top", [0, offset], "bottom", [0, -offset], "left", [offset, 0], "right", [-offset, 0]] };
}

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
            if (operation === "create") this.reportCreated();
            return true;
        };
        this._write = (this._write ?? Promise.resolve()).then(commit).catch(error => {
            this.reportFailedWrite(flag, error);
            return false;
        });
        return this._write;
    }

    reportFailedWrite(flag, error) {
        console.error(`[${MODULE_ID}] Failed to update ${flag}`, error);
        ui.notifications.error(game.i18n.localize(error.notification ?? "ATLAS.notification.saveFailed"));
        if (this.mapMarkers) this.loadFromScene();
    }

    // A new object is hidden when the map is zoomed far out.
    reportCreated() {
        if (this.mapMarkers?.isFar) ui.notifications.info(game.i18n.localize("ATLAS.notification.zoomIn"));
    }

    destroy() {
        this.mapMarkers = null;
    }

    // ── Getters ──────────────────────────────────────────────────────
    get map() { return this.mapMarkers.map; }
    get scene() { return this.mapMarkers.scene; }
    get sourceIDs() { return []; }
    get layerIDs() { return []; }
    // Layers with objects of the scene. They are hidden when zoomed far out.
    get sceneLayerIDs() { return this.layerIDs; }
    // False when the user has switched these objects off.
    get shown() { return true; }

    sceneToLngLat(...args) { return this.mapMarkers.sceneToLngLat(...args); }
    lngLatToScene(...args) { return this.mapMarkers.lngLatToScene(...args); }

    // Managers stay open while the camera moves, so when one covers the middle
    // of the map, center the target in the larger free area beside it.
    panBeside(dialog, [lng, lat]) {
        const view = this.map.getContainer().getBoundingClientRect();
        const box = dialog.element.getBoundingClientRect();
        const x = (view.left + view.right) / 2, y = (view.top + view.bottom) / 2;
        const left = box.left - view.left, right = view.right - box.right;
        const covered = box.left < x && box.right > x && box.top < y && box.bottom > y;
        const target = right >= left ? view.right - right / 2 : view.left + left / 2;
        const shift = covered && Math.max(left, right) > 100 ? target - x : 0;
        // MapLibre ignores flyTo's offset on the globe, so move the center itself.
        const far = this.mapMarkers.isFar;
        const zoom = far ? 3 : this.map.getZoom(), turns = shift / (512 * 2 ** zoom);
        const flat = this.mapMarkers.is2D || zoom >= 5;
        // The globe curves away at the edge. Stay clear of the horizon.
        const angle = flat ? turns * 360 :
            Math.asin(Math.max(-0.7, Math.min(0.7, turns * 2 * Math.PI))) * 180 / Math.PI;
        this.map.flyTo({ center: [lng - angle, lat], duration: 800, ...(far && { zoom }) });
    }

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
