import * as THREE from 'three';
import { CLIP_CONTRACT, type ClipContractEntry } from './clipContract';
import type { AnimatorDebugSnapshot, CharacterAnimator } from './CharacterAnimator';

/**
 * Lightweight zero-dependency HTML DEV Panel + live Debug Overlay + Clip Preview tab
 * for CharacterAnimator tuning, clip inspection, and stress-testing.
 */
export class AnimationDevPanel {
  readonly container: HTMLDivElement;
  private readonly overlayPre: HTMLPreElement;
  private readonly tuningSection: HTMLDivElement;
  private readonly previewSection: HTMLDivElement;
  private readonly clipListDiv: HTMLDivElement;
  private readonly seamBar: HTMLDivElement;
  private readonly seamMarkerStart: HTMLDivElement;
  private readonly seamMarkerEnd: HTMLDivElement;
  private readonly seamFill: HTMLDivElement;
  private readonly previewStatus: HTMLDivElement;
  private readonly animator: CharacterAnimator;
  private visible = false;

  // Clip preview state (reuses existing TP inspect character; no new renderer/scene)
  private previewAction: THREE.AnimationAction | null = null;
  private previewEntry: ClipContractEntry | null = null;
  private previewPaused = false;
  private previewSpeed = 1.0;
  private showSeamMarkers = true;
  private showGroundPlane = false;
  private groundPlane: THREE.Mesh | null = null;
  private auditScores = new Map<string, number>();

  constructor(animator: CharacterAnimator) {
    this.animator = animator;
    this.container = document.createElement('div');
    this.container.id = 'anim-dev-panel';
    this.container.style.cssText = [
      'position:fixed',
      'top:12px',
      'right:12px',
      'width:320px',
      'max-height:86vh',
      'overflow:auto',
      'background:rgba(14,18,22,0.92)',
      'color:#e6edf3',
      'font:11px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace',
      'border:1px solid #30363d',
      'border-radius:8px',
      'padding:10px',
      'z-index:9999',
      'display:none',
    ].join(';');

    // Tab bar: Tuning (existing) | Clip Preview (new Segment 2.5a)
    const tabBar = document.createElement('div');
    tabBar.style.cssText = 'display:flex;gap:4px;margin-bottom:8px;';
    const mkTab = (label: string, active: boolean) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText = `flex:1;padding:4px 6px;border:1px solid #30363d;border-radius:4px;cursor:pointer;font:inherit;background:${active ? '#1f6feb' : '#21262d'};color:#e6edf3;`;
      return b;
    };
    const tuningTabBtn = mkTab('Tuning', true);
    const previewTabBtn = mkTab('Clip Preview (19)', false);
    tabBar.append(tuningTabBtn, previewTabBtn);
    this.container.appendChild(tabBar);

    this.tuningSection = document.createElement('div');
    this.previewSection = document.createElement('div');
    this.previewSection.style.display = 'none';
    this.container.append(this.tuningSection, this.previewSection);

    tuningTabBtn.onclick = () => {
      this.tuningSection.style.display = 'block';
      this.previewSection.style.display = 'none';
      tuningTabBtn.style.background = '#1f6feb';
      previewTabBtn.style.background = '#21262d';
    };
    previewTabBtn.onclick = () => {
      this.tuningSection.style.display = 'none';
      this.previewSection.style.display = 'block';
      tuningTabBtn.style.background = '#21262d';
      previewTabBtn.style.background = '#1f6feb';
      this.refreshClipList();
    };

    // --- Existing Tuning Section (unchanged) ---
    this.overlayPre = document.createElement('pre');
    this.overlayPre.style.cssText = 'margin:0 0 8px 0;white-space:pre-wrap;color:#7ee787;';
    this.tuningSection.appendChild(this.overlayPre);

