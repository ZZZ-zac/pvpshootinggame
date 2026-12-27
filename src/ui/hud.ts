import {
  TARGET_MODES,
  defaultSettings,
  type BayId,
  type GameSettings,
  type HitboxName,
  type PeekStyle,
  type TargetMode,
  type WeaponId,
} from '../config';
import type { WeaponPhase } from '../player/weapon';
import {
  DEFAULT_KEYBINDS,
  KEYBIND_LIST,
  formatKeyCode,
  type KeybindAction,
  type Keybinds,
} from '../core/keybinds';

interface UICallbacks {
  onStart: (settings: GameSettings) => void;
  onSettings: (settings: GameSettings) => void;
  onPanel: (open: boolean) => void;
  onMode: (mode: TargetMode) => void;
  onWeapon: (id: WeaponId) => void;
  onBay: (id: BayId) => void;
  onResetStats: () => void;
  onMute: (muted: boolean) => void;
  onPvpHost: (name: string) => void;
  onPvpJoin: (code: string, name: string) => void;
  onPvpLeave: () => void;
  onSuicide: () => void;
  onKeybindsChange: (binds: Keybinds) => void;
  onRebinding: (active: boolean) => void;
}

const elCache = new Map<string, HTMLElement>();
const textCache = new Map<string, string>();
const element = <T extends HTMLElement>(id: string): T => {
  let cached = elCache.get(id);
  if (!cached) {
    cached = document.getElementById(id)!;
    elCache.set(id, cached);
  }
  return cached as T;
};
const setText = (id: string, value: string): void => {
  if (textCache.get(id) === value) return;
  textCache.set(id, value);
  element(id).textContent = value;
};
const input = (id: string): HTMLInputElement => element<HTMLInputElement>(id);
const formatTime = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

