export type InputEvent =
  | { type: 'look'; time: number; dx: number; dy: number }
  | { type: 'key'; time: number; code: string; down: boolean }
  | { type: 'fireDown'; time: number }
  | { type: 'fireUp'; time: number }
  | { type: 'scope'; time: number }
  | { type: 'reload'; time: number }
  | { type: 'panel'; time: number }
  | { type: 'resetStats'; time: number }
  | { type: 'mute'; time: number }
  | { type: 'weapon'; time: number }
  | { type: 'bay'; time: number }
  | { type: 'mode'; time: number; index: number };

type CoalescedMouseEvent = MouseEvent & { getCoalescedEvents?: () => MouseEvent[] };

export class InputManager {
  private queue: InputEvent[] = [];
  private locked = false;
  onError?: (message: string) => void;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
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
    if (event.repeat) return;
    if (event.code === 'Tab') {
      event.preventDefault();
      this.queue.push({ type: 'panel', time: event.timeStamp });
      return;
    }
    if (!this.locked) return;
    this.queue.push({ type: 'key', time: event.timeStamp, code: event.code, down: true });
    if (event.code === 'Space') event.preventDefault();
    if (event.code === 'KeyR') this.queue.push({ type: 'reload', time: event.timeStamp });
    if (event.code === 'KeyF') this.queue.push({ type: 'resetStats', time: event.timeStamp });
    if (event.code === 'KeyM') this.queue.push({ type: 'mute', time: event.timeStamp });
    if (event.code === 'KeyQ') this.queue.push({ type: 'weapon', time: event.timeStamp });
    if (event.code === 'KeyG') this.queue.push({ type: 'bay', time: event.timeStamp });
    if (/^Digit[1-9]$/.test(event.code)) this.queue.push({ type: 'mode', time: event.timeStamp, index: Number(event.code.slice(-1)) - 1 });
    if (event.code === 'Digit0') this.queue.push({ type: 'mode', time: event.timeStamp, index: 9 });
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (!this.locked) return;
    this.queue.push({ type: 'key', time: event.timeStamp, code: event.code, down: false });
  };

  private readonly onMouseDown = (event: MouseEvent): void => {
    if (!this.locked) return;
    if (event.button === 0) this.queue.push({ type: 'fireDown', time: event.timeStamp });
    if (event.button === 2) this.queue.push({ type: 'scope', time: event.timeStamp });
  };

  private readonly onMouseUp = (event: MouseEvent): void => {
    if (!this.locked) return;
    if (event.button === 0) this.queue.push({ type: 'fireUp', time: event.timeStamp });
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (!this.locked) return;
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
