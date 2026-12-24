import { Injectable } from '@angular/core';
import { soundForRank, renderCue, sampleRate, isRankSound, rankClips, type SoundId, type RankSoundId, type RevealSoundId } from '../blindbox/reveal/sound-library';

@Injectable({ providedIn: 'root' })
export class SoundService {
  private audioCtx: AudioContext | null = null;
  private keyAddedAudio: HTMLAudioElement = new Audio('assets/sounds/key_added.wav');

  private tearEffectAudio: HTMLAudioElement = new Audio('assets/sounds/tear_effect.mp3');
  private forgeAudio: HTMLAudioElement = new Audio('assets/sounds/forge.mp3');

  public isMuted: boolean = localStorage.getItem('pokedex_sound_muted') === 'true';

  constructor() {
    this.keyAddedAudio.volume = 0.5; // Adjust default volume (0.0 to 1.0)
    this.keyAddedAudio.load();
    this.tearEffectAudio.volume = 0.35;
  }

  private getContext(): AudioContext {
    if (!this.audioCtx) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      this.audioCtx = new AudioContextClass();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  toggleMute(): boolean {
    this.isMuted = !this.isMuted;
    if (this.isMuted) this.stopRaritySound();
    localStorage.setItem('pokedex_sound_muted', String(this.isMuted));
    return this.isMuted;
  }

  playKeyClick(): void {
    if (this.isMuted) return;
    try {
      const ctx = this.getContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(800, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1400, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.01, ctx.currentTime + 0.08);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    } catch {}
  }

  playForgeAudio(): void {
    if (this.isMuted) return;
    try {
      this.forgeAudio.currentTime = 0;
      this.forgeAudio.play().catch(() => {});
    } catch {}
  }

  // Son de déchirure du paquet
  playSealBreak(): void {
    if (this.isMuted) return;
    // Unlock Web Audio on the opening gesture, before the asynchronous draw completes.
    try { this.getContext(); } catch {}
    try {
      this.tearEffectAudio.currentTime = 0;
      this.tearEffectAudio.play().catch(() => {});
    } catch {}
  }

  playKeyAdded(): void {
    if (this.isMuted) return;
    try {
      // Reset playhead so rapid triggers replay immediately
      this.keyAddedAudio.currentTime = 0;
      this.keyAddedAudio.play().catch(() => {});
    } catch {}
  }

  playCardFlip(volume = 0.25): void {
    if (this.isMuted) return;
    try {
      const ctx = this.getContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(300, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(750, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(volume, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.01, ctx.currentTime + 0.15);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } catch {}
  }

  /** Subtle rising metallic foil crackle tick while tearing the pack. */
  playTearTick(progress: number): void {
    if (this.isMuted) return;
    try {
      const ctx = this.getContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const baseFreq = 520 + Math.min(100, Math.max(0, progress)) * 9;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(baseFreq, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.35, ctx.currentTime + 0.045);
      gain.gain.setValueAtTime(0.07, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.005, ctx.currentTime + 0.045);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.05);
    } catch {}
  }

  private readonly sounds = new Map<SoundId, AudioBuffer>();
  private cue?: { source: AudioBufferSourceNode; gain: GainNode };

  stopRaritySound(): void {
    this.playback++;
    if (!this.cue) return;
    const { source, gain } = this.cue;
    this.cue = undefined;
    const now = gain.context.currentTime;
    gain.gain.setTargetAtTime(0, now, 0.008);
    source.stop(now + 0.04);
  }

  private readonly clips = new Map<RankSoundId, Promise<AudioBuffer>>();
  private playback = 0;

  private loadClip(ctx: AudioContext, key: RankSoundId): Promise<AudioBuffer> {
    const pending = this.clips.get(key);
    if (pending) return pending;
    // Keep the saved rank IDs while invalidating the first edition of these files.
    const clip = fetch('assets/sounds/rarity/' + rankClips[key].file + '.wav?v=2')
      .then(response => {
        if (!response.ok) throw new Error('Audio unavailable');
        return response.arrayBuffer();
      })
      .then(bytes => ctx.decodeAudioData(bytes))
      .catch(error => {
        this.clips.delete(key);
        throw error;
      });
    this.clips.set(key, clip);
    return clip;
  }

  prepareRaritySound(key: RevealSoundId | null): void {
    if (!key || !isRankSound(key) || this.isMuted) return;
    try {
      void this.loadClip(this.getContext(), key).catch(() => {});
    } catch {}
  }

  private startCue(ctx: AudioContext, buffer: AudioBuffer, volume: number, offset = 0): void {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(ctx.destination);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (this.cue?.source === source) this.cue = undefined;
    };
    source.start(0, offset);
    this.cue = { source, gain };
  }

  /** The admin's explicit listen action doesn't change the player's mute setting. */
  playRaritySound(
    id: string | null | undefined,
    tier: number,
    preview = false,
    onError?: () => void,
    revealStartedAt?: number
  ): boolean {
    this.stopRaritySound();
    const key = soundForRank(id, tier);
    if (!key || (this.isMuted && !preview)) return false;
    try {
      const ctx = this.getContext();
      // These masters already scale by rank. One gain also keeps five simultaneous
      // reveals spaced 350 ms apart below -1.5 dBTP in any order.
      const volume = isRankSound(key) ? 0.42 : preview ? 0.54 : tier <= 2 ? 0.26 : tier === 3 ? 0.41 : 0.54;
      if (isRankSound(key)) {
        const request = this.playback;
        void this.loadClip(ctx, key).then(buffer => {
          // A slow download must never play over a different card, after mute or after dismissal.
          if (request !== this.playback) return;
          const elapsed = revealStartedAt === undefined ? 0 : Math.max(0, Date.now() - revealStartedAt);
          const { impact } = rankClips[key];
          // Join the reveal timeline only if the clip's impact can still play on time.
          if (revealStartedAt !== undefined && elapsed > Math.max(16, impact)) return;
          this.startCue(ctx, buffer, volume, elapsed > 16 ? elapsed / 1000 : 0);
        }).catch(() => {
          if (request === this.playback) onError?.();
        });
        return true;
      }
      let buffer = this.sounds.get(key);
      if (!buffer) {
        const { left, right } = renderCue(key);
        buffer = ctx.createBuffer(2, left.length, sampleRate);
        buffer.copyToChannel(left, 0);
        buffer.copyToChannel(right, 1);
        this.sounds.set(key, buffer);
      }
      this.startCue(ctx, buffer, volume);
      return true;
    } catch {
      return false;
    }
  }
}
