import { MapSession, projection } from "../scripts/map.js";
import { MapMarkers } from "../scripts/markers-on-globe.js";
const output = document.querySelector("#status");
const log = message => output.textContent += " | " + message;
window.ui = { notifications: { warn: log, info: log, error: log }, controls: { render() {} } };
window.game = {user:{isGM:true},settings:{get:()=> "solid"},i18n:{localize:k=>k}};
window.canvas = {};
window.Hooks = { on() {}, off() {}, call() {} };
window.foundry = {utils: { deepClone: value => structuredClone(value) }};
Math.clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const scene = {id:"preview",tokens:[],notes:[],padding:0,width:4000,height:2000,grid:{sizeX:0},
    getFlag: (_id,key) => key==="paths" ?
    [{id:"p",label:"Route",points:[[-7,35],[0,38]],totalDistance:707}] :
    [{id:"m",label:"Atlas",lng:-7,lat:35,showLabel:true}]};
const params = new URLSearchParams(location.search);
const mode = params.get("source") ?? "local";
const app = new MapSession(document.querySelector("#maplibre-container"),
    {mode,proxy:params.has("fixture")?"/atlas-map/":"/unconfigured/",local:params.has("full")?"modules/atlas-overlay/lib/pathfinder-wiki-maps/data/golarion.pmtiles":""},
    (map,lookup) => {
        map.jumpTo({center:[-7,35],zoom:4});
        const markers = new MapMarkers(map, scene, projection, lookup);
        document.getElementById("projection").onclick = () => markers.toggleProjection();
        map.once("idle", () => {
            const features = map.queryRenderedFeatures();
            log("Features: " + features.length + " / layers: " +
                [...new Set(features.map(f=>f.layer.id))].filter(id=>id.startsWith("custom") || id.startsWith("path")).join(", "));
        });
        return markers;
    }, (state,type,prepared) => log([state,type,prepared?.version].filter(Boolean).join(" ")));
app.start();
