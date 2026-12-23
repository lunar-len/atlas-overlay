import { MapSession, projection } from "../scripts/map.js";
import { MapMarkers } from "../scripts/markers-on-globe.js";
import { AUTO, MAPS } from "../scripts/tiles/providers.js";
const output = document.querySelector("#status");
const log = message => output.textContent += " | " + message;
window.ui = { notifications: { warn: log, info: log, error: log }, controls: { render() {} } };
const params = new URLSearchParams(location.search);
// "?lang=ru" and "&units=mi" change the language and the length of the path.
const lang = params.get("lang") ?? "en";
const texts = await (await fetch(`../languages/${lang}.json`)).json();
const settings = {pathStyle:"solid",wikiAccess:"all",distanceUnits:params.get("units") ?? "km"};
window.game = {user:{isGM:true},settings:{get:(_id,key)=>settings[key]},
    i18n:{lang,localize:k=>texts[k] ?? k,format:(k,data)=>texts[k].replace(/\{(\w+)\}/g,(_,name)=>data[name])}};
window.canvas = {};
window.Hooks = { on() {}, off() {}, call() {} };
window.foundry = {utils: { deepClone: value => structuredClone(value) }};
Math.clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const scene = {id:"preview",tokens:[],notes:[],padding:0,width:4000,height:2000,grid:{sizeX:0},
    getFlag: (_id,key) => key==="paths" ?
    [{id:"p",label:"Route",points:[[-7,35],[0,38]],totalDistance:707}] :
    [{id:"m",label:"Atlas",lng:-7,lat:35,showLabel:true}]};
const mode = params.get("source") ?? "local";
// "?map=full" draws a map module from dist/, "&at=-1,35,10" sets zoom, latitude and longitude.
const shown = MAPS.find(map => map.type === params.get("map"));
const local = shown ? AUTO : params.has("full") ? "modules/atlas-overlay/lib/pathfinder-wiki-maps/data/golarion.pmtiles" : "";
const [zoom, lat, lng] = (params.get("at") ?? "4,35,-7").split(",").map(Number);
const app = window.app = new MapSession(document.querySelector("#maplibre-container"),
    {mode,proxy:params.has("fixture")?"/atlas-map/":"/unconfigured/",local,installed:id=>id===shown?.id},
    (map,lookup,view) => {
        if (!view) map.jumpTo({center:[lng,lat],zoom});
        const markers = new MapMarkers(map, scene, projection, lookup, view);
        document.getElementById("projection").onclick = () => markers.toggleProjection();
        map.once("idle", () => {
            const features = map.queryRenderedFeatures();
            log("Features: " + features.length + " / layers: " +
                [...new Set(features.map(f=>f.layer.id))].filter(id=>id.startsWith("custom") || id.startsWith("path")).join(", "));
        });
        return markers;
    }, (state,type,prepared) => log([state,type,prepared?.version].filter(Boolean).join(" ")));
app.start();
