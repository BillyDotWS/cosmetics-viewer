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

from molang import Molang

OUT = Path(__file__).resolve().parent.parent / "web" / "public" / "mc"
MANIFEST = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"
BEDROCK_ZIP = "https://codeload.github.com/Mojang/bedrock-samples/zip/refs/heads/main"
JAVA_DIRS = ("item/", "block/", "entity/", "particle/", "misc/")
BEDROCK_DIRS = ("resource_pack/animations/", "resource_pack/animation_controllers/", "resource_pack/models/mobs.json", "resource_pack/models/entity/", "resource_pack/entity/", "resource_pack/textures/entity/")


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
    bake_rooms(jar)


ROOMS = Path(__file__).resolve().parent.parent / "web" / "public" / "rooms"


def bake_rooms(jar: zipfile.ZipFile) -> None:
    """Bakes every block state the win-effect rooms use into mc/blockmodels.json (see blockmodels.py)."""
    from blockmodels import Baker

    blockstates, models = {}, {}
    for name in jar.namelist():
        if name.startswith("assets/minecraft/blockstates/") and name.endswith(".json"):
            blockstates[name.rsplit("/", 1)[1][:-5]] = json.loads(jar.read(name))
        elif name.startswith("assets/minecraft/models/") and name.endswith(".json"):
            models[name[len("assets/minecraft/models/"):-5]] = json.loads(jar.read(name))
    states = sorted({s for f in ROOMS.glob("*.json") for s in json.loads(f.read_text(encoding="utf-8"))["palette"]})
    baker = Baker(blockstates, models)
    baked = {s: baker.bake(s) for s in states}
    (OUT / "blockmodels.json").write_text(json.dumps(baked, separators=(",", ":")))
    print(f"blockmodels: {len(baked)} states" + (f", missing {sorted(baker.missing)}" if baker.missing else ""))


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
        parent = bones.get(bone["name"], {})
        merged = {**parent, **bone}
        # A child that only adds an inflated shell over a plain parent bone is a second layer
        # (the sheep's wool over its shorn body): keep both, or the face and body vanish.
        if parent.get("cubes") and bone.get("cubes") and is_overlay(bone) and not is_overlay(parent):
            merged["cubes"] = [*parent["cubes"], *({**c, "inflate": c.get("inflate", bone.get("inflate", 0))} for c in bone["cubes"])]
            merged.pop("inflate", None)
        bones[bone["name"]] = merged
    return {"w": geo["w"], "h": geo["h"], "bones": list(bones.values())}


def is_overlay(bone: dict) -> bool:
    return all((c.get("inflate") or bone.get("inflate") or 0) > 0 for c in bone["cubes"])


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


def load_animations(src: Path) -> tuple[dict, dict]:
    """Every animation and animation controller, by id."""
    animations, controllers = {}, {}
    for folder, key, into in (("animations", "animations", animations), ("animation_controllers", "animation_controllers", controllers)):
        for f in sorted((src / folder).glob("*.json")):
            try:
                into.update(read_json(f).get(key, {}))
            except ValueError:
                continue
    return animations, controllers


# Animation controller states that show a mob standing, best first.
STANDING_STATES = ("default", "walking", "walk", "standing", "idle", "moving", "move")

# Resting values for the queries mobs read when posing: standing still on the ground, adult.
RESTING = {"is_on_ground": 1, "is_alive": 1, "health": 20, "max_health": 20, "scale": 1}


def keyframe(channel, t: float):
    """A channel's value at time t: an expression, a vector, or keyframes by time."""
    if isinstance(channel, dict):
        frames = sorted(((float(k), v) for k, v in channel.items() if re.fullmatch(r"[0-9.]+", k)), key=lambda kv: kv[0])
        if not frames:
            return None
        value = frames[0][1]
        for time, frame in frames:
            if time <= t:
                value = frame
        if isinstance(value, dict):
            value = value.get("post", value.get("pre"))
        return value
    return channel


def vector(value, this: list[float], env: Molang) -> list[float] | None:
    if value is None:
        return None
    if not isinstance(value, list):
        value = [value, value, value]
    try:
        return [env.run(value[i], this[i]) for i in range(3)]
    except (ValueError, IndexError):
        return None


def active_animations(desc: dict, animations: dict, controllers: dict, env: Molang) -> list[str]:
    """Animation ids the client plays on a mob at rest: its animate list, through controllers' first states."""
    short = desc.get("animations", {})
    scripts = desc.get("scripts", {}) or {}
    # Old-format mobs (the blaze) list their controllers on the description instead.
    names: list = list(scripts.get("animate", []))
    names += [ctrl for entry in desc.get("animation_controllers", []) for ctrl in (entry.values() if isinstance(entry, dict) else [entry])]
    if "setup" in short and "setup" not in names:
        names.insert(0, "setup")
    out: list[str] = []

    def add(entry, depth=0):
        if depth > 4:
            return
        if isinstance(entry, dict):
            for name, cond in entry.items():
                try:
                    if env.run(cond):
                        add(name, depth)
                except ValueError:
                    continue
            return
        target = short.get(entry, entry)
        if target in animations:
            out.append(target)
        elif target in controllers:
            ctrl = controllers[target]
            states = ctrl.get("states", {})
            # Transitions often hang on variables only the server sets (a cat's `variable.state`),
            # so take the standing state when there is one rather than following them.
            pick = next((n for n in STANDING_STATES if n in states), ctrl.get("initial_state", "default"))
            state = states.get(pick, {})
            for sub in state.get("animations", []):
                add(sub, depth + 1)

    for name in names:
        add(name)
    return out


