export type KeybindAction =
  | 'forward'
  | 'backward'
  | 'left'
  | 'right'
  | 'walk'
  | 'crouch'
  | 'jump'
  | 'reload'
  | 'weapon'
  | 'knife'
  | 'charge'
  | 'inspect'
  | 'bay'
  | 'resetStats'
  | 'mute';

export type Keybinds = Record<KeybindAction, string>;

export const DEFAULT_KEYBINDS: Keybinds = {
  forward: 'KeyW',
  backward: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  walk: 'ShiftLeft',
  crouch: 'ControlLeft',
  jump: 'Space',
  reload: 'KeyR',
  weapon: 'KeyQ',
  knife: 'KeyX',
  charge: 'KeyE',
  inspect: 'KeyI',
  bay: 'KeyG',
  resetStats: 'KeyF',
  mute: 'KeyM',
};

export const KEYBIND_LIST: Array<{ action: KeybindAction; label: string }> = [
  { action: 'forward', label: '前進' },
  { action: 'backward', label: '後退' },
  { action: 'left', label: '左移' },
  { action: 'right', label: '右移' },
  { action: 'crouch', label: '蹲下' },
  { action: 'walk', label: '靜步' },
  { action: 'jump', label: '跳躍' },
  { action: 'reload', label: '換彈' },
  { action: 'weapon', label: '切換武器' },
  { action: 'knife', label: '快速切刀（武士刀）' },
  { action: 'charge', label: '劍氣蓄力（武士刀）' },
  { action: 'inspect', label: '檢視武器' },
  { action: 'bay', label: '切換訓練區' },
  { action: 'resetStats', label: '重置統計' },
  { action: 'mute', label: '靜音' },
];

const STORAGE_KEY = 'cs2lab-keybinds-v1';

export const formatKeyCode = (code: string): string => {
  if (!code) return '未設定';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const map: Record<string, string> = {
    Space: 'Space',
    ControlLeft: 'L-Ctrl',
    ControlRight: 'R-Ctrl',
    ShiftLeft: 'L-Shift',
    ShiftRight: 'R-Shift',
    AltLeft: 'L-Alt',
    AltRight: 'R-Alt',
    CapsLock: 'Caps',
    Backquote: '`',
    BracketLeft: '[',
    BracketRight: ']',
    Minus: '-',
    Equal: '=',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
  };
  return map[code] ?? code;
};

export const loadKeybinds = (): Keybinds => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_KEYBINDS };
    const parsed = JSON.parse(raw) as Partial<Keybinds>;
    const merged: Keybinds = { ...DEFAULT_KEYBINDS };
    for (const { action } of KEYBIND_LIST) {
      if (typeof parsed[action] === 'string') merged[action] = parsed[action]!;
    }
    return merged;
  } catch {
    return { ...DEFAULT_KEYBINDS };
  }
};

export const saveKeybinds = (binds: Keybinds): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(binds));
  } catch {
    /* ignore storage quota or privacy-mode errors */
  }
};
