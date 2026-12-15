"""Minecraft 1.8 numeric block ids (id:data) to modern block states, for LegacyEngine's .schematic rooms.

Flint converted most rooms with Mojang's own DataFixer (tools/schematic-converter); the ones it
never bundled (Castle Triumph's courtyard and walls, Rise of the Dead's room) come through here.
Connections that 1.8 did not store (fences, panes, walls, stair corners) are worked out from the
neighbours afterwards in `connect`, as a WorldEdit paste with block updates would.
"""

COLOURS = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray",
           "cyan", "purple", "blue", "brown", "green", "red", "black"]
WOODS = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak"]
STAIRS = {53: "oak", 67: "cobblestone", 108: "brick", 109: "stone_brick", 114: "nether_brick", 128: "sandstone",
          134: "spruce", 135: "birch", 136: "jungle", 156: "quartz", 163: "acacia", 164: "dark_oak", 180: "red_sandstone"}
FENCES = {85: "oak_fence", 113: "nether_brick_fence", 188: "spruce_fence", 189: "birch_fence", 190: "jungle_fence",
          191: "dark_oak_fence", 192: "acacia_fence"}
SIMPLE = {
    0: "air", 2: "grass_block", 4: "cobblestone", 7: "bedrock", 13: "gravel", 14: "gold_ore", 15: "iron_ore",
    16: "coal_ore", 19: "sponge", 20: "glass", 21: "lapis_ore", 22: "lapis_block", 30: "cobweb", 37: "dandelion",
    41: "gold_block", 42: "iron_block", 45: "bricks", 46: "tnt", 47: "bookshelf", 48: "mossy_cobblestone",
    49: "obsidian", 52: "spawner", 56: "diamond_ore", 57: "diamond_block", 58: "crafting_table", 73: "redstone_ore",
    79: "ice", 80: "snow_block", 81: "cactus", 82: "clay", 83: "sugar_cane", 87: "netherrack", 88: "soul_sand",
    89: "glowstone", 101: "iron_bars", 102: "glass_pane", 103: "melon", 110: "mycelium", 111: "lily_pad",
    112: "nether_bricks", 121: "end_stone", 122: "dragon_egg", 129: "emerald_ore", 133: "emerald_block",
    147: "light_weighted_pressure_plate", 148: "heavy_weighted_pressure_plate", 152: "redstone_block",
    153: "nether_quartz_ore", 165: "slime_block", 169: "sea_lantern", 172: "terracotta", 173: "coal_block",
    174: "packed_ice", 32: "dead_bush", 106: "vine", 116: "enchanting_table", 138: "beacon", 25: "note_block",
    84: "jukebox", 123: "redstone_lamp", 124: "redstone_lamp[lit=true]",
}
STAIR_FACING = ["east", "west", "south", "north"]
TORCH_FACING = {1: "east", 2: "west", 3: "south", 4: "north"}
PUMPKIN_FACING = ["south", "west", "north", "east"]
HORIZONTAL = {2: "north", 3: "south", 4: "west", 5: "east"}
SLABS = ["smooth_stone", "sandstone", "petrified_oak", "cobblestone", "brick", "stone_brick", "nether_brick", "quartz"]


def legacy_state(bid: int, data: int) -> str:
    s = _state(bid, data)
    return s if s.startswith("minecraft:") else "minecraft:" + s