# The game draws some mobs' repeated parts from one bone; its animations then place each copy.
# The ender dragon's neck piece is drawn five times for the neck and twelve for the tail.
SEGMENTS = {
    "ender_dragon": {"neck": [*(f"neck{i}" for i in range(1, 6)), *(f"tail{i}" for i in range(1, 13))]},
}

def add_segments(name: str, bones: list[dict]) -> list[dict]:
    for stem, copies in SEGMENTS.get(name, {}).items():
        base = next((b for b in bones if b["name"] == stem), None)
        if base:
            bones = [b for b in bones if b is not base] + [{**base, "name": copy} for copy in copies]
    return bones


# Bones the game parents in code, not in the geometry: child -> parent. A child's pivot and cubes
# are written as if its parent's pivot sat at the model origin (0, 24, 0), as in Java's ModelDragon.
HIERARCHY = {
    "ender_dragon": {
        "wingtip": "wing", "wingtip1": "wing1",
        "frontlegtip": "frontleg", "frontfoot": "frontlegtip",
        "frontlegtip1": "frontleg1", "frontfoot1": "frontlegtip1",
        "rearlegtip": "rearleg", "rearfoot": "rearlegtip",
        "rearlegtip1": "rearleg1", "rearfoot1": "rearlegtip1",
    },
}

# Bones the game draws as a mirror image of another (Java renders the dragon's wings twice,
# the second time scaled by -1 on x): bone -> the bone it copies the pose of.
MIRRORED = {
    "ender_dragon": {"wing1": "wing", "wingtip1": "wingtip"},
}


def fix_hierarchy(name: str, bones: list[dict]) -> None:
    parents = HIERARCHY.get(name, {})
    by_name = {b["name"]: b for b in bones}

    def shift(bone: dict, d: list[float]) -> None:
        bone["pivot"] = [bone.get("pivot", [0, 0, 0])[i] + d[i] for i in range(3)]
        for cube in bone.get("cubes", []):
            cube["origin"] = [cube["origin"][i] + d[i] for i in range(3)]
            if "pivot" in cube:
                cube["pivot"] = [cube["pivot"][i] + d[i] for i in range(3)]

    done: set[str] = set()

    def place(child: str) -> None:
        if child in done or child not in by_name or parents.get(child) not in by_name:
            return
        parent = parents[child]
        place(parent)  # a foot moves with its leg tip, which first moves with its leg
        pivot = by_name[parent].get("pivot", [0, 0, 0])
        shift(by_name[child], [pivot[0], pivot[1] - 24, pivot[2]])
        by_name[child]["parent"] = parent
        done.add(child)

    for child in parents:
        place(child)

    mirrored = MIRRORED.get(name, {})
    for bone_name, source in mirrored.items():
        bone, src = by_name.get(bone_name), by_name.get(source)
        if not bone or not src:
            continue
        # Mirror across the plane x = (the mirrored subtree's root pivot x).
        root = bone
        while root.get("parent") in mirrored:
            root = by_name[root["parent"]]
        x0 = root["pivot"][0]
        bone["pivot"] = [2 * x0 - bone["pivot"][0], *bone["pivot"][1:]]
        for cube in bone.get("cubes", []):
            cube["origin"] = [2 * x0 - cube["origin"][0] - cube["size"][0], *cube["origin"][1:]]
            cube["mirror"] = not cube.get("mirror", False)
        # A mirror image turns the other way about y and z.
        rot = src.get("rotation") or [0, 0, 0]
        bone["rotation"] = [rot[0], -rot[1], -rot[2]]


def pose_bones(bones: list[dict], desc: dict, animations: dict, controllers: dict) -> None:
    """Bakes the mob's resting animations into its bones: rotations onto `rotation`, moves into `offset`.

    Bone names match case-insensitively, as in the game. In a position channel `this` is the
    bone's rest position: from its parent's pivot, or for a root bone from the model origin at
    y = 24, where Java models put it. Legacy mobs (wolf, guardian, ender dragon) write their
    channels as `<java position> - this`.
    """
    env = Molang(RESTING)
    scripts = desc.get("scripts", {}) or {}
    for key in ("initialize", "pre_animation"):
        for line in scripts.get(key, []):
            try:
                env.run(line)
            except ValueError:
                pass
    by_name = {b["name"].lower(): b for b in bones}
    pivots = {b["name"]: b.get("pivot") or [0, 0, 0] for b in bones}

    def local(bone: dict) -> list[float]:
        """The bone's resting position in its parent, which is `this` in a position channel."""
        parent = pivots.get(bone.get("parent") or "", [0, 24, 0])
        own = pivots[bone["name"]]
        return [own[i] - parent[i] for i in range(3)]

    for anim_id in active_animations(desc, animations, controllers, env):
        for bone_name, channels in (animations[anim_id].get("bones") or {}).items():
            bone = by_name.get(bone_name.lower())
            if not bone or not isinstance(channels, dict):
                continue
            base = bone.get("rotation") or [0, 0, 0]
            rot = vector(keyframe(channels.get("rotation"), 0), base, env)
            if rot:
                bone["rotation"] = [base[i] + rot[i] for i in range(3)]
            offset = bone.get("offset") or [0, 0, 0]
            rest = local(bone)
            pos = vector(keyframe(channels.get("position"), 0), [rest[i] + offset[i] for i in range(3)], env)
            if pos:
                bone["offset"] = [offset[i] + pos[i] for i in range(3)]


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
    animations, controllers = load_animations(src)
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
        if name != "player":  # the player is posed by the viewer around the skin it is given
            bones = add_segments(name, bones)
            pose_bones(bones, desc, animations, controllers)
            fix_hierarchy(name, bones)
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
