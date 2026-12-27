import { bearing, destination, distance } from "../../lib/turf/turf-bundle.js";

// A circle must stay smaller than half the planet. A larger one could hold both
// poles, and its inside would be the outside of the line that is drawn.
export const MAX_RADIUS = 10000;
// Enough to look round at every zoom: 100 km across are off by a few meters.
const STEPS = 360;
const RAD = Math.PI / 180;
// The edge of the map, about 85° north and south. MapLibre draws nothing beyond.
const EDGE = Math.PI;
const EARTH = 6371.0088;

// A longitude in range stays exactly as it is, without a rounding error.
export const wrapLng = lng => lng >= -180 && lng < 180 ? lng : ((lng + 180) % 360 + 360) % 360 - 180;
// The copy of a meridian that is closest to another one, so 179° and -179° are neighbors.
const nearLng = (lng, to) => lng + 360 * Math.round((to - lng) / 360);

// Edges are straight on the flat map, as those of paths are. Cut and measure there.
const toFlat = lat => Math.asinh(Math.tan(lat * RAD));
const toLat = y => Math.atan(Math.sinh(y)) / RAD;
const toLngLat = ([x, y]) => [x, toLat(y)];

/** Kilometers along the surface, on the same planet as the length of a path. */
export function distanceKm(from, to) {
    return distance(from, to, { units: "kilometers" });
}

const isPosition = position => Array.isArray(position) && position.length >= 2 && position.slice(0, 2).every(Number.isFinite);

/** Bring the fields of a shape into range. Fields that are missing stay missing. */
export function cleanShape(shape) {
    const clean = { ...shape };
    const lat = value => Math.min(90, Math.max(-90, value));
    if (Number.isFinite(shape.lng)) clean.lng = wrapLng(shape.lng);
    if (Number.isFinite(shape.lat)) clean.lat = lat(shape.lat);
    if (Number.isFinite(shape.radius)) clean.radius = Math.min(MAX_RADIUS, shape.radius);
    if (Array.isArray(shape.points) && shape.points.every(isPosition))
        clean.points = shape.points.map(point => [wrapLng(point[0]), lat(point[1])]);
    return clean;
}

export function isShape(shape) {
    if (shape?.shape === "circle") return isPosition([shape.lng, shape.lat]) && Number.isFinite(shape.radius) && shape.radius > 0;
    return shape?.shape === "polygon" && Array.isArray(shape.points) && shape.points.length >= 3 && shape.points.every(isPosition);
}

function corners({ shape, lng, lat, radius, points }) {
    if (shape !== "circle") return points;
    return Array.from({ length: STEPS }, (_, i) =>
        destination([lng, lat], Math.min(MAX_RADIUS, radius), i * 360 / STEPS, { units: "kilometers" }).geometry.coordinates);
}

// Follow the corners without a jump at the 180th meridian. Longitudes can leave
// the usual range, and MapLibre draws such a shape on both sides of the map.
function follow(points) {
    const line = [];
    for (const [lng, lat] of points) line.push([line.length ? nearLng(lng, line.at(-1)[0]) : wrapLng(lng), toFlat(lat)]);
    return line;
}

const cutAt = ([x1, y1], [x2, y2], y) => [x1 + (x2 - x1) * (y - y1) / (y2 - y1), y];

function cutRing(ring, side) {
    const inside = ([, y]) => y * side <= EDGE;
    return ring.flatMap((point, i) => {
        const last = ring.at(i - 1), cut = inside(point) !== inside(last) ? [cutAt(last, point, EDGE * side)] : [];
        return inside(point) ? [...cut, point] : cut;
    });
}

function cutLine(line) {
    const parts = [];
    let part = null;
    for (let i = 1; i < line.length; i++) {
        let [from, to] = [line[i - 1], line[i]];
        const beyond = [1, -1].some(side => from[1] * side > EDGE && to[1] * side > EDGE);
        if (beyond) { part = null; continue; }
        const [first, last] = [from, to];
        for (const side of [1, -1]) {
            if (first[1] * side > EDGE) { from = cutAt(first, last, EDGE * side); part = null; }
            if (last[1] * side > EDGE) to = cutAt(first, last, EDGE * side);
        }
        if (!part) parts.push(part = [from]);
        part.push(to);
        if (to !== last) part = null;
    }
    return parts;
}

