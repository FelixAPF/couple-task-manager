import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { MessageService } from 'primeng/api';
import { of, throwError } from 'rxjs';
import { afterEach, expect, it, vi } from 'vitest';
import { BlindBoxService } from '../../service/blind-box.service';
import { HouseholdService } from '../../service/household.service';
import { SoundService } from '../../service/sound.service';
import { HapticService } from '../../service/haptic.service';
import type { PokedexCard } from '../../model/blind-box.model';
import { PokedexComponent } from './pokedex.component';

function setup(chancePercent: number, reduced = false) {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  const sound = {
    playCardFlip: vi.fn(),
    playSealBreak: vi.fn(),
    playKeyClick: vi.fn(),
    playRarityFanfare: vi.fn(),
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
  const injector = Injector.create({
    providers: [
      { provide: BlindBoxService, useValue: { openBox } },
      { provide: HouseholdService, useValue: {} },
      { provide: MessageService, useValue: { add: vi.fn() } },
      { provide: SoundService, useValue: sound },
      { provide: HapticService, useValue: haptics },
    ],
  });
  const component = runInInjectionContext(injector, () => new PokedexComponent());
  vi.spyOn(component, 'loadInitialData').mockImplementation(() => {});
  component.openUnboxingModal({ name: 'Key', color: '#ffffff', blindBox: { id: 1, name: 'Box' } });
  return { component, openBox, sound, haptics };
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
])(
  'keeps the result hidden until the flip and scales the reveal for %i percent',
  (chance, tier) => {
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
    expect(sound.playRarityFanfare).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(component.revealTier).toBe(tier);
    expect(component.activeStageGlow).toBe('#abcdef');
    expect(sound.playRarityFanfare).toHaveBeenCalledTimes(tier >= 4 ? 1 : 0);
    expect(haptics.heavy).toHaveBeenCalledTimes(tier === 5 ? 1 : 0);
    expect(component.showRevealEffects).toBe(tier >= 3);
    expect(component.revealEffects).toEqual(tier >= 3 ? ['LIGHTNING'] : []);
    vi.advanceTimersByTime(4000);
    expect(component.showRevealEffects).toBe(false);
    component.openAnother();
    expect(component.revealTier).toBe(1);
    expect(component.packStage).toBe('IDLE');
  }
);

it('respects reduced motion even on the highest tier', () => {
  const { component, sound, haptics } = setup(1, true);
  component.quickRip();
  vi.runAllTimers();
  component.flipRevealedCard();
  expect(component.packStage).toBe('REVEALED');
  expect(component.subtleMotion).toBe(true);
  expect(component.showRevealEffects).toBe(false);
  expect(sound.playRarityFanfare).not.toHaveBeenCalled();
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
  expect(sound.playRarityFanfare).not.toHaveBeenCalled();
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
  expect(sound.playRarityFanfare).not.toHaveBeenCalled();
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
