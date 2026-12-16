import { Component, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize, timeout } from 'rxjs';
import { HouseholdService } from '../../service/household.service';
import { ShoppingService } from '../../service/shopping.service';
import { GroceryPreferences } from '../../model/household';
import { stores } from './price-comparison';

@Component({
  selector: 'app-grocery-preferences',
  imports: [FormsModule],
  templateUrl: './grocery-preferences.component.html',
})
export class GroceryPreferencesComponent {
  private household = inject(HouseholdService);
  private shopping = inject(ShoppingService);
  readonly saved = output<void>();
  readonly busy = signal(false);
  readonly message = signal('');
  readonly stores = stores;
  readonly chains = ['maxi', 'iga', 'metro', 'superc'] as const;
  readonly options = signal<{ store: string; id: string; label: string }[]>([]);
  readonly prefs: GroceryPreferences = { ...this.household.getCurrentHousehold()?.groceryPreferences };
  constructor() {
    for (const chain of this.chains) this.prefs[chain] ??= '';
  }

  city = '';

  search() {
    const area = this.city.trim() || this.prefs.postal?.trim();
    if (!area || this.busy()) return;
    this.busy.set(true);
    this.message.set('');
    this.options.set([]);
    this.shopping.findBranches(area).pipe(timeout(15000), finalize(() => this.busy.set(false))).subscribe({
      next: result => {
        this.options.set(result.items);
        const notices: Record<string, string> = {
          disabled: 'Le serveur doit être configuré avec une clé ReefAPI.',
          limit: 'Limite de crédits atteinte.',
          partial: 'Certaines enseignes sont indisponibles.',
        };
        this.message.set(notices[result.status] ?? (result.items.length ? '' : 'Aucune succursale. Essayez la ville.'));
      },
      error: () => this.message.set('Vérifiez la ville ou le code postal et réessayez.'),
    });
  }

  save() {
    if (this.busy()) return;
    const postal = (this.prefs.postal ?? '').replace(/\s/g, '').toUpperCase();
    if (postal && !/^[GHJ]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/.test(postal)) {
      return this.message.set('Entrez un code postal du Québec valide.');
    }
    const groceryPreferences: GroceryPreferences = { postal };
    for (const chain of this.chains) {
      const id = this.prefs[chain]?.trim() ?? '';
      if (id && !(chain === 'iga' ? /^\d{4}$/ : /^\d{1,8}$/).test(id)) {
        return this.message.set('Numéro de succursale invalide pour ' + stores[chain]);
      }
      groceryPreferences[chain] = id;
    }
    this.busy.set(true);
    this.household.updateHouseholdSettings({ groceryPreferences }).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => this.saved.emit(),
      error: () => this.message.set('Enregistrement impossible. Vérifiez votre connexion et vos droits.'),
    });
  }
}
