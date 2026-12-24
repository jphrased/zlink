import * as T from "three";
// Camera limits and render resolution for the Cockpit and Console views. The other views never reach this code.

// Free space inside the cabin, as boxes that overlap: [x, y, z] low and high corners in metres. Every point in them is at least
// 45 mm from the car (the audit's volume test checks this against model.glb).
const FREE = [
  [[-0.48, 0.72, -0.36], [0.48, 1.09, -0.13]], // across both seats
  [[-0.46, 0.88, -0.47], [0.46, 1.09, -0.3]], // head room, back to the headrests
  [[-0.47, 0.75, -0.36], [-0.14, 1.04, 0.12]], // in front of the passenger
  [[-0.14, 0.8, -0.36], [0.11, 1.03, 0.14]], // over the shifter, up to the screen
  [[-0.44, 1.06, -0.3], [0.42, 1.09, 0.1]], // over the wheel
  [[-0.44, 0.54, -0.28], [-0.22, 0.8, 0.14]], // passenger footwell
  [[0.24, 0.6, -0.28], [0.44, 0.75, -0.12]], // over the driver's lap
  [[-0.06, 0.85, -0.8], [0.06, 1.05, -0.36]], // between the seats
  [[-0.4, 0.94, -0.84], [0.4, 1.03, -0.77]], // behind the seats
].map(([a, b]) => new T.Box3(new T.Vector3(...a), new T.Vector3(...b)));
const NEAR = 0.02; // the screen corners of the near plane stay well inside the 45 mm
const PIVOT = 0.1; // a drag turns the view about a point this far ahead, like moving your head
const STEP = 8; // zoom travels this much further than the short pivot distance alone would

/** Moves p to the nearest free point. Returns p. */
export function confine(p, q = new T.Vector3(), best = new T.Vector3()) {
  let least = Infinity;
  for (const box of FREE) {
    const d = box.clampPoint(p, q).distanceToSquared(p);
    if (d < least) {
      least = d;
      best.copy(q);
    }
  }
  return p.copy(best);
}

/** Wraps controls.update so that orbit, pan and zoom gestures become looking around inside the cabin. */
export function cabinCamera(camera, controls) {
  const free = { near: camera.near };
  for (const k of ["minPolarAngle", "maxPolarAngle", "minDistance", "maxDistance", "rotateSpeed", "panSpeed", "zoomSpeed"]) free[k] = controls[k];
  const ahead = new T.Vector3();
  let on = false,
    fresh = false;
  const update = controls.update.bind(controls);
  controls.update = (...args) => {
    if (on && fresh) {
      // First frame of a view: keep its framing and bring the pivot close.
      fresh = false;
      camera.position.copy(confine(camera.position));
      ahead.copy(controls.target).sub(camera.position).setLength(PIVOT);
      controls.target.copy(camera.position).add(ahead);
    }
    const changed = update(...args);
    if (on) {
      ahead.copy(controls.target).sub(camera.position);
      const travel = (PIVOT - ahead.length()) * (STEP - 1);
      ahead.setLength(PIVOT);
      camera.position.addScaledVector(ahead, travel / PIVOT);
      confine(camera.position);
      controls.target.copy(camera.position).add(ahead);
    }
    return changed;
  };
  return (inside) => {
    fresh = inside;
    if (inside === on) return;
    // Stop a gesture that is still gliding, so it does not carry over into the next view.
    const { enableDamping } = controls;
    controls.enableDamping = false;
    update();
    controls.enableDamping = enableDamping;
    on = inside;
    camera.near = on ? NEAR : free.near;
    for (const [k, v] of Object.entries(free)) if (k !== "near") controls[k] = v;
    if (on) Object.assign(controls, { minPolarAngle: 0.14 * Math.PI, maxPolarAngle: 0.82 * Math.PI, minDistance: 0.01, maxDistance: 1, rotateSpeed: 0.55, panSpeed: 2 });
    camera.updateProjectionMatrix();
  };
}

const SHARP = 2; // pixel ratio to try in the cabin
const SLOW = 22; // milliseconds: a typical frame above this gives up the sharper picture
const WARMUP = 1200; // shaders compile and textures upload when a view opens
/** Draws the cabin at up to pixel ratio 2. The first time frames run slow it returns to the viewer's own ratio and stays there. */
export function pace(renderer, ratio = () => window.devicePixelRatio) {
  const base = renderer.getPixelRatio();
  const times = [];
  let last = 0,
    from = 0,
    gaveUp = false;
  const use = (v) => v !== renderer.getPixelRatio() && renderer.setPixelRatio(v);
  return {
    enter(inside, now = performance.now()) {
      times.length = last = 0;
      from = now + WARMUP;
      use(inside && !gaveUp ? Math.max(base, Math.min(ratio(), SHARP)) : base);
    },
    frame(now) {
      const step = last ? now - last : 0;
      last = now;
      if (gaveUp || now < from || !step || step > 250 || renderer.getPixelRatio() <= base) return; // over 250 ms the page was paused
      times.push(step);
      if (times.length < 45) return;
      const typical = times.sort((a, b) => a - b)[22];
      times.length = 0;
      if (typical > SLOW) {
        gaveUp = true;
        use(base);
      }
    },
  };
}
