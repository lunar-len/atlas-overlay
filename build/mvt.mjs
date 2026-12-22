// A small Mapbox Vector Tile codec: rounds coordinates to a coarser grid and
// drops properties the map does not read. See build/full-map.mjs.

function read(bytes, visit) {
    let p = 0;
    const varint = () => {
        let result = 0, scale = 1, byte;
        do {
            byte = bytes[p++];
            result += (byte & 127) * scale;
            scale *= 128;
        } while (byte & 128);
        return result;
    };
    while (p < bytes.length) {
        const key = varint(), type = key & 7;
        if (type === 0) visit(key >> 3, varint());
        else if (type === 2) {
            const length = varint();
            visit(key >> 3, bytes.subarray(p, p += length));
        } else throw Error("Unexpected wire type " + type);
    }
}

function readPacked(bytes) {
    const values = [];
    for (let p = 0; p < bytes.length;) {
        let result = 0, scale = 1, byte;
        do {
            byte = bytes[p++];
            result += (byte & 127) * scale;
            scale *= 128;
        } while (byte & 128);
        values.push(result);
    }
    return values;
}

class Writer {
    out = [];
    varint(n) {
        for (; n > 127; n = Math.floor(n / 128)) this.out.push(n % 128 | 128);
        this.out.push(n);
        return this;
    }
    number(field, n) { return this.varint(field << 3).varint(n); }
    bytes(field, data) {
        this.varint(field << 3 | 2).varint(data.length);
        for (const byte of data) this.out.push(byte);
        return this;
    }
    packed(field, values) {
        const w = new Writer();
        for (const n of values) w.varint(n);
        return this.bytes(field, w.out);
    }
}

const unzigzag = n => n % 2 ? -(n + 1) / 2 : n / 2;
const zigzag = n => n < 0 ? -n * 2 - 1 : n * 2;
const POINT = 1, LINE = 2, POLYGON = 3;

function area(ring) {
    let sum = 0;
    ring.forEach(([x, y], i) => {
        const [x2, y2] = ring[(i + 1) % ring.length];
        sum += x * y2 - x2 * y;
    });
    return sum;
}

function decode(commands) {
    const parts = [];
    let x = 0, y = 0;
    for (let i = 0; i < commands.length;) {
        const id = commands[i] & 7, count = Math.floor(commands[i++] / 8);
        if (id === 7) continue;
        for (let n = 0; n < count; n++) {
            x += unzigzag(commands[i++]);
            y += unzigzag(commands[i++]);
            if (id === 1) parts.push([[x, y]]);
            else parts.at(-1).push([x, y]);
        }
    }
    return parts;
}

function encode(parts, type) {
    const out = [];
    let cx = 0, cy = 0;
    const add = ([x, y]) => {
        out.push(zigzag(x - cx), zigzag(y - cy));
        [cx, cy] = [x, y];
    };
    if (type === POINT) {
        out.push(1 | parts.length * 8);
        parts.forEach(([point]) => add(point));
        return out;
    }
    for (const part of parts) {
        out.push(9);
        add(part[0]);
        out.push(2 | (part.length - 1) * 8);
        part.slice(1).forEach(add);
        if (type === POLYGON) out.push(15);
    }
    return out;
}

// Round the way MapLibre does, then drop what collapsed: repeated vertices,
// lines of one point and rings without area, together with their holes.
export function roundGeometry(commands, type, scale) {
    const result = [];
    let skipHoles = false;
    for (const part of decode(commands)) {
        let points = part.map(([x, y]) => [Math.round(x * scale), Math.round(y * scale)]);
        if (type !== POINT)
            points = points.filter((p, i) => !i || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
        if (type === LINE && points.length < 2) continue;
        if (type === POLYGON) {
            const [first, last] = [points[0], points.at(-1)];
            if (points.length > 1 && first[0] === last[0] && first[1] === last[1]) points.pop();
            const outer = area(part) > 0, size = area(points);
            const gone = points.length < 3 || size === 0 || size > 0 !== outer;
            if (outer) skipHoles = gone;
            if (gone || (!outer && skipHoles)) continue;
        }
        result.push(points);
    }
    return result.length ? encode(result, type) : null;
}

export function slimTile(tile, { extent, drop }) {
    const text = new TextDecoder(), out = new Writer();
    read(tile, (field, layer) => {
        if (field !== 3) return;
        let name, oldExtent = 4096;
        const keys = [], values = [], features = [];
        read(layer, (id, data) => {
            if (id === 1) name = data;
            else if (id === 2) features.push(data);
            else if (id === 3) keys.push(text.decode(data));
            else if (id === 4) values.push(data);
            else if (id === 5) oldExtent = data;
        });
        const newExtent = Math.min(oldExtent, extent);
        const keyIds = new Map(), valueIds = new Map(), rows = [];
        const index = (map, key) => map.get(key) ?? (map.set(key, map.size), map.size - 1);
        for (const feature of features) {
            let id, tags = [], type = 0, geometry = [];
            read(feature, (field, data) => {
                if (field === 1) id = data;
                else if (field === 2) tags = readPacked(data);
                else if (field === 3) type = data;
                else if (field === 4) geometry = readPacked(data);
            });
            if (newExtent !== oldExtent) geometry = roundGeometry(geometry, type, newExtent / oldExtent);
            if (!geometry) continue;
            const kept = [];
            for (let i = 0; i < tags.length; i += 2) {
                const key = keys[tags[i]];
                if (!drop.has(key)) kept.push(index(keyIds, key), index(valueIds, tags[i + 1]));
            }
            const row = new Writer();
            if (id !== undefined) row.number(1, id);
            if (kept.length) row.packed(2, kept);
            rows.push(row.number(3, type).packed(4, geometry).out);
        }
        if (!rows.length) return;
        const w = new Writer().number(15, 2).bytes(1, name);
        for (const row of rows) w.bytes(2, row);
        for (const key of keyIds.keys()) w.bytes(3, new TextEncoder().encode(key));
        for (const i of valueIds.keys()) w.bytes(4, values[i]);
        out.bytes(3, w.number(5, newExtent).out);
    });
    return Buffer.from(out.out);
}
