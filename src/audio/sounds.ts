import type { WeaponId } from '../config';

interface ShotProfile {
  duration: number;
  decay: number;
  startFreq: number;
  endFreq: number;
  noiseVol: number;
  subStart: number;
  subEnd: number;
  subDur: number;
  subVol: number;
  bodyStart: number;
  bodyEnd: number;
  bodyDur: number;
  bodyVol: number;
  tailBoost: number;
  // CS2 acoustic layering: supersonic crack, mechanical action tick, distant tail echo
  crackFreq: number;
  crackQ: number;
  crackDur: number;
  crackVol: number;
  mechFreq: number;
  mechDelay: number;
  mechVol: number;
  echoDur: number;
  echoFreq: number;
  echoVol: number;
}

const SHOT_PROFILES: Record<WeaponId, ShotProfile> = {
  awp: {
    duration: 1.05,
    decay: 0.24,
    startFreq: 980,
    endFreq: 34,
    noiseVol: 0.92,
    subStart: 54,
    subEnd: 14,
    subDur: 0.78,
    subVol: 1.0,
    bodyStart: 122,
    bodyEnd: 24,
    bodyDur: 0.50,
    bodyVol: 0.70,
    tailBoost: 17,
    crackFreq: 1950,
    crackQ: 0.9,
    crackDur: 0.045,
    crackVol: 0.75,
    mechFreq: 980,
    mechDelay: 0.032,
    mechVol: 0.14,
    echoDur: 1.15,
    echoFreq: 420,
    echoVol: 0.34,
  },
  ak47: {
    duration: 0.34,
    decay: 0.068,
    startFreq: 1680,
    endFreq: 78,
    noiseVol: 0.58,
    subStart: 76,
    subEnd: 22,
    subDur: 0.22,
    subVol: 0.78,
    bodyStart: 182,
    bodyEnd: 42,
    bodyDur: 0.14,
    bodyVol: 0.44,
    tailBoost: 10.5,
    crackFreq: 1650,
    crackQ: 1.1,
    crackDur: 0.026,
    crackVol: 0.56,
    mechFreq: 1320,
    mechDelay: 0.022,
    mechVol: 0.16,
    echoDur: 0.42,
    echoFreq: 680,
    echoVol: 0.20,
  },
  m4a1: {
    // CS2 suppressed signature: tight quiet "pfft-thwack", minimal crack, short damped tail
    duration: 0.19,
    decay: 0.042,
    startFreq: 820,
    endFreq: 95,
    noiseVol: 0.34,
    subStart: 70,
    subEnd: 26,
    subDur: 0.14,
    subVol: 0.48,
    bodyStart: 142,
    bodyEnd: 48,
    bodyDur: 0.095,
    bodyVol: 0.26,
    tailBoost: 7,
    crackFreq: 2600,
    crackQ: 1.4,
    crackDur: 0.018,
    crackVol: 0.22,
    mechFreq: 1640,
    mechDelay: 0.016,
    mechVol: 0.12,
    echoDur: 0.14,
    echoFreq: 520,
    echoVol: 0.06,
  },
  m4a4: {
    // CS2 unsuppressed 5.56: snappy bright crack, lighter bass than AK-47, crisp bolt cycle
    duration: 0.26,
    decay: 0.056,
    startFreq: 1620,
    endFreq: 88,
    noiseVol: 0.50,
    subStart: 78,
    subEnd: 25,
    subDur: 0.18,
    subVol: 0.62,
    bodyStart: 194,
    bodyEnd: 46,
    bodyDur: 0.125,
    bodyVol: 0.36,
    tailBoost: 8.5,
    crackFreq: 2150,
    crackQ: 1.1,
    crackDur: 0.022,
    crackVol: 0.52,
    mechFreq: 1500,
    mechDelay: 0.020,
    mechVol: 0.13,
    echoDur: 0.36,
    echoFreq: 760,
    echoVol: 0.16,
  },
  deagle: {
    // CS2 .50 AE cannon: explosive bright crack, punchy chest thump, long metallic echo
    duration: 0.52,
    decay: 0.105,
    startFreq: 1850,
    endFreq: 62,
    noiseVol: 0.68,
    subStart: 68,
    subEnd: 18,
    subDur: 0.34,
    subVol: 0.88,
    bodyStart: 162,
    bodyEnd: 34,
    bodyDur: 0.22,
    bodyVol: 0.48,
    tailBoost: 12,
    crackFreq: 2450,
    crackQ: 1.0,
    crackDur: 0.032,
    crackVol: 0.68,
    mechFreq: 1180,
    mechDelay: 0.026,
    mechVol: 0.16,
    echoDur: 0.68,
    echoFreq: 640,
    echoVol: 0.26,
  },
  katana: {
    duration: 0.22,
    decay: 0.055,
    startFreq: 3200,
    endFreq: 680,
    noiseVol: 0,
    subStart: 100,
    subEnd: 60,
    subDur: 0.05,
    subVol: 0,
    bodyStart: 100,
    bodyEnd: 60,
    bodyDur: 0.05,
    bodyVol: 0,
    tailBoost: 0,
    crackFreq: 1000,
    crackQ: 1,
    crackDur: 0.01,
    crackVol: 0,
    mechFreq: 1000,
    mechDelay: 0,
    mechVol: 0,
    echoDur: 0.01,
    echoFreq: 500,
    echoVol: 0,
  },
};

