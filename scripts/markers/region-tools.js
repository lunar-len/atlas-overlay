import { Marker } from "./marker.js";
import { MAX_BORDER_WIDTH, REGION_DEFAULTS } from "./region.js";
import { MAX_RADIUS, distanceKm } from "../regions/geometry.js";
import { vault } from "../secrets.js";
import { canReadJournal, changedFields, confirmDelete, distanceUnit, escapeHtml, formatDistance, journalFieldHtml, openJournal,
    refreshControls, safeColor, showContextMenu, sliderFieldHtml, wireScaleSliders } from "../utils.js";

const NOTICES = { circle: "ATLAS.notification.drawCircleActive", polygon: "ATLAS.notification.drawPolygonActive" };
// Clicks closer than this are one click. Pixels.
const SAME_POINT = 5;
// A click this close to the first corner closes a polygon.
const CLOSE_POINT = 10;

/**
 * What the GM uses to draw, edit and list regions, and the menu on a region. The
 * regions themselves, their data and their layers, are in `region.js`.
 */
export class RegionTools extends Marker {
    reset() {
        this.draft = null;
        this.isDrawingMode = false;
    }

    destroy() {
        if (this.isDrawingMode) this.map?.dragPan?.enable();
        this.isDrawingMode = false;
        super.destroy();
    }

    get regions() { return this.mapMarkers.regions; }
    /** "circle" or "polygon" while one is drawn. */
    get drawnShape() { return this.isDrawingMode ? this.draft.shape : null; }

    // ── Drawing ───────────────────────────────────────────────────────
    /** The tool of a shape starts to draw it. While that shape is drawn, the tool finishes it. */
    toggleDrawing(shape) {
        if (!game.user.isGM) return;
        const again = this.drawnShape === shape;
        this.mapMarkers.drawing?.finishDrawing();
        // The finished shape waits in its window, which must be closed first.
        const waiting = this.mapMarkers.dialogs.windows.get("region:new");
        if (waiting?.rendered) waiting.bringToFront();
        if (!again && !waiting) this._startDrawing(shape);
        refreshControls();
    }

    _startDrawing(shape) {
        this.draft = shape === "circle" ? { shape } : { shape, points: [] };
        this.isDrawingMode = true;
        this.mapMarkers.wiki.refreshHover();
        this.map.dragPan.disable();
        ui.notifications.info(game.i18n.localize(NOTICES[shape]));
    }

    _stopDrawing() {
        const { draft } = this;
        this.draft = null;
        this.isDrawingMode = false;
        this.mapMarkers.wiki.refreshHover();
        this.map.dragPan.enable();
        refreshControls();
        return draft;
    }

    cancelDrawing() {
        this._stopDrawing();
        this.regions.setPreview(null);
    }

    // Enter, a double-click or another tool. Too few points are thrown away. The
    // mouse sets the radius of a circle, and on the way to a tool it left the place.
    finishDrawing({ atMouse = false } = {}) {
        const { shape, points, radius } = this.draft;
        if (shape === "circle" ? !(atMouse && radius > 0) : points.length < 3) return this.cancelDrawing();
        this.showCreateDialog(this._stopDrawing());
    }

    consumesClicks() { return this.isDrawingMode; }

    onConsumedClick({ point }) {
        const { draft } = this, { lng, lat } = this.map.unproject(point);
        if (draft.shape === "polygon") {
            if (draft.points.length > 2 && this._isNear(draft.points[0], point, CLOSE_POINT)) return this.finishDrawing();
            // A double-click arrives as two clicks first.
            if (!draft.points.length || !this._isNear(draft.points.at(-1), point, SAME_POINT)) draft.points.push([lng, lat]);
            this.regions.setPreview(draft);
        } else if (draft.lng === undefined) {
            Object.assign(draft, { lng, lat });
            this.regions.setPreview(draft);
        } else if (!this._isNear([draft.lng, draft.lat], point, SAME_POINT)) {
            draft.radius = this._radiusTo(draft, [lng, lat]);
            this.showCreateDialog(this._stopDrawing());
        }
    }