// Where a horizontal line enters and leaves the ring, from west to east.
function crossings(ring, y) {
    return ring.flatMap((point, i) => {
        const last = ring.at(i - 1);
        return (last[1] > y) !== (point[1] > y) ? [cutAt(last, point, y)[0]] : [];
    }).sort((a, b) => a - b);
}

// Square kilometers on the planet. sin(latitude) is tanh(y) on the flat map.
function areaOf(ring) {
    const depth = y => Math.log(Math.cosh(y));
    return Math.abs(ring.reduce((sum, [x2, y2], i) => {
        const [x1, y1] = ring.at(i - 1), rise = y2 - y1;
        return sum + (x2 - x1) * RAD * (Math.abs(rise) < 1e-6 ? Math.tanh(y1) : (depth(y2) - depth(y1)) / rise);
    }, 0)) * EARTH ** 2;
}

// The middle of the area, or the widest place nearby if that lies outside. Halves of
// a crossed polygon can cancel each other out: it has a place, but no such middle.
function middle(ring) {
    let area = 0, x = 0, y = 0;
    const [ox, oy] = ring[0];
    ring.forEach((point, i) => {
        const last = ring.at(i - 1);
        const [x1, y1, x2, y2] = [last[0] - ox, last[1] - oy, point[0] - ox, point[1] - oy], cross = x1 * y2 - x2 * y1;
        area += cross;
        x += (x1 + x2) * cross;
        y += (y1 + y2) * cross;
    });
    const center = area && [ox + x / (3 * area), oy + y / (3 * area)];
    const heights = ring.map(point => point[1]), low = Math.min(...heights), high = Math.max(...heights);
    if (center && crossings(ring, center[1]).filter(edge => edge < center[0]).length % 2) return center;
    let best = ring[0], width = 0;
    for (let i = 1; i < 16; i++) {
        const y = low + (high - low) * i / 16, edges = crossings(ring, y);
        for (let j = 1; j < edges.length; j += 2) if (edges[j] - edges[j - 1] > width) {
            width = edges[j] - edges[j - 1];
            best = [(edges[j] + edges[j - 1]) / 2, y];
        }
    }
    return best;
}

/**
 * What to draw for a circle or a polygon, or null if the record is damaged or the
 * whole shape lies beyond the edge of the map.
 * @returns {{fill: object, border: object, center: [number, number], area: number} | null} two GeoJSON
 *   geometries, the place of the label and the size in square kilometers
 */
export function regionGeometry(record) {
    if (!isShape(record)) return null;
    const line = follow(corners(record)), [first] = line;
    // Once around the planet: the shape holds a pole. Close it along the pole.
    const end = nearLng(first[0], line.at(-1)[0]);
    const pole = Math.sign(record.shape === "circle" ? record.lat : line.reduce((sum, [, y]) => sum + y, 0)) || 1;
    const around = end !== first[0] ? [[end, first[1]], [end, 4 * EDGE * pole], [first[0], 4 * EDGE * pole]] : [];
    const whole = [...line, ...around], ring = cutRing(cutRing(whole, 1), -1);
    if (ring.length < 3) return null;
    // Begin and end in the middle of an edge, where the joint is invisible.
    const [x, y] = line[1], half = [(first[0] + x) / 2, (first[1] + y) / 2];
    const border = cutLine([half, ...line.slice(1), [end, first[1]], [half[0] + end - first[0], half[1]]]);
    const center = record.shape === "circle" ? [record.lng, record.lat] : toLngLat(middle(ring));
    return {
        fill: { type: "Polygon", coordinates: [[...ring, ring[0]].map(toLngLat)] },
        border: { type: "MultiLineString", coordinates: border.map(part => part.map(toLngLat)) },
        center: [wrapLng(center[0]), center[1]],
        area: areaOf(whole)
    };
}

/** The open line through the corners of a polygon that is still being drawn. */
export function openLine(points) {
    return { type: "MultiLineString", coordinates: cutLine(follow(points)).map(part => part.map(toLngLat)) };
}

/**
 * Turn a shape on the planet so that `from` comes to `to`. Distances stay the
 * same, while the same shift in degrees would change the size.
 */
export function moveShape(record, from, to) {
    const move = point => {
        const [lng, lat] = destination(to, distanceKm(from, point), bearing(from, point), { units: "kilometers" }).geometry.coordinates;
        return [wrapLng(lng), lat];
    };
    if (record.shape !== "circle") return { points: record.points.map(move) };
    const [lng, lat] = move([record.lng, record.lat]);
    return { lng, lat };
}
