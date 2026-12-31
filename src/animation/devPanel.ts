import * as THREE from 'three';
import { CLIP_CONTRACT, type ClipContractEntry, type ClipGroup } from './clipContract';
import { getClipAuditScores } from './clipLoader';
import type { AnimatorDebugSnapshot, CharacterAnimator } from './CharacterAnimator';
import { defaultSpringConfig, type GarmentGroup } from './springBones';
import { applyAllTuning, asteriaMapsStatus, asteriaMapsTuning, setGltRamp } from '../render/asteriaMaps';
import { contactShadowState } from '../render/contactShadow';

/**
 * Lightweight zero-dependency HTML DEV Panel + live Debug Overlay + Clip Preview tab
 * for CharacterAnimator tuning, clip inspection, and stress-testing.
 */
export class AnimationDevPanel {
  readonly container: HTMLDivElement;
  private readonly overlayPre: HTMLPreElement;
  private readonly tuningSection: HTMLDivElement;
  private readonly previewSection: HTMLDivElement;
  private readonly physicsSection: HTMLDivElement;
  private readonly renderSection: HTMLDivElement;
  private readonly renderStatus: HTMLDivElement;
  private readonly physicsTelemetryPre: HTMLPreElement;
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
  private previewBaseIdleAction: THREE.AnimationAction | null = null;
  private previewEntry: ClipContractEntry | null = null;
  private previewPaused = false;
  private previewSpeed = 1.0;
  private showSeamMarkers = true;
  private showGroundPlane = false;
  private showWeaponPlaceholder = true;
  private groundPlane: THREE.Mesh | null = null;
  private weaponPlaceholder: THREE.Group | null = null;
  private weaponPlaceholderGroup: ClipGroup | null = null;
  private auditScores = new Map<string, number>();

  // Physics debugger wireframe state (WP 2.3 — zero cost when toggled off)
  private showCapsuleWireframes = false;
  private showChainWireframes = false;
  private capsuleDebugGroup: THREE.Group | null = null;
  private capsuleDebugMeshes: THREE.LineSegments[] = [];
  private chainDebugLines: THREE.LineSegments | null = null;
  private chainDebugPositions: Float32Array | null = null;
  private weftDebugLines: THREE.LineSegments | null = null;
  private weftDebugPositions: Float32Array | null = null;
  private readonly _dbgUp = new THREE.Vector3(0, 1, 0);
  private readonly _dbgDir = new THREE.Vector3();
  private readonly _dbgMid = new THREE.Vector3();
  private readonly _dbgQ = new THREE.Quaternion();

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