    onMouseMove({ point }) {
        const { draft } = this;
        if (!this.isDrawingMode) return;
        const { lng, lat } = this.map.unproject(point);
        if (draft.shape === "polygon") {
            if (draft.points.length) this.regions.setPreview({ ...draft, points: [...draft.points, [lng, lat]] });
        } else if (draft.lng !== undefined) {
            draft.radius = this._radiusTo(draft, [lng, lat]);
            this.regions.setPreview({ ...draft, label: formatDistance(draft.radius) });
        }
    }

    _radiusTo({ lng, lat }, to) { return Math.min(MAX_RADIUS, distanceKm([lng, lat], to)); }

    _isNear(position, point, pixels) {
        const { x, y } = this.map.project(position);
        return Math.hypot(point.x - x, point.y - y) <= pixels;
    }

    addMapListeners() {
        this.map.on("dblclick", (event) => {
            if (this.isDrawingMode) {
                event.preventDefault(); // Do not zoom in.
                if (this.draft.shape === "polygon") this.finishDrawing();
                return;
            }
            // Only the label. A double-click inside a large region still zooms in.
            if (event.originalEvent?.altKey || event.defaultPrevented || this.mapMarkers.drawing) return;
            const layers = this.regions.layerIDs.slice(0, 1).filter(id => this.map.getLayer(id));
            const [label] = this.map.queryRenderedFeatures(event.point, { layers });
            const region = label && this.regions.get(label.properties.id);
            if (!region?.journalId) return;
            event.preventDefault();
            openJournal(game.journal.get(region.journalId));
        });
    }

    // ── Editor ────────────────────────────────────────────────────────
    showCreateDialog(draft) {
        const form = { ...REGION_DEFAULTS, ...draft };
        const read = html => ({ ...draft, ...this._readForm(html, form) });
        this.regions.setPreview(form);
        this.mapMarkers.dialogs.open("region:new", {
            title: game.i18n.localize("ATLAS.dialog.region.newTitle"),
            content: this._buildForm(form),
            buttons: {
                cancel: { label: game.i18n.localize("ATLAS.dialog.editPath.cancel") },
                ok: {
                    label: game.i18n.localize("ATLAS.dialog.newMarker.create"),
                    callback: async html => {
                        const region = read(html);
                        return (!region.hidden || await this._canHide()) && this.regions.create(region);
                    }
                }
            },
            default: "ok",
            render: html => {
                wireScaleSliders(html);
                // The shape on the map follows the choices in the window.
                html.on("input change", () => this.regions.setPreview(read(html)));
            },
            close: () => { if (this.mapMarkers) this.regions.setPreview(null); }
        });
    }

    showEditDialog(id) {
        const region = this.regions.get(id);
        if (!region) return;
        let initial;
        this.mapMarkers.dialogs.open(`region:${id}`, {
            title: game.i18n.localize("ATLAS.dialog.region.editTitle"),
            content: this._buildForm(region),
            buttons: {
                delete: { label: game.i18n.localize("ATLAS.dialog.editPath.delete"), callback: () => this.deleteRegion(id) },
                cancel: { label: game.i18n.localize("ATLAS.dialog.editPath.cancel") },
                ok: {
                    label: game.i18n.localize("ATLAS.dialog.editPath.save"),
                    callback: async html => {
                        const patch = changedFields(initial, this._readForm(html, region));
                        if (!Object.keys(patch).length) return;
                        return (!patch.hidden || await this._canHide()) && this.regions.update(id, patch);
                    }
                }
            },
            default: "ok",
            render: html => {
                wireScaleSliders(html);
                initial = this._readForm(html, region);
            }
        });
    }

    async deleteRegion(id) {
        const region = this.regions.get(id);
        if (!region) return;
        if (!await confirmDelete(this.mapMarkers.dialogs, `region:${id}`, this._name(region))) return false;
        return this.regions.delete(id);
    }

    _name(region) { return region.label || game.i18n.localize("ATLAS.manager.unnamedRegion"); }

