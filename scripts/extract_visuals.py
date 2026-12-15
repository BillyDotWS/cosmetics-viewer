"""Builds data/visuals.json: per-cosmetic visual data for the 3D viewer.

Reads the game's Java sources and records, per cosmetic identifier: menu icon,
description lines, skull textures, banner patterns, the mob/skin/block a
morph, pet, mount or balloon turns into, particle types, armour colours and
title text/colours. Cosmetics marked @PublicHide (or in a hidden category) are
skipped, as in extract_catalog.py.

Usage, with checkouts of the source repos:
    python scripts/extract_visuals.py --ui MineplexUI --common Common \\
        --flint Flint --legacy LegacyEngine

Or let the script export each repo's default branch from a local workspace
(runs `git fetch` and `git archive`, leaves the working trees alone):
    python scripts/extract_visuals.py --from-git /path/to/Mineplex
"""

import argparse
import base64
import functools
import io
import json
import re
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

from extract_catalog import enum_body, is_hidden, parse_constants, split_top

UI_PKG = "src/main/java/com/mineplex/ui"
COMMON_PKG = "src/main/java/com/mineplex/common/cosmetics"
FLINT_PKG = "ModernEngine/src/main/java/com/mineplex/modernengine/cosmetics"
PET_TYPE = "Plugins/Mineplex.Core/src/mineplex/core/pet/PetType.java"
SKIN_DATA = "Plugins/Mineplex.Core.Common/src/mineplex/core/common/skin/SkinData.java"

GIT_PATHS = {
    "ui": [f"{UI_PKG}/cosmetics", f"{UI_PKG}/i18n/CosmeticsI18n.java",
           f"{UI_PKG}/menus/community/banner/BannerPattern.java"],
    "common": [COMMON_PKG],
    "flint": [FLINT_PKG, *(f"ModernEngine/src/main/resources/{d}" for d in ("bbmodels", "christmaschaos-bbmodels"))],
    "legacy": [PET_TYPE, SKIN_DATA],
}
REPOS = {"ui": "MineplexUI", "common": "Common", "flint": "Flint", "legacy": "LegacyEngine"}

CREATURE_DIRS = {"morph", "pet", "mount", "balloon"}
PARTICLE_DIRS = {"particle", "arrowtrail", "death", "doublejump", "wineffect"}
CREATURE_CATEGORIES = {"GADGET_MORPH", "PET", "GADGET_MOUNT", "GADGET_BALLOON"}
PARTICLE_CATEGORIES = {
    "GADGET_PARTICLE", "GADGET_ARROW_TRAIL", "GADGET_DEATH", "GADGET_DOUBLE_JUMP", "GADGET_WIN_EFFECT",
}

BUKKIT_COLORS = {
    "WHITE": "#ffffff", "SILVER": "#c0c0c0", "GRAY": "#808080", "BLACK": "#000000",
    "RED": "#ff0000", "MAROON": "#800000", "YELLOW": "#ffff00", "OLIVE": "#808000",
    "LIME": "#00ff00", "GREEN": "#008000", "AQUA": "#00ffff", "TEAL": "#008080",
    "BLUE": "#0000ff", "NAVY": "#000080", "FUCHSIA": "#ff00ff", "PURPLE": "#800080",
    "ORANGE": "#ffa500",
}
LEGACY_CODES = {
    "0": "black", "1": "dark_blue", "2": "dark_green", "3": "dark_aqua", "4": "dark_red",
    "5": "dark_purple", "6": "gold", "7": "gray", "8": "dark_gray", "9": "blue",
    "a": "green", "b": "aqua", "c": "red", "d": "light_purple", "e": "yellow", "f": "white",
}
# Bukkit class names and 1.8 EntityType names whose modern id differs.
ENTITY_RENAMES = {
    "mushroom_cow": "mooshroom", "pig_zombie": "zombified_piglin", "snowman": "snow_golem",
    "storage_minecart": "chest_minecart", "wither_boss": "wither", "villager_golem": "iron_golem",
    "ender_dragon": "ender_dragon", "magma_cube": "magma_cube",
}
NON_MOB_CLASSES = {"ArmorStand", "TextDisplay", "ItemDisplay", "BlockDisplay", "Interaction", "Item"}
TEXTURE_URL = re.compile(r"https?://textures\.minecraft\.net/texture/[0-9a-fA-F]+")
STRING = r'"(?:[^"\\]|\\.)*"'


# Java source helpers

def read(path: Path) -> str:
    return strip_comments(path.read_text(encoding="utf-8"))


