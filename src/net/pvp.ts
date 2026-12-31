import * as THREE from 'three';
import { TEAM_SPAWNS, type HitboxName, type WeaponId } from '../config';
import { instantiateCheyanne, onCheyanneReady, STEP_UNITS, type CheyanneInstance } from '../models/cheyanne';
import { getRemoteLodTier, REMOTE_LOD_TIERS } from '../hitboxes/characterHitboxes';
import { SupportHandIKSolver } from '../animation/supportHandIK';
import { applyWeaponDualHandIK, WeaponMountSolver } from '../animation/weaponMount';

export const DEFAULT_NETWORK_CULL_RADIUS_UNITS = 8000; // 200m at 40 u/m

// Minimal PeerJS global typings (loaded from CDN in index.html so zero npm install is needed)
interface PeerConnection {
  peer: string;
  open: boolean;
  send(data: unknown): void;
  close(): void;
  on(event: 'open', cb: () => void): void;
  on(event: 'data', cb: (data: unknown) => void): void;
  on(event: 'close', cb: () => void): void;
  on(event: 'error', cb: (err: unknown) => void): void;
}
interface PeerInstance {
  id: string;
  destroyed: boolean;
  connect(peerId: string, opts?: { reliable?: boolean }): PeerConnection;
  destroy(): void;
  on(event: 'open', cb: (id: string) => void): void;
  on(event: 'connection', cb: (conn: PeerConnection) => void): void;
  on(event: 'error', cb: (err: unknown) => void): void;
  on(event: 'disconnected', cb: () => void): void;
}
type PeerConstructor = new (id?: string, opts?: Record<string, unknown>) => PeerInstance;

declare global {
  interface Window {
    Peer?: PeerConstructor;
  }
}

export type PvPMode = 'offline' | 'connecting' | 'host' | 'client';
export type PvPTeam = 'blue' | 'gold';

export interface PvPSpawnSlot {
  team: PvPTeam;
  slot: number;
}

export interface PvPPlayerState {
  id: string;
  name: string;
  team: PvPTeam;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: boolean;
  weapon: WeaponId;
  hp: number;
  alive: boolean;
  // N3 extended state sync (weapon fields optional until Segment 3 weapon is verified)
  vx?: number;
  vy?: number;
  vz?: number;
  planarSpeed?: number;
  animState?: string;
  hitCooldown?: number;
  lastHitDirX?: number;
  lastHitDirZ?: number;
  lastHitKind?: 'light' | 'heavy' | 'knockdown';
  weaponId?: WeaponId;
  weaponState?: string;
  adsBlend?: number;
}

// N5 DEFERRED - network weapon events (FIRE/RELOAD/ADS) will be added
// after Segment 3 weapon animation is verified.
export type PvPDeferredWeaponEvent =
  | { type: 'weapon_fire'; id: string }
  | { type: 'weapon_reload'; id: string }
  | { type: 'weapon_ads'; id: string; active: boolean }
  | { type: 'weapon_equip'; id: string }
  | { type: 'weapon_melee_hit'; id: string };

export interface PvPShotMsg {
  type: 'shot';
  id: string;
  ox: number;
  oy: number;
  oz: number;
  tx: number;
  ty: number;
  tz: number;
  weapon: WeaponId;
}

export interface PvPHitMsg {
  type: 'hit';
  fromId: string;
  fromName: string;
  toId: string;
  damage: number;
  part: HitboxName;
  killed: boolean;
}

export interface PvPRoundEndMsg {
  type: 'roundEnd';
  winner: PvPTeam;
  scores: { blue: number; gold: number };
  round: number;
  delayMs: number;
}

export interface PvPRoundStartMsg {
  type: 'roundStart';
  round: number;
  scores: { blue: number; gold: number };
  assignments: Record<string, PvPSpawnSlot>;
}

type PvPMessage =
  | { type: 'state'; state: PvPPlayerState }
  | { type: 'leave'; id: string }
  | { type: 'assign'; team: PvPTeam; slot: number; scores: { blue: number; gold: number }; round: number }
  | PvPRoundEndMsg
  | PvPRoundStartMsg
  | PvPShotMsg
  | PvPHitMsg;

export interface RemoteAvatar {
  id: string;
  name: string;
  team: PvPTeam;
  group: THREE.Group;
  hitboxes: THREE.Mesh[];
  targetPos: THREE.Vector3;
  targetYaw: number;
  targetPitch: number;
  smoothPitch: number;
  smoothCrouch: number;
  hp: number;
  alive: boolean;
  crouch: boolean;
  deathAt: number;
  labelCanvas: HTMLCanvasElement;
  labelTex: THREE.CanvasTexture;
  lastHpDrawn: number;
  lastNameDrawn: string;
  lastTeamDrawn: PvPTeam;
  torso: THREE.Group;
  armLeft: THREE.Group;
  armRight: THREE.Group;
  legLeft: THREE.Group;
  legRight: THREE.Group;
  movePhase: number;
  smoothSpeed: number;
  smoothFwd: number;
  smoothStrafe: number;
  smoothVy: number;
  wasAirborne: boolean;
  landDip: number;
  hitFlinch: number;
  hitFlashUntil: number;
  lastAnimPos: THREE.Vector3;
  cheyanne: CheyanneInstance | null;
  teamRing: THREE.Mesh;
  disposed: boolean;
  // N3 interpolation & bounded extrapolation state
  lastSnapshotAt?: number;
  lastVelX?: number;
  lastVelY?: number;
  lastVelZ?: number;
  targetPlanarSpeed?: number;
  // WP 3.3B: LOD-throttled CharacterAnimator migration
  weaponId: WeaponId;
  lodTier: number;
  animFrame: number;
  animAccumDt: number;
  pendJump: boolean;
  pendLand: boolean;
  prevAirborne: boolean;
  animMount: WeaponMountSolver;
  supportIK: SupportHandIKSolver;
}

