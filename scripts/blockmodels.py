"""Bakes Java block states into quads the viewer can draw, from the client jar's blockstates and models.

For each state ("minecraft:oak_stairs[facing=east,half=bottom,shape=straight]") the result is
  {"q": [quad, ...], "full": bool, "layer": "solid" | "cutout" | "translucent"}
where a quad is [texture, x0,y0,z0, x1,y1,z1, x2,y2,z2, x3,y3,z3, u0,v0, u1,v1, u2,v2, u3,v3, cull, tint]:
corners in block pixels (0..16, Minecraft axes: +x east, +y up, +z south) going top-left, top-right,
bottom-right, bottom-left as seen from outside; UVs in texture pixels (0..16); `cull` is the side
whose full neighbour hides it (0 none, 1 down, 2 up, 3 north, 4 south, 5 west, 6 east); `tint` is
an RGB int multiplied in, or 0. `full` marks opaque whole cubes, which hide their neighbours' faces.
"""

import math
import re

SIDES = ["down", "up", "north", "south", "west", "east"]
NORMALS = {"down": (0, -1, 0), "up": (0, 1, 0), "north": (0, 0, -1), "south": (0, 0, 1), "west": (-1, 0, 0), "east": (1, 0, 0)}

GRASS, FOLIAGE, WATER = 0x91BD59, 0x77AB2F, 0x3F76E4
TINTS = {"birch_leaves": 0x80A755, "spruce_leaves": 0x619961, "lily_pad": 0x208030, "water": WATER,
         "redstone_wire": 0xFF0000}
GRASSY = re.compile(r"^(grass_block|short_grass|tall_grass|fern|large_fern|sugar_cane|potted_fern)$")
TRANSLUCENT = re.compile(r"(stained_glass|^ice$|^water$|slime_block|honey_block|frosted_ice|tinted_glass)")
# Drawn by block entities rather than models; left out rather than guessed at.
ENTITY_DRAWN = re.compile(r"(sign$|banner$|^chest$|trapped_chest|ender_chest|head$|skull$|_bed$|shulker_box$|^bell$|decorated_pot|^conduit$)")


def parse_state(state: str) -> tuple[str, dict[str, str]]:
    name, _, rest = state.partition("[")
    props = dict(p.split("=", 1) for p in rest.rstrip("]").split(",") if "=" in p) if rest else {}
    return name.removeprefix("minecraft:"), props


