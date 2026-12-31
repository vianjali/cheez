// Real recorded game sounds + a real ambient music loop — all free CC0
// packs, owned in the bundle (see DATA-PLAN.md for sources):
//   sword swings/clashes — StarNinjas (OpenGameArt, CC0)
//   knife draw, wood thuds, metal, coins — Kenney RPG sounds (CC0)
//   background music — "Ambient Relaxing Loop" by isaiah658 (CC0)
// A light hall reverb + compressor finishes the mix; a soft synthesized
// sub-boom/dread layer sits under the queen-capture and checkmate hits.
// The AudioContext resumes on the first tap (iOS requirement).
import drawUrl from "./assets/sfx/draw.mp3";
import sliceUrl from "./assets/sfx/slice.mp3";
import swingUrl from "./assets/sfx/swing.mp3";
import swingBigUrl from "./assets/sfx/swing-big.mp3";
import clashUrl from "./assets/sfx/clash.mp3";
import clashBigUrl from "./assets/sfx/clash-big.mp3";
import woodUrl from "./assets/sfx/wood.mp3";
import wood2Url from "./assets/sfx/wood2.mp3";
import chopUrl from "./assets/sfx/chop.mp3";
import clickUrl from "./assets/sfx/click.mp3";
import latchUrl from "./assets/sfx/latch.mp3";
import coinsUrl from "./assets/sfx/coins.mp3";
import clangUrl from "./assets/sfx/clang.mp3";
import slamUrl from "./assets/sfx/slam.mp3";
import creakUrl from "./assets/sfx/creak.mp3";
import bookUrl from "./assets/sfx/book.mp3";
import musicUrl from "./assets/sfx/music.mp3";

const SAMPLE_URLS = {
  draw: drawUrl,
  slice: sliceUrl,
  swing: swingUrl,
  swingBig: swingBigUrl,
  clash: clashUrl,
  clashBig: clashBigUrl,
  wood: woodUrl,
  wood2: wood2Url,
  chop: chopUrl,
  click: clickUrl,
  latch: latchUrl,
  coins: coinsUrl,
  clang: clangUrl,
  slam: slamUrl,
  creak: creakUrl,
  book: bookUrl,
  music: musicUrl,
} as const;
type SampleName = keyof typeof SAMPLE_URLS;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
const rawBytes = new Map<SampleName, ArrayBuffer>();
const buffers = new Map<SampleName, AudioBuffer>();
let preloadStarted = false;

/** Fetch every sample up front so the first move already sounds real. */
function preload() {
  if (preloadStarted) return;
  preloadStarted = true;
  for (const [name, url] of Object.entries(SAMPLE_URLS) as [SampleName, string][]) {
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((bytes) => {
        rawBytes.set(name, bytes);
        if (ctx) void decode(name);
      })
      .catch(() => {
        // A missing sample falls back to the soft synth layer below.
      });
  }
}

async function decode(name: SampleName): Promise<AudioBuffer | null> {
  const ready = buffers.get(name);
  if (ready) return ready;
  const bytes = rawBytes.get(name);
  if (!ctx || !bytes) return null;
  try {
    const buffer = await ctx.decodeAudioData(bytes.slice(0));
    buffers.set(name, buffer);
    return buffer;
  } catch {
    return null;
  }
}

function impulseResponse(ac: AudioContext, secs: number, decay: number): AudioBuffer {
  const rate = ac.sampleRate;
  const len = Math.floor(rate * secs);
  const buffer = ac.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
  return buffer;
}

