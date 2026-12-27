import { CardCropDirective } from '../card-crop';
import { AsyncPipe } from '@angular/common';
import { isPrivateImageUrl, PrivateImagePipe } from '../../shared/pipes/private-image.pipe';
import {
  Component,
  EventEmitter,
  Input,
  Output,
  OnInit,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  inject,
  signal,
} from '@angular/core';
import type { UnboxResult } from '../../model/blind-box.model';
import { SoundService } from '../../service/sound.service';
import { HapticService } from '../../service/haptic.service';
import { resolveRevealTier } from '../../utils/blindbox-tier.utils';
import { RevealFxComponent } from '../reveal/reveal-fx.component';
import { resolveEffects } from '../reveal/effect-library';

import { soundForRank, isRankSound, rankClips } from '../reveal/sound-library';

function describe(result: UnboxResult) {
  const tier = resolveRevealTier(result.item, [], result.rarityOdds);
  return {
    result,
    item: result.item,
    tier,
    sound: soundForRank(result.item.rarity?.revealSound, tier, result.item.rarity?.displayOrder),
    effects: resolveEffects(result.item, tier),
    isNew: result.isNew ?? (result as UnboxResult & { new?: boolean }).new ?? false,
  };
}

@Component({
  selector: 'app-ten-pack',
  standalone: true,
  imports: [CardCropDirective, PrivateImagePipe, AsyncPipe, RevealFxComponent],
  templateUrl: './ten-pack.component.html',
  styleUrls: ['./ten-pack.component.css'],
})
export class TenPackComponent implements OnInit, OnChanges, OnDestroy {
  @Input({ required: true }) results: UnboxResult[] = [];
  @Input() quiet = false;
  @Output() done = new EventEmitter<void>();
  private readonly sound = inject(SoundService);
  private readonly haptic = inject(HapticService);
  cards: ReturnType<typeof describe>[] = [];
  newCount = 0;
  readonly index = signal(0);
  readonly faceUp = signal(false);
  readonly complete = signal(false);
  readonly paused = signal(false);
  readonly replay = signal(0);
  readonly showEffects = signal(false);
  private impactTimer?: ReturnType<typeof setTimeout>;
  private nextDealAt = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private best = 0;

  ngOnInit() {
    this.cards = this.results.map(describe);
    // Warm the artwork while the backs are dealt, without revealing it in the strip.
    if (typeof Image !== 'undefined') {
      for (const url of new Set(this.cards.map(c => c.item.imageUrl))) {
        if (url && !isPrivateImageUrl(url)) new Image().src = url;
      }
    }
    this.newCount = this.cards.filter((c) => c.isNew).length;
    this.best = this.cards.reduce((best, c, i) => {
      const prev = this.cards[best];
      return c.tier > prev.tier ||
        (c.tier === prev.tier &&
          (c.result.rarityOdds?.chancePercent ?? 100) < (prev.result.rarityOdds?.chancePercent ?? 100))
        ? i
        : best;
    }, 0);
    if (this.quiet) this.finish();
    else {
      for (const card of this.cards) this.sound.prepareRaritySound(card.sound);
      this.deal(0);
    }
  }
  ngOnChanges(changes: SimpleChanges) {
    if (changes['quiet']?.currentValue && this.cards.length) this.finish();
  }
  ngOnDestroy() {
    clearTimeout(this.timer);
    this.clearImpact();
    this.sound.stopRaritySound();
  }
  private deal(index: number) {
    this.clearImpact();
    this.faceUp.set(false);
    this.index.set(index);
    // Nothing on the back or in the strip discloses the result.
    this.timer = setTimeout(
      () => {
        this.faceUp.set(true);
        this.play();
        const current = this.cards[index];
        const soundMs = current.sound && isRankSound(current.sound)
          ? rankClips[current.sound].total_duration + 80
          : current.sound && current.item.rarity?.revealSound ? 1520 : 0;
        const hold = [0, 720, 850, 1650, 2200, 2850][current.tier];
        this.nextDealAt = Date.now() + Math.max(hold, soundMs);
        this.waitForNext();
      },
      index === 0 ? 540 : 260
    );
  }
  private clearImpact() {
    clearTimeout(this.impactTimer);
    this.showEffects.set(false);
  }
  private play() {
    this.clearImpact();
    if (this.quiet) return;
    const card = this.cards[this.index()];
    const timing = card.sound && isRankSound(card.sound) ? rankClips[card.sound] : null;
    const revealStartedAt = Date.now();
    if (timing) this.sound.playRaritySound(card.sound, card.tier, false, undefined, revealStartedAt);
    else if (card.sound) this.sound.playRaritySound(card.sound, card.tier);
    else this.sound.stopRaritySound();
    const impact = () => {
      this.replay.update((n) => n + 1);
      this.showEffects.set(true);
      if (card.tier === 5) this.haptic.heavy();
      else if (card.tier === 4) this.haptic.medium();
    };
    if (timing?.impact) this.impactTimer = setTimeout(impact, timing.impact);
    else impact();
  }
  private waitForNext() {
    if (this.paused()) return;
    this.timer = setTimeout(
      () => {
        if (this.index() === this.cards.length - 1) this.finish();
        else this.deal(this.index() + 1);
      },
      Math.max(0, this.nextDealAt - Date.now())
    );
  }
  togglePause() {
    if (this.complete()) return;
    this.paused.update((value) => !value);
    // A flip already underway can land. Pause before dealing the next card.
    if (!this.faceUp()) return;
    if (this.paused()) clearTimeout(this.timer);
    else this.waitForNext();
  }
  finish() {
    clearTimeout(this.timer);
    this.clearImpact();
    this.sound.stopRaritySound();
    this.complete.set(true);
    this.paused.set(false);
    this.index.set(this.best);
    this.faceUp.set(true);
  }
  replayAll() {
    if (this.quiet || !this.complete()) return;
    this.sound.stopRaritySound();
    this.complete.set(false);
    this.deal(0);
  }

  focusCard(i: number) {
    if (!this.complete()) return;
    this.index.set(i);
    this.play();
  }
}