class Baker:
    def __init__(self, blockstates: dict[str, dict], models: dict[str, dict]):
        self.blockstates = blockstates
        self.models = models
        self.missing: set[str] = set()

    # Models ----------------------------------------------------------------------------------

    def model(self, ref: str) -> dict | None:
        """The model with its parents merged: textures resolved, elements from the nearest that has them."""
        name = ref.removeprefix("minecraft:")
        chain = []
        while name and len(chain) < 16:
            m = self.models.get(name)
            if m is None:
                break
            chain.append(m)
            parent = m.get("parent")
            name = parent.removeprefix("minecraft:") if parent else None
        if not chain:
            self.missing.add(ref)
            return None
        textures: dict[str, str] = {}
        elements = None
        for m in reversed(chain):
            textures.update(m.get("textures", {}))
        for m in chain:
            if "elements" in m:
                elements = m["elements"]
                break
        return {"textures": textures, "elements": elements or []}

    @staticmethod
    def texture(textures: dict, key: str) -> str | None:
        seen = 0
        if isinstance(key, dict):  # 1.21.5+: {"sprite": ..., "force_translucent": ...}
            key = key.get("sprite", "")
        while key.startswith("#") and seen < 10:
            key = textures.get(key[1:], "")
            if isinstance(key, dict):
                key = key.get("sprite", "")
            seen += 1
        if not key or key.startswith("#"):
            return None
        return key.removeprefix("minecraft:")

    # Blockstates -----------------------------------------------------------------------------

    def variants(self, name: str, props: dict) -> list[dict]:
        bs = self.blockstates.get(name)
        if bs is None:
            self.missing.add(name)
            return []
        if "variants" in bs:
            best = None
            for key, value in bs["variants"].items():
                want = dict(p.split("=", 1) for p in key.split(",") if "=" in p)
                if all(props.get(k, v) == v for k, v in want.items()):
                    best = value
                    break
            if best is None:
                best = next(iter(bs["variants"].values()))
            return [best[0] if isinstance(best, list) else best]
        out = []
        for part in bs.get("multipart", []):
            if self.when(part.get("when"), props):
                apply = part["apply"]
                out.append(apply[0] if isinstance(apply, list) else apply)
        return out

    def when(self, cond, props) -> bool:
        if not cond:
            return True
        if "OR" in cond:
            return any(self.when(c, props) for c in cond["OR"])
        if "AND" in cond:
            return all(self.when(c, props) for c in cond["AND"])
        return all(props.get(k, "") in str(v).lower().split("|") for k, v in cond.items())

    # Baking ----------------------------------------------------------------------------------

    def bake(self, state: str) -> dict:
        name, props = parse_state(state)
        layer = "translucent" if TRANSLUCENT.search(name) else "cutout"
        if name in ("air", "cave_air", "void_air", "barrier", "structure_void", "light") or ENTITY_DRAWN.search(name):
            return {"q": [], "full": False, "layer": layer}
        if name in ("water", "lava", "bubble_column"):
            return self.liquid("lava" if name == "lava" else "water", props)
        if name.endswith("_wall") and not props:
            props = {"up": "true"}
        quads = []
        for v in self.variants(name, props):
            m = self.model(v.get("model", ""))
            if not m:
                continue
            for el in m["elements"]:
                quads += self.element(el, m["textures"], v.get("x", 0), v.get("y", 0), name)
        full = self.is_full(name, quads)
        if full:
            layer = "solid"
        return {"q": quads, "full": full, "layer": layer}

    def is_full(self, name: str, quads: list) -> bool:
        if TRANSLUCENT.search(name) or re.search(r"(leaves|glass|ice|spawner|scaffolding|grate|copper_bulb)", name):
            return False
        culled = {q[21] for q in quads if q[21]}
        if culled != {1, 2, 3, 4, 5, 6}:
            return False
        # Every face must lie on the block's surface and cover it.
        for q in quads:
            xs, ys, zs = q[1:13:3], q[2:13:3], q[3:13:3]
            if not q[21]:
                return False
            span = sorted([max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)])
            if span != [0, 16, 16] and span != [0.0, 16.0, 16.0]:
                return False
        return True

    def liquid(self, kind: str, props: dict) -> dict:
        tex = f"block/{kind}_still"
        top = 14.0
        el = {"from": [0, 0, 0], "to": [16, top, 16],
              "faces": {s: {"texture": "#t", "cullface": s, **({"tintindex": 0} if kind == "water" else {})} for s in SIDES}}
        el["faces"]["up"].pop("cullface")
        quads = self.element(el, {"t": tex}, 0, 0, kind)
        return {"q": quads, "full": False, "layer": "translucent" if kind == "water" else "solid", "liquid": kind}

    def element(self, el: dict, textures: dict, rx: int, ry: int, name: str) -> list:
        f, t = el["from"], el["to"]
        out = []
        for side, face in (el.get("faces") or {}).items():
            tex = self.texture(textures, face.get("texture", ""))
            if not tex:
                continue
            corners = face_corners(side, f, t)
            uv = face.get("uv") or default_uv(side, f, t)
            u0, v0, u1, v1 = uv
            uvs = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
            r = (face.get("rotation", 0) // 90) % 4
            if r:
                uvs = [uvs[(i - r) % 4] for i in range(4)]
            if el.get("rotation"):
                corners = [rotate_element(c, el["rotation"]) for c in corners]
            corners = [rotate_variant(c, rx, ry) for c in corners]
            cull = face.get("cullface")
            cull_idx = SIDES.index(rotate_side(cull, rx, ry)) + 1 if cull in SIDES else 0
            tint = 0
            if "tintindex" in face:
                tint = TINTS.get(name) or (GRASS if GRASSY.match(name) else FOLIAGE if ("leaves" in name or name in ("vine", "mangrove_roots")) else WATER if "water" in name else 0)
            quad = [tex]
            for c in corners:
                quad += [round(c[0], 4), round(c[1], 4), round(c[2], 4)]
            for u, v in uvs:
                quad += [u, v]
            quad += [cull_idx, tint]
            out.append(quad)
        return out


def face_corners(side, f, t):
    x0, y0, z0 = f
    x1, y1, z1 = t
    return {
        "north": [(x1, y1, z0), (x0, y1, z0), (x0, y0, z0), (x1, y0, z0)],
        "south": [(x0, y1, z1), (x1, y1, z1), (x1, y0, z1), (x0, y0, z1)],
        "west": [(x0, y1, z0), (x0, y1, z1), (x0, y0, z1), (x0, y0, z0)],
        "east": [(x1, y1, z1), (x1, y1, z0), (x1, y0, z0), (x1, y0, z1)],
        "up": [(x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)],
        "down": [(x0, y0, z1), (x1, y0, z1), (x1, y0, z0), (x0, y0, z0)],
    }[side]


def default_uv(side, f, t):
    x0, y0, z0 = f
    x1, y1, z1 = t
    return {
        "down": [x0, 16 - z1, x1, 16 - z0],
        "up": [x0, z0, x1, z1],
        "north": [16 - x1, 16 - y1, 16 - x0, 16 - y0],
        "south": [x0, 16 - y1, x1, 16 - y0],
        "west": [z0, 16 - y1, z1, 16 - y0],
        "east": [16 - z1, 16 - y1, 16 - z0, 16 - y0],
    }[side]


def rotate_element(c, rot):
    ox, oy, oz = rot.get("origin", [8, 8, 8])
    a = math.radians(rot.get("angle", 0))
    axis = rot.get("axis", "y")
    x, y, z = c[0] - ox, c[1] - oy, c[2] - oz
    cos, sin = math.cos(a), math.sin(a)
    if axis == "x":
        y, z = y * cos - z * sin, y * sin + z * cos
    elif axis == "y":
        x, z = x * cos + z * sin, -x * sin + z * cos
    else:
        x, y = x * cos - y * sin, x * sin + y * cos
    if rot.get("rescale"):
        k = 1 / math.cos(a) if abs(math.cos(a)) > 1e-6 else 1
        if axis == "x":
            y, z = y * k, z * k
        elif axis == "y":
            x, z = x * k, z * k
        else:
            x, y = x * k, y * k
    return (x + ox, y + oy, z + oz)


def rotate_variant(c, rx, ry):
    x, y, z = c
    for _ in range((rx // 90) % 4):
        # x = 90 tips the top towards north: (y, z) -> (z, 16 - y)
        y, z = z, 16 - y
    for _ in range((ry // 90) % 4):
        # y = 90 turns clockwise seen from above: north -> east
        x, z = 16 - z, x
    return (x, y, z)


def rotate_side(side, rx, ry):
    if side not in NORMALS:
        return side
    x, y, z = NORMALS[side]
    for _ in range((rx // 90) % 4):
        y, z = z, -y
    for _ in range((ry // 90) % 4):
        x, z = -z, x
    for s, n in NORMALS.items():
        if n == (x, y, z):
            return s
    return side