    this.addSlider(this.tuningSection, 'idle→walk fade (s)', 0.04, 0.4, 0.01, animator.stateMachine.config.idleToWalkFade, (v) => {
      animator.stateMachine.config.idleToWalkFade = v;
    });
    this.addSlider(this.tuningSection, 'walk→run fade (s)', 0.04, 0.5, 0.01, animator.stateMachine.config.walkToRunFade, (v) => {
      animator.stateMachine.config.walkToRunFade = v;
    });
    this.addSlider(this.tuningSection, 'run→stop fade (s)', 0.04, 0.4, 0.01, animator.stateMachine.config.runToStopFade, (v) => {
      animator.stateMachine.config.runToStopFade = v;
    });
    this.addSlider(this.tuningSection, 'walk ref speed (m/s)', 1.5, 5.0, 0.1, animator.blendSpace.config.walkRefSpeedMps, (v) => {
      animator.blendSpace.config.walkRefSpeedMps = v;
    });
    this.addSlider(this.tuningSection, 'run ref speed (m/s)', 3.5, 8.0, 0.1, animator.blendSpace.config.runRefSpeedMps, (v) => {
      animator.blendSpace.config.runRefSpeedMps = v;
    });
    this.addSlider(this.tuningSection, 'max turn rate (°/s)', 180, 900, 10, animator.procedural.config.maxTurnRateDeg, (v) => {
      animator.procedural.config.maxTurnRateDeg = v;
    });
    this.addSlider(this.tuningSection, 'spring cascade lag (s)', 0.0, 0.08, 0.005, animator.springs.config.cascadeLagSec, (v) => {
      animator.springs.config.cascadeLagSec = v;
    });
    this.addSlider(this.tuningSection, 'breath amp (°)', 0, 4, 0.1, animator.procedural.config.breathAmpDeg, (v) => {
      animator.procedural.config.breathAmpDeg = v;
    });
    this.addSlider(this.tuningSection, 'hit-stop (s)', 0.02, 0.10, 0.005, animator.hitReactions.config.hitStopDurationSec, (v) => {
      animator.hitReactions.config.hitStopDurationSec = v;
    });
    this.addSlider(this.tuningSection, 'hit cooldown (s)', 0.15, 0.60, 0.01, animator.hitReactions.config.cooldownSec, (v) => {
      animator.hitReactions.config.cooldownSec = v;
    });
    this.addCheckbox(this.tuningSection, 'Foot IK Enabled', animator.footIK.config.enabled, (v) => {
      animator.footIK.config.enabled = v;
    });
    this.addCheckbox(this.tuningSection, 'Anti-Slide Guard', animator.blendSpace.config.devAntiSlideGuard, (v) => {
      animator.blendSpace.config.devAntiSlideGuard = v;
    });

    const btn = document.createElement('button');
    btn.textContent = 'Run Stress Test';
    btn.style.cssText = 'width:100%;margin-top:8px;padding:6px;background:#238636;color:#fff;border:0;border-radius:4px;cursor:pointer;';
    btn.onclick = () => {
      const report = this.animator.runStressTest();
      console.table(report);
      this.overlayPre.textContent = `StressTest: nan=${report.nanFound} exploded=${report.explodedRotationFound} stuckHit=${report.stuckHitFound} avg=${report.avgStepMs.toFixed(3)}ms max=${report.maxStepMs.toFixed(3)}ms`;
    };
    this.tuningSection.appendChild(btn);

    // --- New Clip Preview Section (Segment 2.5a) ---
    this.previewStatus = document.createElement('div');
    this.previewStatus.style.cssText = 'color:#7ee787;margin-bottom:6px;font-size:10px;';
    this.previewStatus.textContent = 'Select a procedural clip to preview on TP character.';
    this.previewSection.appendChild(this.previewStatus);

    // Loop seam timeline bar with t=0 and t=duration markers
    this.seamBar = document.createElement('div');
    this.seamBar.style.cssText = 'position:relative;height:12px;background:#21262d;border-radius:3px;margin:4px 0 8px 0;overflow:visible;';
    this.seamFill = document.createElement('div');
    this.seamFill.style.cssText = 'height:100%;width:0%;background:#1f6feb;border-radius:3px;';
    this.seamMarkerStart = document.createElement('div');
    this.seamMarkerStart.title = 't = 0.00s (loop seam start)';
    this.seamMarkerStart.style.cssText = 'position:absolute;left:0;top:-2px;width:2px;height:16px;background:#f85149;';
    this.seamMarkerEnd = document.createElement('div');
    this.seamMarkerEnd.title = 't = duration (loop seam end)';
    this.seamMarkerEnd.style.cssText = 'position:absolute;right:0;top:-2px;width:2px;height:16px;background:#f85149;';
    this.seamBar.append(this.seamFill, this.seamMarkerStart, this.seamMarkerEnd);
    this.previewSection.appendChild(this.seamBar);

    // Controls: Speed (0.25x-2x), Pause/Play, Step -1f / +1f
    this.addSlider(this.previewSection, 'speed (x)', 0.25, 2.0, 0.05, 1.0, (v) => {
      this.previewSpeed = v;
      if (this.previewAction && !this.previewPaused) {
        this.previewAction.setEffectiveTimeScale(v);
      }
    });