function ensure(): AudioContext | null {
  try {
    preload();
    if (!ctx) {
      ctx = new AudioContext();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 20;
      compressor.ratio.value = 5;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.22;
      compressor.connect(ctx.destination);

      master = ctx.createGain();
      master.gain.value = 0.95;
      master.connect(compressor);

      // Light hall reverb send — present, never muddy.
      const convolver = ctx.createConvolver();
      convolver.buffer = impulseResponse(ctx, 1.9, 2.8);
      const wet = ctx.createGain();
      wet.gain.value = 0.12;
      master.connect(convolver);
      convolver.connect(wet);
      wet.connect(compressor);

      for (const name of rawBytes.keys()) void decode(name);
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

interface PlayOpts {
  gain?: number;
  delay?: number;
  rate?: number;
  pan?: number;
}

/** Play one recorded sample; returns false if it is not decoded yet. */
function play(name: SampleName, opts: PlayOpts = {}): boolean {
  const ac = ensure();
  const buffer = buffers.get(name);
  if (!ac || !master) return false;
  if (!buffer) {
    void decode(name);
    return false;
  }
  const src = ac.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = opts.rate ?? 1;
  const g = ac.createGain();
  g.gain.value = opts.gain ?? 0.8;
  if (opts.pan !== undefined && typeof ac.createStereoPanner === "function") {
    const panner = ac.createStereoPanner();
    panner.pan.value = opts.pan;
    src.connect(g).connect(panner).connect(master);
  } else {
    src.connect(g).connect(master);
  }
  src.start(ac.currentTime + (opts.delay ?? 0));
  return true;
}

// ------------------------------------------------- soft synth underlay ----
// Only used as a quiet layer under the real samples (and as a fallback
// for the very first tap before samples finish decoding).
function tone(
  freq: number, dur: number,
  opts: { type?: OscillatorType; gain?: number; delay?: number; glideTo?: number; attack?: number } = {},
) {
  const ac = ensure();
  if (!ac || !master) return;
  const { type = "sine", gain = 0.06, delay = 0, glideTo, attack = 0.005 } = opts;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  const start = ac.currentTime + delay;
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(glideTo, 1), start + dur);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(gain, start + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(g).connect(master);
  osc.start(start);
  osc.stop(start + dur + 0.05);
}

function thock(freq: number, gain: number, delay = 0) {
  tone(freq, 0.14, { gain, delay, glideTo: freq * 0.5 });
}

function boom(delay = 0, gain = 0.26) {
  tone(68, 0.9, { gain, delay, glideTo: 32 });
}

/** Dissonant minor-second swell — the scary ingredient, kept quiet. */
function dreadSwell(delay = 0, dur = 1.1, gain = 0.035) {
  for (const f of [220, 233.1, 466.2]) {
    tone(f, dur, { type: "sawtooth", gain: gain / 2, delay, attack: dur * 0.35 });
    tone(f * 1.003, dur, { type: "sawtooth", gain: gain / 3, delay, attack: dur * 0.4 });
  }
}

export const sounds = {
  /** Picking a piece up: soft metal click over a wooden tap. */
  select: () => {
    if (!play("click", { gain: 0.35, rate: 1.25 })) thock(520, 0.07);
    play("wood2", { gain: 0.3, rate: 1.15 });
  },
  deselect: () => {
    if (!play("wood2", { gain: 0.4, rate: 0.9 })) thock(340, 0.06);
  },
  /** Illegal tap: dull latch clunk. */
  illegal: () => {
    if (!play("latch", { gain: 0.55, rate: 0.75 })) {
      tone(140, 0.13, { type: "square", gain: 0.03, glideTo: 110 });
    }
  },
  /** Piece glides, then lands: real wooden thud on the board. */
  move: () => {
    play("slice", { gain: 0.1, rate: 0.8 });
    if (!play("wood", { gain: 0.95, delay: 0.52 })) thock(215, 0.22, 0.52);
    play("chop", { gain: 0.22, delay: 0.52, rate: 0.85 });
  },
  /** Sword drawn, swung, and cuts the victim down — real steel. */
  capture: () => {
    play("draw", { gain: 0.75, delay: 0.02 });
    play("swing", { gain: 0.8, delay: 0.42 });
    if (!play("clash", { gain: 0.95, delay: 0.74 })) thock(150, 0.3, 0.74);
    play("chop", { gain: 0.55, delay: 0.74 });
    play("wood", { gain: 0.5, delay: 0.8, rate: 0.8 });
  },
  /** The queen kills: bigger swing, deeper clash, dread + boom. */
  queenCapture: () => {
    dreadSwell(0, 1.3, 0.05);
    play("draw", { gain: 0.85, delay: 0.02, rate: 0.92 });
    play("swingBig", { gain: 0.95, delay: 0.46 });
    boom(0.84, 0.32);
    if (!play("clashBig", { gain: 1, delay: 0.84 })) thock(130, 0.34, 0.84);
    play("slam", { gain: 0.6, delay: 0.86, rate: 0.85 });
    play("clang", { gain: 0.4, delay: 1.0, rate: 0.55 });
  },
  /** Check: two sharp latch strikes like a warning bell. */
  check: () => {
    play("latch", { gain: 0.7, delay: 0.78, rate: 1.3 });
    play("clang", { gain: 0.5, delay: 0.78, rate: 1.35 });
    play("latch", { gain: 0.7, delay: 0.96, rate: 1.1 });
    dreadSwell(0.78, 0.55, 0.028);
  },
  /** Checkmate finale: clash, slam, slow clang tolls, dread. */
  checkmate: () => {
    play("draw", { gain: 0.8, delay: 0.02 });
    play("swingBig", { gain: 0.9, delay: 0.42 });
    boom(0.74, 0.36);
    if (!play("clashBig", { gain: 1, delay: 0.74 })) thock(125, 0.36, 0.74);
    play("slam", { gain: 0.85, delay: 0.76, rate: 0.8 });
    dreadSwell(0.74, 1.9, 0.055);
    play("clang", { gain: 0.65, delay: 0.9, rate: 0.5 });
    play("clang", { gain: 0.55, delay: 1.65, rate: 0.42 });
  },
  win: () => {
    play("coins", { gain: 0.8, delay: 0.05 });
    for (const [f, d] of [[523, 0], [659, 0.14], [784, 0.28], [1046, 0.42]] as const) {
      tone(f, 0.42, { type: "triangle", gain: 0.08, delay: d });
    }
    play("clang", { gain: 0.45, delay: 0.58, rate: 1.5 });
    play("coins", { gain: 0.6, delay: 0.62, rate: 1.15 });
  },
  lose: () => {
    play("creak", { gain: 0.55, delay: 0.05, rate: 0.85 });
    for (const [f, d] of [[392, 0], [370, 0.22], [349, 0.44], [311, 0.66]] as const) {
      tone(f, 0.5, { type: "triangle", gain: 0.07, delay: d });
    }
    play("slam", { gain: 0.6, delay: 0.72, rate: 0.75 });
    play("clang", { gain: 0.4, delay: 0.8, rate: 0.45 });
  },
  draw: () => {
    play("book", { gain: 0.7 });
    tone(440, 0.35, { type: "triangle", gain: 0.06, delay: 0.1 });
    tone(440, 0.45, { type: "triangle", gain: 0.06, delay: 0.42 });
  },
  /** Castling: king lands, then the rook lands beside him. */
  castle: () => {
    if (!play("wood", { gain: 0.9, delay: 0.5 })) thock(205, 0.2, 0.5);
    play("wood2", { gain: 0.85, delay: 0.92, rate: 0.9 });
    play("latch", { gain: 0.35, delay: 0.95, rate: 1.2 });
  },
  /** Promotion: coins sparkle over the landing thud. */
  promotion: () => {
    play("coins", { gain: 0.75, delay: 0.15, rate: 1.1 });
    for (const [f, d] of [[784, 0.1], [988, 0.19], [1175, 0.28], [1568, 0.37]] as const) {
      tone(f, 0.3, { gain: 0.05, delay: d });
    }
    if (!play("wood", { gain: 0.9, delay: 0.58 })) thock(230, 0.2, 0.58);
  },
  chatSend: () => {
    if (!play("click", { gain: 0.4, rate: 1.5 })) {
      tone(880, 0.09, { gain: 0.05, glideTo: 1320 });
    }
  },
  chatReceive: () => {
    play("click", { gain: 0.45, rate: 1.35 });
    play("click", { gain: 0.4, delay: 0.1, rate: 1.8 });
  },
  start: () => {
    play("draw", { gain: 0.55, rate: 1.05 });
    play("wood", { gain: 0.8, delay: 0.3 });
    play("clang", { gain: 0.4, delay: 0.34, rate: 1.25 });
  },
};

// ------------------------------------------------------------------ Music --
// Real ambient loop (isaiah658, CC0), looped seamlessly at low volume
// under the game. Fades in/out with the Music On/Off button.
let musicGain: GainNode | null = null;
let musicSource: AudioBufferSourceNode | null = null;
let musicWanted = false;
let musicRetry: number | null = null;

async function startMusicSource() {
  const ac = ensure();
  if (!ac || !master || musicSource) return;
  const buffer = (await decode("music")) ?? buffers.get("music") ?? null;
  if (!buffer || !musicWanted || musicSource) return;
  if (!musicGain) {
    musicGain = ac.createGain();
    musicGain.gain.value = 0;
    musicGain.connect(master);
  }
  const src = ac.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.connect(musicGain);
  src.start();
  musicSource = src;
  musicGain.gain.cancelScheduledValues(ac.currentTime);
  musicGain.gain.setValueAtTime(musicGain.gain.value, ac.currentTime);
  musicGain.gain.linearRampToValueAtTime(0.42, ac.currentTime + 1.8);
}

export const music = {
  isOn: () => musicWanted,
  start() {
    musicWanted = true;
    ensure();
    void startMusicSource();
    // The loop file may still be downloading on the first tap — keep
    // trying briefly until it is decoded.
    if (musicRetry === null) {
      let tries = 0;
      musicRetry = window.setInterval(() => {
        tries++;
        if (!musicWanted || musicSource || tries > 20) {
          if (musicRetry !== null) window.clearInterval(musicRetry);
          musicRetry = null;
          return;
        }
        void startMusicSource();
      }, 600);
    }
  },
  stop() {
    musicWanted = false;
    if (musicRetry !== null) {
      window.clearInterval(musicRetry);
      musicRetry = null;
    }
    if (ctx && musicGain && musicSource) {
      const src = musicSource;
      musicSource = null;
      musicGain.gain.cancelScheduledValues(ctx.currentTime);
      musicGain.gain.setValueAtTime(musicGain.gain.value, ctx.currentTime);
      musicGain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.5);
      window.setTimeout(() => {
        try { src.stop(); } catch { /* already stopped */ }
        src.disconnect();
      }, 600);
    }
  },
};

preload();
