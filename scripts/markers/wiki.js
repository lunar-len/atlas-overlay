import { Marker } from "./marker.js";
import { escapeHtml } from "../utils.js";
import { MODULE_ID } from "../constants.js";

export function canOpenWiki() {
    if (game.user.isGM) return true;
    const access = game.settings.get(MODULE_ID, "wikiAccess");
    return access === "all" || (access === "trusted" && game.user.role >= CONST.USER_ROLES.TRUSTED);
}

// Only allow article URLs. Tile properties can come from a third-party archive.
export function articleUrl(link) {
    if (typeof link !== "string" || !link.trim()) return null;
    try {
        const url = new URL(link, "https://pathfinderwiki.com");
        if (url.origin !== "https://pathfinderwiki.com" || url.username || url.password) return null;
        return url.pathname.startsWith("/wiki/") && url.pathname.length > 6 ? url.href : null;
    } catch { return null; }
}

// The Foundry desktop app never opens a second window. It passes the address to
// the system browser and returns null, so a blank tab reserved there is lost.
const inDesktopApp = () => /\bElectron\//.test(globalThis.navigator?.userAgent ?? "");

// Keep handles across scene changes. Never give a foreign page access to Foundry.
const tabs = new Map();
function openTab(url) {
    const tab = window.open(url, "_blank");
    if (tab) tab.opener = null;
    return tab;
}

export class WikiLinkMarker extends Marker {
    reset() {
        this._articles = new Map();
        this._pending = new Map();
        this._hovering = false;
        this._overLink = false;
        this._alt = false;
    }

    get sceneLayerIDs() { return []; }
    get layerIDs() {
        return [
            "location-icons", "location-labels",
            "symbol_labels", "symbol_line-labels",
            "symbol_province-labels", "symbol_nation-labels",
            "symbol_subregion-labels", "symbol_region-labels",
        ];
    }

    addMapListeners() {
        this._controller = new AbortController();
        const options = { signal: this._controller.signal };
        const key = e => {
            if (e.key !== "Alt") return;
            this._alt = e.type === "keydown";
            this.refreshHover();
        };
        window.addEventListener("keydown", key, options);
        window.addEventListener("keyup", key, options);
        window.addEventListener("blur", () => this.onLeaveMap(), options);
    }

    destroy() {
        this._controller?.abort();
        for (const tab of this._pending.values()) tab?.close();
        this._pending.clear();
        super.destroy();
    }

    _hasId(fid) {
        return !!this.mapMarkers.lookup && Number.isSafeInteger(fid) && fid >= 0;
    }

    _showArticle(url, reserved) {
        if (inDesktopApp()) return void openTab(url);
        for (const [key, tab] of tabs) if (tab.closed) tabs.delete(key);
        const existing = tabs.get(url);
        if (existing) {
            reserved?.close();
            return existing.focus();
        }
        if (reserved?.closed) return;
        reserved?.location.replace(url);
        const tab = reserved ?? openTab(url);
        if (tab) tabs.set(url, tab);
        else this._offerLink(url);
    }

    // A click on a real link is never treated as a pop-up.
    _offerLink(url) {
        this.mapMarkers.dialogs.open("wiki:" + url, {
            title: game.i18n.localize("ATLAS.dialog.wikiLink.title"),
            content: `<p>${game.i18n.localize("ATLAS.dialog.wikiLink.body")}</p>
                <p><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a></p>`,
            buttons: { close: { label: game.i18n.localize("ATLAS.manager.close") } },
            default: "close"
        });
    }

    async _openById(fid) {
        if (this._articles.has(fid)) return this._showArticle(this._articles.get(fid));
        if (this._pending.has(fid)) return this._pending.get(fid)?.focus();
        // Browsers only allow a new tab during the user gesture, before the
        // asynchronous lookup. If they refuse, the lookup ends in a link instead.
        const tab = inDesktopApp() ? null : openTab("about:blank");
        this._pending.set(fid, tab);
        try {
            const url = articleUrl(await this.mapMarkers.lookup(fid));
            if (!this.mapMarkers || !canOpenWiki()) return tab?.close();
            if (!url) throw Error("No PathfinderWiki article for " + fid);
            this._articles.set(fid, url);
            this._showArticle(url, tab);
        } catch (error) {
            tab?.close();
            if (this.mapMarkers) ui.notifications.warn(game.i18n.localize("ATLAS.notification.articleError"));
        } finally {
            this._pending.delete(fid);
        }
    }

    // Consume a single Alt-click even when both label and icon are hit.
    handleClick(event, features) {
        if (!event.originalEvent?.altKey || !canOpenWiki()) return false;
        for (const feature of features) {
            const url = articleUrl(feature.properties?.link);
            if (url) this._showArticle(url);
            else if (this._hasId(feature.properties?.fid)) this._openById(feature.properties.fid);
            else continue;
            return true;
        }
        return false;
    }

    onMouseMove(event, features) {
        this._alt = event.originalEvent?.altKey;
        this._overLink = features.some(f => articleUrl(f.properties?.link) || this._hasId(f.properties?.fid));
        this.refreshHover();
    }

    onLeaveMap() {
        this._alt = this._overLink = false;
        this.refreshHover();
    }

    refreshHover() {
        const active = this._alt && this._overLink && !this.mapMarkers.isPathDrawing && canOpenWiki();
        const style = this.map.getCanvas().style;
        if (active && style.cursor !== "grabbing") style.cursor = "pointer";
        else if (this._hovering && style.cursor === "pointer") style.cursor = "";
        this._hovering = !!active;
    }
}