const ASTERIA_UNITS_PER_METER = 40;
const ZERO_RECOIL = { x: 0, z: 0 };
const additiveClipForWeapon = (id: WeaponId): string | null =>
  id === 'awp' ? 'sniper_idle' : id === 'deagle' ? null : 'rifle_idle';

const N3_INTERP_DELAY_MS = 120; // ~100-150ms interpolation delay
const N3_MAX_EXTRAP_MS = 200;   // bounded velocity extrapolation; never extrapolates state/weapon

export interface PvPCallbacks {
  onStatus: (mode: PvPMode, text: string, roomCode: string, peerCount: number) => void;
  onRemoteShot: (msg: PvPShotMsg) => void;
  onLocalHit: (msg: PvPHitMsg) => void;
  onAssign: (team: PvPTeam, slot: number, scores: { blue: number; gold: number }, round: number) => void;
  onRoundEnd: (msg: PvPRoundEndMsg) => void;
  onRoundStart: (msg: PvPRoundStartMsg, mySlot: PvPSpawnSlot) => void;
  onScoreUpdate: (scores: { blue: number; gold: number }, round: number, visible: boolean) => void;
  onPeerLeft: (name: string) => void;
  // N5 DEFERRED - empty hook only; not wired until Segment 3 weapon is verified.
  onWeaponEvent?: (ev: PvPDeferredWeaponEvent) => void;
}

const PEER_PREFIX = 'cs2lab-';
const invisMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
const HIT_FLASH_MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.75, roughness: 0.6 });
const blueRingMat = new THREE.MeshBasicMaterial({ color: 0x5ea6ff, transparent: true, opacity: 0.75, side: THREE.DoubleSide });
const goldRingMat = new THREE.MeshBasicMaterial({ color: 0xf2c15a, transparent: true, opacity: 0.75, side: THREE.DoubleSide });
const teamRingGeo = new THREE.RingGeometry(15, 19, 28);

const generateCode = (): string => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
};

const drawNameplate = (canvas: HTMLCanvasElement, name: string, hp: number, team: PvPTeam): void => {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(15, 20, 24, 0.84)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = team === 'blue' ? '#5ea6ff' : '#f2c15a';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
  ctx.fillStyle = '#f2f5f7';
  ctx.font = '700 26px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 14), canvas.width / 2, 23);
  const barX = 16;
  const barY = 45;
  const barW = canvas.width - 32;
  const barH = 11;
  ctx.fillStyle = '#2a3036';
  ctx.fillRect(barX, barY, barW, barH);
  const ratio = Math.max(0, Math.min(1, hp / 100));
  ctx.fillStyle = ratio > 0.5 ? '#4dc46a' : ratio > 0.25 ? '#e0a43b' : '#d9483b';
  ctx.fillRect(barX, barY, barW * ratio, barH);
};

export const getTeamSpawn = (team: PvPTeam, slot: number): { x: number; y: number; z: number; yaw: number } => {
  const list = TEAM_SPAWNS[team];
  return list[Math.abs(slot) % list.length];
};

export class PvPNetwork {
  mode: PvPMode = 'offline';
  localId = '';
  localName = 'Player';
  localTeam: PvPTeam = 'blue';
  localSlot = 0;
  roomCode = '';
  localHp = 100;
  localAlive = true;
  pvpKills = 0;
  pvpDeaths = 0;
  scores = { blue: 0, gold: 0 };
  round = 1;
  roundLocked = false;

  private peer: PeerInstance | null = null;
  private connections = new Map<string, PeerConnection>();
  private avatars = new Map<string, RemoteAvatar>();
  private assignments = new Map<string, PvPSpawnSlot>();
  private lastSendAt = 0;
  networkCullRadiusUnits = DEFAULT_NETWORK_CULL_RADIUS_UNITS;
  private roundResetTimer: number | null = null;
  /** Local viewpoint used for per-avatar animation LOD selection. */
  private readonly lodOrigin = new THREE.Vector3();
  /** Ground/cover meshes used by remote FootIK + ramp normals (near LODs only). */
  private groundColliders: readonly THREE.Object3D[] = [];

  setLodOrigin(x: number, y: number, z: number): void {
    this.lodOrigin.set(x, y, z);
  }

  setGroundColliders(meshes: readonly THREE.Object3D[]): void {
    this.groundColliders = meshes;
  }

  constructor(
    private readonly scene: THREE.Scene,
    private readonly callbacks: PvPCallbacks,
  ) {}

  get connected(): boolean {
    return this.mode === 'host' || this.mode === 'client';
  }

  get peerCount(): number {
    return this.avatars.size;
  }

  private ensurePeerLib(): PeerConstructor | null {
    if (typeof window.Peer === 'function') return window.Peer;
    this.callbacks.onStatus('offline', 'PeerJS 載入失敗（請確認網路連線後重試）', '', 0);
    return null;
  }

