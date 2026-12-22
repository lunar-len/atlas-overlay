"""Generate a small two-part MLT map for tests/preview.py, without Internet access."""
from pathlib import Path
import gzip
import json
import shutil
import struct
import zlib

root = Path(__file__).resolve().parents[1]
folder = root / "dist/fixture"
version = 1797940800
base = folder / str(version)
base.mkdir(parents=True, exist_ok=True)
(folder / "latest.json").write_text(str(version), encoding="utf-8")
# A single polygon from the MapLibre Tile Specification reference test data.
# https://github.com/maplibre/maplibre-tile-spec
polygon = bytes.fromhex("3601056c6179657280200300040a036b657910020101010430020101023202010101330201010313420606060c0a0c182c10600102ff01")
encoder = zlib.compressobj(wbits=-15)
tile = encoder.compress(polygon) + encoder.flush()
directory = gzip.compress(bytes([1, 0, 1, len(tile), 1]), mtime=0)
start = 16384
end = start + len(tile)
archive = bytearray(start)
archive[:8] = b"PMTiles\x03"
struct.pack_into("<11Q", archive, 8, 127, len(directory), end, 0, end, 0, start, len(tile), 1, 1, 1)
archive[96:102] = bytes([1, 2, 0, 6, 0, 0])
struct.pack_into("<4i", archive, 102, -1800000000, -850511287, 1800000000, 850511287)
archive[127:127+len(directory)] = directory
archive.extend(tile)
cut = start + 11
(base / "golarion-0.pmtiles").write_bytes(archive[:cut])
(base / "golarion-1.pmtiles").write_bytes(archive[cut:])
style = {
    "version": 8, "sources": {"golarion": {"type": "vector", "encoding": "mlt", "sparse": True}},
    "layers": [
        {"id": "background", "type": "background", "paint": {"background-color": "#436783"}},
        {"id": "fill_geometry", "type": "fill", "source": "golarion", "source-layer": "geometry",
         "paint": {"fill-color": "#ffffff"}},
        {"id": "location-icons", "type": "circle", "source": "golarion", "source-layer": "locations"},
        {"id": "test-polygon", "type": "fill", "source": "golarion", "source-layer": "layer",
         "paint": {"fill-color": "#99c9a3"}},
    ],
}
(base / "style.json").write_text(json.dumps(style), encoding="utf-8")
data = root / "lib/pathfinder-wiki-maps/data"
shutil.copytree(data / "fonts", base / "fonts", dirs_exist_ok=True)
(base / "sprites").mkdir(exist_ok=True)
for name in ["sprites.json", "sprites.png"]:
    shutil.copyfile(data / name, base / "sprites" / name)
