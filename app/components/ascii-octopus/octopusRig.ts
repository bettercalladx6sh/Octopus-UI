/**
 * Skeletal rig for the octopus.
 *
 * Every arm is a spine traced from the reference artwork (in art units, base
 * first). At runtime each spine is a chain of rigid segments with fixed length,
 * so arms bend like a muscular hydrostat: curvature changes and travels along
 * the arm, but the arm never stretches like rubber.
 */

/** Size of the artwork, in art units. */
export const ART_W = 633;
export const ART_H = 666;

/** Where the arms meet, just under the head. */
export const HUB_X = 318;
export const HUB_Y = 242;
/** Centre and radius of the mantle (the head), in art units. */
export const MANTLE_X = 318;
export const MANTLE_Y = 104;
export const MANTLE_RADIUS = 104;

/**
 * Arm spines traced along the centre of each arm in the reference artwork
 * (base first): a front-facing octopus with eight long arms, each ending in
 * a hook.
 */
const ARM_SPINES: readonly (readonly [number, number])[][] = [
  // Left back arm: rises beside the head and hooks over and down.
  [
    [262.8, 243],
    [220.8, 256.8],
    [193.8, 250.8],
    [180.6, 232.8],
    [177, 211.8],
    [169.8, 191.4],
    [155.4, 177],
    [136.8, 174.6],
    [121.8, 183],
    [114, 199.8],
    [114, 217.8],
    [121.2, 229.8],
    [129, 233.4],
  ],
  // Left side arm: sweeps out sideways, tip curling back under.
  [
    [247.8, 319.8],
    [193.8, 333],
    [139.8, 337.8],
    [91.8, 337.8],
    [55.8, 343.8],
    [35.4, 358.2],
    [30.6, 377.4],
    [41.4, 395.4],
    [60, 400.2],
    [75, 384.6],
  ],
  // Left lower arm: flows down and out, tip hooking up.
  [
    [262.8, 337.8],
    [217.8, 372.6],
    [169.8, 405],
    [115.8, 438.6],
    [73.8, 471],
    [53.4, 499.8],
    [54.6, 529.8],
    [70.8, 553.8],
    [93, 559.8],
    [112.8, 546.6],
    [115.8, 531],
  ],
  // Left front arm: hangs down the middle, then sweeps left into a hook.
  [
    [295.8, 289.8],
    [292.8, 343.8],
    [289.8, 403.8],
    [283.8, 463.8],
    [265.8, 511.8],
    [229.8, 544.8],
    [187.8, 565.8],
    [154.8, 589.8],
    [151.8, 619.8],
    [175.8, 640.8],
    [205.8, 642.6],
    [228.6, 622.8],
  ],
  // Right back arm.
  [
    [373.8, 243],
    [415.8, 256.8],
    [442.8, 250.8],
    [456.6, 232.8],
    [460.8, 211.8],
    [468.6, 190.8],
    [483, 177],
    [502.8, 174.6],
    [517.8, 183.6],
    [525, 199.8],
    [523.8, 217.8],
    [516.6, 229.8],
    [508.8, 233.4],
  ],
  // Right side arm.
  [
    [391.8, 319.8],
    [445.8, 333],
    [499.8, 337.8],
    [547.8, 337.8],
    [582.6, 345],
    [603, 359.4],
    [606.6, 378.6],
    [594.6, 396.6],
    [574.8, 399],
    [562.8, 382.2],
  ],
  // Right lower arm.
  [
    [373.8, 342.6],
    [421.8, 378.6],
    [475.8, 414.6],
    [529.8, 450.6],
    [573, 484.8],
    [597, 514.8],
    [601.8, 543],
    [589.8, 561],
    [570.6, 563.4],
    [553.8, 549],
    [550.8, 532.8],
  ],
  // Right front arm: hangs down the middle, then sweeps right into a hook.
  [
    [340.8, 289.8],
    [343.8, 343.8],
    [349.8, 403.8],
    [358.8, 463.8],
    [385.8, 511.8],
    [427.8, 544.8],
    [475.8, 565.8],
    [511.8, 589.8],
    [520.8, 619.8],
    [502.8, 637.8],
    [469.8, 642.6],
    [439.8, 624.6],
  ],
];

/** Motion strength per arm (same order as ARM_SPINES). */
const ARM_AMPLITUDE = [0.9, 1, 1, 0.95, 0.9, 1, 1, 0.95];

