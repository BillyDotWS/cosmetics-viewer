import * as THREE from "three";
import { Fireworks, box, gameView, loadRoom, pose, seeded, swing, v3, type Builder } from "./lib";

const build: Builder = async (kit) => {
  const root = new THREE.Group();
  const room = await loadRoom("win_room_podium");
  const winner = await kit.player();
  const field = await kit.particles(["spark", "flash"]);
  const fireworks = new Fireworks(field);
  const rng = seeded(11);
  const length = 4.05;
  for (let t0 = 0.25; t0 < length; t0 += 0.5) {
    const tick = t0 * 20;
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3 + (tick % 240) * (Math.PI / 120);
      const color = new THREE.Color().setHSL(rng.next(), 0.9, 0.6).getStyle();
      fireworks.launch(t0, v3(3 * Math.sin(a), 0, 3 * Math.cos(a)), color, 6, 0.9);
    }
  }
  root.add(room.object, winner, field.object);
  // Facing west, then a quarter turn every second: north, east, south.
  const headings = [-Math.PI / 2, -Math.PI, -1.5 * Math.PI, -2 * Math.PI];
  return {
    object: root,
    length,
    still: 1.35,
    view: gameView(),
    bounds: box(-4, -0.5, -4, 4, 6.5, 4),
    update(t, dt) {
      const seg = Math.min(3, Math.max(0, t - 1));
      const i = Math.min(2, Math.floor(seg));
      winner.rotation.y = seg >= 3 ? headings[3] : headings[i] + (headings[i + 1] - headings[i]) * (seg - i);
      pose(winner, "head", 27);
      swing(winner, t, Math.floor((t - 0.25) / 0.5) * 0.5 + 0.25);
      fireworks.update(t, dt);
      field.update(dt);
    },
  };
};

export default build;
