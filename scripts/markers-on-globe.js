import { SceneDialogs } from "./dialogs.js";
import { PlanetLabel } from "./planet-label.js";
import { refreshVisibility } from "./visibility.js";
import * as Marker from "./markers/index.js";

// Below this zoom the map itself draws no cities, only names of large regions.
const MIN_ZOOM = 2;

export class MapMarkers {
    constructor(map, scene, projection, lookup, view) {
        this.lookup = lookup;
        this.map = map;
        this.scene = scene;
        this.projection = projection;
        this.is2D = view?.is2D ?? false;
        this.hooks = new Set();
        this._moveRAF = null;
        this._pendingMove = null;
        this.isFar = false;

        // The globe HTML overlay covers the whole viewport, but Foundry's PIXI
        // canvas underneath still receives pointer events — so e.g. shift+click
        // on the globe also fires Foundry's own shift-modified click handlers,
        // which can pan the underlying scene around. Disable pointer events on
        // the Foundry canvas while the overlay is shown; restored on destroy.
        this._foundryCanvasEl = canvas?.app?.view ?? document.getElementById("board");
        if (this._foundryCanvasEl) {
            this._foundryCanvasOriginalPE = this._foundryCanvasEl.style.pointerEvents;
            this._foundryCanvasEl.style.pointerEvents = "none";
        }

        // Order matters for event dispatch — first marker whose onContextMenu returns true wins.
        // Path must come before Custom: CustomMarker's RMB falls through to a "create marker"
        // dialog on empty space, which would otherwise eat all right-clicks on paths.
        this.dialogs = new SceneDialogs();
        this.planetLabel = new PlanetLabel(map);
        this.wiki = new Marker.Wiki(this);
        // The regions come first, so everything else is drawn over them.
        this.regions = new Marker.Region(this);
        this.regionTools = new Marker.RegionTools(this);
        this.markers = [
            this.regions,
            new Marker.Token(this),
            new Marker.Note(this),
            new Marker.Ping(this),
            new Marker.Path(this),
            this.regionTools,
            new Marker.Custom(this),
            this.wiki,
        ];

        this._addMapListeners();
        this._addFoundryHooks();
        this._onKeyDown = this._onKeyDown.bind(this);
        document.addEventListener("keydown", this._onKeyDown);
        if (!view) this._setInitialView();
        this._updateVisibility();
        this._applyVisibility();
        this.loadStored();
    }

    destroy() {
        document.removeEventListener("keydown", this._onKeyDown);
        this.dialogs.closeAll();
        if (this._moveRAF != null) { cancelAnimationFrame(this._moveRAF); this._moveRAF = null; }
        if (this._foundryCanvasEl) {
            this._foundryCanvasEl.style.pointerEvents = this._foundryCanvasOriginalPE ?? "";
            this._foundryCanvasEl = null;
        }
        for (const m of this.markers) m.destroy?.();
        this._clearFoundryHooks();
        this.map?.remove();
        this.map = null;
    }

    // ── Getters ───────────────────────────────────────────────────────
    get padding() { return this.scene.padding; }
    get width() { return this.scene.width * (1 + 2 * this.padding) - this.scene.grid.sizeX; }
    get height() { return this.scene.height * (1 + 2 * this.padding); }

    get custom() { return this.markers.find(m => m instanceof Marker.Custom); }
    get path() { return this.markers.find(m => m instanceof Marker.Path); }
    get lockedCount() { return this.markers.reduce((sum, m) => sum + m.lockedCount, 0); }

    // The marker that draws, if any. The mouse then belongs to it. There is never
    // more than one: whoever starts to draw first ends the drawing of the other.
    get drawing() { return this.markers.find(m => m.isDrawingMode) ?? null; }
    get isDrawing() { return !!this.drawing; }

    // ── Coordinate helpers ────────────────────────────────────────────
    sceneToLngLat(x, y) {
        return {
            lng: Math.clamp((x / this.width) * 360 - 180, -180, 180),
            lat: Math.clamp(90 - (y / this.height) * 180, -90, 90),
        };
    }
    lngLatToScene(lng, lat) {
        return {
            x: Math.clamp(((lng + 180) / 360) * this.width, 0, this.width),
            y: Math.clamp(((90 - lat) / 180) * this.height, 0, this.height),
        };
    }

