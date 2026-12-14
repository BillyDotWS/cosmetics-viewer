"""Downloads the Minecraft textures and mob models the 3D viewer needs.

Mojang's assets are not redistributed in this repository; they are pulled at
build time into web/public/mc/ (git-ignored).

  java/     item, block, entity, particle textures from the Java client jar
  bedrock/  entity geometry (.geo.json), entity definitions and textures from
            Mojang/bedrock-samples

Usage: python scripts/fetch_assets.py [minecraft version, default latest release]
"""

import io
import json
import re
import shutil
import struct
import sys
import urllib.request
import zipfile
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "web" / "public" / "mc"
MANIFEST = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"
BEDROCK_ZIP = "https://codeload.github.com/Mojang/bedrock-samples/zip/refs/heads/main"
JAVA_DIRS = ("item/", "block/", "entity/", "particle/", "misc/")
BEDROCK_DIRS = ("resource_pack/models/entity/", "resource_pack/entity/", "resource_pack/textures/entity/")


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "cosmetics-viewer-build"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def java(version: str | None) -> None:
    manifest = json.loads(fetch(MANIFEST))
    version = version or manifest["latest"]["release"]
    entry = next(v for v in manifest["versions"] if v["id"] == version)
    client = json.loads(fetch(entry["url"]))["downloads"]["client"]["url"]
    jar = zipfile.ZipFile(io.BytesIO(fetch(client)))
    prefix = "assets/minecraft/textures/"
    count = 0
    for name in jar.namelist():
        if not name.startswith(prefix) or not name.endswith((".png", ".mcmeta")):
            continue
        rel = name[len(prefix):]
        if not rel.startswith(JAVA_DIRS):
            continue
        dest = OUT / "java" / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(jar.read(name))
        count += 1
    (OUT / "java" / "VERSION").write_text(version)
    print(f"java {version}: {count} files")


def bedrock() -> None:
    archive = zipfile.ZipFile(io.BytesIO(fetch(BEDROCK_ZIP)))
    root = archive.namelist()[0].split("/")[0] + "/"
    count = 0
    for name in archive.namelist():
        rel = name[len(root):]
        if name.endswith("/") or not rel.startswith(BEDROCK_DIRS):
            continue
        if not rel.endswith((".json", ".png", ".tga")):
            continue
        dest = OUT / "bedrock" / rel[len("resource_pack/"):]
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(archive.read(name))
        count += 1
    print(f"bedrock: {count} files")


def read_json(path: Path):
    text = path.read_text(encoding="utf-8-sig")
    text = re.sub(r"^\s*//.*$", "", text, flags=re.M)
    return json.loads(text)


def geometry_index(models: Path) -> dict[str, dict]:
    """Every geometry definition by id, with `parent` set for old-style inheritance."""
    found: dict[str, dict] = {}
    for f in sorted(models.glob("*.json")):
        try:
            data = read_json(f)
        except ValueError:
            continue
        for key, value in data.items():
            if key.startswith("geometry.") and isinstance(value, dict):
                name, _, parent = key.partition(":")
                found[name] = {
                    "parent": parent or None,
                    "w": value.get("texturewidth", 64),
                    "h": value.get("textureheight", 64),
                    "bones": value.get("bones", []),
                }
        for value in data.get("minecraft:geometry", []):
            desc = value.get("description", {})
            found[desc.get("identifier")] = {
                "parent": None,
                "w": desc.get("texture_width", 64),
                "h": desc.get("texture_height", 64),
                "bones": value.get("bones", []),
            }
    return found


def resolve_geometry(index: dict[str, dict], name: str, depth: int = 0) -> dict | None:
    geo = index.get(name)
    if geo is None or depth > 8:
        return None
    if not geo["parent"]:
        return geo
    base = resolve_geometry(index, geo["parent"], depth + 1)
    if base is None:
        return geo
    bones = {b["name"]: b for b in base["bones"]}
    for bone in geo["bones"]:
        bones[bone["name"]] = {**bones.get(bone["name"], {}), **bone}
    return {"w": geo["w"], "h": geo["h"], "bones": list(bones.values())}


