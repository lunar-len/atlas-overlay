import { vault } from "./secrets.js";
import { MODULE_ID } from "./constants.js";

// What the editors and lists of regions, markers and paths share for "Hide from
// players", and the windows for the key. Encryption is in secrets.js, storage in
// store.js. What users switch off on their own screen is in visibility.js.

/** The checkbox in an editor. The form reads it as `hidden`. */
export function hideFieldHtml(hidden, hint) {
    return `
        <div class="form-group checkbox-row">
            <input name="hidden" type="checkbox" ${hidden ? "checked" : ""} />
            <label>${game.i18n.localize("ATLAS.dialog.hide.label")}</label>
        </div>
        <p class="globe-hint">${game.i18n.localize("ATLAS.dialog.hide." + hint)}</p>
    `;
}

/** The lines of a label on the map. The GM has to see at once what the players do not. */
export function labelLines(record, ...lines) {
    return [...lines, record.hidden && game.i18n.localize("ATLAS.label.hidden")].filter(Boolean).join("\n");
}

// ── Lists ─────────────────────────────────────────────────────────────
export function hiddenIconHtml({ hidden }) {
    return hidden ? ` <i class="fa-solid fa-eye-slash" title="${game.i18n.localize("ATLAS.manager.hidden")}"></i>` : "";
}

export function hideButtonHtml({ hidden }) {
    const [icon, text] = hidden ? ["fa-eye", "show"] : ["fa-eye-slash", "hide"];
    return `<button type="button" data-atlas-action="toggle-hidden" title="${game.i18n.localize("ATLAS.manager." + text)}"><i class="fa-solid ${icon}"></i></button>`;
}

/** Above the list, if there are hidden objects that this GM cannot read. */
export function lockedNoteHtml(count) {
    return count ? `<p class="globe-manager-note">${game.i18n.format("ATLAS.manager.unreadable", { count })}</p>` : "";
}

/** The button under the list. */
export function keyButton(mapMarkers) {
    return { label: game.i18n.localize("ATLAS.manager.key"), callback: () => { showKeyWindow(mapMarkers); return false; } };
}

// ── Key ───────────────────────────────────────────────────────────────
const text = key => game.i18n.localize("ATLAS.dialog.key." + key);

/** Copy the key of this world, or add the key of another one. */
export async function showKeyWindow(mapMarkers) {
    await vault.load();
    openKeyWindow(mapMarkers, "key", `
        <p>${text("intro")}</p>
        ${vault.exportKey() ? `<button type="button" data-atlas-action="copy-key"><i class="fa-solid fa-copy"></i> ${text("copy")}</button>` : `<p>${text("none")}</p>`}`);
}

/**
 * Ask this before something is hidden. A scene from another world can hold objects
 * that nobody here can open. A new key would not open them either, so the GM first
 * decides which key to use. False if the GM did not.
 */
export async function canHide(mapMarkers) {
    await vault.load();
    // Another GM may have made a key since.
    if (vault.state === "missing") await vault.reload();
    if (vault.state !== "missing") return !mapMarkers.dialogs.closed;
    const waiting = mapMarkers.dialogs.windows.get("key:first");
    if (waiting) {
        waiting.bringToFront();
        return false;
    }
    await new Promise(resolve => openKeyWindow(mapMarkers, "key:first", `<p>${text("missing")}</p>`, resolve));
    return !mapMarkers.dialogs.closed && vault.state === "ready";
}

// `onClose` is given when the GM has to choose and may also create a key.
function openKeyWindow(mapMarkers, id, content, onClose) {
    if (mapMarkers.dialogs.closed) return onClose?.();
    mapMarkers.dialogs.open(id, {
        title: text("title"),
        content: `
            <div class="globe-dialog-form">
                ${content}
                <div class="form-group">
                    <label>${text("other")}</label>
                    <input name="key" type="text" autocomplete="off" placeholder="${text("paste")}" />
                </div>
                <p class="globe-hint">${text("warning")}</p>
            </div>`,
        buttons: {
            cancel: { label: game.i18n.localize(onClose ? "ATLAS.dialog.editPath.cancel" : "ATLAS.manager.close") },
            ...onClose && { create: { label: text("create"), callback: createKey } },
            ok: { label: text("add"), callback: html => addKey(mapMarkers, html.find('[name="key"]').val()) }
        },
        default: "ok",
        render: html => html.on("click", '[data-atlas-action="copy-key"]', async () => {
            await game.clipboard.copyPlainText(vault.exportKey());
            ui.notifications.info(text("copied"));
        }),
        close: onClose
    });
}

async function createKey() {
    try { await vault.createKey(); }
    catch (error) {
        console.error(`[${MODULE_ID}] No key was created`, error);
        ui.notifications.error(game.i18n.localize(error.notification ?? "ATLAS.notification.saveFailed"));
        return false;
    }
}

async function addKey(mapMarkers, key) {
    if (!await vault.importKey(key)) {
        ui.notifications.warn(text("invalid"));
        return false;
    }
    const { lockedCount } = mapMarkers;
    if (lockedCount) ui.notifications.warn(game.i18n.format("ATLAS.dialog.key.still", { count: lockedCount }));
    else ui.notifications.info(text("added"));
}
