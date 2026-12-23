// A stand-in for the few parts of the DOM that the settings window uses.
const parts = /^([\w-]+)?((?:[.#][\w-]+|\[[\w-]+(?:="[^"]*")?\])*)$/;

export class TestElement extends EventTarget {
    constructor(tag) {
        super();
        Object.assign(this, { tag, parentNode: null, childNodes: [], attributes: {}, dataset: {}, className: "", type: "", hidden: false, disabled: false });
    }

    get children() { return this.childNodes.filter(node => node instanceof TestElement); }
    get options() { return this.querySelectorAll("option"); }
    get isConnected() { return this === document.body || !!this.parentNode?.isConnected; }
    get textContent() { return this.childNodes.map(node => node.textContent ?? node).join(""); }
    set textContent(text) { this.childNodes = [String(text)]; }
    get classList() {
        const names = new Set(this.className.split(/\s+/).filter(Boolean));
        return { contains: name => names.has(name), toggle: (name, on) => {
            on ? names.add(name) : names.delete(name);
            this.className = [...names].join(" ");
        } };
    }
    // As in a browser, a list cannot take a value that it does not offer.
    get value() { return this.tag !== "select" ? this.text ?? "" : this.options.some(o => o.value === this.text) ? this.text : ""; }
    set value(text) { this.text = String(text); }

    remove() {
        if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter(node => node !== this);
        this.parentNode = null;
    }
    insertBefore(node, next) {
        node.remove?.();
        this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, node);
        if (node instanceof TestElement) node.parentNode = this;
    }
    append(...nodes) { for (const node of nodes) this.insertBefore(node); }
    appendChild(node) { this.insertBefore(node); }
    before(node) { this.parentNode.insertBefore(node, this); }

    matches(selector) {
        const [, tag, rest] = selector.match(parts) ?? (() => { throw Error("Selector " + selector); })();
        return (!tag || tag === this.tag) && (rest.match(/[.#][\w-]+|\[[^\]]+\]/g) ?? []).every(part => {
            if (part[0] === ".") return this.classList.contains(part.slice(1));
            if (part[0] === "#") return this.id === part.slice(1);
            const [, key, value] = part.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
            const own = key === "name" ? this.name : this.attributes[key];
            return own !== undefined && (value === undefined || own === value);
        });
    }
    querySelectorAll(selector) {
        return this.children.flatMap(node => [...node.matches(selector) ? [node] : [], ...node.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest(selector) ?? null; }

    set innerHTML(html) {
        this.childNodes = [];
        let place = this;
        for (const [, end, tag, attributes, text] of html.matchAll(/<(\/)?(\w+)([^>]*)>|([^<]+)/g)) {
            if (text !== undefined) { if (text.trim()) place.append(text); continue; }
            if (end) { place = place.parentNode; continue; }
            const node = document.createElement(tag);
            for (const [, key, value = ""] of attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
                node.attributes[key] = value;
                if (key === "class") node.className = value;
                else if (["id", "name", "type", "value"].includes(key)) node[key] = value;
            }
            place.append(node);
            if (tag !== "input") place = node;
        }
    }
}

export function testDocument() {
    const body = new TestElement("body");
    return Object.assign(new EventTarget(), {
        hidden: false, body, createElement: tag => new TestElement(tag),
        querySelectorAll: selector => body.querySelectorAll(selector), getElementById: id => body.querySelector("#" + id)
    });
}
