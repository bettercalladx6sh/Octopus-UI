/**
 * Tiny Web Audio sound engine. Every sound is synthesised at play time, so
 * there are no audio files to download.
 *
 *  - entry(): a soft blooming chord with an airy swell and a few gentle
 *    ticks, played once as the octopus intro begins.
 *  - tick():  a short, rounded "tk" for hovering, like spinning a wheel
 *    picker. Never sharp: the click is band-limited and has a soft body.
 *
 * Browsers may block audio until the visitor has interacted with the site
 * (autoplay policy). entry() tries at the intro's start and skips if blocked.
 */

type Listener = () => void;

const STORAGE_KEY = "octopus-sound";
const MASTER_VOLUME = 0.45;
/** Minimum gap between hover ticks, so sweeping across items stays calm. */
const TICK_GAP = 0.035;
/** Hover tick loudness (0..1, before the master volume). */
const HOVER_LEVEL = 0.13;
/**
 * If the browser holds audio back at first, the entry sound may still start
 * this long after the intro began (e.g. the visitor clicks straight away);
 * after that it is skipped rather than playing out of sync.
 */
const ENTRY_GRACE_MS = 1200;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let reverb: ConvolverNode | null = null;
let noise: AudioBuffer | null = null;
let enabled = true;
let loadedPref = false;
let entryPlayed = false;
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

    reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(ctx, 2.4);
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    reverb.connect(wet).connect(master);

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

/** Synthetic room: decaying stereo noise. */
function makeImpulse(c: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
  }
  return buf;
}

/** One soft tick at time `at`. `pitch` scales the tone (1 = default). */
function playTick(c: AudioContext, at: number, pitch: number, level: number, send = 0) {
  if (!master || !noise) return;
  const out = c.createGain();
  out.gain.value = level;
  out.connect(master);
  if (send > 0 && reverb) {
    const s = c.createGain();
    s.gain.value = send;
    out.connect(s).connect(reverb);
  }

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

function playEntry(c: AudioContext) {
  if (!master || !reverb || !noise) return;
  const t0 = c.currentTime + 0.03;

  // 1. Airy swell: noise through a slowly opening low-pass.
  const air = c.createBufferSource();
  air.buffer = noise;
  air.loop = true;
  const airFilter = c.createBiquadFilter();
  airFilter.type = "lowpass";
  airFilter.Q.value = 0.7;
  airFilter.frequency.setValueAtTime(250, t0);
  airFilter.frequency.exponentialRampToValueAtTime(1100, t0 + 1.1);
  airFilter.frequency.exponentialRampToValueAtTime(400, t0 + 2.6);
  const airEnv = c.createGain();
  airEnv.gain.setValueAtTime(0, t0);
  airEnv.gain.linearRampToValueAtTime(0.025, t0 + 0.9);
  airEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.8);
  air.connect(airFilter).connect(airEnv);
  airEnv.connect(master);
  airEnv.connect(reverb);
  air.start(t0);
  air.stop(t0 + 3);

  // 2. Blooming chord (D major add9, spread wide), detuned pairs for width.
  const chord = [146.83, 220.0, 329.63, 369.99, 440.0, 659.25];
  const padFilter = c.createBiquadFilter();
  padFilter.type = "lowpass";
  padFilter.Q.value = 0.5;
  padFilter.frequency.setValueAtTime(300, t0);
  padFilter.frequency.exponentialRampToValueAtTime(1300, t0 + 1.4);
  padFilter.frequency.exponentialRampToValueAtTime(900, t0 + 4);
  const padEnv = c.createGain();
  padEnv.gain.setValueAtTime(0, t0);
  padEnv.gain.linearRampToValueAtTime(0.05, t0 + 1.2);
  padEnv.gain.setTargetAtTime(0.0001, t0 + 1.6, 0.9);
  padFilter.connect(padEnv);
  padEnv.connect(master);
  padEnv.connect(reverb);
  chord.forEach((f, i) => {
    for (const detune of [-6, 6]) {
      const o = c.createOscillator();
      o.type = "sine";
      o.frequency.value = f;
      o.detune.value = detune;
      const g = c.createGain();
      // Higher notes sit quieter and enter a touch later: the chord blooms.
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(1 / (1 + i * 0.6), t0 + 0.25 + i * 0.12);
      o.connect(g).connect(padFilter);
      o.start(t0);
      o.stop(t0 + 6);
    }
  });

  // 3. A scatter of soft ticks, like the blueprint probes landing.
  for (let i = 0; i < 7; i++) {
    const at = t0 + 0.18 + i * 0.13 + Math.random() * 0.04;
    playTick(c, at, 1.1 + i * 0.07, 0.07 * (1 - i * 0.08), 0.6);
  }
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
   * Plays the entry sound in sync with the octopus intro. Call it on the
   * intro's first frame.
   *
   * Browsers may refuse audio until the visitor has interacted with the
   * page (autoplay policy). When that happens the sound is attempted for a
   * short grace period and then dropped, so it never plays late.
   */
  entry() {
    loadPref();
    if (!enabled || entryPlayed) return;
    const c = ensureContext();
    if (!c) return;
    const requested = performance.now();
    const go = () => {
      if (entryPlayed || !enabled) return;
      if (performance.now() - requested > ENTRY_GRACE_MS) return;
      entryPlayed = true;
      playEntry(c);
    };
    if (c.state === "running") go();
    else void c.resume().then(go, () => {});
  },

  /**
   * Lets audio start on the visitor's first click, tap or key press, so
   * hover ticks work even if the browser blocked the entry sound. Returns a
   * cleanup function.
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
