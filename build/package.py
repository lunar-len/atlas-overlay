"""Build the module, proxy examples and optionally the map modules."""
import argparse
import json
import shutil
from pathlib import Path
from struct import iter_unpack
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

root = Path(__file__).resolve().parents[1]
dist = root / "dist"
data = "lib/pathfinder-wiki-maps/data/"
manifest = json.loads((root / "module.json").read_text(encoding="utf-8"))
version = manifest["version"]
# Folder in dist and how to make it.
maps = {"standard": ("map-standard", "build/smaller-map.mjs standard"),
        "light": ("map-light", "build/smaller-map.mjs light"), "full": ("map", "build/full-map.mjs")}


def validate_map(path, tile_type, zooms, minimum):
    with path.open("rb") as f:
        header = f.read(127)
    if len(header) != 127 or header[:8] != b"PMTiles\x03" or header[99] != tile_type:
        raise ValueError(f"{path.name} must be a PMTiles v3 archive with tiles of type {tile_type}")
    size = path.stat().st_size
    if header[100] != 0 or header[101] not in zooms or size < minimum:
        raise ValueError(f"Invalid zoom range or size of {path.name}")
    # Metadata, leaf directories and tiles come in any order.
    if max(offset + length for offset, length in iter_unpack("<QQ", header[24:72])) != size:
        raise ValueError(f"Truncated or unexpected data in {path.name}")


def bundle(name, files, packed=(".pmtiles",)):
    output = dist / name
    with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=9) as archive:
        for name, path in sorted(files.items()):
            compression = ZIP_STORED if path.suffix in packed else ZIP_DEFLATED
            archive.write(path, name, compress_type=compression)
    with ZipFile(output) as archive:
        if archive.testzip() is not None or set(archive.namelist()) != set(files):
            raise ValueError(f"Invalid archive {output}")
    print(output.name, output.stat().st_size, "bytes")
    return output


def bundle_map(folder, builder):
    if not (folder / "module.json").exists():
        raise ValueError(f"Run {builder} first")
    validate_map(folder / "golarion.pmtiles", 6, range(12, 27), 80_000_000)
    info = json.loads((folder / "module.json").read_text(encoding="utf-8"))
    files = {p.relative_to(folder).as_posix(): p for p in folder.rglob("*") if p.is_file() and p.suffix != ".part"}
    missing = {"LICENSE.txt", "NOTICE.md", "style.json", "search.json", "sprites/sprites.json", "sprites/sprites.png",
               *(f"extra/{i}.json" for i in range(10))} - set(files)
    if missing or not any(name.startswith("fonts/") for name in files):
        raise ValueError(f"Incomplete map folder: {sorted(missing) or 'fonts'}")
    # Neighboring tiles are alike, so the ZIP shrinks the archive once more.
    # Both files are uploaded under the names that the manifest links to.
    bundle(info["download"].rpartition("/")[2], files, packed=())
    shutil.copyfile(folder / "module.json", dist / info["manifest"].rpartition("/")[2])
    return info["version"]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--map", nargs="*", choices=maps, help="Also package these map modules, or all three without a name")
    parser.add_argument("--require-renderer", action="store_true", help="Require vendored MapLibre 6")
    args = parser.parse_args()
    dist.mkdir(exist_ok=True)
    validate_map(root / data / "overview.pmtiles", 1, [5], 8_000_000)
    required = [
        "module.json", "LICENSE", "NOTICE.md", "README.md", "CHANGELOG.md",
        "lib/maplibre-gl/LICENSE.txt", "lib/turf/LICENSE", "lib/turf/turf-bundle.js",
        "lib/tweetnacl/LICENSE", "lib/tweetnacl/tweetnacl-bundle.js",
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
    if bundle(f"atlas-overlay-{version}.zip", files).stat().st_size > 15_000_000:
        raise ValueError("Module exceeds size budget")
    bundle(f"atlas-overlay-server-{version}.zip", {name: root / "server" / name for name in
           ["README.md", "atlas-nginx.conf", "atlas-caddy.conf", "check-map.mjs"]})
    if args.map is not None:
        versions = {bundle_map(dist / maps[name][0], maps[name][1]) for name in args.map or maps}
        if len(versions) != 1:
            raise ValueError("The maps come from different builds, run build/smaller-map.mjs again")


if __name__ == "__main__":
    main()
