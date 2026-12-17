export type FeedbackKind = 'selection' | 'tool' | 'toggle' | 'create' | 'delete' | 'transform' | 'confirm' | 'error';

export type FeedbackPreferences = {
  hapticsEnabled: boolean;
  soundsEnabled: boolean;
  hapticIntensity: number;
  soundVolume: number;
};

const STORAGE_KEY = 'triomesh.feedback.v1';
const DEFAULTS: FeedbackPreferences = {
  hapticsEnabled: true,
  soundsEnabled: true,
  hapticIntensity: 0.7,
  soundVolume: 0.32,
};

const PATTERNS: Record<FeedbackKind, number | number[]> = {
  selection: 8,
  tool: 12,
  toggle: 10,
  create: [12, 24, 16],
  delete: [22, 28, 22],
  transform: 6,
  confirm: [10, 30, 18],
  error: [28, 35, 28],
};

let audioContext: AudioContext | null = null;
let nativeHapticHandler: ((kind: FeedbackKind, intensity: number) => Promise<void>) | undefined;

export function setNativeHapticHandler(handler?: (kind: FeedbackKind, intensity: number) => Promise<void>): void {
  nativeHapticHandler = handler;
}
let preferences: FeedbackPreferences = { ...DEFAULTS };

export function readFeedbackPreferences(): FeedbackPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FeedbackPreferences>;
      preferences = {
        hapticsEnabled: parsed.hapticsEnabled !== false,
        soundsEnabled: parsed.soundsEnabled !== false,
        hapticIntensity: clamp(parsed.hapticIntensity ?? DEFAULTS.hapticIntensity, 0, 1),
        soundVolume: clamp(parsed.soundVolume ?? DEFAULTS.soundVolume, 0, 1),
      };
    }
  } catch { preferences = { ...DEFAULTS }; }
  return { ...preferences };
}

export function saveFeedbackPreferences(next: FeedbackPreferences): FeedbackPreferences {
  preferences = {
    hapticsEnabled: Boolean(next.hapticsEnabled),
    soundsEnabled: Boolean(next.soundsEnabled),
    hapticIntensity: clamp(next.hapticIntensity, 0, 1),
    soundVolume: clamp(next.soundVolume, 0, 1),
  };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences)); } catch { /* Settings remain active for this session. */ }
  return { ...preferences };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function playTone(frequency: number, duration: number, volume: number, type: OscillatorType = 'sine', delay = 0): void {
  const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return;
  try {
    audioContext ??= new AudioContextClass();
    if (audioContext.state === 'suspended') void audioContext.resume();
    const start = audioContext.currentTime + delay;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.015);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  } catch { /* Audio is best-effort when the browser blocks playback. */ }
}

function playSound(kind: FeedbackKind, volume: number): void {
  const v = volume * 0.22;
  switch (kind) {
    case 'selection': playTone(740, 0.045, v * 0.65); break;
    case 'tool': playTone(520, 0.055, v); playTone(780, 0.065, v * 0.45, 'sine', 0.045); break;
    case 'toggle': playTone(620, 0.04, v * 0.7); break;
    case 'create': playTone(440, 0.07, v); playTone(660, 0.09, v * 0.8, 'sine', 0.055); break;
    case 'delete': playTone(420, 0.07, v * 0.8); playTone(250, 0.11, v, 'triangle', 0.06); break;
    case 'transform': playTone(880, 0.025, v * 0.4); break;
    case 'confirm': playTone(660, 0.06, v); playTone(990, 0.09, v * 0.85, 'sine', 0.06); break;
    case 'error': playTone(220, 0.13, v, 'triangle'); break;
  }
}

export function emitFeedback(kind: FeedbackKind): void {
  if (typeof window === 'undefined') return;
  if (preferences.hapticsEnabled) {
    if (nativeHapticHandler) {
      void nativeHapticHandler(kind, preferences.hapticIntensity).catch(() => { /* Native haptics may be unavailable on the current device. */ });
    } else if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      const pattern = PATTERNS[kind];
      const scaled = Array.isArray(pattern)
        ? pattern.map(value => Math.max(1, Math.round(value * preferences.hapticIntensity)))
        : Math.max(1, Math.round(pattern * preferences.hapticIntensity));
      try { navigator.vibrate(scaled); } catch { /* Device does not expose vibration control. */ }
    }
  }
  if (preferences.soundsEnabled && preferences.soundVolume > 0) playSound(kind, preferences.soundVolume);
}
