import * as THREE from "three";
import { TICK, box, crossed, face, gameView, loadRoom, npc, puff, seeded, swing, tint, v3, type Builder } from "./lib";

const build: Builder = async (kit) => {
  // LegacyEngine's WinEffectMrPunchMan, on FlatPodium: the losers stand on a radius-3 ring round the
  // winner (UtilShapes.getPointsInCircle: from east, turning towards +z), all facing the viewers like
  // the winner. A second in, the winner turns to the first and punches; it dies; the next goes the very
  // next tick, and so on round the ring (getNextHit's wait rounds to 0 ms). Then nothing for the rest.
  const root = new THREE.Group();
  const room = await loadRoom("flat_podium");
  const winner = await kit.player();
  const field = await kit.particles(["poof"]);
  const n = 6;
  const spots = Array.from({ length: n }, (_, i) => {
    const a = ((2 * Math.PI) / n) * i;
    return v3(3 * Math.cos(a), 0, 3 * Math.sin(a));
  });
  const losers = await Promise.all(spots.map((_, i) => npc(kit, i)));
  losers.forEach((l, i) => {
    l.position.copy(spots[i]);
    root.add(l);
  });
  root.add(room.object, winner, field.object);

  const first = 20 * TICK;
  const hitAt = (i: number) => first + i * TICK;
  const DEATH = 20 * TICK; // the vanilla death: tip over in red, then a puff of smoke.
  const rng = seeded(5);
  const tilt = spots.map(() => (rng.next() < 0.5 ? 1 : -1));
  return {
    object: root,
    length: hitAt(n - 1) + DEATH + 0.8,
    still: hitAt(n - 1) + 0.15,
    view: gameView(),
    bounds: box(-4, -0.5, -4, 4, 2.5, 4),
    update(t, dt) {
      let target = -1;
      losers.forEach((l, i) => {
        const k = t - hitAt(i);
        if (k >= 0) target = i;
        l.visible = k < DEATH;
        // Death: the body rolls onto its side, 90° by sqrt-ease over the first ~0.6 s, flushed red.
        const roll = k < 0 ? 0 : Math.min(1, Math.sqrt(Math.max(0, (k / TICK - 1) / 20) * 1.6)) * (Math.PI / 2);
        l.rotation.set(0, 0, roll * tilt[i], "YXZ");
        tint(l, k >= 0 && k < DEATH ? "#991111" : null);
        if (crossed(t, dt, hitAt(i) + DEATH)) puff(field, "poof", spots[i].clone().add(v3(0, 0.9, 0)), 20, v3(0.3, 0.9, 0.3), 0.02);
      });
      if (target < 0) face(winner, 0, 1);
      else face(winner, spots[target].x, spots[target].z);
      swing(winner, t, target < 0 ? -1 : hitAt(target));
      field.update(dt);
    },
  };
};

export default build;