    const ctrlRow = document.createElement('div');
    ctrlRow.style.cssText = 'display:flex;gap:4px;margin:6px 0;';
    const mkBtn = (text: string) => {
      const b = document.createElement('button');
      b.textContent = text;
      b.style.cssText = 'flex:1;padding:4px;background:#30363d;color:#e6edf3;border:0;border-radius:4px;cursor:pointer;font:inherit;';
      return b;
    };
    const pauseBtn = mkBtn('Pause');
    const stepBackBtn = mkBtn('◀ -1f');
    const stepFwdBtn = mkBtn('+1f ▶');
    const stopPrevBtn = mkBtn('Exit');
    pauseBtn.onclick = () => {
      this.previewPaused = !this.previewPaused;
      pauseBtn.textContent = this.previewPaused ? 'Play' : 'Pause';
      if (this.previewAction) {
        this.previewAction.paused = this.previewPaused;
        this.previewAction.setEffectiveTimeScale(this.previewPaused ? 0 : this.previewSpeed);
      }
    };
    stepBackBtn.onclick = () => this.stepPreviewFrame(-1);
    stepFwdBtn.onclick = () => this.stepPreviewFrame(1);
    stopPrevBtn.onclick = () => this.exitPreview();
    ctrlRow.append(pauseBtn, stepBackBtn, stepFwdBtn, stopPrevBtn);
    this.previewSection.appendChild(ctrlRow);

    this.addCheckbox(this.previewSection, 'Loop Seam Markers (t=0 / end)', this.showSeamMarkers, (v) => {
      this.showSeamMarkers = v;
      this.seamMarkerStart.style.display = v ? 'block' : 'none';
      this.seamMarkerEnd.style.display = v ? 'block' : 'none';
    });
    this.addCheckbox(this.previewSection, 'Foot-Ground Plane (Y=0)', this.showGroundPlane, (v) => {
      this.showGroundPlane = v;
      this.updateGroundPlaneVisibility();
    });

    this.clipListDiv = document.createElement('div');
    this.clipListDiv.style.cssText = 'max-height:280px;overflow:auto;margin-top:6px;border-top:1px solid #30363d;padding-top:6px;';
    this.previewSection.appendChild(this.clipListDiv);

    void this.loadAuditScores();

