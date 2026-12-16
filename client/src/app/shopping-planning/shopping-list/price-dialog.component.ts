import { Component, computed, inject, signal, OnDestroy } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DialogModule } from 'primeng/dialog';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { Subscription, timeout } from 'rxjs';
import { ShoppingService } from '../../service/shopping.service';
import { GroceryPreferencesComponent } from './grocery-preferences.component';
import { ShoppingItem, Store } from '../../model/shopping-item';
import { comparisonSections, PriceResult, retailerSearches, stores } from './price-comparison';

@Component({
  selector: 'app-price-dialog',
  imports: [GroceryPreferencesComponent, CurrencyPipe, DatePipe, FormsModule, DialogModule],
  templateUrl: './price-dialog.component.html',
})
export class PriceDialogComponent implements OnDestroy {
  private readonly shopping = inject(ShoppingService);
  private request?: Subscription;
  private timer?: ReturnType<typeof setInterval>;
  private readonly now = signal(Date.now());
  readonly stores = stores;
  readonly query = signal('');
  readonly status = signal<'offline' | 'loading' | 'done' | 'error'>('done');
  readonly result = signal<PriceResult | null>(null);
  readonly groups = computed(() => comparisonSections(this.result()?.offers ?? [], this.now()));
  readonly searches = computed(() => retailerSearches(this.query()));
  readonly linkError = signal(false);
  visible = false;
  term = '';

  readonly configuring = signal(false);
  readonly notices: Record<string, string> = {
    setup: 'Sélectionnez vos succursales pour comparer les prix en magasin.',
    disabled: 'Prix par succursale désactivés. La clé ReefAPI manque sur le serveur.',
    limit: 'Limite de crédits atteinte. Les résultats peuvent être incomplets.',
    partial: 'Certaines succursales n’ont pas répondu ou n’ont pas pu être confirmées.',
  };
  readonly targets: Record<string, Store> = {
    maxi: Store.MAXI, metro: Store.METRO, superc: Store.SUPER_C,
    iga: Store.IGA, provigo: Store.PROVIGO, walmart: Store.WALMART,
  };
  item?: ShoppingItem;
  private assign?: (item: ShoppingItem, store: Store) => boolean;

  choose(store: Store) {
    if (this.item && this.assign?.(this.item, store)) this.close();
  }

  open(name: string, item?: ShoppingItem, assign?: (item: ShoppingItem, store: Store) => boolean) {
    this.item = item;
    this.assign = assign;
    this.configuring.set(false);
    this.close();
    this.visible = true;
    this.term = name.trim().slice(0, 90);
    this.timer = setInterval(() => this.now.set(Date.now()), 30000);
    this.search();
  }

  search() {
    this.configuring.set(false);
    this.request?.unsubscribe();
    this.query.set(this.term.trim());
    this.now.set(Date.now());
    this.result.set(null);
    this.linkError.set(false);
    if (!navigator.onLine) return this.status.set('offline');
    if (this.query().length < 2) return this.status.set('done');
    this.status.set('loading');
    this.request = this.shopping.comparePrices(this.query()).pipe(timeout(30000)).subscribe({
      next: result => {
        this.result.set(result);
        this.status.set('done');
      },
      error: () => this.status.set('error'),
    });
  }

  async visit(event: MouseEvent, url: string) {
    if (!Capacitor.isNativePlatform()) return;
    event.preventDefault();
    try { await Browser.open({ url }); }
    catch { this.linkError.set(true); }
  }

  close() {
    clearInterval(this.timer);
    this.request?.unsubscribe();
    this.visible = false;
  }

  ngOnDestroy() { this.close(); }
}