export class TrainingAudio {
  private context?: AudioContext;
  private master?: DynamicsCompressorNode;
  private inspectBus?: GainNode;
  private windGain?: GainNode;
  private windFilter?: BiquadFilterNode;
  private windStarted = false;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted && this.windGain && this.context) {
      this.windGain.gain.setTargetAtTime(0, this.context.currentTime, 0.05);
    }
  }

  unlock(): void {
    if (!this.context) {
      this.context = new AudioContext();
      const compressor = this.context.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-12, this.context.currentTime);
      compressor.knee.setValueAtTime(14, this.context.currentTime);
      compressor.ratio.setValueAtTime(8, this.context.currentTime);
      compressor.attack.setValueAtTime(0.002, this.context.currentTime);
      compressor.release.setValueAtTime(0.14, this.context.currentTime);
      compressor.connect(this.context.destination);
      this.master = compressor;
    }
    if (this.context.state === 'suspended') void this.context.resume();
  }

  private get output(): AudioNode | undefined {
    return this.master ?? this.context?.destination;
  }

  cancelInspect(): void {
    const context = this.context;
    const bus = this.inspectBus;
    if (!bus || !context) return;
    const now = context.currentTime;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(bus.gain.value, now);
    bus.gain.linearRampToValueAtTime(0, now + 0.02);
    this.inspectBus = undefined;
    window.setTimeout(() => {
      try { bus.disconnect(); } catch { /* ignore */ }
    }, 60);
  }

  private newInspectBus(): AudioNode | undefined {
    this.cancelInspect();
    const context = this.context;
    const out = this.output;
    if (!context || !out) return undefined;
    const bus = context.createGain();
    bus.gain.setValueAtTime(1, context.currentTime);
    bus.connect(out);
    this.inspectBus = bus;
    return bus;
  }

  private noiseBurst(
    duration: number,
    startFreq: number,
    endFreq: number,
    q: number,
    volume: number,
    delay = 0,
    type: BiquadFilterType = 'bandpass',
    decayPow = 2.2,
    dest?: AudioNode,
  ): void {
    const context = this.context;
    const out = dest ?? this.output;
    if (!context || !out || this.muted || volume <= 0) return;
    const start = context.currentTime + delay;
    const len = Math.max(1, Math.ceil(context.sampleRate * duration));
    const buf = context.createBuffer(1, len, context.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decayPow);
    }
    const src = context.createBufferSource();
    src.buffer = buf;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(startFreq, start);
    if (endFreq !== startFreq) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration);
    }
    filter.Q.setValueAtTime(q, start);
    const gain = context.createGain();
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    src.connect(filter).connect(gain).connect(out);
    src.start(start);
  }

  // Real steel-on-steel metallic clack/click (inharmonic high-passed partials + sharp noise transient)
  // Avoids soft triangle sine-like plucks that sound like water droplets.
  private metalClink(freq: number, duration: number, volume: number, delay = 0, dest?: AudioNode): void {
    const context = this.context;
    const out = dest ?? this.output;
    if (!context || !out || this.muted || volume <= 0) return;
    const start = context.currentTime + delay;

    // 1. Sharp broadband metallic impact transient ("clack/tick")
    const clickDur = Math.min(0.032, Math.max(0.012, duration * 0.55));
    this.noiseBurst(clickDur, Math.max(2200, freq * 3.0), Math.max(1200, freq * 1.4), 0.85, volume * 2.4, delay, 'highpass', 3.2, out);

    // 2. Short inharmonic metallic ring (high-passed sawtooth/square cluster — bright, harsh, metallic)
    const hp = context.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(1600, start);
    const ringGain = context.createGain();
    ringGain.gain.setValueAtTime(volume * 0.6, start);
    ringGain.gain.exponentialRampToValueAtTime(0.001, start + Math.min(0.068, duration));
    hp.connect(ringGain).connect(out);

    const ratios = [1.0, 1.47, 2.31, 3.19];
    const base = Math.max(1200, freq * 2.1);
    for (let i = 0; i < ratios.length; i++) {
      const osc = context.createOscillator();
      osc.type = i % 2 === 0 ? 'square' : 'sawtooth';
      osc.frequency.setValueAtTime(base * ratios[i], start);
      const pGain = context.createGain();
      pGain.gain.setValueAtTime(0.30 / (i + 1), start);
      pGain.gain.exponentialRampToValueAtTime(0.001, start + Math.min(0.062, duration * (1 - i * 0.16)));
      osc.connect(pGain).connect(hp);
      osc.start(start);
      osc.stop(start + Math.min(0.072, duration) + 0.01);
    }
  }

  // Crunchy metallic sliding friction (steel bolt/carrier/mag sliding on steel rails)
  private metalScrape(duration: number, centerFreq: number, volume: number, delay = 0, dest?: AudioNode): void {
    // Low-Q gritty rail friction + crisp high metallic hiss (no resonant "water drip" bandpass sweep)
    this.noiseBurst(duration, centerFreq, centerFreq * 1.12, 0.95, volume, delay, 'bandpass', 1.3, dest);
    this.noiseBurst(duration * 0.9, Math.max(3200, centerFreq * 1.85), Math.max(2800, centerFreq * 1.55), 0.7, volume * 0.6, delay + 0.004, 'highpass', 1.4, dest);
  }

  shot(weaponId: WeaponId = 'awp', volumeScale = 1, lowpassHz?: number): void {
    const context = this.context;
    const baseOut = this.output;
    if (!context || !baseOut || this.muted) return;
    const vol = Math.max(0.06, Math.min(1, volumeScale));
    let out: AudioNode = baseOut;
    if (vol < 0.99 || lowpassHz !== undefined) {
      const g = context.createGain();
      g.gain.setValueAtTime(vol, context.currentTime);
      if (lowpassHz !== undefined) {
        const lp = context.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(Math.max(260, lowpassHz), context.currentTime);
        g.connect(lp).connect(baseOut);
      } else {
        g.connect(baseOut);
      }
      out = g;
    }
    if (weaponId === 'katana') {
      const now = context.currentTime;
      const dur = 0.22;
      const buf = context.createBuffer(1, Math.ceil(context.sampleRate * dur), context.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) {
        const t = i / d.length;
        d[i] = (Math.random() * 2 - 1) * Math.sin(t * Math.PI) * Math.exp(-t * 2.8);
      }
      const src = context.createBufferSource();
      src.buffer = buf;
      const bp = context.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(900, now);
      bp.frequency.exponentialRampToValueAtTime(3400, now + dur * 0.42);
      bp.frequency.exponentialRampToValueAtTime(620, now + dur);
      bp.Q.setValueAtTime(1.4, now);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.48, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(bp).connect(gain).connect(out);
      src.start(now);
      // Bright steel ring harmonic
      this.metalClink(1600, 0.14, 0.09, 0.015);
      return;
    }
    const now = context.currentTime;
    const p = SHOT_PROFILES[weaponId];

    // 1. Deep filtered muzzle blast with low-shelf boom
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * p.duration), context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (context.sampleRate * p.decay));
    }
    const source = context.createBufferSource();
    source.buffer = buffer;

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(p.startFreq, now);
    filter.frequency.exponentialRampToValueAtTime(p.endFreq, now + p.duration);

    const bassShelf = context.createBiquadFilter();
    bassShelf.type = 'lowshelf';
    bassShelf.frequency.setValueAtTime(150, now);
    bassShelf.gain.setValueAtTime(p.tailBoost, now);

    const noiseGain = context.createGain();
    noiseGain.gain.setValueAtTime(p.noiseVol, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + p.duration);
    source.connect(filter).connect(bassShelf).connect(noiseGain).connect(out);
    source.start(now);

    // 2. CS2 supersonic transient crack
    this.noiseBurst(p.crackDur, p.crackFreq, p.crackFreq * 0.45, p.crackQ, p.crackVol, 0, 'bandpass', 2.8, out);

    // 3. Heavy sub-bass drop (chest-punch weight)
    const sub = context.createOscillator();
    const subGain = context.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(p.subStart, now);
    sub.frequency.exponentialRampToValueAtTime(p.subEnd, now + p.subDur);
    subGain.gain.setValueAtTime(p.subVol, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + p.subDur);
    sub.connect(subGain).connect(out);
    sub.start(now);
    sub.stop(now + p.subDur + 0.02);

    // 4. Low-mid punch body
    const body = context.createOscillator();
    const bodyFilter = context.createBiquadFilter();
    const bodyGain = context.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(p.bodyStart, now);
    body.frequency.exponentialRampToValueAtTime(p.bodyEnd, now + p.bodyDur);
    bodyFilter.type = 'lowpass';
    bodyFilter.frequency.setValueAtTime(360, now);
    bodyGain.gain.setValueAtTime(p.bodyVol, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + p.bodyDur);
    body.connect(bodyFilter).connect(bodyGain).connect(out);
    body.start(now);
    body.stop(now + p.bodyDur + 0.02);

    // 5. Crisp steel bolt/slide action clack
    this.metalClink(p.mechFreq, 0.036, p.mechVol, p.mechDelay, out);

    // 6. Distant arena echo tail
    this.noiseBurst(p.echoDur, p.echoFreq, Math.max(90, p.echoFreq * 0.35), 0.7, p.echoVol, 0.028, 'lowpass', 1.8, out);
  }

  tone(frequency: number, duration: number, volume: number, delay = 0): void {
    const context = this.context;
    const out = this.output;
    if (!context || !out || this.muted) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime + delay;
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(gain).connect(out);
    oscillator.start(start);
    oscillator.stop(start + duration);
  }

  hit(killed: boolean, headshot = false): void {
    if (headshot) {
      // Crisp CS2-style helmet/headshot metallic "dink"
      this.metalClink(1760, 0.075, 0.14);
      this.tone(2480, 0.045, 0.06, 0.01);
      if (killed) this.tone(1320, 0.10, 0.07, 0.06);
      return;
    }
    this.tone(killed ? 880 : 620, killed ? 0.12 : 0.07, 0.1);
    if (killed) this.tone(1320, 0.1, 0.08, 0.055);
  }

  // CS2-style weapon-specific metallic bolt / charging handle / slide rack (拉栓)
  bolt(weaponId: WeaponId = 'awp', delay = 0): void {
    if (!this.context || !this.output || this.muted) return;
    switch (weaponId) {
      case 'awp':
        // Heavy 4-phase .338 steel bolt: lift clack -> rail scrape back -> rear stop -> forward shove -> lock clunk
        this.metalClink(980, 0.045, 0.16, delay);
        this.metalScrape(0.11, 2100, 0.22, delay + 0.055);
        this.metalClink(820, 0.048, 0.15, delay + 0.16);
        this.metalScrape(0.10, 2350, 0.21, delay + 0.235);
        this.metalClink(1120, 0.058, 0.19, delay + 0.34);
        break;
      case 'ak47':
        // Heavy stamped-steel carrier scrape back + sharp resonant steel spring slam forward
        this.metalScrape(0.12, 2600, 0.26, delay);
        this.metalClink(1280, 0.045, 0.19, delay + 0.025);
        this.metalScrape(0.085, 2900, 0.28, delay + 0.135);
        this.metalClink(1040, 0.062, 0.23, delay + 0.155);
        break;
      case 'm4a1':
      case 'm4a4':
        // Crisp aluminum T-charging handle zip back + bright bolt catch slap
        this.metalScrape(0.085, 3400, 0.22, delay);
        this.metalClink(1580, 0.036, 0.17, delay + 0.025);
        this.metalScrape(0.06, 3600, 0.24, delay + 0.115);
        this.metalClink(1360, 0.048, 0.20, delay + 0.13);
        break;
      case 'deagle':
        // Chunky heavy chrome slide rack back + heavy spring clack forward
        this.metalScrape(0.095, 2400, 0.25, delay);
        this.metalClink(1150, 0.042, 0.20, delay + 0.02);
        this.metalScrape(0.07, 2600, 0.26, delay + 0.12);
        this.metalClink(960, 0.058, 0.24, delay + 0.135);
        break;
      default:
        this.metalClink(980, 0.04, 0.13, delay);
        break;
    }
  }

  scope(): void {
    this.metalClink(1250, 0.028, 0.065);
    this.metalClink(980, 0.03, 0.055, 0.032);
  }

  // Multi-stage CS2 reload foley synced to each weapon's reloadTime & animation phases
  reload(weaponId: WeaponId = 'awp'): void {
    if (!this.context || !this.output || this.muted) return;
    if (this.context.state === 'suspended') void this.context.resume();
    switch (weaponId) {
      case 'awp': // reloadTime: 3.67s
        this.metalClink(920, 0.04, 0.14, 0.55); // mag release latch
        this.metalScrape(0.18, 1800, 0.20, 0.63); // heavy box mag slide out
        this.metalScrape(0.16, 2000, 0.22, 2.15); // fresh mag up into well
        this.metalClink(860, 0.06, 0.20, 2.55); // heavy steel lock-in slap
        this.bolt('awp', 3.08);
        break;
      case 'ak47': // reloadTime: 2.43s
        this.metalClink(1180, 0.038, 0.16, 0.42); // paddle mag release
        this.metalScrape(0.14, 2400, 0.22, 0.49); // rock curved steel mag out
        this.metalScrape(0.15, 2550, 0.24, 1.38); // rock fresh steel mag in
        this.metalClink(1020, 0.055, 0.22, 1.72); // crisp steel mag lock clack
        this.bolt('ak47', 2.04); // underhand reverse-grip pull!
        break;
      case 'm4a1': // reloadTime: 3.07s
      case 'm4a4': // reloadTime: 3.07s
        this.metalClink(1340, 0.032, 0.15, 0.52); // button release
        this.metalScrape(0.13, 2850, 0.19, 0.59); // STANAG mag out
        this.metalScrape(0.14, 3050, 0.21, 1.78); // fresh mag slide in
        this.metalClink(1220, 0.048, 0.20, 2.18); // crisp seating tap
        this.bolt(weaponId, 2.62);
        break;
      case 'deagle': // reloadTime: 2.20s
        this.metalClink(1420, 0.032, 0.15, 0.36); // mag release click
        this.metalScrape(0.11, 2900, 0.19, 0.42); // pistol mag out
        this.metalScrape(0.11, 3100, 0.21, 1.25); // fresh mag slide up
        this.metalClink(1160, 0.05, 0.21, 1.56); // heavy mag base slap
        this.bolt('deagle', 1.84);
        break;
      default:
        break;
    }
  }

  weaponSwitch(): void {
    this.metalClink(1080, 0.032, 0.09);
    this.metalScrape(0.06, 2600, 0.08, 0.025);
  }

  katanaDraw(): void {
    const context = this.context;
    const out = this.output;
    if (!context || !out || this.muted) return;
    const now = context.currentTime;

    // Beat 1: Nukitsuke metallic unsheath scrape (0.04s)
    this.metalScrape(0.32, 3200, 0.22, 0.04);

    // Beat 2: Kaiten 360° wrist spin whoosh (0.38s)
    const spinDur = 0.26;
    const spinBuf = context.createBuffer(1, Math.ceil(context.sampleRate * spinDur), context.sampleRate);
    const spinData = spinBuf.getChannelData(0);
    for (let i = 0; i < spinData.length; i++) {
      const t = i / spinData.length;
      spinData[i] = (Math.random() * 2 - 1) * Math.sin(t * Math.PI);
    }
    const spinSrc = context.createBufferSource();
    spinSrc.buffer = spinBuf;
    const spinBp = context.createBiquadFilter();
    spinBp.type = 'bandpass';
    spinBp.frequency.setValueAtTime(700, now + 0.38);
    spinBp.frequency.exponentialRampToValueAtTime(2600, now + 0.38 + spinDur * 0.48);
    spinBp.frequency.exponentialRampToValueAtTime(900, now + 0.38 + spinDur);
    spinBp.Q.setValueAtTime(1.8, now + 0.38);
    const spinGain = context.createGain();
    spinGain.gain.setValueAtTime(0.26, now + 0.38);
    spinGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38 + spinDur);
    spinSrc.connect(spinBp).connect(spinGain).connect(out);
    spinSrc.start(now + 0.38);

    // Beat 3: Chiburi whip flick steel ring (0.68s)
    this.metalClink(1950, 0.18, 0.11, 0.68);

    // Beat 4: Sheath lock-in click as it tucks to the left side (1.04s)
    this.metalClink(1380, 0.055, 0.12, 1.04);
    this.metalScrape(0.06, 2200, 0.09, 1.08);
  }

  katanaChargeReady(): void {
    const context = this.context;
    const out = this.output;
    if (!context || !out || this.muted) return;
    // Crisp high crystalline steel glint chime signaling 1s sword-qi charge complete
    this.metalClink(1850, 0.14, 0.10, 0);
    this.tone(2640, 0.18, 0.032, 0.03);
    this.tone(3520, 0.16, 0.022, 0.06);
  }

  // Weapon-specific procedural inspect foley synced to GUN_INSPECT_DURATIONS in src/main.ts.
  // Routed through a dedicated inspectBus so firing/scoping/reloading/switching cancels immediately.
  inspect(weaponId: WeaponId): void {
    if (weaponId === 'katana') {
      this.katanaDraw();
      return;
    }
    if (!this.context || !this.output || this.muted) return;
    if (this.context.state === 'suspended') void this.context.resume();
    const bus = this.newInspectBus();
    if (!bus) return;

    const brush = (dur: number, freq: number, vol: number, delay: number): void => {
      this.noiseBurst(dur, freq, freq * 0.72, 0.75, vol, delay, 'bandpass', 1.6, bus);
    };

    switch (weaponId) {
      case 'awp': // 3.40s: scope lift → slow .338 bolt press-check → dramatic side-roll → return
        brush(0.22, 420, 0.10, 0.08); // heavy chassis lift
        this.metalClink(880, 0.036, 0.07, 0.36, bus); // sling/scope mount tick
        this.metalClink(980, 0.044, 0.13, 0.95, bus); // bolt handle lift
        this.metalScrape(0.28, 2000, 0.17, 1.06, bus); // slow bolt slide back
        this.metalClink(800, 0.042, 0.12, 1.40, bus); // rear stop chamber peek
        this.metalScrape(0.26, 2250, 0.16, 1.56, bus); // slow bolt push forward
        this.metalClink(1080, 0.056, 0.16, 1.92, bus); // heavy bolt lock clunk
        brush(0.28, 520, 0.12, 2.22); // dramatic side-roll whoosh
        this.metalClink(1120, 0.032, 0.08, 2.62, bus); // bipod/sling settle
        brush(0.18, 380, 0.09, 3.16); // return to shoulder
        break;
      case 'ak47': // 2.80s: wood tilt → banana-mag rock check → reverse whip → charging-handle peek → return
        brush(0.18, 500, 0.09, 0.08); // wood tilt
        this.metalClink(1160, 0.036, 0.13, 0.60, bus); // paddle latch click
        this.metalScrape(0.12, 2350, 0.15, 0.68, bus); // mag dip down
        this.metalScrape(0.11, 2500, 0.17, 0.95, bus); // rock mag back in
        this.metalClink(1000, 0.050, 0.18, 1.08, bus); // firm steel seating tap
        brush(0.24, 720, 0.13, 1.34); // reverse whip across
        this.metalScrape(0.14, 2650, 0.18, 1.95, bus); // charging handle peek pull
        this.metalClink(1260, 0.040, 0.15, 2.12, bus); // dust-cover carrier snap
        brush(0.16, 440, 0.08, 2.58); // return grip settle
        break;
      case 'm4a1': // 2.70s: suppressor sweep → smooth barrel roll → low collar support → return
        brush(0.28, 620, 0.10, 0.12); // long suppressor sweep
        this.metalClink(1420, 0.026, 0.06, 0.52, bus); // matte aluminum glint tick
        brush(0.30, 560, 0.11, 0.94); // barrel-axis roll
        this.metalClink(1300, 0.032, 0.08, 1.34, bus); // sling swivel tick
        brush(0.18, 460, 0.09, 1.80); // gloved hand support under suppressor
        this.metalClink(1480, 0.036, 0.09, 1.92, bus); // collar tap
        brush(0.16, 420, 0.08, 2.48); // return grip settle
        break;
      case 'm4a4': // 2.60s: tactical cant → rear T-charging handle press-check → vertical flip → return
        brush(0.18, 540, 0.09, 0.08); // tactical cant
        this.metalClink(1520, 0.030, 0.12, 0.58, bus); // charging handle latch
        this.metalScrape(0.14, 3300, 0.16, 0.66, bus); // pull back halfway
        this.metalClink(1340, 0.044, 0.16, 0.96, bus); // crisp bolt-catch slap
        brush(0.26, 760, 0.13, 1.36); // steep vertical barrel-up flip
        this.metalClink(1420, 0.032, 0.08, 1.72, bus); // quad-rail settle tick
        brush(0.18, 440, 0.08, 2.34); // return grip settle
        break;
      case 'deagle': // 2.60s: 360° finger spin → sideways chrome catch → slide press-check → return
        brush(0.22, 1100, 0.11, 0.10); // spin whoosh 1
        this.metalClink(1680, 0.028, 0.09, 0.22, bus); // trigger-guard ring tick
        brush(0.20, 1280, 0.10, 0.44); // spin whoosh 2
        this.metalClink(1080, 0.048, 0.16, 0.90, bus); // heavy chrome catch slap
        brush(0.10, 620, 0.12, 0.92); // palm catch thud
        this.metalScrape(0.14, 2450, 0.18, 1.56, bus); // rear serration pull back
        this.metalClink(1180, 0.038, 0.15, 1.76, bus); // half-rack press-check tick
        this.metalClink(960, 0.052, 0.18, 1.94, bus); // heavy spring return clack
        brush(0.14, 480, 0.08, 2.36); // return grip settle
        break;
      default:
        break;
    }
  }

  // Rising harmonic multi-kill chime for 2K / 3K / 4K / 5K+ streaks
  multiKill(streak: number): void {
    if (!this.context || !this.output || this.muted || streak < 2) return;
    const clamped = Math.min(streak, 6);
    const notes = [523.25, 659.25, 783.99, 987.77, 1174.66, 1396.91]; // C5 E5 G5 B5 D6 F6
    const count = Math.min(clamped, 4);
    const startIdx = Math.max(0, clamped - count);
    for (let i = 0; i < count; i++) {
      const freq = notes[Math.min(notes.length - 1, startIdx + i)];
      this.tone(freq, 0.22 + i * 0.04, 0.075 + i * 0.012, i * 0.065);
    }
    if (streak >= 5) {
      this.metalClink(2200, 0.22, 0.08, 0.24);
    }
  }

  // Subtle speed-scaled footstep tap (distinct metallic deck clank vs. concrete floor)
  footstep(metal: boolean, volumeScale = 1): void {
    if (!this.context || !this.output || this.muted) return;
    const vol = Math.max(0.01, Math.min(1.4, volumeScale));
    if (metal) {
      const base = 180 + Math.random() * 55;
      this.noiseBurst(0.055, base * 3.8, base * 1.9, 1.8, 0.07 * vol, 0, 'bandpass', 3.0);
      this.metalClink(1150 + Math.random() * 180, 0.038, 0.022 * vol, 0);
    } else {
      const base = 120 + Math.random() * 35;
      this.noiseBurst(0.048, base * 4.2, base * 1.5, 1.1, 0.085 * vol, 0, 'lowpass', 3.4);
      this.tone(base * 0.72, 0.035, 0.022 * vol);
    }
  }

  // Heavier landing thud scaled by pre-landing fall speed
  land(metal: boolean, intensity = 1): void {
    if (!this.context || !this.output || this.muted) return;
    const k = Math.max(0.25, Math.min(1.4, intensity));
    if (metal) {
      this.noiseBurst(0.11, 1450, 260, 1.5, 0.16 * k, 0, 'bandpass', 2.4);
      this.metalClink(820, 0.08, 0.055 * k, 0);
      this.tone(92, 0.09, 0.09 * k);
    } else {
      this.noiseBurst(0.095, 520, 110, 0.9, 0.18 * k, 0, 'lowpass', 2.6);
      this.tone(76, 0.085, 0.11 * k);
    }
  }

  // Smoothly scaled high-altitude wind ambience for upper skywalks
  updateWind(level01: number): void {
    const context = this.context;
    const out = this.output;
    if (!context || !out) return;
    const clamped = this.muted ? 0 : Math.max(0, Math.min(1, level01));
    if (!this.windStarted && clamped > 0.01) {
      const len = context.sampleRate * 3;
      const buf = context.createBuffer(1, len, context.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.03 * white) / 1.03; // gentle pink-ish/brownian wind noise
        d[i] = last * 2.2;
      }
      const src = context.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(360, context.currentTime);
      filter.Q.setValueAtTime(0.85, context.currentTime);

      const gain = context.createGain();
      gain.gain.setValueAtTime(0, context.currentTime);

      src.connect(filter).connect(gain).connect(out);
      src.start();
      this.windFilter = filter;
      this.windGain = gain;
      this.windStarted = true;
    }
    if (this.windGain && this.windFilter) {
      const now = context.currentTime;
      const targetGain = clamped * 0.11;
      const targetFreq = 260 + clamped * 440;
      this.windGain.gain.setTargetAtTime(targetGain, now, 0.18);
      this.windFilter.frequency.setTargetAtTime(targetFreq, now, 0.22);
    }
  }

  // Tiny metallic brass shell bounce tink on metal skywalk vs. concrete floor
  shellClink(metal: boolean, intensity = 1): void {
    if (!this.context || !this.output || this.muted) return;
    const k = Math.max(0.2, Math.min(1.2, intensity));
    const freq = (metal ? 3200 : 2100) + Math.random() * 650;
    this.metalClink(freq, 0.042, (metal ? 0.055 : 0.036) * k);
  }

  // Subtle metallic ring cue when firing the last 25% of a magazine
  lowAmmo(): void {
    if (!this.context || !this.output || this.muted) return;
    this.metalClink(2400, 0.045, 0.042, 0.02);
  }

  // Crisp dry-fire click when attempting to shoot an empty magazine
  dryFire(): void {
    if (!this.context || !this.output || this.muted) return;
    this.metalClink(1550, 0.026, 0.09);
  }
}
