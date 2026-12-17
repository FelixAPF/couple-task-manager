import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { MessageService } from 'primeng/api';
import { of, throwError } from 'rxjs';
import { afterEach, expect, it, vi } from 'vitest';
import { BlindBoxService } from '../../service/blind-box.service';
import { HouseholdService } from '../../service/household.service';
import { SoundService } from '../../service/sound.service';
import { HapticService } from '../../service/haptic.service';
import { TenPackComponent } from './ten-pack.component';
import {
  renderCue,
  soundBank,
  soundChoices,
  soundForRank,
  type SoundId,
} from '../reveal/sound-library';
import type { PokedexCard, UnboxResult } from '../../model/blind-box.model';
import { PokedexComponent } from './pokedex.component';

function setup(chancePercent: number, reduced = false) {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  const sound = {
    playCardFlip: vi.fn(),
    playSealBreak: vi.fn(),
    playKeyClick: vi.fn(),
    playRaritySound: vi.fn(),
    stopRaritySound: vi.fn(),
  };
  const haptics = { light: vi.fn(), medium: vi.fn(), heavy: vi.fn() };
  const openBox = vi.fn().mockReturnValue(
    of({
      item: {
        rarity: { defaultDropRate: 2, borderColor: '#abcdef' },
        overrideEffectType: 'LIGHTNING',
      },
      rarityOdds: { chancePercent, mostCommonPercent: 70 },
      remainingKeys: 2,
    })
  );
  const openTen = vi.fn(() => of(tenPulls()));
  const injector = Injector.create({
    providers: [
      { provide: BlindBoxService, useValue: { openBox, openTen } },
      { provide: HouseholdService, useValue: {} },
      { provide: MessageService, useValue: { add: vi.fn() } },
      { provide: SoundService, useValue: sound },
      { provide: HapticService, useValue: haptics },
    ],
  });
  const component = runInInjectionContext(injector, () => new PokedexComponent());
  vi.spyOn(component, 'loadInitialData').mockImplementation(() => {});
  component.openUnboxingModal({
    id: 1,
    name: 'Key',
    color: '#ffffff',
    blindBox: { id: 1, name: 'Box' },
  });
  return { component, openBox, openTen, sound, haptics, injector };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  [70, 1],
  [25, 2],
  [12, 3],
  [5, 4],
  [1, 5],
])('keeps the result hidden until the flip and scales the reveal for %i percent', (chance, tier) => {
  const { component, openBox, sound, haptics } = setup(chance);
  component.quickRip();
  component.quickRip();
  expect(openBox).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(480);
  expect(component.packStage).toBe('SUSPENSE');
  expect(component.activeStageGlow).toBe('#ffffff');
  expect(component.revealTier).toBe(1);
  component.flipRevealedCard();
  component.flipRevealedCard();
  expect(sound.playCardFlip).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(239);
  expect(sound.playRaritySound).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(component.revealTier).toBe(tier);
  expect(component.activeStageGlow).toBe('#abcdef');
  expect(sound.playRaritySound).toHaveBeenCalledTimes(tier >= 4 ? 1 : 0);
  expect(haptics.heavy).toHaveBeenCalledTimes(tier === 5 ? 1 : 0);
  expect(component.showRevealEffects).toBe(tier >= 3);
  expect(component.revealEffects).toEqual(tier >= 3 ? ['LIGHTNING'] : []);
  vi.advanceTimersByTime(4000);
  expect(component.showRevealEffects).toBe(false);
  component.openAnother();
  expect(component.revealTier).toBe(1);
  expect(component.packStage).toBe('IDLE');
});

it('respects reduced motion even on the highest tier', () => {
  const { component, sound, haptics } = setup(1, true);
  component.quickRip();
  vi.runAllTimers();
  component.flipRevealedCard();
  expect(component.packStage).toBe('REVEALED');
  expect(component.subtleMotion).toBe(true);
  expect(component.showRevealEffects).toBe(false);
  expect(sound.playRaritySound).not.toHaveBeenCalled();
  expect(haptics.heavy).not.toHaveBeenCalled();
});