def strip_comments(src: str) -> str:
    """Removes // and /* */ comments, leaving string and char literals intact."""
    out, i = [], 0
    while i < len(src):
        c = src[i]
        if c in "\"'":
            end = i + 1
            while src[end] != c:
                end += 2 if src[end] == "\\" else 1
            out.append(src[i:end + 1])
            i = end + 1
        elif src.startswith("//", i):
            i = src.find("\n", i)
            i = len(src) if i < 0 else i
        elif src.startswith("/*", i):
            i = src.index("*/", i) + 2
        else:
            out.append(c)
            i += 1
    return "".join(out)


def unquote(literal: str) -> str:
    body = literal[1:-1]
    escapes = {"n": "\n", "t": "\t", '"': '"', "'": "'", "\\": "\\"}
    out, i = [], 0
    while i < len(body):
        if body[i] == "\\" and i + 1 < len(body):
            nxt = body[i + 1]
            if nxt == "u":
                out.append(chr(int(body[i + 2:i + 6], 16)))
                i += 6
                continue
            out.append(escapes.get(nxt, nxt))
            i += 2
        else:
            out.append(body[i])
            i += 1
    return "".join(out)


def literals(expr: str) -> list[str]:
    return [unquote(m) for m in re.findall(STRING, expr)]


def call_args(src: str, open_paren: int) -> tuple[str, int]:
    """Returns the text between the parenthesis at open_paren and its match, and the index after it."""
    depth, i = 0, open_paren
    while i < len(src):
        c = src[i]
        if c in "\"'":
            i += 1
            while src[i] != c:
                i += 2 if src[i] == "\\" else 1
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return src[open_paren + 1:i], i + 1
        i += 1
    raise ValueError("unbalanced parentheses")


@functools.cache
def method_bodies(src: str) -> dict[str, tuple[str, str]]:
    """Maps method name -> (parameter list, body) for every method declared in src."""
    methods = {}
    pattern = re.compile(r"(?:protected|public|private|static|final|\s)+[\w<>\[\]?,. ]+?\s(\w+)\s*\(([^)]*)\)\s*(?:throws [\w., ]+)?\{")
    for m in pattern.finditer(src):
        depth, i = 1, m.end()
        while depth and i < len(src):
            depth += {"{": 1, "}": -1}.get(src[i], 0)
            i += 1
        methods.setdefault(m.group(1), (m.group(2), src[m.end():i - 1]))
    return methods


def returned(src: str, method: str) -> str | None:
    """The expression a one-line method returns, with simple constants resolved."""
    body = method_bodies(src).get(method)
    if not body:
        return None
    m = re.search(r"return\s+(.*?);", body[1], re.S)
    if not m:
        return None
    expr = m.group(1).strip()
    const = re.search(rf"\b{re.escape(expr)}\s*=\s*(.*?);", src, re.S) if re.fullmatch(r"[A-Z_][A-Z0-9_]*", expr) else None
    return const.group(1).strip() if const else expr


def cosmetic_of(src: str) -> str | None:
    m = re.search(r"CosmeticMetadata\.\w+\(\s*Cosmetic\.(\w+)", src)
    return m.group(1) if m else None


def superclass(src: str) -> str | None:
    m = re.search(r"class \w+ extends (\w+)", src)
    return m.group(1) if m else None


# Value conversions

def texture_url(b64: str) -> str | None:
    padded = b64 + "=" * (-len(b64) % 4)
    try:
        decoded = base64.b64decode(padded).decode("utf-8", "replace")
    except ValueError:
        return None
    m = TEXTURE_URL.search(decoded)
    return m.group(0).replace("https://", "http://") if m else None


def material_key(name: str) -> str:
    return "minecraft:" + name.lower()


def entity_id(name: str) -> str:
    snake = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", name).lower() if not name.isupper() else name.lower()
    return "minecraft:" + ENTITY_RENAMES.get(snake, snake)


def hex_color(r: int, g: int, b: int) -> str:
    return f"#{r:02x}{g:02x}{b:02x}"


def colors_in(src: str) -> list[str]:
    """Literal Bukkit colours, in order of appearance."""
    found = []
    pattern = r"Color\.fromRGB\(\s*([^()]*?)\s*\)|(?<![\w.])Color\.([A-Z]+)\b"
    for m in re.finditer(pattern, src):
        value = None
        if m.group(2):
            value = BUKKIT_COLORS.get(m.group(2))
        else:
            parts = [p.strip() for p in m.group(1).split(",")]
            if len(parts) == 3 and all(p.isdigit() for p in parts):
                value = hex_color(*(int(p) for p in parts))
            elif len(parts) == 1 and re.fullmatch(r"0x[0-9a-fA-F]+|\d+", parts[0]):
                value = "#" + format(int(parts[0], 0), "06x")
        if value and value not in found:
            found.append(value)
    return found


def strip_formatting(text: str) -> str:
    text = re.sub(r"§[0-9a-fk-orA-FK-OR]", "", text)
    return re.sub(r"</?[a-z_#!][\w:#-]*>", "", text)


