import * as THREE from 'three';
import type { HitboxName, WeaponId } from '../config';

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

export interface PvPPlayerState {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: boolean;
  weapon: WeaponId;
  hp: number;
  alive: boolean;
}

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

type PvPMessage =
  | { type: 'state'; state: PvPPlayerState }
  | { type: 'leave'; id: string }
  | PvPShotMsg
  | PvPHitMsg;

export interface RemoteAvatar {
  id: string;
  name: string;
  group: THREE.Group;
  hitboxes: THREE.Mesh[];
  targetPos: THREE.Vector3;
  targetYaw: number;
  hp: number;
  alive: boolean;
  crouch: boolean;
  deathAt: number;
  labelCanvas: HTMLCanvasElement;
  labelTex: THREE.CanvasTexture;
  lastHpDrawn: number;
  lastNameDrawn: string;
}

export interface PvPCallbacks {
  onStatus: (mode: PvPMode, text: string, roomCode: string, peerCount: number) => void;
  onRemoteShot: (msg: PvPShotMsg) => void;
  onLocalHit: (msg: PvPHitMsg) => void;
  onPeerJoined: (isHost: boolean, name: string) => void;
  onPeerLeft: (name: string) => void;
}

const PEER_PREFIX = 'cs2lab-';
const skinMat = new THREE.MeshStandardMaterial({ color: 0xc89e76, roughness: 0.9 });
const enemyShirtMat = new THREE.MeshStandardMaterial({ color: 0x2f6ec4, roughness: 0.78, emissive: 0x0a1e3a, emissiveIntensity: 0.25 });
const vestMat = new THREE.MeshStandardMaterial({ color: 0x1a2024, roughness: 0.78 });
const pantsMat = new THREE.MeshStandardMaterial({ color: 0x23292e, roughness: 0.92 });
const helmetMat = new THREE.MeshStandardMaterial({ color: 0x1c2530, roughness: 0.62, metalness: 0.35 });
const gunMat = new THREE.MeshStandardMaterial({ color: 0x181d20, roughness: 0.55, metalness: 0.55 });
const invisMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });

const generateCode = (): string => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
};

const drawNameplate = (canvas: HTMLCanvasElement, name: string, hp: number): void => {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(15, 20, 24, 0.82)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#f2f5f7';
  ctx.font = '700 26px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 14), canvas.width / 2, 22);
  // HP bar background
  const barX = 16;
  const barY = 44;
  const barW = canvas.width - 32;
  const barH = 12;
  ctx.fillStyle = '#2a3036';
  ctx.fillRect(barX, barY, barW, barH);
  const ratio = Math.max(0, Math.min(1, hp / 100));
  ctx.fillStyle = ratio > 0.5 ? '#4dc46a' : ratio > 0.25 ? '#e0a43b' : '#d9483b';
  ctx.fillRect(barX, barY, barW * ratio, barH);
};

export class PvPNetwork {
  mode: PvPMode = 'offline';
  localId = '';
  localName = 'Player';
  roomCode = '';
  localHp = 100;
  localAlive = true;
  pvpKills = 0;
  pvpDeaths = 0;

