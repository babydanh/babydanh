import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_VOLUME, TRACKS, clampVolume, clickIntent, fade, formatTime, keyHue, parseVolume, progressOf, stepVolume, trackIndex } from './controls.js';

test('volume stays between 0 and 1 and falls back to the default for junk', () => {
  assert.equal(clampVolume(1.4), 1);
  assert.equal(clampVolume(-0.2), 0);
  assert.equal(clampVolume(0.337), 0.34);
  assert.equal(clampVolume(Number.NaN), DEFAULT_VOLUME);
});

test('volume steps up and down by a tenth and stops at the ends', () => {
  assert.equal(stepVolume(0.5, 1), 0.6);
  assert.equal(stepVolume(0.5, -1), 0.4);
  assert.equal(stepVolume(0.95, 1), 1);
  assert.equal(stepVolume(0.05, -1), 0);
});

test('a stored volume is restored, anything missing or broken gives the default', () => {
  assert.equal(parseVolume('0.8'), 0.8);
  assert.equal(parseVolume('0'), 0);
  assert.equal(parseVolume(null), DEFAULT_VOLUME);
  assert.equal(parseVolume(''), DEFAULT_VOLUME);
  assert.equal(parseVolume('loud'), DEFAULT_VOLUME);
});

test('the playlist loops in both directions', () => {
  assert.ok(TRACKS.length >= 2);
  assert.equal(trackIndex(TRACKS.length), 0);
  assert.equal(trackIndex(-1), TRACKS.length - 1);
  assert.equal(trackIndex(1), 1);
});

test('a switch fades linearly to its target and never overshoots', () => {
  assert.equal(fade(1, false, 0.25, 0.5), 0.5);
  assert.equal(fade(0.5, false, 1, 0.5), 0);
  assert.equal(fade(0, true, 0.25, 0.5), 0.5);
  assert.equal(fade(0.9, true, 1, 0.5), 1);
  assert.equal(fade(1, true, 0.016, 0.5), 1);
});

test('time reads as m:ss and unknown durations as dashes', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(84.6), '1:24');
  assert.equal(formatTime(600), '10:00');
  assert.equal(formatTime(Number.NaN), '--:--');
  assert.equal(formatTime(Infinity), '--:--');
});

test('progress is a share of the track and 0 while the duration is unknown', () => {
  assert.equal(progressOf(30, 120), 0.25);
  assert.equal(progressOf(130, 120), 1);
  assert.equal(progressOf(10, Number.NaN), 0);
  assert.equal(progressOf(10, 0), 0);
});

test('the keyboard wave gives neighbouring keys neighbouring hues and travels over time', () => {
  const left = keyHue(0, 0);
  const near = keyHue(0.05, 0);
  const right = keyHue(1, 0);
  assert.ok(Math.abs(near - left) < 0.1, 'keys next to each other differ only slightly');
  assert.notEqual(left, right);
  assert.notEqual(keyHue(0.5, 0), keyHue(0.5, 2));
  for (const hue of [keyHue(0, 0), keyHue(1, 1000), keyHue(0.3, -5)]) assert.ok(hue >= 0 && hue < 1);
});

test('in a close-up, a click anywhere but the object leaves; the power button always works', () => {
  assert.equal(clickIntent(null, 'pc'), 'focus');
  assert.equal(clickIntent('pc', 'pc'), 'use');
  assert.equal(clickIntent('pc', 'lamp'), 'leave');
  assert.equal(clickIntent('pc', 'office'), 'leave');
  assert.equal(clickIntent('pc', null), 'leave');
  assert.equal(clickIntent(null, null), 'leave');
  assert.equal(clickIntent('lamp', 'power'), 'power');
  assert.equal(clickIntent(null, 'power'), 'power');
});
