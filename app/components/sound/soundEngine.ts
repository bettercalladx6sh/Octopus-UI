/**
 * Tiny Web Audio sound engine for hover feedback. The sound is synthesised
 * at play time, so there are no audio files to download.
 *
 *  - tick(): a short, rounded "tk" for hovering, like spinning a wheel
 *    picker. Never sharp: the click is band-limited and has a soft body.
 *
 * Browsers block audio until the visitor has interacted with the site
 * (autoplay policy), so ticks stay silent until the first click, tap or key
 * press (see installUnlock).
 */

type Listener = () => void;

const STORAGE_KEY = "octopus-sound";
const MASTER_VOLUME = 0.45;
/** Minimum gap between hover ticks, so sweeping across items stays calm. */
const TICK_GAP = 0.035;
/** Hover tick loudness (0..1, before the master volume). */
const HOVER_LEVEL = 0.13;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let enabled = true;
let loadedPref = false;
let lastTick = 0;
const listeners = new Set<Listener>();

function loadPref() {
  if (loadedPref || typeof window === "undefined") return;
  loadedPref = true;
  try {
    enabled = localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    enabled = true;
  }
}

/** Creates (or resumes) the audio graph. Must be called from a user gesture. */
function ensureContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();

    master = ctx.createGain();
    master.gain.value = MASTER_VOLUME;
    // A gentle top-end roll-off keeps everything warm rather than crisp.
    const warmth = ctx.createBiquadFilter();
    warmth.type = "lowpass";
    warmth.frequency.value = 3800;
    master.connect(warmth).connect(ctx.destination);

    noise = makeNoise(ctx, 2);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function makeNoise(c: AudioContext, seconds: number): AudioBuffer {
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * seconds), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/** One soft tick at time `at`. `pitch` scales the tone (1 = default). */
function playTick(c: AudioContext, at: number, pitch: number, level: number) {
  if (!master || !noise) return;
  const out = c.createGain();
  out.gain.value = level;
  out.connect(master);

  // Click: a few ms of noise, band-limited so it reads as "tk" not "tsk".
  const src = c.createBufferSource();
  src.buffer = noise;
  const band = c.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 850 * pitch;
  band.Q.value = 0.9;
  const soft = c.createBiquadFilter();
  soft.type = "lowpass";
  soft.frequency.value = 1300 * pitch;
  const clickEnv = c.createGain();
  clickEnv.gain.setValueAtTime(0, at);
  // A 3 ms attack rounds off the transient so it never "snaps".
  clickEnv.gain.linearRampToValueAtTime(0.16, at + 0.006);
  clickEnv.gain.exponentialRampToValueAtTime(0.0001, at + 0.035);
  src.connect(band).connect(soft).connect(clickEnv).connect(out);
  src.start(at, Math.random() * 1.5);
  src.stop(at + 0.04);

  // Body: a tiny falling tone gives the tick a rounded, woody weight.
  const osc = c.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(520 * pitch, at);
  osc.frequency.exponentialRampToValueAtTime(340 * pitch, at + 0.04);
  const bodyEnv = c.createGain();
  bodyEnv.gain.setValueAtTime(0, at);
  bodyEnv.gain.linearRampToValueAtTime(0.2, at + 0.006);
  bodyEnv.gain.exponentialRampToValueAtTime(0.0001, at + 0.055);
  osc.connect(bodyEnv).connect(out);
  osc.start(at);
  osc.stop(at + 0.05);
}

function emit() {
  for (const l of listeners) l();
}

export const sound = {
  /** Whether sound is switched on (persisted per visitor). */
  isEnabled(): boolean {
    loadPref();
    return enabled;
  },

  setEnabled(next: boolean) {
    loadPref();
    enabled = next;
    try {
      localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
    } catch {
      // Storage blocked: the choice simply lasts for this visit.
    }
    if (next) {
      const c = ensureContext();
      if (c) playTick(c, c.currentTime + 0.01, 1, 0.5);
    }
    emit();
  },

  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  /** Soft hover tick, throttled. Silent until audio has been unlocked. */
  tick() {
    loadPref();
    if (!enabled || !ctx || ctx.state !== "running") return;
    const now = ctx.currentTime;
    if (now - lastTick < TICK_GAP) return;
    lastTick = now;
    // Slight random pitch so repeated ticks feel physical, not looped.
    playTick(ctx, now + 0.005, 0.96 + Math.random() * 0.08, HOVER_LEVEL);
  },

  /**
   * Lets audio start on the visitor's first click, tap or key press, so
   * hover ticks can play from then on. Returns a cleanup function.
   */
  installUnlock(): () => void {
    const events = ["pointerdown", "keydown", "touchend"] as const;
    const unlock = () => {
      cleanup();
      ensureContext();
    };
    const cleanup = () => {
      for (const e of events) window.removeEventListener(e, unlock, true);
    };
    for (const e of events) window.addEventListener(e, unlock, true);
    return cleanup;
  },
};