/** Nodes per arm after resampling. */
export const ARM_NODES = 32;

export interface Arm {
  /** Rest node positions. */
  rx: Float32Array;
  ry: Float32Array;
  /** Rest unit tangents at nodes (averaged from adjacent segments). */
  rtx: Float32Array;
  rty: Float32Array;
  /** Rest angle of each segment and rest turn at each joint. */
  segAngle: Float32Array;
  restTurn: Float32Array;
  segLen: number;
  length: number;
  /** +1/-1: the direction this arm's tip naturally curls. */
  curlSign: number;
  /**
   * 0..1: how much this arm may coil or uncoil, from its total rest curl.
   * Strongly curled arms change curl less, so their shape stays intact.
   */
  coilRoom: number;
  /**
   * -1..1: which way (and how much) the base rotates to trail behind a swim
   * stroke. Smooth in direction so neighbouring arms swing together.
   */
  trailSign: number;
  /**
   * Per-arm rhythm. Derived smoothly from the arm's direction around the hub,
   * so arms lying side by side move in near-unison and never tear the ink
   * between them, while arms on opposite sides move independently.
   */
  phase: number;
  tempo: number;
  amp: number;
  /**
   * Bend angles move a long arm's tip further than a short one's, so long arms
   * bend proportionally less: every tip travels a similar, natural distance.
   */
  lenScale: number;
  /** Bounding box of rest nodes, for fast culling. */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

/** Catmull-Rom densification followed by uniform arc-length resampling. */
function resample(
  points: readonly (readonly [number, number])[],
  count: number,
) {
  const dense: [number, number][] = [];
  const n = points.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(n - 1, i + 2)];
    for (let k = 0; k < 16; k++) {
      const t = k / 16;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 *
        (2 * b +
          (-a + c) * t +
          (2 * a - 5 * b + 4 * c - d) * t2 +
          (-a + 3 * b - 3 * c + d) * t3);
      dense.push([
        f(p0[0], p1[0], p2[0], p3[0]),
        f(p0[1], p1[1], p2[1], p3[1]),
      ]);
    }
  }
  dense.push([points[n - 1][0], points[n - 1][1]]);
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    cum.push(
      cum[i - 1] +
        Math.hypot(
          dense[i][0] - dense[i - 1][0],
          dense[i][1] - dense[i - 1][1],
        ),
    );
  }
  const total = cum[cum.length - 1];
  const xs = new Float32Array(count);
  const ys = new Float32Array(count);
  let j = 0;
  for (let i = 0; i < count; i++) {
    const s = (i / (count - 1)) * total;
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const span = cum[j + 1] - cum[j] || 1;
    const t = Math.min(1, Math.max(0, (s - cum[j]) / span));
    xs[i] = dense[j][0] + (dense[j + 1][0] - dense[j][0]) * t;
    ys[i] = dense[j][1] + (dense[j + 1][1] - dense[j][1]) * t;
  }
  return { xs, ys, total };
}

let arms: Arm[] | null = null;