    _buildForm(region) {
        const text = key => game.i18n.localize("ATLAS.dialog." + key);
        const color = (name, key) => `
            <div class="color-field">
                <label>${text(key)}</label>
                <input name="${name}" type="color" value="${safeColor(region[name], REGION_DEFAULTS[name])}" />
            </div>`;
        const check = (name, key) => `
            <div class="form-group checkbox-row">
                <input name="${name}" type="checkbox" ${region[name] ? "checked" : ""} />
                <label>${text(key)}</label>
            </div>`;
        const style = name => `<option value="${name}" ${region.borderStyle === name ? "selected" : ""}>${text("region.border." + name)}</option>`;
        const unit = distanceUnit();
        // Three digits are enough for a meter and hide the noise of the conversion.
        const radius = region.shape !== "circle" ? "" : `
            <div class="form-group">
                <label>${text("region.radius")}</label>
                <div class="scale-control">
                    <input name="radius" type="number" style="width:110px" min="0.001" max="${Math.floor(MAX_RADIUS / unit.km)}" step="any" value="${+(region.radius / unit.km).toFixed(3)}" />
                    <span class="scale-suffix">${unit.name}</span>
                </div>
            </div>`;
        return `
            <div class="globe-dialog-form globe-region-form">
                <div class="form-group">
                    <label>${text("region.label")}</label>
                    <input name="label" type="text" value="${escapeHtml(region.label)}" placeholder="${text("region.placeholder")}" autofocus />
                </div>
                ${check("showLabel", "region.showLabel")}
                ${radius}
                <div class="form-group color-row">
                    ${color("color", "region.color")}
                    ${color("borderColor", "region.borderColor")}
                    ${color("textColor", "newMarker.textColor")}
                    ${color("haloColor", "region.haloColor")}
                </div>
                ${sliderFieldHtml({ labelText: text("region.fillOpacity"), name: "fillOpacity", value: Math.round(region.fillOpacity * 100), min: 0, max: 100, suffix: "%" })}
                <div class="form-group">
                    <label>${text("region.borderStyle")}</label>
                    <select name="borderStyle">${style("solid")}${style("dashed")}</select>
                </div>
                ${sliderFieldHtml({ labelText: text("region.borderWidth"), name: "borderWidth", value: region.borderWidth, min: 0, max: MAX_BORDER_WIDTH, suffix: "px" })}
                ${check("locked", "region.locked")}
                ${check("hidden", "region.hidden")}
                <p class="globe-hint">${text("region.hiddenHint")}</p>
                ${journalFieldHtml({ labelText: text("newMarker.journal"), value: region.journalId })}
            </div>
        `;
    }

    // `region` supplies the values for fields that were left empty or make no sense.
    _readForm(html, region) {
        const value = name => html.find(`[name="${name}"]`).val();
        const checked = name => html.find(`[name="${name}"]`).prop("checked");
        const number = (name, max) => {
            const n = parseInt(value(name), 10);
            return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : null;
        };
        const form = {
            label: value("label").trim() || null,
            showLabel: checked("showLabel"),
            color: value("color"),
            borderColor: value("borderColor"),
            textColor: value("textColor"),
            haloColor: value("haloColor"),
            fillOpacity: (number("fillOpacity", 100) ?? region.fillOpacity * 100) / 100,
            borderStyle: value("borderStyle"),
            borderWidth: number("borderWidth", MAX_BORDER_WIDTH) ?? region.borderWidth,
            locked: checked("locked"),
            hidden: checked("hidden"),
            journalId: value("journalId") || null
        };
        if (region.shape === "circle") {
            const radius = parseFloat(value("radius")) * distanceUnit().km;
            form.radius = radius > 0 ? Math.min(MAX_RADIUS, radius) : region.radius;
        }
        return form;
    }

