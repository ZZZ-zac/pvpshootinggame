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
}

const SHOT_PROFILES: Record<WeaponId, ShotProfile> = {
  awp: {
    duration: 0.85,
    decay: 0.22,
    startFreq: 680,
    endFreq: 38,
    noiseVol: 0.9,
    subStart: 48,
    subEnd: 14,
    subDur: 0.72,
    subVol: 1.0,
    bodyStart: 110,
    bodyEnd: 26,
    bodyDur: 0.45,
    bodyVol: 0.65,
    tailBoost: 16,
  },
  ak47: {
    duration: 0.30,
    decay: 0.068,
    startFreq: 1450,
    endFreq: 76,
    noiseVol: 0.54,
    subStart: 70,
    subEnd: 22,
    subDur: 0.22,
    subVol: 0.74,
    bodyStart: 168,
    bodyEnd: 40,
    bodyDur: 0.15,
    bodyVol: 0.4,
    tailBoost: 10,
  },
  m4a1: {
    duration: 0.21,
    decay: 0.048,
    startFreq: 760,
    endFreq: 90,
    noiseVol: 0.32,
    subStart: 68,
    subEnd: 24,
    subDur: 0.17,
    subVol: 0.52,
    bodyStart: 138,
    bodyEnd: 44,
    bodyDur: 0.115,
    bodyVol: 0.28,
    tailBoost: 8,
  },
  m4a4: {
    duration: 0.25,
    decay: 0.056,
    startFreq: 1380,
    endFreq: 86,
    noiseVol: 0.48,
    subStart: 74,
    subEnd: 23,
    subDur: 0.20,
    subVol: 0.66,
    bodyStart: 172,
    bodyEnd: 42,
    bodyDur: 0.135,
    bodyVol: 0.36,
    tailBoost: 9.5,
  },
  deagle: {
    duration: 0.44,
    decay: 0.098,
    startFreq: 1420,
    endFreq: 66,
    noiseVol: 0.64,
    subStart: 64,
    subEnd: 20,
    subDur: 0.32,
    subVol: 0.84,
    bodyStart: 152,
    bodyEnd: 35,
    bodyDur: 0.22,
    bodyVol: 0.46,
    tailBoost: 11,
  },
  karambit: {
    duration: 0.16,
    decay: 0.04,
    startFreq: 2400,
    endFreq: 750,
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
  },
};

export class TrainingAudio {
  private context?: AudioContext;
  private master?: DynamicsCompressorNode;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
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

  shot(weaponId: WeaponId = 'awp'): void {
    const context = this.context;
    const out = this.output;
    if (!context || !out || this.muted) return;
    if (weaponId === 'karambit') {
      const now = context.currentTime;
      const dur = 0.16;
      const buf = context.createBuffer(1, Math.ceil(context.sampleRate * dur), context.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) {
        const t = i / d.length;
        d[i] = (Math.random() * 2 - 1) * Math.sin(t * Math.PI) * Math.exp(-t * 3.2);
      }
      const src = context.createBufferSource();
      src.buffer = buf;
      const bp = context.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1100, now);
      bp.frequency.exponentialRampToValueAtTime(2900, now + dur * 0.5);
      bp.frequency.exponentialRampToValueAtTime(750, now + dur);
      bp.Q.setValueAtTime(1.8, now);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.45, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(bp).connect(gain).connect(out);
      src.start(now);
      return;
    }
    const now = context.currentTime;
    const p = SHOT_PROFILES[weaponId];

    // 1. Deep filtered noise blast with low-shelf boom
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

    // 2. Heavy sub-bass drop (chest-punch weight)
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

    // 3. Low-mid punch body (gives thick low sound even on laptop/phone speakers)
    const body = context.createOscillator();
    const bodyFilter = context.createBiquadFilter();
    const bodyGain = context.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(p.bodyStart, now);
    body.frequency.exponentialRampToValueAtTime(p.bodyEnd, now + p.bodyDur);
    bodyFilter.type = 'lowpass';
    bodyFilter.frequency.setValueAtTime(320, now);
    bodyGain.gain.setValueAtTime(p.bodyVol, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + p.bodyDur);
    body.connect(bodyFilter).connect(bodyGain).connect(out);
    body.start(now);
    body.stop(now + p.bodyDur + 0.02);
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
      // Crisp CS2-style helmet/headshot "dink"
      this.tone(1760, 0.075, 0.11);
      this.tone(2480, 0.05, 0.07, 0.012);
      if (killed) this.tone(1320, 0.11, 0.08, 0.06);
      return;
    }
    this.tone(killed ? 880 : 620, killed ? 0.12 : 0.07, 0.1);
    if (killed) this.tone(1320, 0.1, 0.08, 0.055);
  }

  bolt(): void {
    this.tone(180, 0.035, 0.08);
    this.tone(130, 0.045, 0.08, 0.07);
  }

  scope(): void {
    this.tone(420, 0.035, 0.05);
    this.tone(310, 0.045, 0.04, 0.035);
  }

  reload(): void {
    this.tone(150, 0.04, 0.06);
    this.tone(210, 0.04, 0.05, 0.18);
  }

  weaponSwitch(): void {
    this.tone(320, 0.03, 0.05);
    this.tone(240, 0.035, 0.05, 0.04);
  }
}
