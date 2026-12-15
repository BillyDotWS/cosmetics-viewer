"""Exports the win-effect rooms to web/public/rooms/<name>.json.

Usage: python scripts/export_rooms.py <Flint schematics dir> <LegacyEngine update/schematic dir>

Rooms come from Flint's bundled .schem files (converted from LegacyEngine's deployment folder with
Mojang's DataFixer), except the ones Flint never bundled, read here from LegacyEngine's .schematic.

Each file holds the size, the WorldEdit anchor (`offset`: block (0,0,0) lands on base + offset),
the palette of block states, the blocks as run-length pairs [palette index, count, ...] in
(y * length + z) * width + x order, and the marker points (offset already applied, so they are
relative to the base location, which is where the winner stands).
"""

import json
import sys
from pathlib import Path

from legacy_blocks import connect
from schematics import read_schematic

FLINT = [
    "win_room_podium", "logo_effect", "flat_podium", "flames_podium", "snow_podium", "hype_train_room",
    "hype_train_part", "chicken_podium", "elder_guardian_podium", "lava_trap_podium", "lava_trap_podium_part_2",
    "tornado_podium", "cake_podium", "grinch_room", "win_rank_elite", "win_rank_divine", "win_rank_mythic",
    "win_rank_celestial",
]
LEGACY = {
    "castle_triumph_room": "CastleTriumphRoom",
    "castle_triumph_walls": "CastleTriumphWalls",
    "rise_of_the_dead_room": "RiseOfTheDeadRoom",
}

DEST = Path(__file__).resolve().parent.parent / "web" / "public" / "rooms"


def compact(sch: dict) -> dict:
    # Drop palette entries nothing uses (markers and connection rewrites leave some behind).
    used = sorted(set(sch["blocks"]))
    remap = {old: new for new, old in enumerate(used)}
    palette = [sch["palette"][i] for i in used]
    runs: list[int] = []
    for b in sch["blocks"]:
        b = remap[b]
        if runs and runs[-2] == b:
            runs[-1] += 1
        else:
            runs += [b, 1]
    off = sch["offset"]
    markers = [{**m, "at": [m["at"][i] + off[i] for i in range(3)]} for m in sch["markers"]]
    return {"size": sch["size"], "offset": off, "palette": palette, "runs": runs, "markers": markers}


def main() -> None:
    flint, legacy = Path(sys.argv[1]), Path(sys.argv[2])
    DEST.mkdir(parents=True, exist_ok=True)
    for name in FLINT:
        write(name, read_schematic(flint / f"{name}.schem"))
    for name, src in LEGACY.items():
        sch = read_schematic(legacy / f"{src}.schematic")
        connect(sch)
        write(name, sch)


def write(name: str, sch: dict) -> None:
    out = compact(sch)
    path = DEST / f"{name}.json"
    path.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8", newline="\n")
    print(f"{name}: {out['size']} {len(out['palette'])} states, {len(out['markers'])} markers, {path.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
