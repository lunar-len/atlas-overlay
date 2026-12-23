const ID = "planet-label";

// On a small globe the names on the map keep their size, pile up and cover the
// planet. This class hides them there and writes one name over it instead.
export class PlanetLabel {
    constructor(map) {
        this.map = map;
        this.shown = false;
        // Sources of the scene (markers, paths) come later and are not touched.
        this.names = map.getStyle().layers.filter(layer => layer.type === "symbol" && layer.source === "golarion")
            .map(({ id }) => [id, map.getLayoutProperty(id, "visibility") ?? "visible"]);
        map.addSource(ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        // Same font and colors as the names of nations on the map. Those come with the
        // map in English, but this one is a text of Atlas and follows the interface.
        map.addLayer({
            id: ID, type: "symbol", source: ID,
            layout: {
                visibility: "none", "text-field": game.i18n.localize("ATLAS.planet"), "text-font": ["NotoSans-Medium"], "text-size": ["get", "size"],
                "text-allow-overlap": true, "text-ignore-placement": true
            },
            paint: { "text-color": "#FFF", "text-halo-color": "#112A61", "text-halo-width": 1.5, "text-translate-transition": { duration: 0 } }
        });
    }

    // `diameter` is the width of the globe in pixels, or Infinity on the flat map,
    // which always fills the window and has room for its names.
    update(diameter) {
        const show = diameter < 326;
        if (show !== this.shown) {
            this.shown = show;
            for (const [id, visibility] of this.names) this.map.setLayoutProperty(id, "visibility", show ? "none" : visibility);
            this.map.setLayoutProperty(ID, "visibility", show ? "visible" : "none");
        }
        if (!show) return;
        // The word is four to five times as wide as its letters are high.
        const size = Math.round(Math.min(36, Math.max(10, diameter * 0.15)));
        if (size !== this.size) {
            this.size = size;
            this.map.getSource(ID).setData({ type: "Feature", properties: { size }, geometry: { type: "Point", coordinates: [0, 0] } });
        }
        // The middle of the window is always the middle of the visible side. New data
        // takes several frames to arrive, and the name would lag behind a turning
        // globe. A shift is drawn at once. It counts in pixels of the flat world map.
        const { lng, lat } = this.map.getCenter(), world = 512 * 2 ** this.map.getZoom();
        this.map.setPaintProperty(ID, "text-translate", [lng / 360 * world, -Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI) * world]);
    }
}
