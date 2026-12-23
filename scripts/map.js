import { MODULE_ID } from "./constants.js";
import { candidates, prepareMap } from "./tiles/providers.js";

export const projection = ["interpolate", ["linear"], ["zoom"], 4, "vertical-perspective", 5, "mercator"];

export function mapSettings() {
    const get = key => game.settings.get(MODULE_ID, key);
    return { mode: get("mapSource"), local: get("mapLocalFile"), proxy: get("mapProxy"),
        installed: id => game.modules.has(id) };
}

// The overview is a fallback too when no map is installed. It is the wanted map
// only if the GM cleared Map File.
export function isFallback(type, settings) {
    const [wanted] = candidates(settings);
    return type !== wanted.type || (type === "overview" && !!settings.local?.trim());
}

// A missing map module is a setup problem that only the GM can fix.
export function fallbackMessage(type, isGM) {
    return "ATLAS.notification." + (type === "overview" && isGM ? "overview" : "fallback");
}

// All that decides which map is drawn and what is said about it. An address of
// a proxy that is not in use, for example, changes nothing.
const plan = settings => JSON.stringify([candidates(settings), !!settings.local?.trim()]);

export function createMap({ engine, style }, container, view) {
    const map = new engine.Map({
        container, hash: "location", center: view?.center ?? [20, 20], zoom: view?.zoom ?? 3,
        // The interface of Foundry covers the corners. The settings name the authors.
        attributionControl: false, pitchWithRotate: false, style
    });
    map.keyboard.disable();
    map.dragRotate.disable();
    map.on("style.load", () => {
        map.setProjection({ type: view?.is2D ? "mercator" : projection });
        Hooks.call(MODULE_ID + ".style.load", map);
    });
    return map;
}

// One session per canvas, including while requests are pending. A failed
// candidate never installs Foundry listeners or leaves a second WebGL map.
export class MapSession {
    constructor(container, settings, attach, report, prepare = prepareMap) {
        this.container = container;
        this.settings = settings;
        this.queue = candidates(settings);
        this.attach = attach;
        this.report = report;
        this.prepare = prepare;
        this.closed = false;
    }

    clear() {
        this.attempt?.abort();
        clearTimeout(this.timer);
        if (this.overlay) this.overlay.destroy();
        else this.map?.remove();
        this.overlay = this.map = null;
    }

    close() {
        this.closed = true;
        clearTimeout(this.changeTimer);
        this.clear();
    }

    // Rebuilding the overlay closes scene dialogs. Keep unsaved work alive
    // until the GM finishes drawing, dragging or editing.
    get busy() {
        const current = this.overlay;
        return !!(current && (current.isPathDrawing || current.dialogs?.windows.size || current.markers?.some(m => m.dragging?.id)));
    }

    // Where the next map opens, so that the user stays in the same place.
    get nextView() {
        return this.overlay ? { center: this.map.getCenter(), zoom: this.map.getZoom(), is2D: this.overlay.is2D } : this.view;
    }

    // The GM saved the map settings. Every client draws another map without a
    // reload. The first time that a world saves its settings, Foundry reports all
    // of them, also the ones that stayed the same. A choice can also be taken back
    // while it waits. In both cases the map is already the right one.
    change(settings) {
        clearTimeout(this.changeTimer);
        if (this.closed) return;
        if (plan(settings) === plan(this.settings)) {
            this.waiting = false;
            return;
        }
        if (this.busy) {
            if (!this.waiting) this.report("waiting");
            this.waiting = true;
            this.changeTimer = setTimeout(() => this.change(settings), 500);
            return;
        }
        this.settings = settings;
        this.queue = candidates(settings);
        this.start(this.nextView);
    }

    async start(view) {
        if (this.closed) return;
        this.view = view;
        this.clear();
        this.pending = this.waiting = false;
        const candidate = this.queue.shift();
        if (!candidate) {
            this.report("failed");
            return;
        }
        const { signal } = this.attempt = new AbortController();
        const fail = err => {
            if (signal.aborted) return;
            if (this.busy) {
                if (!this.pending) this.report("pending", candidate.type);
                this.pending = true;
                clearTimeout(this.timer);
                this.timer = setTimeout(() => fail(err), 500);
                return;
            }
            console.warn("Atlas Overlay | " + candidate.type, err);
            this.start(this.nextView);
        };
        this.report("loading", candidate.type);
        // Browsers do not draw hidden tabs, so a healthy map cannot finish
        // loading there. Start the countdown whenever the page becomes visible.
        const countdown = () => {
            clearTimeout(this.timer);
            if (!document.hidden) this.timer = setTimeout(() => fail(Error("Map load timeout")), 40000);
        };
        document.addEventListener("visibilitychange", countdown, { signal });
        countdown();
        try {
            const prepared = await this.prepare(candidate, signal);
            if (signal.aborted) return;
            const map = this.map = createMap(prepared, this.container, view);
            let errors = 0;
            map.on("error", event => {
                if (signal.aborted) return;
                const err = event.error ?? event;
                console.warn("Atlas Overlay | MapLibre", err);
                // Ignore unrelated user image errors and sparse tiles. Multiple
                // consecutive basemap errors after startup trigger a failover.
                if (event.sourceId && event.sourceId !== "golarion") return;
                if (!this.overlay || (event.sourceId === "golarion" && ++errors >= 3)) {
                    queueMicrotask(() => fail(err));
                }
            });
            map.on("sourcedata", event => {
                if (event.sourceId === "golarion" && event.tile?.state === "loaded") errors = 0;
            });
            map.once("load", () => {
                if (signal.aborted) return;
                document.removeEventListener("visibilitychange", countdown);
                clearTimeout(this.timer);
                try {
                    this.overlay = this.attach(map, prepared.lookup, view);
                    this.report("ready", candidate.type, prepared);
                } catch (error) {
                    fail(error);
                }
            });
        } catch (err) { fail(err); }
    }
}
