"""Downloads the Minecraft textures and mob models the 3D viewer needs.

Mojang's assets are not redistributed in this repository; they are pulled at
build time into web/public/mc/ (git-ignored), all from the Java client of one
pinned version:

  java/     item, block, entity, particle textures from the client jar
  models/   entity models, exported by running the jar's own model code
            (scripts/ExportModels.java; needs Java 25+ on PATH)
  items/    per item, its shape from the jar's item and block models
  index.json  texture list, items with shapes and, per entity, its model layers and textures

Usage: python scripts/fetch_assets.py
"""

import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

# Pinned so a new Minecraft release cannot change the models under a deployed site.
VERSION = "26.4"
# The build runs the client's code, so the version's files are pinned here, not only checked
# against the manifest they came from. The version JSON lists every library's SHA-1, so pinning
# it pins those too. Update all three together.
VERSION_JSON_SHA1 = "bd4b52d05a8ff49bef228d21b9ea5f60fda1d70a"
CLIENT_SHA1 = "4c2bf9e253762186ec9d85a4583ace96caa2a82e"

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "public" / "mc"
EXPORTER = ROOT / "scripts" / "ExportModels.java"
MANIFEST = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"
JAVA_DIRS = ("item/", "block/", "entity/", "particle/", "misc/")

# Model classes, relative to net.minecraft.client.model. Their setupAnim() is run with a
# default render state, which places parts the layer leaves at the origin (the dragon's neck
# and tail, the blaze's rods) exactly as the game does for an idle mob.
M = "net.minecraft.client.model."

# Each entity is one or more layers drawn on top of each other: (layer, texture, model class).
# Java renderers pick textures in code, so this table names them; layers and textures are
# checked against the jar when the assets are built.
ENTITIES: dict[str, list[tuple[str, str, str | None]]] = {
    "bat": [("bat#main", "entity/bat/bat", "ambient.BatModel")],
    "blaze": [("blaze#main", "entity/blaze/blaze", "monster.blaze.BlazeModel")],
    "cat": [("cat#main", "entity/cat/cat_tabby", "animal.feline.AdultCatModel")],
    "cat_baby": [("cat_baby#main", "entity/cat/cat_tabby_baby", "animal.feline.BabyCatModel")],
    "chest_minecart": [("chest_minecart#main", "entity/minecart/minecart", "object.cart.MinecartModel")],
    "chicken": [("chicken#main", "entity/chicken/chicken_temperate", "animal.chicken.AdultChickenModel")],
    "chicken_baby": [("chicken_baby#main", "entity/chicken/chicken_temperate_baby", "animal.chicken.BabyChickenModel")],
    "cow": [("cow#main", "entity/cow/cow_temperate", "animal.cow.CowModel")],
    "cow_baby": [("cow_baby#main", "entity/cow/cow_temperate_baby", "animal.cow.BabyCowModel")],
    "creeper": [("creeper#main", "entity/creeper/creeper", "monster.creeper.CreeperModel")],
    "elder_guardian": [("elder_guardian#main", "entity/guardian/guardian_elder", "monster.guardian.GuardianModel")],
    "ender_dragon": [("ender_dragon#main", "entity/enderdragon/dragon", "monster.dragon.EnderDragonModel")],
    "enderman": [("enderman#main", "entity/enderman/enderman", "monster.enderman.EndermanModel")],
    "ghast": [("ghast#main", "entity/ghast/ghast", "monster.ghast.GhastModel")],
    "guardian": [("guardian#main", "entity/guardian/guardian", "monster.guardian.GuardianModel")],
    "horse": [("horse#main", "entity/horse/horse_brown", "animal.equine.HorseModel")],
    "magma_cube": [("magma_cube#main", "entity/slime/magmacube", "monster.slime.MagmaCubeModel")],
    "minecart": [("minecart#main", "entity/minecart/minecart", "object.cart.MinecartModel")],
    "mooshroom": [("mooshroom#main", "entity/cow/mooshroom_red", "animal.cow.CowModel")],
    "mooshroom_baby": [("mooshroom_baby#main", "entity/cow/mooshroom_red_baby", "animal.cow.BabyCowModel")],
    "mule": [("mule#main", "entity/horse/mule", "animal.equine.DonkeyModel")],
    "ocelot": [("ocelot#main", "entity/cat/ocelot", "animal.feline.AdultOcelotModel")],
    "ocelot_baby": [("ocelot_baby#main", "entity/cat/ocelot_baby", "animal.feline.BabyOcelotModel")],
    "pig": [("pig#main", "entity/pig/pig_temperate", "animal.pig.PigModel")],
    "pig_baby": [("pig_baby#main", "entity/pig/pig_temperate_baby", "animal.pig.BabyPigModel")],
    "sheep": [
        ("sheep#main", "entity/sheep/sheep", "animal.sheep.SheepModel"),
        ("sheep#wool", "entity/sheep/sheep_wool", "animal.sheep.SheepFurModel"),
    ],
    "sheep_baby": [
        ("sheep_baby#main", "entity/sheep/sheep_baby", "animal.sheep.BabySheepModel"),
        ("sheep_baby#wool", "entity/sheep/sheep_wool_baby", "animal.sheep.SheepFurModel"),
    ],
    "silverfish": [("silverfish#main", "entity/silverfish/silverfish", "monster.silverfish.SilverfishModel")],
    "skeleton": [("skeleton#main", "entity/skeleton/skeleton", "monster.skeleton.SkeletonModel")],
    "slime": [
        ("slime#main", "entity/slime/slime", "monster.slime.SlimeModel"),
        ("slime#outer", "entity/slime/slime", "monster.slime.SlimeModel"),
    ],
    "spider": [("spider#main", "entity/spider/spider", "monster.spider.SpiderModel")],
    "squid": [("squid#main", "entity/squid/squid", "animal.squid.SquidModel")],
    "squid_baby": [("squid_baby#main", "entity/squid/squid_baby", "animal.squid.BabySquidModel")],
    "stray": [
        ("stray#main", "entity/skeleton/stray", "monster.skeleton.SkeletonModel"),
        ("stray#outer", "entity/skeleton/stray_overlay", "monster.skeleton.SkeletonModel"),
    ],
    "villager": [("villager#main", "entity/villager/villager", "npc.VillagerModel")],
    "villager_baby": [("villager_baby#main", "entity/villager/villager_baby", "npc.BabyVillagerModel")],
    "wither": [("wither#main", "entity/wither/wither", "monster.wither.WitherBossModel")],
    # Exported unposed: its setupAnim hides the arms for a default (armless) stand.
    "armor_stand": [("armor_stand#main", "entity/armorstand/armorstand", None)],
    "wither_skull": [("wither_skull#main", "entity/wither/wither", None)],
    "wither_skeleton": [("wither_skeleton#main", "entity/skeleton/wither_skeleton", "monster.skeleton.SkeletonModel")],
    "wolf": [("wolf#main", "entity/wolf/wolf", "animal.wolf.AdultWolfModel")],
    "wolf_baby": [("wolf_baby#main", "entity/wolf/wolf_baby", "animal.wolf.BabyWolfModel")],
    "zombie": [("zombie#main", "entity/zombie/zombie", "monster.zombie.ZombieModel")],
    "zombie_baby": [("zombie_baby#main", "entity/zombie/zombie_baby", "monster.zombie.BabyZombieModel")],
    "zombified_piglin": [("zombified_piglin#main", "entity/piglin/zombified_piglin", "monster.piglin.AdultZombifiedPiglinModel")],
    "player": [("player#main", "entity/player/wide/steve", None)],
}