    // ── Manager ───────────────────────────────────────────────────────
    showManager() {
        this.mapMarkers.dialogs.open("manager:regions", {
            title: game.i18n.localize("ATLAS.manager.regionsTitle"),
            content: `<div class="globe-manager">${this._managerContent()}</div>`,
            buttons: {
                key: { label: game.i18n.localize("ATLAS.manager.key"), callback: () => { this.showKeyDialog(); return false; } },
                close: { label: game.i18n.localize("ATLAS.manager.close") }
            },
            default: "close",
            width: 560,
            render: (html, dialog) => this._wireManagerActions(html, dialog)
        });
    }

    // Another client can change the regions while the list is open.
    onRegionsChanged() {
        const manager = this.mapMarkers.dialogs.windows.get("manager:regions");
        if (manager?.rendered) manager.element.querySelector(".globe-manager").innerHTML = this._managerContent();
    }

    refreshDistances() { this.onRegionsChanged(); }

    _managerContent() {
        const text = key => game.i18n.localize("ATLAS.manager." + key), { all, lockedCount } = this.regions;
        const missing = lockedCount ? `<p class="globe-manager-note">${game.i18n.format("ATLAS.manager.unreadable", { count: lockedCount })}</p>` : "";
        if (!all.length) return missing || `<p class="globe-manager-empty">${text("noRegions")}</p>`;
        return missing + `
            <table class="globe-manager-table">
                <thead><tr><th>${text("col.name")}</th><th>${text("col.shape")}</th><th></th></tr></thead>
                <tbody>${all.map(region => this._renderManagerRow(region)).join("")}</tbody>
            </table>
        `;
    }

    _renderManagerRow(region) {
        const text = (key, data) => game.i18n.format(key, data);
        const name = region.label ? escapeHtml(region.label) : `<i style="color:#888">${text("ATLAS.manager.unnamedRegion")}</i>`;
        const shape = region.shape === "circle"
            ? text("ATLAS.manager.circle", { radius: formatDistance(region.radius) })
            : text("ATLAS.manager.polygon", { points: region.points.length });
        const icon = (name, title) => ` <i class="fa-solid ${name}" title="${text(title)}"></i>`;
        const onMap = !!this.regions.centerOf(region);
        const state = (region.hidden ? icon("fa-eye-slash", "ATLAS.manager.hidden") : "") + (onMap ? "" : icon("fa-triangle-exclamation", "ATLAS.manager.outside"));
        const button = (action, icon, title, style = "") =>
            `<button type="button" data-atlas-action="${action}" title="${text(title)}"${style}><i class="fa-solid ${icon}"></i></button>`;
        return `
            <tr data-id="${escapeHtml(region.id)}">
                <td><span class="globe-color-swatch" style="background:${safeColor(region.color, REGION_DEFAULTS.color)}"></span> ${name}${state}</td>
                <td class="coords">${shape}</td>
                <td class="actions">
                    ${onMap ? button("pan-to", "fa-crosshairs", "ATLAS.manager.panTo") : ""}
                    ${region.hidden ? button("toggle-hidden", "fa-eye", "ATLAS.manager.show") : button("toggle-hidden", "fa-eye-slash", "ATLAS.manager.hide")}
                    ${button("edit", "fa-pen", "ATLAS.contextMenu.edit")}
                    ${button("delete", "fa-trash", "ATLAS.contextMenu.delete", ' class="danger"')}
                </td>
            </tr>
        `;
    }

    _wireManagerActions(html, dialog) {
        html.on("click", "button[data-atlas-action]", async (event) => {
            event.preventDefault();
            const button = event.currentTarget, region = this.regions.get(button.closest("tr[data-id]")?.dataset.id);
            if (!region) return;
            const action = button.dataset.atlasAction;
            if (action === "edit") this.showEditDialog(region.id);
            else if (action === "delete") await this.deleteRegion(region.id);
            else if (action === "toggle-hidden") {
                if (region.hidden || await this._canHide()) await this.regions.update(region.id, { hidden: !region.hidden });
            }
            else {
                if (!this.regions.shown) await this.regions.setShown(true);
                if (!this.mapMarkers) return;
                const center = this.regions.centerOf(region);
                if (center) this.panBeside(dialog, center);
            }
        });
    }

