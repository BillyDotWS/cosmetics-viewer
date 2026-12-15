import * as THREE from "three";
import { TICK, box, every, loadRoom, npc, pose, seeded, swing, v3, type Builder, type View } from "./lib";

/**
 * Moves the triangles of the blocks `take` picks out of a pasted room into a group of their own,
 * for blocks the effect changes after the paste (the lever it pulls, the floor it carves away).
 */
function splitBlocks(object: THREE.Object3D, take: (x: number, y: number, z: number) => boolean) {
  const out = new THREE.Group();
  const meshes: THREE.Mesh[] = [];
  object.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
  for (const mesh of meshes) {
    const geo = mesh.geometry;
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const nrm = geo.getAttribute("normal") as THREE.BufferAttribute;
    const names = ["position", "uv", "color", "normal"].filter((n) => geo.getAttribute(n));
    const keep: Record<string, number[]> = {};
    const took: Record<string, number[]> = {};
    for (const n of names) (keep[n] = []), (took[n] = []);
    for (let i = 0; i < pos.count / 3; i++) {
      let cx = 0, cy = 0, cz = 0;
      for (let j = 0; j < 3; j++) {
        cx += pos.getX(i * 3 + j) / 3;
        cy += pos.getY(i * 3 + j) / 3;
        cz += pos.getZ(i * 3 + j) / 3;
      }
      // A face on a block boundary belongs to the block behind it.
      const hit = take(
        Math.round(cx - nrm.getX(i * 3) * 0.01),
        Math.floor(cy - nrm.getY(i * 3) * 0.01),
        Math.round(cz - nrm.getZ(i * 3) * 0.01),
      );
      for (const n of names) {
        const a = geo.getAttribute(n) as THREE.BufferAttribute;
        const s = a.itemSize * 3;
        (hit ? took : keep)[n].push(...(a.array as Float32Array).subarray(i * s, i * s + s));
      }
    }
    if (!took.position.length) continue;
    const make = (src: Record<string, number[]>) => {
      const g = new THREE.BufferGeometry();
      for (const n of names) g.setAttribute(n, new THREE.Float32BufferAttribute(src[n], (geo.getAttribute(n) as THREE.BufferAttribute).itemSize));
      return g;
    };
    mesh.geometry = make(keep);
    const part = new THREE.Mesh(make(took), mesh.material);
    part.renderOrder = mesh.renderOrder;
    out.add(part);
  }
  return out;
}

const build: Builder = async (kit) => {
  // LegacyEngine's WinEffectLavaTrap (LavaTrapPodium): the base snaps to its block corner, a lever
  // goes on the block in front. Losers stand in rows of six over the iron trapdoors in front of the
  // winner. At 2 s the winner looks down at the lever, at 3 s pulls it; at 3.5 s the trapdoor floor
  // is carved away (LavaTrapPodium-part-2, all air) and the losers drop into the lava 4 below.
  const root = new THREE.Group();
  const room = await loadRoom("lava_trap_podium");
  const field = await kit.particles(["lava"]);
  const lever = splitBlocks(room.object, (x, y, z) => x === 0 && y === 0 && z === 1);
  // Part 2: 10 × 1 × 4 of air from (-5, -1, 2).
  const trapdoors = splitBlocks(room.object, (x, y, z) => y === -1 && x >= -5 && x <= 4 && z >= 2 && z <= 5);
  root.add(room.object, lever, trapdoors, field.object);

  // play() snaps the base to the block corner; teleport() ran before that, from the block centre.
  const base = v3(-0.5, 0, -0.5);
  const winner = await kit.player();
  winner.position.copy(base);
  root.add(winner);

  // placeRow: forward 1.3 × (2.5 + row), a block apart sideways, six to a row, facing the base.
  const count = 8;
  const spots: THREE.Vector3[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / 6);
    const size = Math.min(count - row * 6, 6);
    const side = -size / 2 + 0.5 + (i % 6);
    spots.push(v3(base.x - side, 0, base.z + 1.3 * (2.5 + row)));
  }
  const losers = await Promise.all(spots.map((_, i) => npc(kit, i)));
  losers.forEach((l, i) => {
    l.position.copy(spots[i]);
    l.rotation.y = Math.atan2(base.x - spots[i].x, base.z - spots[i].z);
    root.add(l);
  });

  // The camera: 5 to the winner's right (west), 2 up, 1 back, looking at the base.
  const eye = v3(-5, 2 + 1.62, -1);
  const view: View = { from: eye, at: eye.clone().add(v3(5, -2, 1)), fov: 70 };

  // At 2 s the winner turns to the lever: from their eyes (1.8 up) to the lever block's centre.
  const toLever = v3(0, 0, 1).sub(base.clone().add(v3(0, 1.8, 0)));
  const yaw = Math.atan2(toLever.x, toLever.z);
  const pitch = Math.atan2(-toLever.y, Math.hypot(toLever.x, toLever.z));

  const look = 40 * TICK, pull = 60 * TICK, carve = 70 * TICK;
  // Their fall: 0.15 more a tick, at most 1.5, down to 4 below the base.
  const fall = (tick: number) => {
    let y = 0, v = 0;
    for (let k = 71; k <= tick; k++) {
      v = Math.min(v + 0.15, 1.5);
      y = Math.max(-4, y - v);
    }
    return y;
  };
  const rng = seeded(5);
  const pops = every(6);
  return {
    object: root,
    length: 5,
    still: 3.7,
    view,
    bounds: box(-6, -5, -6, 6, 6, 6),
    update(t, dt) {
      const turned = t >= look;
      winner.rotation.y = turned ? yaw : 0;
      // A positive head pitch on these models looks up, so looking down at the lever is negative.
      pose(winner, "head", turned ? (-pitch * 180) / Math.PI : 0);
      swing(winner, t, pull);
      // Flipping a floor lever swings its handle to the other side: a half turn about its block.
      const on = t >= pull;
      lever.rotation.y = on ? Math.PI : 0;
      lever.position.z = on ? 2 : 0;
      trapdoors.visible = t < carve;
      const tick = Math.floor(t * 20 + 1e-6);
      const k = t * 20 - tick;
      const y = fall(tick) + (fall(tick + 1) - fall(tick)) * k;
      losers.forEach((l) => (l.position.y = y));
      // The lava's own pops, from the surface of the pit.
      pops(dt, () => field.emit("lava", v3(rng.range(-5.4, 4.4), -2.1, rng.range(1.6, 5.4)), v3(rng.range(-1, 1), 4, rng.range(-1, 1)), 1.2));
      field.update(dt);
    },
  };
};

export default build;