def _state(bid: int, data: int) -> str:
    if bid in SIMPLE:
        return SIMPLE[bid]
    if bid == 1:
        return ["stone", "granite", "polished_granite", "diorite", "polished_diorite", "andesite", "polished_andesite"][data % 7]
    if bid == 3:
        return ["dirt", "coarse_dirt", "podzol"][min(data, 2)]
    if bid == 5:
        return f"{WOODS[data % 6]}_planks"
    if bid == 6:
        return f"{WOODS[(data & 7) % 6]}_sapling"
    if bid in (8, 9):
        return "water"
    if bid in (10, 11):
        return "lava"
    if bid == 12:
        return "red_sand" if data == 1 else "sand"
    if bid in (17, 162):
        wood = WOODS[(data & 3) + (4 if bid == 162 else 0)] if bid == 17 or (data & 3) < 2 else "oak"
        axis = data >> 2
        if axis == 3:
            return f"{wood}_wood[axis=y]"
        return f"{wood}_log[axis={['y', 'x', 'z'][axis]}]"
    if bid in (18, 161):
        wood = WOODS[(data & 3) + (4 if bid == 161 else 0)]
        return f"{wood}_leaves[distance=7,persistent=true]"
    if bid == 24:
        return ["sandstone", "chiseled_sandstone", "cut_sandstone"][min(data, 2)]
    if bid == 179:
        return ["red_sandstone", "chiseled_red_sandstone", "cut_red_sandstone"][min(data, 2)]
    if bid == 31:
        return ["dead_bush", "short_grass", "fern"][min(data, 2)]
    if bid == 35:
        return f"{COLOURS[data]}_wool"
    if bid == 159:
        return f"{COLOURS[data]}_terracotta"
    if bid == 95:
        return f"{COLOURS[data]}_stained_glass"
    if bid == 160:
        return f"{COLOURS[data]}_stained_glass_pane"
    if bid == 171:
        return f"{COLOURS[data]}_carpet"
    if bid == 38:
        return ["poppy", "blue_orchid", "allium", "azure_bluet", "red_tulip", "orange_tulip", "white_tulip",
                "pink_tulip", "oxeye_daisy"][min(data, 8)]
    if bid == 175:
        plant = ["sunflower", "lilac", "tall_grass", "large_fern", "rose_bush", "peony"][min(data & 7, 5)]
        return f"{plant}[half={'upper' if data & 8 else 'lower'}]"
    if bid in (44, 43):
        kind = SLABS[data & 7]
        if bid == 43:
            return {"smooth_stone": "smooth_stone", "sandstone": "sandstone", "petrified_oak": "oak_planks",
                    "cobblestone": "cobblestone", "brick": "bricks", "stone_brick": "stone_bricks",
                    "nether_brick": "nether_bricks", "quartz": "quartz_block"}[kind]
        return f"{kind}_slab[type={'top' if data & 8 else 'bottom'}]"
    if bid == 126:
        return f"{WOODS[(data & 7) % 6]}_slab[type={'top' if data & 8 else 'bottom'}]"
    if bid == 125:
        return f"{WOODS[(data & 7) % 6]}_planks"
    if bid in STAIRS:
        return f"{STAIRS[bid]}_stairs[facing={STAIR_FACING[data & 3]},half={'top' if data & 4 else 'bottom'},shape=straight]"
    if bid in FENCES:
        return f"{FENCES[bid]}[east=false,north=false,south=false,west=false]"
    if bid == 139:
        wall = "mossy_cobblestone_wall" if data == 1 else "cobblestone_wall"
        return f"{wall}[east=none,north=none,south=none,up=true,west=none]"
    if bid == 50:
        return f"wall_torch[facing={TORCH_FACING[data]}]" if data in TORCH_FACING else "torch"
    if bid in (86, 91):
        return f"{'carved_pumpkin' if bid == 86 else 'jack_o_lantern'}[facing={PUMPKIN_FACING[data & 3]}]"
    if bid == 98:
        return ["stone_bricks", "mossy_stone_bricks", "cracked_stone_bricks", "chiseled_stone_bricks"][data & 3]
    if bid == 155:
        return ["quartz_block", "chiseled_quartz_block", "quartz_pillar[axis=y]", "quartz_pillar[axis=x]",
                "quartz_pillar[axis=z]"][min(data, 4)]
    if bid == 168:
        return ["prismarine", "prismarine_bricks", "dark_prismarine"][min(data, 2)]
    if bid == 170:
        return f"hay_block[axis={['y', 'x', 'z'][min(data >> 2, 2)]}]"
    if bid == 78:
        return f"snow[layers={(data & 7) + 1}]"
    if bid == 65:
        return f"ladder[facing={HORIZONTAL.get(data, 'north')}]"
    if bid in (54, 146):
        return f"{'trapped_chest' if bid == 146 else 'chest'}[facing={HORIZONTAL.get(data, 'north')}]"
    if bid in (61, 62):
        return f"furnace[facing={HORIZONTAL.get(data, 'north')}]"
    if bid == 60:
        return "farmland"
    if bid == 140:
        return "flower_pot"
    if bid == 97:
        return ["infested_stone", "infested_cobblestone", "infested_stone_bricks", "infested_mossy_stone_bricks",
                "infested_cracked_stone_bricks", "infested_chiseled_stone_bricks"][min(data, 5)]
    # Signs, banners, skulls, doors and the like are drawn by the client from block entities.
    return "air"


def _parse(state: str) -> tuple[str, dict[str, str]]:
    name, _, rest = state.partition("[")
    props = dict(p.split("=") for p in rest.rstrip("]").split(",")) if rest else {}
    return name, props


