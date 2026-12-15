import * as THREE from "three";
import { TICK, box, crossed, gameView, pose, seeded, v3, type Builder } from "./lib";
import { blastDust, deathPuff, dying, lerpTrack, rankStage, spray } from "./elite";

// LegacyEngine WinEffectRankTitan (Celestial): the NPC (no gravity) faces away from the viewers. On the
// 6th FASTEST update (every 3 ticks, so tick 18) a giant spawns 20 above the base and drops. When it
// lands (its fall damage event) every block within 5 of the NPC is thrown and the NPC killed; the giant
// then drops on into the crater.

const build: Builder = async (kit) => {
  const root = new THREE.Group();
  const SPAWN = 18;
  const stage = await rankStage({
    room: "win_rank_celestial",
    ticks: 160,
    bodies: [{ from: SPAWN, at: v3(0, 20, 0), hw: 1.8, h: 10.8 }],
    blast: (tick, bodies) => bodies[0].landed >= 0 && tick >= bodies[0].landed,
  });
  const winner = await kit.player();
  const giant = (await kit.mob("zombie"))!;
  giant.scale.setScalar(6);
  const field = await kit.particles(["explosion", "poof", "smoke", "cloud"]);
  root.add(stage.object, winner, giant, field.object);

  const land = stage.blast * TICK;
  const yaw = Math.PI;
  return {
    object: root,
    length: land + 3,
    still: land + 0.25,
    view: gameView(),
    bounds: box(-13, -12, -13, 13, 22, 13),
    update(t, dt) {
      stage.update(t);
      winner.position.set(0, 0, 0);
      dying(winner, t, land, yaw);
      pose(winner, "head", 16.7);
      if (crossed(t, dt, land + 1)) deathPuff(field, winner.position, 12);

      giant.visible = t * 20 >= SPAWN;
      giant.position.copy(lerpTrack(stage.bodies[0].at, t));
      pose(giant, "rightArm", 90);
      pose(giant, "leftArm", 90);
      if (crossed(t, dt, land)) {
        blastDust(field, stage, 13);
        spray(field, seeded(14), "cloud", v3(0, 0.3, 0), 30, v3(2.5, 0.3, 2.5), 0.05);
      }
      field.update(dt);
    },
  };
};

export default build;
