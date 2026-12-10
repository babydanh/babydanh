// Pure logic behind the desk controls: music volume and playlist, on/off fades, the keyboard backlight wave.

// Titles are display names for the two files in /public.
export const TRACKS = [
  { file: 'music.mp3', title: 'Late night coding' },
  { file: 'music2.mp3', title: 'After hours' },
];
export const DEFAULT_VOLUME = 0.85;
export const VOLUME_STEP = 0.1;
export const VOLUME_KEY = 'babydanh:volume';
// Seconds a lamp or the PC takes to fade between on and off.
export const FADE_SECONDS = 0.5;
// The rainbow spans this share of the hue circle across the keyboard and drifts this many turns per second.
const KEY_WAVE_SPAN = 0.7;
const KEY_WAVE_SPEED = 0.07;

export function clampVolume(value) {
  if (!Number.isFinite(value)) return DEFAULT_VOLUME;
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100));
}

export function stepVolume(volume, direction) {
  return clampVolume(volume + direction * VOLUME_STEP);
}

// What localStorage gave back (a string or null) as a volume.
export function parseVolume(stored) {
  if (stored === null || stored === undefined || stored === '') return DEFAULT_VOLUME;
  return clampVolume(Number(stored));
}

export function trackIndex(index) {
  return ((index % TRACKS.length) + TRACKS.length) % TRACKS.length;
}

// Move `value` (0 = off, 1 = on) towards its switch position; a full fade takes `seconds`.
export function fade(value, on, delta, seconds = FADE_SECONDS) {
  const step = delta / seconds;
  return on ? Math.min(1, value + step) : Math.max(0, value - step);
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '--:--';
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function progressOf(time, duration) {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return Math.min(1, Math.max(0, time / duration));
}

// Hue (0..1) of the backlight at `u` (0 = left edge of the keyboard, 1 = right edge) at time `t` seconds.
export function keyHue(u, t) {
  const hue = (u * KEY_WAVE_SPAN - t * KEY_WAVE_SPEED) % 1;
  return hue < 0 ? hue + 1 : hue;
}

// What a click on a clickable object (`key`, or null for empty space) means while `current` is in close-up.
// In a close-up only the object itself reacts; any other click leaves. The PC power button works from anywhere.
export function clickIntent(current, key) {
  if (key === 'power') return 'power';
  if (current) return key === current ? 'use' : 'leave';
  return key ? 'focus' : 'leave';
}
