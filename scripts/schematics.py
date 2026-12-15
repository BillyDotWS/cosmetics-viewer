"""Reads Minecraft schematics: Sponge .schem (v1-3) and LegacyEngine's MCEdit .schematic.

Both come out as the same shape: size, the WorldEdit anchor offset, a palette of modern block
states ("minecraft:oak_stairs[facing=east,half=bottom]") and one palette index per block, in
(y * length + z) * width + x order. Marker pairs (wool under a weighted plate, or over a sponge)
are read out the way Flint's Schematics does and their blocks dropped.
"""

import gzip
import io
import struct
from pathlib import Path


def read_nbt(data: bytes) -> dict:
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    s = io.BytesIO(data)

    def u(fmt):
        size = struct.calcsize(fmt)
        return struct.unpack(">" + fmt, s.read(size))[0]

    def string():
        return s.read(u("H")).decode("utf-8", "replace")

    def payload(tag):
        if tag == 1:
            return u("b")
        if tag == 2:
            return u("h")
        if tag == 3:
            return u("i")
        if tag == 4:
            return u("q")
        if tag == 5:
            return u("f")
        if tag == 6:
            return u("d")
        if tag == 7:
            return s.read(u("i"))
        if tag == 8:
            return string()
        if tag == 9:
            inner, n = u("b"), u("i")
            return [payload(inner) for _ in range(n)]
        if tag == 10:
            out = {}
            while True:
                t = u("b")
                if t == 0:
                    return out
                name = string()
                out[name] = payload(t)
        if tag == 11:
            n = u("i")
            return list(struct.unpack(f">{n}i", s.read(4 * n)))
        if tag == 12:
            n = u("i")
            return list(struct.unpack(f">{n}q", s.read(8 * n)))
        raise ValueError(f"bad NBT tag {tag}")

    tag = u("b")
    string()
    return payload(tag)


def varints(data: bytes, count: int) -> list[int]:
    out, value, shift = [], 0, 0
    for b in data:
        value |= (b & 0x7F) << shift
        shift += 7
        if not b & 0x80:
            out.append(value)
            value, shift = 0, 0
            if len(out) == count:
                break
    return out


def read_sponge(root: dict) -> dict:
    sch = root.get("Schematic", root)
    w, h, l = sch["Width"], sch["Height"], sch["Length"]
    box = sch.get("Blocks", sch)
    palette = {v: k for k, v in box["Palette"].items()}
    data = box.get("Data", box.get("BlockData"))
    ids = varints(data, w * h * l)
    names = [palette[i] for i in range(len(palette))]
    offset = sch.get("Offset", [0, 0, 0])
    return {"size": [w, h, l], "offset": list(offset), "palette": names, "blocks": ids}


def read_schematic(path: Path, legacy_names: dict[int, str] | None = None) -> dict:
    root = read_nbt(path.read_bytes())
    if "Palette" in root or "Schematic" in root or "Blocks" in root and isinstance(root["Blocks"], dict):
        out = read_sponge(root)
    else:
        from legacy_blocks import legacy_state

        w, h, l = root["Width"], root["Height"], root["Length"]
        blocks, meta = root["Blocks"], root["Data"]
        add = root.get("AddBlocks")
        states: dict[str, int] = {}
        ids = []
        for i in range(w * h * l):
            bid = blocks[i] & 0xFF
            if add:
                nib = add[i >> 1]
                bid |= ((nib & 0x0F) if i & 1 else (nib >> 4)) << 8
            state = legacy_state(bid, meta[i] & 0x0F)
            ids.append(states.setdefault(state, len(states)))
        names = [None] * len(states)
        for k, v in states.items():
            names[v] = k
        offset = [root.get("WEOffsetX", 0), root.get("WEOffsetY", 0), root.get("WEOffsetZ", 0)]
        out = {"size": [w, h, l], "offset": offset, "palette": names, "blocks": ids}
    out["markers"] = markers(out)
    return out


def base_name(state: str) -> str:
    return state.split("[")[0].removeprefix("minecraft:")


def markers(sch: dict) -> list[dict]:
    """Wool under a weighted plate (gold/iron) or over a sponge; both blocks become air."""
    w, h, l = sch["size"]
    pal, ids = sch["palette"], sch["blocks"]
    names = [base_name(p) for p in pal]
    if "air" not in names:
        pal.append("minecraft:air")
        names.append("air")
    air = names.index("air")
    out = []
    for y in range(h):
        for z in range(l):
            for x in range(w):
                i = (y * l + z) * w + x
                n = names[ids[i]]
                kind = {"light_weighted_pressure_plate": ("gold", -1), "heavy_weighted_pressure_plate": ("iron", -1), "sponge": ("sponge", 1)}.get(n)
                if not kind:
                    continue
                wy = y + kind[1]
                if not 0 <= wy < h:
                    continue
                wi = (wy * l + z) * w + x
                wool = names[ids[wi]]
                if not wool.endswith("_wool"):
                    continue
                out.append({"kind": kind[0], "colour": wool[: -len("_wool")], "at": [x, y if kind[0] == "sponge" else wy, z]})
                ids[i] = air
                ids[wi] = air
    return out
