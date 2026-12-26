import { SHOWN } from "./constants.js";

// The window in which every user, players too, chooses what to see on their own
// screen. It changes nothing in the scene and shows nothing that is hidden from
// players: that data never reaches them in a readable form, see hiding.js.

const KEY = "visibility";
const boxes = html => html.find('input[type="checkbox"]');

/** Whether this user has switched something off. */
export function isPartial(mapMarkers) {
    return !!mapMarkers && mapMarkers.markers.some(marker => !marker.shown);
}

export function showVisibility(mapMarkers) {
    const text = key => game.i18n.localize("ATLAS.dialog.visibility." + key), byKind = kind => mapMarkers.markers.find(marker => marker.kind === kind);
    const rows = Object.keys(SHOWN).filter(byKind).map(kind => `
        <div class="form-group checkbox-row">
            <input name="${kind}" type="checkbox" ${byKind(kind).shown ? "checked" : ""} />
            <label>${text(kind)}</label>
        </div>`);
    mapMarkers.dialogs.open(KEY, {
        title: text("title"),
        content: `
            <div class="globe-dialog-form">
                <p>${text("intro")}</p>
                ${rows.join("")}
                ${game.user.isGM ? `<p class="globe-hint">${text("gmHint")}</p>` : ""}
            </div>`,
        buttons: { close: { label: game.i18n.localize("ATLAS.manager.close") } },
        default: "close",
        render: html => html.on("change", () => boxes(html).each((_, box) => {
            const marker = byKind(box.name);
            if (marker.shown !== box.checked) marker.setShown(box.checked);
        }))
    });
}

/** Something else switched a kind on, for example a new marker. An open window follows. */
export function refreshVisibility(mapMarkers) {
    const window = mapMarkers.dialogs.windows.get(KEY);
    if (window?.rendered) boxes($(window.element)).each((_, box) => { box.checked = mapMarkers.markers.find(({ kind }) => kind === box.name).shown; });
}