export function getArms(): Arm[] {
  if (arms) return arms;
  const trailAngle = Math.atan2(-(MANTLE_Y - HUB_Y), -(MANTLE_X - HUB_X));
  arms = ARM_SPINES.map((spine, index) => {
    const N = ARM_NODES;
    const { xs, ys, total } = resample(spine, N);
    const segAngle = new Float32Array(N - 1);
    for (let i = 0; i < N - 1; i++)
      segAngle[i] = Math.atan2(ys[i + 1] - ys[i], xs[i + 1] - xs[i]);
    const restTurn = new Float32Array(N - 1);
    let distalTurn = 0;
    let totalTurn = 0;
    for (let i = 1; i < N - 1; i++) {
      restTurn[i] = wrapAngle(segAngle[i] - segAngle[i - 1]);
      if (i > N * 0.55) distalTurn += restTurn[i];
      totalTurn += Math.abs(restTurn[i]);
    }
    const rtx = new Float32Array(N);
    const rty = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = segAngle[Math.max(0, i - 1)];
      const b = segAngle[Math.min(N - 2, i)];
      let tx = Math.cos(a) + Math.cos(b);
      let ty = Math.sin(a) + Math.sin(b);
      const l = Math.hypot(tx, ty) || 1;
      tx /= l;
      ty /= l;
      rtx[i] = tx;
      rty[i] = ty;
    }
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (let i = 0; i < N; i++) {
      minX = Math.min(minX, xs[i]);
      minY = Math.min(minY, ys[i]);
      maxX = Math.max(maxX, xs[i]);
      maxY = Math.max(maxY, ys[i]);
    }
    const toTrail = wrapAngle(trailAngle - segAngle[0]);
    let mx = 0;
    let my = 0;
    for (let i = 0; i < N; i++) {
      mx += xs[i] / N;
      my += ys[i] / N;
    }
    const dir = Math.atan2(my - HUB_Y, mx - HUB_X);
    return {
      rx: xs,
      ry: ys,
      rtx,
      rty,
      segAngle,
      restTurn,
      segLen: total / (N - 1),
      length: total,
      curlSign: distalTurn >= 0 ? 1 : -1,
      coilRoom: 1 / (1 + totalTurn * 0.9),
      trailSign: Math.sin(toTrail),
      // Smooth in direction (integer harmonics only), so it never jumps.
      phase:
        2.2 * Math.sin(dir + 0.4) +
        1.1 * Math.sin(2 * dir + 1.1) +
        0.25 * Math.sin(index * 1.7),
      tempo: 1 + 0.05 * Math.sin(dir * 2 + 0.3),
      amp: ARM_AMPLITUDE[index] ?? 1,
      lenScale: Math.min(1, 380 / total),
      minX,
      minY,
      maxX,
      maxY,
    };
  });
  return arms;
}

/** Length of one swim stroke, in seconds. */
const STROKE_PERIOD = 6.5;
const STROKE_TAIL = Math.exp(-0.85 * 4.5);

/**
 * Jet-propulsion stroke, 0..1: a quick squeeze (~1.2 s) followed by a long,
 * exponential relaxation. Returns exactly to 0 at the end of each period.
 */
export function stroke(t: number): number {
  const u = (((t / STROKE_PERIOD) % 1) + 1) % 1;
  if (u < 0.15) {
    const k = u / 0.15;
    return k * k * (3 - 2 * k);
  }
  return (Math.exp(-(u - 0.15) * 4.5) - STROKE_TAIL) / (1 - STROKE_TAIL);
}

const SWIM_LEN = Math.hypot(MANTLE_X - HUB_X, MANTLE_Y - HUB_Y);
export const SWIM_DX = (MANTLE_X - HUB_X) / SWIM_LEN;
export const SWIM_DY = (MANTLE_Y - HUB_Y) / SWIM_LEN;

/** Rigid body pose at time t: translation and rotation about the hub. */
export interface BodyPose {
  tx: number;
  ty: number;
  cos: number;
  sin: number;
  angle: number;
}

export function bodyPose(t: number, out: BodyPose): void {
  // Hovering drift plus a forward surge that follows each stroke.
  const surge = 26 * stroke(t - 0.3);
  out.tx =
    Math.sin(t * 0.29) * 14 + Math.sin(t * 0.13 + 1.3) * 9 + SWIM_DX * surge;
  out.ty =
    Math.sin(t * 0.47) * 12 + Math.sin(t * 0.21 + 0.4) * 7 + SWIM_DY * surge;
  out.angle =
    Math.sin(t * 0.23) * 0.055 +
    Math.sin(t * 0.09 + 2) * 0.02 -
    0.025 * stroke(t - 0.15);
  out.cos = Math.cos(out.angle);
  out.sin = Math.sin(out.angle);
}

/** Seconds it takes body motion to travel from an arm's base to its tip. */
const FOLLOW_LAG = 1.2;
/** Seconds it takes the stroke to travel from the base to the tip. */
const STROKE_LAG = 0.55;

/** Animated nodes for every arm: positions and unit tangents. */
export interface ArmPose {
  x: Float32Array;
  y: Float32Array;
  tx: Float32Array;
  ty: Float32Array;
}

export function createArmPoses(count: number): ArmPose[] {
  return Array.from({ length: count }, () => ({
    x: new Float32Array(ARM_NODES),
    y: new Float32Array(ARM_NODES),
    tx: new Float32Array(ARM_NODES),
    ty: new Float32Array(ARM_NODES),
  }));
}

