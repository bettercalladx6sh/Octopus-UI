import {
  DENSITY_ALPHABET,
  DENSITY_CELL,
  DENSITY_COLS,
  DENSITY_ROWS,
  DENSITY_ROWS_DATA,
} from "@/app/components/ascii-octopus/octopusDensity";
import {
  ARM_NODES,
  ART_H,
  ART_W,
  HUB_X,
  HUB_Y,
  MANTLE_RADIUS,
  MANTLE_X,
  MANTLE_Y,
  bodyPose,
  createArmPoses,
  getArms,
  poseArms,
  stroke,
  type ArmPose,
  type BodyPose,
} from "@/app/components/ascii-octopus/octopusRig";

/** Width / height of the artwork, in art units. */
export const ART_WIDTH = ART_W;
export const ART_HEIGHT = ART_H;

/** Bone index used for the rigid body (mantle and hub). */
const BODY = -1;
/** Width of the soft blend between neighbouring bones, in SVG units. */
const SKIN_SIGMA = 18;
/** Distance from the hub (SVG units) treated as 1.0 for the intro reveal. */
const REACH = 520;
/** Spacing of the deformation lattice, in SVG units. */
const LATTICE = 10;
const LATTICE_MARGIN = 30;
/** Blur passes over the lattice motion (each widens the smoothing). */
const SMOOTH_PASSES = 4;
const LATTICE_X0 = -LATTICE_MARGIN;
const LATTICE_Y0 = -LATTICE_MARGIN;
const LATTICE_COLS = Math.ceil((ART_WIDTH + 2 * LATTICE_MARGIN) / LATTICE) + 1;
const LATTICE_ROWS = Math.ceil((ART_HEIGHT + 2 * LATTICE_MARGIN) / LATTICE) + 1;

/**
 * The four almond eyes, as in the reference artwork: an upper inner pair and
 * a lower outer pair, tilted down towards the middle. Centres are in art
 * units; `angle` is the tilt of the long axis (radians, y down).
 */
export const EYES: readonly { x: number; y: number; angle: number }[] = [
  { x: 273, y: 146, angle: 0.6 },
  { x: 259, y: 171, angle: 0.62 },
  { x: 368, y: 146, angle: -0.6 },
  { x: 383, y: 171, angle: -0.62 },
];
/** Half the length and half the height of one eye, in art units. */
export const EYE_HALF_LENGTH = 17;
export const EYE_HALF_HEIGHT = 6.5;

let field: Float32Array | null = null;

/** Decodes the packed density rows into a 0..1 float grid (once). */
function getField(): Float32Array {
  if (field) return field;
  const lookup = new Map<string, number>();
  for (let i = 0; i < DENSITY_ALPHABET.length; i++) {
    lookup.set(DENSITY_ALPHABET[i], i / (DENSITY_ALPHABET.length - 1));
  }
  field = new Float32Array(DENSITY_COLS * DENSITY_ROWS);
  for (let r = 0; r < DENSITY_ROWS; r++) {
    const row = DENSITY_ROWS_DATA[r];
    for (let c = 0; c < DENSITY_COLS; c++) {
      field[r * DENSITY_COLS + c] = lookup.get(row[c]) ?? 0;
    }
  }
  return field;
}

