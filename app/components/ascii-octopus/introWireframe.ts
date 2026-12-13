/**
 * Blueprint-style entry animation drawn over the ASCII canvas.
 *
 * Sequence (seconds from first frame):
 *  0.00 – 0.55  a faint dot grid spreads out from the octopus's body
 *  0.15 – 1.25  bright probe dots travel along the grid lines to the outline
 *  0.35 – 1.25  a dotted measuring box grows from the body to the full
 *               artwork, with live "W × H  t=…s" and coordinate read-outs
 *  0.85 – 2.65  an ASCII glyph ring grows from the body and reveals the octopus
 *               (see asciiSweep.ts)
 *  1.90 – 2.80  the blueprint fades away, leaving only the octopus
 */
export const INTRO_TIMING = {
  gridIn: [0, 0.55],
  probes: [0.15, 1.25],
  box: [0.35, 1.25],
  octopusStart: 0.95,
  octopusDuration: 1.75,
  fadeOut: [1.9, 2.8],
  total: 2.8,
} as const;

export interface IntroLayout {
  /** CSS pixel size of the canvas. */
  width: number;
  height: number;
  dpr: number;
  cellW: number;
  cellH: number;
  /** Final measuring box (CSS px). */
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  /** Where the box grows from: the octopus's body (CSS px). */
  originX: number;
  originY: number;
  fontFamily: string;
}

const PROBE_COUNT = 24;
const GRID_EVERY_COL = 3;
const GRID_EVERY_ROW = 2;

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function progress(t: number, [a, b]: readonly [number, number]): number {
  return clamp01((t - a) / (b - a));
}

const easeOutQuart = (x: number) => 1 - Math.pow(1 - x, 4);
const easeInOutCubic = (x: number) =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

/** Deterministic hash → 0..1, so the layout is stable between frames. */
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Point at parameter s (0..1) around a rounded rectangle's perimeter. */
function perimeterPoint(
  x: number,
  y: number,
  w: number,
  h: number,
  s: number,
  out: number[],
): void {
  const per = 2 * (w + h);
  let d = (((s % 1) + 1) % 1) * per;
  if (d < w) {
    out[0] = x + d;
    out[1] = y;
    return;
  }
  d -= w;
  if (d < h) {
    out[0] = x + w;
    out[1] = y + d;
    return;
  }
  d -= h;
  if (d < w) {
    out[0] = x + w - d;
    out[1] = y + h;
    return;
  }
  d -= w;
  out[0] = x;
  out[1] = y + h - d;
}

/** Dotted rounded rectangle: evenly spaced dots, like a dashed wireframe. */
function dottedRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  spacing: number,
  size: number,
): void {
  // Dots are laid out from the centre of each side at a fixed pitch, so as
  // the box grows they slide with it and new dots appear at the ends. They
  // are never redistributed, which is what made the outline shimmer.
  r = Math.min(r, w / 2, h / 2);
  const half = size / 2;
  const dot = (px: number, py: number) =>
    ctx.fillRect(px - half, py - half, size, size);
  const side = (len: number, place: (d: number) => void) => {
    const reach = len / 2 - r;
    if (reach < 0) return;
    place(0);
    for (let d = spacing; d <= reach; d += spacing) {
      place(d);
      place(-d);
    }
  };
  const cx = x + w / 2;
  const cy = y + h / 2;
  side(w, (d) => dot(cx + d, y));
  side(w, (d) => dot(cx + d, y + h));
  side(h, (d) => dot(x, cy + d));
  side(h, (d) => dot(x + w, cy + d));
  // Corners: a fixed number of dots per arc.
  const arcDots = Math.max(1, Math.round((Math.PI / 2) * r / spacing) - 1);
  const corners: [number, number, number][] = [
    [x + w - r, y + r, -Math.PI / 2],
    [x + w - r, y + h - r, 0],
    [x + r, y + h - r, Math.PI / 2],
    [x + r, y + r, Math.PI],
  ];
  for (const [ox, oy, a0] of corners) {
    for (let i = 1; i <= arcDots; i++) {
      const a = a0 + (i / (arcDots + 1)) * (Math.PI / 2);
      dot(ox + Math.cos(a) * r, oy + Math.sin(a) * r);
    }
  }
}

/**
 * Draws the blueprint layer for time t. Returns false once the intro has
 * fully finished, so the caller can stop calling it.
 */