  private peer: PeerInstance | null = null;
  private connections = new Map<string, PeerConnection>();
  private avatars = new Map<string, RemoteAvatar>();
  private lastSendAt = 0;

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
      this.localHp = 100;
      this.localAlive = true;
      this.callbacks.onStatus('host', `房主已就緒！分享代碼：${this.roomCode}`, this.roomCode, 0);
    });

    peer.on('connection', (conn) => {
      this.registerConnection(conn, true);
    });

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
      const conn = peer.connect(PEER_PREFIX + clean, { reliable: false });
      this.registerConnection(conn, false);
    });

    peer.on('error', (err) => {
      const msg = err instanceof Error ? err.message : String((err as { type?: string })?.type ?? err);
      this.callbacks.onStatus('offline', `無法加入房間：${msg}`, '', 0);
      this.leave(true);
    });
  }

  private registerConnection(conn: PeerConnection, isHost: boolean): void {
    conn.on('open', () => {
      this.connections.set(conn.peer, conn);
      if (!isHost) {
        this.mode = 'client';
        this.localHp = 100;
        this.localAlive = true;
      }
      this.callbacks.onStatus(
        this.mode,
        isHost ? `房主 · 代碼 ${this.roomCode}（${this.connections.size} 名玩家）` : `已加入房間 ${this.roomCode}`,
        this.roomCode,
        this.connections.size,
      );
      this.callbacks.onPeerJoined(isHost, conn.peer);
    });

    conn.on('data', (raw) => {
      const msg = raw as PvPMessage;
      if (!msg || typeof msg !== 'object') return;
      // Host relays messages to other connected peers (multi-player star topology)
      if (this.mode === 'host') {
        for (const [id, other] of this.connections) {
          if (id !== conn.peer && other.open) other.send(msg);
        }
      }
      this.handleMessage(msg);
    });

    const handleClose = (): void => {
      this.connections.delete(conn.peer);
      const avatar = this.avatars.get(conn.peer);
      const name = avatar?.name ?? '玩家';
      this.removeAvatar(conn.peer);
      if (this.mode === 'client') {
        this.callbacks.onStatus('offline', '房主已關閉房間', '', 0);
        this.leave(true);
      } else if (this.mode === 'host') {
        this.callbacks.onStatus('host', `房主 · 代碼 ${this.roomCode}（${this.connections.size} 名玩家）`, this.roomCode, this.connections.size);
        this.callbacks.onPeerLeft(name);
      }
    };
    conn.on('close', handleClose);
    conn.on('error', handleClose);
  }

  private handleMessage(msg: PvPMessage): void {
    if (msg.type === 'state') {
      if (msg.state.id === this.localId) return;
      this.updateAvatarState(msg.state);
    } else if (msg.type === 'leave') {
      this.removeAvatar(msg.id);
    } else if (msg.type === 'shot') {
      if (msg.id !== this.localId) this.callbacks.onRemoteShot(msg);
    } else if (msg.type === 'hit') {
      if (msg.toId === this.localId) this.callbacks.onLocalHit(msg);
      const target = this.avatars.get(msg.toId);
      if (target) {
        target.hp = Math.max(0, target.hp - msg.damage);
        if (msg.killed) {
          target.alive = false;
          target.deathAt = performance.now();
        }
      }
    }
  }

  leave(silent = false): void {
    if (this.localId) {
      this.broadcast({ type: 'leave', id: this.localId });
    }
    for (const conn of this.connections.values()) {
      try { conn.close(); } catch { /* ignore */ }
    }
    this.connections.clear();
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
    if (!silent) this.callbacks.onStatus('offline', '已離開 PvP 房間（離線訓練模式）', '', 0);
  }

  private broadcast(msg: PvPMessage): void {
    for (const conn of this.connections.values()) {
      if (conn.open) {
        try { conn.send(msg); } catch { /* ignore */ }
      }
    }
  }

  sendState(state: Omit<PvPPlayerState, 'id' | 'name' | 'hp' | 'alive'>, now: number): void {
    if (!this.connected || !this.localId || this.connections.size === 0) return;
    if (now - this.lastSendAt < 33) return; // ~30 Hz sync
    this.lastSendAt = now;
    this.broadcast({
      type: 'state',
      state: {
        ...state,
        id: this.localId,
        name: this.localName,
        hp: this.localHp,
        alive: this.localAlive,
      },
    });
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
  }

  getHitboxMeshes(): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    for (const avatar of this.avatars.values()) {
      if (avatar.alive && avatar.group.visible) {
        meshes.push(...avatar.hitboxes);
      }
    }
    return meshes;
  }

  getAvatar(id: string): RemoteAvatar | undefined {
    return this.avatars.get(id);
  }

  private createAvatar(id: string, name: string): RemoteAvatar {
    const group = new THREE.Group();
    const hitboxes: THREE.Mesh[] = [];

    const addPart = (size: [number, number, number], pos: [number, number, number], mat: THREE.Material, part?: HitboxName): void => {
      const geo = new THREE.BoxGeometry(...size);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(...pos);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      if (part) {
        const hb = new THREE.Mesh(geo, invisMat);
        hb.position.set(...pos);
        hb.userData.hitbox = part;
        hb.userData.pvpId = id;
        group.add(hb);
        hitboxes.push(hb);
      }
    };

    const head = new THREE.Mesh(new THREE.SphereGeometry(6.3, 14, 12), skinMat);
    head.position.set(0, 66, 0);
    head.castShadow = true;
    group.add(head);

    const helmet = new THREE.Mesh(new THREE.SphereGeometry(6.9, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), helmetMat);
    helmet.position.set(0, 66.5, 0);
    helmet.castShadow = true;
    group.add(helmet);

    const headHb = new THREE.Mesh(new THREE.SphereGeometry(7.0, 12, 10), invisMat);
    headHb.position.set(0, 66.4, 0);
    headHb.userData.hitbox = 'head';
    headHb.userData.pvpId = id;
    group.add(headHb);
    hitboxes.push(headHb);

    addPart([28, 22, 16], [0, 50, 0], enemyShirtMat, 'chest');
    addPart([27, 10, 17.5], [0, 48, 0], vestMat);
    addPart([24, 12, 14], [0, 33, 0], enemyShirtMat, 'stomach');
    addPart([8, 30, 10], [-18, 44, 0], enemyShirtMat, 'armLeft');
    addPart([8, 30, 10], [18, 44, 0], enemyShirtMat, 'armRight');
    addPart([11, 32, 14], [-7.5, 16, 0], pantsMat, 'legLeft');
    addPart([11, 32, 14], [7.5, 16, 0], pantsMat, 'legRight');
    // Visible rifle barrel facing forward (-Z)
    addPart([3.5, 4.5, 32], [14, 48, -14], gunMat);

    // Floating nameplate + HP bar sprite
    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 256;
    labelCanvas.height = 68;
    drawNameplate(labelCanvas, name, 100);
    const labelTex = new THREE.CanvasTexture(labelCanvas);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false }));
    sprite.scale.set(52, 14, 1);
    sprite.position.set(0, 88, 0);
    group.add(sprite);

    this.scene.add(group);
    const avatar: RemoteAvatar = {
      id,
      name,
      group,
      hitboxes,
      targetPos: new THREE.Vector3(4400, 0, -2860),
      targetYaw: Math.PI,
      hp: 100,
      alive: true,
      crouch: false,
      deathAt: 0,
      labelCanvas,
      labelTex,
      lastHpDrawn: 100,
      lastNameDrawn: name,
    };
    this.avatars.set(id, avatar);
    return avatar;
  }

  private updateAvatarState(s: PvPPlayerState): void {
    const avatar = this.avatars.get(s.id) ?? this.createAvatar(s.id, s.name);
    avatar.name = s.name;
    // State sends eye position; avatar origin is at player's feet
    const eyeOffset = s.crouch ? 46 : 64;
    avatar.targetPos.set(s.x, s.y - eyeOffset, s.z);
    avatar.targetYaw = s.yaw;
    avatar.hp = s.hp;
    avatar.alive = s.alive;
    avatar.crouch = s.crouch;
  }

  private removeAvatar(id: string): void {
    const avatar = this.avatars.get(id);
    if (!avatar) return;
    this.scene.remove(avatar.group);
    avatar.labelTex.dispose();
    this.avatars.delete(id);
  }

  update(dt: number, now: number): void {
    const lerpAlpha = Math.min(1, dt * 16);
    for (const avatar of this.avatars.values()) {
      avatar.group.position.lerp(avatar.targetPos, lerpAlpha);
      // Smooth yaw interpolation
      let dy = avatar.targetYaw - avatar.group.rotation.y;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      avatar.group.rotation.y += dy * lerpAlpha;
      avatar.group.scale.y = avatar.crouch ? 0.75 : 1;
      if (avatar.alive) {
        avatar.group.rotation.z = 0;
        avatar.group.visible = true;
      } else {
        const elapsed = now - avatar.deathAt;
        avatar.group.rotation.z = Math.min(Math.PI / 2, (elapsed / 450) * (Math.PI / 2));
        avatar.group.visible = elapsed < 1800;
      }
      if (avatar.hp !== avatar.lastHpDrawn || avatar.name !== avatar.lastNameDrawn) {
        drawNameplate(avatar.labelCanvas, avatar.name, avatar.hp);
        avatar.labelTex.needsUpdate = true;
        avatar.lastHpDrawn = avatar.hp;
        avatar.lastNameDrawn = avatar.name;
      }
    }
  }
}