  hostRoom(name: string): void {
    this.leave(true);
    const PeerCtor = this.ensurePeerLib();
    if (!PeerCtor) return;
    this.localName = (name || 'Host').trim().slice(0, 14);
    this.roomCode = generateCode();
    this.mode = 'connecting';
    this.scores = { blue: 0, gold: 0 };
    this.round = 1;
    this.roundLocked = false;
    this.callbacks.onStatus('connecting', `建立房間 ${this.roomCode} 中…`, this.roomCode, 0);

    const peer = new PeerCtor(PEER_PREFIX + this.roomCode, {
      debug: 0,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:global.stun.twilio.com:3478' },
        ],
      },
    });
    this.peer = peer;

    peer.on('open', (id) => {
      this.localId = id;
      this.mode = 'host';
      this.localTeam = 'blue';
      this.localSlot = 0;
      this.localHp = 100;
      this.localAlive = true;
      this.assignments.set(id, { team: 'blue', slot: 0 });
      this.callbacks.onStatus('host', `房主（藍隊）· 分享代碼：${this.roomCode}`, this.roomCode, 0);
      this.callbacks.onScoreUpdate(this.scores, this.round, true);
      this.callbacks.onAssign('blue', 0, this.scores, this.round);
    });

    peer.on('connection', (conn) => this.registerConnection(conn, true));

    peer.on('error', (err) => {
      const msg = err instanceof Error ? err.message : String((err as { type?: string })?.type ?? err);
      this.callbacks.onStatus('offline', `連線錯誤：${msg}`, '', 0);
      this.leave(true);
    });
  }

  joinRoom(code: string, name: string): void {
    const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length < 4) {
      this.callbacks.onStatus('offline', '請輸入有效的 6 碼房間代碼', '', 0);
      return;
    }
    this.leave(true);
    const PeerCtor = this.ensurePeerLib();
    if (!PeerCtor) return;
    this.localName = (name || 'Guest').trim().slice(0, 14);
    this.roomCode = clean;
    this.mode = 'connecting';
    this.callbacks.onStatus('connecting', `正在連線至 ${clean}…`, clean, 0);

    const peer = new PeerCtor(undefined, {
      debug: 0,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:global.stun.twilio.com:3478' },
        ],
      },
    });
    this.peer = peer;

    peer.on('open', (id) => {
      this.localId = id;
      const conn = peer.connect(PEER_PREFIX + clean, { reliable: true });
      this.registerConnection(conn, false);
    });

    peer.on('error', (err) => {
      const msg = err instanceof Error ? err.message : String((err as { type?: string })?.type ?? err);
      this.callbacks.onStatus('offline', `無法加入房間：${msg}`, '', 0);
      this.leave(true);
    });
  }

  private pickTeamAndSlot(): PvPSpawnSlot {
    let blueCount = 0;
    let goldCount = 0;
    for (const a of this.assignments.values()) {
      if (a.team === 'blue') blueCount++;
      else goldCount++;
    }
    // Auto-balance so 1v1 is Blue vs Gold, 2v2 is 2 Blue vs 2 Gold, etc.
    const team: PvPTeam = goldCount <= blueCount ? 'gold' : 'blue';
    const slot = team === 'blue' ? blueCount : goldCount;
    return { team, slot };
  }

  private registerConnection(conn: PeerConnection, isHost: boolean): void {
    conn.on('open', () => {
      this.connections.set(conn.peer, conn);
      this.lastSendAt = 0;
      if (isHost) {
        const assigned = this.pickTeamAndSlot();
        this.assignments.set(conn.peer, assigned);
        conn.send({
          type: 'assign',
          team: assigned.team,
          slot: assigned.slot,
          scores: this.scores,
          round: this.round,
        });
        this.callbacks.onStatus(
          'host',
          `房主（藍隊）· 代碼 ${this.roomCode}（${this.connections.size + 1} 名玩家）`,
          this.roomCode,
          this.connections.size,
        );
        // When the first opponent joins, kick off Round 1 with everyone at spawn
        if (this.hasBothTeams() && this.connections.size === 1) {
          this.startRoundNow();
        }
      } else {
        this.mode = 'client';
        this.localHp = 100;
        this.localAlive = true;
        this.callbacks.onStatus('client', `已加入房間 ${this.roomCode}`, this.roomCode, this.connections.size);
        this.callbacks.onScoreUpdate(this.scores, this.round, true);
      }
    });

    conn.on('data', (raw) => {
      const msg = raw as PvPMessage;
      if (!msg || typeof msg !== 'object') return;
      if (this.mode === 'host') {
        for (const [id, other] of this.connections) {
          if (id !== conn.peer && other.open) other.send(msg);
        }
      }
      this.handleMessage(msg);
    });

    const handleClose = (): void => {
      this.connections.delete(conn.peer);
      this.assignments.delete(conn.peer);
      const avatar = this.avatars.get(conn.peer);
      const name = avatar?.name ?? '玩家';
      this.removeAvatar(conn.peer);
      if (this.mode === 'client') {
        this.callbacks.onStatus('offline', '房主已關閉房間', '', 0);
        this.leave(true);
      } else if (this.mode === 'host') {
        this.callbacks.onStatus(
          'host',
          `房主（藍隊）· 代碼 ${this.roomCode}（${this.connections.size + 1} 名玩家）`,
          this.roomCode,
          this.connections.size,
        );
        this.callbacks.onPeerLeft(name);
      }
    };
    conn.on('close', handleClose);
    conn.on('error', handleClose);
  }

  private hasBothTeams(): boolean {
    let hasBlue = false;
    let hasGold = false;
    for (const a of this.assignments.values()) {
      if (a.team === 'blue') hasBlue = true;
      else hasGold = true;
    }
    return hasBlue && hasGold;
  }

  private checkRoundEnd(): void {
    if (this.mode !== 'host' || this.roundLocked || !this.hasBothTeams()) return;
    let blueAlive = 0;
    let goldAlive = 0;

    // Host
    if (this.localTeam === 'blue' && this.localAlive) blueAlive++;
    if (this.localTeam === 'gold' && this.localAlive) goldAlive++;

    // Connected peers
    for (const [id, assign] of this.assignments) {
      if (id === this.localId) continue;
      const avatar = this.avatars.get(id);
      if (!avatar || avatar.alive) {
        if (assign.team === 'blue') blueAlive++;
        else goldAlive++;
      }
    }

    if (blueAlive > 0 && goldAlive > 0) return;

    const winner: PvPTeam = blueAlive > 0 ? 'blue' : 'gold';
    this.scores[winner]++;
    this.round++;
    this.roundLocked = true;

    const endMsg: PvPRoundEndMsg = {
      type: 'roundEnd',
      winner,
      scores: { ...this.scores },
      round: this.round,
      delayMs: 2500,
    };
    this.broadcast(endMsg);
    this.callbacks.onScoreUpdate(this.scores, this.round, true);
    this.callbacks.onRoundEnd(endMsg);

    if (this.roundResetTimer !== null) window.clearTimeout(this.roundResetTimer);
    this.roundResetTimer = window.setTimeout(() => {
      this.roundResetTimer = null;
      if (this.mode === 'host') this.startRoundNow();
    }, 2500);
  }

  private startRoundNow(): void {
    const assignmentsObj: Record<string, PvPSpawnSlot> = {};
    for (const [id, slot] of this.assignments) assignmentsObj[id] = slot;
    this.roundLocked = false;
    this.localHp = 100;
    this.localAlive = true;
    for (const avatar of this.avatars.values()) {
      avatar.hp = 100;
      avatar.alive = true;
    }
    const startMsg: PvPRoundStartMsg = {
      type: 'roundStart',
      round: this.round,
      scores: { ...this.scores },
      assignments: assignmentsObj,
    };
    this.broadcast(startMsg);
    const mySlot = this.assignments.get(this.localId) ?? { team: this.localTeam, slot: this.localSlot };
    this.callbacks.onScoreUpdate(this.scores, this.round, true);
    this.callbacks.onRoundStart(startMsg, mySlot);
  }

  private handleMessage(msg: PvPMessage): void {
    if (msg.type === 'state') {
      if (msg.state.id === this.localId) return;
      this.updateAvatarState(msg.state);
    } else if (msg.type === 'leave') {
      this.assignments.delete(msg.id);
      this.removeAvatar(msg.id);
    } else if (msg.type === 'assign') {
      this.localTeam = msg.team;
      this.localSlot = msg.slot;
      this.scores = { ...msg.scores };
      this.round = msg.round;
      this.localHp = 100;
      this.localAlive = true;
      const teamLabel = msg.team === 'blue' ? '藍隊' : '金隊';
      this.callbacks.onStatus('client', `已加入（${teamLabel}）· 房間 ${this.roomCode}`, this.roomCode, this.connections.size);
      this.callbacks.onScoreUpdate(this.scores, this.round, true);
      this.callbacks.onAssign(msg.team, msg.slot, this.scores, this.round);
    } else if (msg.type === 'roundEnd') {
      this.scores = { ...msg.scores };
      this.round = msg.round;
      this.roundLocked = true;
      this.callbacks.onScoreUpdate(this.scores, this.round, true);
      this.callbacks.onRoundEnd(msg);
    } else if (msg.type === 'roundStart') {
      this.scores = { ...msg.scores };
      this.round = msg.round;
      this.roundLocked = false;
      this.localHp = 100;
      this.localAlive = true;
      for (const avatar of this.avatars.values()) {
        avatar.hp = 100;
        avatar.alive = true;
      }
      const mySlot = msg.assignments[this.localId] ?? { team: this.localTeam, slot: this.localSlot };
      this.localTeam = mySlot.team;
      this.localSlot = mySlot.slot;
      this.callbacks.onScoreUpdate(this.scores, this.round, true);
      this.callbacks.onRoundStart(msg, mySlot);
    } else if (msg.type === 'shot') {
      if (msg.id !== this.localId) this.callbacks.onRemoteShot(msg);
    } else if (msg.type === 'hit') {
      if (msg.toId === this.localId) this.callbacks.onLocalHit(msg);
      const target = this.avatars.get(msg.toId);
      if (target) {
        target.hp = Math.max(0, target.hp - msg.damage);
        target.hitFlinch = 1;
        target.hitFlashUntil = performance.now() + 90;
        if (msg.killed) {
          target.alive = false;
          target.deathAt = performance.now();
        }
      }
      if (msg.killed && this.mode === 'host') {
        this.checkRoundEnd();
      }
    }
  }

  leave(silent = false): void {
    if (this.roundResetTimer !== null) {
      window.clearTimeout(this.roundResetTimer);
      this.roundResetTimer = null;
    }
    if (this.localId) this.broadcast({ type: 'leave', id: this.localId });
    for (const conn of this.connections.values()) {
      try { conn.close(); } catch { /* ignore */ }
    }
    this.connections.clear();
    this.assignments.clear();
    if (this.peer && !this.peer.destroyed) {
      try { this.peer.destroy(); } catch { /* ignore */ }
    }
    this.peer = null;
    for (const id of Array.from(this.avatars.keys())) this.removeAvatar(id);
    this.mode = 'offline';
    this.roomCode = '';
    this.localId = '';
    this.localHp = 100;
    this.localAlive = true;
    this.roundLocked = false;
    this.scores = { blue: 0, gold: 0 };
    this.round = 1;
    this.callbacks.onScoreUpdate(this.scores, this.round, false);
    if (!silent) this.callbacks.onStatus('offline', '已離開 PvP 房間（離線訓練模式）', '', 0);
  }

  private broadcast(msg: PvPMessage): void {
    for (const conn of this.connections.values()) {
      if (conn.open) {
        try { conn.send(msg); } catch { /* ignore */ }
      }
    }
  }

  sendState(state: Omit<PvPPlayerState, 'id' | 'name' | 'team' | 'hp' | 'alive'>, now: number): void {
    if (!this.connected || !this.localId || this.connections.size === 0) return;
    if (now - this.lastSendAt < 33) return; // ~30 Hz sync
    this.lastSendAt = now;
    const msg: PvPMessage = {
      type: 'state',
      state: {
        ...state,
        id: this.localId,
        name: this.localName,
        team: this.localTeam,
        hp: this.localHp,
        alive: this.localAlive,
      },
    };
    const maxDistSq = this.networkCullRadiusUnits * this.networkCullRadiusUnits;
    for (const [peerId, conn] of this.connections) {
      if (!conn.open) continue;
      // Network radius culling: skip peers beyond cull radius; send on-demand when in range or unknown
      const avatar = this.avatars.get(peerId);
      if (avatar) {
        const dx = avatar.targetPos.x - state.x;
        const dy = avatar.targetPos.y - state.y;
        const dz = avatar.targetPos.z - state.z;
        if (dx * dx + dy * dy + dz * dz > maxDistSq) continue;
      }
      try { conn.send(msg); } catch { /* ignore */ }
    }
  }

  getLodStats(localX: number, localY: number, localZ: number): { LOD0: number; LOD1: number; LOD2: number; LOD3: number } {
    const counts = { LOD0: 0, LOD1: 0, LOD2: 0, LOD3: 0 };
    for (const avatar of this.avatars.values()) {
      const distUnits = Math.hypot(
        avatar.group.position.x - localX,
        avatar.group.position.y - localY,
        avatar.group.position.z - localZ,
      );
      const tier = getRemoteLodTier(distUnits);
      counts[tier.id]++;
    }
    return counts;
  }

  sendShot(ox: number, oy: number, oz: number, tx: number, ty: number, tz: number, weapon: WeaponId): void {
    if (!this.connected || !this.localId) return;
    this.broadcast({ type: 'shot', id: this.localId, ox, oy, oz, tx, ty, tz, weapon });
  }

  sendHit(toId: string, damage: number, part: HitboxName, killed: boolean): void {
    if (!this.connected || !this.localId) return;
    const avatar = this.avatars.get(toId);
    if (avatar) {
      avatar.hp = Math.max(0, avatar.hp - damage);
      avatar.hitFlinch = 1;
      avatar.hitFlashUntil = performance.now() + 90;
      if (killed) {
        avatar.alive = false;
        avatar.deathAt = performance.now();
      }
    }
    if (killed) this.pvpKills++;
    this.broadcast({
      type: 'hit',
      fromId: this.localId,
      fromName: this.localName,
      toId,
      damage,
      part,
      killed,
    });
    if (killed && this.mode === 'host') {
      this.checkRoundEnd();
    }
  }

  notifyLocalDeath(broadcastSelfKill = false): void {
    this.localAlive = false;
    this.localHp = 0;
    this.pvpDeaths++;
    if (broadcastSelfKill && this.connected && this.localId) {
      this.broadcast({
        type: 'hit',
        fromId: this.localId,
        fromName: this.localName,
        toId: this.localId,
        damage: 100,
        part: 'chest',
        killed: true,
      });
    }
    if (this.mode === 'host') this.checkRoundEnd();
  }

  getHitboxMeshes(): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    for (const avatar of this.avatars.values()) {
      if (avatar.alive && avatar.group.visible && avatar.team !== this.localTeam) {
        meshes.push(...avatar.hitboxes);
      }
    }
    return meshes;
  }

  getAvatar(id: string): RemoteAvatar | undefined {
    return this.avatars.get(id);
  }

  getTeamCounts(): { blueAlive: number; blueTotal: number; goldAlive: number; goldTotal: number } {
    let blueAlive = 0;
    let blueTotal = 0;
    let goldAlive = 0;
    let goldTotal = 0;
    if (this.localTeam === 'blue') {
      blueTotal++;
      if (this.localAlive) blueAlive++;
    } else {
      goldTotal++;
      if (this.localAlive) goldAlive++;
    }
    for (const avatar of this.avatars.values()) {
      if (avatar.team === 'blue') {
        blueTotal++;
        if (avatar.alive) blueAlive++;
      } else {
        goldTotal++;
        if (avatar.alive) goldAlive++;
      }
    }
    return { blueAlive, blueTotal, goldAlive, goldTotal };
  }

  private createAvatar(id: string, name: string, team: PvPTeam): RemoteAvatar {
    const group = new THREE.Group();
    const torso = new THREE.Group();
    group.add(torso);
    const hitboxes: THREE.Mesh[] = [];

    const addHitbox = (
      parent: THREE.Object3D,
      size: [number, number, number],
      pos: [number, number, number],
      part: HitboxName,
    ): void => {
      const hb = new THREE.Mesh(new THREE.BoxGeometry(...size), invisMat);
      hb.position.set(...pos);
      hb.userData.hitbox = part;
      hb.userData.pvpId = id;
      parent.add(hb);
      hitboxes.push(hb);
    };

    const headHb = new THREE.Mesh(new THREE.SphereGeometry(7.0, 10, 8), invisMat);
    headHb.position.set(0, 66.4, 0);
    headHb.userData.hitbox = 'head';
    headHb.userData.pvpId = id;
    torso.add(headHb);
    hitboxes.push(headHb);

    addHitbox(torso, [28, 22, 16], [0, 50, 0], 'chest');
    addHitbox(torso, [24, 12, 14], [0, 33, 0], 'stomach');

    const armLeft = new THREE.Group();
    armLeft.position.set(-18, 57, 0);
    addHitbox(armLeft, [8, 30, 10], [0, -13, 0], 'armLeft');
    torso.add(armLeft);

    const armRight = new THREE.Group();
    armRight.position.set(18, 57, 0);
    addHitbox(armRight, [8, 30, 10], [0, -13, 0], 'armRight');
    torso.add(armRight);

    const legLeft = new THREE.Group();
    legLeft.position.set(-7.5, 32, 0);
    addHitbox(legLeft, [11, 32, 14], [0, -16, 0], 'legLeft');
    group.add(legLeft);

    const legRight = new THREE.Group();
    legRight.position.set(7.5, 32, 0);
    addHitbox(legRight, [11, 32, 14], [0, -16, 0], 'legRight');
    group.add(legRight);

    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 256;
    labelCanvas.height = 68;
    drawNameplate(labelCanvas, name, 100, team);
    const labelTex = new THREE.CanvasTexture(labelCanvas);
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: true }),
    );
    sprite.scale.set(52, 14, 1);
    sprite.position.set(0, 88, 0);
    group.add(sprite);

    const teamRing = new THREE.Mesh(teamRingGeo, team === 'blue' ? blueRingMat : goldRingMat);
    teamRing.rotation.x = Math.PI / 2;
    teamRing.position.y = 0.8;
    group.add(teamRing);

    const spawn = getTeamSpawn(team, 0);
    group.position.set(spawn.x, 0, spawn.z);
    group.rotation.y = spawn.yaw;
    this.scene.add(group);
    const avatar: RemoteAvatar = {
      id,
      name,
      team,
      group,
      hitboxes,
      targetPos: new THREE.Vector3(spawn.x, 0, spawn.z),
      targetYaw: spawn.yaw,
      targetPitch: 0,
      smoothPitch: 0,
      smoothCrouch: 0,
      hp: 100,
      alive: true,
      crouch: false,
      deathAt: 0,
      labelCanvas,
      labelTex,
      lastHpDrawn: 100,
      lastNameDrawn: name,
      lastTeamDrawn: team,
      torso,
      armLeft,
      armRight,
      legLeft,
      legRight,
      movePhase: Math.random() * Math.PI * 2,
      smoothSpeed: 0,
      smoothFwd: 0,
      smoothStrafe: 0,
      smoothVy: 0,
      wasAirborne: false,
      landDip: 0,
      hitFlinch: 0,
      hitFlashUntil: 0,
      lastAnimPos: new THREE.Vector3(spawn.x, 0, spawn.z),
      cheyanne: null,
      teamRing,
      disposed: false,
      weaponId: 'ak47',
      lodTier: 3,
      animFrame: Math.floor(Math.random() * 8),
      animAccumDt: 0,
      pendJump: false,
      pendLand: false,
      prevAirborne: false,
      animMount: new WeaponMountSolver(),
      supportIK: new SupportHandIKSolver(),
    };
    onCheyanneReady(() => {
      if (avatar.disposed || avatar.cheyanne) return;
      const inst = instantiateCheyanne();
      if (!inst) return;
      avatar.cheyanne = inst;
      avatar.group.add(inst.root);
    });
    this.avatars.set(id, avatar);
    return avatar;
  }

  private updateAvatarState(s: PvPPlayerState): void {
    const isNew = !this.avatars.has(s.id);
    const avatar = this.avatars.get(s.id) ?? this.createAvatar(s.id, s.name, s.team);
    avatar.name = s.name;
    if (avatar.team !== s.team) {
      avatar.team = s.team;
      avatar.teamRing.material = s.team === 'blue' ? blueRingMat : goldRingMat;
    }
    const eyeOffset = s.crouch ? 46 : 64;
    avatar.targetPos.set(s.x, s.y - eyeOffset, s.z);
    avatar.targetYaw = s.yaw;
    avatar.targetPitch = s.pitch;
    // Snap immediately on first packet or large teleports (round respawn / bay switch)
    if (isNew || avatar.group.position.distanceToSquared(avatar.targetPos) > 350 * 350) {
      avatar.group.position.copy(avatar.targetPos);
      avatar.lastAnimPos.copy(avatar.targetPos);
      avatar.group.rotation.y = s.yaw;
      avatar.smoothPitch = s.pitch;
      avatar.smoothCrouch = s.crouch ? 1 : 0;
    }
    if (avatar.alive && !s.alive) avatar.deathAt = performance.now();
    const nowMs = performance.now();
    if (avatar.lastSnapshotAt !== undefined) {
      const dtSec = Math.max(0.01, (nowMs - avatar.lastSnapshotAt) / 1000);
      avatar.lastVelX = s.vx ?? (avatar.targetPos.x - avatar.group.position.x) / dtSec;
      avatar.lastVelY = s.vy ?? (avatar.targetPos.y - avatar.group.position.y) / dtSec;
      avatar.lastVelZ = s.vz ?? (avatar.targetPos.z - avatar.group.position.z) / dtSec;
    } else {
      avatar.lastVelX = s.vx ?? 0;
      avatar.lastVelY = s.vy ?? 0;
      avatar.lastVelZ = s.vz ?? 0;
    }
    avatar.lastSnapshotAt = nowMs;
    avatar.targetPlanarSpeed = s.planarSpeed;
    if (s.weapon) avatar.weaponId = s.weapon;
    avatar.hp = s.hp;
    avatar.alive = s.alive;
    avatar.crouch = s.crouch;
  }

  private removeAvatar(id: string): void {
    const avatar = this.avatars.get(id);
    if (!avatar) return;
    avatar.disposed = true;
    this.scene.remove(avatar.group);
    avatar.labelTex.dispose();
    this.avatars.delete(id);
  }

  update(dt: number, now: number): void {
    // N3: interpolation delay (~120ms) + slerped yaw; bounded 200ms extrapolation on snapshot loss
    const interpAlpha = Math.min(1, dt * (1000 / N3_INTERP_DELAY_MS));
    for (const avatar of this.avatars.values()) {
      const lodDistUnits = Math.hypot(
        avatar.group.position.x - this.lodOrigin.x,
        avatar.group.position.y - this.lodOrigin.y,
        avatar.group.position.z - this.lodOrigin.z,
      );
      const tierIdx = REMOTE_LOD_TIERS.indexOf(getRemoteLodTier(lodDistUnits));
      avatar.lodTier = tierIdx;
      const tier = REMOTE_LOD_TIERS[tierIdx];
      const sinceSnapMs = avatar.lastSnapshotAt !== undefined ? now - avatar.lastSnapshotAt : 0;
      if (sinceSnapMs > N3_INTERP_DELAY_MS && sinceSnapMs <= N3_INTERP_DELAY_MS + N3_MAX_EXTRAP_MS) {
        // Bounded velocity-only extrapolation (never extrapolates animState or weapon state)
        const extrapDt = Math.min(dt, N3_MAX_EXTRAP_MS / 1000);
        avatar.group.position.x += (avatar.lastVelX ?? 0) * extrapDt;
        avatar.group.position.y += (avatar.lastVelY ?? 0) * extrapDt;
        avatar.group.position.z += (avatar.lastVelZ ?? 0) * extrapDt;
      } else if (sinceSnapMs <= N3_INTERP_DELAY_MS) {
        avatar.group.position.lerp(avatar.targetPos, interpAlpha);
      }
      let dyaw = avatar.targetYaw - avatar.group.rotation.y;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const yawStep = dyaw * interpAlpha;
      avatar.group.rotation.y += yawStep;
      const turnRate = dt > 0.0005 ? yawStep / dt : 0;

      // Smooth crouch height blend (avoid squashing Cheyanne's skeleton — crouch bends her knees instead)
      const crouchTarget = avatar.crouch ? 1 : 0;
      avatar.smoothCrouch += (crouchTarget - avatar.smoothCrouch) * Math.min(1, dt * 14);
      avatar.group.scale.y = 1;

      // Smooth aim pitch tracking for weapon arm & upper torso
      avatar.smoothPitch += (avatar.targetPitch - avatar.smoothPitch) * Math.min(1, dt * 14);

      if (dt > 0.0005 && avatar.alive) {
        const dx = avatar.group.position.x - avatar.lastAnimPos.x;
        const dy = avatar.group.position.y - avatar.lastAnimPos.y;
        const dz = avatar.group.position.z - avatar.lastAnimPos.z;
        const dist = Math.hypot(dx, dz);
        const instVx = dist < 120 ? dx / dt : 0;
        const instVz = dist < 120 ? dz / dt : 0;
        const instVy = Math.abs(dy) < 120 ? dy / dt : 0;
        const instSpeed = Math.hypot(instVx, instVz);

        // Convert world velocity into avatar local space (forward = -Z in local frame)
        const yaw = avatar.group.rotation.y;
        const sinY = Math.sin(yaw);
        const cosY = Math.cos(yaw);
        const localFwd = -instVx * sinY - instVz * cosY;
        const localStrafe = instVx * cosY - instVz * sinY;

        const smooth = Math.min(1, dt * 11);
        avatar.smoothSpeed += (instSpeed - avatar.smoothSpeed) * smooth;
        avatar.smoothFwd += (localFwd - avatar.smoothFwd) * smooth;
        avatar.smoothStrafe += (localStrafe - avatar.smoothStrafe) * smooth;
        avatar.smoothVy += (instVy - avatar.smoothVy) * Math.min(1, dt * 14);

        const airborne = Math.abs(avatar.smoothVy) > 55;
        if (avatar.wasAirborne && !airborne) {
          avatar.landDip = Math.min(1, Math.max(avatar.landDip, 0.85));
        }
        avatar.wasAirborne = airborne;
        avatar.landDip = Math.max(0, avatar.landDip - dt * 3.8);

        const moveFactor = Math.min(1, avatar.smoothSpeed / 160);
        const fwdFactor = Math.max(-1, Math.min(1, avatar.smoothFwd / 160));
        const strafeFactor = Math.max(-1, Math.min(1, avatar.smoothStrafe / 160));
        if (dist > 0.05 && dist < 120 && !airborne) {
          avatar.movePhase += (dist / STEP_UNITS) * Math.PI;
        }
        const stride = Math.sin(avatar.movePhase);
        const swing = moveFactor * 0.64;
        const airBlend = airborne ? 1 : 0;
        const legLerp = Math.min(1, dt * 14);

        // Legs: forward/back stride blended with strafe side-step flare & mid-air tuck
        const legStrafe = stride * Math.abs(strafeFactor) * 0.22;
        const targetLegLX = airborne ? -0.4 : stride * swing * (0.42 + 0.58 * Math.abs(fwdFactor));
        const targetLegRX = airborne ? 0.28 : -stride * swing * (0.42 + 0.58 * Math.abs(fwdFactor));
        const targetLegLZ = airborne ? -0.06 : strafeFactor * 0.11 + legStrafe;
        const targetLegRZ = airborne ? 0.06 : strafeFactor * 0.11 - legStrafe;
        avatar.legLeft.rotation.x += (targetLegLX - avatar.legLeft.rotation.x) * legLerp;
        avatar.legRight.rotation.x += (targetLegRX - avatar.legRight.rotation.x) * legLerp;
        avatar.legLeft.rotation.z += (targetLegLZ - avatar.legLeft.rotation.z) * legLerp;
        avatar.legRight.rotation.z += (targetLegRZ - avatar.legRight.rotation.z) * legLerp;

        // Arms: support arm swings opposite stride; gun arm tracks aim pitch smoothly
        const clampedPitch = Math.max(-0.85, Math.min(0.85, avatar.smoothPitch));
        const targetArmLX = airborne ? 0.3 : -stride * swing * 0.58 + clampedPitch * 0.25;
        const targetArmRX = clampedPitch * 0.85 + stride * swing * 0.16;
        avatar.armLeft.rotation.x += (targetArmLX - avatar.armLeft.rotation.x) * legLerp;
        avatar.armRight.rotation.x += (targetArmRX - avatar.armRight.rotation.x) * legLerp;

        // Torso: bounce + idle breathing + landing dip + run pitch, strafe roll & hip counter-twist
        const idleBreath = Math.sin(now * 0.0028 + avatar.targetYaw) * 0.6;
        const runBob = Math.abs(stride) * 2.4 * moveFactor * (1 - airBlend);
        const dipOffset = -avatar.landDip * 4.5;
        avatar.torso.position.y = runBob + idleBreath * (1 - moveFactor) + dipOffset;
        avatar.torso.rotation.x += (fwdFactor * -0.11 + (airborne ? -0.07 : 0) + this.landDipOffset(avatar.landDip) + clampedPitch * 0.16 - avatar.hitFlinch * 0.3 - avatar.torso.rotation.x) * legLerp;
        avatar.hitFlinch = Math.max(0, avatar.hitFlinch - dt * 9.5);
        avatar.torso.rotation.z += (-strafeFactor * 0.095 - avatar.torso.rotation.z) * legLerp;
        avatar.torso.rotation.y += (stride * moveFactor * 0.1 * (1 - airBlend) - avatar.torso.rotation.y) * legLerp;

        const justJumped = airborne && !avatar.prevAirborne;
        const justLanded = !airborne && avatar.prevAirborne;
        avatar.prevAirborne = airborne;
        if (justJumped) avatar.pendJump = true;
        if (justLanded) avatar.pendLand = true;
        const cheyanne = avatar.cheyanne;
        const animator = cheyanne?.animator;
        const animDt = Math.min(dt + avatar.animAccumDt, 1 / 15);
        avatar.animFrame++;
        const runAnimator =
          Boolean(animator) &&
          (animator as { clips: Map<string, unknown> }).clips.size > 0 &&
          tier.mixerEveryNFrames > 0 &&
          (tier.mixerEveryNFrames === 1 || avatar.animFrame % tier.mixerEveryNFrames === 0);
        if (cheyanne && animator && runAnimator) {
          // WP 3.3B: remote avatars run the same single-owner CharacterAnimator as the
          // local player (locomotion blend, spring-bone cloth, FootIK, weapon additive),
          // throttled per LOD tier (LOD0 1x, LOD2 2x, LOD3 4x).
          const nonStanding =
            animator.state === 'HIT_KNOCKDOWN' || animator.state === 'GET_UP' || animator.state === 'LAND';
          animator.update({
            rawDelta: animDt,
            velXUnits: instVx,
            velZUnits: instVz,
            verticalVelocityUnits: instVy,
            airborne,
            crouching: avatar.crouch,
            justJumped: avatar.pendJump,
            justLanded: avatar.pendLand,
            desiredHeadingRad: yaw,
            aimPitchRad: clampedPitch,
            landingSpeedUnits: avatar.pendLand ? Math.max(0, -avatar.smoothVy) : 0,
            aiming: true,
            weaponAdditiveContext: {
              aiming: true,
              activeClipName: additiveClipForWeapon(avatar.weaponId),
              supportHandIKWeight: 1,
              advanceTime: !nonStanding,
            },
            groundColliders: tierIdx <= 1 ? this.groundColliders : [],
            fallbackGroundY: avatar.group.position.y,
            lodDistanceMeters: lodDistUnits / ASTERIA_UNITS_PER_METER,
          });
          avatar.pendJump = false;
          avatar.pendLand = false;
          avatar.animAccumDt = 0;
          const animHitFlinch = animator.hitReactions.phase !== 'NONE' ? 1 : 0;
          cheyanne.updateAnimatorDetails({
            timeMs: now,
            dt: animDt,
            moveFactor,
            airborne,
            hitFlinch: animHitFlinch,
            aimPitch: clampedPitch,
            holdingGun: true,
            weaponId: avatar.weaponId,
            fireKick: 0,
            phaseOffset: avatar.targetYaw,
          });
          const rifle = cheyanne.rifle;
          if (tier.enableIK && rifle && rifle.visible) {
            // Decoupled shoulder mount (WP 3.2) + right-grip / left-forend IK.
            avatar.animMount.update(
              cheyanne.root,
              {
                clavicleR: cheyanne.bones.clavicleR,
                upperarmR: cheyanne.bones.upperarmR,
                handR: cheyanne.bones.handR,
              },
              rifle,
              {
                weaponId: avatar.weaponId,
                yawRad: avatar.targetYaw,
                pitchRad: clampedPitch,
                recoil: ZERO_RECOIL,
                sway: null,
                delta: animDt,
                weight: 1,
              },
            );
            applyWeaponDualHandIK(avatar.supportIK, cheyanne.bones, rifle, avatar.weaponId, 1);
          }
        } else {
          avatar.animAccumDt += dt;
          if (cheyanne) {
            cheyanne.updatePose({
              time: now,
              dt,
              moveFactor,
              fwdFactor,
              strafeFactor,
              stride,
              movePhase: avatar.movePhase,
              airborne,
              vy: avatar.smoothVy,
              turnRate,
              landDip: avatar.landDip,
              hitFlinch: avatar.hitFlinch,
              aimPitch: clampedPitch,
              crouch: avatar.smoothCrouch,
              holdingGun: true,
              phaseOffset: avatar.targetYaw,
            });
          }
        }

                avatar.lastAnimPos.copy(avatar.group.position);
      }

      // Brief emissive white flash on hit (per-avatar via SkinnedMesh material swap or fallback torso pulse)
      const flashing = avatar.alive && now < avatar.hitFlashUntil;
      if (avatar.cheyanne) {
        avatar.cheyanne.setFlashMaterial(flashing ? HIT_FLASH_MAT : null);
      } else {
        avatar.torso.scale.setScalar(flashing ? 1.045 : 1);
      }
      if (avatar.alive) {
        avatar.group.rotation.z = 0;
        avatar.group.visible = true;
      } else {
        const elapsed = now - avatar.deathAt;
        const fallT = Math.min(1, elapsed / 480);
        const fallEase = 1 - Math.pow(1 - fallT, 3);
        avatar.group.rotation.z = fallEase * (Math.PI / 2);
        avatar.group.visible = elapsed < 1800;
      }
      if (
        avatar.hp !== avatar.lastHpDrawn ||
        avatar.name !== avatar.lastNameDrawn ||
        avatar.team !== avatar.lastTeamDrawn
      ) {
        drawNameplate(avatar.labelCanvas, avatar.name, avatar.hp, avatar.team);
        avatar.labelTex.needsUpdate = true;
        avatar.lastHpDrawn = avatar.hp;
        avatar.lastNameDrawn = avatar.name;
        avatar.lastTeamDrawn = avatar.team;
      }
    }
  }

  private landDipOffset(dip: number): number {
    return dip * 0.09;
  }
}
