import type { WeaponId } from '../config';

export class TrainingAudio {
  private context?: AudioContext;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  unlock(): void {
    this.context ??= new AudioContext();
    if (this.context.state === 'suspended') void this.context.resume();
  }

  shot(weaponId: WeaponId = 'awp'): void {
    const context = this.context;
    if (!context || this.muted) return;
    const profiles: Record<WeaponId, { duration: number; decay: number; startFreq: number; endFreq: number; volume: number; thumpFreq: number; thumpVol: number }> = {
      awp: { duration: 0.36, decay: 0.065, startFreq: 2100, endFreq: 130, volume: 0.65, thumpFreq: 85, thumpVol: 0.25 },
      ak47: { duration: 0.16, decay: 0.032, startFreq: 2800, endFreq: 260, volume: 0.42, thumpFreq: 120, thumpVol: 0.14 },
      m4a1: { duration: 0.11, decay: 0.022, startFreq: 1400, endFreq: 320, volume: 0.24, thumpFreq: 150, thumpVol: 0.06 },
      m4a4: { duration: 0.13, decay: 0.027, startFreq: 2550, endFreq: 310, volume: 0.36, thumpFreq: 135, thumpVol: 0.12 },
      deagle: { duration: 0.24, decay: 0.045, startFreq: 2600, endFreq: 190, volume: 0.52, thumpFreq: 105, thumpVol: 0.2 },
    };
    const p = profiles[weaponId];
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * p.duration), context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (context.sampleRate * p.decay));
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(p.startFreq, context.currentTime);
    filter.frequency.exponentialRampToValueAtTime(p.endFreq, context.currentTime + p.duration);
    const gain = context.createGain();
    gain.gain.setValueAtTime(p.volume, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + p.duration);
    source.connect(filter).connect(gain).connect(context.destination);
    source.start();

    // Subtle low-end punch
    const thump = context.createOscillator();
    const thumpGain = context.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(p.thumpFreq, context.currentTime);
    thump.frequency.exponentialRampToValueAtTime(36, context.currentTime + 0.09);
    thumpGain.gain.setValueAtTime(p.thumpVol, context.currentTime);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.11);
    thump.connect(thumpGain).connect(context.destination);
    thump.start();
    thump.stop(context.currentTime + 0.12);
  }

  tone(frequency: number, duration: number, volume: number, delay = 0): void {
    const context = this.context;
    if (!context || this.muted) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime + delay;
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(gain).connect(context.destination);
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
