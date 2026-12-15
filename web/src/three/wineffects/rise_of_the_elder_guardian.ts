import * as THREE from "three";
import { DEG, TICK, billboard, box, crossed, face, gameView, hold, loadRoom, pose, puff, v3, type Builder } from "./lib";

const build: Builder = async (kit) => {
  // LegacyEngine's WinEffectRiseOfTheElderGuardian (ElderGuardianPodium): four guardians on the
  // corner pillars, 5.7 out at 45° and 1 up, the winner holding a diamond sword, looking at the
  // players. At 1 s the guardians target the winner and their beams charge; at 4 s the targets drop,
  // the winner bursts in a cloud and is an elder guardian with their name over it.
  const root = new THREE.Group();
  const room = await loadRoom("elder_guardian_podium");
  const winner = await kit.player();
  const sword = await kit.item("diamond_sword");
  if (sword) hold(winner, sword);
  // Looking at the players: 3 up over 10 out.
  pose(winner, "head", Math.atan2(3, 10) / DEG);
  const field = await kit.particles(["poof"]);
  const elder = (await kit.mob("elder_guardian"))!;
  // The entity model is the guardian's; the client draws the elder 2.35 times the size.
  elder.scale.setScalar(2.35);
  const name = await kit.text("Winner", ["yellow"]);
  const spots = [0, 1, 2, 3].map((i) => {
    const a = (Math.PI / 2) * i + Math.PI / 4;
    return v3(Math.sin(a) * 5.7, 1, Math.cos(a) * 5.7);
  });
  const guardians = await Promise.all(spots.map(() => kit.mob("guardian")));

  // Vanilla's guardian beam: the beam texture, tinted by the charge (attack time / 80 ticks,
  // squared) from purple to yellow, from the guardian's eye to the middle of its target.
  const beamTex = await new THREE.TextureLoader().loadAsync("/mc/java/entity/guardian/guardian_beam.png");
  beamTex.magFilter = THREE.NearestFilter;
  beamTex.wrapS = beamTex.wrapT = THREE.RepeatWrapping;
  beamTex.colorSpace = THREE.SRGBColorSpace;
  const beamMat = new THREE.MeshBasicMaterial({ map: beamTex });
  const to = v3(0, 0.9, 0);
  const beams = guardians.map((g, i) => {
    if (g) {
      g.position.copy(spots[i]);
      face(g, -spots[i].x, -spots[i].z);
      root.add(g);
    }
    const from = spots[i].clone().add(v3(0, 0.425, 0));
    const len = from.distanceTo(to);
    beamTex.repeat.set(1, len);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.3, len, 0.3), beamMat);
    beam.position.copy(from).add(to).multiplyScalar(0.5);
    beam.quaternion.setFromUnitVectors(v3(0, 1, 0), to.clone().sub(from).normalize());
    root.add(beam);
    return beam;
  });
  root.add(room.object, winner, elder, name, field.object);
  const start = 20 * TICK, change = 80 * TICK;
  return {
    object: root,
    length: 6.5,
    still: 3.6,
    view: gameView(),
    bounds: box(-6, -1, -6, 6, 4, 6),
    update(t, dt) {
      const on = t >= start && t < change;
      const f = Math.min(1, Math.max(0, (t - start) / 4));
      const f2 = f * f;
      beamMat.color.setRGB((64 + f2 * 240) / 255, (32 + f2 * 192) / 255, (128 - f2 * 64) / 255, THREE.SRGBColorSpace);
      beamTex.offset.y = -t * 1.5;
      beams.forEach((b) => (b.visible = on));
      winner.visible = t < change;
      elder.visible = name.visible = t >= change;
      name.position.set(0, 2.5, 0);
      billboard(name);
      if (crossed(t, dt, change)) {
        puff(field, "poof", v3(0, 1, 0), 400, v3(0.3, 0.6, 0.3), 0.07);
        puff(field, "poof", v3(0, 0.3, 0), 400, v3(0.7, 0.1, 0.7), 0.07);
      }
      field.update(dt);
    },
  };
};

export default build;