def text_colors(text: str) -> list[str]:
    names = [LEGACY_CODES[c.lower()] for c in re.findall(r"§([0-9a-fA-F])", text)]
    names += [t for t in re.findall(r"<([a-z_]+)>", text) if t in LEGACY_CODES.values()]
    return names


def dedupe(items):
    out = []
    for item in items:
        if item not in out:
            out.append(item)
    return out


# MineplexUI: icons, descriptions, skulls, banners, titles

def load_i18n(ui: Path) -> dict[str, str]:
    src = read(ui / UI_PKG / "i18n/CosmeticsI18n.java")
    texts = {}
    pattern = rf"@Text\(\s*((?:{STRING}\s*\+?\s*)+)\)(.*?)\s(\w+)\("
    for m in re.finditer(pattern, src, re.S):
        texts[m.group(3)] = "".join(literals(m.group(1)))
    return texts


class Descriptions:
    """Resolves `XCosmeticDescriptions.method(args)` to plain text lines."""

    def __init__(self, ui: Path, i18n: dict[str, str]):
        self.i18n = i18n
        self.classes = {}
        for path in (ui / UI_PKG / "cosmetics").glob("*Descriptions.java"):
            self.classes[path.stem] = method_bodies(read(path))

    def resolve(self, expr: str) -> list[str]:
        m = re.match(r"(\w+Descriptions)\.(\w+)\(", expr)
        if not m:
            return self.scan(expr, {}, {})
        inner, _ = call_args(expr, m.end() - 1)
        methods = self.classes.get(m.group(1), {})
        args = [self.argument(a) for a in split_top(inner)]
        return self.call(methods, m.group(2), args)

    def argument(self, expr: str) -> list[str]:
        if re.fullmatch(STRING, expr.strip()):
            return [unquote(expr.strip())]
        return self.scan(expr, {}, {})

    def call(self, methods: dict, name: str, args: list[list[str]]) -> list[str]:
        if name not in methods:
            return []
        params, body = methods[name]
        names = [p.split()[-1] for p in params.split(",") if p.strip()]
        bound = {}
        for index, param in enumerate(names):
            if "..." in params.split(",")[index]:
                bound[param] = [line for arg in args[index:] for line in arg]
            elif index < len(args):
                bound[param] = args[index]
        return self.scan(body, methods, bound)

    def scan(self, src: str, methods: dict, bound: dict) -> list[str]:
        """Walks an expression left to right, collecting the description lines it builds."""
        lines, i = [], 0
        token = re.compile(r'CosmeticsI18n\.TEXT\.(\w+)\(|Component\.text\(|Component\.empty\(\)|"|\b([a-z]\w*)\b(\s*\()?')
        while True:
            m = token.search(src, i)
            if not m:
                return lines
            if m.group(0) == '"':
                _, i = re.compile(STRING).match(src, m.start()).span()
                continue
            if m.group(1):
                lines.append(strip_formatting(self.i18n.get(m.group(1), "")))
                _, i = call_args(src, m.end() - 1)
            elif m.group(0) == "Component.text(":
                inner, i = call_args(src, m.end() - 1)
                lines.append(strip_formatting("".join(literals(split_top(inner)[0]))))
            elif m.group(0) == "Component.empty()":
                lines.append("")
                i = m.end()
            elif m.group(3) and m.group(2) in methods:
                inner, i = call_args(src, m.end() - 1)
                args = [self.scan(a, methods, bound) for a in split_top(inner)]
                lines.extend(self.call(methods, m.group(2), args))
            else:
                lines.extend(bound.get(m.group(2), []))
                i = m.end(2)


def banner_patterns(ui: Path) -> dict[str, str]:
    src = read(ui / UI_PKG / "menus/community/banner/BannerPattern.java")
    return {name: unquote(args[0]) for name, _, args in parse_constants(enum_body(src, "BannerPattern"))}


def companion_heads(common: Path) -> dict[str, str]:
    src = read(common / COMMON_PKG / "Companion.java")
    return {name: unquote(args[1]) for name, _, args in parse_constants(enum_body(src, "Companion"))}


