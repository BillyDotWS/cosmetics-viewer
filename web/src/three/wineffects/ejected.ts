import * as THREE from "three";
import { DEG, TICK, box, cameraOf, gameView, seeded, v3, type Builder } from "./lib";

const build: Builder = async (kit) => {
  // LegacyEngine's WinEffectImposter ("Ejected"): no room at all, midnight (game time 18000). The
  // winner is stood 20 blocks west of the base and 3 up, and every tick drifts 0.2 blocks east and
  // turns 3°. From tick 42, every other tick the on-screen subtitle types one more letter of
  // "<name> was The Impostor." (fade-in 0, stay 40, fade-out 10 ticks). The viewers stand where
  // WinEffectGadget.teleport() puts them, 10 out and 3 up, on the barrier box it builds.
  const root = new THREE.Group();
  const winner = await kit.player();

  // The night sky: a dark dome with stars in it, all round.
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(180, 24, 12),
    new THREE.MeshBasicMaterial({ color: "#05060f", side: THREE.BackSide, depthWrite: false, fog: false }),
  );
  sky.renderOrder = -1;
  const rng = seeded(51);
  const starPos: number[] = [];
  for (let i = 0; i < 900; i++) {
    const u = rng.range(-0.15, 1);
    const a = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(1 - u * u);
    starPos.push(Math.cos(a) * r * 170, u * 170, Math.sin(a) * r * 170);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute("position", new THREE.Float32BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: "#ffffff", size: 1.6, sizeAttenuation: false, fog: false }));
  root.add(sky, stars, winner);

  // The subtitle: one mesh per typed length, held in front of the camera like the HUD line.
  const line = "Steve was The Impostor.";
  const typed = await Promise.all([...line].map((_, i) => kit.text(line.slice(0, i + 1), ["white"])));
  typed.forEach((m) => {
    m.visible = false;
    (m.material as THREE.MeshBasicMaterial).transparent = true;
    (m.material as THREE.MeshBasicMaterial).depthTest = false;
    m.renderOrder = 10;
    root.add(m);
  });
  const letterAt = (i: number) => (42 + 2 * i) * TICK;
  const lastShown = letterAt(line.length - 1);
  const fadeFrom = lastShown + 40 * TICK;
  const fadeTo = fadeFrom + 10 * TICK;

  const view = gameView();
  const fwd = v3();
  const up = v3();
  return {
    object: root,
    length: 7,
    still: lastShown + 0.4,
    view,
    bounds: box(-6, 1.5, -2, 6, 6.5, 2),
    update(t) {
      const tick = t * 20;
      winner.position.set(-20 + 0.2 * tick, 3, 0);
      winner.rotation.y = -3 * DEG * tick;

      const shown = Math.min(typed.length - 1, Math.floor((t - letterAt(0)) / (2 * TICK)));
      const cam = cameraOf(root);
      typed.forEach((m, i) => {
        m.visible = t >= letterAt(0) && i === shown && t < fadeTo;
        if (!m.visible) return;
        (m.material as THREE.MeshBasicMaterial).opacity = t < fadeFrom ? 1 : 1 - (t - fadeFrom) / (fadeTo - fadeFrom);
        // The subtitle sits just below the middle of the screen.
        const from = cam ? cam.position : view.from;
        if (cam) {
          m.quaternion.copy(cam.quaternion);
          fwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
          up.set(0, 1, 0).applyQuaternion(cam.quaternion);
        } else {
          fwd.copy(view.at).sub(view.from).normalize();
          up.set(0, 1, 0);
        }
        m.position.copy(from).addScaledVector(fwd, 6).addScaledVector(up, -0.55);
        m.scale.setScalar(1.6);
      });
    },
  };
};

export default build;