    // ── Globe controls ────────────────────────────────────────────────
    toggleProjection() {
        this.is2D = !this.is2D;
        this.map.setProjection({ type: this.is2D ? "mercator" : this.projection });
        this._updateVisibility();
    }

    // Zoomed far out, icons and labels keep their size and would cover the planet.
    // Hidden layers do not react to the mouse either.
    _updateVisibility() {
        // On the globe, MapLibre lowers the zoom towards the poles to keep the
        // planet the same size. Use the size, so that panning hides nothing.
        const shrink = this.is2D ? 1 : Math.cos(this.map.getCenter().lat * Math.PI / 180);
        const zoom = this.map.getZoom() - Math.log2(shrink);
        this.planetLabel.update(this.is2D ? Infinity : 512 * 2 ** zoom / Math.PI);
        const isFar = zoom < MIN_ZOOM;
        if (isFar === this.isFar) return;
        this.isFar = isFar;
        this._applyVisibility();
    }

    _applyVisibility() {
        for (const m of this.markers) for (const id of m.sceneLayerIDs)
            if (this.map.getLayer(id)) this.map.setLayoutProperty(id, "visibility", this.isFar || !m.shown ? "none" : "visible");
    }

    /** The user has switched a kind of object on or off. */
    refreshShown() {
        this._applyVisibility();
        refreshVisibility(this);
    }

    togglePathDraw() {
        this.path?.toggleDrawMode?.();
    }

    showMarkerManager() {
        this.custom?.showManager?.();
    }

    showPathManager() {
        this.path?.showManager?.();
    }

    // ── Foundry hooks ─────────────────────────────────────────────────
    addFoundryHook(hook, fn) {
        const id = Hooks.on(hook, fn);
        this.hooks.add([hook, id]);
    }
    _addFoundryHooks() {
        for (const m of this.markers) m.addFoundryHooks?.();
    }
    _clearFoundryHooks() {
        for (const [name, id] of this.hooks) Hooks.off(name, id);
        this.hooks.clear();
    }

    // ── Map listeners ─────────────────────────────────────────────────
    _addMapListeners() {
        this.map.on("move", () => this._updateVisibility());
        this.map.on("click", (e) => this._onMapClick(e));
        this.map.on("mousemove", (e) => this._onMouseMove(e));
        this.map.on("mousedown", (e) => this._onMouseDown(e));
        this.map.on("mouseup", (e) => this._onMouseUp(e));
        this.map.on("contextmenu", (e) => this._onContextMenu(e));
        this.map.getCanvas().addEventListener("mouseleave", (e) => this._onMouseLeave(e));

        for (const m of this.markers) m.addMapListeners?.();
    }

    // ── Primary event dispatch ────────────────────────────────────────
    // Escape and Enter end the drawing. Foundry listens on the window and would
    // also close every open window on Escape, or open the main menu.
    _onKeyDown(event) {
        if (!this.drawing || !["Escape", "Enter"].includes(event.key)) return;
        if (event.target?.closest?.("input, textarea, select, [contenteditable], dialog")) return;
        event.stopPropagation();
        if (event.key === "Escape") this.drawing.cancelDrawing();
        else this.drawing.finishDrawing({ atMouse: true });
    }

    _onMapClick(event) {
        // Let a marker consume all clicks (e.g. PathMarker in draw mode)
        for (const m of this.markers) {
            if (m.consumesClicks?.()) { m.onConsumedClick?.(event); return; }
        }
        const grouped = this._featuresAt(event.point);
        if (this.wiki.handleClick(event, this._collectFor(this.wiki, grouped))) return;
        for (const m of this.markers) {
            // A document can be hit twice via its icon and its label.
            const first = this._collectFor(m, grouped)[0];
            if (first) m.onClick(event, first.properties);
        }
    }

    _onMouseMove(event) {
        // MapLibre fires mousemove very frequently; coalesce to one feature query
        // per animation frame so hover/drag stay smooth without querying every move.
        this._pendingMove = event;
        if (this._moveRAF == null) this._moveRAF = requestAnimationFrame(() => this._flushMove());
    }

