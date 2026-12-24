import { Marker, LABEL_PLACEMENT } from "./marker.js";
import { RegionStore } from "../regions/store.js";
import { cleanShape, isShape, moveShape, openLine, regionGeometry } from "../regions/geometry.js";
import { vault } from "../secrets.js";
import { safeColor } from "../utils.js";
import { MODULE_ID } from "../constants.js";

/** What a new region gets for every field that `create()` does not receive. */
export const REGION_DEFAULTS = Object.freeze({
    label: null, showLabel: true, color: "#8a5cc2", fillOpacity: 0.25,
    borderColor: "#4b2a7b", borderWidth: 2, borderStyle: "solid",
    textColor: "#ffffff", haloColor: "#000000", locked: false, journalId: null, hidden: false
});
export const MAX_BORDER_WIDTH = 12;
// As dark as a new region: a light blue would be lost on the sea.
const PREVIEW = { ...REGION_DEFAULTS, borderStyle: "dashed" };
const PLACE = ["shape", "lng", "lat", "radius", "points"];

const feature = (geometry, properties) => ({ type: "Feature", geometry, properties });
const number = (value, max, otherwise) => Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : otherwise;
const borderStyle = ({ borderColor, borderWidth, borderStyle }) => ({
    borderColor: safeColor(borderColor, REGION_DEFAULTS.borderColor), dashed: borderStyle === "dashed",
    borderWidth: number(borderWidth, MAX_BORDER_WIDTH, REGION_DEFAULTS.borderWidth)
});

/**
 * Circles and polygons on the map: data, drawing, live sync and hit test. It has
 * no windows and no drawing mode. Those use the methods below through
 * `mapMarkers.regions`.
 *
 * A record is a plain object. Smaller regions are drawn over larger ones, so that
 * each can be seen and clicked.
 *
 *   id            string, given by create()
 *   shape         "circle" or "polygon"
 *   lng, lat      circle: the center
 *   radius        circle: kilometers along the surface, up to MAX_RADIUS
 *   points        polygon: [[lng, lat], …], three or more, without repeating the first.
 *                 An edge takes the short way round, also across the 180th meridian
 *   label         string or null
 *   showLabel     boolean
 *   color         fill, "#rrggbb"
 *   fillOpacity   0 to 1
 *   borderColor   "#rrggbb"
 *   borderWidth   pixels, 0 to MAX_BORDER_WIDTH, 0 draws no border
 *   borderStyle   "solid" or "dashed"
 *   textColor, haloColor   label, "#rrggbb"
 *   locked        boolean: the GM cannot drag the region
 *   journalId     id of a journal entry or null
 *   hidden        boolean: only GMs with the key of the world can read the region.
 *                 Everyone else receives an encrypted text. See scripts/secrets.js
 *
 * When hiding fails, for example because this GM has no key, or when the shape would
 * lie beyond the edge of the map, create() and update() tell the GM why, save nothing
 * and resolve to false. After `await vault.load()`, `vault.state` in
 * scripts/secrets.js tells in advance whether hiding will work.
 */
export class RegionMarker extends Marker {
    constructor(mapMarkers) {
        super(mapMarkers);
        this.store = new RegionStore(this);
        this._createLayers();
    }

    reset() {
        this.data = [];
        this.dragging = { id: null };
        this.hovering = false;
    }

    // ── For windows and tools ─────────────────────────────────────────
    /** All records, the largest first, with every field filled in. Do not change them. */
    get all() { return this.data; }
    get(id) { return this.data.find(region => region.id === id) ?? null; }

    /**
     * Save a new region. Resolves to its id, or to false if nothing was saved.
     * The record needs `shape` and its geometry, the rest comes from REGION_DEFAULTS.
     */
    async create(record) {
        const region = { ...REGION_DEFAULTS, ...cleanShape(record), id: foundry.utils.randomID() };
        if (!isShape(region) || !this._isOnMap(region) || !(await this.store.create(region))) return false;
        // Nobody should draw a region and see nothing.
        if (this.mapMarkers && !this.shown) await this.setShown(true);
        return region.id;
    }

    /** Save some fields of a region. Pass only those that changed. */
    async update(id, patch) {
        const clean = cleanShape(patch), region = this.get(id), next = { ...region, ...clean };
        if (region && !isShape(next)) return false;
        // Everything but the place can change out there too: hiding must always work.
        if (region && PLACE.some(key => key in clean) && !this._isOnMap(next)) return false;
        return this.store.update(id, clean);
    }

