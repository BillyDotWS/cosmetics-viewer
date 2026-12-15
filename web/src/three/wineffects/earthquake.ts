import * as THREE from "three";
import { TICK, box, face, gameView, loadRoom, npc, seeded, tint, v3, type Builder } from "./lib";

// LegacyEngine's WinEffectEarthquake, on TornadoPodium, 7 s. The winner appears 25 blocks up and,
// from tick 10, falls faster each tick (0.12 more, up to 1.6 a tick), landing on tick 31 with an
// explosion sound. Then every 5 ticks a shock ring grows 0.8 blocks: each surface block (air above)
// within 8 of the base, as the ring reaches it, has a 70% chance to throw a falling copy of itself
// (out 0.3 from the winner, up 0.5..1), which lands where it comes down; the losers, stood on a
// radius-4 ring pushed out a further 0.4..0.9, flash hurt as it reaches them and are flung out
// (2 blocks/tick up the 45° line, y capped to 1; drag 0.91 across, gravity 0.08 and drag 0.98 up).

const DROP = 25;
const LAND_TICK = 31; // run n of the fall timer is tick 9 + n; it reaches the ground on run 22
const QUAKE_TICK = LAND_TICK + 1; // the quake timer's first run, then every 5
const LENGTH_TICKS = 140;

