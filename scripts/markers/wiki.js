import { Marker } from "./marker.js";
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

// Keep handles across scene changes. Never give a foreign page access to Foundry.
const tabs = new Map();
function reserveTab() {
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    else ui.notifications.warn(game.i18n.localize("ATLAS.notification.popupBlocked"));
    return tab;
}

function showArticle(url, reserved) {
    for (const [key, tab] of tabs) if (tab.closed) tabs.delete(key);
    const existing = tabs.get(url);
    if (existing) {
        reserved?.close();
        existing.focus();
        return;
    }
    const tab = reserved ?? reserveTab();
    if (!tab || tab.closed) return;
    tab.location.replace(url);
    tabs.set(url, tab);
}

export class WikiLinkMarker extends Marker {
    reset() {
        this._articles = new Map();
        this._pending = new Map();
        this._hovering = false;
        this._overLink = false;
        this._alt = false;
    }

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
        for (const tab of this._pending.values()) tab.close();
        this._pending.clear();
        super.destroy();
    }

    _hasId(fid) {
        return !!this.mapMarkers.lookup && Number.isSafeInteger(fid) && fid >= 0;
    }

    async _openById(fid) {
        if (this._articles.has(fid)) return showArticle(this._articles.get(fid));
        if (this._pending.has(fid)) return this._pending.get(fid).focus();
        // Open during the user gesture, before the asynchronous lookup.
        const tab = reserveTab();
        if (!tab) return;
        this._pending.set(fid, tab);
        try {
            const url = articleUrl(await this.mapMarkers.lookup(fid));
            if (!this.mapMarkers || !canOpenWiki()) return tab.close();
            if (!url) throw Error("No PathfinderWiki article for " + fid);
            this._articles.set(fid, url);
            showArticle(url, tab);
        } catch (error) {
            tab.close();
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
            if (url) showArticle(url);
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