const lagPose: BodyPose[] = Array.from({ length: ARM_NODES }, () => ({
  tx: 0,
  ty: 0,
  cos: 1,
  sin: 0,
  angle: 0,
}));
const lagStroke = new Float32Array(ARM_NODES);
const segTheta = new Float32Array(ARM_NODES - 1);
const localX = new Float32Array(ARM_NODES);
const localY = new Float32Array(ARM_NODES);

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Poses every arm at time t.
 *
 * Joint angles are the rest curvature, modulated by:
 *  - a bending wave that travels from base to tip, as real arms do when they
 *    reach or explore, growing in amplitude towards the tip;
 *  - a slow tip curl along the arm's natural curl direction (coil / uncoil);
 *  - the swim stroke, which straightens the arms and swings them back so they
 *    trail behind the body, then lets them relax and spread again;
 *  - a slow root swing so each arm drifts on its own.
 * The chain is then integrated from the root with fixed segment length, and
 * body motion is applied with a delay that grows towards the tip, so the arms
 * follow the body like soft, heavy tissue in water.
 */
export function poseArms(t: number, poses: ArmPose[]): void {
  const allArms = getArms();
  const N = ARM_NODES;
  for (let j = 0; j < N; j++) {
    const u = j / (N - 1);
    bodyPose(t - u * FOLLOW_LAG, lagPose[j]);
    lagStroke[j] = stroke(t - u * STROKE_LAG);
  }
  const du = 1 / (N - 1);

  for (let a = 0; a < allArms.length; a++) {
    const arm = allArms[a];
    const pose = poses[a];
    const ph = arm.phase;
    const tt = t * arm.tempo;

    const c0 = lagStroke[0];
    // Root swing: idle drift, and trailing swing during the stroke.
    let theta =
      arm.segAngle[0] +
      arm.lenScale *
        (arm.amp *
          (0.11 * Math.sin(tt * 0.55 + ph) +
            0.05 * Math.sin(tt * 1.2 + ph * 2.1)) +
          0.13 * c0 * arm.trailSign);
    // Each arm alternates between livelier and calmer spells.
    const activity =
      arm.amp *
      arm.lenScale *
      (1.0 + 0.45 * (0.5 + 0.5 * Math.sin(t * 0.11 + ph * 1.3)));
    // Coil / uncoil of the tip (radians of extra turn across the distal half).
    const coil =
      1.7 * Math.sin(tt * 0.42 + ph * 1.3) + 0.6 * Math.sin(tt * 0.93 + ph);
    // Arms reach out a little while gliding, and pull in slightly when coiling.
    const reach =
      1 + 0.018 * Math.sin(tt * 0.27 + ph * 0.7) + 0.022 * lagStroke[N - 1];
    const len = arm.segLen * reach;

    localX[0] = arm.rx[0];
    localY[0] = arm.ry[0];
    for (let j = 0; j < N - 1; j++) {
      if (j > 0) {
        const u = j * du;
        const c = lagStroke[j];
        const wave =
          (1.9 * Math.sin(6.6 * u - tt * 1.15 + ph) +
            0.7 * Math.sin(13.5 * u - tt * 2.0 + ph * 1.9)) *
          (0.25 + u) *
          activity;
        const tip =
          smoothstep(0.45, 1, u) * 2.4 * coil * arm.coilRoom * arm.curlSign;
        theta +=
          arm.restTurn[j] * (1 - 0.3 * c * arm.coilRoom) +
          (wave + tip * arm.amp) * du * (1 - 0.5 * c);
      }
      segTheta[j] = theta;
      localX[j + 1] = localX[j] + len * Math.cos(theta);
      localY[j + 1] = localY[j] + len * Math.sin(theta);
    }

    // Apply the lagged body transform per node and compute node tangents.
    for (let j = 0; j < N; j++) {
      const bp = lagPose[j];
      const dx = localX[j] - HUB_X;
      const dy = localY[j] - HUB_Y;
      pose.x[j] = HUB_X + dx * bp.cos - dy * bp.sin + bp.tx;
      pose.y[j] = HUB_Y + dx * bp.sin + dy * bp.cos + bp.ty;
      const ta = segTheta[Math.max(0, j - 1)];
      const tb = segTheta[Math.min(N - 2, j)];
      let tx = Math.cos(ta) + Math.cos(tb);
      let ty = Math.sin(ta) + Math.sin(tb);
      const l = Math.hypot(tx, ty) || 1;
      tx /= l;
      ty /= l;
      pose.tx[j] = tx * bp.cos - ty * bp.sin;
      pose.ty[j] = tx * bp.sin + ty * bp.cos;
    }
  }
}
