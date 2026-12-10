'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_VOLUME, TRACKS, VOLUME_KEY, clampVolume, parseVolume, stepVolume, trackIndex } from './controls';

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || '';
const trackUrl = (index) => `${BASE_PATH}/${TRACKS[index].file}`;

// localStorage can be blocked (private mode, settings): the value then lasts for this visit only.
function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // blocked storage: nothing to remember
  }
}

// The desk's music player. It starts when the loading screen ends, or on the visitor's first press if the browser
// blocks sound until then; the two tracks then loop one after the other. The volume is remembered.
export function useMusic() {
  const audioRef = useRef(null);
  // chosen: the visitor pressed play or pause themselves, so the music no longer starts on its own.
  const live = useRef({ track: 0, volume: DEFAULT_VOLUME, muted: false, chosen: false });
  const [playing, setPlaying] = useState(false);
  const [track, setTrack] = useState(0);
  const [volume, setVolumeState] = useState(DEFAULT_VOLUME);
  const [muted, setMuted] = useState(false);

  const skip = useCallback((step) => {
    const next = trackIndex(live.current.track + step);
    live.current.track = next;
    setTrack(next);
    const audio = audioRef.current;
    if (!audio) return; // nothing has played yet: only the title changes
    audio.src = trackUrl(next);
    audio.play().catch(() => {});
  }, []);

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      const audio = new Audio(trackUrl(live.current.track));
      audio.volume = live.current.volume;
      audio.muted = live.current.muted;
      audio.addEventListener('play', () => setPlaying(true));
      audio.addEventListener('pause', () => setPlaying(false));
      audio.addEventListener('ended', () => skip(1));
      audioRef.current = audio;
    }
    return audioRef.current;
  }, [skip]);

  const toggle = useCallback(() => {
    live.current.chosen = true;
    const audio = ensureAudio();
    if (audio.paused) audio.play().catch(() => {}); // a refused or failed start simply stays paused
    else audio.pause();
  }, [ensureAudio]);

  // Start the music as soon as the browser allows it: right away if it may, otherwise on the visitor's first press
  // anywhere. A press on a music control (or Space, which is play/pause) is left to that control.
  const autoplay = useCallback(() => {
    const audio = ensureAudio();
    audio.play().catch(() => {
      const events = ['pointerdown', 'keydown', 'touchend'];
      const stop = () => events.forEach((name) => window.removeEventListener(name, start, true));
      function start(event) {
        if (live.current.chosen) return stop();
        if (event.key === ' ' || event.target.closest?.('[data-music-control]')) return undefined;
        stop();
        return audio.play().catch(() => {});
      }
      events.forEach((name) => window.addEventListener(name, start, true));
    });
  }, [ensureAudio]);

  const setVolume = useCallback((value) => {
    const next = clampVolume(value);
    live.current.volume = next;
    setVolumeState(next);
    if (audioRef.current) audioRef.current.volume = next;
    writeStorage(VOLUME_KEY, String(next));
  }, []);

  const nudge = useCallback((direction) => setVolume(stepVolume(live.current.volume, direction)), [setVolume]);

  const toggleMute = useCallback(() => {
    live.current.muted = !live.current.muted;
    setMuted(live.current.muted);
    if (audioRef.current) audioRef.current.muted = live.current.muted;
  }, []);

  useEffect(() => {
    let stored = null;
    try {
      stored = window.localStorage.getItem(VOLUME_KEY);
    } catch {
      // storage can be blocked: keep the default
    }
    live.current.volume = parseVolume(stored);
    setVolumeState(live.current.volume);
    return () => audioRef.current?.pause();
  }, []);

  return useMemo(
    () => ({ audioRef, playing, track, volume, muted, toggle, autoplay, skip, setVolume, nudge, toggleMute }),
    [playing, track, volume, muted, toggle, autoplay, skip, setVolume, nudge, toggleMute],
  );
}
