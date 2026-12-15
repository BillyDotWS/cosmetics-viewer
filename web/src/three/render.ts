import * as THREE from "three";
import type { Cosmetic } from "../catalog";
import { buildCosmetic, type Built } from "./cosmetic";

export function lights(scene: THREE.Scene) {
  scene.add(new THREE.HemisphereLight("#ffffff", "#8a8f8c", 2.1));
  const key = new THREE.DirectionalLight("#ffffff", 1.6);
  key.position.set(3, 5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight("#dfe9ff", 0.7);
  rim.position.set(-4, 2, -3);
  scene.add(rim);
}

/** Points the camera at an object's bounding box from a three-quarter front view. */
export function frame(camera: THREE.PerspectiveCamera, object: THREE.Object3D | THREE.Box3, target: THREE.Vector3, distanceScale = 1, fromBehind = false) {
  const box = object instanceof THREE.Box3 ? object.clone() : new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
  const size = box.getSize(new THREE.Vector3());
  box.getCenter(target);
  const radius = Math.max(size.x, size.y, size.z, 0.8) * 0.62;
  const dist = (radius / Math.tan((camera.fov * Math.PI) / 360)) * 1.12 * distanceScale;
  const dir = new THREE.Vector3(0.62, 0.32, fromBehind ? -1 : 1).normalize();
  camera.position.copy(target).addScaledVector(dir, dist);
  camera.near = dist / 50;
  camera.far = dist * 20;
  camera.lookAt(target);
  camera.updateProjectionMatrix();
}

/** Where a scene wants its camera: the game's own view, eye position and the point it looks at. */
export interface View {
  from: THREE.Vector3;
  at: THREE.Vector3;
  /** Vertical field of view in degrees; the game's default is 70. */
  fov?: number;
}

export function aim(camera: THREE.PerspectiveCamera, view: View, target: THREE.Vector3) {
  camera.fov = view.fov ?? 70;
  camera.position.copy(view.from);
  target.copy(view.at);
  const dist = view.from.distanceTo(view.at);
  camera.near = Math.max(0.05, dist / 100);
  camera.far = dist * 30 + 200;
  camera.lookAt(target);
  camera.updateProjectionMatrix();
}

// Stills for the album: one hidden renderer, a queue, a cache.

const SIZE = 256;
let renderer: THREE.WebGLRenderer | null = null;
const cache = new Map<string, Promise<string>>();
const queue: Array<() => Promise<void>> = [];
let busy = false;

function getRenderer(): THREE.WebGLRenderer {
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(SIZE, SIZE, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  }
  return renderer;
}

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    await queue.shift()!();
    await new Promise((r) => setTimeout(r, 0));
  }
  busy = false;
}

async function renderStill(item: Cosmetic): Promise<string> {
  const built: Built = await buildCosmetic(item);
  const scene = new THREE.Scene();
  lights(scene);
  scene.add(built.object);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
  scene.userData.camera = camera;
  if (built.stillTime !== undefined) {
    for (let t = 0; t < built.stillTime; t += 1 / 30) built.update(t, 1 / 30);
  } else if (built.animated) for (let i = 0; i < 50; i++) built.update(1 + i / 30, 1 / 30);
  const target = new THREE.Vector3();
  // Effects are framed on the wearer plus a margin, so every particle tile shows the player at
  // the same size; the particles' own bounds swing widely between effects and frames.
  const subject = built.bounds ?? (built.wearer ? new THREE.Box3().setFromObject(built.wearer).expandByVector(new THREE.Vector3(0.25, 0.15, 0.25)) : built.object);
  if (built.view) aim(camera, built.view, target);
  else frame(camera, subject, target, 1, built.fromBehind);
  if (built.stillTime === undefined) built.update(2.6, 0);
  if (built.wearer) emphasiseEffect(built);
  const r = getRenderer();
  r.setClearColor(0x000000, 0);
  r.render(scene, camera);
  const url = r.domElement.toDataURL("image/png");
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
  });
  return url;
}

/**
 * At thumbnail size a particle is a pixel or two next to a full-size player. Dim the wearer and
 * draw the particles larger so the effect, which is the cosmetic, is what the eye lands on.
 */
function emphasiseEffect(built: Built) {
  built.wearer!.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => {
      const c = (m as THREE.MeshStandardMaterial).clone();
      c.color?.multiplyScalar(0.6);
      return c;
    });
    mesh.material = Array.isArray(mesh.material) ? mats : mats[0];
  });
  built.object.traverse((o) => {
    const pts = o as THREE.Points;
    if (pts.isPoints) {
      const m = (pts.material as THREE.PointsMaterial).clone();
      m.size *= 2.2;
      pts.material = m;
    }
  });
}

/** A transparent PNG data URL of the cosmetic, rendered once per session. */
export function still(item: Cosmetic): Promise<string> {
  let hit = cache.get(item.id);
  if (!hit) {
    hit = new Promise<string>((resolve, reject) => {
      queue.push(() => renderStill(item).then(resolve, reject));
      void pump();
    });
    cache.set(item.id, hit);
  }
  return hit;
}
