import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { afterEach, expect, it, vi } from 'vitest';
import { Subject } from 'rxjs';
import { Offer, priceGroups, PriceResult, retailerSearches } from './price-comparison';
import { ShoppingService } from '../../service/shopping.service';
import { PriceDialogComponent } from './price-dialog.component';

const now = Date.now();
const item: Offer = { name: 'Beurre', size: '250 g', price: 4, store: 'metro',
  observedAt: new Date(now).toISOString(), validTo: null, link: 'https://www.metro.ca/p/123', terms: '', region: '' };

it('compares compatible sizes by cost per 100 g, keeping liquid volumes separate', () => {
  const groups = priceGroups([item, { ...item, size: '0,5 kg', price: 6 }, { ...item, size: '1 L' }], now);
  expect(groups[0].rows.map(r => r.cost)).toEqual([1.2, 1.6]);
  expect(groups[0].compare).toBe(true);
  expect(groups[1].compare).toBe(false);
});

it('keeps only links from old observations and removes expired flyers', () => {
  const groups = priceGroups([{ ...item, observedAt: new Date(now - 8 * 86400000).toISOString() },
    { ...item, validTo: new Date(now).toISOString() }], now);
  expect(groups).toHaveLength(1);
  expect(groups[0].rows).toHaveLength(1);
  expect(groups[0].rows[0].offer.price).toBeNull();
});

it('keeps conditional offers and multipacks out of unit comparisons', () => {
  const groups = priceGroups([{ ...item, terms: 'Avec carte' }, { ...item, size: '2 x 125 g' },
    { ...item, terms: '/kg', validTo: new Date(now + 60000).toISOString(), size: '' }], now);
  expect(groups[0].rows[0].cost).toBe(0.4);
  expect(groups[1].rows.map(row => row.cost)).toEqual([null, null]);
});

it('preserves accents, percent signs and ampersands in retailer searches', () => {
  for (const retailer of retailerSearches('écrémé 2% & bio')) {
    expect([...new URL(retailer.link).searchParams.values()]).toContain('écrémé 2% & bio');
  }
});

afterEach(() => vi.unstubAllGlobals());

it('discards old responses when switching items, closing or opening offline', () => {
  const network = { onLine: true };
  vi.stubGlobal('navigator', network);
  const responses = [new Subject<PriceResult>(), new Subject<PriceResult>()];
  const comparePrices = vi.fn().mockReturnValueOnce(responses[0]).mockReturnValueOnce(responses[1]);
  const injector = Injector.create({ providers: [{ provide: ShoppingService, useValue: { comparePrices } }] });
  const dialog = runInInjectionContext(injector, () => new PriceDialogComponent());
  try {
    dialog.open('Beurre');
    dialog.open('Lait');
    expect(responses[0].observed).toBe(false);
    expect(dialog.query()).toEqual('Lait');
    dialog.close();
    expect(responses[1].observed).toBe(false);
    network.onLine = false;
    dialog.open('Œufs');
    expect(dialog.status()).toBe('offline');
    expect(comparePrices).toHaveBeenCalledTimes(2);
  } finally { dialog.ngOnDestroy(); }
});
