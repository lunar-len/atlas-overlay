import { ItemMarker } from "./item.js";

import { MODULE_ID } from "../constants.js";
export class TokenMarker extends ItemMarker {
    get type() { return "token"; }
    get kind() { return "tokens"; }
    get sceneItems() { return new Set(this.scene.tokens.map(t => t.id)); }

    getItem(id) { return this.scene.tokens.get(id); }
    getSize(id) { return this.getItem(id)?.width ?? 1; }
    getScalable(id) { return (this.getItem(id)?.elevation ?? 0) === 0; }
    getName(id) {
        const item = this.getItem(id);
        return item && this._nameVisible(item) ? item.name : null;
    }

    // Map labels do not react to hover or control, so show a name to every
    // player who could reveal it on the scene. The GM always sees it.
    _nameVisible(item) {
        if (game.user.isGM) return true;
        if (item.isSecret) return false;
        const { NONE, HOVER, ALWAYS } = CONST.TOKEN_DISPLAY_MODES;
        if (item.displayName === HOVER || item.displayName === ALWAYS) return true;
        return item.displayName !== NONE && item.isOwner;
    }

    addFoundryHooks() {
        // These hooks fire for every scene, and copied scenes can share token ids.
        const isHere = token => token.parent?.id === this.scene.id;
        this.mapMarkers.addFoundryHook("createToken", (token) => {
            if (!isHere(token)) return;
            this.createMarker({ item: token, id: token.id });
        });
        this.mapMarkers.addFoundryHook("updateToken", (token, upd) => {
            if (!isHere(token)) return;
            this.updateMarker({
                item: token, id: token.id,
                updateImage: "texture" in upd || "width" in upd,
                updateScalable: "altitude" in upd,
                updateScale: foundry.utils.hasProperty(upd, `flags.${MODULE_ID}`)
            });
        });
        this.mapMarkers.addFoundryHook("refreshToken", (token) => {
            if (!isHere(token.document)) return;
            this.updateMarker({ item: token.document, id: token.document.id });
        });
        this.mapMarkers.addFoundryHook("deleteToken", (token) => {
            if (!isHere(token)) return;
            this.deleteMarker({ item: token, id: token.id });
        });
        this.mapMarkers.addFoundryHook("updateScene", () => this.updateAll());
        // Owner-only names depend on the actor, not on the token document.
        this.mapMarkers.addFoundryHook("updateActor", (_actor, upd) => {
            if ("ownership" in upd) this.updateAll();
        });
    }
}
