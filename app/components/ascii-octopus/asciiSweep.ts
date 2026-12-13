/**
 * ASCII sweep: a ragged ring of tiny 5x5 bitmap glyphs that grows outward
 * from the octopus's body to the edges and leaves the finished octopus
 * behind it.
 *
 * This is a Canvas 2D port of the sweep look (band, feather, turbulent row
 * edge, glowing trail, flicker, row tearing), drawn natively in the octopus
 * canvas. It needs no WebGL and no DOM snapshot, so the octopus keeps
 * animating underneath while the band passes over it.
 *
 * Coordinates are CSS pixels; the renderer applies devicePixelRatio.
 */

export interface SweepSettings {
  /** Seconds the band takes to cross the artwork. */
  duration: number;
  /** Band width as a fraction of the travel (0..1). */
  band: number;
  /** Feather of the band's leading edge, as a fraction of the band. */
  softness: number;
  /** How ragged the edge is, row by row. */
  turbulence: number;
  /** Length of the glowing trail behind the band, as a fraction of it. */
  trail: number;
  /**
   * How much of a character cell each 5x5 glyph fills (0..1). The sweep
   * uses the octopus's own character grid, so 1 is exactly one character.
   */
  fill: number;
  /** Colour of the sweeping characters. */
  ink: string;
  /** Glow around the characters (0..1). */
  glow: number;
  /** How much characters flicker as the band passes (0..1). */
  flicker: number;
  /** Share of covered cells that light up (0..1). */
  density: number;
  /** Horizontal tearing of glyph rows inside the band (CSS px). */
  displace: number;
  /** Contrast applied before picking a glyph. */
  contrast: number;
  /** How far the octopus dims under the band during the intro (0..1). */
  fade: number;
  /** How far it dims under the band on the repeating passes (0..1). */
  overlayFade: number;
}

export const SWEEP_DEFAULTS: SweepSettings = {
  duration: 1.8,
  band: 0.28,
  softness: 0.45,
  turbulence: 0.5,
  trail: 0.75,
  fill: 0.85,
  ink: "#dff6ff",
  glow: 0.8,
  flicker: 0.35,
  density: 0.9,
  displace: 7,
  contrast: 1.2,
  fade: 0.75,
  overlayFade: 0.45,
};

/** Dark-to-bright ramp of packed 5x5 bitmaps (bit 0 = bottom-right). */
const GLYPHS = [
  0, 128, 131200, 14336, 459200, 469440, 4357252, 18157905, 11512810, 15724526,
];

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

function smoothstep(a: number, b: number, t: number): number {
  const x = t <= a ? 0 : t >= b ? 1 : (t - a) / (b - a);
  return x * x * (3 - 2 * x);
}

