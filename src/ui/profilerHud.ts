import type { EffectPoolStats } from '../effects/pools';

export interface ProfilerSnapshot {
  fps: number;
  avgFrameMs: number;
  maxFrameMs: number;
  drawCalls: number;
  triangles: number;
  activeAnimators: number;
  avgStepMs: number;
  lod: { LOD0: number; LOD1: number; LOD2: number; LOD3: number };
  pools: EffectPoolStats;
}

/**
 * Dev-only performance profiler overlay (toggle with P key).
 * Zero DOM/runtime cost in production builds when never enabled.
 */
export class ProfilerHUD {
  private readonly el: HTMLDivElement;
  private visible = false;
  private readonly frameTimes = new Float32Array(60);
  private frameIdx = 0;
  private frameCount = 0;
  private lastRenderAt = 0;

  constructor(initialVisible = false) {
    this.el = document.createElement('div');
    this.el.id = 'dev-profiler-hud';
    this.el.style.cssText = [
      'position:fixed',
      'top:12px',
      'left:12px',
      'z-index:9999',
      'padding:8px 10px',
      'background:rgba(10,14,18,0.82)',
      'color:#d8f0ff',
      'border:1px solid rgba(114,228,255,0.35)',
      'border-radius:6px',
      'font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace',
      'pointer-events:none',
      'white-space:pre',
      'display:none',
    ].join(';');
    document.body.appendChild(this.el);
    this.setVisible(initialVisible);
  }

  get isVisible(): boolean {
    return this.visible;
  }

  toggle(): void {
    this.setVisible(!this.visible);
  }

  setVisible(show: boolean): void {
    this.visible = show;
    this.el.style.display = show ? 'block' : 'none';
  }

  recordFrame(frameMs: number): { avgFrameMs: number; maxFrameMs: number } {
    this.frameTimes[this.frameIdx] = frameMs;
    this.frameIdx = (this.frameIdx + 1) % this.frameTimes.length;
    if (this.frameCount < this.frameTimes.length) this.frameCount++;

    let sum = 0;
    let max = 0;
    for (let i = 0; i < this.frameCount; i++) {
      const v = this.frameTimes[i];
      sum += v;
      if (v > max) max = v;
    }
    return {
      avgFrameMs: this.frameCount > 0 ? sum / this.frameCount : 0,
      maxFrameMs: max,
    };
  }

  update(snap: ProfilerSnapshot, nowMs: number): void {
    if (!this.visible || nowMs - this.lastRenderAt < 100) return;
    this.lastRenderAt = nowMs;
    const p = snap.pools;
    this.el.textContent = [
      `[PROFILER (P)]  FPS: ${snap.fps}  avg: ${snap.avgFrameMs.toFixed(2)}ms  max: ${snap.maxFrameMs.toFixed(2)}ms`,
      `DrawCalls: ${snap.drawCalls}  Tris: ${snap.triangles}`,
      `Animators: ${snap.activeAnimators}  avgStepMs: ${snap.avgStepMs.toFixed(4)}ms`,
      `LOD: L0=${snap.lod.LOD0}  L1=${snap.lod.LOD1}  L2=${snap.lod.LOD2}  L3=${snap.lod.LOD3}`,
      `Pools (used/size [peak]):`,
      `  tracers ${p.tracers.used}/${p.tracers.size} [${p.tracers.peak}]   muzzle ${p.muzzle.used}/${p.muzzle.size} [${p.muzzle.peak}]`,
      `  decals  ${p.decals.used}/${p.decals.size} [${p.decals.peak}]   shells ${p.shells.used}/${p.shells.size} [${p.shells.peak}]`,
      `  damage  ${p.damage.used}/${p.damage.size} [${p.damage.peak}]   dust   ${p.dust.used}/${p.dust.size} [${p.dust.peak}]`,
    ].join('\n');
  }

  dispose(): void {
    this.el.remove();
  }
}
