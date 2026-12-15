"""Builds data/catalog.json from the game's Cosmetic enum (Common repo).

Usage: python scripts/extract_catalog.py <path to Common checkout> [icons.json]

Cosmetics annotated @PublicHide, or in a @PublicHide category, are left out:
the Public API does not expose them either. SHOWN_CATEGORIES are the exception:
hidden from the API, but the site lists them (Plex Pass companions).

Each cosmetic's `source` (how a player gets it) comes from, in order:
  1. data/sources.json, for routes the enum does not say (title tracks, Castle Siege
     levels, level rewards, tournaments). Checked against the game code by hand.
  2. Its unlock source in the enum (rank, season, Plex Pass, bundle, level, achievement).
  3. Treasure chests, but only when the game would drop it: Common's
     TreasureType.eligible() takes DEFAULT-source cosmetics of rarity Common to
     Legendary that are not @NotInChests or @DefaultUnlocked.
  Otherwise it is null, and the site says it does not know.
"""

import json
import re
import sys
from pathlib import Path

PKG = "src/main/java/com/mineplex/common/cosmetics"


def strip_comments(src: str) -> str:
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    return re.sub(r"//[^\n]*", "", src)


def enum_body(src: str, name: str) -> str:
    start = src.index("{", src.index(f"enum {name}")) + 1
    depth, i, in_str = 0, start, False
    while i < len(src):
        c = src[i]
        if in_str:
            if c == "\\":
                i += 1
            elif c == '"':
                in_str = False
        elif c == '"':
            in_str = True
        elif c in "({":
            depth += 1
        elif c in ")}":
            depth -= 1
        elif c == ";" and depth == 0:
            return src[start:i]
        i += 1
    raise ValueError("enum body not terminated")


def split_top(s: str, sep: str = ",") -> list[str]:
    out, depth, cur, in_str, i = [], 0, [], False, 0
    while i < len(s):
        c = s[i]
        if in_str:
            cur.append(c)
            if c == "\\":
                cur.append(s[i + 1])
                i += 1
            elif c == '"':
                in_str = False
        elif c == '"':
            in_str = True
            cur.append(c)
        elif c in "({[":
            depth += 1
            cur.append(c)
        elif c in ")}]":
            depth -= 1
            cur.append(c)
        elif c == sep and depth == 0:
            out.append("".join(cur).strip())
            cur = []
        else:
            cur.append(c)
        i += 1
    if "".join(cur).strip():
        out.append("".join(cur).strip())
    return out


def java_string(expr: str) -> str:
    parts = re.findall(r'"((?:[^"\\]|\\.)*)"', expr)
    return "".join(p.encode().decode("unicode_escape") for p in parts)


def parse_constants(body: str):
    for entry in split_top(body):
        annotations = re.findall(r"@(\w+)", entry.split("(")[0])
        m = re.match(r"(?:@\w+(?:\([^)]*\))?\s*)*([A-Z0-9_]+)\s*(?:\((.*)\))?\s*$", entry, re.S)
        if not m:
            continue
        yield m.group(1), annotations, split_top(m.group(2) or "")


SEASONS = {
    "SPRING": "Spring event", "SUMMER": "Summer event", "FALL": "Fall event",
    "WINTER": "Winter event", "FESTIVE": "Festive Chests (Crystal Shop)", "VALENTINES": "Valentine's event",
    "EASTER": "Easter event", "ST_PATRICKS": "St Patrick's event", "FREEDOM": "Freedom event",
    "HALLOWEEN": "Halloween event", "THANKSGIVING": "Thanksgiving event",
    "HYPE_TRAIN_CARTS": "Hype Train carts", "FISHING": "Fishing",
    "ELITE": "Elite rank", "MYTHIC": "Mythic rank", "CELESTIAL": "Celestial rank",
    "DIVINE": "Divine rank", "CREATOR": "Staff rank: Content Creator", "TRAINEE": "Staff rank: Trainee",
}

# Rank names as the enum spells them; staff ranks read as such, donor ranks keep "<name> rank".
STAFF_RANKS = {
    "Builder": "Builder", "Trainee": "Trainee", "Mod": "Moderator", "Sr.Mod": "Sr. Moderator",
    "Content": "Content Creator", "Developer": "Developer", "QA": "QA", "QAManager": "QA Manager",
    "GI": "GI", "Admin": "Admin", "Media": "Media", "EventSquad": "Event Squad",
}