def ui_visuals(ui: Path, common: Path) -> dict[str, dict]:
    """Per Cosmetic constant: icon, description, skull(s) and banner from CosmeticVisuals."""
    i18n = load_i18n(ui)
    descriptions = Descriptions(ui, i18n)
    patterns = banner_patterns(ui)
    companions = companion_heads(common)
    src = read(ui / UI_PKG / "cosmetics/CosmeticVisuals.java")
    out = {}
    for _, _, args in parse_constants(enum_body(src, "CosmeticVisuals")):
        cosmetic = re.search(r"Cosmetic\.(\w+)", args[0]).group(1)
        entry = {}
        icon = re.search(r'MaterialKey\.of\("([^"]+)"\)', args[1])
        if icon:
            entry["icon"] = icon.group(1)
        lines = descriptions.resolve(args[2])
        if any(lines):
            entry["description"] = lines
        extra = args[3] if len(args) > 3 else ""
        if extra.startswith('"'):
            entry["skull"] = texture_url(unquote(extra))
        elif "SkullAnimation" in extra:
            frames = re.findall(rf"frame\(\s*{STRING}\s*,\s*({STRING})\s*\)", extra)
            entry["skullFrames"] = [texture_url(unquote(f)) for f in frames]
        elif "BannerVisual" in extra:
            base = re.search(r"BannerVisual\(\s*BannerColor\.(\w+)", extra).group(1)
            layers = re.findall(r"Layer\(\s*BannerColor\.(\w+),\s*BannerPattern\.(\w+)\)", extra)
            entry["banner"] = {
                "base": base.lower(),
                "patterns": [{"pattern": "minecraft:" + patterns[p], "color": c.lower()} for c, p in layers],
            }
        elif extra.startswith("Companion."):
            name = extra.split(".")[1]
            entry["skull"] = texture_url(companions[name])
        out[cosmetic] = {k: v for k, v in entry.items() if v}
    return out


TITLE_COLOR_SPEC_HELPERS = {"rotatingGameTitleTier", "scrollingShimmer"}


def title_tier(expr: str, i18n: dict[str, str]) -> dict:
    helper = re.match(r"(\w+)\(", expr).group(1)
    pieces, colors = [], []
    token = re.compile(rf"CosmeticsI18n\.TEXT\.(\w+)\(\)|({STRING})|TextColor\.([A-Z_]+)")
    for m in token.finditer(expr):
        if m.group(1):
            raw = i18n.get(m.group(1), "")
            pieces.append(strip_formatting(raw))
            colors += text_colors(raw)
        elif m.group(2):
            raw = unquote(m.group(2))
            colors += text_colors(raw)
            if strip_formatting(raw).strip():
                pieces.append(strip_formatting(raw))
        else:
            colors.append(m.group(3).lower())
    if helper in TITLE_COLOR_SPEC_HELPERS:
        for spec in pieces[1:]:
            colors += [word for word in re.findall(r"[a-z_]+", spec) if word in LEGACY_CODES.values()]
        pieces = pieces[:1]
    tier = {"colors": dedupe(colors)}
    if helper == "animatedTier":
        tier["text"] = pieces[0]
        tier["frames"] = pieces
    else:
        text = ""
        for piece in pieces:
            needs_space = text and not text[-1].isspace() and not piece[:1].isspace()
            text += (" " if needs_space else "") + piece
        tier["text"] = text.strip()
    return tier


def titles(ui: Path) -> dict[str, dict]:
    i18n = load_i18n(ui)
    src = read(ui / UI_PKG / "cosmetics/TitleVisuals.java")
    out = {}
    for _, _, args in parse_constants(enum_body(src, "TitleVisuals")):
        cosmetic = re.search(r"Cosmetic\.(\w+)", args[0]).group(1)
        tiers_expr = args[1]
        list_of = re.match(r"(?:java\.util\.)?List\.of\(", tiers_expr)
        if list_of:
            inner, _ = call_args(tiers_expr, list_of.end() - 1)
            tiers = [title_tier(t, i18n) for t in split_top(inner)]
        else:
            tiers = [title_tier(tiers_expr, i18n)]
        title = {"text": tiers[0]["text"], "colors": tiers[0]["colors"]}
        if "frames" in tiers[0]:
            title["frames"] = tiers[0]["frames"]
        if len(tiers) > 1:
            title["tiers"] = tiers
        out[cosmetic] = title
    return out


# Common: identifiers, categories, sets

def load_cosmetics(common: Path) -> dict[str, dict]:
    pkg = common / COMMON_PKG
    cat_src = read(pkg / "CosmeticCategory.java")
    hidden_categories = {
        name for name, ann, _ in parse_constants(enum_body(cat_src, "CosmeticCategory")) if "PublicHide" in ann
    }
    src = read(pkg / "Cosmetic.java")
    cosmetics = {}
    for name, ann, args in parse_constants(enum_body(src, "Cosmetic")):
        category = args[2].split(".")[-1]
        cosmetics[name] = {
            "id": unquote(args[1]),
            "category": category,
            "hidden": is_hidden(ann, category, hidden_categories),
        }
    return cosmetics


def cosmetic_sets(common: Path) -> dict[str, str]:
    src = read(common / COMMON_PKG / "CosmeticSet.java")
    membership = {}
    for name, _, args in parse_constants(enum_body(src, "CosmeticSet")):
        for arg in args:
            m = re.fullmatch(r"Cosmetic\.(\w+)", arg)
            if m:
                membership[m.group(1)] = name
    return membership


# Flint: entities, skins, blocks, particles, costume colours