    // ── Key of hidden regions ─────────────────────────────────────────
    /** Copy the key of this world, or add the key of another one. */
    async showKeyDialog() {
        const text = key => game.i18n.localize("ATLAS.dialog.regionKey." + key);
        await vault.load();
        this._openKeyDialog("regions:key", `
            <p>${text("intro")}</p>
            ${vault.exportKey() ? `<button type="button" data-atlas-action="copy-key"><i class="fa-solid fa-copy"></i> ${text("copy")}</button>` : `<p>${text("none")}</p>`}`);
    }

    // A scene from another world can hold regions that nobody here can open. A new
    // key would not open them either, so the GM first decides which key to use.
    async _canHide() {
        await vault.load();
        // Another GM may have made a key since.
        if (vault.state === "missing") await vault.reload();
        if (vault.state !== "missing") return !!this.mapMarkers;
        const waiting = this.mapMarkers?.dialogs.windows.get("regions:key:first");
        if (waiting) {
            waiting.bringToFront();
            return false;
        }
        await new Promise(resolve => this._openKeyDialog("regions:key:first",
            `<p>${game.i18n.localize("ATLAS.dialog.regionKey.missing")}</p>`, resolve));
        return !!this.mapMarkers && vault.state === "ready";
    }

    // `onClose` is given when the GM has to choose and may also create a key.
    _openKeyDialog(id, content, onClose) {
        const text = key => game.i18n.localize("ATLAS.dialog.regionKey." + key);
        if (!this.mapMarkers) return onClose?.();
        this.mapMarkers.dialogs.open(id, {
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
                ...onClose && { create: { label: text("create"), callback: () => this._createKey() } },
                ok: { label: text("add"), callback: html => this._addKey(html.find('[name="key"]').val()) }
            },
            default: "ok",
            render: html => html.on("click", '[data-atlas-action="copy-key"]', async () => {
                await game.clipboard.copyPlainText(vault.exportKey());
                ui.notifications.info(text("copied"));
            }),
            close: onClose
        });
    }

    async _createKey() {
        try { await vault.createKey(); }
        catch (error) {
            this.mapMarkers?.regions.reportFailedWrite("hiddenRegions", error);
            return false;
        }
    }

    async _addKey(key) {
        const { regions } = this, text = key => game.i18n.localize("ATLAS.dialog.regionKey." + key);
        if (!await vault.importKey(key)) {
            ui.notifications.warn(text("invalid"));
            return false;
        }
        const { lockedCount } = regions;
        if (lockedCount) ui.notifications.warn(game.i18n.format("ATLAS.dialog.regionKey.still", { count: lockedCount }));
        else ui.notifications.info(text("added"));
    }

    // ── Menu ──────────────────────────────────────────────────────────
    onContextMenu(event, features) {
        const { regions, mapMarkers } = this;
        // A marker inside a region has its own menu.
        if (mapMarkers.custom.layerIDs.some(id => features[id]?.length)) return false;
        // Regions can overlap. The topmost one comes first.
        const ids = new Set(regions.layerIDs.flatMap(id => features[id] ?? []).map(feature => feature.properties.id));
        const hit = [...ids].map(id => regions.get(id)).filter(Boolean);
        if (!hit.length) return false;
        // With several regions the items need the names.
        const label = (key, region) => hit.length === 1 ? game.i18n.localize("ATLAS.contextMenu." + key)
            : `${game.i18n.localize("ATLAS.contextMenu." + key)}: ${this._name(region)}`;
        const items = hit.filter(region => canReadJournal(game.journal.get(region.journalId)))
            .map(region => ({ label: label("openJournal", region), action: () => openJournal(game.journal.get(region.journalId)) }));
        if (game.user.isGM) {
            const place = this.map.unproject(event.point);
            items.push(...hit.map(region => ({ label: label("editRegion", region), action: () => this.showEditDialog(region.id) })),
                { label: game.i18n.localize("ATLAS.contextMenu.createMarker"), action: () => mapMarkers.custom.showCreateDialog(place) });
        }
        if (!items.length) return false;
        showContextMenu(event.originalEvent, items);
        return true;
    }
}
