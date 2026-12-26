import { ItemMarker } from "./item.js";

import { canReadJournal, openJournal } from "../utils.js";
import { MODULE_ID } from "../constants.js";
export class NoteMarker extends ItemMarker {
    get type() { return "note"; }
    get kind() { return "notes"; }
    get sceneItems() { return new Set(this.scene.notes.map(n => n.id)); }

    getItem(id) { return this.scene.notes.get(id); }
    getSize(id) { return (this.getItem(id)?.iconSize ?? 40) / 40; }
    getScalable(id) { return (this.getItem(id)?.elevation ?? 0) === 0; }
    getName(id) { return this.getItem(id)?.label ?? null; }

    // Apply permissions before creating either GeoJSON source, not just on click.
    _itemVisible(data) {
        const item = data.item ?? this.getItem(data.id);
        if (!item || item.parent?.id !== this.scene.id) return false;
        if (game.user.isGM) return true;
        if (item.hidden || item.object?.isVisible === false) return false;
        // Like Foundry, show a pin without a journal to everyone, unless a GM made it.
        // Old pins have no author.
        if (!item.entry) return !item._source?.author || item.author?.isGM === false;
        return canReadJournal(item.entry) && (!item.pageId || canReadJournal(item.page));
    }

    _hasPermission(data, permission = "OWNER") {
        const item = data.item ?? this.getItem(data.id);
        return this._itemVisible({ item }) && item.entry?.testUserPermission(game.user, permission);
    }

    addFoundryHooks() {
        this.mapMarkers.addFoundryHook("createNote", (note) => {
            if (note.parent?.id !== this.scene.id) return;
            this.createMarker({ item: note, id: note.id });
        });
        this.mapMarkers.addFoundryHook("updateNote", (note, upd) => {
            if (note.parent?.id !== this.scene.id) return;
            this.updateMarker({
                item: note, id: note.id,
                updateImage: "texture" in upd,
                updateScale: foundry.utils.hasProperty(upd, `flags.${MODULE_ID}`)
            });
        });
        this.mapMarkers.addFoundryHook("refreshNote", (note) => {
            if (note.document.parent?.id !== this.scene.id) return;
            this.updateMarker({ item: note.document, id: note.document.id });
        });
        this.mapMarkers.addFoundryHook("deleteNote", (note) => {
            if (note.parent?.id !== this.scene.id) return;
            this.deleteMarker({ item: note, id: note.id });
        });
        this.mapMarkers.addFoundryHook("updateScene", scene => {
            if (scene.id === this.scene.id) this.updateAll();
        });
        // A permission change need not update the Note document itself.
        for (const hook of ["updateJournalEntry", "deleteJournalEntry", "updateJournalEntryPage",
            "deleteJournalEntryPage", "updateUser"]) {
            this.mapMarkers.addFoundryHook(hook, () => this.updateAll());
        }
    }

    onClick(event, properties = {}) {
        const { id } = properties;
        if (!id || this.dragging?.id) return;
        const item = this.getItem(id);
        if (this._itemVisible({ item }) && item.entry) openJournal(item.entry);
    }
}