/** Ease-in-out cubic: the ring gathers speed gently and lands softly. */
function ease(t: number): number {
  const x = Math.min(Math.max(t, 0), 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export interface AsciiSweep {
  /**
   * Recomputes the sweep grid. The ring grows from (originX, originY) and
   * reaches the artwork's edges (box, CSS px) at the same time on all sides.
   */
  layout(
    width: number,
    height: number,
    dpr: number,
    originX: number,
    originY: number,
    box: { x: number; y: number; w: number; h: number },
    cellW: number,
    cellH: number,
  ): void;
  /**
   * Advances the sweep to `elapsed` seconds since it started. Returns false
   * once it has completely finished.
   *
   * `revealing` (the intro) hides the octopus ahead of the ring and builds it
   * up behind it. Otherwise the ring is a pure overlay: the octopus stays
   * fully drawn and the glyphs just wash over it.
   */
  update(elapsed: number, revealing?: boolean): boolean;
  /**
   * How visible the octopus is at a point (0..1): hidden ahead of the band,
   * dimmed under it, fully shown once the band has passed.
   */
  reveal(x: number, y: number): number;
  /**
   * Draws the glyph band. `sample(x, y)` returns the octopus density there.
   */
  draw(ctx: CanvasRenderingContext2D, sample: (x: number, y: number) => number, time: number): void;
}

export function createAsciiSweep(settings: Partial<SweepSettings> = {}): AsciiSweep {
  const s: SweepSettings = { ...SWEEP_DEFAULTS, ...settings };
  const band = Math.max(s.band, 0.02);
  const feather = Math.max(s.softness * band, 1e-4);
  const travel = 1 + band * (1 + s.trail) + s.turbulence * band;

  let dpr = 1;
  /** Sweep cells match the ASCII character cells (CSS px). */
  let cw = 6;
  let ch = 7;
  let cols = 0;
  let rows = 0;
  /** Each cell's position along the sweep, including its ragged jitter. */
  let axis = new Float32Array(0);
  /** Per-frame: how far the band has swapped in the octopus. */
  let swap = new Float32Array(0);
  /** Per-frame: strength of the glyph band. */
  let ascii = new Float32Array(0);
  let head = 0;
  let active = false;
  let revealing = true;

  // Glyph atlas: one slot per glyph, with a soft glow baked in.
  const atlas = document.createElement("canvas");
  const actx = atlas.getContext("2d")!;
  let slotW = 0;
  let slotH = 0;
  let pad = 0;

  function buildAtlas() {
    // Whole device pixels per glyph pixel keeps the tiny bitmaps crisp.
    const px = Math.max(1, Math.floor((Math.min(cw, ch) * dpr * s.fill) / 5));
    const size = px * 5;
    pad = Math.ceil(3 * dpr);
    slotW = Math.ceil(cw * dpr) + 2 * pad;
    slotH = Math.ceil(ch * dpr) + 2 * pad;
    atlas.width = slotW * GLYPHS.length;
    atlas.height = slotH;
    actx.clearRect(0, 0, atlas.width, atlas.height);
    actx.fillStyle = s.ink;
    for (let g = 0; g < GLYPHS.length; g++) {
      const bits = GLYPHS[g];
      const ox = g * slotW + Math.floor((slotW - size) / 2);
      const oy = Math.floor((slotH - size) / 2);
      // Two passes: a blurred halo, then the crisp pixels on top.
      for (let pass = 0; pass < 2; pass++) {
        actx.shadowColor = pass === 0 ? s.ink : "transparent";
        actx.shadowBlur = pass === 0 ? 3 * dpr * s.glow : 0;
        actx.globalAlpha = pass === 0 ? 0.5 * s.glow : 1;
        for (let yy = 0; yy < 5; yy++) {
          for (let xx = 0; xx < 5; xx++) {
            // Bitmaps count rows from the bottom.
            if ((bits >> (4 - xx + 5 * (4 - yy))) & 1) {
              actx.fillRect(ox + xx * px, oy + yy * px, px, px);
            }
          }
        }
      }
    }
    actx.shadowColor = "transparent";
    actx.shadowBlur = 0;
    actx.globalAlpha = 1;
  }

  function cellIndex(x: number, y: number): number {
    const c = Math.min(cols - 1, Math.max(0, Math.floor(x / cw)));
    const r = Math.min(rows - 1, Math.max(0, Math.floor(y / ch)));
    return r * cols + c;
  }

  return {
    layout(width, height, nextDpr, originX, originY, box, cellW, cellH) {
      dpr = nextDpr;
      cw = cellW;
      ch = cellH;
      cols = Math.ceil(width / cw);
      rows = Math.ceil(height / ch);
      axis = new Float32Array(cols * rows);
      swap = new Float32Array(cols * rows);
      ascii = new Float32Array(cols * rows);
      // Elliptical distance, scaled so the ring meets every edge together.
      const rx = Math.max(originX - box.x, box.x + box.w - originX, 1);
      const ry = Math.max(originY - box.y, box.y + box.h - originY, 1);
      for (let r = 0; r < rows; r++) {
        // Groups of rows share a seed, so the edge tears in chunky strips.
        const rowSeed = hash2(Math.floor(r / 3), 19.7) - 0.5;
        for (let c = 0; c < cols; c++) {
          const cellSeed = hash2(c * 0.37 + 3.1, r * 0.37 + 3.1) - 0.5;
          const jitter = (rowSeed * 0.8 + cellSeed * 0.4) * s.turbulence * band;
          const dx = ((c + 0.5) * cw - originX) / rx;
          const dy = ((r + 0.5) * ch - originY) / ry;
          axis[r * cols + c] = Math.hypot(dx, dy) / 1.15 + jitter;
        }
      }
      buildAtlas();
    },

    update(elapsed, reveal = true) {
      revealing = reveal;
      if (elapsed < 0) {
        active = true;
        head = -1;
        swap.fill(0);
        ascii.fill(0);
        return true;
      }
      const linear = elapsed / s.duration;
      if (linear >= 1) {
        active = false;
        return false;
      }
      active = true;
      head = ease(linear) * travel;
      for (let i = 0; i < axis.length; i++) {
        const behind = head - axis[i];
        swap[i] = smoothstep(band * 0.3, band * 0.62, behind);
        const enter = smoothstep(0, feather, behind);
        const leave = 1 - smoothstep(band, band + Math.max(s.trail, 0.001) * band, behind);
        ascii[i] = enter * leave;
      }
      return true;
    },

    reveal(x, y) {
      if (!active) return 1;
      const i = cellIndex(x, y);
      // Overlay passes only soften the octopus under the glyphs a little.
      if (!revealing) return 1 - s.overlayFade * ascii[i];
      return swap[i] * (1 - s.fade * ascii[i]);
    },

    draw(ctx, sample, time) {
      if (!active || head < 0) return;
      const tearTick = Math.floor(time * 12);
      const flickTick = Math.floor(time * 18);
      const churnTick = Math.floor(time * 15);
      const sliceH = ch * 3;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "lighter";
      for (let r = 0; r < rows; r++) {
        const cy = (r + 0.5) * ch;
        // Row tearing: some slices jump sideways, re-rolled 12x a second.
        const slice = Math.floor(cy / sliceH);
        const tearOn = hash2(slice, tearTick) >= 0.45;
        const tear = tearOn ? hash2(slice * 1.7, tearTick * 0.31) - 0.5 : 0;
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          const a = ascii[i];
          if (a < 0.002) continue;
          const cx = (c + 0.5) * cw;
          const v = sample(cx, cy);
          let present = smoothstep(0.05, 0.12, v);
          if (present <= 0) continue;
          if (hash2(c + 11.3, r + 11.3) > s.density) continue;
          if (hash3(c, r, flickTick) < 0.4) present *= 1 - s.flicker;

          // Denser octopus -> heavier glyph, with a little live churn.
          const t = Math.min(1, Math.max(0, (v - 0.1) / 0.6));
          const amount = Math.min(1, Math.max(0, (t - 0.5) * s.contrast + 0.5));
          const churn = hash3(c, r, churnTick) - 0.5;
          const picked = Math.min(1, Math.max(0, amount + churn * 0.25));
          const g = Math.max(1, Math.min(GLYPHS.length - 1, Math.floor(picked * GLYPHS.length)));

          const level = 0.72 + 0.28 * hash2(c * 0.91 + 7.7, r * 0.91 + 7.7);
          ctx.globalAlpha = Math.min(1, a * present * level);
          const shift = tear * 2 * s.displace * a;
          const x = Math.round((c * cw + shift) * dpr) - pad;
          const y = Math.round(r * ch * dpr) - pad;
          ctx.drawImage(atlas, g * slotW, 0, slotW, slotH, x, y, slotW, slotH);
        }
      }
      ctx.restore();
    },
  };
}
