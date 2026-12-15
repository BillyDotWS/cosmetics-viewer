import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Cosmetic } from "../catalog";
import { buildCosmetic } from "../three/cosmetic";
import { aim, frame, lights } from "../three/render";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The live, draggable 3D view. Only one is on screen at a time. */
export function Stage({ item }: { item: Cosmetic }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [paused, setPaused] = useState(reducedMotion());
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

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
        if (built.animated && !built.bounds) for (let i = 0; i < 40; i++) built.update(i / 30, 1 / 30);
        if (built.view) {
          // A win room is built to be seen from where the players stand; keep the turn small.
          aim(camera, built.view, controls.target);
          controls.autoRotate = false;
          const offset = camera.position.clone().sub(controls.target);
          const az = Math.atan2(offset.x, offset.z);
          controls.minAzimuthAngle = az - 0.6;
          controls.maxAzimuthAngle = az + 0.6;
        } else frame(camera, built.bounds ?? built.object, controls.target, 1.05, built.fromBehind, true);
        controls.minDistance = camera.position.distanceTo(controls.target) * 0.45;
        controls.maxDistance = camera.position.distanceTo(controls.target) * 2.2;
        update = built.update;
        setState("ready");
      })
      .catch(() => !disposed && setState("failed"));

    const stopSpin = () => {
      controls.autoRotate = false;
      controls.enableZoom = true;
    };
    renderer.domElement.addEventListener("pointerdown", stopSpin);
    // The wheel scrolls the page unless Ctrl (or a trackpad pinch, which sends ctrlKey) is held.
    const onWheel = (e: WheelEvent) => {
      controls.enableZoom = e.ctrlKey || e.metaKey;
    };
    el.addEventListener("wheel", onWheel, { capture: true, passive: true });
    // One-finger vertical drags scroll the page; sideways drags turn the model.
    renderer.domElement.style.touchAction = "pan-y";

    // Arrow keys turn and tilt, + and - zoom, 0 resets.
    const home = { set: false, pos: new THREE.Vector3() };
    const onKey = (e: KeyboardEvent) => {
      if (!home.set) {
        home.pos.copy(camera.position);
        home.set = true;
      }
      const offset = camera.position.clone().sub(controls.target);
      const sph = new THREE.Spherical().setFromVector3(offset);
      const step = Math.PI / 12;
      if (e.key === "ArrowLeft") sph.theta -= step;
      else if (e.key === "ArrowRight") sph.theta += step;
      else if (e.key === "ArrowUp") sph.phi = Math.max(0.2, sph.phi - step);
      else if (e.key === "ArrowDown") sph.phi = Math.min(Math.PI - 0.2, sph.phi + step);
      else if (e.key === "+" || e.key === "=") sph.radius = Math.max(controls.minDistance, sph.radius * 0.85);
      else if (e.key === "-") sph.radius = Math.min(controls.maxDistance, sph.radius / 0.85);
      else if (e.key === "0") {
        camera.position.copy(home.pos);
        e.preventDefault();
        return;
      } else return;
      e.preventDefault();
      controls.autoRotate = false;
      camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph));
    };
    el.addEventListener("keydown", onKey);

    const clock = new THREE.Clock();
    let t = 0;
    renderer.setAnimationLoop(() => {
      const dt = Math.min(clock.getDelta(), 0.1);
      t += dt;
      if (!pausedRef.current) {
        update(t, dt);
      }
      controls.autoRotate = controls.autoRotate && !pausedRef.current;
      controls.update();
      renderer.render(scene, camera);
    });

    return () => {
      disposed = true;
      observer.disconnect();
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("wheel", onWheel, { capture: true });
      renderer.setAnimationLoop(null);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [item]);

  return (
    <div
      className="stage"
      ref={host}
      data-state={state}
      role="application"
      aria-roledescription="3D viewer"
      tabIndex={0}
      aria-label={`${item.name}. Arrow keys turn it, plus and minus zoom, 0 resets.`}
    >
      {state === "ready" && (
        <button type="button" className="stage-pause" aria-pressed={paused} onClick={() => setPaused((p) => !p)}>
          {paused ? "Play" : "Pause"}
        </button>
      )}
      {state === "failed" && <p className="stage-note">The 3D view could not load on this device.</p>}
    </div>
  );
}