    if (typeof document !== 'undefined') {
      document.body.appendChild(this.container);
    }
  }

  private async loadAuditScores(): Promise<void> {
    if (typeof fetch === 'undefined') return;
    try {
      const res = await fetch('./assets/animations/index.json');
      if (!res.ok) return;
      const idx = (await res.json()) as { clips?: Array<{ name: string; file: string }> };
      if (!Array.isArray(idx.clips)) return;
      await Promise.all(
        idx.clips.map(async (item) => {
          const r = await fetch(`./assets/animations/${item.file}`);
          if (!r.ok) return;
          const j = (await r.json()) as { audit?: { minScore?: number } };
          if (typeof j.audit?.minScore === 'number') {
            this.auditScores.set(item.name, j.audit.minScore);
          }
        }),
      );
      this.refreshClipList();
    } catch {
      // Optional metadata fetch
    }
  }

  private refreshClipList(): void {
    this.clipListDiv.innerHTML = '';
    const proceduralEntries = CLIP_CONTRACT.filter(
      (e) => e.source === 'procedural' || e.name === 'stagger_heavy',
    );
    for (const entry of proceduralEntries) {
      const row = document.createElement('button');
      const score = this.auditScores.get(entry.name);
      const scoreTxt = score !== undefined ? `${score}/5` : '–';
      const active = this.previewEntry?.name === entry.name;
      row.textContent = `${entry.name}  | ${entry.duration.toFixed(2)}s | ${entry.loop ? 'loop' : 'once'} | ${scoreTxt}`;
      row.style.cssText = `display:block;width:100%;text-align:left;padding:4px 6px;margin:2px 0;border:0;border-radius:3px;cursor:pointer;font:10px/1.3 ui-monospace,monospace;background:${active ? '#1f6feb' : '#21262d'};color:#e6edf3;`;
      row.onclick = () => this.playIsolatedClip(entry);
      this.clipListDiv.appendChild(row);
    }
  }

  private playIsolatedClip(entry: ClipContractEntry): void {
    const action = this.animator.actions.get(entry.name);
    if (!action) {
      this.previewStatus.textContent = `Missing clip: ${entry.name}`;
      return;
    }
    this.animator.actions.forEach((a) => {
      if (a !== action) a.setEffectiveWeight(0);
    });
    action.reset();
    action.setLoop(entry.loop ? THREE.LoopRepeat : THREE.LoopOnce, entry.loop ? Infinity : 1);
    action.clampWhenFinished = !entry.loop;
    action.enabled = true;
    action.paused = this.previewPaused;
    action.setEffectiveWeight(1);
    action.setEffectiveTimeScale(this.previewPaused ? 0 : this.previewSpeed);
    action.play();
    this.previewAction = action;
    this.previewEntry = entry;
    this.previewStatus.textContent = `Preview: ${entry.name} (${entry.duration.toFixed(2)}s, ${entry.loop ? 'loop' : 'one-shot'})`;
    this.refreshClipList();
  }

  private stepPreviewFrame(dir: -1 | 1): void {
    if (!this.previewAction || !this.previewEntry) return;
    const dt = 1 / 30;
    const dur = Math.max(0.001, this.previewEntry.duration);
    let next = this.previewAction.time + dir * dt;
    if (this.previewEntry.loop) {
      next = ((next % dur) + dur) % dur;
    } else {
      next = Math.max(0, Math.min(dur, next));
    }
    this.previewPaused = true;
    this.previewAction.paused = true;
    this.previewAction.time = next;
    this.animator.mixer.update(0);
    this.seamFill.style.width = `${Math.min(100, (next / dur) * 100).toFixed(1)}%`;
    this.previewStatus.textContent = `Step: ${this.previewEntry.name} t=${next.toFixed(3)}s / ${dur.toFixed(2)}s`;
  }

  private exitPreview(): void {
    this.previewAction = null;
    this.previewEntry = null;
    this.previewPaused = false;
    this.seamFill.style.width = '0%';
    this.previewStatus.textContent = 'Exited preview; live state machine active.';
    this.refreshClipList();
  }

  private updateGroundPlaneVisibility(): void {
    if (!this.showGroundPlane) {
      if (this.groundPlane) this.groundPlane.visible = false;
      return;
    }
    if (!this.groundPlane) {
      const geo = new THREE.PlaneGeometry(160, 160);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x3fb950,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.groundPlane = new THREE.Mesh(geo, mat);
      this.groundPlane.name = 'AnimPreview_GroundPlane_Y0';
      const parent = this.animator.root.parent ?? this.animator.root;
      parent.add(this.groundPlane);
    }
    this.groundPlane.visible = true;
  }

  private addSlider(parent: HTMLElement, label: string, min: number, max: number, step: number, value: number, onChange: (v: number) => void): void {
    const row = document.createElement('label');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;margin:4px 0;';
    const txt = document.createElement('span');
    txt.textContent = `${label}: ${value.toFixed(2)}`;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.style.width = '110px';
    input.oninput = () => {
      const v = Number(input.value);
      txt.textContent = `${label}: ${v.toFixed(2)}`;
      onChange(v);
    };
    row.append(txt, input);
    parent.appendChild(row);
  }

  private addCheckbox(parent: HTMLElement, label: string, checked: boolean, onChange: (v: boolean) => void): void {
    const row = document.createElement('label');
    row.style.cssText = 'display:flex;align-items:center;gap:6px;margin:4px 0;cursor:pointer;';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.onchange = () => onChange(input.checked);
    const txt = document.createElement('span');
    txt.textContent = label;
    row.append(input, txt);
    parent.appendChild(row);
  }

  toggle(force?: boolean): void {
    this.visible = force ?? !this.visible;
    this.container.style.display = this.visible ? 'block' : 'none';
    if (!this.visible && this.groundPlane) {
      this.groundPlane.visible = false;
    } else if (this.visible && this.showGroundPlane) {
      this.updateGroundPlaneVisibility();
    }
  }

  updateOverlay(snap: AnimatorDebugSnapshot): void {
    if (!this.visible) return;
    if (this.previewAction && this.previewEntry) {
      const dur = Math.max(0.001, this.previewEntry.duration);
      const t = Math.max(0, Math.min(dur, this.previewAction.time % (this.previewEntry.loop ? dur : dur + 1)));
      this.seamFill.style.width = `${Math.min(100, (t / dur) * 100).toFixed(1)}%`;
    }
    this.overlayPre.textContent =
      `state: ${snap.state} | hit: ${snap.hitPhase} (cd ${snap.hitCooldownSec.toFixed(2)}s)\n` +
      `speed: ${snap.planarSpeedMps.toFixed(2)} / target ${snap.targetSpeedMps.toFixed(2)} m/s\n` +
      `weights I/W/R: ${snap.weightIdle.toFixed(2)} / ${snap.weightWalk.toFixed(2)} / ${snap.weightRun.toFixed(2)}\n` +
      `timeScale W/R/M: ${snap.timeScaleWalk.toFixed(2)} / ${snap.timeScaleRun.toFixed(2)} / ${snap.mixerTimeScale.toFixed(2)}\n` +
      `footIK L/R: ${snap.footIKLeftDist.toFixed(2)} / ${snap.footIKRightDist.toFixed(2)} u\n` +
      `dt: ${snap.frameDeltaMs.toFixed(2)}ms | anim: ${snap.updateCostMs.toFixed(3)}ms | springs: ${snap.primarySpringCount}`;
  }
}
