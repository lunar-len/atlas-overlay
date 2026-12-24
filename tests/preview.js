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
window.game = {user:{isGM:true},users:{getDesignatedUser:()=>({isSelf:true})},world:{id:"preview"},modules:new Map(),settings:{get:(_id,key)=>settings[key],set:async (_id,key,value)=>{settings[key]=value;app.overlay.refreshRegionsShown();}},
    i18n:{lang,localize:k=>texts[k] ?? k,format:(k,data)=>texts[k].replace(/\{(\w+)\}/g,(_,name)=>data[name])}};
window.canvas = {};
const hooks = [];
window.Hooks = { on(name, fn) { if (name === "updateScene") hooks.push(fn); }, off() {}, call() {} };
class ForcedDeletion {}
// A world folder in memory, for the key of hidden regions.
const files = new Map();
const FilePicker = {createDirectory:async()=>{},configurePath:async()=>{},browse:async()=>({files:[...files.keys()],private:true}),
    upload:async (_source,folder,file)=>{files.set(`${folder}/${file.name}`,URL.createObjectURL(file));return {path:`${folder}/${file.name}`};}};
window.foundry = {data:{operators:{ForcedDeletion}},applications:{apps:{FilePicker:{implementation:FilePicker}}},utils: { getRoute: path => files.get(path) ?? path, deepClone: value => structuredClone(value), randomID: () => Math.random().toString(36).slice(2),
    hasProperty: (object, path) => path.split(".").reduce((value, key) => value?.[key], object) !== undefined }};
Math.clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const regions = {
    exact:{shape:"circle",lng:-7,lat:35,radius:100,label:"100 km",showLabel:true},
    large:{shape:"circle",lng:0,lat:30,radius:1500,label:"1500 km",color:"#2f8f5b",borderColor:"#14532d",borderStyle:"dashed",borderWidth:3},
    meridian:{shape:"polygon",points:[[165,20],[-165,25],[-160,-10],[170,-15]],label:"Across 180°",color:"#c2410c",borderColor:"#7c2d12",borderWidth:4},
    pole:{shape:"circle",lng:40,lat:78,radius:2000,label:"Around the pole",color:"#0ea5e9",borderColor:"#0369a1"},
    bent:{shape:"polygon",points:[[30,0],[60,0],[60,30],[55,30],[55,5],[35,5],[35,30],[30,30]],label:"Bent",color:"#eab308",borderColor:"#854d0e",borderStyle:"dashed",journalId:null},
};
const hiddenRegions = {}, flags = {regions,hiddenRegions};
const scene = {id:"preview",tokens:[],notes:[],padding:0,width:4000,height:2000,grid:{sizeX:0},
    getFlag: (_id,key) => flags[key] ?? (key==="paths" ?
    [{id:"p",label:"Route",points:[[-7,35],[0,38]],totalDistance:707}] :
    [{id:"m",label:"Atlas",lng:-7,lat:35,showLabel:true}]),
    // Enough of Foundry to create, move and delete regions until the page is closed.
    async update(changes) {
        for (const [key,records] of Object.entries(changes.flags["atlas-overlay"])) for (const [id,value] of Object.entries(records))
            if (value instanceof ForcedDeletion) delete flags[key][id];
            else flags[key][id] = typeof value === "string" ? value : {...flags[key][id],...value};
        for (const fn of hooks) fn(scene,changes);
    }};
game.scenes = {contents:[scene]};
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
        // Encrypted like in Foundry. A player sees no trace of it.
        if (!view) markers.regions.create({shape:"circle",lng:-20,lat:42,radius:300,label:"Secret cult",color:"#dc2626",borderColor:"#7f1d1d",hidden:true});
        map.once("idle", () => {
            const features = map.queryRenderedFeatures();
            log("Features: " + features.length + " / layers: " +
                [...new Set(features.map(f=>f.layer.id))].filter(id=>/^(custom|path|region)/.test(id)).join(", "));
        });
        return markers;
    }, (state,type,prepared) => log([state,type,prepared?.version].filter(Boolean).join(" ")));
app.start();