class Flint:
    def __init__(self, flint: Path, legacy: Path | None):
        self.root = flint / FLINT_PKG
        self.sources = {p.stem: read(p) for p in self.root.rglob("*.java")}
        behaviour = self.sources["MorphSkins"]
        self.skins = {
            name: unquote(b64)
            for name, b64 in re.findall(rf"Skin (\w+) = new Skin\(\s*({STRING})", behaviour)
        }
        self.legacy_skins = {}
        self.legacy_pets = {}
        if legacy:
            skin_src = read(legacy / SKIN_DATA)
            self.legacy_skins = {
                name: unquote(b64)
                for name, b64 in re.findall(rf"SkinData (\w+) = new SkinData\(\s*({STRING})", skin_src)
            }
            pet_src = read(legacy / PET_TYPE)
            for _, _, args in parse_constants(enum_body(pet_src, "PetType")):
                cosmetic = re.search(r"Cosmetic\.(\w+)", args[0])
                entity = re.search(r"EntityType\.(\w+)", args[1])
                if cosmetic and entity:
                    self.legacy_pets[cosmetic.group(1)] = entity_id(entity.group(1))

    def files(self, directories: set[str]):
        for path in sorted(self.root.glob("impl/*/*.java")):
            if path.parent.name in directories:
                src = read(path)
                cosmetic = cosmetic_of(src)
                if cosmetic:
                    yield path.parent.name, cosmetic, src

    def skull_from(self, src: str) -> str | None:
        m = re.search(r"PetSkulls\.(\w+)\(\)", src)
        if m:
            helper = self.sources["PetSkulls"]
            src = returned(helper, m.group(1)) + "\n" + helper
        m = re.search(r"TrailItems\.skull\((\w+(?:\.\w+)*)(?:\(\))?\)", src)
        if not m:
            return None
        ref = m.group(1)
        skin = re.fullmatch(r"MorphSkins\.(\w+)\.value", ref)
        if skin:
            return texture_url(self.skins[skin.group(1)])
        const = re.search(rf"\b{ref}\s*=\s*({STRING})", src)
        return texture_url(unquote(const.group(1))) if const else None

    def creature(self, folder: str, cosmetic: str, src: str) -> dict:
        entry, variant = {}, []

        block = re.search(r"setBukkitBlockState\(Material\.(\w+)", src)
        block_expr = returned(src, "blockMaterial") or ""
        for const in re.findall(r"\b[A-Z][A-Z0-9_]+\b", block_expr):
            value = re.search(rf"\b{const}\s*=\s*(Material\.\w+);", src)
            block_expr += " " + value.group(1) if value else ""
        block_material = re.search(r"Material\.(\w+)", block_expr)
        stand_item = re.search(r"(?:EquipmentSlot\.HEAD,|spawnStand\([^;]*?,)\s*new ItemStack\(Material\.(\w+)\)", src)
        entity, hidden = self.entity(src)
        if block:
            entry["block"] = material_key(block.group(1))
        elif block_material:
            entry["block"] = material_key(block_material.group(1))
        elif stand_item and "ArmorStand" in src and not entity:
            entry["block"] = material_key(stand_item.group(1))

        skin_expr = returned(src, "skin")
        if skin_expr:
            named = re.fullmatch(r"MorphSkins\.(\w+)", skin_expr)
            local = re.search(rf"new MorphSkins\.Skin\(\s*({STRING})", skin_expr)
            if named:
                entry["skin"] = texture_url(self.skins[named.group(1)])
            elif local:
                entry["skin"] = texture_url(unquote(local.group(1)))
        legacy_skin = re.search(r"SkinData\.(\w+)", src)
        if "skin" not in entry and legacy_skin and legacy_skin.group(1) in self.legacy_skins:
            entry["skin"] = texture_url(self.legacy_skins[legacy_skin.group(1)])

        if not entity and folder == "balloon" and returned(src, "minecart") == "true":
            entity = "minecraft:minecart"
        if not entity and folder == "pet" and cosmetic in self.legacy_pets and "block" not in entry:
            entity = self.legacy_pets[cosmetic]
            variant.append("from legacy PetType")
        if entity and "block" not in entry:
            entry["entity"] = entity
            if hidden:
                variant.append("invisible body")

        skull = self.skull_from(src)
        if skull:
            entry["skull"] = skull

        notes = self.variant(folder, src)
        if "entity" not in entry:
            notes = [note for note in notes if note.startswith("custom model")]
        variant += notes
        if variant:
            entry["variant"] = ", ".join(dedupe(variant))
        return entry

    def entity(self, src: str) -> tuple[str | None, bool]:
        disguise = re.search(r"VanillaDisguiseType\.\w+,\s*EntityType\.(\w+)", src)
        if disguise and disguise.group(1) != "FALLING_BLOCK":
            return entity_id(disguise.group(1)), False
        for method in ("mob", "horseType"):
            expr = returned(src, method)
            if expr and expr.startswith("EntityType."):
                return entity_id(expr.split(".")[1]), False
        if superclass(src) == "HorseMountCosmetic":
            return "minecraft:horse", False
        spawns = []
        for m in re.finditer(r"spawn(?:Pet|Rideable)Mob\(", src):
            args = split_top(call_args(src, m.end() - 1)[0])
            if len(args) > 1 and args[1].endswith(".class"):
                spawns.append((args[1][:-len(".class")], " ".join(args[2:])))
        for cls, configure in spawns:
            if "hide" not in configure:
                return entity_id(cls), False
        for cls in re.findall(r"CosmeticOutput\.spawn\([^;]*?,\s*(\w+)\.class", src, re.S):
            if cls not in NON_MOB_CLASSES:
                return entity_id(cls), False
        if spawns:
            return entity_id(spawns[0][0]), True
        return None, False

    def variant(self, folder: str, src: str) -> list[str]:
        notes = []
        if re.search(r"\.setBaby\(\)", src) or (folder == "balloon" and returned(src, "mob") and returned(src, "baby") != "false"):
            notes.append("baby")
        for kind in ("Color", "Style"):
            m = re.search(rf"Horse\.{kind}\.(\w+)", src)
            if m:
                notes.append(f"horse {kind.lower()} {m.group(1).lower()}")
        for m in re.finditer(r"(Cat|Rabbit|Villager)\.(Type|Profession)\.(\w+)", src):
            notes.append(f"{m.group(1).lower()} {m.group(2).lower()} {m.group(3).lower()}")
        for m in re.finditer(r"set(Color|CollarColor)\(DyeColor\.(\w+)\)", src):
            notes.append(f"{'collar ' if m.group(1) == 'CollarColor' else ''}{m.group(2).lower()}")
        if "setPowered(true)" in src:
            notes.append("powered")
        if "setAngry(true)" in src:
            notes.append("angry")
        armour = returned(src, "armour")
        if armour and armour.startswith("Material."):
            notes.append("armour " + armour.split(".")[1].lower())
        model = re.search(rf"MODEL\s*=\s*({STRING})", src)
        if model:
            notes.append("custom model " + unquote(model.group(1)))
        return notes

    def particles(self, folder: str, cosmetic: str, src: str) -> dict:
        parent = self.sources.get(superclass(src) or "", "")
        helpers = [
            self.sources[name] for name in dedupe(re.findall(r"\b([A-Z]\w+)\.\w+\(", src))
            if name in self.sources and not name.startswith("Preview")
        ]
        combined = "\n".join([src, parent] + helpers)
        entry = {}
        names = dedupe(re.findall(r"Particle\.([A-Z][A-Z0-9_]*)(?!\w)", combined))
        if names:
            entry["particles"] = [n.lower() for n in names]
        shape = particle_shape(folder, cosmetic, superclass(src))
        if shape:
            entry["shape"] = shape
        dust = colors_in(src)
        if dust:
            entry["dust"] = dust
        image = re.search(r"String\[\] IMAGE = \{(.*?)\};", src, re.S)
        if image:
            entry["image"] = pixel_rows(literals(image.group(1)))
        items = dedupe(re.findall(r"new ItemStack\(Material\.(\w+)", src))
        if items:
            entry["items"] = [material_key(i) for i in items]
        return entry

    def suit_colours(self) -> dict[str, str]:
        src = self.sources["CostumeCosmetic"]
        m = re.search(r"SUIT_COLOURS = Map\.of\((.*?)\);", src, re.S)
        args = split_top(m.group(1))
        colours = {}
        for key, value in zip(args[::2], args[1::2]):
            found = colors_in(value)
            if found:
                colours[unquote(key)] = found[0]
        return colours