# Mob heads drawn as items ("minecraft:head" special item models), by the item's head kind:
# the skull layer and the texture HeadRenderer gives it.
HEADS: dict[str, tuple[str, str]] = {
    "skeleton": ("skeleton_skull#main", "entity/skeleton/skeleton"),
    "wither_skeleton": ("wither_skeleton_skull#main", "entity/skeleton/wither_skeleton"),
    "zombie": ("zombie_head#main", "entity/zombie/zombie"),
    "creeper": ("creeper_head#main", "entity/creeper/creeper"),
    "piglin": ("piglin_head#main", "entity/piglin/piglin"),
    "dragon": ("dragon_skull#main", "entity/enderdragon/dragon"),
    "player": ("player_head#main", "entity/player/wide/steve"),
}

# Layers the viewer textures itself: player heads with a skin, armour with dyed leather.
EXTRA_LAYERS = ["player#helmet", "player#chestplate", "player#leggings", "player#boots"]
EXTRA_LAYERS += [layer for layer, _ in HEADS.values()]

# Biome tints item models ask for; the viewer shows the plains colours.
GRASS_TINT = "#91bd59"
FOLIAGE_TINT = "#77ab2f"


def fetch(url: str, sha1: str | None = None) -> bytes:
    """Downloads a file; with `sha1`, refuses one whose hash differs, since the build runs the jars."""
    req = urllib.request.Request(url, headers={"User-Agent": "cosmetics-viewer-build"})
    with urllib.request.urlopen(req, timeout=120) as r:
        data = r.read()
    if sha1 is not None and hashlib.sha1(data).hexdigest() != sha1:
        sys.exit(f"{url}: sha1 mismatch, expected {sha1}")
    return data


def model_name(layer: str) -> str:
    """File name of an exported layer: "sheep#main" -> "sheep", "sheep#wool" -> "sheep_wool"."""
    entity, _, part = layer.removeprefix("minecraft:").partition("#")
    return entity if part == "main" else f"{entity}_{part}"


