import * as THREE from "three";
import { box, crossed, gameView, hold, lightning, loadRoom, puff, v3, type Builder } from "./lib";

const build: Builder = async (kit) => {
  // LegacyEngine's WinEffectLightningStrike, on the default WinRoomPodium: the winner stands on the
  // podium; 40 ticks in, a lightning bolt hits them, two 400-particle explode puffs (one round the
  // body, one flat over the floor) go off, and they are left in full diamond armour with a diamond sword.
  const root = new THREE.Group();
  const room = await loadRoom("win_room_podium");
  const plain = await kit.player();
  const armed = await kit.player();
  await kit.armor(armed, "diamond");
  const sword = await kit.item("diamond_sword");
  if (sword) hold(armed, sword);
  const field = await kit.particles(["poof"]);
  const bolt = lightning(v3(), 4);
  root.add(room.object, plain, armed, bolt.object, field.object);
  const strike = 2;
  return {
    object: root,
    // The game runs on for 12 s with nothing more happening; keep two seconds of the armoured winner.
    length: 4.5,
    still: 2.25,
    view: gameView(),
    bounds: box(-4, -0.5, -4, 4, 4, 4),
    update(t, dt) {
      plain.visible = t < strike;
      armed.visible = t >= strike;
      bolt.update(t, strike);
      if (crossed(t, dt, strike)) {
        // EXPLODE, offsets (0.3, 0.6, 0.3) at base + 1, then (0.7, 0.1, 0.7) at base + 0.3; speed 0.07.
        puff(field, "poof", v3(0, 1, 0), 400, v3(0.3, 0.6, 0.3), 0.07);
        puff(field, "poof", v3(0, 0.3, 0), 400, v3(0.7, 0.1, 0.7), 0.07);
      }
      field.update(dt);
    },
  };
};

export default build;
