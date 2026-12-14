import {
  ART_HEIGHT,
  ART_WIDTH,
  EYES,
  EYE_HALF_HEIGHT,
  EYE_HALF_LENGTH,
  createOctopusField,
  type OctopusField,
} from "@/app/components/ascii-octopus/octopusField";
import { HUB_X, HUB_Y } from "@/app/components/ascii-octopus/octopusRig";
import {
  INTRO_TIMING,
  drawIntroWireframe,
  type IntroLayout,
} from "@/app/components/ascii-octopus/introWireframe";
import { createAsciiSweep } from "@/app/components/ascii-octopus/asciiSweep";

/** Light-to-dense character ramp. Index 0 (space) is never drawn. */
const RAMP = " .,:;-=+*o#%&@";
/** Densities below this are left black. */
const THRESHOLD = 0.1;
const GAMMA = 0.85;
const LINE_HEIGHT = 1.12;
/** How quickly each cell follows the field (1/s). Softens glyph changes. */
const SMOOTHING = 12;
/**
 * Opacity steps baked into the glyph atlas. Cells crossfade between adjacent
 * glyphs (and fade in/out at the silhouette) using these, so a character
 * never pops on, off, or into the next symbol in a single frame.
 */
const ALPHA_STEPS = 10;
/** Densest glyphs from this level up get a faint glow baked into the atlas. */
const GLOW_FROM = 9;
/** When the ASCII sweep starts revealing the octopus (s into the intro). */
const SWEEP_START = INTRO_TIMING.octopusStart - 0.1;
/**
 * After the intro, the glyph ring washes over the octopus again every this
 * many seconds. These passes are overlay only: the octopus is never hidden
 * or re-revealed.
 */
const SWEEP_INTERVAL = 9;
/** Faint eye glow colour: the site's cyan accent. */
const EYE_GLOW = "124, 212, 255";
/** Strength of that glow (0..1). Kept low so the eyes look lit, not neon. */
const EYE_GLOW_LEVEL = 0.35;
/**
 * Opacity of the painted eye layer under the glyphs (0..1). The glyphs on
 * top carry most of the eye, so this only adds shape and wetness.
 */
const EYE_OPACITY = 0.45;
/** How strongly the eyes are written into the glyph field (0..1). */
const EYE_IMPRINT = 0.9;
/** How long one blink takes (s), and the gap between blinks (s). */
const BLINK_TIME = 0.2;
const BLINK_GAP_MIN = 3.5;
const BLINK_GAP_RANGE = 4;

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export interface AsciiRendererOptions {
  color?: string;
  background?: string;
  fontFamily?: string;
  reducedMotion?: boolean;
}

export interface AsciiRenderer {
  resize(width: number, height: number): void;
  setRunning(running: boolean): void;
  setFontFamily(fontFamily: string): void;
  destroy(): void;
}

/**
 * Draws the animated octopus into a canvas as a grid of monospace glyphs.
 *
 * Glyphs are pre-rendered once into an atlas and blitted per cell, which keeps
 * a full-screen grid (~15k cells) to a few ms per frame. Everything happens
 * outside React; the component only owns the canvas element.
 */