export class TrainingUI {
  private started = false;
  private panelOpen = false;
  private settings = defaultSettings();
  private hitTimer = 0;
  private missTimer = 0;
  private toastTimer = 0;
  private snapTimer = 0;
  private wasAccurate = false;
  private damageArcTimer = 0;
  private keybinds: Keybinds = { ...DEFAULT_KEYBINDS };
  private listeningAction: KeybindAction | null = null;
  private readonly modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-mode]'));
  private readonly bayButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-bay]'));

  constructor(private readonly callbacks: UICallbacks) {
    element('start-button').addEventListener('click', () => {
      this.settings = defaultSettings();
      const rawSens = Number(input('start-sens').value);
      const rawZoom = Number(input('start-zoom').value);
      this.settings.sensitivity = Number.isFinite(rawSens) && rawSens > 0 ? Math.min(20, Math.max(0.01, rawSens)) : 1;
      this.settings.zoomSensitivityRatio = Number.isFinite(rawZoom) && rawZoom > 0 ? Math.min(3, Math.max(0.1, rawZoom)) : 1;
      this.started = true;
      element('boot').classList.add('hidden');
      element('hud').classList.remove('hidden');
      this.refreshSettings(this.settings);
      this.callbacks.onStart(this.settings);
    });
    element('open-panel').addEventListener('click', () => this.setPanel(true));
    element('close-panel').addEventListener('click', () => this.setPanel(false));
    element('reset-stats').addEventListener('click', () => this.callbacks.onResetStats());
    element('mute-button').addEventListener('click', () => this.toggleMute());
    element<HTMLSelectElement>('weapon-select').addEventListener('change', () => {
      this.callbacks.onWeapon(element<HTMLSelectElement>('weapon-select').value as WeaponId);
    });
    element<HTMLSelectElement>('peek-style').addEventListener('change', () => {
      this.settings.peekStyle = element<HTMLSelectElement>('peek-style').value as PeekStyle;
      this.callbacks.onSettings(this.settings);
    });
    for (const button of this.modeButtons) {
      button.addEventListener('click', () => this.callbacks.onMode(button.dataset.mode as TargetMode));
    }
    for (const button of this.bayButtons) {
      button.addEventListener('click', () => this.callbacks.onBay(button.dataset.bay as BayId));
    }
    const bindRange = (id: string, output: string, format: (value: number) => string, update: (value: number) => void): void => {
      const control = input(id);
      control.addEventListener('input', () => {
        const value = Number(control.value);
        element(output).textContent = format(value);
        update(value);
        this.callbacks.onSettings(this.settings);
      });
    };
    bindRange('panel-sens', 'sens-value', (v) => v.toFixed(2), (v) => this.settings.sensitivity = v);
    bindRange('panel-zoom', 'zoom-value', (v) => v.toFixed(2), (v) => this.settings.zoomSensitivityRatio = v);
    bindRange('panel-speed', 'speed-value', (v) => `${v} u/s`, (v) => this.settings.moveSpeed = v);
    bindRange('panel-range', 'range-value', (v) => `${v} u`, (v) => this.settings.moveRange = v);
    for (const mode of TARGET_MODES) {
      input(`toggle-${mode}`).addEventListener('change', () => {
        this.settings.groups[mode].enabled = input(`toggle-${mode}`).checked;
        this.callbacks.onSettings(this.settings);
      });
      bindRange(`count-${mode}`, `count-${mode}-value`, (v) => String(v), (v) => this.settings.groups[mode].count = v);
    }
    input('infinite-ammo').addEventListener('change', () => {
      this.settings.infiniteAmmo = input('infinite-ammo').checked;
      this.callbacks.onSettings(this.settings);
    });
    const armorToggle = document.getElementById('armor-toggle') as HTMLInputElement | null;
    if (armorToggle) {
      armorToggle.addEventListener('change', () => {
        this.settings.targetArmor = armorToggle.checked;
        this.callbacks.onSettings(this.settings);
        this.toast(this.settings.targetArmor ? '目標頭盔護甲：開啟' : '目標頭盔護甲：關閉');
      });
    }
    element<HTMLSelectElement>('tick-rate').addEventListener('change', () => {
      this.settings.tickRate = Number(element<HTMLSelectElement>('tick-rate').value);
      this.refreshSettings(this.settings);
      this.callbacks.onSettings(this.settings);
      this.toast(`世界 tick：${this.settings.tickRate} Hz`);
    });
    input('subtick-toggle').addEventListener('change', () => {
      this.settings.subtick = input('subtick-toggle').checked;
      this.callbacks.onSettings(this.settings);
      this.toast(this.settings.subtick ? 'Subtick 已開啟：輸入在精確時刻結算' : 'Subtick 已關閉：輸入量化至世界 tick');
    });
    const pvpHost = document.getElementById('pvp-host');
    const pvpJoin = document.getElementById('pvp-join');
    const pvpLeave = document.getElementById('pvp-leave');
    const suicideBtn = document.getElementById('suicide-button');
    pvpHost?.addEventListener('click', () => this.callbacks.onPvpHost(input('pvp-name').value));
    pvpJoin?.addEventListener('click', () => this.callbacks.onPvpJoin(input('pvp-code').value, input('pvp-name').value));
    pvpLeave?.addEventListener('click', () => this.callbacks.onPvpLeave());
    suicideBtn?.addEventListener('click', () => this.callbacks.onSuicide());
    document.getElementById('reset-keybinds')?.addEventListener('click', () => {
      this.stopListening();
      this.keybinds = { ...DEFAULT_KEYBINDS };
      this.renderKeybinds();
      this.callbacks.onKeybindsChange(this.keybinds);
      this.toast('已恢復預設按鍵');
    });
    window.addEventListener('keydown', this.handleRebindKey, true);
    this.renderKeybinds();
  }

  setKeybinds(binds: Keybinds): void {
    this.keybinds = { ...binds };
    this.renderKeybinds();
  }

  private renderKeybinds(): void {
    const container = document.getElementById('keybind-list');
    if (!container) return;
    container.innerHTML = '';
    for (const { action, label } of KEYBIND_LIST) {
      const row = document.createElement('div');
      row.className = 'keybind-row';
      const span = document.createElement('span');
      span.textContent = label;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `keybind-btn${this.listeningAction === action ? ' listening' : ''}`;
      btn.textContent = this.listeningAction === action ? '按新鍵…' : formatKeyCode(this.keybinds[action]);
      btn.addEventListener('click', () => {
        if (this.listeningAction === action) {
          this.stopListening();
          return;
        }
        this.listeningAction = action;
        this.callbacks.onRebinding(true);
        this.renderKeybinds();
      });
      row.append(span, btn);
      container.appendChild(row);
    }
  }

  private stopListening(): void {
    if (this.listeningAction === null) return;
    this.listeningAction = null;
    this.callbacks.onRebinding(false);
    this.renderKeybinds();
  }

  private readonly handleRebindKey = (event: KeyboardEvent): void => {
    if (this.listeningAction === null) return;
    event.preventDefault();
    event.stopPropagation();
    const action = this.listeningAction;
    if (event.code === 'Escape' || event.code === 'Tab') {
      this.stopListening();
      return;
    }
    const label = KEYBIND_LIST.find((k) => k.action === action)?.label ?? action;
    // Clear any conflicting action that previously used this key
    for (const item of KEYBIND_LIST) {
      if (item.action !== action && this.keybinds[item.action] === event.code) {
        this.keybinds[item.action] = '';
      }
    }
    this.keybinds[action] = event.code;
    this.listeningAction = null;
    this.callbacks.onRebinding(false);
    this.renderKeybinds();
    this.callbacks.onKeybindsChange({ ...this.keybinds });
    this.toast(`已將「${label}」設為 ${formatKeyCode(event.code)}`);
  };

  get isPanelOpen(): boolean {
    return this.panelOpen;
  }

  togglePanel(): void {
    this.setPanel(!this.panelOpen);
  }

  setLocked(locked: boolean): void {
    element('start-hint').classList.toggle('hidden', !this.started || locked || this.panelOpen);
  }

  showLockError(message: string): void {
    const hint = element('start-hint');
    hint.textContent = `滑鼠鎖定失敗：${message}。請用 Chrome/Edge 開啟 http://localhost:5173`;
    hint.classList.remove('hidden');
  }

  setScope(amount: number, blurPx = 0): void {
    element('scope').classList.toggle('hidden', amount < 0.5);
    const crosshair = element('crosshair');
    crosshair.classList.toggle('scoped', amount > 0.5);
    crosshair.style.setProperty('--scope-blur', `${blurPx.toFixed(2)}px`);
  }

  showShot(result: { damage: number; killed: boolean; part: HitboxName; qi?: boolean }): void {
    const marker = element('hitmarker');
    marker.classList.toggle('kill', result.killed);
    marker.classList.toggle('head', result.part === 'head' && !result.killed);
    marker.classList.toggle('qi', Boolean(result.qi) && !result.killed);
    marker.classList.add('show');
    window.clearTimeout(this.hitTimer);
    this.hitTimer = window.setTimeout(() => {
      marker.classList.remove('show', 'head', 'qi');
    }, 150);
    if (result.killed) {
      const flash = document.getElementById('kill-flash');
      if (flash) {
        flash.classList.remove('active');
        void flash.offsetWidth;
        flash.classList.add('active');
      }
    }
    const feed = element('damage-feed');
    const number = document.createElement('span');
    number.className = `damage-number${result.part.startsWith('leg') ? ' leg' : ''}${result.part === 'head' ? ' head' : ''}`;
    number.textContent = `${result.killed ? 'KILL ' : ''}${result.damage}${result.part === 'head' ? ' HS' : ''}`;
    feed.appendChild(number);
    window.setTimeout(() => number.remove(), 700);
  }

  pushKillFeed(killer: string, weaponLabel: string, victim: string, headshot = false, isQi = false): void {
    const container = document.getElementById('killfeed');
    if (!container) return;
    const item = document.createElement('div');
    item.className = `killfeed-item${headshot ? ' hs' : ''}${isQi ? ' qi' : ''}`;
    const k = document.createElement('span');
    k.textContent = killer;
    const w = document.createElement('span');
    w.className = 'kf-wpn';
    w.textContent = headshot ? `${weaponLabel} HS` : weaponLabel;
    const v = document.createElement('span');
    v.textContent = victim;
    item.append(k, w, v);
    container.appendChild(item);
    while (container.children.length > 4) container.firstElementChild?.remove();
    window.setTimeout(() => item.remove(), 3200);
  }

  showRoundBanner(title: string, subtitle: string, team?: 'blue' | 'gold'): void {
    const banner = document.getElementById('round-banner');
    if (!banner) return;
    banner.classList.remove('hidden', 'team-blue', 'team-gold');
    if (team) banner.classList.add(`team-${team}`);
    setText('round-banner-title', title);
    setText('round-banner-sub', subtitle);
    // Restart animation cleanly
    banner.style.animation = 'none';
    void banner.offsetWidth;
    banner.style.animation = '';
    window.setTimeout(() => banner.classList.add('hidden'), 2200);
  }

  setElevation(label: string | null): void {
    const badge = document.getElementById('elevation-badge');
    if (!badge) return;
    badge.classList.toggle('hidden', !label);
    if (label) setText('elevation-badge', label);
  }

  showMiss(): void {
    const crosshair = element('crosshair');
    crosshair.classList.add('miss');
    window.clearTimeout(this.missTimer);
    this.missTimer = window.setTimeout(() => crosshair.classList.remove('miss'), 110);
  }

  setCrosshairBloom(px: number): void {
    const crosshair = element('crosshair');
    crosshair.style.setProperty('--bloom', `${Math.max(0, px).toFixed(2)}px`);
  }

  showDamageDirection(angleDeg: number): void {
    const arc = document.getElementById('damage-arc');
    if (!arc) return;
    arc.style.setProperty('--dmg-angle', `${angleDeg.toFixed(1)}deg`);
    arc.classList.remove('active');
    void arc.offsetWidth;
    arc.classList.add('active');
    window.clearTimeout(this.damageArcTimer);
    this.damageArcTimer = window.setTimeout(() => arc.classList.remove('active'), 560);
  }

  update(data: {
    ammo: number; reserve: number; phase: WeaponPhase; speed: number;
    accurate: boolean; crouching: boolean; walking: boolean; grounded: boolean; spreadDeg: number;
    label: string; calibre: string;
    kills: number; shots: number; hits: number; score: number; streak: number; bestStreak: number;
    reactionLast: number | null; reactionBest: number | null; sessionMs: number; boltProgress: number;
    groups: GameSettings['groups']; modeKills: Record<TargetMode, number>; fps: number; hp: number;
    katanaCharge?: { visible: boolean; progress: number; ready: boolean };
  }): void {
    const hp = Math.max(0, Math.min(100, Math.round(data.hp)));
    const hpVal = element('hp-value');
    const hpFill = element('hp-bar-fill');
    setText('hp-value', String(hp));
    hpVal.classList.toggle('hp-mid', hp > 25 && hp <= 50);
    hpVal.classList.toggle('hp-low', hp <= 25);
    hpFill.style.width = `${hp}%`;
    hpFill.classList.toggle('hp-mid', hp > 25 && hp <= 50);
    hpFill.classList.toggle('hp-low', hp <= 25);
    const lowHpPulse = document.getElementById('low-hp-pulse');
    if (lowHpPulse) lowHpPulse.classList.toggle('active', hp > 0 && hp <= 30);
    const katanaAura = document.getElementById('katana-aura');
    if (katanaAura) katanaAura.classList.toggle('active', Boolean(data.katanaCharge?.ready));
    setText('ammo-mag', String(data.ammo));
    setText('ammo-reserve', this.settings.infiniteAmmo ? '∞' : String(data.reserve));
    setText('weapon-icon', data.label);
    setText('ammo-calibre', data.calibre);
    setText(
      'weapon-state',
      data.phase === 'DEPLOY' ? `切槍 ${Math.round(data.boltProgress * 100)}%` :
      data.phase === 'BOLT' ? `拉栓 ${Math.round(data.boltProgress * 100)}%` :
      data.phase === 'RELOAD' ? '換彈中' :
      data.phase === 'EMPTY' ? '彈匣空' : 'READY',
    );

    const movement = element('movement-state');
    const stance = !data.grounded ? '跳躍中' : data.crouching ? '蹲下' : data.walking ? '靜步' : data.accurate ? '精準' : '移動中';
    setText('movement-state', data.accurate ? `${stance} · 可射擊` : `${stance} · ${Math.round(data.speed)} u/s`);
    movement.classList.toggle('stopped', data.accurate);

    setText('stat-kills', String(data.kills));
    setText('stat-shots', String(data.shots));
    setText('stat-accuracy', data.shots ? `${Math.round(data.hits / data.shots * 100)}%` : '—');
    setText('stat-reaction', data.reactionLast === null ? '—' : `${Math.round(data.reactionLast)}ms`);
    setText('stat-best', data.reactionBest === null ? '—' : `${Math.round(data.reactionBest)}ms`);
    setText('stat-score', String(data.score));
    setText('stat-streak', String(data.streak));
    setText('session-time', formatTime(data.sessionMs));
    const fpsEl = element('stat-fps');
    setText('stat-fps', data.fps > 0 ? `${data.fps} FPS` : '— FPS');
    fpsEl.classList.toggle('fps-mid', data.fps > 0 && data.fps < 60 && data.fps >= 30);
    fpsEl.classList.toggle('fps-low', data.fps > 0 && data.fps < 30);
    for (const mode of TARGET_MODES) setText(`kills-${mode}`, String(data.modeKills[mode]));

    const crosshair = element('crosshair');
    crosshair.classList.toggle('inaccurate', !data.accurate);
    const dynamicGap = Math.min(18, Math.max(0, (data.spreadDeg - 0.15) * 4.2));
    crosshair.style.setProperty('--gap', `${dynamicGap.toFixed(1)}px`);
    const nowAccurate = data.grounded && data.accurate;
    if (nowAccurate && !this.wasAccurate) {
      crosshair.classList.remove('snap');
      void crosshair.offsetWidth;
      crosshair.classList.add('snap');
      window.clearTimeout(this.snapTimer);
      this.snapTimer = window.setTimeout(() => crosshair.classList.remove('snap'), 130);
    }
    this.wasAccurate = nowAccurate;

    for (const button of this.modeButtons) {
      button.classList.toggle('active', data.groups[button.dataset.mode as TargetMode].enabled);
    }

    const chargeEl = element('katana-charge');
    const charge = data.katanaCharge;
    if (charge && charge.visible) {
      chargeEl.classList.remove('hidden');
      chargeEl.classList.toggle('ready', charge.ready);
      const pct = Math.round(Math.min(1, Math.max(0, charge.progress)) * 100);
      element('katana-charge-fill').style.width = `${pct}%`;
      setText('katana-charge-label', charge.ready ? '拔刀斬就緒 · 按 LMB' : '劍氣蓄力中');
      setText('katana-charge-pct', `${pct}%`);
    } else {
      chargeEl.classList.add('hidden');
      chargeEl.classList.remove('ready');
    }
  }

  refreshSettings(settings: GameSettings): void {
    this.settings = settings;
    input('panel-sens').value = String(settings.sensitivity);
    input('panel-zoom').value = String(settings.zoomSensitivityRatio);
    input('panel-speed').value = String(settings.moveSpeed);
    input('panel-range').value = String(settings.moveRange);
    element('sens-value').textContent = settings.sensitivity.toFixed(2);
    element('zoom-value').textContent = settings.zoomSensitivityRatio.toFixed(2);
    element('speed-value').textContent = `${settings.moveSpeed} u/s`;
    element('range-value').textContent = `${settings.moveRange} u`;
    element<HTMLSelectElement>('peek-style').value = settings.peekStyle;
    for (const mode of TARGET_MODES) {
      input(`toggle-${mode}`).checked = settings.groups[mode].enabled;
      input(`count-${mode}`).value = String(settings.groups[mode].count);
      element(`count-${mode}-value`).textContent = String(settings.groups[mode].count);
    }
    input('infinite-ammo').checked = settings.infiniteAmmo;
    const armorToggle = document.getElementById('armor-toggle') as HTMLInputElement | null;
    if (armorToggle) armorToggle.checked = settings.targetArmor;
    element<HTMLSelectElement>('tick-rate').value = String(settings.tickRate);
    const tickLabel = document.querySelector<HTMLElement>('.panel footer span');
    if (tickLabel) tickLabel.textContent = `${settings.tickRate} TICK WORLD`;
    input('subtick-toggle').checked = settings.subtick;
  }

  toggleMute(): void {
    this.setMuted(element('mute-button').getAttribute('aria-pressed') !== 'true');
  }

  setMuted(muted: boolean): void {
    const button = element('mute-button');
    button.setAttribute('aria-pressed', String(muted));
    button.textContent = muted ? '音效：關' : '音效：開';
    this.callbacks.onMute(muted);
  }

  setWeapon(id: WeaponId): void {
    element<HTMLSelectElement>('weapon-select').value = id;
  }

  setBay(id: BayId): void {
    for (const button of this.bayButtons) {
      button.classList.toggle('active', button.dataset.bay === id);
    }
  }

  setPvpStatus(mode: 'offline' | 'connecting' | 'host' | 'client', text: string, roomCode: string): void {
    const status = document.getElementById('pvp-status');
    const leaveBtn = document.getElementById('pvp-leave');
    const hostBtn = document.getElementById('pvp-host');
    const joinBtn = document.getElementById('pvp-join');
    const codeInput = document.getElementById('pvp-code') as HTMLInputElement | null;
    if (status) status.textContent = text;
    const activeRoom = mode === 'host' || mode === 'client' || mode === 'connecting';
    leaveBtn?.classList.toggle('hidden', !activeRoom);
    hostBtn?.classList.toggle('hidden', activeRoom);
    joinBtn?.classList.toggle('hidden', activeRoom);
    if (roomCode && codeInput && mode === 'host') codeInput.value = roomCode;
  }

  setPvpScoreboard(scores: { blue: number; gold: number }, round: number, visible: boolean): void {
    const board = document.getElementById('pvp-scoreboard');
    if (board) board.classList.toggle('hidden', !visible);
    if (!visible) return;
    setText('score-blue', String(scores.blue));
    setText('score-gold', String(scores.gold));
    setText('pvp-round', `R${round}`);
  }

  toast(message: string): void {
    const toast = element('toast');
    toast.textContent = message;
    toast.classList.remove('hidden', 'show');
    // Force reflow so the CSS animation restarts cleanly every time
    void toast.offsetWidth;
    toast.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      toast.classList.add('hidden');
      toast.classList.remove('show');
    }, 1800);
  }

  private setPanel(open: boolean): void {
    this.panelOpen = open;
    element('panel').classList.toggle('hidden', !open);
    this.setLocked(false);
    this.callbacks.onPanel(open);
  }
}