/** Bilinear sample of the density field at a point in SVG units. */
function sample(f: Float32Array, x: number, y: number): number {
  const gx = x / DENSITY_CELL - 0.5;
  const gy = y / DENSITY_CELL - 0.5;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  if (x0 < 0 || y0 < 0 || x0 >= DENSITY_COLS - 1 || y0 >= DENSITY_ROWS - 1)
    return 0;
  const tx = gx - x0;
  const ty = gy - y0;
  const i = y0 * DENSITY_COLS + x0;
  const a = f[i] + (f[i + 1] - f[i]) * tx;
  const b =
    f[i + DENSITY_COLS] + (f[i + DENSITY_COLS + 1] - f[i + DENSITY_COLS]) * tx;
  return a + (b - a) * ty;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Position and unit tangent at fractional node index f along a chain. */
function frameAt(
  px: ArrayLike<number>,
  py: ArrayLike<number>,
  tx: ArrayLike<number>,
  ty: ArrayLike<number>,
  f: number,
  out: number[],
): void {
  const i = Math.min(ARM_NODES - 2, Math.max(0, Math.floor(f)));
  const k = f - i;
  out[0] = px[i] + (px[i + 1] - px[i]) * k;
  out[1] = py[i] + (py[i + 1] - py[i]) * k;
  let ux = tx[i] + (tx[i + 1] - tx[i]) * k;
  let uy = ty[i] + (ty[i + 1] - ty[i]) * k;
  const l = Math.hypot(ux, uy) || 1;
  ux /= l;
  uy /= l;
  out[2] = ux;
  out[3] = uy;
}

/**
 * Skin binding for the deformation lattice. Each lattice node is bound to up
 * to two bones (the rigid body or an arm spine). For an arm, the node stores
 * its position along the spine (fractional node index) and its offset in the
 * spine's local frame, so it rides along as the arm bends and reproduces the
 * artwork exactly at rest.
 *
 * Motion is computed on this lattice, smoothed, and then interpolated to the
 * ink. Binding ink directly to spines tears the image wherever the nearest
 * spine point jumps (inside curls, between close arms); the smoothed lattice
 * guarantees the deformation is continuous, so the artwork bends but never
 * breaks apart.
 */
interface Binding {
  count: number;
  x: Float32Array;
  y: Float32Array;
  mantle: Float32Array;
  boneA: Int16Array;
  boneB: Int16Array;
  weightA: Float32Array;
  fA: Float32Array;
  aA: Float32Array;
  dA: Float32Array;
  fB: Float32Array;
  aB: Float32Array;
  dB: Float32Array;
}

let binding: Binding | null = null;

function getBinding(): Binding {
  if (binding) return binding;
  const arms = getArms();
  const count = LATTICE_COLS * LATTICE_ROWS;
  const b: Binding = {
    count,
    x: new Float32Array(count),
    y: new Float32Array(count),
    mantle: new Float32Array(count),
    boneA: new Int16Array(count),
    boneB: new Int16Array(count),
    weightA: new Float32Array(count),
    fA: new Float32Array(count),
    aA: new Float32Array(count),
    dA: new Float32Array(count),
    fB: new Float32Array(count),
    aB: new Float32Array(count),
    dB: new Float32Array(count),
  };
  const frame = [0, 0, 0, 0];
  const armDist = new Float32Array(arms.length);
  const armF = new Float32Array(arms.length);

  for (let n = 0; n < count; n++) {
    const x = LATTICE_X0 + (n % LATTICE_COLS) * LATTICE;
    const y = LATTICE_Y0 + Math.floor(n / LATTICE_COLS) * LATTICE;
    b.x[n] = x;
    b.y[n] = y;
    const md = Math.hypot(x - MANTLE_X, y - MANTLE_Y) / MANTLE_RADIUS;
    b.mantle[n] = 1 - smoothstep(0.6, 1.1, md);

    // Nearest point on each arm spine.
    for (let a = 0; a < arms.length; a++) {
      const arm = arms[a];
      if (
        x < arm.minX - 200 ||
        x > arm.maxX + 200 ||
        y < arm.minY - 200 ||
        y > arm.maxY + 200
      ) {
        armDist[a] = Infinity;
        continue;
      }
      let best = Infinity;
      let bestF = 0;
      for (let j = 0; j < ARM_NODES - 1; j++) {
        const x0 = arm.rx[j];
        const y0 = arm.ry[j];
        const sx = arm.rx[j + 1] - x0;
        const sy = arm.ry[j + 1] - y0;
        const l2 = sx * sx + sy * sy || 1;
        const k = Math.min(
          1,
          Math.max(0, ((x - x0) * sx + (y - y0) * sy) / l2),
        );
        const dx = x - (x0 + sx * k);
        const dy = y - (y0 + sy * k);
        const d2 = dx * dx + dy * dy;
        if (d2 < best) {
          best = d2;
          bestF = j + k;
        }
      }
      armDist[a] = Math.sqrt(best);
      armF[a] = bestF;
    }

    // The rigid body covers the mantle and the hub where the arms join.
    const bodyDist = Math.min(
      Math.max(
        0,
        Math.hypot(x - MANTLE_X, y - MANTLE_Y) - MANTLE_RADIUS * 0.85,
      ),
      Math.max(0, Math.hypot(x - HUB_X, y - HUB_Y) - 45),
    );

    // The two closest bones.
    let b1 = BODY;
    let d1 = bodyDist;
    let b2 = BODY;
    let d2 = Infinity;
    for (let a = 0; a < arms.length; a++) {
      const d = armDist[a];
      if (d < d1) {
        b2 = b1;
        d2 = d1;
        b1 = a;
        d1 = d;
      } else if (d < d2) {
        b2 = a;
        d2 = d;
      }
    }
    if (b2 === b1) d2 = Infinity;
    const w2 =
      d2 === Infinity
        ? 0
        : Math.exp(-(d2 * d2 - d1 * d1) / (2 * SKIN_SIGMA * SKIN_SIGMA));
    b.boneA[n] = b1;
    b.boneB[n] = d2 === Infinity ? b1 : b2;
    b.weightA[n] = 1 / (1 + w2);

    const bind = (
      bone: number,
      fArr: Float32Array,
      aArr: Float32Array,
      dArr: Float32Array,
    ) => {
      if (bone === BODY) return;
      const arm = arms[bone];
      const fi = armF[bone];
      frameAt(arm.rx, arm.ry, arm.rtx, arm.rty, fi, frame);
      const ox = x - frame[0];
      const oy = y - frame[1];
      fArr[n] = fi;
      aArr[n] = ox * frame[2] + oy * frame[3];
      dArr[n] = -ox * frame[3] + oy * frame[2];
    };
    bind(b.boneA[n], b.fA, b.aA, b.dA);
    bind(b.boneB[n], b.fB, b.aB, b.dB);
  }
  binding = b;
  return b;
}

/** The artwork as a cloud of ink points, resampled at a given step. */
interface Ink {
  count: number;
  x: Float32Array;
  y: Float32Array;
  ink: Float32Array;
  /** Normalised distance from the hub, for the reveal. */
  reach: Float32Array;
  /** Lattice cell (top-left node index) and position inside it. */
  cell: Int32Array;
  fx: Float32Array;
  fy: Float32Array;
}

const inkCache = new Map<number, Ink>();

function getInk(step: number): Ink {
  const cached = inkCache.get(step);
  if (cached) return cached;
  const f = getField();
  const xs: number[] = [];
  const ys: number[] = [];
  const inks: number[] = [];
  for (let y = step / 2; y < ART_HEIGHT; y += step) {
    for (let x = step / 2; x < ART_WIDTH; x += step) {
      const v = sample(f, x, y);
      if (v > 0.02) {
        xs.push(x);
        ys.push(y);
        inks.push(v);
      }
    }
  }
  const count = xs.length;
  const ink: Ink = {
    count,
    x: Float32Array.from(xs),
    y: Float32Array.from(ys),
    ink: Float32Array.from(inks),
    reach: new Float32Array(count),
    cell: new Int32Array(count),
    fx: new Float32Array(count),
    fy: new Float32Array(count),
  };
  for (let p = 0; p < count; p++) {
    ink.reach[p] = Math.hypot(xs[p] - HUB_X, ys[p] - HUB_Y) / REACH;
    const gx = (xs[p] - LATTICE_X0) / LATTICE;
    const gy = (ys[p] - LATTICE_Y0) / LATTICE;
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    ink.cell[p] = cy * LATTICE_COLS + cx;
    ink.fx[p] = gx - cx;
    ink.fy[p] = gy - cy;
  }
  inkCache.set(step, ink);
  return ink;
}

/** Separable [1 2 1] blur on a lattice-sized field, in place. */
function blurLattice(src: Float32Array, tmp: Float32Array): void {
  const W = LATTICE_COLS;
  const H = LATTICE_ROWS;
  for (let y = 0; y < H; y++) {
    const r = y * W;
    for (let x = 0; x < W; x++) {
      const l = src[r + (x > 0 ? x - 1 : x)];
      const rr = src[r + (x < W - 1 ? x + 1 : x)];
      tmp[r + x] = (l + 2 * src[r + x] + rr) * 0.25;
    }
  }
  for (let y = 0; y < H; y++) {
    const up = (y > 0 ? y - 1 : y) * W;
    const dn = (y < H - 1 ? y + 1 : y) * W;
    const r = y * W;
    for (let x = 0; x < W; x++) {
      src[r + x] = (tmp[up + x] + 2 * tmp[r + x] + tmp[dn + x]) * 0.25;
    }
  }
}

export interface GridSpec {
  cols: number;
  rows: number;
  /** SVG coordinates of the grid's top-left corner. */
  originX: number;
  originY: number;
  /** Size of one character cell in SVG units. */
  cellW: number;
  cellH: number;
}

export interface OctopusField {
  /**
   * Renders ink density into `out` (cols*rows) for time t (seconds).
   * `intro` (0..1) grows the octopus outward from its body.
   */
  evaluate(t: number, intro: number, out: Float32Array): void;
  /**
   * Where the eyes are after the last `evaluate`, so they ride the body as it
   * drifts and breathes. Writes x, y (art units), angle and scale per eye.
   */
  eyes(out: Float32Array): void;
}

/**
 * Builds the animated field for a character grid.
 *
 * Each frame: pose the rig, move the lattice with its bones, smooth the
 * lattice motion, carry every ink point along with it, and splat the ink into
 * the character grid. Ink is resampled a little finer than the grid so
 * bending never opens holes.
 */
export function createOctopusField(grid: GridSpec): OctopusField {
  const rawStep = Math.min(grid.cellW, grid.cellH) * 0.5;
  const step = Math.min(4, Math.max(3, Math.round(rawStep * 2) / 2));
  const lat = getBinding();
  const ink = getInk(step);
  const arms = getArms();
  const poses: ArmPose[] = createArmPoses(arms.length);
  const body: BodyPose = { tx: 0, ty: 0, cos: 1, sin: 0, angle: 0 };
  const frame = [0, 0, 0, 0];
  const placed = [0, 0];
  const dispX = new Float32Array(lat.count);
  const dispY = new Float32Array(lat.count);
  const tmp = new Float32Array(lat.count);
  // Expected splat weight per cell at rest, so density keeps its scale.
  const restCover = (grid.cellW * grid.cellH) / (step * step);
  const invW = 1 / grid.cellW;
  const invH = 1 / grid.cellH;
  const { cols, rows } = grid;
  // Splat coverage per cell. Ink is divided by max(coverage, rest coverage):
  // where flesh bunches up, ink averages instead of piling up, and where it
  // stretches it thins out naturally.
  const cover = new Float32Array(cols * rows);

  function placeBody(n: number, breath: number) {
    let x = lat.x[n];
    let y = lat.y[n];
    const m = lat.mantle[n];
    if (m > 0) {
      const s = 1 + breath * m;
      x = MANTLE_X + (x - MANTLE_X) * s;
      y = MANTLE_Y + (y - MANTLE_Y) * s;
    }
    const dx = x - HUB_X;
    const dy = y - HUB_Y;
    placed[0] = HUB_X + dx * body.cos - dy * body.sin + body.tx;
    placed[1] = HUB_Y + dx * body.sin + dy * body.cos + body.ty;
  }

  function placeOnBone(
    bone: number,
    n: number,
    fa: number,
    along: number,
    across: number,
    breath: number,
  ) {
    if (bone === BODY) {
      placeBody(n, breath);
      return;
    }
    const pose = poses[bone];
    frameAt(pose.x, pose.y, pose.tx, pose.ty, fa, frame);
    const ax = frame[0] + along * frame[2] - across * frame[3];
    const ay = frame[1] + along * frame[3] + across * frame[2];
    // Space far from the arm's centreline (webbing and haze between arms) is
    // only loosely attached: it follows the arm partway and the body partway,
    // so it stretches like soft tissue instead of swinging off.
    const loose = smoothstep(44, 95, Math.abs(across)) * 0.7;
    if (loose > 0) {
      placeBody(n, breath);
      placed[0] = ax + (placed[0] - ax) * loose;
      placed[1] = ay + (placed[1] - ay) * loose;
    } else {
      placed[0] = ax;
      placed[1] = ay;
    }
  }

  /** A rest point carried by the (smoothed) lattice motion, like the ink. */
  function carry(x: number, y: number, o: number[]) {
    const gx = (x - LATTICE_X0) / LATTICE;
    const gy = (y - LATTICE_Y0) / LATTICE;
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    const fx = gx - cx;
    const fy = gy - cy;
    const n = cy * LATTICE_COLS + cx;
    const W = LATTICE_COLS;
    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;
    o[0] =
      x + dispX[n] * w00 + dispX[n + 1] * w10 + dispX[n + W] * w01 + dispX[n + W + 1] * w11;
    o[1] =
      y + dispY[n] * w00 + dispY[n + 1] * w10 + dispY[n + W] * w01 + dispY[n + W + 1] * w11;
  }
  const p0 = [0, 0];
  const p1 = [0, 0];

  return {
    eyes(out) {
      for (let i = 0; i < EYES.length; i++) {
        const e = EYES[i];
        carry(e.x, e.y, p0);
        carry(e.x + Math.cos(e.angle) * 10, e.y + Math.sin(e.angle) * 10, p1);
        out[i * 4] = p0[0];
        out[i * 4 + 1] = p0[1];
        out[i * 4 + 2] = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
        out[i * 4 + 3] = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 10;
      }
    },

    evaluate(t, intro, out) {
      out.fill(0);
      cover.fill(0);
      poseArms(t, poses);
      bodyPose(t, body);
      const c = stroke(t);
      // Slow breathing, and a strong squeeze of the mantle on each stroke.
      const breath =
        0.025 * Math.sin(t * 1.0) + 0.008 * Math.sin(t * 2.2 + 0.7) - 0.08 * c;

      // 1. Move the lattice with its bones.
      for (let n = 0; n < lat.count; n++) {
        const wA = lat.weightA[n];
        placeOnBone(lat.boneA[n], n, lat.fA[n], lat.aA[n], lat.dA[n], breath);
        let x = placed[0];
        let y = placed[1];
        if (wA < 0.999) {
          placeOnBone(lat.boneB[n], n, lat.fB[n], lat.aB[n], lat.dB[n], breath);
          x = x * wA + placed[0] * (1 - wA);
          y = y * wA + placed[1] * (1 - wA);
        }
        dispX[n] = x - lat.x[n];
        dispY[n] = y - lat.y[n];
      }

      // 2. Smooth the motion so it is continuous everywhere.
      for (let k = 0; k < SMOOTH_PASSES; k++) {
        blurLattice(dispX, tmp);
        blurLattice(dispY, tmp);
      }

      // 3. Carry the ink along and splat it into the character grid.
      const front = intro >= 1 ? Infinity : (1 - Math.pow(1 - intro, 3)) * 1.6;
      const W = LATTICE_COLS;
      for (let p = 0; p < ink.count; p++) {
        let v = ink.ink[p];
        if (front !== Infinity) {
          v *= Math.min(1, Math.max(0, (front - ink.reach[p]) * 2.5));
          if (v <= 0) continue;
        }
        const n = ink.cell[p];
        const fx = ink.fx[p];
        const fy = ink.fy[p];
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;
        const sx = ink.x[p];
        const sy = ink.y[p];
        const x =
          sx +
          dispX[n] * w00 +
          dispX[n + 1] * w10 +
          dispX[n + W] * w01 +
          dispX[n + W + 1] * w11;
        const y =
          sy +
          dispY[n] * w00 +
          dispY[n + 1] * w10 +
          dispY[n + W] * w01 +
          dispY[n + W + 1] * w11;

        // Skin texture that drifts with the flesh, not the screen.
        v *=
          0.92 +
          0.1 * Math.sin(sx * 0.045 + t * 0.6) * Math.sin(sy * 0.05 - t * 0.45);

        const gx = (x - grid.originX) * invW - 0.5;
        const gy = (y - grid.originY) * invH - 0.5;
        const cx = Math.floor(gx);
        const cy = Math.floor(gy);
        if (cx < -1 || cy < -1 || cx >= cols || cy >= rows) continue;
        const ax = gx - cx;
        const ay = gy - cy;
        const row0 = cy * cols;
        const row1 = row0 + cols;
        const s00 = (1 - ax) * (1 - ay);
        const s10 = ax * (1 - ay);
        const s01 = (1 - ax) * ay;
        const s11 = ax * ay;
        if (cy >= 0) {
          if (cx >= 0) {
            out[row0 + cx] += v * s00;
            cover[row0 + cx] += s00;
          }
          if (cx + 1 < cols) {
            out[row0 + cx + 1] += v * s10;
            cover[row0 + cx + 1] += s10;
          }
        }
        if (cy + 1 < rows) {
          if (cx >= 0) {
            out[row1 + cx] += v * s01;
            cover[row1 + cx] += s01;
          }
          if (cx + 1 < cols) {
            out[row1 + cx + 1] += v * s11;
            cover[row1 + cx + 1] += s11;
          }
        }
      }

      for (let i = 0; i < out.length; i++) {
        const w = cover[i];
        if (w > 0) out[i] /= w > restCover ? w : restCover;
      }
    },
  };
}