    /**
     * Process the latest pending mousemove immediately, cancelling the scheduled
     * frame. Called synchronously before mousedown/mouseup so a drag's final
     * position is applied (and its threshold flag set) before onGrab/onRelease —
     * otherwise a quick drag could release with stale or unset drag state.
     */
    _flushMove() {
        if (this._moveRAF != null) { cancelAnimationFrame(this._moveRAF); this._moveRAF = null; }
        const event = this._pendingMove;
        this._pendingMove = null;
        if (!event || !this.map) return;
        const grouped = this._featuresAt(event.point);
        for (const m of this.markers) {
            const feats = this._collectFor(m, grouped);
            m.onMouseMove?.(event, feats);
        }
    }

    _onMouseDown(event) {
        this._flushMove();
        if (this.isDrawing || event.originalEvent?.button !== 0) return;
        const grouped = this._featuresAt(event.point);
        // Only one object can own a drag. Prefer the visible, topmost layer.
        for (const m of [...this.markers].reverse()) {
            const first = this._collectFor(m, grouped)[0];
            if (!first) continue;
            m.onGrab(event, first.properties);
            if (m.dragging?.id || m instanceof Marker.Custom) break;
        }
    }

    _onMouseUp(event) {
        this._flushMove();
        if (this.isDrawing) return;
        for (const m of this.markers) {
            if (m.dragging?.id) m.onRelease(event);
        }
    }

    _onMouseLeave(event) {
        this._pendingMove = null;
        for (const m of this.markers) m.onLeaveMap?.(event);
    }

    _onContextMenu(event) {
        event.originalEvent.preventDefault();
        // While drawing, RMB cancels, whatever is under the mouse.
        if (this.drawing) { this.drawing.cancelDrawing(); return; }
        const grouped = this._featuresAt(event.point);
        for (const m of this.markers) {
            if (m.onContextMenu?.(event, grouped)) break;
        }
    }

    // ── Feature query ─────────────────────────────────────────────────
    _featuresAt(point, layers) {
        if (!layers) layers = this.markers.flatMap(m => m.layerIDs ?? []).filter(Boolean);
        layers = layers.filter(id => this.map.getLayer(id));
        const raw = this.map.queryRenderedFeatures(point, { layers });
        const grouped = Object.fromEntries(layers.map(id => [id, []]));
        for (const f of raw) if (grouped[f.layer.id]) grouped[f.layer.id].push(f);
        return grouped;
    }

    _collectFor(marker, grouped) {
        if (!marker.layerIDs?.length) return [];
        return marker.layerIDs.flatMap(id => grouped[id] ?? []);
    }

    /**
     * Whether a long press belongs to what lies under it, a marker or the name of a region or path.
     * @param {[number, number]} point  Not { x, y }: MapLibre would search the whole screen
     */
    blocksPing(point) {
        const { custom, regions, path } = this;
        const grouped = this._featuresAt(point, [...custom.layerIDs, ...regions.layerIDs, path.labelLayerID]);
        return this._collectFor(custom, grouped).length > 0
            || this._collectFor(path, grouped).some(({ properties }) => path.blocksPing(properties))
            || this._collectFor(regions, grouped).some(({ properties }) => regions.blocksPing(properties));
    }

    // ── Initial view ──────────────────────────────────────────────────
    _setInitialView() {
        const { x, y, scale } = this.scene.initial ?? {};
        if (x != null && y != null) this.map.setCenter(this.sceneToLngLat(x, y));
        if (scale) this.map.setZoom(scale);
    }

    // ── Load persisted data ───────────────────────────────────────────
    /** Read regions, paths and markers, at the start and when there is a new key. */
    loadStored() {
        for (const m of this.markers) if (m.store) m.loadFromScene();
    }

    // ── Exposed API ───────────────────────────────────────────────────
    refreshPathStyle() {
        for (const m of this.markers) m.refreshPathStyle?.();
    }

    refreshDistances() {
        for (const m of this.markers) m.refreshDistances?.();
    }
}