    // Tab bar: Tuning (existing) | Clip Preview (34 clips)
    const tabBar = document.createElement('div');
    tabBar.style.cssText = 'display:flex;gap:4px;margin-bottom:8px;';
    const mkTab = (label: string, active: boolean) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText = `flex:1;padding:4px 6px;border:1px solid #30363d;border-radius:4px;cursor:pointer;font:inherit;background:${active ? '#1f6feb' : '#21262d'};color:#e6edf3;`;
      return b;
    };
    const tuningTabBtn = mkTab('Tuning', true);
    const previewTabBtn = mkTab(`Clip Preview (${CLIP_CONTRACT.length})`, false);
    const physicsTabBtn = mkTab('Physics', false);
    const renderTabBtn = mkTab('Render', false);
    tabBar.append(tuningTabBtn, previewTabBtn, physicsTabBtn, renderTabBtn);
    this.container.appendChild(tabBar);

    this.tuningSection = document.createElement('div');
    this.previewSection = document.createElement('div');
    this.previewSection.style.display = 'none';
    this.physicsSection = document.createElement('div');
    this.physicsSection.style.display = 'none';
    this.renderSection = document.createElement('div');
    this.renderSection.style.display = 'none';
    this.container.append(this.tuningSection, this.previewSection, this.physicsSection, this.renderSection);

    const selectTab = (tab: 'tuning' | 'preview' | 'physics' | 'render') => {
      this.tuningSection.style.display = tab === 'tuning' ? 'block' : 'none';
      this.previewSection.style.display = tab === 'preview' ? 'block' : 'none';
      this.physicsSection.style.display = tab === 'physics' ? 'block' : 'none';
      this.renderSection.style.display = tab === 'render' ? 'block' : 'none';
      tuningTabBtn.style.background = tab === 'tuning' ? '#1f6feb' : '#21262d';
      previewTabBtn.style.background = tab === 'preview' ? '#1f6feb' : '#21262d';
      physicsTabBtn.style.background = tab === 'physics' ? '#1f6feb' : '#21262d';
      renderTabBtn.style.background = tab === 'render' ? '#1f6feb' : '#21262d';
      if (tab === 'preview') this.refreshClipList();
      if (tab === 'render') this.refreshRenderStatus();
    };

    tuningTabBtn.onclick = () => selectTab('tuning');
    previewTabBtn.onclick = () => selectTab('preview');
    physicsTabBtn.onclick = () => selectTab('physics');
    renderTabBtn.onclick = () => selectTab('render');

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
    this.addCheckbox(this.tuningSection, 'Foot Locking', animator.footIK.config.footLock, (v) => {
      animator.footIK.config.footLock = v;
    });
    this.addCheckbox(this.tuningSection, 'Ramp Normal Align', animator.footIK.config.slopeAlign, (v) => {
      animator.footIK.config.slopeAlign = v;
    });
    this.addSlider(this.tuningSection, 'max slope (deg)', 10, 50, 1, animator.footIK.config.maxSlopeDeg, (v) => {
      animator.footIK.config.maxSlopeDeg = v;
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

    // --- Clip Preview Section (34 clips grouped) ---
    this.previewStatus = document.createElement('div');
    this.previewStatus.style.cssText = 'color:#7ee787;margin-bottom:6px;font-size:10px;white-space:pre-wrap;';
    this.previewStatus.textContent = 'Select any of the 34 clips to preview on TP character.';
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
      if (this.previewBaseIdleAction) {
        this.previewBaseIdleAction.paused = this.previewPaused;
        this.previewBaseIdleAction.setEffectiveTimeScale(this.previewPaused ? 0 : this.previewSpeed);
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
    this.addCheckbox(this.previewSection, 'Preview Weapon Mesh (hand_r)', this.showWeaponPlaceholder, (v) => {
      this.showWeaponPlaceholder = v;
      this.updateWeaponPlaceholder(this.previewEntry);
    });

    this.clipListDiv = document.createElement('div');
    this.clipListDiv.style.cssText = 'max-height:300px;overflow:auto;margin-top:6px;border-top:1px solid #30363d;padding-top:6px;';
    this.previewSection.appendChild(this.clipListDiv);

    // --- Physics Debugger Section (WP 2.3) ---
    this.physicsTelemetryPre = document.createElement('pre');
    this.physicsTelemetryPre.style.cssText = 'margin:0 0 8px 0;white-space:pre-wrap;color:#79c0ff;';
    this.physicsSection.appendChild(this.physicsTelemetryPre);

    this.addCheckbox(this.physicsSection, 'Body Collisions Enabled', animator.springs.config.collisionsEnabled, (v) => {
      animator.springs.config.collisionsEnabled = v;
    });
    this.addCheckbox(this.physicsSection, 'Wireframe Collision Capsules', this.showCapsuleWireframes, (v) => {
      this.showCapsuleWireframes = v;
      this.syncPhysicsDebugVisibility();
    });
    this.addCheckbox(this.physicsSection, 'Wireframe Verlet Chains + Weft', this.showChainWireframes, (v) => {
      this.showChainWireframes = v;
      this.syncPhysicsDebugVisibility();
    });

    this.addSlider(this.physicsSection, 'global wind amp', 0.0, 3.0, 0.05, animator.springs.config.windAmplitude, (v) => {
      animator.springs.config.windAmplitude = v;
    });
    this.addSlider(this.physicsSection, 'global cone scale', 0.25, 1.75, 0.05, animator.springs.config.coneAngleScale, (v) => {
      animator.springs.config.coneAngleScale = v;
    });

    // Per-garment selector + live material sliders
    const garmentGroups: GarmentGroup[] = ['cape', 'hair', 'bangs', 'tape', 'skirt', 'jacket', 'top', 'pifeng', 'collar'];
    let selectedGroup: GarmentGroup = 'cape';
    const grpRow = document.createElement('label');
    grpRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;margin:8px 0 4px 0;border-top:1px solid #30363d;padding-top:6px;';
    const grpLbl = document.createElement('span');
    grpLbl.textContent = 'Garment Preset:';
    grpLbl.style.color = '#f0b429';
    const grpSel = document.createElement('select');
    grpSel.style.cssText = 'background:#21262d;color:#e6edf3;border:1px solid #30363d;border-radius:4px;padding:2px 4px;font:inherit;';
    for (const g of garmentGroups) {
      const opt = document.createElement('option');
      opt.value = g;
      opt.textContent = g.toUpperCase();
      grpSel.appendChild(opt);
    }
    grpRow.append(grpLbl, grpSel);
    this.physicsSection.appendChild(grpRow);

    const mkDynamicSlider = (
      label: string,
      min: number,
      max: number,
      step: number,
      getter: () => number,
      setter: (v: number) => void,
    ) => {
      const row = document.createElement('label');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;margin:4px 0;';
      const txt = document.createElement('span');
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.style.width = '110px';
      const refresh = () => {
        const v = getter();
        input.value = String(v);
        txt.textContent = `${label}: ${v.toFixed(2)}`;
      };
      input.oninput = () => {
        const v = Number(input.value);
        txt.textContent = `${label}: ${v.toFixed(2)}`;
        setter(v);
      };
      refresh();
      row.append(txt, input);
      this.physicsSection.appendChild(row);
      return refresh;
    };

    const refreshers = [
      mkDynamicSlider('stiffness', 5, 95, 1, () => animator.springs.config.perGroup[selectedGroup].stiffness, (v) => {
        animator.springs.config.perGroup[selectedGroup].stiffness = v;
      }),
      mkDynamicSlider('drag / damping', 1.5, 14.0, 0.2, () => animator.springs.config.perGroup[selectedGroup].damping, (v) => {
        animator.springs.config.perGroup[selectedGroup].damping = v;
      }),
      mkDynamicSlider('gravity scale', 0.0, 2.0, 0.05, () => animator.springs.config.perGroup[selectedGroup].gravityScale, (v) => {
        animator.springs.config.perGroup[selectedGroup].gravityScale = v;
      }),
      mkDynamicSlider('wind scale', 0.0, 3.5, 0.05, () => animator.springs.config.perGroup[selectedGroup].windScale, (v) => {
        animator.springs.config.perGroup[selectedGroup].windScale = v;
      }),
      mkDynamicSlider('cone clamp (rad)', 0.06, 1.10, 0.02, () => animator.springs.config.perGroup[selectedGroup].maxAngleRad, (v) => {
        animator.springs.config.perGroup[selectedGroup].maxAngleRad = v;
      }),
      mkDynamicSlider('weft cohesion', 0.0, 0.55, 0.02, () => animator.springs.config.perGroup[selectedGroup].weftCohesion, (v) => {
        animator.springs.config.perGroup[selectedGroup].weftCohesion = v;
      }),
    ];
    grpSel.onchange = () => {
      selectedGroup = grpSel.value as GarmentGroup;
      for (const r of refreshers) r();
    };

    const resetPhysBtn = document.createElement('button');
    resetPhysBtn.textContent = 'Reset Material Presets';
    resetPhysBtn.style.cssText = 'width:100%;margin-top:8px;padding:5px;background:#30363d;color:#e6edf3;border:0;border-radius:4px;cursor:pointer;font:inherit;';
    resetPhysBtn.onclick = () => {
      const def = defaultSpringConfig();
      animator.springs.config.windAmplitude = def.windAmplitude;
      animator.springs.config.coneAngleScale = def.coneAngleScale;
      for (const g of garmentGroups) {
        Object.assign(animator.springs.config.perGroup[g], def.perGroup[g]);
      }
      for (const r of refreshers) r();
    };
    this.physicsSection.appendChild(resetPhysBtn);

    // --- Render Section (WP 4.1: Asteria PBR/Toon maps + contact shadow) ---
    this.renderStatus = document.createElement('div');
    this.renderStatus.style.cssText = 'color:#7ee787;margin-bottom:6px;white-space:pre-wrap;font-size:10px;';
    this.renderSection.appendChild(this.renderStatus);
    const tuning = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void) => {
      this.addSlider(this.renderSection, label, min, max, step, get(), (v) => {
        set(v);
        applyAllTuning();
      });
    };
    this.addCheckbox(this.renderSection, 'Asteria maps (AO / spec / ring)', asteriaMapsTuning.enabled, (v) => {
      asteriaMapsTuning.enabled = v;
      applyAllTuning();
    });
    tuning('AO strength', 0, 1, 0.02, () => asteriaMapsTuning.aoStrength, (v) => (asteriaMapsTuning.aoStrength = v));
    tuning('cel-spec strength', 0, 1.5, 0.02, () => asteriaMapsTuning.specStrength, (v) => (asteriaMapsTuning.specStrength = v));
    tuning('cel-spec threshold', 0.2, 0.9, 0.01, () => asteriaMapsTuning.specThreshold, (v) => (asteriaMapsTuning.specThreshold = v));
    tuning('hair ring strength', 0, 2, 0.02, () => asteriaMapsTuning.hairStrength, (v) => (asteriaMapsTuning.hairStrength = v));
    tuning('hair ring band lo', 0, 0.9, 0.01, () => asteriaMapsTuning.hairBandLo, (v) => (asteriaMapsTuning.hairBandLo = v));
    tuning('hair ring band hi', 0.05, 1, 0.01, () => asteriaMapsTuning.hairBandHi, (v) => (asteriaMapsTuning.hairBandHi = v));
    this.addCheckbox(this.renderSection, 'GF2 LUT ramp (vs procedural)', asteriaMapsTuning.useGltRamp, (v) => setGltRamp(v));
    this.addCheckbox(this.renderSection, 'Ground contact shadow', contactShadowState.enabled, (v) => {
      contactShadowState.enabled = v;
    });

    void this.loadAuditScores();

    if (typeof document !== 'undefined') {
      document.body.appendChild(this.container);
    }
  }

  private async loadAuditScores(): Promise<void> {
    const cached = getClipAuditScores();
    cached.forEach((score, name) => this.auditScores.set(name, score));
    this.refreshClipList();
  }

  private refreshRenderStatus(): void {
    const s = asteriaMapsStatus;
    const t = asteriaMapsTuning;
    this.renderStatus.textContent =
      `asteria maps: ${s.loaded ? 'loaded' : s.failed ? 'FAILED (procedural ramp)' : 'loading'}\n` +
      `materials bound: ${s.bound} / registered ${s.registered}\n` +
      `AO ${t.aoStrength.toFixed(2)} | spec ${t.specStrength.toFixed(2)}@${t.specThreshold.toFixed(2)}\n` +
      `ring ${t.hairStrength.toFixed(2)} band ${t.hairBandLo.toFixed(2)}-${t.hairBandHi.toFixed(2)}\n` +
      `GF2 ramp: ${t.useGltRamp ? 'ON' : 'procedural'} | contact shadow: ${contactShadowState.enabled ? 'ON' : 'OFF'}`;
  }

  private refreshClipList(): void {
    this.clipListDiv.innerHTML = '';
    const groups: ClipGroup[] = ['locomotion', 'hit', 'sniper', 'rifle'];
    for (const grp of groups) {
      const entries = CLIP_CONTRACT.filter((e) => e.group === grp);
      if (entries.length === 0) continue;
      const header = document.createElement('div');
      header.textContent = `${grp.toUpperCase()} (${entries.length})`;
      header.style.cssText = 'color:#8b949e;font-weight:bold;margin:6px 0 2px 0;padding:2px 4px;border-bottom:1px solid #30363d;font-size:10px;';
      this.clipListDiv.appendChild(header);
      for (const entry of entries) {
        const row = document.createElement('button');
        const score = this.auditScores.get(entry.name) ?? getClipAuditScores().get(entry.name);
        const scoreTxt = score !== undefined ? `${score}/5` : '–';
        const tag = entry.layer === 'upper-body-additive' ? 'add' : entry.layer === 'full-body' ? 'full' : 'low';
        const active = this.previewEntry?.name === entry.name;
        row.textContent = `${entry.name} | ${entry.duration.toFixed(2)}s | ${entry.loop ? 'loop' : 'once'} | ${tag} | ${scoreTxt}`;
        row.style.cssText = `display:block;width:100%;text-align:left;padding:4px 6px;margin:2px 0;border:0;border-radius:3px;cursor:pointer;font:10px/1.3 ui-monospace,monospace;background:${active ? '#1f6feb' : '#21262d'};color:#e6edf3;`;
        row.onclick = () => this.playIsolatedClip(entry);
        this.clipListDiv.appendChild(row);
      }
    }
  }

  private playIsolatedClip(entry: ClipContractEntry): void {
    const action = this.animator.actions.get(entry.name);
    if (!action) {
      this.previewStatus.textContent = `Missing clip: ${entry.name}`;
      return;
    }
    const isAdditive = entry.layer === 'upper-body-additive';
    const idleAction = isAdditive ? (this.animator.actions.get('idle') ?? null) : null;

    this.animator.actions.forEach((a) => {
      if (a !== action && a !== idleAction) {
        a.setEffectiveWeight(0);
        a.enabled = false;
      }
    });

    if (idleAction && idleAction !== action) {
      idleAction.reset();
      idleAction.setLoop(THREE.LoopRepeat, Infinity);
      idleAction.enabled = true;
      idleAction.paused = this.previewPaused;
      idleAction.setEffectiveWeight(1);
      idleAction.setEffectiveTimeScale(this.previewPaused ? 0 : this.previewSpeed);
      idleAction.play();
    }
    this.previewBaseIdleAction = idleAction;

    action.reset();
    action.setLoop(entry.loop ? THREE.LoopRepeat : THREE.LoopOnce, entry.loop ? Infinity : 1);
    action.clampWhenFinished = !entry.loop;
    action.blendMode = isAdditive ? THREE.AdditiveAnimationBlendMode : THREE.NormalAnimationBlendMode;
    action.enabled = true;
    action.paused = this.previewPaused;
    action.setEffectiveWeight(1);
    action.setEffectiveTimeScale(this.previewPaused ? 0 : this.previewSpeed);
    action.play();

    this.previewAction = action;
    this.previewEntry = entry;
    this.updateWeaponPlaceholder(entry);

    const addNote = isAdditive ? '\nadditive — applied on top of idle' : '';
    this.previewStatus.textContent = `Preview: ${entry.name} (${entry.duration.toFixed(2)}s, ${entry.loop ? 'loop' : 'one-shot'}, ${entry.layer})${addNote}`;
    this.refreshClipList();
  }

  private updateWeaponPlaceholder(entry: ClipContractEntry | null): void {
    const wantedGroup: ClipGroup | null =
      this.showWeaponPlaceholder &&
      entry &&
      (entry.group === 'sniper' || entry.group === 'rifle')
        ? entry.group
        : null;

    if (!wantedGroup) {
      if (this.weaponPlaceholder && this.weaponPlaceholder.parent) {
        this.weaponPlaceholder.parent.remove(this.weaponPlaceholder);
      }
      return;
    }

    const handR = this.animator.root.getObjectByName('hand_r');
    if (!handR) return;

    if (this.weaponPlaceholderGroup !== wantedGroup || !this.weaponPlaceholder) {
      if (this.weaponPlaceholder && this.weaponPlaceholder.parent) {
        this.weaponPlaceholder.parent.remove(this.weaponPlaceholder);
      }
      const grp = new THREE.Group();
      grp.name = `AnimPreview_Placeholder_${wantedGroup}`;
      const mat = new THREE.MeshBasicMaterial({
        color: wantedGroup === 'sniper' ? 0x58a6ff : 0xf0883e,
        wireframe: false,
        transparent: true,
        opacity: 0.78,
      });

      if (wantedGroup === 'sniper') {
        // 120 cm box in model-space metres (1.20 m)
        const geo = new THREE.BoxGeometry(0.06, 0.12, 1.20);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(0, 0, 0.40);
        grp.add(mesh);
      } else {
        // 80 cm box in model-space metres (0.80 m)
        const geo = new THREE.BoxGeometry(0.055, 0.11, 0.80);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(0, 0, 0.25);
        grp.add(mesh);
      }

      this.weaponPlaceholder = grp;
      this.weaponPlaceholderGroup = wantedGroup;
    }

    if (this.weaponPlaceholder.parent !== handR) {
      handR.add(this.weaponPlaceholder);
    }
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
    if (this.previewBaseIdleAction) {
      this.previewBaseIdleAction.paused = true;
    }
    this.animator.mixer.update(0);
    this.seamFill.style.width = `${Math.min(100, (next / dur) * 100).toFixed(1)}%`;
    const addNote = this.previewEntry.layer === 'upper-body-additive' ? '\nadditive — applied on top of idle' : '';
    this.previewStatus.textContent = `Step: ${this.previewEntry.name} t=${next.toFixed(3)}s / ${dur.toFixed(2)}s${addNote}`;
  }

  private exitPreview(): void {
    if (this.previewAction) {
      this.previewAction.blendMode = THREE.NormalAnimationBlendMode;
      this.previewAction.setEffectiveWeight(0);
      this.previewAction.enabled = false;
    }
    const idle = this.animator.actions.get('idle');
    const walk = this.animator.actions.get('walk');
    const run = this.animator.actions.get('run');
    if (idle) idle.enabled = true;
    if (walk) walk.enabled = true;
    if (run) run.enabled = true;
    this.previewAction = null;
    this.previewBaseIdleAction = null;
    this.previewEntry = null;
    this.previewPaused = false;
    this.updateWeaponPlaceholder(null);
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

  /** Resolves scene root above character so world-space debug wireframes align 1:1. */
  private getDebugSceneRoot(): THREE.Object3D {
    let obj: THREE.Object3D = this.animator.root;
    while (obj.parent) obj = obj.parent;
    return obj;
  }

  private syncPhysicsDebugVisibility(): void {
    const sceneRoot = this.getDebugSceneRoot();

    // 1) Body collision capsule wireframes
    if (this.showCapsuleWireframes && this.visible) {
      if (!this.capsuleDebugGroup) {
        this.capsuleDebugGroup = new THREE.Group();
        this.capsuleDebugGroup.name = 'AnimDebug_BodyCapsules';
        const mat = new THREE.LineBasicMaterial({ color: 0x39c5cf, depthTest: false, transparent: true, opacity: 0.78 });
        this.capsuleDebugMeshes = [];
        for (let i = 0; i < this.animator.springs.capsules.length; i++) {
          const cap = this.animator.springs.capsules[i];
          const geo = new THREE.CapsuleGeometry(cap.radius, Math.max(0.01, cap.pA.distanceTo(cap.pB)), 4, 8);
          const wire = new THREE.LineSegments(new THREE.WireframeGeometry(geo), mat);
          wire.renderOrder = 999;
          geo.dispose();
          this.capsuleDebugGroup.add(wire);
          this.capsuleDebugMeshes.push(wire);
        }
        sceneRoot.add(this.capsuleDebugGroup);
      }
      this.capsuleDebugGroup.visible = true;
    } else if (this.capsuleDebugGroup) {
      this.capsuleDebugGroup.visible = false;
    }

    // 2) Verlet chain + weft wireframes (single pooled Float32Array per layer, zero allocs/frame)
    if (this.showChainWireframes && this.visible) {
      if (!this.chainDebugLines) {
        let totalSegs = 0;
        for (const c of this.animator.springs.chains) totalSegs += Math.max(0, c.nodes.length - 1);
        this.chainDebugPositions = new Float32Array(Math.max(1, totalSegs) * 6);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(this.chainDebugPositions, 3));
        const mat = new THREE.LineBasicMaterial({ color: 0xf0b429, depthTest: false, transparent: true, opacity: 0.9 });
        this.chainDebugLines = new THREE.LineSegments(geo, mat);
        this.chainDebugLines.name = 'AnimDebug_VerletChains';
        this.chainDebugLines.frustumCulled = false;
        this.chainDebugLines.renderOrder = 1000;
        sceneRoot.add(this.chainDebugLines);
      }
      this.chainDebugLines.visible = true;

      if (!this.weftDebugLines && this.animator.springs.weftLinks.length > 0) {
        this.weftDebugPositions = new Float32Array(this.animator.springs.weftLinks.length * 6);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(this.weftDebugPositions, 3));
        const mat = new THREE.LineBasicMaterial({ color: 0xd2a8ff, depthTest: false, transparent: true, opacity: 0.65 });
        this.weftDebugLines = new THREE.LineSegments(geo, mat);
        this.weftDebugLines.name = 'AnimDebug_VerletWeft';
        this.weftDebugLines.frustumCulled = false;
        this.weftDebugLines.renderOrder = 1000;
        sceneRoot.add(this.weftDebugLines);
      }
      if (this.weftDebugLines) this.weftDebugLines.visible = true;
    } else {
      if (this.chainDebugLines) this.chainDebugLines.visible = false;
      if (this.weftDebugLines) this.weftDebugLines.visible = false;
    }
  }

  private updatePhysicsDebugWireframes(): void {
    if (this.showCapsuleWireframes && this.capsuleDebugGroup && this.capsuleDebugGroup.visible) {
      const caps = this.animator.springs.capsules;
      for (let i = 0; i < caps.length && i < this.capsuleDebugMeshes.length; i++) {
        const cap = caps[i];
        const mesh = this.capsuleDebugMeshes[i];
        this._dbgMid.copy(cap.pA).add(cap.pB).multiplyScalar(0.5);
        mesh.position.copy(this._dbgMid);
        this._dbgDir.copy(cap.pB).sub(cap.pA);
        const len = this._dbgDir.length();
        if (len > 1e-4) {
          this._dbgDir.divideScalar(len);
          this._dbgQ.setFromUnitVectors(this._dbgUp, this._dbgDir);
          mesh.quaternion.copy(this._dbgQ);
        }
      }
    }

    if (this.showChainWireframes && this.chainDebugLines && this.chainDebugPositions) {
      const pos = this.chainDebugPositions;
      let ptr = 0;
      const chains = this.animator.springs.chains;
      for (let c = 0; c < chains.length; c++) {
        const nodes = chains[c].nodes;
        for (let k = 0; k < nodes.length - 1; k++) {
          const a = nodes[k].pos;
          const b = nodes[k + 1].pos;
          pos[ptr++] = a.x; pos[ptr++] = a.y; pos[ptr++] = a.z;
          pos[ptr++] = b.x; pos[ptr++] = b.y; pos[ptr++] = b.z;
        }
      }
      (this.chainDebugLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

      if (this.weftDebugLines && this.weftDebugPositions) {
        const wpos = this.weftDebugPositions;
        let wptr = 0;
        const links = this.animator.springs.weftLinks;
        for (let w = 0; w < links.length; w++) {
          const link = links[w];
          const a = chains[link.chainA].nodes[link.depth].pos;
          const b = chains[link.chainB].nodes[link.depth].pos;
          wpos[wptr++] = a.x; wpos[wptr++] = a.y; wpos[wptr++] = a.z;
          wpos[wptr++] = b.x; wpos[wptr++] = b.y; wpos[wptr++] = b.z;
        }
        (this.weftDebugLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      }
    }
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
    if (!this.visible) {
      if (this.groundPlane) this.groundPlane.visible = false;
      if (this.weaponPlaceholder && this.weaponPlaceholder.parent) {
        this.weaponPlaceholder.parent.remove(this.weaponPlaceholder);
      }
    } else {
      if (this.showGroundPlane) this.updateGroundPlaneVisibility();
      if (this.previewEntry) this.updateWeaponPlaceholder(this.previewEntry);
    }
    this.syncPhysicsDebugVisibility();
  }

  updateOverlay(snap: AnimatorDebugSnapshot): void {
    if (!this.visible) return;
    if (this.previewAction && this.previewEntry) {
      const dur = Math.max(0.001, this.previewEntry.duration);
      const t = Math.max(0, Math.min(dur, this.previewAction.time % (this.previewEntry.loop ? dur : dur + 1)));
      this.seamFill.style.width = `${Math.min(100, (t / dur) * 100).toFixed(1)}%`;
    }
    const pTel = this.animator.springs.telemetry;
    this.overlayPre.textContent =
      `state: ${snap.state} | hit: ${snap.hitPhase} (cd ${snap.hitCooldownSec.toFixed(2)}s)\n` +
      `speed: ${snap.planarSpeedMps.toFixed(2)} / target ${snap.targetSpeedMps.toFixed(2)} m/s\n` +
      `weights I/W/R: ${snap.weightIdle.toFixed(2)} / ${snap.weightWalk.toFixed(2)} / ${snap.weightRun.toFixed(2)}\n` +
      `timeScale W/R/M: ${snap.timeScaleWalk.toFixed(2)} / ${snap.timeScaleRun.toFixed(2)} / ${snap.mixerTimeScale.toFixed(2)}\n` +
      `footIK L/R: ${snap.footIKLeftDist.toFixed(2)} / ${snap.footIKRightDist.toFixed(2)} u\n` +
      `footIK lock L/R: ${this.animator.footIK.telemetry.leftLocked ? 'ON' : '--'} / ${this.animator.footIK.telemetry.rightLocked ? 'ON' : '--'}` +
      ` | slope ${((this.animator.footIK.telemetry.slopeLeftRad * 180) / Math.PI).toFixed(1)}° / ${((this.animator.footIK.telemetry.slopeRightRad * 180) / Math.PI).toFixed(1)}°\n` +
      `dt: ${snap.frameDeltaMs.toFixed(2)}ms | anim: ${snap.updateCostMs.toFixed(3)}ms | phys: ${pTel.lastPhysicsMs.toFixed(3)}ms (${pTel.simulatedChainCount}ch)`;
    this.physicsTelemetryPre.textContent =
      `chains: ${pTel.simulatedChainCount} sim (${pTel.simulatedNodeCount} nodes) + ${pTel.interpolatedPanelCount} interp = ${pTel.totalDrivenBones} bones\n` +
      `weft links: ${pTel.weftLinkCount} | capsules: ${pTel.capsuleCount} | LOD${pTel.lodTier}\n` +
      `substeps: ${pTel.lastSubstepCount} (1/60s) | physics: ${pTel.lastPhysicsMs.toFixed(3)} ms`;
    this.updatePhysicsDebugWireframes();
  }
}
