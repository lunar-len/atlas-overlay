import { MODULE_ID } from "./constants.js";

// Manual scale is shown in the UI as an integer percent (1%–200%, default 100%)
// but stored/used as a decimal multiplier (0.01–2.0, default 1.0) so the MapLibre
// size expressions can multiply by it directly.
export const SCALE_PCT_MIN = 1;
export const SCALE_PCT_MAX = 200;
export const SCALE_PCT_DEFAULT = 100;
export const SCALE_DEFAULT = 1;

/** Stored decimal multiplier → integer percent for display, clamped to [1, 200]. */
export function scaleToPercent(scale) {
    const n = Number.isFinite(scale) ? scale : SCALE_DEFAULT;
    return Math.min(SCALE_PCT_MAX, Math.max(SCALE_PCT_MIN, Math.round(n * 100)));
}

/** Percent field value → stored decimal multiplier, clamped to [0.01, 2.0]. */
export function percentToScale(pctValue) {
    const pct = parseInt(pctValue, 10);
    if (!Number.isFinite(pct)) return SCALE_DEFAULT;
    return Math.min(SCALE_PCT_MAX, Math.max(SCALE_PCT_MIN, pct)) / 100;
}

/**
 * Clamp a stored decimal multiplier into the valid [0.01, 2.0] range at read
 * time. Guards against legacy data saved under earlier, wider bounds (which
 * would otherwise feed an oversized multiplier straight into MapLibre and blow
 * the icon up until the item is re-saved). Missing/invalid → default 1.0.
 */
export function clampScaleValue(scale) {
    const n = Number.isFinite(scale) ? scale : SCALE_DEFAULT;
    return Math.min(SCALE_PCT_MAX / 100, Math.max(SCALE_PCT_MIN / 100, n));
}

/**
 * HTML for a whole number: a label above a range slider paired with a number box
 * and a unit. The number box carries `name` so form-reading code can find it; the
 * slider is linked by `data-scale`. `initial` returns when the box is left empty.
 * Call wireScaleSliders() after render.
 */
export function sliderFieldHtml({ labelText, name, value, min, max, suffix, initial = value }) {
    const limits = `min="${min}" max="${max}" step="1" value="${value}"`;
    return `
        <div class="form-group scale-field">
            <label>${labelText}</label>
            <div class="scale-control">
                <input type="range" data-scale="${name}" data-initial="${initial}" ${limits} />
                <input type="number" name="${name}" ${limits} />
                <span class="scale-suffix">${suffix}</span>
            </div>
        </div>
    `;
}

/** The slider of a manual scale in percent. `value` is the stored decimal multiplier. */
export function scaleFieldHtml({ labelText, name, value }) {
    return sliderFieldHtml({ labelText, name, value: scaleToPercent(value), min: SCALE_PCT_MIN, max: SCALE_PCT_MAX,
        suffix: "%", initial: SCALE_PCT_DEFAULT });
}

/**
 * Wire two-way sync between each range slider and its paired number box.
 * Dragging the slider updates the number live; typing moves the slider live and
 * is clamped to a whole number within the limits of the slider on blur.
 * @param {JQuery|HTMLElement} html
 */
export function wireScaleSliders(html) {
    const $html = html.jquery ? html : $(html);
    $html.find('input[type="range"][data-scale]').each((_, range) => {
        const key = range.dataset.scale;
        const clamp = (v) => Math.min(+range.max, Math.max(+range.min, Math.round(v)));
        const $num = $html.find(`input[name="${key}"]`);
        if (!$num.length) return;
        $(range).on("input", () => { $num.val(range.value); });
        $num.on("input", () => {
            const n = parseInt($num.val(), 10);
            if (Number.isFinite(n)) range.value = clamp(n);
        });
        $num.on("change", () => {
            const n = parseInt($num.val(), 10);
            const value = Number.isFinite(n) ? clamp(n) : +range.dataset.initial;
            $num.val(value);
            range.value = value;
        });
    });
}

// Foundry keeps the tools as they were built when the scene opened. Only a reset
// asks for them again, and with them for the current titles, icons and states.
export const refreshControls = () => ui.controls.render({ reset: true });

/**
 * Load a picture through an <img>, which reads SVG too. loadImage() of MapLibre does
 * not, and the default icons of notes and tokens in Foundry are SVG files.
 */
export function loadPicture(url) {
    return new Promise((resolve, reject) => {
        const picture = new Image();
        picture.crossOrigin = "anonymous";
        picture.onload = () => resolve(picture);
        picture.onerror = () => reject(new Error(`Image load failed: ${url}`));
        picture.src = url;
    });
}

/** Escape a string for safe interpolation into HTML text or attribute values. */
export function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

/** Return a CSS-safe hex color (#rgb … #rrggbbaa), or `fallback` for invalid input. */
export function safeColor(c, fallback = "#000000") {
    return /^#[0-9a-fA-F]{3,8}$/.test(c ?? "") ? c : fallback;
}

const KM_PER_MILE = 1.609344;
const usesMiles = () => game.settings.get(MODULE_ID, "distanceUnits") === "mi";