    // The map ends before the poles. A region beyond could not be seen or clicked.
    _isOnMap(shape) {
        if (regionGeometry(shape)) return true;
        ui.notifications.warn(game.i18n.localize("ATLAS.notification.regionOutside"));
        return false;
    }

    /** How many hidden regions of this scene the GM cannot read, because the key is missing. */
    get lockedCount() { return vault.loaded ? this.store.locked : 0; }

    /** Delete a region without a question. */
    delete(id) { return this.store.delete(id); }

    /**
     * Show a shape that is not saved yet, or nothing with null. Any stage of
     * drawing works: a circle without a radius shows its center, a polygon with one
     * or two points shows them and the line between them.
     * `label` is free text, for example the radius. Style fields are optional.
     * @param {{shape: string, lng?: number, lat?: number, radius?: number, points?: number[][], label?: string} | null} draft
     */
    setPreview(draft) {
        const features = [];
        if (draft) {
            const style = { ...PREVIEW, ...draft }, shape = cleanShape(style);
            const corners = shape.shape === "circle" ? [[shape.lng, shape.lat]] : shape.points ?? [];
            if (isShape(shape)) features.push(...this._features({ ...shape, id: "preview", showLabel: true }));
            else if (shape.shape === "polygon" && corners.length > 1)
                features.push(feature(openLine(corners), { part: "border", ...borderStyle(style) }));
            for (const coordinates of corners) features.push(feature({ type: "Point", coordinates }, { part: "corner" }));
        }
        this.map?.getSource(this.previewSourceID)?.setData({ type: "FeatureCollection", features });
    }

    /** The topmost region in the `features` that `onContextMenu()` receives, or null. */
    regionAt(features) {
        for (const id of this.layerIDs) {
            const region = this.get(features[id]?.[0]?.properties.id);
            if (region) return region;
        }
        return null;
    }

    /** Where the label is, for example to move the camera there. Null if the map cannot show the region. */
    centerOf(region) { return regionGeometry(region)?.center ?? null; }

    // ── On and off, for this user only ────────────────────────────────
    get shown() { return game.settings.get(MODULE_ID, "showRegions") !== false; }
    setShown(shown) { return game.settings.set(MODULE_ID, "showRegions", shown); }

    // ── Source / Layer IDs ────────────────────────────────────────────
    get sourceID() { return "region-source"; }
    get previewSourceID() { return "region-preview-source"; }
    // The label comes first: it is on top and the part that can be dragged.
    get layerIDs() { return ["region-label-layer", "region-border-layer", "region-fill-layer"]; }
    get previewLayerIDs() { return ["region-preview-label-layer", "region-preview-corner-layer", "region-preview-border-layer", "region-preview-fill-layer"]; }

    _createLayers() {
        const empty = { type: "geojson", data: { type: "FeatureCollection", features: [] } };
        this.map.addSource(this.sourceID, empty);
        this.map.addSource(this.previewSourceID, empty);
        // Areas and borders stay under the names of the map.
        const names = this.map.getStyle().layers.find(layer => layer.type === "symbol" && layer.source === "golarion")?.id;
        const visibility = this.shown ? "visible" : "none";
        const [label, border, fill] = this.layerIDs, [previewLabel, previewCorner, previewBorder, previewFill] = this.previewLayerIDs;
        this._addLayers(this.sourceID, { fill, border, label }, visibility, names);
        this._addLayers(this.previewSourceID, { fill: previewFill, border: previewBorder, label: previewLabel, corner: previewCorner }, "visible");
    }

    _addLayers(source, ids, visibility, before) {
        const add = (part, layer, next) => ids[part] && this.map.addLayer({
            ...layer, id: ids[part], source, filter: ["==", ["get", "part"], part], layout: { ...layer.layout, visibility }
        }, next);
        add("fill", { type: "fill", paint: { "fill-color": ["get", "color"], "fill-opacity": ["get", "fillOpacity"] } }, before);
        add("border", {
            type: "line", layout: { "line-join": "round" },
            paint: {
                "line-color": ["get", "borderColor"], "line-width": ["get", "borderWidth"],
                "line-dasharray": ["case", ["get", "dashed"], ["literal", [3, 2]], ["literal", [1]]]
            }
        }, before);
        add("corner", { type: "circle", paint: { "circle-radius": 4, "circle-color": "#ffffff", "circle-stroke-color": PREVIEW.borderColor, "circle-stroke-width": 2 } });
        add("label", {
            type: "symbol",
            layout: { "text-field": ["get", "label"], "text-size": 14, "text-font": ["NotoSans-Medium"], ...LABEL_PLACEMENT },
            paint: { "text-color": ["get", "textColor"], "text-halo-color": ["get", "haloColor"], "text-halo-width": 2 }
        });
    }

