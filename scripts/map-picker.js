import { MODULE_ID } from "./constants.js";
import { AUTO, MAPS, candidates, moduleOf } from "./tiles/providers.js";
import { sourceLabel } from "./map-info.js";
import { mapSettings } from "./map.js";

const text = (key, data) => game.i18n.format("ATLAS.mapPicker." + key, data);

// Which entry of the list stands for the stored settings.
export function chosenMap({ mode, local }) {
    if (mode === "proxy" || mode === "direct") return mode;
    const file = local?.trim();
    if (!file) return "overview";
    return file === AUTO ? AUTO : moduleOf(file)?.type ?? "local";
}

// The settings for an entry of the list. An online source and the own file keep
// the path that is there: the first one falls back to it, the second one edits it.
export function settingsFor(choice, { local }) {
    if (choice === "proxy" || choice === "direct") return { mode: choice, local };
    const map = MAPS.find(({ type }) => type === choice);
    return { mode: "local", local: map?.local ?? { [AUTO]: AUTO, overview: "" }[choice] ?? local };
}

// What the entry gives, and which map is drawn if it is not there.
export function describeChoice(choice, settings) {
    const [first, second] = candidates(settings), missing = MAPS.find(({ type, id }) => type === choice && !settings.installed(id));
    const name = map => sourceLabel(map.type);
    if (choice === AUTO) return first.type === "overview" ? text("none") : text("auto", { map: name(first) });
    const parts = [text("about." + choice)];
    if (missing) parts.push(text("missing", { map: name(first === missing ? second : first) }));
    else if (first.type === "proxy" || first.type === "direct") parts.push(text("backup", { map: name(second) }));
    return parts.join(" ");
}

function option(value, label, disabled = false) {
    return Object.assign(document.createElement("option"), { value, disabled, textContent: label });
}

// Map modules that are not on this server. Foundry can only install them on its
// setup screen, from the link that the button copies.
function moreMaps(installed) {
    const missing = MAPS.filter(({ id }) => !installed(id));
    const box = document.createElement("details");
    box.className = "atlas-more-maps";
    box.hidden = !missing.length;
    // Without any map there is something to do. Otherwise one is enough.
    box.open = missing.length === MAPS.length;
    box.append(Object.assign(document.createElement("summary"), { textContent: text("more") }),
        Object.assign(document.createElement("p"), { textContent: text("install") }));
    // The one for most people comes first.
    for (const { type, manifest } of missing.sort((a, b) => (b.type === "standard") - (a.type === "standard"))) {
        const row = document.createElement("p"), button = document.createElement("button");
        Object.assign(button, { type: "button", textContent: text("copy") });
        button.addEventListener("click", async () => {
            await game.clipboard.copyPlainText(manifest);
            ui.notifications.info(text("copied", { map: sourceLabel(type) }));
        });
        row.append(`${sourceLabel(type)}. ${text("about." + type)}`, button);
        box.append(row);
    }
    return box;
}

// One list in the settings window instead of Map Source, Map File and the proxy
// address. It only fills in these fields, so Foundry saves and resets them as
// usual, and they show up again if this code fails.
export function addMapPicker(root) {
    const field = key => root.querySelector(`[name="${MODULE_ID}.${key}"]`);
    const mode = field("mapSource"), local = field("mapLocalFile"), proxy = field("mapProxy");
    if (!mode || !local || !proxy || root.querySelector(".atlas-map-picker")) return;
    const { installed } = mapSettings(), read = () => ({ mode: mode.value, local: local.value, proxy: proxy.value, installed });

    const row = document.createElement("div");
    row.className = "form-group atlas-map-picker";
    // Without a name, Foundry does not take the list for a setting. Its search
    // looks at the entries too, because it also counts the rows hidden below.
    row.innerHTML = `<label for="atlas-map-picker"></label><div class="form-fields"><select id="atlas-map-picker" data-searchable></select></div><p class="hint"></p>`;
    const select = row.querySelector("select"), hint = row.querySelector(".hint");
    row.querySelector("label").textContent = text("name");
    const online = Object.assign(document.createElement("optgroup"), { label: text("online") });
    online.append(...["proxy", "direct"].map(type => option(type, sourceLabel(type))));
    select.append(option(AUTO, text("automatic")),
        ...MAPS.map(({ type, id }) => installed(id) ? option(type, sourceLabel(type)) : option(type, text("absent", { map: sourceLabel(type) }), true)),
        option("overview", sourceLabel("overview")), option("local", sourceLabel("local")), online);
    row.append(moreMaps(installed));

    const show = choice => {
        select.value = choice;
        hint.textContent = describeChoice(choice, read());
        for (const [input, used] of [[mode, false], [local, choice === "local"], [proxy, choice === "proxy"]])
            input.closest(".form-group").classList.toggle("atlas-unused", !used);
    };
    const refresh = () => show(chosenMap(read()));
    // Most entries replace the path in Map File. Keep the path to an own file, also
    // when it is the backup of an online source, for the entry that edits it. An
    // online source takes the map chosen just before it as its backup.
    let own = null;
    const keepOwn = () => { if (chosenMap({ local: local.value }) === "local") own = local.value; };
    keepOwn();
    select.addEventListener("change", () => {
        keepOwn();
        const next = settingsFor(select.value, { local: select.value === "local" ? own ?? local.value : local.value });
        mode.value = next.mode;
        local.value = next.local;
        // The own file has no path yet, so the fields still name another map.
        show(select.value);
    });
    // Typing, browsing and "Reset Defaults" change the fields themselves.
    for (const input of [mode, local]) input.addEventListener("change", refresh);
    refresh();
    (root.querySelector(".atlas-map-info") ?? local.closest(".form-group")).before(row);
}