def textures(jar: zipfile.ZipFile) -> set[str]:
    prefix = "assets/minecraft/textures/"
    written = set()
    for name in jar.namelist():
        if not name.startswith(prefix) or not name.endswith((".png", ".mcmeta")):
            continue
        rel = name[len(prefix):]
        if not rel.startswith(JAVA_DIRS):
            continue
        dest = OUT / "java" / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(jar.read(name))
        if rel.endswith(".png"):
            written.add(rel[:-4])
    (OUT / "java" / "VERSION").write_text(VERSION)
    print(f"java {VERSION}: {len(written)} textures")
    return written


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


class ItemModels:
    """Resolves the jar's item definitions (assets/minecraft/items) to drawable shapes.

    Every item names a model; models inherit from parents, ending in either a list of cuboid
    elements (blocks, rails, torches) or builtin/generated (a flat sprite, extruded when drawn).
    The result per item is written for the viewer so it never guesses a shape from a texture.
    """

    # Face UVs Java derives from the element's bounds when a face gives none.
    DEFAULT_UV = {
        "down": lambda f, t: [f[0], 16 - t[2], t[0], 16 - f[2]],
        "up": lambda f, t: [f[0], f[2], t[0], t[2]],
        "north": lambda f, t: [16 - t[0], 16 - t[1], 16 - f[0], 16 - f[1]],
        "south": lambda f, t: [f[0], 16 - t[1], t[0], 16 - f[1]],
        "west": lambda f, t: [f[2], 16 - t[1], t[2], 16 - f[1]],
        "east": lambda f, t: [16 - t[2], 16 - t[1], 16 - f[2], 16 - f[1]],
    }

    def __init__(self, jar: zipfile.ZipFile):
        self.jar = jar
        self.names = set(jar.namelist())

    def _json(self, path: str) -> dict | None:
        name = f"assets/minecraft/{path}.json"
        return json.loads(self.jar.read(name)) if name in self.names else None

    @staticmethod
    def _id(ref: str) -> str:
        return ref.removeprefix("minecraft:")

    @staticmethod
    def _tint(source: dict) -> str | None:
        kind = ItemModels._id(source.get("type", ""))
        if kind == "grass":
            return GRASS_TINT
        if kind == "foliage":
            return FOLIAGE_TINT
        value = source.get("value", source.get("default"))
        return f"#{value & 0xFFFFFF:06x}" if isinstance(value, int) else None

    def _pick(self, node: dict) -> dict:
        """The plain or special model an item shows by default, without any in-game state."""
        kind = self._id(node.get("type", ""))
        if kind == "select":
            return self._pick(node.get("fallback") or node["cases"][0]["model"])
        if kind == "range_dispatch":
            return self._pick(node.get("fallback") or node["entries"][0]["model"])
        if kind == "condition":
            return self._pick(node["on_false"])
        if kind == "composite":
            return self._pick(node["models"][0])
        return node

    def _model(self, ref: str) -> tuple[dict, list | None, bool]:
        """Textures, elements and whether the model is a generated sprite, through its parents."""
        textures: dict = {}
        elements = None
        path = self._id(ref)
        for _ in range(16):
            if path == "builtin/generated":
                return textures, None, True
            model = self._json(f"models/{path}")
            if model is None:
                break
            textures = {**model.get("textures", {}), **textures}
            if elements is None and "elements" in model:
                elements = model["elements"]
            if "parent" not in model:
                break
            path = self._id(model["parent"])
        return textures, elements, False

    @staticmethod
    def _texture(textures: dict, ref: str | dict) -> str | None:
        """Follows "#name" references to a texture path; entries may be {"sprite": path, ...}."""
        for _ in range(16):
            if isinstance(ref, dict):
                ref = ref.get("sprite", "")
            if not ref:
                return None
            if not ref.startswith("#"):
                return ItemModels._id(ref)
            ref = textures.get(ref[1:], "")
        return None

    def _elements(self, elements: list, textures: dict, tints: list[str | None]) -> list[dict]:
        out = []
        for e in elements:
            faces = {}
            for side, face in e.get("faces", {}).items():
                tex = self._texture(textures, face.get("texture", ""))
                if tex is None:
                    continue
                tint = face.get("tintindex")
                faces[side] = {
                    "uv": face.get("uv") or self.DEFAULT_UV[side](e["from"], e["to"]),
                    "texture": tex,
                    "rotation": face.get("rotation", 0),
                    "tint": tints[tint] if isinstance(tint, int) and tint < len(tints) else None,
                }
            element = {"from": e["from"], "to": e["to"], "faces": faces}
            rot = e.get("rotation")
            if rot:
                if "axis" in rot:
                    angles = [rot["angle"] if rot["axis"] == a else 0 for a in "xyz"]
                else:
                    angles = [rot.get(a, 0) for a in "xyz"]
                element["rotation"] = {"origin": rot["origin"], "angles": angles, "rescale": bool(rot.get("rescale"))}
            out.append(element)
        return out

    def resolve(self, item: str) -> dict | None:
        definition = self._json(f"items/{item}")
        if definition is None:
            return None
        node = self._pick(definition["model"])
        kind = self._id(node.get("type", ""))
        if kind == "special":
            special = node.get("model", {})
            special_type = self._id(special.get("type", ""))
            head_kind = "player" if special_type == "player_head" else special.get("kind", "") if special_type == "head" else ""
            head = HEADS.get(head_kind)
            if head:
                return {"type": "head", "model": model_name(head[0]), "texture": head[1]}
            return None  # banners, shields, shulker boxes: drawn by renderers we do not export
        if kind != "model":
            return None
        tints = [self._tint(t) for t in node.get("tints", [])]
        textures, elements, generated = self._model(node["model"])
        if generated:
            layers = []
            for i in range(8):
                tex = textures.get(f"layer{i}")
                if tex is None:
                    break
                layers.append({"texture": self._texture(textures, tex), "tint": tints[i] if i < len(tints) else None})
            return {"type": "sprite", "layers": layers} if layers else None
        if elements:
            return {"type": "elements", "elements": self._elements(elements, textures, tints)}
        return None

    def write_all(self, dest: Path) -> list[str]:
        """Writes one shape file per item that has one; returns those items' ids."""
        dest.mkdir(parents=True, exist_ok=True)
        prefix = "assets/minecraft/items/"
        written = []
        for name in sorted(self.names):
            if not name.startswith(prefix) or not name.endswith(".json"):
                continue
            item = name[len(prefix):-len(".json")]
            shape = self.resolve(item)
            if shape is not None:
                (dest / f"{item}.json").write_text(json.dumps(shape, separators=(",", ":")))
                written.append(item)
        print(f"items: {len(written)} shapes")
        return written