export function drawIntroWireframe(
  ctx: CanvasRenderingContext2D,
  L: IntroLayout,
  t: number,
): boolean {
  if (t >= INTRO_TIMING.total) return false;
  const fade = 1 - easeInOutCubic(progress(t, INTRO_TIMING.fadeOut));
  if (fade <= 0) return true;

  ctx.save();
  ctx.scale(L.dpr, L.dpr);
  ctx.fillStyle = "#ffffff";
  const labelPx = Math.max(9, Math.min(11, L.width / 110));
  ctx.font = `${labelPx}px ${L.fontFamily}`;

  // Final box and the box at this instant (grows from the body).
  const boxK = easeOutQuart(progress(t, INTRO_TIMING.box));
  const startW = L.boxW * 0.08;
  const startH = L.boxH * 0.1;
  const cw = startW + (L.boxW - startW) * boxK;
  const chh = startH + (L.boxH - startH) * boxK;
  const finalCX = L.boxX + L.boxW / 2;
  const finalCY = L.boxY + L.boxH / 2;
  const ccx = L.originX + (finalCX - L.originX) * boxK;
  const ccy = L.originY + (finalCY - L.originY) * boxK;
  const bx = ccx - cw / 2;
  const by = ccy - chh / 2;

  // 1. Dot grid, aligned to the character grid, spreading out from the body.
  const gridK = easeOutQuart(progress(t, INTRO_TIMING.gridIn));
  const gx = L.cellW * GRID_EVERY_COL;
  const gy = L.cellH * GRID_EVERY_ROW;
  const padX = L.boxW * 0.12;
  const padY = L.boxH * 0.18;
  const x0 = Math.floor((L.boxX - padX) / gx) * gx;
  const y0 = Math.floor((L.boxY - padY) / gy) * gy;
  const x1 = L.boxX + L.boxW + padX;
  const y1 = L.boxY + L.boxH + padY;
  const maxR = Math.hypot(L.boxW / 2 + padX, L.boxH / 2 + padY);
  const revealR = maxR * 1.15 * gridK;
  const dot = 1.3;
  for (let y = y0, row = 0; y <= y1; y += gy, row++) {
    for (let x = x0, col = 0; x <= x1; x += gx, col++) {
      const px = x + L.cellW / 2;
      const py = y + L.cellH / 2;
      const d = Math.hypot(px - L.originX, py - L.originY);
      const appear = clamp01((revealR - d) / 60);
      if (appear <= 0) continue;
      // Soft vignette so the grid has no hard edge.
      const ex = Math.min(px - (L.boxX - padX), x1 - px) / padX;
      const ey = Math.min(py - (L.boxY - padY), y1 - py) / padY;
      const vignette = clamp01(Math.min(ex, ey));
      let a = 0.22 * appear * vignette;
      // A few dots twinkle while the blueprint is being "measured".
      const h = hash(row * 1009 + col);
      if (h > 0.93) {
        // Slow, eased pulse rather than a fast flicker.
        const s = Math.max(0, Math.sin(t * 3.6 + h * 40));
        const tw = s * s;
        a += 0.45 * tw * appear * (1 - progress(t, [1.0, 1.6]));
      }
      if (a <= 0.004) continue;
      ctx.globalAlpha = a * fade;
      ctx.fillRect(px - dot / 2, py - dot / 2, dot, dot);
    }
  }

  // 2. Dotted measuring box with corner marks.
  const boxAlpha = clamp01(boxK * 4) * fade;
  if (boxAlpha > 0) {
    ctx.globalAlpha = 0.5 * boxAlpha;
    dottedRoundRect(ctx, bx, by, cw, chh, 12, 5, 1.4);
    ctx.globalAlpha = 0.85 * boxAlpha;
    const m = 7;
    for (const [cx, cy, sx, sy] of [
      [bx, by, 1, 1],
      [bx + cw, by, -1, 1],
      [bx, by + chh, 1, -1],
      [bx + cw, by + chh, -1, -1],
    ]) {
      ctx.fillRect(cx - 0.75, cy - 0.75, sx * m, 1.5);
      ctx.fillRect(cx - 0.75, cy - 0.75, 1.5, sy * m);
    }

    // Live read-out: size and elapsed time, like a design tool measuring.
    ctx.textBaseline = "bottom";
    ctx.globalAlpha = 0.55 * boxAlpha;
    const tBox = Math.max(0, t - INTRO_TIMING.box[0]);
    ctx.fillText(
      `${Math.round(cw)} × ${Math.round(chh)}  t=${tBox.toFixed(2)}s`,
      bx + 2,
      by - 6,
    );
  }

  // 3. Probes: bright dots that run along grid lines to points on the box.
  const probeK = progress(t, INTRO_TIMING.probes);
  if (probeK > 0) {
    const pt = [0, 0];
    let leadX = 0;
    let leadY = 0;
    let lead = -1;
    for (let i = 0; i < PROBE_COUNT; i++) {
      const h1 = hash(i * 17.3 + 1);
      const h2 = hash(i * 31.7 + 2);
      const start = h1 * 0.45;
      const k = clamp01((probeK - start) / 0.5);
      if (k <= 0) continue;
      // Start on a grid intersection near the body; end on the box outline.
      const sx = Math.round((L.originX + (h1 - 0.5) * L.boxW * 0.5) / gx) * gx + L.cellW / 2;
      const sy = Math.round((L.originY + (h2 - 0.5) * L.boxH * 0.5) / gy) * gy + L.cellH / 2;
      perimeterPoint(bx, by, cw, chh, i / PROBE_COUNT + h2 * 0.02, pt);
      // Travel horizontally first, then vertically — along the grid lines.
      const e = easeInOutCubic(k);
      const kx = clamp01(e * 2);
      const ky = clamp01(e * 2 - 1);
      const px = sx + (pt[0] - sx) * kx;
      const py = sy + (pt[1] - sy) * ky;
      const settled = k >= 1 ? 0.55 : 1;
      ctx.globalAlpha = 0.9 * settled * fade;
      const s = k >= 1 ? 1.8 : 2.4;
      ctx.fillRect(px - s / 2, py - s / 2, s, s);
      if (k < 1 && i > lead) {
        lead = i;
        leadX = px;
        leadY = py;
      }
    }
    // Coordinate tag on the probe currently in flight.
    if (lead >= 0) {
      ctx.globalAlpha = 0.45 * fade;
      ctx.textBaseline = "top";
      ctx.fillText(`${Math.round(leadX)},${Math.round(leadY)}`, leadX + 6, leadY + 4);
    }
  }

  ctx.restore();
  return true;
}
