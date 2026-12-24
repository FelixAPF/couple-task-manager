import '@angular/compiler';
import { afterEach, expect, it, vi } from 'vitest';
import { SoundService } from './sound.service';

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const start = vi.fn();
  const stop = vi.fn();
  const resume = vi.fn(async () => {});
  const decode = vi.fn(async () => ({}));
  const fetch = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn() });
  vi.stubGlobal('Audio', class { load() {} async play() {} });
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('window', {
    AudioContext: class {
      state = 'suspended';
      resume = resume;
      decodeAudioData = decode;
      createBufferSource() { return { connect: vi.fn(), start, stop }; }
      createGain() {
        return { connect: vi.fn(), context: { currentTime: 1 }, gain: { setTargetAtTime: vi.fn() } };
      }
    },
  });
  return { sound: new SoundService(), start, stop, fetch, decode, resume };
}

it('shares a single fetch and decode between warmup, reveal and replay', async () => {
  const { sound, fetch, decode, start, stop } = setup();
  sound.prepareRaritySound('RANK_8');
  expect(start).not.toHaveBeenCalled();
  expect(sound.playRaritySound('RANK_8', 5)).toBe(true);
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  sound.playRaritySound('RANK_8', 5);
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
  expect(fetch).toHaveBeenCalledExactlyOnceWith('assets/sounds/rarity/ancestral.wav?v=2');
  expect(decode).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledTimes(1);
});

it('discards pending clips on close, mute and replacement, and respects explicit preview', async () => {
  const { sound, start, fetch } = setup();
  sound.playRaritySound('RANK_7', 5);
  sound.stopRaritySound();
  sound.playRaritySound('RANK_1', 1);
  sound.toggleMute();
  expect(sound.playRaritySound('RANK_2', 2)).toBe(false);
  expect(sound.playRaritySound('SILENT', 5, true)).toBe(false);
  sound.playRaritySound('RANK_3', 4, true);
  sound.playRaritySound('RANK_4', 4, true);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(start).toHaveBeenCalledTimes(1);
  expect(sound.isMuted).toBe(true);
});

it('reports a failed preview and allows a retry', async () => {
  const { sound, start, fetch } = setup();
  const error = vi.fn();
  fetch.mockRejectedValueOnce(new Error('unavailable'));
  sound.playRaritySound('RANK_9', 5, true, error);
  await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
  sound.playRaritySound('RANK_9', 5, true, error);
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('joins a loading clip at the current reveal timestamp before impact', async () => {
  const { sound, start } = setup();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1300);
  try {
    sound.playRaritySound('RANK_9', 5, false, undefined, 1000);
    await vi.waitFor(() => expect(start).toHaveBeenCalledExactlyOnceWith(0, 0.3));
  } finally {
    clock.mockRestore();
  }
});

it('silences a clip that finished loading after its impact has passed', async () => {
  const { sound, start } = setup();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(2300);
  try {
    await new Promise<void>(resolve => {
      sound.playRaritySound('RANK_9', 5, false, undefined, 1000);
      setTimeout(resolve, 0);
    });
    expect(start).not.toHaveBeenCalled();
    sound.playRaritySound('RANK_9', 5, true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledExactlyOnceWith(0, 0));
  } finally {
    clock.mockRestore();
  }
});

it('unlocks audio on the opening gesture without disclosing the rank or ignoring mute', () => {
  const { sound, start, fetch, resume } = setup();
  sound.playSealBreak();
  expect(resume).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  sound.toggleMute();
  sound.playSealBreak();
  expect(resume).toHaveBeenCalledOnce();
});