def _format(name: str, props: dict[str, str]) -> str:
    return name + ("[" + ",".join(f"{k}={v}" for k, v in sorted(props.items())) + "]" if props else "")


DIRS = {"north": (0, -1), "south": (0, 1), "west": (-1, 0), "east": (1, 0)}
CCW = {"north": "west", "west": "south", "south": "east", "east": "north"}
OPPOSITE = {"north": "south", "south": "north", "west": "east", "east": "west"}


def connect(sch: dict) -> None:
    """Fills in the connection states 1.8 never stored: fences, panes, bars, walls and stair corners."""
    w, h, l = sch["size"]
    pal, ids = sch["palette"], sch["blocks"]
    parsed = [_parse(p) for p in pal]
    names = [n.removeprefix("minecraft:") for n, _ in parsed]

    def solid(i: int) -> bool:
        n = names[i]
        return not (n == "air" or any(k in n for k in ("fence", "pane", "bars", "wall", "stairs", "slab", "torch",
                    "carpet", "leaves", "glass", "grass", "flower", "fern", "plate", "snow", "water", "lava", "bush",
                    "poppy", "dandelion", "orchid", "tulip", "daisy", "allium", "bluet", "vine", "ladder", "chest",
                    "cobweb", "sapling", "lily", "cane", "cactus")))

    def family(n: str) -> str | None:
        if n.endswith("_fence") or n.endswith("fence_gate"):
            return "fence"
        if n.endswith("pane") or n == "iron_bars":
            return "pane"
        if n.endswith("_wall"):
            return "wall"
        return None

    def at(x, y, z):
        if 0 <= x < w and 0 <= y < h and 0 <= z < l:
            return ids[(y * l + z) * w + x]
        return None

    index = {p: i for i, p in enumerate(pal)}

    def intern(state: str) -> int:
        if state not in index:
            index[state] = len(pal)
            pal.append(state)
            n, props = _parse(state)
            parsed.append((n, props))
            names.append(n.removeprefix("minecraft:"))
        return index[state]

    out = list(ids)
    for y in range(h):
        for z in range(l):
            for x in range(w):
                i = (y * l + z) * w + x
                p = ids[i]
                n, props = parsed[p]
                short = names[p]
                fam = family(short)
                if fam:
                    sides = {}
                    for d, (dx, dz) in DIRS.items():
                        o = at(x + dx, y, z + dz)
                        ok = o is not None and (family(names[o]) == fam or solid(o)
                                                or (fam == "pane" and "glass" in names[o]))
                        sides[d] = ok
                    new = dict(props)
                    if fam == "wall":
                        for d, ok in sides.items():
                            new[d] = "low" if ok else "none"
                        above = at(x, y + 1, z)
                        straight = (sides["north"] and sides["south"] and not sides["east"] and not sides["west"]) or \
                                   (sides["east"] and sides["west"] and not sides["north"] and not sides["south"])
                        new["up"] = "false" if straight and (above is None or names[above] == "air") else "true"
                    else:
                        for d, ok in sides.items():
                            new[d] = "true" if ok else "false"
                    out[i] = intern(_format(n, new))
                elif short.endswith("_stairs"):
                    facing, half = props.get("facing", "north"), props.get("half", "bottom")

                    def stair(dx, dz):
                        o = at(x + dx, y, z + dz)
                        if o is None or not names[o].endswith("_stairs"):
                            return None
                        return parsed[o][1]

                    def can_take(d):
                        o = stair(*DIRS[d])
                        return o is None or o.get("facing") != facing or o.get("half") != half

                    shape = "straight"
                    back = stair(*DIRS[facing])
                    if back and back.get("half") == half:
                        d1 = back["facing"]
                        if (d1 in ("north", "south")) != (facing in ("north", "south")) and can_take(OPPOSITE[d1]):
                            shape = "outer_left" if d1 == CCW[facing] else "outer_right"
                    if shape == "straight":
                        front = stair(*DIRS[OPPOSITE[facing]])
                        if front and front.get("half") == half:
                            d2 = front["facing"]
                            if (d2 in ("north", "south")) != (facing in ("north", "south")) and can_take(d2):
                                shape = "inner_left" if d2 == CCW[facing] else "inner_right"
                    if shape != "straight":
                        out[i] = intern(_format(n, {**props, "shape": shape}))
    sch["blocks"] = out
