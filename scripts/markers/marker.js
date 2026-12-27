import { MODULE_ID, SHOWN, STORED } from "../constants.js";
import { RecordStore } from "../store.js";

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

    reportFailedWrite(flag, error) {
        console.error(`[${MODULE_ID}] Failed to update ${flag}`, error);
        ui.notifications.error(game.i18n.localize(error.notification ?? "ATLAS.notification.saveFailed"));
        if (this.mapMarkers) this.loadFromScene();
    }

    // Nobody should create an object and see nothing.
    async reportCreated() {
        if (!this.mapMarkers) return;
        if (this.mapMarkers.isFar) ui.notifications.info(game.i18n.localize("ATLAS.notification.zoomIn"));
        if (!this.shown) await this.setShown(true);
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

    // ── Kind of object ────────────────────────────────────────────────
    /** A key of SHOWN and STORED. Null for tokens, notes and everything else that Atlas does not save. */
    get kind() { return null; }
    /** Reads and saves the objects. Null without a kind. */
    get store() { return this._store ??= this.kind in STORED ? new RecordStore(this, this.kind) : null; }
    /** How many hidden objects of this scene the GM cannot read, because the key is missing. */
    get lockedCount() { return this.store?.lockedCount ?? 0; }

    // On and off, for this user only and kept in the browser.
    get shown() { return !this.kind || game.settings.get(MODULE_ID, SHOWN[this.kind]) !== false; }
    setShown(shown) { return game.settings.set(MODULE_ID, SHOWN[this.kind], shown); }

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
