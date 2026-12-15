import * as THREE from "three";
import { DEG, Fireworks, TICK, box, crossed, every, face, loadRoom, span, v3, type Builder, type View } from "./lib";

const build: Builder = async (kit) => {
  // LegacyEngine's WinEffectCastleTriumph: the winner on a quartz throne in an empty courtyard
  // (CastleTriumphRoom); the walls, towers and keep (CastleTriumphWalls) rise a layer every 2 ticks,
  // then a pling fanfare, carpets unroll to every gate, banners rise and fireworks burst over the towers.
  const root = new THREE.Group();
  const [room, walls] = await Promise.all([loadRoom("castle_triumph_room"), loadRoom("castle_triumph_walls", { layers: true })]);
  const winner = await kit.player();
  const field = await kit.particles(["dust", "spark", "flash", "firework"]);
  const fireworks = new Fireworks(field);
  root.add(room.object, walls.object, winner, field.object);

  const courses = walls.layers.filter((g) => g.children.length > 0);
  const wallsDone = courses.length * 2 * TICK;

  // The camera: the white marker, looking at the lime one.
  const eye = room.markers("white")[0] ?? v3(0, 0, 10);
  const look = room.markers("lime")[0] ?? v3(0, 1.5, 0);
  const view: View = { from: eye.clone().add(v3(0, 1.62, 0)), at: look.clone().add(v3(0, 0.5, 0)) };

  // Six banners on a 4.6 ring, leaving 50° either side of the viewers, each on its floor.
  const facing = Math.atan2(eye.z, eye.x);
  const gap = 50 * DEG;
  const spots = Array.from({ length: 6 }, (_, i) => {
    const a = facing + gap + (i * (Math.PI * 2 - gap * 2)) / 5;
    const spot = v3(Math.cos(a) * 4.6, 0, Math.sin(a) * 4.6);
    spot.y = room.floorAt(spot.x, spot.z, 2);
    return spot;
  });
  const banners = await Promise.all(
    spots.map(() =>
      kit.banner({ base: "blue", patterns: [{ pattern: "minecraft:border", color: "yellow" }, { pattern: "minecraft:circle", color: "yellow" }] }),
    ),
  );
  banners.forEach((b, i) => {
    b.scale.setScalar(0.7);
    face(b, spots[i].x, spots[i].z);
    root.add(b);
  });

  // Carpet: steps 7 to 17 out along each gate axis, 3 below the throne, gold down the middle.
  const carpetY = -3;
  const [gold, blue] = await Promise.all([kit.block("yellow_wool"), kit.block("blue_wool")]);
  const carpets: Array<{ obj: THREE.Object3D; step: number }> = [];
  for (let step = 7; step <= 17; step++) {
    for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (let side = -1; side <= 1; side++) {
        const x = ax * step + az * side;
        const z = az * step + ax * side;
        if (room.state(x, carpetY, z) !== "minecraft:air" || !room.solid(x, carpetY - 1, z)) continue;
        const obj = (side === 0 ? gold : blue).clone();
        obj.scale.set(1, 1 / 16, 1);
        obj.position.set(x, carpetY + 1 / 32, z);
        root.add(obj);
        carpets.push({ obj, step });
      }
    }
  }

  const towers = walls.markers("yellow");
  const length = wallsDone + 7;
  const bursts: Array<{ t: number; at: THREE.Vector3; color: string }> = [];
  for (let k = 18; wallsDone + k * TICK < length - 1; k += 18) {
    if (k <= 20 || !towers.length) continue;
    const n = k / 18;
    bursts.push({ t: wallsDone + k * TICK, at: towers[n % towers.length].clone().add(v3(0, 2, 0)), color: n % 2 === 0 ? "#2846c8" : "#ffc800" });
  }

  const helix = every(20);
  const sparkle = every(10);
  return {
    object: root,
    length,
    still: wallsDone + 2.4,
    view,
    bounds: box(-14, -4, -14, 14, 20, 14),
    update(t, dt) {
      const tick = Math.floor(t * 20);
      courses.forEach((g, i) => (g.visible = tick >= i * 2));
      const after = t - wallsDone;
      for (const c of carpets) c.obj.visible = after >= ((c.step - 7) * 2) * TICK;
      const k = span(after, 0, 20 * TICK);
      banners.forEach((b, i) => {
        b.visible = after >= 0;
        b.position.set(spots[i].x, spots[i].y - 2 + 2 * k + 1.05, spots[i].z);
      });
      let h = Math.floor((t - dt) * 20);
      helix(dt, () => {
        h++;
        const y = (h % 40) / 13;
        for (const strand of [0, 1]) {
          const a = h / 6 + strand * Math.PI;
          field.emit("dust", v3(Math.cos(a) * 1.2, y, Math.sin(a) * 1.2), v3(), 1, strand ? "#ffc800" : "#2846c8");
        }
      });
      // Sparks on the gold runner as it unrolls.
      sparkle(dt, () => {
        for (const c of carpets) {
          const laid = wallsDone + (c.step - 7) * 2 * TICK;
          if (t >= laid && t < laid + 0.1) field.emit("firework", c.obj.position.clone().add(v3(0, 0.3, 0)), v3(Math.random() - 0.5, 1, Math.random() - 0.5), 0.6);
        }
      });
      for (const b of bursts) if (crossed(t, dt, b.t)) fireworks.burst(b.at, b.color, "#ffffff", 140, 9);
      fireworks.update(t, dt);
      field.update(dt);
    },
  };
};

export default build;