# In-game category names that read wrong beside the others in a contents list.
# @PublicHide categories the site lists anyway, with every cosmetic in them.
SHOWN_CATEGORIES = {"GADGET_COMPANION"}


def is_hidden(annotations: list[str], category: str, hidden_categories: set[str]) -> bool:
    if category in SHOWN_CATEGORIES:
        return False
    return "PublicHide" in annotations or category in hidden_categories


LABEL_FIXES = {"Divine Symbol": "Divine Symbols"}


def unlock_source(expr: str | None) -> str | None:
    """None means the default route: treasure chests and the regular shop."""
    if not expr:
        return None
    expr = expr.replace("CosmeticUnlockSource.", "").strip()
    call = re.match(r"(\w+)\((.*)\)$", expr, re.S)
    if not call:
        return None if expr == "DEFAULT" else SEASONS.get(expr, expr.replace("_", " ").title())
    fn, arg = call.group(1), call.group(2).strip()
    value = java_string(arg) if arg.startswith('"') else arg
    if fn == "rank" and value in STAFF_RANKS:
        return f"Staff rank: {STAFF_RANKS[value]}"
    return {
        "rank": f"{value} rank",
        "battlepass": f"Plex Pass season {value}",
        "requiredLevel": f"Level {value} reward",
        "bundle": f"{value if value.lower().endswith('bundle') else value + ' bundle'} (Crystal Shop)",
        "achievement": f"Achievement: {value}",
    }.get(fn, value)


# Rarities that carry a treasure-chest weight (Common treasure/TreasureType.java).
CHEST_RARITIES = {"COMMON", "UNCOMMON", "RARE", "LEGENDARY"}


def chest_source(rarity: str, consumable: bool, annotations: list[str]) -> str | None:
    if rarity not in CHEST_RARITIES or "NotInChests" in annotations or "DefaultUnlocked" in annotations:
        return None
    return "Treasure chests (gives ammo)" if consumable else "Treasure chests"


def main() -> None:
    common = Path(sys.argv[1])
    icons = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8")) if len(sys.argv) > 2 else {}
    pkg = common / PKG

    cat_src = strip_comments((pkg / "CosmeticCategory.java").read_text(encoding="utf-8"))
    categories = {}
    for name, ann, args in parse_constants(enum_body(cat_src, "CosmeticCategory")):
        categories[name] = {"label": java_string(args[0]), "hidden": "PublicHide" in ann}

    rar_src = strip_comments((pkg / "CosmeticRarity.java").read_text(encoding="utf-8"))
    rarities = [
        {"key": name, "label": java_string(args[0]), "chatColor": java_string(args[1])}
        for name, _, args in parse_constants(enum_body(rar_src, "CosmeticRarity"))
    ]

    overrides_path = Path(__file__).resolve().parent.parent / "data" / "sources.json"
    overrides = json.loads(overrides_path.read_text(encoding="utf-8")) if overrides_path.exists() else {}
    overrides.pop("_about", None)

    src = strip_comments((pkg / "Cosmetic.java").read_text(encoding="utf-8"))
    cosmetics, hidden = [], 0
    for const, ann, args in parse_constants(enum_body(src, "Cosmetic")):
        category = args[2].split(".")[-1]
        if is_hidden(ann, category, {k for k, v in categories.items() if v["hidden"]}):
            hidden += 1
            continue
        identifier = java_string(args[1])
        rarity = args[3].split(".")[-1]
        consumable = args[4] == "true"
        source = unlock_source(args[5] if len(args) > 5 else None)
        if source is None:
            source = chest_source(rarity, consumable, ann)
        item = {
            "id": identifier,
            "name": java_string(args[0]),
            "category": category,
            "rarity": rarity,
            "consumable": consumable,
            "source": overrides.get(identifier, source),
            "defaultUnlocked": "DefaultUnlocked" in ann,
        }
        if identifier in icons:
            item["visual"] = icons[identifier]
        cosmetics.append(item)

    out = {
        "categories": [
            {"key": k, "label": LABEL_FIXES.get(v["label"], v["label"])} for k, v in categories.items()
            if not v["hidden"] or k in SHOWN_CATEGORIES
        ],
        "rarities": rarities,
        "cosmetics": cosmetics,
    }
    dest = Path(__file__).resolve().parent.parent / "data" / "catalog.json"
    dest.parent.mkdir(exist_ok=True)
    dest.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(cosmetics)} public cosmetics, {hidden} hidden, -> {dest}")


if __name__ == "__main__":
    main()
