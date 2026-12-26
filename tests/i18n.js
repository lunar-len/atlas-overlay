// Like Localization in Foundry: the methods read `this`, so one that is taken
// off game.i18n fails here as it does there.
export class Localization {
    constructor(translations = {}, lang = "en") { Object.assign(this, { translations, lang }); }
    localize(key, data) {
        const text = this.translations[key] ?? key;
        return data ? text.replace(/\{([^}]+)\}/g, (_, name) => data[name]) : text;
    }
    format(key, data) { return this.localize(key, data); }
}
