import * as THREE from "three";
import { TICK, box, crossed, face, loadRoom, npc, puff, v3, type Builder, type View } from "./lib";

/**
 * A pasted schematic whose triangles can be shown or hidden block by block: the game's train is
 * re-pasted a block further down the track every tick and only ever writes into air, so the blocks
 * where the room already has something are refused.
 */
function blockMasked(object: THREE.Object3D) {
  const parts: Array<{ mesh: THREE.Mesh; src: Record<string, Float32Array>; keys: Int32Array; dst: Record<string, THREE.BufferAttribute> }> = [];
  const blocks = new Map<number, [number, number, number]>();
  const pack = (x: number, y: number, z: number) => ((x + 512) << 20) | ((y + 512) << 10) | (z + 512);
  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry;
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const nrm = geo.getAttribute("normal") as THREE.BufferAttribute;
    const tris = pos.count / 3;
    const keys = new Int32Array(tris);
    for (let i = 0; i < tris; i++) {
      let cx = 0, cy = 0, cz = 0;
      for (let j = 0; j < 3; j++) {
        cx += pos.getX(i * 3 + j) / 3;
        cy += pos.getY(i * 3 + j) / 3;
        cz += pos.getZ(i * 3 + j) / 3;
      }
      // Nudge the face's centre inwards so a face on a block boundary counts for its own block.
      const bx = Math.round(cx - nrm.getX(i * 3) * 0.01);
      const by = Math.floor(cy - nrm.getY(i * 3) * 0.01);
      const bz = Math.round(cz - nrm.getZ(i * 3) * 0.01);
      keys[i] = pack(bx, by, bz);
      blocks.set(keys[i], [bx, by, bz]);
    }
    const src: Record<string, Float32Array> = {};
    const dst: Record<string, THREE.BufferAttribute> = {};
    for (const name of ["position", "uv", "color", "normal"]) {
      const a = geo.getAttribute(name) as THREE.BufferAttribute | undefined;
      if (!a) continue;
      src[name] = Float32Array.from(a.array as Float32Array);
      dst[name] = a;
    }
    parts.push({ mesh, src, keys, dst });
  });
  return {
    blocks,
    /** Keeps the triangles of the blocks `keep` says yes to. */
    show(keep: (key: number) => boolean) {
      for (const p of parts) {
        let n = 0;
        for (let i = 0; i < p.keys.length; i++) {
          if (!keep(p.keys[i])) continue;
          for (const [name, a] of Object.entries(p.dst)) {
            const s = a.itemSize * 3;
            (a.array as Float32Array).set(p.src[name].subarray(i * s, i * s + s), n * s);
          }
          n++;
        }
        for (const a of Object.values(p.dst)) a.needsUpdate = true;
        p.mesh.geometry.setDrawRange(0, n * 3);
      }
    },
  };
}

const build: Builder = async (kit) => {
  // LegacyEngine's WinEffectHypeTrain: the players watch from the white marker, looking at the
  // yellow one, where the winner stands facing the track. A loser stands on every blue marker on
  // the rails. The train (WinEffectHypeTrainPart) is pasted on the green marker and re-pasted a
  // block east every tick, for the track plus its own length, writing only into air; anyone its
  // footprint reaches goes in a puff of cloud.
  const root = new THREE.Group();
  const [room, train] = await Promise.all([loadRoom("hype_train_room"), loadRoom("hype_train_part")]);
  const field = await kit.particles(["cloud", "poof"]);
  root.add(room.object, train.object, field.object);

  // Markers are block centres; the game stands players on the block corner the marker names.
  const corner = (p: THREE.Vector3) => p.clone().sub(v3(0.5, 0, 0.5));
  const entry = room.markers("green", "iron")[0] ?? v3(-21, -4, -18);
  const exit = room.markers("red", "iron")[0] ?? v3(19, -4, -18);
  const from = room.markers("white", "gold")[0] ?? v3(0, -1, 0);
  const at = room.markers("yellow", "gold")[0] ?? v3(0, -5, -12);
  const eye = v3(0, 1.62, 0);
  const view: View = { from: corner(from).add(eye), at: corner(at).add(eye), fov: 70 };

  // Everyone faces the nearest point of the track line.
  const run = exit.clone().sub(entry);
  const nearest = (p: THREE.Vector3) => {
    const k = Math.max(0, Math.min(1, p.clone().sub(entry).dot(run) / run.lengthSq()));
    return entry.clone().addScaledVector(run, k);
  };
  const stand = (obj: THREE.Object3D, p: THREE.Vector3) => {
    obj.position.copy(p);
    const n = nearest(p);
    face(obj, n.x - p.x, n.z - p.z);
    root.add(obj);
  };

  const winner = await kit.player();
  stand(winner, at);
  const spots = room.markers("blue", "iron");
  const losers = await Promise.all(spots.map((_, i) => npc(kit, i)));
  losers.forEach((l, i) => stand(l, spots[i]));

  // The run: along x from the entry marker, a block a tick, track plus train length (61) steps.
  const width = 61;
  const steps = Math.ceil(Math.abs(run.x)) + width;
  const gone = (steps + 1) * TICK;
  const masked = blockMasked(train.object);
  let shownStep = -1;
  const place = (k: number) => {
    if (k === shownStep) return;
    shownStep = k;
    const ox = Math.round(entry.x) + k, oy = Math.floor(entry.y), oz = Math.round(entry.z);
    masked.show((key) => {
      const [x, y, z] = masked.blocks.get(key)!;
      return room.state(x + ox, y + oy, z + oz) === "minecraft:air";
    });
    train.object.position.set(ox, oy, oz);
  };

  // The train's footprint (refused blocks included) is x -60..-1 from its anchor, so a loser
  // goes the tick the front reaches their block.
  let maxX = -Infinity;
  for (const [x] of masked.blocks.values()) maxX = Math.max(maxX, x);
  const hitAt = spots.map((p) => (Math.round(p.x) - maxX - Math.round(entry.x)) * TICK);

  return {
    object: root,
    length: gone + 0.7,
    still: 1.15,
    view,
    bounds: box(-24, -6, -24, 22, 8, -8),
    update(t, dt) {
      const tick = Math.floor(t * 20 + 1e-6);
      train.object.visible = tick <= steps;
      if (tick <= steps) place(tick);
      losers.forEach((l, i) => {
        l.visible = t < hitAt[i];
        if (crossed(t, dt, hitAt[i])) {
          const burst = spots[i].clone().add(v3(0, 1, 0));
          puff(field, "cloud", burst, 40, v3(), 0.15);
          puff(field, "poof", burst, 12, v3(), 0.1);
        }
      });
      field.update(dt);
    },
  };
};

export default build;