/** The unit for a field in which the GM types a distance: its name and its length in kilometers. */
export function distanceUnit() {
    const miles = usesMiles();
    return { name: game.i18n.localize("ATLAS.distance.unit." + (miles ? "mi" : "km")), km: miles ? KM_PER_MILE : 1 };
}

// Distances are stored in kilometers. The setting changes only what is shown.
export function formatDistance(km) {
    const [large, small, unit, part] = usesMiles() ? [km / KM_PER_MILE, km * 1000 / 0.3048, "mi", "ft"] : [km, km * 1000, "km", "m"];
    const number = (value, digits) => value.toLocaleString(game.i18n.lang,
        { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
    return large < 1 ? game.i18n.format("ATLAS.distance." + part, { distance: number(small, 0) })
        : game.i18n.format("ATLAS.distance." + unit, { distance: number(large, 1) });
}

// Compare with the values as rendered, including HTML defaults and rounding.
// Untouched fields should retain any newer changes received via updateScene.
export function changedFields(initial, current) {
    return Object.fromEntries(Object.entries(current).filter(([key, value]) => initial[key] !== value));
}

export function confirmDelete(dialogs, key, name) {
    return dialogs.confirm("delete:" + key, game.i18n.localize("ATLAS.dialog.confirmDelete.title"),
        `<p>${game.i18n.format("ATLAS.dialog.confirmDelete.body", { name: escapeHtml(name) })}</p>`);
}

/**
 * Display a floating context menu at the given native mouse event position.
 * Each item: { label: string, action: () => void, danger?: boolean }
 */
export function showContextMenu(nativeEvent, items) {
    document.getElementById("globe-context-menu")?.remove();
    if (!items.length) return;

    const menu = document.createElement("div");
    menu.id = "globe-context-menu";

    for (const item of items) {
        const btn = document.createElement("button");
        btn.className = `menu-item${item.danger ? " danger" : ""}`;
        btn.textContent = item.label;
        btn.addEventListener("click", () => {
            menu.remove();
            item.action();
        });
        menu.appendChild(btn);
    }

    document.body.appendChild(menu);

    // Initial position
    menu.style.left = `${nativeEvent.clientX}px`;
    menu.style.top = `${nativeEvent.clientY}px`;

    // Clamp to viewport after layout
    requestAnimationFrame(() => {
        const rect = menu.getBoundingClientRect();
        if (rect.right > window.innerWidth) {
            menu.style.left = `${nativeEvent.clientX - rect.width}px`;
        }
        if (rect.bottom > window.innerHeight) {
            menu.style.top = `${nativeEvent.clientY - rect.height}px`;
        }
    });

    // Close on any outside interaction
    setTimeout(() => {
        document.addEventListener("click", () => menu.remove(), { once: true });
        document.addEventListener("contextmenu", () => menu.remove(), { once: true });
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") menu.remove();
        }, { once: true });
    }, 0);
}

/**
 * HTML for the choice of a journal entry, grouped by folder. The value is the id
 * of the entry, as in the older text field. An entry that was deleted stays in
 * the list as long as it is chosen, so that saving other fields keeps the link.
 */
export function journalFieldHtml({ labelText, value, name = "journalId" }) {
    const byName = (a, b) => a.localeCompare(b, game.i18n.lang, { numeric: true });
    const option = (id, text) => `<option value="${escapeHtml(id)}"${id === (value || "") ? " selected" : ""}>${escapeHtml(text)}</option>`;
    const folders = new Map([["", []]]);
    for (const entry of game.journal) {
        const path = entry.folder ? [entry.folder, ...entry.folder.ancestors].map(folder => folder.name).reverse().join(" / ") : "";
        if (!folders.has(path)) folders.set(path, []);
        folders.get(path).push(entry);
    }
    const groups = [...folders].sort(([a], [b]) => byName(a, b)).map(([path, entries]) => {
        const options = entries.sort((a, b) => byName(a.name, b.name)).map(entry => option(entry.id, entry.name)).join("");
        return path ? `<optgroup label="${escapeHtml(path)}">${options}</optgroup>` : options;
    });
    const missing = value && !game.journal.get(value)
        ? option(value, game.i18n.format("ATLAS.dialog.journal.missing", { id: value })) : "";
    return `
        <div class="form-group">
            <label>${labelText}</label>
            <select name="${name}">${option("", game.i18n.localize("ATLAS.dialog.journal.none"))}${missing}${groups.join("")}</select>
        </div>
    `;
}

export function canReadJournal(entry) {
    return !!entry && (game.user.isGM || !!entry.testUserPermission(game.user, "LIMITED"));
}

export function openJournal(entry) {
    if (!canReadJournal(entry)) {
        ui.notifications.warn(game.i18n.localize("ATLAS.notification.journalUnavailable"));
        return;
    }
    const sheet = entry.sheet;
    if (sheet?.rendered) {
        if (sheet.minimized) sheet.maximize?.();
        sheet.bringToFront?.();
    } else sheet?.render(true);
}
