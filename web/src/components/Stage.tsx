import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Cosmetic } from "../catalog";
import { buildCosmetic } from "../three/cosmetic";
import { frame, lights } from "../three/render";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The live, draggable 3D view. Only one is on screen at a time. */
export function Stage({ item }: { item: Cosmetic }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    const el = host.current!;
    let disposed = false;
    setState("loading");

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    lights(scene);
    const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
    scene.userData.camera = camera;
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.autoRotate = !reducedMotion();
    controls.autoRotateSpeed = 1.4;

    const resize = () => {
      const { width, height } = el.getBoundingClientRect();
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(height, 1);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();

    let update: (t: number, dt: number) => void = () => {};
    buildCosmetic(item)
      .then((built) => {
        if (disposed) return;
        scene.add(built.object);
        if (built.animated) for (let i = 0; i < 40; i++) built.update(i / 30, 1 / 30);
        frame(camera, built.object, controls.target, 1.05, built.fromBehind);
        controls.minDistance = camera.position.distanceTo(controls.target) * 0.45;
        controls.maxDistance = camera.position.distanceTo(controls.target) * 2.2;
        update = built.update;
        setState("ready");
      })
      .catch(() => !disposed && setState("failed"));

    const stopSpin = () => (controls.autoRotate = false);
    renderer.domElement.addEventListener("pointerdown", stopSpin);

    const clock = new THREE.Clock();
    let t = 0;
    renderer.setAnimationLoop(() => {
      const dt = Math.min(clock.getDelta(), 0.1);
      t += dt;
      update(t, dt);
      controls.update();
      renderer.render(scene, camera);
    });

    return () => {
      disposed = true;
      observer.disconnect();
      renderer.setAnimationLoop(null);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [item]);

  return (
    <div className="stage" ref={host} data-state={state}>
      {state === "failed" && <p className="stage-note">The 3D view could not load on this device.</p>}
    </div>
  );
}