export function createAsciiRenderer(
  canvas: HTMLCanvasElement,
  opts: AsciiRendererOptions = {},
): AsciiRenderer {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("2D canvas not supported");

  const color = opts.color ?? "#ffffff";
  const background = opts.background ?? "#000000";
  let fontFamily = opts.fontFamily ?? "ui-monospace, monospace";
  // Reduced motion keeps the octopus gently alive (at a quarter speed it read
  // as frozen on phones), but skips the intro and the glyph sweeps.
  const timeScale = opts.reducedMotion ? 0.5 : 1;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let fontPx = 12;
  let cellW = 7;
  let cellH = 13;
  let cols = 0;
  let rows = 0;
  let field: OctopusField | null = null;
  let target = new Float32Array(0);
  let shown = new Float32Array(0);
  /** `shown` with the eyes written into it, which is what gets drawn. */
  let drawn = new Float32Array(0);
  let primed = false;
  /** Artwork placement in CSS px, for drawing the eyes. */
  let artX = 0;
  let artY = 0;
  let artScale = 1;
  const eyePoses = new Float32Array(EYES.length * 4);
  let nextBlink = 2 + Math.random() * 3;
  let blinkStart = -1;
  /** Where the pupils look (-1..1 of their travel), and where they head. */
  let gazeX = 0;
  let gazeY = 0;
  let gazeToX = 0;
  let gazeToY = 0;
  let nextSaccade = 1.5;
  let lastEyeTime = 0;

  const atlas = document.createElement("canvas");
  const actx = atlas.getContext("2d")!;
  let slotW = 0;
  let slotH = 0;
  /** Transparent margin around each atlas slot, so glows are not clipped. */
  let pad = 0;

  let raf = 0;
  let running = false;
  let animTime = Math.random() * 100; // start mid-motion
  // Reduced motion skips the blueprint intro entirely.
  let introTime = opts.reducedMotion ? INTRO_TIMING.total : 0;
  let intro: IntroLayout | null = null;
  let lastNow = 0;
  // The octopus is revealed by an ASCII glyph band sweeping across it.
  const sweep = createAsciiSweep();
  let sweepDone = !!opts.reducedMotion;
  /** Clock time (s) of the next overlay pass, and of the one running. */
  let nextPass = Infinity;
  let passStart = -1;

  /**
   * White glyphs, one column per density level and one row per opacity step.
   * Sparse glyphs are also dimmer, so arm edges recede and the dense body
   * reads as closer: depth from texture alone, with no colour. The densest
   * glyphs carry a soft glow, baked in once so it costs nothing per frame.
   */
  function buildAtlas() {
    pad = Math.ceil(3 * dpr);
    slotW = Math.ceil(cellW * dpr) + 2 * pad;
    slotH = Math.ceil(cellH * dpr) + 2 * pad;
    atlas.width = slotW * RAMP.length;
    atlas.height = slotH * ALPHA_STEPS;
    actx.clearRect(0, 0, atlas.width, atlas.height);
    actx.font = `${fontPx * dpr}px ${fontFamily}`;
    actx.textAlign = "center";
    actx.textBaseline = "middle";
    actx.fillStyle = color;
    const levels = RAMP.length - 1;
    for (let k = 0; k < ALPHA_STEPS; k++) {
      const stepAlpha = (k + 1) / ALPHA_STEPS;
      for (let i = 1; i < RAMP.length; i++) {
        const glow = i >= GLOW_FROM;
        actx.shadowColor = glow ? `rgba(255,255,255,${0.32 * stepAlpha})` : "transparent";
        actx.shadowBlur = glow ? 5 * dpr : 0;
        actx.globalAlpha = (0.38 + 0.62 * Math.pow(i / levels, 0.7)) * stepAlpha;
        actx.fillText(RAMP[i], i * slotW + slotW / 2, k * slotH + slotH / 2);
      }
    }
    actx.shadowColor = "transparent";
    actx.shadowBlur = 0;
    actx.globalAlpha = 1;
  }

  /** Blits glyph level g at opacity a (0..1) into the cell at (x, y). */
  function blit(g: number, a: number, x: number, y: number) {
    const k = Math.round(a * ALPHA_STEPS) - 1;
    if (k < 0) return;
    if (g >= GLOW_FROM) {
      // Full slot, so the glow halo is not clipped.
      ctx!.drawImage(atlas, g * slotW, k * slotH, slotW, slotH, x, y, slotW, slotH);
    } else {
      // Plain glyphs only need the cell itself: ~2.5x fewer pixels per blit.
      const iw = slotW - 2 * pad;
      const ih = slotH - 2 * pad;
      ctx!.drawImage(atlas, g * slotW + pad, k * slotH + pad, iw, ih, x + pad, y + pad, iw, ih);
    }
  }

  function layout() {
    if (width === 0 || height === 0) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    // Font scales with the canvas so the octopus keeps a dense, even grain.
    fontPx = Math.max(5.5, Math.min(7, width / 100));
    ctx!.font = `${fontPx}px ${fontFamily}`;
    cellW = ctx!.measureText("M").width || fontPx * 0.6;
    cellH = fontPx * LINE_HEIGHT;
    cols = Math.ceil(width / cellW);
    rows = Math.ceil(height / cellH);

    // Fit the artwork whole, with a margin on every side. The canvas is a
    // square that bleeds past its layout box, so this margin is where the
    // arms swing and the intro's measuring box and grid are drawn.
    const aspect = ART_WIDTH / ART_HEIGHT;
    const artW = Math.min(width * 0.74, height * 0.74 * aspect);
    artScale = artW / ART_WIDTH;
    const artH = ART_HEIGHT * artScale;
    artX = width / 2 - (ART_WIDTH / 2) * artScale;
    artY = (height - artH) / 2;

    field = createOctopusField({
      cols,
      rows,
      originX: -artX / artScale,
      originY: -artY / artScale,
      cellW: cellW / artScale,
      cellH: cellH / artScale,
    });
    // Breathing room between the measuring box and the artwork, kept small
    // enough that the box (and its label above) still fits in the hero.
    const boxPad = Math.max(
      cellW,
      Math.min(28, artW * 0.06, (height - artH) / 2 - 18),
    );
    // The measuring box hugs the artwork and grows out of the octopus's body.
    intro = {
      width,
      height,
      dpr,
      cellW,
      cellH,
      boxX: artX - boxPad,
      boxY: artY - boxPad,
      boxW: ART_WIDTH * artScale + 2 * boxPad,
      boxH: artH + 2 * boxPad,
      originX: artX + HUB_X * artScale,
      originY: artY + HUB_Y * artScale,
      fontFamily,
    };
    sweep.layout(
      width,
      height,
      dpr,
      intro.originX,
      intro.originY,
      { x: intro.boxX, y: intro.boxY, w: intro.boxW, h: intro.boxH },
      cellW,
      cellH,
    );
    target = new Float32Array(cols * rows);
    shown = new Float32Array(cols * rows);
    drawn = new Float32Array(cols * rows);
    primed = false;
    buildAtlas();
  }

  function draw(dt: number) {
    if (!field) return;
    // The full octopus is always simulated; during the intro the sweep
    // decides which parts of it are visible yet.
    field.evaluate(animTime, 1, target);

    // Ease displayed density towards the field so glyphs morph rather than pop.
    if (!primed) {
      shown.set(target);
      primed = true;
    } else {
      const k = 1 - Math.exp(-dt * SMOOTHING);
      for (let i = 0; i < shown.length; i++)
        shown[i] += (target[i] - shown[i]) * k;
    }

    let sweeping = false;
    if (!sweepDone) {
      sweeping = sweep.update(introTime - SWEEP_START);
      if (!sweeping && introTime > SWEEP_START) {
        sweepDone = true;
        if (!opts.reducedMotion) nextPass = introTime + SWEEP_INTERVAL;
      }
    } else {
      if (passStart < 0 && introTime >= nextPass) passStart = introTime;
      if (passStart >= 0) {
        sweeping = sweep.update(introTime - passStart, false);
        if (!sweeping) {
          passStart = -1;
          nextPass = introTime + SWEEP_INTERVAL;
        }
      }
    }

    // The eyes are part of the ASCII: written into the glyph field, with a
    // faint painted eye underneath that shows between the characters.
    poseEyes(sweeping);
    drawn.set(shown);
    imprintEyes();

    ctx!.setTransform(1, 0, 0, 1, 0, 0);
    ctx!.fillStyle = background;
    ctx!.fillRect(0, 0, canvas.width, canvas.height);
    paintEyes();

    const levels = RAMP.length - 1;
    const cw = cellW * dpr;
    const ch = cellH * dpr;
    const fadeLo = THRESHOLD - 0.04;
    const fadeSpan = 0.09;
    for (let r = 0; r < rows; r++) {
      const y = Math.round(r * ch) - pad;
      const base = r * cols;
      const cy = (r + 0.5) * cellH;
      for (let c = 0; c < cols; c++) {
        const v = drawn[base + c];
        // Silhouette: fade characters in and out instead of popping them.
        const edge = (v - fadeLo) / fadeSpan;
        if (edge <= 0) continue;
        let ea = edge >= 1 ? 1 : edge * edge * (3 - 2 * edge);
        if (sweeping) {
          ea *= sweep.reveal((c + 0.5) * cellW, cy);
          if (ea < 0.01) continue;
        }
        const n = v <= THRESHOLD ? 0 : (v - THRESHOLD) / (1 - THRESHOLD);
        const L = Math.pow(n > 1 ? 1 : n, GAMMA) * levels;
        const fl = Math.floor(L);
        const g = Math.min(levels, fl + 1);
        // Crossfade into the next glyph over the top 40% of each level.
        const frac = L - fl;
        let w = 0;
        if (g < levels && frac > 0.6) {
          const q = (frac - 0.6) / 0.4;
          w = q * q * (3 - 2 * q);
        }
        const x = Math.round(c * cw) - pad;
        blit(g, (1 - w) * ea, x, y);
        if (w > 0) blit(g + 1, w * ea, x, y);
      }
    }

    if (sweeping) {
      sweep.draw(ctx!, sampleShown, animTime);
    }

    if (intro && introTime < INTRO_TIMING.total) {
      drawIntroWireframe(ctx!, intro, introTime);
    }
  }

  /** Almond outline centred on the origin, long axis along x. */
  function almond(c: CanvasRenderingContext2D, hl: number, hh: number) {
    c.beginPath();
    c.moveTo(-hl, 0);
    c.quadraticCurveTo(0, -2 * hh, hl, 0);
    c.quadraticCurveTo(0, 2 * hh, -hl, 0);
    c.closePath();
  }

  /** How open the eyes are (0..1): mostly open, with an occasional blink. */
  function eyeOpenness(): number {
    if (opts.reducedMotion) return 1;
    if (blinkStart < 0 && introTime >= nextBlink) blinkStart = introTime;
    if (blinkStart < 0) return 1;
    const k = (introTime - blinkStart) / BLINK_TIME;
    if (k >= 1) {
      blinkStart = -1;
      nextBlink = introTime + BLINK_GAP_MIN + Math.random() * BLINK_GAP_RANGE;
      return 1;
    }
    return 1 - Math.sin(Math.PI * k);
  }

  /** Pupils dart to a new spot every few seconds, like a real eye. */
  function updateGaze() {
    const dt = Math.min(0.1, Math.max(0, introTime - lastEyeTime));
    lastEyeTime = introTime;
    if (opts.reducedMotion) return;
    if (introTime >= nextSaccade) {
      gazeToX = Math.random() * 2 - 1;
      gazeToY = Math.random() * 2 - 1;
      // Mostly back towards the middle, now and then a long look aside.
      if (Math.random() < 0.4) {
        gazeToX *= 0.3;
        gazeToY *= 0.3;
      }
      nextSaccade = introTime + 1.2 + Math.random() * 3;
    }
    const k = 1 - Math.exp(-dt * 22);
    gazeX += (gazeToX - gazeX) * k;
    gazeY += (gazeToY - gazeY) * k;
  }

  /**
   * Per-eye placement for this frame, in CSS px: centre, tilt, half length,
   * half height, visibility, and the catchlight in eye units.
   */
  const eyeState = new Float32Array(EYES.length * 8);
  let eyeOpen = 1;
  let eyePulse = 1;
  let eyeDilate = 1;

  function poseEyes(sweeping: boolean) {
    if (!field) return;
    field.eyes(eyePoses);
    updateGaze();
    eyeOpen = eyeOpenness();
    eyePulse = opts.reducedMotion ? 1 : 0.9 + 0.1 * Math.sin(animTime * 1.4);
    // Pupils narrow and widen very slightly.
    eyeDilate = opts.reducedMotion ? 1 : 1 + 0.12 * Math.sin(animTime * 0.7);
    for (let i = 0; i < EYES.length; i++) {
      const x = artX + eyePoses[i * 4] * artScale;
      const y = artY + eyePoses[i * 4 + 1] * artScale;
      const angle = eyePoses[i * 4 + 2];
      const s = eyePoses[i * 4 + 3] * artScale;
      const hl = EYE_HALF_LENGTH * s;
      const hh = EYE_HALF_HEIGHT * s;
      // Catchlight: the top-left light reflected near the pupil, in eye
      // units (u along the eye, w across it, both -1..1).
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const lx = -hh * 0.75;
      const ly = -hh * 0.75;
      const gx = gazeX * 0.22;
      const gy = gazeY * 0.18;
      const hu = gx + (lx * cos + ly * sin) / hl;
      const hw = Math.max(-0.55, Math.min(0.55, gy + (-lx * sin + ly * cos) / hh));
      const o = i * 8;
      eyeState[o] = x;
      eyeState[o + 1] = y;
      eyeState[o + 2] = angle;
      eyeState[o + 3] = hl;
      eyeState[o + 4] = hh;
      // Eyes appear with the body as the sweep reveals it.
      eyeState[o + 5] = sweeping ? sweep.reveal(x, y) : 1;
      eyeState[o + 6] = hu;
      eyeState[o + 7] = hw;
    }
  }

  /**
   * Writes the eyes into the glyph field, so they are drawn in the same
   * characters as the body: a sunken, shadowed socket (offset down-right,
   * away from the light), a shaded eyeball, an empty slit for the pupil,
   * the upper lid's shade, a bright catchlight and the lid when blinking.
   */
  function imprintEyes() {
    const gu = gazeX * 0.22;
    const gw = gazeY * 0.18;
    const lid = 2 * (1 - eyeOpen) - 1;
    for (let i = 0; i < EYES.length; i++) {
      const o = i * 8;
      const a = eyeState[o + 5];
      if (a < 0.01) continue;
      const x = eyeState[o];
      const y = eyeState[o + 1];
      const cos = Math.cos(eyeState[o + 2]);
      const sin = Math.sin(eyeState[o + 2]);
      const hl = eyeState[o + 3];
      const hh = eyeState[o + 4];
      const hu = eyeState[o + 6];
      const hw = eyeState[o + 7];
      const reach = hl * 1.8;
      const c0 = Math.max(0, Math.floor((x - reach) / cellW));
      const c1 = Math.min(cols - 1, Math.ceil((x + reach) / cellW));
      const r0 = Math.max(0, Math.floor((y - reach) / cellH));
      const r1 = Math.min(rows - 1, Math.ceil((y + reach) / cellH));
      for (let r = r0; r <= r1; r++) {
        const dy = (r + 0.5) * cellH - y;
        for (let c = c0; c <= c1; c++) {
          const dx = (c + 0.5) * cellW - x;
          const idx = r * cols + c;
          let v = drawn[idx];

          // Socket and cast shadow: skin darkens into the eye, more so
          // below and right of it.
          const sx = dx - 1.2;
          const sy = dy - 1.8;
          const su = (sx * cos + sy * sin) / hl;
          const sw = (-sx * sin + sy * cos) / hh;
          const d = Math.hypot(su / 1.45, sw / 2.5);
          const shade = 0.3 + 0.7 * smooth(0.45, 1.05, d);
          v *= 1 - (1 - shade) * a;

          const u = (dx * cos + dy * sin) / hl;
          const w = (-dx * sin + dy * cos) / hh;
          const lim = 1 - u * u;
          if (lim > 0 && Math.abs(w) < lim) {
            const edge = Math.abs(w) / lim;
            let lum = 0.6 - 0.22 * edge * edge - 0.12 * u * u;
            // Shade under the upper lid.
            if (w < 0) lum -= 0.16 * smooth(0.25, 1, -w / lim);
            // Pupil: an empty slit with a slightly brighter rim.
            const pu = (u - gu) / 0.56;
            const pl = 1 - pu * pu;
            const pw = Math.abs(w - gw) / (0.3 * eyeDilate);
            if (pl > 0 && pw < pl) lum = 0;
            else if (pl > 0 && pw < pl + 0.55) lum += 0.12;
            // Catchlight.
            if (Math.hypot((u - hu) * hl, (w - hw) * hh) < Math.max(1.6, hh * 0.45))
              lum = 0.98;
            // Upper lid while blinking: plain skin.
            if (eyeOpen < 0.999 && w < lid * lim) lum = 0.3;
            v += (lum - v) * EYE_IMPRINT * a;
          }
          drawn[idx] = v;
        }
      }
    }
  }

  /**
   * The painted eye under the glyphs: a faint glow, a shaded silver
   * eyeball with an inner shadow, a soft-edged slit pupil, the upper lid's
   * shadow, a wet catchlight and the blinking lid. Light comes from the top
   * left for every eye. It is kept faint: the glyphs drawn over it carry
   * the eye, this only gives it shape and a wet sheen between them.
   */
  function paintEyes() {
    const c = ctx!;
    const open = eyeOpen;
    const pulse = eyePulse;
    c.save();
    for (let i = 0; i < EYES.length; i++) {
      const o = i * 8;
      const a = eyeState[o + 5];
      if (a < 0.01) continue;
      const x = eyeState[o];
      const y = eyeState[o + 1];
      const angle = eyeState[o + 2];
      const hl = eyeState[o + 3];
      const hh = eyeState[o + 4];
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.translate(x, y);
      c.rotate(angle);

      // Faint glow, barely lifting the skin around the eye.
      c.globalCompositeOperation = "lighter";
      c.save();
      c.scale(1, 0.6);
      const R = hl * 2.2;
      const halo = c.createRadialGradient(0, 0, 0, 0, 0, R);
      const g = EYE_GLOW_LEVEL * pulse * a;
      halo.addColorStop(0, `rgba(${EYE_GLOW}, ${0.2 * g})`);
      halo.addColorStop(0.4, `rgba(${EYE_GLOW}, ${0.07 * g})`);
      halo.addColorStop(1, `rgba(${EYE_GLOW}, 0)`);
      c.fillStyle = halo;
      c.fillRect(-R, -R, 2 * R, 2 * R);
      c.restore();
      c.globalCompositeOperation = "source-over";
      c.globalAlpha = a * EYE_OPACITY;

      // Pupil position: glances around inside the eye.
      const gx = gazeX * hl * 0.22;
      const gy = gazeY * hh * 0.18;

      // Eyeball: silver, brightest where the light hits, darkening into
      // the corners and under the lids.
      almond(c, hl, hh);
      const ball = c.createRadialGradient(
        gx - hl * 0.12, gy - hh * 0.35, 0, gx, gy, hl * 1.05,
      );
      ball.addColorStop(0, "#eef1f3");
      ball.addColorStop(0.3, "#c3c9cf");
      ball.addColorStop(0.62, "#858c94");
      ball.addColorStop(1, "#33373c");
      c.fillStyle = ball;
      c.fill();

      c.save();
      almond(c, hl, hh);
      c.clip();

      // Inner shadow: the lids overhang the eyeball, so its edges facing
      // the light sit in shade. A ring around the eye, blurred and nudged
      // towards the light source, leaves its shadow just inside the rim.
      c.beginPath();
      c.rect(-hl * 3, -hh * 6, hl * 6, hh * 12);
      c.moveTo(-hl, 0);
      c.quadraticCurveTo(0, 2 * hh, hl, 0);
      c.quadraticCurveTo(0, -2 * hh, -hl, 0);
      c.closePath();
      c.fillStyle = "#000";
      c.shadowColor = "rgba(0, 0, 0, 0.75)";
      c.shadowBlur = 2.5 * dpr;
      c.shadowOffsetX = 0.8 * dpr;
      c.shadowOffsetY = 1.3 * dpr;
      c.fill("evenodd");
      c.shadowOffsetX = 0;
      c.shadowOffsetY = 0;
      c.shadowColor = "transparent";
      c.shadowBlur = 0;

      // Pupil: a light rim, then the dark slit with a soft edge.
      const ph = Math.max(0.55, hh * 0.3 * eyeDilate);
      c.save();
      c.translate(gx, gy);
      almond(c, hl * 0.6, ph + 0.8);
      c.fillStyle = "rgba(235, 240, 244, 0.45)";
      c.fill();
      almond(c, hl * 0.56, ph);
      c.fillStyle = "#050506";
      c.shadowColor = "rgba(0, 0, 0, 0.85)";
      c.shadowBlur = 1.5 * dpr;
      c.fill();
      c.shadowColor = "transparent";
      c.shadowBlur = 0;
      c.restore();

      // Shadow cast by the upper lid onto the eyeball.
      const lidShade = c.createLinearGradient(0, -hh, 0, hh * 0.35);
      lidShade.addColorStop(0, "rgba(0, 0, 0, 0.7)");
      lidShade.addColorStop(1, "rgba(0, 0, 0, 0)");
      c.fillStyle = lidShade;
      c.fillRect(-hl, -hh * 1.2, 2 * hl, hh * 1.6);

      // Catchlight, plus a dimmer bounce on the other side.
      const hx = eyeState[o + 6] * hl;
      const hy = eyeState[o + 7] * hh;
      const hr = Math.max(0.8, hh * 0.2);
      const shine = c.createRadialGradient(hx, hy, 0, hx, hy, hr * 2.4);
      shine.addColorStop(0, "rgba(255, 255, 255, 0.95)");
      shine.addColorStop(0.35, "rgba(255, 255, 255, 0.55)");
      shine.addColorStop(1, "rgba(255, 255, 255, 0)");
      c.fillStyle = shine;
      c.fillRect(hx - hr * 2.4, hy - hr * 2.4, hr * 4.8, hr * 4.8);
      c.beginPath();
      c.ellipse(gx - (hx - gx) * 0.6, gy - (hy - gy) * 0.6, hr * 0.7, hr * 0.45, 0, 0, Math.PI * 2);
      c.fillStyle = "rgba(255, 255, 255, 0.3)";
      c.fill();

      // Upper lid: drops from above to blink.
      if (open < 0.999) {
        const lidY = -2 * hh + 4 * hh * (1 - open);
        c.beginPath();
        c.moveTo(-hl, 0);
        c.quadraticCurveTo(0, lidY, hl, 0);
        c.lineTo(hl, -hh * 3);
        c.lineTo(-hl, -hh * 3);
        c.closePath();
        c.fillStyle = background;
        c.fill();
      }
      c.restore();
      c.globalAlpha = 1;
    }
    c.restore();
  }

  /** Displayed octopus density at a CSS-pixel point. */
  function sampleShown(x: number, y: number): number {
    const c = Math.floor(x / cellW);
    const r = Math.floor(y / cellH);
    if (c < 0 || r < 0 || c >= cols || r >= rows) return 0;
    return shown[r * cols + c];
  }

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    const elapsed = lastNow ? (now - lastNow) / 1000 : 0;
    lastNow = now;
    // Motion uses a capped step (no jumps after a stall); the reveal uses real
    // time so it never drags on slow devices.
    const dt = Math.min(0.1, elapsed);
    animTime += dt * timeScale;
    introTime += Math.min(elapsed, 0.5);
    draw(dt);
  }

  return {
    resize(w, h) {
      width = w;
      height = h;
      layout();
      draw(0);
    },
    setRunning(next) {
      if (next === running) return;
      running = next;
      if (running) {
        lastNow = 0;
        raf = requestAnimationFrame(frame);
      } else {
        cancelAnimationFrame(raf);
      }
    },
    setFontFamily(next) {
      fontFamily = next;
      layout();
      draw(0);
    },
    destroy() {
      cancelAnimationFrame(raf);
      running = false;
    },
  };
}
