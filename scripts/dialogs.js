// One registry per canvas. Reserve keys before render so fast clicks cannot
// create a second window, and never re-render a form merely to raise it.
export class SceneDialogs {
    windows = new Map();
    closed = false;

    // A callback that returns false keeps its window open, so that nothing typed is lost.
    open(key, { title, content, buttons, default: primary, render, close, width, modal = false }) {
        if (this.closed) return;
        const existing = this.windows.get(key);
        if (existing) {
            if (existing.rendered) {
                if (existing.minimized) existing.maximize();
                existing.bringToFront();
            }
            return existing;
        }
        const dialog = new foundry.applications.api.DialogV2({
            window: { title },
            position: { width: width ?? 440 },
            modal,
            content,
            form: { closeOnSubmit: false },
            buttons: Object.entries(buttons).map(([action, { label, callback }]) => ({
                action, label, default: primary === action,
                callback: async (_event, button) => {
                    if (!this.closed && await callback?.($(button.form)) === false) return;
                    if (dialog.rendered) await dialog.close();
                }
            }))
        });
        this.windows.set(key, dialog);
        const forget = () => {
            if (this.windows.get(key) !== dialog) return;
            this.windows.delete(key);
            close?.();
        };
        dialog.addEventListener("close", forget, { once: true });
        dialog.addEventListener("render", () => {
            if (this.closed) dialog.close();
            else render?.($(dialog.element), dialog);
        });
        dialog.render({ force: true }).catch(err => {
            forget();
            console.error("Atlas Overlay dialog failed to render", err);
            ui.notifications.error(err.message);
        });
        return dialog;
    }

    async confirm(key, title, content) {
        if (this.closed) return false;
        const existing = this.windows.get(key);
        if (existing) {
            if (existing.rendered) existing.bringToFront();
            return false;
        }
        return new Promise(resolve => {
            this.open(key, {
                title, content, modal: true, default: "no",
                buttons: {
                    no: { label: game.i18n.localize("No") },
                    yes: { label: game.i18n.localize("Yes"), callback: () => resolve(true) }
                },
                close: () => resolve(false)
            });
        });
    }

    closeAll() {
        this.closed = true;
        for (const dialog of this.windows.values()) {
            if (dialog.rendered) dialog.close();
        }
    }
}
