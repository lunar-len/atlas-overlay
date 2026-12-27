// Shared module-wide constants.
export const MODULE_ID = "atlas-overlay";

// The kinds of objects that users can switch off on their own screen, and the client
// setting for each. This is no secret: see STORED for what players must not know about.
// Tokens and notes belong to the scene. Atlas only mirrors them, so they have no switch.
export const SHOWN = { regions: "showRegions", markers: "showMarkers", paths: "showPaths" };

// The kinds that Atlas saves itself, in two flags of the scene. `sealed` has the
// objects that are hidden from players. `list` means that `open` is an array.
export const STORED = {
    regions: { open: "regions", sealed: "hiddenRegions" },
    markers: { open: "custom-markers", sealed: "hiddenMarkers", list: true },
    paths: { open: "paths", sealed: "hiddenPaths", list: true }
};
