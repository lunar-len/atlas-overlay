// How Foundry saves the flags of a scene, for the tests that change them and for the preview.
export const clone = data => JSON.parse(JSON.stringify(data));
export const hasProperty = (object, path) => path.split(".").reduce((value, key) => value?.[key], object) !== undefined;
export class ForcedDeletion {}

// Nested objects are merged, everything else is replaced, arrays too.
export function merge(target, changes) {
    for (const [key, value] of Object.entries(changes)) {
        if (value instanceof ForcedDeletion) delete target[key];
        else if (value?.constructor === Object) merge(target[key] ??= {}, value);
        else target[key] = clone(value);
    }
}

/**
 * A scene that waits a moment before it saves, and then tells every open map who changed
 * what. `overtaking` holds changes of another GM, as [flags, options]. The server gets one
 * of them just before each change of ours, too late for ours to know about it.
 */
export function testScene(flags, { id = "s", watchers = [], ...rest } = {}) {
    const save = (changes, options, userId) => {
        merge({ flags: { "atlas-overlay": flags } }, changes);
        for (const fn of [...watchers]) fn(scene, changes, options, userId);
    };
    const scene = { id, writes: [], overtaking: [], ...rest, getFlag: (_id, key) => flags[key], async update(changes, options = {}) {
        if (`${Object.keys(changes)} ${Object.keys(changes.flags)}` !== "flags atlas-overlay") throw Error("Atlas changes only its own flags");
        scene.writes.push(changes.flags["atlas-overlay"]);
        await Promise.resolve();
        if (scene.offline) throw Error("offline");
        const theirs = scene.overtaking.shift();
        if (theirs) save({ flags: { "atlas-overlay": theirs[0] } }, theirs[1] ?? {}, "other");
        save(changes, options, game.user.id);
    } };
    return scene;
}
