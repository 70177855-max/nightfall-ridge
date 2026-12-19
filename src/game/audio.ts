/* ------------------------------------------------------------------ */
/*  Procedural WebAudio — every sound is synthesised at runtime         */
/* ------------------------------------------------------------------ */

type OscType = OscillatorType;

const MASTER_LEVEL = 0.8;

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;

  private engOsc1: OscillatorNode | null = null;
  private engOsc2: OscillatorNode | null = null;
  private engFilter: BiquadFilterNode | null = null;
  private engGain: GainNode | null = null;
  private engineLive = false;

  private muted = false;
  private coinCombo = 0;
  private lastCoinAt = 0;

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : MASTER_LEVEL, this.ctx.currentTime, 0.02);
    }
  }

  /** Must be called from a user gesture before any sound will play. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;

    let ctx: AudioContext;
    try {
      ctx = new Ctor();
    } catch {
      return;
    }
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : MASTER_LEVEL;
    master.connect(ctx.destination);
    this.master = master;

    /* shared white-noise buffer */
    const len = Math.floor(ctx.sampleRate * 1.2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;

    /* engine: two detuned oscillators through a low-pass, kept running quietly */
    const osc1 = ctx.createOscillator();
    osc1.type = "sawtooth";
    osc1.frequency.value = 52;
    const osc2 = ctx.createOscillator();
    osc2.type = "square";
    osc2.frequency.value = 78;
    osc2.detune.value = 6;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 320;
    filter.Q.value = 1.1;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    osc1.start();
    osc2.start();

    this.engOsc1 = osc1;
    this.engOsc2 = osc2;
    this.engFilter = filter;
    this.engGain = gain;
  }

  /* ---------------------------------------------------------------- */
  /*  Engine note                                                      */
  /* ---------------------------------------------------------------- */

  /** rpm: 0..1, load: 0..1 throttle/slip load, active: engine running. */
  updateEngine(rpm: number, load: number, active: boolean, timeScale = 1): void {
    const ctx = this.ctx;
    if (!ctx || !this.engOsc1 || !this.engOsc2 || !this.engFilter || !this.engGain) return;
    const now = ctx.currentTime;
    const r = Math.max(0, Math.min(1, rpm));
    const l = Math.max(0, Math.min(1, load));
    const f = (46 + r * 148 + l * 14) * timeScale;
    this.engOsc1.frequency.setTargetAtTime(f, now, 0.05);
    this.engOsc2.frequency.setTargetAtTime(f * 1.502, now, 0.05);
    this.engFilter.frequency.setTargetAtTime(260 + r * 1500 + l * 420, now, 0.06);
    const target = active ? 0.05 + 0.075 * r + 0.035 * l : 0;
    if (active !== this.engineLive || true) {
      this.engGain.gain.setTargetAtTime(target, now, active ? 0.06 : 0.16);
      this.engineLive = active;
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Synth primitives                                                 */
  /* ---------------------------------------------------------------- */

  private tone(
    freq: number,
    dur: number,
    type: OscType,
    gain: number,
    when = 0,
    freqEnd?: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  private noiseBurst(
    dur: number,
    gain: number,
    filterType: BiquadFilterType,
    freq: number,
    q = 0.8,
    freqEnd?: number,
    when = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const t0 = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freq, t0);
    f.Q.value = q;
    if (freqEnd !== undefined) {
      f.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), t0 + dur);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  /* ---------------------------------------------------------------- */
  /*  Game events                                                      */
  /* ---------------------------------------------------------------- */

  land(impact: number): void {
    if (!this.ctx) return;
    const s = Math.max(0, Math.min(1, impact / 22));
    if (s < 0.04) return;
    this.noiseBurst(0.22 + 0.1 * s, 0.16 + 0.34 * s, "lowpass", 520 + 500 * s, 0.7, 130);
    this.tone(105, 0.26, "sine", 0.28 + 0.34 * s, 0, 38);
  }

  coin(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - this.lastCoinAt > 0.9) this.coinCombo = 0;
    else this.coinCombo = (this.coinCombo + 1) % 6;
    this.lastCoinAt = now;
    const scale = [1, 1.122, 1.26, 1.335, 1.498, 1.682];
    const m = scale[this.coinCombo];
    this.tone(1318.5 * m, 0.09, "triangle", 0.085);
    this.tone(1975.5 * m, 0.16, "sine", 0.075, 0.055);
  }

  fuel(resumed: boolean): void {
    if (!this.ctx) return;
    const notes = resumed ? [523.25, 659.25, 783.99, 1046.5, 1318.5] : [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      this.tone(f, 0.2, "triangle", 0.095, i * 0.06);
      this.tone(f * 2, 0.12, "sine", 0.03, i * 0.06);
    });
  }

  lowFuel(): void {
    if (!this.ctx) return;
    this.tone(932, 0.085, "square", 0.045);
    this.tone(932, 0.075, "square", 0.035, 0.13);
  }

  outOfFuel(): void {
    if (!this.ctx) return;
    this.tone(220, 0.35, "sawtooth", 0.07, 0, 70);
    this.noiseBurst(0.3, 0.06, "lowpass", 300, 0.7, 90);
  }

  stunt(flips: number, big: boolean): void {
    if (!this.ctx) return;
    const base = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093];
    const count = Math.min(base.length, big ? 4 : 5 + Math.max(0, flips - 1));
    for (let i = 0; i < count; i++) {
      this.tone(base[i], 0.22, "triangle", 0.095, i * 0.065);
      this.tone(base[i] * 0.5, 0.2, "sawtooth", 0.028, i * 0.065);
    }
  }

  crash(): void {
    if (!this.ctx) return;
    this.noiseBurst(0.55, 0.46, "bandpass", 1400, 0.6, 180);
    this.noiseBurst(0.3, 0.3, "lowpass", 420, 0.8, 90);
    this.tone(120, 0.45, "sine", 0.5, 0, 34);
    this.tone(190, 0.3, "square", 0.09, 0, 52);
  }

  click(): void {
    if (!this.ctx) return;
    this.tone(1180, 0.035, "triangle", 0.05);
  }

  upgrade(): void {
    if (!this.ctx) return;
    [659.25, 830.61, 987.77, 1318.5].forEach((f, i) => {
      this.tone(f, 0.22, "triangle", 0.09, i * 0.055);
    });
  }

  denied(): void {
    if (!this.ctx) return;
    this.tone(180, 0.12, "square", 0.045);
    this.tone(140, 0.16, "square", 0.04, 0.09);
  }

  fanfare(): void {
    if (!this.ctx) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this.tone(f, 0.32, "triangle", 0.085, i * 0.11);
    });
  }
}