SHAPE_WORDS = [
    ("WINGS", "wings"), ("CAPE", "cape"), ("TAIL", "tail"), ("JET_PACK", "jetpack"),
    ("HALO", "halo"), ("RINGS", "rings"), ("HELIX", "helix"), ("SWIRL", "helix"), ("TWIRL", "helix"),
    ("RAIN_CLOUD", "cloud above head"), ("DOME", "dome"), ("SHIELD", "orbit"), ("TREE", "tree"),
    ("WALK", "footprints"), ("TRAIL", "trail"), ("AURA", "aura"),
]


def particle_shape(folder: str, cosmetic: str, parent: str | None) -> str | None:
    if parent == "WingsCosmetic":
        return "wings"
    if folder == "particle":
        for word, shape in SHAPE_WORDS:
            if word in cosmetic:
                return shape
    if parent == "OrbitingStandsCosmetic":
        return "orbit"
    if parent == "ImageCosmetic":
        return "image"
    return {"arrowtrail": "trail", "death": "burst", "doublejump": "burst"}.get(folder)


def pixel_rows(rows: list[str]) -> list[list[str | None]]:
    """ImageCosmetic pixel art: one list per row, '#rrggbb' or null for transparent."""
    grid = []
    for row in rows:
        cells = []
        for cell in filter(None, row.split("/")):
            r, g, b = (int(v) for v in cell.split(","))
            cells.append(None if (r, g, b) == (-1, -1, -1) else hex_color(r, g, b))
        grid.append(cells)
    return grid


