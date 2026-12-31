import { DEFAULT_KEYBINDS, type Keybinds } from './keybinds';

export type InputEvent =
  | { type: 'look'; time: number; dx: number; dy: number }
  | { type: 'key'; time: number; code: string; down: boolean }
  | { type: 'fireDown'; time: number }
  | { type: 'fireUp'; time: number }
  | { type: 'chargeDown'; time: number }
  | { type: 'chargeUp'; time: number }
  | { type: 'scope'; time: number }
  | { type: 'reload'; time: number }
  | { type: 'panel'; time: number }
  | { type: 'resetStats'; time: number }
  | { type: 'mute'; time: number }
  | { type: 'weapon'; time: number }
  | { type: 'knife'; time: number }
  | { type: 'inspect'; time: number }
  | { type: 'bay'; time: number }
  | { type: 'mode'; time: number; index: number };

type CoalescedMouseEvent = MouseEvent & { getCoalescedEvents?: () => MouseEvent[] };

export class InputManager {
  private queue: InputEvent[] = [];
  private locked = false;
  private rebinding = false;
  private keybinds: Keybinds = { ...DEFAULT_KEYBINDS };
  onError?: (message: string) => void;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement, keybinds?: Keybinds) {
    this.canvas = canvas;
    if (keybinds) this.keybinds = { ...keybinds };
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    canvas.addEventListener('contextmenu', this.onContextMenu);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('pointerlockerror', this.onPointerLockError);
  }

  get isLocked(): boolean {
    return this.locked;
  }

  /** Dev-only (?nolock): accept keys without Pointer Lock for in-app-browser QA. */
  private readonly freeKeys: boolean =
    import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('nolock');

  private get inputActive(): boolean {
    return this.locked || this.freeKeys;
  }

  setKeybinds(keybinds: Keybinds): void {
    this.keybinds = { ...keybinds };
  }

  setRebinding(active: boolean): void {
    this.rebinding = active;
  }

  requestLock(): void {
    this.canvas.tabIndex = 0;
    this.canvas.focus({ preventScroll: true });
    try {
      const request = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (request && typeof request.catch === 'function') {
        void request.catch((error: unknown) => this.reportError(error));
      }
    } catch (error) {
      this.reportError(error);
    }
  }

  private reportError(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    console.warn('Pointer lock rejected:', message);
    this.onError?.(message);
  }

  releaseLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  drain(until: number): InputEvent[] {
    const ready: InputEvent[] = [];
    const pending: InputEvent[] = [];
    for (const event of this.queue) (event.time <= until ? ready : pending).push(event);
    this.queue = pending;
    ready.sort((a, b) => a.time - b.time);
    return ready;
  }

  clear(): void {
    this.queue = [];
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('pointerlockerror', this.onPointerLockError);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat || this.rebinding) return;
    if (event.code === 'Tab') {
      event.preventDefault();
      this.queue.push({ type: 'panel', time: event.timeStamp });
      return;
    }
    if (!this.inputActive) return;
    const kb = this.keybinds;
    this.queue.push({ type: 'key', time: event.timeStamp, code: event.code, down: true });
    if (event.code === 'Space' || event.code === kb.jump) event.preventDefault();
    if (kb.reload && event.code === kb.reload) this.queue.push({ type: 'reload', time: event.timeStamp });
    else if (kb.resetStats && event.code === kb.resetStats) this.queue.push({ type: 'resetStats', time: event.timeStamp });
    else if (kb.mute && event.code === kb.mute) this.queue.push({ type: 'mute', time: event.timeStamp });
    else if (kb.weapon && event.code === kb.weapon) this.queue.push({ type: 'weapon', time: event.timeStamp });
    else if (kb.knife && event.code === kb.knife) this.queue.push({ type: 'knife', time: event.timeStamp });
    else if (kb.charge && event.code === kb.charge) this.queue.push({ type: 'chargeDown', time: event.timeStamp });
    else if (kb.inspect && event.code === kb.inspect) this.queue.push({ type: 'inspect', time: event.timeStamp });
    else if (kb.bay && event.code === kb.bay) this.queue.push({ type: 'bay', time: event.timeStamp });
    else if (/^Digit[1-9]$/.test(event.code)) this.queue.push({ type: 'mode', time: event.timeStamp, index: Number(event.code.slice(-1)) - 1 });
    else if (event.code === 'Digit0') this.queue.push({ type: 'mode', time: event.timeStamp, index: 9 });
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (!this.inputActive || this.rebinding) return;
    this.queue.push({ type: 'key', time: event.timeStamp, code: event.code, down: false });
    if (this.keybinds.charge && event.code === this.keybinds.charge) {
      this.queue.push({ type: 'chargeUp', time: event.timeStamp });
    }
  };

  private readonly onMouseDown = (event: MouseEvent): void => {
    if (!this.inputActive) return;
    if (event.button === 0) this.queue.push({ type: 'fireDown', time: event.timeStamp });
    if (event.button === 2) this.queue.push({ type: 'scope', time: event.timeStamp });
  };

  private readonly onMouseUp = (event: MouseEvent): void => {
    if (!this.inputActive) return;
    if (event.button === 0) this.queue.push({ type: 'fireUp', time: event.timeStamp });
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (!this.inputActive) return;
    const mouseEvent = event as CoalescedMouseEvent;
    const samples = typeof mouseEvent.getCoalescedEvents === 'function' ? mouseEvent.getCoalescedEvents() : [];
    if (samples.length === 0) {
      this.queue.push({ type: 'look', time: event.timeStamp, dx: event.movementX, dy: event.movementY });
      return;
    }
    for (const sample of samples) {
      if (sample.movementX || sample.movementY) this.queue.push({ type: 'look', time: sample.timeStamp, dx: sample.movementX, dy: sample.movementY });
    }
  };

  private readonly onContextMenu = (event: Event): void => event.preventDefault();

  private readonly onPointerLockChange = (): void => {
    this.locked = document.pointerLockElement === this.canvas;
    this.clear();
  };

  private readonly onPointerLockError = (): void => this.reportError(new Error('瀏覽器拒絕 Pointer Lock'));
}
