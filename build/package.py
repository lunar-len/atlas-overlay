"""Build the module, proxy examples and optionally the full map module."""
import argparse
import json
import shutil
from pathlib import Path
from struct import unpack_from
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

root = Path(__file__).resolve().parents[1]
dist = root / "dist"
data = "lib/pathfinder-wiki-maps/data/"
manifest = json.loads((root / "module.json").read_text(encoding="utf-8"))
version = manifest["version"]


def validate_map(path, overview=False):
    with path.open("rb") as f:
        header = f.read(127)
    if len(header) != 127 or header[:8] != b"PMTiles\x03" or header[99] != 1:
        raise ValueError(f"{path.name} must be a PMTiles v3 MVT archive")
    if overview and (header[100:102] != bytes([0, 5]) or path.stat().st_size < 8000000):
        raise ValueError("Invalid overview zoom range or size")
    if sum(unpack_from("<QQ", header, 56)) != path.stat().st_size:
        raise ValueError(f"Truncated or unexpected data in {path.name}")
    return header


def bundle(prefix, files, version=version, packed=(".pmtiles",)):
    output = dist / f"{prefix}-{version}.zip"
    with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=9) as archive:
        for name, path in sorted(files.items()):
            compression = ZIP_STORED if path.suffix in packed else ZIP_DEFLATED
            archive.write(path, name, compress_type=compression)
    with ZipFile(output) as archive:
        if archive.testzip() is not None or set(archive.namelist()) != set(files):
            raise ValueError(f"Invalid archive {output}")
    print(output.name, output.stat().st_size, "bytes")
    return output


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--map", action="store_true", help="Also package the full map module")
    parser.add_argument("--require-renderer", action="store_true", help="Require vendored MapLibre 6")
    args = parser.parse_args()
    dist.mkdir(exist_ok=True)
    validate_map(root / data / "overview.pmtiles", True)
    required = [
        "module.json", "LICENSE", "NOTICE.md", "README.md", "CHANGELOG.md",
        "lib/maplibre-gl/LICENSE.txt", "lib/turf/LICENSE", "lib/turf/turf-bundle.js",
        "lib/pmtiles/LICENSE", "lib/pmtiles/pmtiles-bundle.js",
        "lib/pathfinder-wiki-maps/src/layers.js", data + "overview.pmtiles",
        data + "sprites.json", data + "sprites.png", data + "stars.webp",
        data + "fonts/NotoSans-Medium/0-255.pbf",
        *manifest["scripts"], *manifest["esmodules"], *manifest["styles"],
        *(lang["path"] for lang in manifest["languages"]),
    ]
    if args.require_renderer or (root / "lib/maplibre-6").exists():
        required.extend("lib/maplibre-6/" + name for name in
                        ["maplibre-gl.mjs", "maplibre-gl-worker.mjs", "LICENSE.txt"])
    else:
        print("Preview build: online renderer loaded on demand from npm")
    files = {name: root / name for name in required}
    for pattern in ["scripts/**/*.js", "styles/**/*.css", data + "fonts/**/*.pbf"]:
        files.update({p.relative_to(root).as_posix(): p for p in root.glob(pattern)})
    if [n for n in files if n.endswith(".pmtiles")] != [data + "overview.pmtiles"]:
        raise ValueError("Only the overview may ship in the module")
    if bundle("atlas-overlay", files).stat().st_size > 15_000_000:
        raise ValueError("Module exceeds size budget")
    bundle("atlas-overlay-server", {name: root / "server" / name for name in
           ["README.md", "atlas-nginx.conf", "atlas-caddy.conf", "check-map.mjs"]})
    if args.map:
        full = dist / "golarion.pmtiles"
        header = validate_map(full)
        if header[97:99] != b"\x02\x01" or header[100:102] != bytes([0, 12]):
            raise ValueError("Build the full map with build/full-map.mjs first")
        source = root / "map-module" / "module.json"
        info = json.loads(source.read_text(encoding="utf-8"))
        # The tiles are not compressed, so the ZIP has to do it.
        bundle(info["id"], {"module.json": source, "NOTICE.md": root / "NOTICE.md",
                            "golarion.pmtiles": full}, info["version"], packed=())
        shutil.copyfile(source, dist / f"{info['id']}.json")


if __name__ == "__main__":
    main()