ARMOR_SLOTS = {"helmet": "helmet", "chestplate": "chestplate", "leggings": "leggings", "boots": "boots"}


def costume_slot(cosmetic: str, icon: str) -> str:
    for suffix, slot in ARMOR_SLOTS.items():
        if icon.endswith(suffix):
            return slot
    if re.search(r"(BOOTS|HOOVES)$", cosmetic):
        return "boots"
    if re.search(r"(LEGS|LEGGINGS|PANTS)$", cosmetic):
        return "leggings"
    if re.search(r"(CHEST|CHESTPLATE|SHIRT|JACKET)$", cosmetic):
        return "chestplate"
    return "helmet"


def costume_armor(cosmetic: str, icon: str, suits: dict[str, str], sets: dict[str, str]) -> dict:
    name = icon.split(":")[-1]
    material = name.split("_")[0] if any(name.endswith(s) for s in ARMOR_SLOTS) else name
    armor = {"slot": costume_slot(cosmetic, name), "material": material}
    if material == "leather":
        for suit, colour in suits.items():
            if cosmetic.startswith(f"COSTUME_{suit}"):
                armor["color"] = colour
    if cosmetic in sets:
        armor["set"] = sets[cosmetic]
    return armor


# Assembly and reporting

def build(ui: Path, common: Path, flint_root: Path, legacy: Path | None) -> tuple[dict, dict]:
    cosmetics = load_cosmetics(common)
    visuals = ui_visuals(ui, common)
    title_data = titles(ui)
    sets = cosmetic_sets(common)
    flint = Flint(flint_root, legacy)
    suits = flint.suit_colours()

    per_constant = {name: dict(entry) for name, entry in visuals.items()}
    for name, title in title_data.items():
        per_constant.setdefault(name, {})["title"] = title
    for folder, name, src in flint.files(CREATURE_DIRS):
        target = per_constant.setdefault(name, {})
        for key, value in flint.creature(folder, name, src).items():
            target.setdefault(key, value)
        carries_icon = folder == "balloon" and returned(src, "carriedItem") is None
        if carries_icon and "icon" in target and not {"entity", "block", "skull"} & target.keys():
            target["block"] = target["icon"]
    for folder, name, src in flint.files(PARTICLE_DIRS):
        per_constant.setdefault(name, {}).update(flint.particles(folder, name, src))
    for name, meta in cosmetics.items():
        if meta["category"] == "GADGET_COSTUME" and "icon" in per_constant.get(name, {}):
            per_constant[name]["armor"] = costume_armor(name, per_constant[name]["icon"], suits, sets)

    output = {}
    for name, meta in cosmetics.items():
        if meta["hidden"] or not per_constant.get(name):
            continue
        output[meta["id"]] = per_constant[name]
    return output, cosmetics


MODEL_DIRS = ("ModernEngine/src/main/resources/bbmodels", "ModernEngine/src/main/resources/christmaschaos-bbmodels")
MODELS_OUT = Path(__file__).resolve().parent.parent / "web" / "public" / "models"


def slim_bbmodel(data: dict) -> dict:
    """What the viewer needs from a Blockbench model: cubes, bone tree, embedded textures.

    Animations and plugin fields make up most of the file and are dropped.
    """
    cube_keys = ("from", "to", "origin", "rotation", "inflate", "faces", "uuid", "visibility")
    group_keys = ("name", "origin", "rotation", "uuid", "visibility", "children")

    def group(node):
        if isinstance(node, str):
            return node
        out = {k: node[k] for k in group_keys if k in node}
        out["children"] = [group(c) for c in node.get("children", [])]
        return out

    elements = []
    for e in data.get("elements", []):
        if e.get("type", "cube") != "cube" or e.get("visibility") is False:
            continue
        cube = {k: e[k] for k in cube_keys if k in e}
        cube["faces"] = {
            side: {k: face[k] for k in ("uv", "texture", "rotation") if k in face}
            for side, face in e.get("faces", {}).items()
            if face.get("texture") is not None
        }
        elements.append(cube)
    return {
        "resolution": data.get("resolution", {"width": 16, "height": 16}),
        "elements": elements,
        "outliner": [group(n) for n in data.get("outliner", [])],
        "textures": [
            {k: t[k] for k in ("source", "width", "height", "uv_width", "uv_height") if k in t}
            for t in data.get("textures", [])
        ],
    }