const build: Builder = async (kit) => {
  const root = new THREE.Group();
  const room = await loadRoom("tornado_podium");
  const winner = await kit.player();
  const rng = seeded(31);

  // The winner's fall, tick by tick.
  const fall: number[] = [];
  {
    let y = DROP;
    let v = 0;
    for (let tick = 0; tick <= LENGTH_TICKS; tick++) {
      if (tick >= 10 && y > 0) {
        v = Math.min(v + 0.12, 1.6);
        y = Math.max(0, y - v);
      }
      fall.push(y);
    }
  }
  // Which quake run reaches something `value` (1 - distance / 8) in: the first with scale < value.
  const runFor = (value: number) => {
    let scale = 0.9;
    for (let k = 0; k < 40; k++, scale -= 0.1) if (scale < value) return k;
    return 40;
  };

  // Surface blocks in reach, and the falling copies they throw.
  type Cell = { x: number; y: number; z: number; id: string };
  const thrownFrom: Array<Cell & { tick: number }> = [];
  for (let x = -9; x <= 9; x++) {
    for (let z = -9; z <= 9; z++) {
      for (let y = -9; y <= 9; y++) {
        const s = room.state(x, y, z);
        if (s === "minecraft:air" || room.state(x, y + 1, z) !== "minecraft:air") continue;
        const d = Math.hypot(x, y + 0.5, z);
        if (d > 8 || 1 - d / 8 > 0.9) continue;
        const tick = QUAKE_TICK + 5 * runFor(1 - d / 8);
        if (rng.next() < 0.7) thrownFrom.push({ x, y, z, id: s, tick });
      }
    }
  }
  // Fly them together, a tick at a time, so the later ones can land on the earlier ones.
  const landed = new Set<string>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const solidAt = (x: number, y: number, z: number) => room.solid(x, y, z) || landed.has(key(x, y, z));
  const flights = thrownFrom.map((c) => {
    const p = v3(c.x, c.y + 1, c.z); // bottom centre of the falling block
    const out = p.clone().normalize().multiplyScalar(0.3);
    return { cell: c, p, v: v3(out.x, 0.5 + rng.next() / 2, out.z), path: [] as THREE.Vector3[], rest: null as THREE.Vector3 | null };
  });
  for (let tick = QUAKE_TICK; tick <= LENGTH_TICKS; tick++) {
    for (const f of flights) {
      if (tick < f.cell.tick || f.rest) continue;
      f.path.push(f.p.clone());
      // Entity physics: gravity, move, drag; it sets down on the first solid block under it.
      f.v.y -= 0.04;
      const next = f.p.clone().add(f.v);
      const bx = Math.round(next.x);
      const bz = Math.round(next.z);
      if (f.v.y < 0 && solidAt(bx, Math.floor(next.y), bz)) {
        const top = Math.floor(next.y) + 1;
        let y = top;
        while (solidAt(bx, y, bz)) y++;
        f.rest = v3(bx, y, bz);
        landed.add(key(bx, y, bz));
        f.path.push(f.rest.clone());
        continue;
      }
      f.p.copy(next);
      f.v.multiplyScalar(0.98);
      if (f.p.y < -40) f.rest = v3(0, -1000, 0);
    }
  }
  const protos = new Map<string, Promise<THREE.Object3D>>();
  const blockOf = (state: string) => {
    const name = state.replace(/^minecraft:/, "").replace(/\[.*$/, "");
    let hit = protos.get(name);
    if (!hit) {
      hit = kit.block(name).then((obj) => {
        // The block textures are untinted; give grass its green top.
        if (name === "grass_block") {
          const mesh = obj as THREE.Mesh;
          const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => m.clone());
          (mats[2] as THREE.MeshLambertMaterial).color?.set("#7cbd56");
          mesh.material = mats;
        }
        return obj;
      });
      protos.set(name, hit);
    }
    return hit.then((p) => p.clone());
  };
  const falling = await Promise.all(
    flights.map(async (f) => {
      const obj = await blockOf(f.cell.id);
      obj.visible = false;
      root.add(obj);
      return { ...f, obj };
    }),
  );

  // The losers: getPointsInCircle(base, n, 4), each pushed out 0.4..0.9 more, facing the viewers.
  const n = 6;
  const spots = Array.from({ length: n }, (_, i) => {
    const a = ((2 * Math.PI) / n) * i;
    return v3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(4 + 0.4 + rng.next() / 2);
  });
  const losers = await Promise.all(spots.map((_, i) => npc(kit, i)));
  const flung = spots.map((s) => {
    // Hit when the ring reaches the nearer of the feet and the eyes.
    const d = Math.min(s.length(), Math.hypot(s.x, 1.62, s.z));
    const tick = QUAKE_TICK + 5 * runFor(1 - d / 8);
    const path: THREE.Vector3[] = [];
    const p = s.clone();
    const out = v3(s.x, 0, s.z).normalize();
    const v = v3(out.x, 1, out.z).normalize().multiplyScalar(2);
    v.y = Math.min(v.y, 1);
    for (let k = tick; k <= LENGTH_TICKS && p.y >= -30; k++) {
      path.push(p.clone());
      p.add(v);
      v.x *= 0.91;
      v.z *= 0.91;
      v.y = (v.y - 0.08) * 0.98;
    }
    return { tick, path };
  });
  losers.forEach((l) => {
    face(l, 0, 1);
    root.add(l);
  });
  root.add(room.object, winner);

  const at = (path: THREE.Vector3[], k: number, out: THREE.Vector3) => {
    if (k <= 0) return out.copy(path[0]);
    if (k >= path.length - 1) return out.copy(path[path.length - 1]);
    const i = Math.floor(k);
    return out.copy(path[i]).lerp(path[i + 1], k - i);
  };
  return {
    object: root,
    length: LENGTH_TICKS * TICK,
    still: (QUAKE_TICK + 5 * 5 + 3) * TICK,
    view: gameView(),
    bounds: box(-10, -2, -10, 10, 6, 10),
    update(t) {
      const tick = t * 20;
      const i = Math.min(fall.length - 2, Math.floor(tick));
      winner.position.y = fall[i] + (fall[i + 1] - fall[i]) * (tick - i);

      for (const f of falling) {
        const k = tick - f.cell.tick;
        f.obj.visible = k >= 0 && f.path.length > 0 && (f.rest?.y ?? 0) > -999;
        if (!f.obj.visible) continue;
        at(f.path, k, f.obj.position);
        f.obj.position.y += 0.5;
        const flying = k < f.path.length - 1;
        f.obj.rotation.set(0, 0, 0);
        if (!flying && f.rest) f.obj.position.set(f.rest.x, f.rest.y + 0.5, f.rest.z);
      }

      losers.forEach((l, j) => {
        const k = tick - flung[j].tick;
        at(flung[j].path, k, l.position);
        l.visible = k < flung[j].path.length - 1;
        tint(l, k >= 0 && k < 10 ? "#aa0000" : null);
      });
    },
  };
};

export default build;
