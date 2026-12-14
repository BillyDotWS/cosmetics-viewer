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
BEDROCK_DIRS = ("resource_pack/animations/", "resource_pack/models/mobs.json", "resource_pack/models/entity/", "resource_pack/entity/", "resource_pack/textures/entity/")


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


def cube_count(geo: dict) -> int:
    return sum(len(b.get("cubes", [])) for b in geo["bones"])


def geometry_index(models: Path, *extra: Path) -> dict[str, dict]:
    """Every geometry definition by id, with `parent` set for old-style inheritance.

    Some ids are defined in more than one file (an armour or attachment file reusing the
    mob's id); the fullest definition wins.
    """
    found: dict[str, dict] = {}

    def keep(name: str, geo: dict) -> None:
        if name not in found or cube_count(geo) > cube_count(found[name]):
            found[name] = geo

    for f in [*extra, *sorted(models.glob("*.json"))]:
        if not f.exists():
            continue
        try:
            data = read_json(f)
        except ValueError:
            continue
        for key, value in data.items():
            if key.startswith("geometry.") and isinstance(value, dict):
                name, _, parent = key.partition(":")
                keep(name, {
                    "parent": parent or None,
                    "w": value.get("texturewidth", 64),
                    "h": value.get("textureheight", 64),
                    "bones": value.get("bones", []),
                })
        for value in data.get("minecraft:geometry", []):
            desc = value.get("description", {})
            keep(desc.get("identifier"), {
                "parent": None,
                "w": desc.get("texture_width", 64),
                "h": desc.get("texture_height", 64),
                "bones": value.get("bones", []),
            })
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


def pose_value(value, this: float) -> float | None:
    """A static Molang rotation: a number, or arithmetic on `this` (the bone's own rotation)."""
    if isinstance(value, (int, float)):
        return float(value)
    expr = str(value).lower().replace("this", f"({this})")
    if not re.fullmatch(r"[0-9.+\-*/() ]+", expr):
        return None
    try:
        return float(eval(expr, {"__builtins__": {}}))
    except (SyntaxError, ZeroDivisionError, TypeError):
        return None


def setup_poses(animations: Path) -> dict[str, dict[str, list]]:
    """Static bone rotations from every animation, by animation id.

    Old quadruped models stand their body upright and rely on a "setup" animation to
    lay it flat; without it a pig renders as a pig-shaped tower.
    """
    poses: dict[str, dict[str, list]] = {}
    for f in sorted(animations.glob("*.json")):
        try:
            data = read_json(f)
        except ValueError:
            continue
        for anim_id, anim in data.get("animations", {}).items():
            bones = {}
            for bone, channels in anim.get("bones", {}).items():
                rot = channels.get("rotation") if isinstance(channels, dict) else None
                if isinstance(rot, list) and len(rot) == 3:
                    bones[bone] = rot
            if bones:
                poses[anim_id] = bones
    return poses


def drop_empty_cubes(bones: list[dict], png: bytes, w: int, h: int) -> None:
    """Remove cubes whose whole texture area is transparent (unused overlay layers).

    Drawn anyway, their edges pick up neighbouring texels and show as stray lines.
    """
    try:
        from PIL import Image
    except ImportError:
        return
    image = Image.open(io.BytesIO(png)).convert("RGBA")
    sx, sy = image.width / w, image.height / h
    for bone in bones:
        kept = []
        for cube in bone.get("cubes", []):
            uv = cube.get("uv")
            if isinstance(uv, list) and len(uv) == 2:
                dx, dy, dz = (abs(v) for v in cube["size"])
                box = (uv[0] * sx, uv[1] * sy, (uv[0] + 2 * (dz + dx)) * sx, (uv[1] + dz + dy) * sy)
                box = tuple(int(round(v)) for v in box)
                if box[2] > box[0] and box[3] > box[1] and image.crop(box).getextrema()[3][1] == 0:
                    continue
            kept.append(cube)
        if "cubes" in bone:
            bone["cubes"] = kept


def entities() -> None:
    """One JSON per entity: resolved bones plus a PNG texture, ready for the viewer."""
    src = OUT / "bedrock"
    dest = OUT / "entities"
    dest.mkdir(parents=True, exist_ok=True)
    index = geometry_index(src / "models" / "entity", src / "models" / "mobs.json")
    poses = setup_poses(src / "animations")
    written = []
    # Variant files (pig.v1.0.entity.json) share the id; read them first so the main one wins.
    files = sorted((src / "entity").glob("*.json"), key=lambda f: (f.name.count("."), f.name), reverse=True)
    for f in files:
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
        bones = [dict(b) for b in geo["bones"]]
        setup = poses.get(desc.get("animations", {}).get("setup", ""), {})
        for bone in bones:
            pose = setup.get(bone["name"])
            if not pose:
                continue
            # `this` is the bone's own rotation; the bind pose stays as it is.
            base = bone.get("rotation") or [0, 0, 0]
            values = [pose_value(pose[i], base[i]) for i in range(3)]
            if all(v is not None for v in values):
                bone["rotation"] = [base[i] + values[i] for i in range(3)]
        if name != "player":  # player skins are swapped in later and use the overlay layers
            drop_empty_cubes(bones, png, geo["w"], geo["h"])
        model = {"w": geo["w"], "h": geo["h"], "bones": bones}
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