    _features(region) {
        const geometry = regionGeometry(region);
        if (!geometry) return [];
        const { id } = region, features = [feature(geometry.fill, {
            id, part: "fill", color: safeColor(region.color, REGION_DEFAULTS.color), fillOpacity: number(region.fillOpacity, 1, REGION_DEFAULTS.fillOpacity)
        })];
        const border = borderStyle(region);
        if (border.borderWidth) features.push(feature(geometry.border, { id, part: "border", ...border }));
        // The GM has to see at once what the players do not.
        const label = [region.showLabel && region.label, region.hidden && game.i18n.localize("ATLAS.region.hidden")].filter(Boolean).join("\n");
        if (label) features.push(feature({ type: "Point", coordinates: geometry.center }, {
            id, part: "label", label,
            textColor: safeColor(region.textColor, REGION_DEFAULTS.textColor), haloColor: safeColor(region.haloColor, REGION_DEFAULTS.haloColor)
        }));
        return features;
    }

    _refreshFeatures() {
        this.map?.getSource(this.sourceID)?.setData({ type: "FeatureCollection", features: this.data.flatMap(region => this._features(region)) });
    }

    // ── Live sync ─────────────────────────────────────────────────────
    addFoundryHooks() {
        this.store.watch(() => this.loadFromScene());
    }

    loadFromScene() {
        // The size gives every client the same order. Damaged records are left out. One
        // beyond the edge of the map stays, so that the GM finds it in the list: two GMs
        // who move and shrink a region at once can still put it there.
        this.data = this.store.read().filter(isShape).map(record => ({ region: { ...REGION_DEFAULTS, ...record }, area: regionGeometry(record)?.area ?? 0 }))
            .sort((a, b) => b.area - a.area || (a.region.id < b.region.id ? -1 : 1)).map(({ region }) => region);
        // A drag goes on when someone else saves a region at the same time.
        const moving = this.dragging.shape && this.get(this.dragging.id);
        if (moving) Object.assign(moving, this.dragging.shape);
        this._refreshFeatures();
        // An open list or editor follows the change.
        for (const marker of this.mapMarkers.markers ?? []) marker.onRegionsChanged?.();
    }

    // ── Dragging by the label ─────────────────────────────────────────
    onMouseMove(event, features) {
        if (this.dragging.id) { this._onDrag(event); return; }
        const { id, part } = features[0]?.properties ?? {};
        const hovering = part === "label" && this._canDrag(this.get(id));
        if (hovering) this.map.getCanvas().style.cursor = "grab";
        else if (this.hovering) this.map.getCanvas().style.cursor = "";
        this.hovering = hovering;
    }

    onLeaveMap() {
        if (this.hovering && !this.dragging.id) this.map.getCanvas().style.cursor = "";
        this.hovering = false;
    }

    _canDrag(region) { return !!region && !region.locked && game.user.isGM && !this.mapMarkers.isDrawing; }

    /** A long press here is no ping: it starts a drag, or it would show players where a hidden region is. */
    blocksPing({ id, part }) {
        const region = this.get(id);
        return part === "label" && (this._canDrag(region) || !!region?.hidden);
    }

    onGrab(event, { id, part } = {}) {
        const region = this.get(id);
        if (part !== "label" || !this._canDrag(region)) return;
        const { lng, lat } = this.map.unproject(event.point);
        this.dragging = { id, start: event.point, from: [lng, lat], region: { ...region }, shape: null };
        this.map.dragPan.disable();
        this.map.getCanvas().style.cursor = "grabbing";
    }

    _onDrag(event) {
        const { id, start, from, region, shape } = this.dragging;
        if (!shape && Math.hypot(event.point.x - start.x, event.point.y - start.y) <= 3) return;
        const { lng, lat } = this.map.unproject(event.point), moving = this.get(id);
        if (!moving || !Number.isFinite(lng) || !Number.isFinite(lat)) return;
        this.dragging.shape = moveShape(region, from, [lng, lat]);
        Object.assign(moving, this.dragging.shape);
        this._refreshFeatures();
    }

    onRelease() {
        const { id, shape } = this.dragging;
        this.dragging = { id: null };
        // What was not saved goes back to its place.
        if (id && shape) this.update(id, shape).then(saved => { if (!saved && this.mapMarkers) this.loadFromScene(); });
        this.map.dragPan.enable();
        this.map.getCanvas().style.cursor = this.hovering ? "grab" : "";
    }
}
