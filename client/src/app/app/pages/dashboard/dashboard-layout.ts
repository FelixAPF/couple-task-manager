import { computed, signal } from '@angular/core';

export class DashboardLayout {
  readonly labels = {
    approvals: 'Transferts à valider', trip: 'Prochain voyage', overdue: 'Tâches en retard',
    meals: 'Repas du jour', finance: 'Fonds et virements', completed: 'Tâches terminées', tasks: 'Mes tâches',
  };
  readonly directions = [-1, 1] as const;
  readonly showTransfers = computed(() => this.visible().some(w => w.id === 'finance'));
  readonly editing = signal(false);
  readonly layout = signal(this.defaults());
  readonly visible = computed(() => this.layout().filter(w => w.show));
  readonly saved = signal(true);
  private layoutKey = '';

  private defaults() {
    return (Object.keys(this.labels) as (keyof typeof this.labels)[]).map(id => ({ id, show: true }));
  }

  loadLayout(key: string) {
    if (key === this.layoutKey) return;
    this.layoutKey = key;
    const widgets = this.defaults();
    this.layout.set(widgets);
    this.saved.set(true);
    if (!key) return;
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? '[]');
      if (!Array.isArray(stored)) return;
      const ordered = widgets.map(w => {
        const index = stored.findIndex(entry => entry?.id === w.id);
        return { ...w, show: stored[index]?.show !== false, index: index < 0 ? Infinity : index };
      }).sort((a, b) => a.index - b.index);
      this.layout.set(ordered.map(({ id, show }) => ({ id, show })));
    } catch { this.saved.set(false); }
  }

  customize(index: number, step: -1 | 0 | 1) {
    const widgets = [...this.layout()];
    if (index >= 0 && (!widgets[index] || !widgets[index + step])) return;
    if (index < 0) this.layout.set(this.defaults());
    else {
      if (step === 0) widgets[index] = { ...widgets[index], show: !widgets[index].show };
      else [widgets[index], widgets[index + step]] = [widgets[index + step], widgets[index]];
      this.layout.set(widgets);
    }
    try {
      if (this.layoutKey) localStorage.setItem(this.layoutKey, JSON.stringify(this.layout()));
      this.saved.set(!!this.layoutKey);
    } catch { this.saved.set(false); }
  }
}
