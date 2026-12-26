// Shared module-wide constants.
export const MODULE_ID = "atlas-overlay";

// What Atlas draws, by kind, and the client setting with which users switch it
// off on their own screen. This is no secret: see STORED for what players must
// not know about.
export const SHOWN = { regions: "showRegions", markers: "showMarkers", paths: "showPaths", tokens: "showTokens", notes: "showNotes" };

// The kinds that Atlas saves itself, in two flags of the scene. `sealed` has the
// objects that are hidden from players. `list` means that `open` is an array.
export const STORED = {
    regions: { open: "regions", sealed: "hiddenRegions" },
    markers: { open: "custom-markers", sealed: "hiddenMarkers", list: true },
    paths: { open: "paths", sealed: "hiddenPaths", list: true }
};
