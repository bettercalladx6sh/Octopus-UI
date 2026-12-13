import {
  ART_HEIGHT,
  ART_WIDTH,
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

export interface AsciiRendererOptions {
  color?: string;
  background?: string;
  fontFamily?: string;
  reducedMotion?: boolean;
  /** Called once, on the first frame of the entry animation. */
  onIntroStart?: () => void;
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
  let primed = false;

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
  let introStarted = false;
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

    // Font scales with the viewport so the grid stays dense on every screen.
    fontPx = Math.max(5.5, Math.min(10, width / 150));
    ctx!.font = `${fontPx}px ${fontFamily}`;
    cellW = ctx!.measureText("M").width || fontPx * 0.6;
    cellH = fontPx * LINE_HEIGHT;
    cols = Math.ceil(width / cellW);
    rows = Math.ceil(height / cellH);

    // Fit the artwork, always whole and with breathing room. Large and wide
    // screens keep the full size (the hero's height caps it); phones and
    // tablets get a proportionally smaller octopus with margins on each side.
    const aspect = ART_WIDTH / ART_HEIGHT;
    const portrait = width < height;
    const sideFit = width < 480 ? 0.84 : width < 900 ? 0.8 : 0.7;
    const artW = portrait
      ? Math.min(width * sideFit, height * 0.72 * aspect)
      : Math.min(width * sideFit, height * 0.84 * aspect);
    const artScale = artW / ART_WIDTH;
    const artH = ART_HEIGHT * artScale;
    const artX = width / 2 - (ART_WIDTH / 2) * artScale;
    const artY = (height - artH) / 2;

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

    ctx!.setTransform(1, 0, 0, 1, 0, 0);
    ctx!.fillStyle = background;
    ctx!.fillRect(0, 0, canvas.width, canvas.height);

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
        const v = shown[base + c];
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
    if (!introStarted && introTime < INTRO_TIMING.total) {
      introStarted = true;
      opts.onIntroStart?.();
    }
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