it('can retry after a failed opening and cancels the reveal when dismissed', () => {
  const { component, openBox, sound } = setup(1);
  openBox.mockReturnValueOnce(throwError(() => new Error('offline')));
  component.quickRip();
  expect(component.packStage).toBe('IDLE');
  component.quickRip();
  vi.advanceTimersByTime(480);
  component.flipRevealedCard();
  component.closeUnboxing();
  vi.runAllTimers();
  expect(sound.playRaritySound).not.toHaveBeenCalled();
  expect(component.revealResult).toBeNull();
});

it('saves quiet mode on the device and keeps it through repeat openings', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const { component } = setup(1);
  component.toggleQuietMode();
  component.openAnother();
  expect(component.subtleMotion).toBe(true);
  expect(setup(1).component.subtleMotion).toBe(true);
});

const inspected: PokedexCard = {
  id: 11,
  itemNumber: 11,
  name: 'Lake',
  subtitle: '',
  description: '',
  imageUrl: '',
  unlocked: true,
  count: 1,
  firstObtainedDate: '2026-12-14',
  rarity: {
    id: 1,
    name: 'Moon',
    effectType: 'FLAMES',
    defaultDropRate: 75,
    borderColor: '#112233',
    badgeColor: '#445566',
    displayOrder: 1,
  },
};

it('shows the selected card effects on inspection without starting a pack opening', () => {
  const { component, openBox, sound } = setup(75);
  component.closeUnboxing();
  component.inspectCard({ ...inspected, unlocked: false });
  expect(component.showDetailDialog).toBe(false);
  expect(component.detailEffects).toEqual([]);
  component.inspectCard({ ...inspected, overrideEffectType: 'CHERRY_BLOSSOM' });
  expect(component.showDetailDialog).toBe(true);
  expect(component.detailEffects).toEqual(['CHERRY_BLOSSOM']);
  component.detailReplay++;
  component.inspectCard({
    ...inspected,
    overrideEffectType: 'CHERRY_BLOSSOM',
    combineEffects: true,
  });
  expect(component.detailEffects).toEqual(['FLAMES', 'CHERRY_BLOSSOM']);
  expect(component.detailReplay).toBe(0);
  component.inspectCard(inspected);
  expect(component.detailEffects).toEqual(['FLAMES']);
  expect(openBox).not.toHaveBeenCalled();
  expect(sound.playRaritySound).not.toHaveBeenCalled();
  expect(component.revealEffects).toEqual([]);
  expect(component.showRevealEffects).toBe(false);
});

it('keeps the selected effect available for a still preview with reduced motion', () => {
  const { component } = setup(75, true);
  component.closeUnboxing();
  component.inspectCard(inspected);
  expect(component.subtleMotion).toBe(true);
  expect(component.detailEffects).toEqual(['FLAMES']);
});

function tenPulls(): UnboxResult[] {
  return Array.from({ length: 10 }, (_, i) => ({
    item: {
      ...inspected,
      rarity: { ...inspected.rarity, revealSound: 'GLASS' },
      overrideEffectType: 'CHERRY_BLOSSOM',
    },
    isNew: i === 0,
    count: i + 1,
    remainingKeys: 2,
    rarityOdds: { chancePercent: i === 2 ? 1 : 70, mostCommonPercent: 70 },
  }));
}

it('requires ten matching keys and a deliberate confirmation, then submits once', () => {
  const { component, openBox, openTen } = setup(1);
  const entry = { key: component.activeKeyToOpen!, quantity: 9 };
  component.userKeys = [entry, { key: { ...entry.key, id: 2 }, quantity: 30 }];
  component.confirmTen = true;
  component.openTen();
  expect(openTen).not.toHaveBeenCalled();
  entry.quantity = 12;
  component.confirmTen = false;
  component.openTen();
  expect(openTen).not.toHaveBeenCalled();
  component.confirmTen = true;
  component.quickRip();
  component.openTen();
  component.openTen();
  expect(openBox).not.toHaveBeenCalled();
  expect(openTen).toHaveBeenCalledTimes(1);
  expect(component.packStage).toBe('EXTRACTING');
  expect(component.tenResults).toHaveLength(0);
  vi.advanceTimersByTime(480);
  expect(component.packStage).toBe('BATCH');
  expect(component.activeKeyRemainingCount).toBe(2);
  expect(component.tenResults).toHaveLength(10);
  component.closeUnboxing();
  expect(component.tenResults).toHaveLength(0);
  expect(component.packStage).toBe('IDLE');
});