def libraries(meta: dict, dest: Path) -> None:
    """The jars the client's code needs to run; native libraries are left out, nothing is drawn."""
    dest.mkdir()
    for lib in meta["libraries"]:
        artifact = lib.get("downloads", {}).get("artifact")
        if not artifact or "natives" in artifact["path"]:
            continue
        (dest / artifact["path"].rsplit("/", 1)[-1]).write_bytes(fetch(artifact["url"], artifact["sha1"]))


def export_models(client: bytes, meta: dict) -> None:
    java = shutil.which("java")
    if java is None:
        sys.exit("java not found: Java 25+ is needed to export the entity models")
    spec: dict[str, dict] = {}
    for layers in ENTITIES.values():
        for layer, _, model in layers:
            spec[model_name(layer)] = {"layer": f"minecraft:{layer}", **({"model": M + model} if model else {})}
    for layer in EXTRA_LAYERS:
        spec[model_name(layer)] = {"layer": f"minecraft:{layer}"}
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        (work / "client.jar").write_bytes(client)
        libraries(meta, work / "libs")
        (work / "spec.json").write_text(json.dumps(spec))
        classpath = os.pathsep.join([str(work / "client.jar"), str(work / "libs" / "*")])
        subprocess.run(
            [java, "-cp", classpath, str(EXPORTER), "export", str(work / "spec.json"), str(OUT / "models")],
            cwd=work,  # the game's bootstrap writes logs to the working directory
            check=True,
        )


def write_index(available: set[str], items: list[str]) -> None:
    missing = [tex for layers in ENTITIES.values() for _, tex, _ in layers if tex not in available]
    if missing:
        sys.exit(f"textures missing from {VERSION}: {', '.join(missing)}")
    entities = {
        name: [{"model": model_name(layer), "texture": tex} for layer, tex, _ in layers]
        for name, layers in ENTITIES.items()
    }
    index = {"java": sorted(available), "items": items, "entities": entities}
    (OUT / "index.json").write_text(json.dumps(index, separators=(",", ":")))


if __name__ == "__main__":
    if OUT.exists():
        shutil.rmtree(OUT)
    manifest = json.loads(fetch(MANIFEST))
    entry = next((v for v in manifest["versions"] if v["id"] == VERSION), None)
    if entry is None:
        sys.exit(f"version {VERSION} is not in the manifest")
    meta = json.loads(fetch(entry["url"], VERSION_JSON_SHA1))
    client = fetch(meta["downloads"]["client"]["url"], CLIENT_SHA1)
    jar = zipfile.ZipFile(io.BytesIO(client))
    available = textures(jar)
    bake_rooms(jar)
    write_index(available, ItemModels(jar).write_all(OUT / "items"))
    export_models(client, meta)