def export_models(flint_root: Path, output: dict) -> None:
    """Writes the Blockbench model of each cosmetic drawn with a custom model, and points its visual at it."""
    MODELS_OUT.mkdir(parents=True, exist_ok=True)
    for identifier, entry in output.items():
        m = re.search(r"custom model (\w+)", entry.get("variant", ""))
        if not m:
            continue
        name = m.group(1)
        source = next((flint_root / d / f"{name}.bbmodel" for d in MODEL_DIRS if (flint_root / d / f"{name}.bbmodel").exists()), None)
        if source is None:
            print(f"  no bbmodel for {identifier} ({name})", file=sys.stderr)
            continue
        slim = slim_bbmodel(json.loads(source.read_text(encoding="utf-8")))
        (MODELS_OUT / f"{name}.json").write_text(json.dumps(slim, separators=(",", ":")), encoding="utf-8")
        entry["model"] = name


def report(output: dict, cosmetics: dict) -> None:
    keys = ["icon", "description", "skull", "skullFrames", "banner", "entity", "skin", "block",
            "particles", "shape", "dust", "armor", "title"]
    by_category = {}
    for meta in cosmetics.values():
        if not meta["hidden"]:
            by_category.setdefault(meta["category"], []).append(meta["id"])

    print(f"{'category':<22}{'total':>6}  " + "  ".join(keys))
    for category, ids in sorted(by_category.items()):
        counts = [sum(1 for i in ids if key in output.get(i, {})) for key in keys]
        cells = "  ".join(f"{c:>{len(k)}}" if c else " " * len(k) for c, k in zip(counts, keys))
        print(f"{category:<22}{len(ids):>6}  {cells}")

    print("\nCreature cosmetics without entity/skin/block:")
    for category in sorted(CREATURE_CATEGORIES):
        missing = [
            i for i in by_category.get(category, [])
            if not {"entity", "skin", "block"} & output.get(i, {}).keys()
        ]
        for identifier in missing:
            note = " (has skull)" if "skull" in output.get(identifier, {}) else ""
            print(f"  {category:<16} {identifier}{note}")

    print("\nParticle cosmetics without particle types:")
    for category in sorted(PARTICLE_CATEGORIES):
        for identifier in by_category.get(category, []):
            entry = output.get(identifier, {})
            if "particles" not in entry:
                hint = ", items" if "items" in entry else ""
                print(f"  {category:<18} {identifier}{' (shape ' + entry['shape'] + hint + ')' if 'shape' in entry else ''}")


def export_from_git(workspace: Path, dest: Path) -> dict[str, Path]:
    """Exports the needed paths of each repo's default branch into dest."""
    roots = {}
    for key, repo in REPOS.items():
        repo_path = workspace / repo
        subprocess.run(["git", "-C", str(repo_path), "fetch", "-q", "origin"], check=True)
        head = subprocess.run(
            ["git", "-C", str(repo_path), "symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"],
            capture_output=True, text=True,
        ).stdout.strip() or "origin/main"
        archive = subprocess.run(
            ["git", "-C", str(repo_path), "archive", "--format=tar", head, *GIT_PATHS[key]],
            check=True, capture_output=True,
        ).stdout
        roots[key] = dest / repo
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            if hasattr(tarfile, "data_filter"):
                tar.extraction_filter = tarfile.data_filter
            tar.extractall(roots[key])
        print(f"{repo}: {head}", file=sys.stderr)
    return roots


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--ui", type=Path, help="MineplexUI checkout")
    parser.add_argument("--common", type=Path, help="Common checkout")
    parser.add_argument("--flint", type=Path, help="Flint checkout")
    parser.add_argument("--legacy", type=Path, help="LegacyEngine checkout (optional: legacy pet table, skins)")
    parser.add_argument("--from-git", type=Path, metavar="WORKSPACE",
                        help="folder holding all four repos; exports their default branches")
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parent.parent / "data" / "visuals.json")
    args = parser.parse_args()

    with tempfile.TemporaryDirectory() as tmp:
        if args.from_git:
            roots = export_from_git(args.from_git, Path(tmp))
        else:
            if not (args.ui and args.common and args.flint):
                parser.error("give --ui, --common and --flint, or --from-git")
            roots = {"ui": args.ui, "common": args.common, "flint": args.flint, "legacy": args.legacy}
        output, cosmetics = build(roots["ui"], roots["common"], roots["flint"], roots.get("legacy"))
        export_models(roots["flint"], output)

    args.out.parent.mkdir(exist_ok=True)
    args.out.write_text(json.dumps(output, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(output)} cosmetics with visual data -> {args.out}\n")
    report(output, cosmetics)


if __name__ == "__main__":
    main()