it('never resubmits after an ambiguous or incomplete batch response', () => {
  const { component, openTen } = setup(1);
  component.userKeys = [{ key: component.activeKeyToOpen!, quantity: 12 }];
  openTen.mockReturnValueOnce(of(tenPulls().slice(0, 5)));
  component.confirmTen = true;
  component.openTen();
  vi.runAllTimers();
  expect(component.openError).toContain('non confirmée');
  expect(openTen).toHaveBeenCalledTimes(1);
  expect(component.tenResults).toHaveLength(0);
  expect(component.packStage).toBe('IDLE');
});

it('uses the configured sound for single pulls only on the front', () => {
  const { component, openBox, sound } = setup(1);
  openBox.mockReturnValueOnce(of(tenPulls()[0]));
  component.quickRip();
  vi.advanceTimersByTime(480);
  component.flipRevealedCard();
  vi.advanceTimersByTime(239);
  expect(sound.playRaritySound).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(sound.playRaritySound).toHaveBeenCalledWith('GLASS', 1);
  expect(component.showRevealEffects).toBe(false);
});

function sequence(quiet = false) {
  const { injector, sound } = setup(1);
  const batch = runInInjectionContext(injector, () => new TenPackComponent());
  batch.results = tenPulls();
  batch.quiet = quiet;
  batch.ngOnInit();
  return { batch, sound };
}

it('deals all ten, pausing after the flip, and lets players replay without a new draw', () => {
  const { batch, sound } = sequence();
  expect(batch.faceUp()).toBe(false);
  vi.advanceTimersByTime(539);
  expect(sound.playRaritySound).not.toHaveBeenCalled();
  batch.togglePause();
  vi.advanceTimersByTime(9000);
  expect(batch.index()).toBe(0);
  expect(batch.faceUp()).toBe(true);
  expect(batch.cards[0].effects).toEqual([]);
  expect(batch.cards[2].effects).toEqual(['CHERRY_BLOSSOM']);
  expect(sound.playRaritySound).toHaveBeenCalledTimes(1);
  batch.togglePause();
  vi.runAllTimers();
  expect(sound.playRaritySound).toHaveBeenCalledTimes(10);
  expect(batch.complete()).toBe(true);
  expect(batch.newCount).toBe(1);
  expect(batch.index()).toBe(2);
  batch.focusCard(0);
  expect(batch.index()).toBe(0);
  batch.replayAll();
  expect(batch.complete()).toBe(false);
  expect(batch.faceUp()).toBe(false);
  vi.runAllTimers();
  expect(batch.complete()).toBe(true);
  expect(sound.playRaritySound).toHaveBeenCalledTimes(21);
  batch.ngOnDestroy();
});

it('quiet mode jumps to results and skipping or destroying cancels pending deals', () => {
  const { batch, sound } = sequence(true);
  expect(batch.complete()).toBe(true);
  batch.focusCard(2);
  expect(sound.playRaritySound).not.toHaveBeenCalled();
  const live = sequence();
  live.batch.finish();
  vi.runAllTimers();
  expect(live.sound.playRaritySound).not.toHaveBeenCalled();
  const dismissed = sequence();
  dismissed.batch.ngOnDestroy();
  vi.runAllTimers();
  expect(dismissed.sound.playRaritySound).not.toHaveBeenCalled();
});

it('renders 30 distinct non-silent stereo sounds within volume limits', () => {
  expect(soundChoices).toHaveLength(30);
  const signatures = new Set<number>();
  for (const id of Object.keys(soundBank) as SoundId[]) {
    const { left, right } = renderCue(id);
    let power = 0,
      peak = 0;
    for (let i = 0; i < left.length; i++) {
      power += left[i] * left[i] + right[i] * right[i];
      peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    }
    expect(peak).toBeLessThan(0.53);
    expect(power).toBeGreaterThan(0.1);
    signatures.add(power);
  }
  expect(signatures.size).toBe(30);
  expect(soundForRank('SILENT', 5)).toBeNull();
  expect(soundForRank(null, 1)).toBeNull();
  expect(soundForRank('BLOOM', 2)).toBe('BLOOM');
  expect(soundForRank(null, 5)).toBe('CROWN');
});