def tga_to_png(data: bytes) -> bytes:
    """Decodes uncompressed or RLE true-colour TGA and re-encodes it as PNG."""
    id_len, _, kind = data[0], data[1], data[2]
    w, h, bpp, desc = struct.unpack("<HHBB", data[12:18])
    if kind not in (2, 10) or bpp not in (24, 32):
        raise ValueError("unsupported tga")
    step = bpp // 8
    pos = 18 + id_len
    pixels = bytearray()
    total = w * h * step
    if kind == 2:
        pixels = bytearray(data[pos:pos + total])
    else:
        while len(pixels) < total:
            head = data[pos]
            pos += 1
            count = (head & 0x7F) + 1
            if head & 0x80:
                pixels += data[pos:pos + step] * count
                pos += step
            else:
                pixels += data[pos:pos + step * count]
                pos += step * count
    rows = []
    for y in range(h):
        src_y = y if desc & 0x20 else h - 1 - y
        row = bytearray(1)
        for x in range(w):
            i = (src_y * w + x) * step
            b, g, r = pixels[i], pixels[i + 1], pixels[i + 2]
            a = pixels[i + 3] if step == 4 else 255
            row += bytes((r, g, b, a))
        rows.append(bytes(row))

    def chunk(tag: bytes, body: bytes) -> bytes:
        return struct.pack(">I", len(body)) + tag + body + struct.pack(">I", zlib.crc32(tag + body))

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    signature = bytes([0x89]) + b"PNG" + bytes([13, 10, 26, 10])
    return signature + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b"")


def entities() -> None:
    """One JSON per entity: resolved bones plus a PNG texture, ready for the viewer."""
    src = OUT / "bedrock"
    dest = OUT / "entities"
    dest.mkdir(parents=True, exist_ok=True)
    index = geometry_index(src / "models" / "entity")
    written = []
    for f in sorted((src / "entity").glob("*.json")):
        try:
            desc = read_json(f)["minecraft:client_entity"]["description"]
        except (ValueError, KeyError):
            continue
        name = desc["identifier"].split(":")[-1]
        textures = desc.get("textures", {})
        geometries = desc.get("geometry", {})
        tex_path = textures.get("default") or next(iter(textures.values()), None)
        geo_name = geometries.get("default") or next(iter(geometries.values()), None)
        geo = resolve_geometry(index, geo_name) if geo_name else None
        if not tex_path or not geo:
            continue
        base = src / tex_path
        if base.with_suffix(".png").exists():
            png = base.with_suffix(".png").read_bytes()
        elif base.with_suffix(".tga").exists():
            try:
                png = tga_to_png(base.with_suffix(".tga").read_bytes())
            except ValueError:
                continue
        else:
            continue
        (dest / f"{name}.png").write_bytes(png)
        model = {"w": geo["w"], "h": geo["h"], "bones": geo["bones"]}
        (dest / f"{name}.json").write_text(json.dumps(model, separators=(",", ":")))
        written.append(name)
    shutil.rmtree(src)
    print(f"entities: {len(written)}")


def texture_index() -> None:
    names = sorted(
        str(p.relative_to(OUT / "java")).replace("\\", "/")[:-4]
        for p in (OUT / "java").rglob("*.png")
    )
    ents = sorted(p.stem for p in (OUT / "entities").glob("*.json"))
    (OUT / "index.json").write_text(json.dumps({"java": names, "entities": ents}, separators=(",", ":")))


if __name__ == "__main__":
    if OUT.exists():
        shutil.rmtree(OUT)
    java(sys.argv[1] if len(sys.argv) > 1 else None)
    bedrock()
    entities()
    texture_index()
