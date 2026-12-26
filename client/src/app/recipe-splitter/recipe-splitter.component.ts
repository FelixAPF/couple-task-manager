import { DecimalInputDirective } from '../shared/decimal-input.directive';
import { InputNumberModule } from 'primeng/inputnumber';
import { PrivateImagePipe } from '../shared/pipes/private-image.pipe';
import {
  Component,
  NgZone,
  OnInit,
  OnDestroy,
  HostListener,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { Receipt, ReceiptItem } from '../model/receipt';
import { HouseholdMember, Household } from '../model/household';
import { HouseholdService } from '../service/household.service';
import {
  OllamaHealthStatus,
  ReceiptService,
} from '../service/receipt.service';
import { FinanceService } from '../service/finance.service';
import { MessageService } from 'primeng/api';
import { Subscription } from 'rxjs';
import { ToastModule } from 'primeng/toast';
import { TooltipModule } from 'primeng/tooltip';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';

export interface Splitter {
  id: number;
  name: string;
  imageUrl?: string;
  isExtra?: boolean;
}

@Component({
  selector: 'app-recipe-splitter',
  standalone: true,
  imports: [
    PrivateImagePipe,
    CommonModule,
    FormsModule,
    InputNumberModule,
    DecimalInputDirective,
    ButtonModule,
    ToastModule,
    TooltipModule,
    DialogModule,
    InputTextModule,
  ],
  templateUrl: './recipe-splitter.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [MessageService],
})
export class ReceiptSplitterComponent implements OnInit, OnDestroy {
  step: number = 1;
  members: HouseholdMember[] = [];
  activeSplitters: Splitter[] = [];
  currentReceipt: Receipt = this.getEmptyReceipt();
  splitPercentages: Record<number, number> = {};
  groceryTotal: number = 0;
  memberTotals: Record<number, number> = {};
  loading: boolean = false;
  pastReceipts: Receipt[] = [];
  receiptTax: number = 0;
  showAddPersonDialog: boolean = false;
  newPersonName: string = '';

  // Receipt AI diagnostics & async analysis state
  aiHealth: OllamaHealthStatus | null = null;
  analysisError: string | null = null;
  analysisStage: string = 'Préparation de l’image...';
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private listRequest?: Subscription;
  private destroyed = false;
  expectedSubtotal: number | null = null;
  expectedItemCount: number | null = null;
  private analysisSub: Subscription | null = null;

  // --- Browser History Trap Variables ---
  private trapActive: boolean = false;
  private isSkippingPop: boolean = false;
  isViewingPastReceipt: boolean = false;

  constructor(
    private householdService: HouseholdService,
    private receiptService: ReceiptService,
    private financeService: FinanceService,
    private messageService: MessageService,
    private location: Location,
    private zone: NgZone
  ) {}

  ngOnInit() {
    this.checkAiHealth();
    this.householdService
      .retrieveHousehold()
      .subscribe((h: Household | null) => {
        if (h) {
          this.loadSavedReceipts();
          this.financeService.loadFinanceData();
          if (h.members && h.members.length > 0) {
            this.members = h.members;
            this.resetToHouseholdSplitters();
          }
        }
      });
  }

  ngOnDestroy() {
    this.destroyed = true;
    clearTimeout(this.refreshTimer);
    this.listRequest?.unsubscribe();
    this.stopUpload();
    // Clear the browser trap if the user uses the navigation bar to leave the page
    if (this.trapActive) {
      this.isSkippingPop = true;
      history.back();
    }
  }

  // --- BROWSER HISTORY TRAP LOGIC --- //
  private trapBrowserBackButton(): void {
    if (!this.trapActive) {
      history.pushState({ wizardTrap: true }, '', location.href);
      this.trapActive = true;
    }
  }

  private releaseTrap(): void {
    if (this.trapActive) {
      this.isSkippingPop = true;
      history.back();
      this.trapActive = false;
    }
  }

  @HostListener('window:popstate', ['$event'])
  onPopState(event: Event): void {
    if (this.isSkippingPop) {
      this.isSkippingPop = false;
      return;
    }

    if (this.trapActive) {
      this.trapActive = false;

      this.zone.run(() => {
        if (this.isViewingPastReceipt) {
          this.step = 1;
          this.isViewingPastReceipt = false;
        } else if (this.step > 1) {
          this.step--;
          if (this.step > 1) {
            this.trapBrowserBackButton();
          }
        }
      });
    }
  }

  // --- UI NAVIGATION METHODS --- //
  goBack(): void {
    if (this.trapActive) {
      history.back();
    } else {
      this.location.back();
    }
  }

  goBackToEditing(): void {
    this.step = 2;
  }

  getEmptyReceipt(): Receipt {
    return {
      date: new Date().toISOString(),
      storeName: '',
      items: [],
      totals: {},
      status: 'DRAFT',
    };
  }

  resetToHouseholdSplitters(): void {
    this.activeSplitters = this.members.map((m) => ({
      id: m.id!,
      name: m.name,
      imageUrl: m.imageUrl,
      isExtra: false,
    }));
    this.recalculateEvenSplits();
  }

  recalculateEvenSplits(): void {
    const defaultSplit: number = 100 / this.activeSplitters.length;
    this.activeSplitters.forEach((s) => {
      this.splitPercentages[s.id] = defaultSplit;
      this.memberTotals[s.id] = 0;
    });
  }

  loadSavedReceipts(): void {
    if (this.destroyed) return;
    clearTimeout(this.refreshTimer);
    this.listRequest?.unsubscribe();
    this.listRequest = this.receiptService.getAllReceipts().subscribe({
      next: (receipts) => {
        this.pastReceipts = receipts.sort(
          (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
        );
        if (receipts.some(r => r.analysisStatus === 'PROCESSING')) {
          this.refreshTimer = setTimeout(() => this.loadSavedReceipts(), 8000);
        }
      },
      error: () => {
        this.refreshTimer = setTimeout(() => this.loadSavedReceipts(), 15000);
      },
    });
  }

  checkAiHealth(): void {
    this.receiptService.getAiHealth().subscribe({
      next: (status) => {
        this.aiHealth = status;
      },
      error: () => {
        this.aiHealth = null;
      },
    });
  }

  async onFileUpload(event: Event): Promise<void> {
    const target = event.target as HTMLInputElement;
    const file: File | null | undefined = target.files?.[0];
    // Reset input immediately so retrying the same photo triggers change again
    if (target) {
      target.value = '';
    }
    if (!file) return;

    this.stopUpload();
    this.analysisError = null;
    this.loading = true;
    this.analysisStage = 'Optimisation de la photo...';


    try {
      const optimizedBlob = await this.compressReceiptImage(file);
      if (this.destroyed) return;
      this.analysisStage = 'Envoi vers le serveur...';

      this.analysisSub = this.receiptService
        .startAsyncAnalysis(optimizedBlob, file.name || 'receipt.jpg')
        .subscribe({
          next: () => {
            this.loading = false;
            this.loadSavedReceipts();
            this.messageService.add({
              severity: 'success', summary: 'Brouillon enregistré',
              detail: 'Vous pouvez quitter l’application. L’analyse continue en arrière-plan.'
            });
          },
          error: (err) => {
            this.handleAnalysisError(this.extractErrorMessage(err));
          },
        });
    } catch {
      this.handleAnalysisError("Impossible de lire le fichier image sélectionné.");
    }
  }

  deleteDraft(receipt: Receipt): void {
    if (!receipt.id || receipt.status !== 'DRAFT' || !confirm('Supprimer définitivement ce brouillon ?')) return;
    this.receiptService.deleteDraft(receipt.id).subscribe({
      next: () => this.loadSavedReceipts(),
      error: () => {
        this.analysisError = 'Impossible de supprimer ce brouillon.';
        this.loadSavedReceipts();
      }
    });
  }

  private stopUpload(): void {
    if (this.analysisSub) {
      this.analysisSub.unsubscribe();
      this.analysisSub = null;
    }
  }

  private handleAnalysisError(message: string): void {
    this.stopUpload();
    this.loading = false;
    this.analysisError = message;
    this.messageService.add({
      severity: 'error',
      summary: 'Échec de l’analyse IA',
      detail: message,
      life: 7000,
    });
  }

  private extractErrorMessage(err: any): string {
    if (err?.status === 429) {
      return "L'IA locale est occupée ou limitée. Réessayez dans un instant.";
    }
    if (typeof err?.error?.message === 'string' && err.error.message.trim()) {
      return err.error.message;
    }
    if (typeof err?.error === 'string' && err.error.trim()) {
      return err.error;
    }
    if (err?.status === 0) {
      return 'Connexion au serveur perdue. Vérifiez votre réseau.';
    }
    return "Impossible d'analyser le reçu. Vérifiez que votre serveur IA local (Ollama) est démarré.";
  }

  private compressReceiptImage(file: File): Promise<Blob> {
    return new Promise((resolve) => {
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);

      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        const maxWidth = 1400;
        const maxHeight = 2600;
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        if (!width || !height || (width <= maxWidth && height <= maxHeight && file.size <= 1_400_000)) {
          resolve(file);
          return;
        }

        const scale = Math.min(1, maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => resolve(blob || file),
          'image/jpeg',
          0.92
        );
      };

      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      };

      img.src = objectUrl;
    });
  }

  deleteItem(index: number): void {
    this.currentReceipt.items.splice(index, 1);
  }

  addManualItem(): void {
    this.currentReceipt.items.push({
      name: '',
      price: 0,
      taxable: false,
      assignmentType: 'grocery',
    });
  }

  get extractedItemsSubtotal(): number {
    return (this.currentReceipt.items || []).reduce(
      (sum, item) => sum + (Number(item.price) || 0),
      0
    );
  }

  get hasAuditDiscrepancy(): boolean {
    const subtotalDiff =
      this.expectedSubtotal !== null &&
      this.expectedSubtotal > 0 &&
      Math.abs(this.expectedSubtotal - this.extractedItemsSubtotal) > 0.15;
    const countDiff =
      this.expectedItemCount !== null &&
      this.expectedItemCount > 0 &&
      this.currentReceipt.items.length !== this.expectedItemCount;
    return subtotalDiff || countDiff;
  }

  nextToCategorization(): void {
    this.step = 3;
    this.trapBrowserBackButton();
  }

  markAllAsGrocery(): void {
    this.currentReceipt.items.forEach(
      (item: ReceiptItem) => (item.assignmentType = 'grocery')
    );
  }

  setAssignment(
    item: ReceiptItem,
    type: 'individual' | 'grocery' | 'split',
    assigneeId?: number
  ): void {
    item.assignmentType = type;
    if (assigneeId !== undefined) {
      item.assigneeId = assigneeId;
    }
  }

  onSplitChange(changedId: number, newValue: number): void {
    if (newValue === null || newValue === undefined) return;
    this.splitPercentages[changedId] = newValue;

    if (this.activeSplitters.length === 2) {
      const otherPerson = this.activeSplitters.find((s) => s.id !== changedId);
      if (otherPerson) {
        this.splitPercentages[otherPerson.id] = parseFloat(
          (100 - newValue).toFixed(2)
        );
      }
    }
  }

  openAddPerson(): void {
    this.newPersonName = '';
    this.showAddPersonDialog = true;
  }

  confirmAddPerson(): void {
    if (this.newPersonName.trim()) {
      const newId = -1 * (Math.floor(Math.random() * 100000) + 1);
      this.activeSplitters.push({
        id: newId,
        name: this.newPersonName.trim(),
        isExtra: true,
      });
      this.recalculateEvenSplits();
      this.showAddPersonDialog = false;
    }
  }

  calculateTotals(): void {
    this.groceryTotal = 0;
    this.activeSplitters.forEach((s) => {
      this.memberTotals[s.id] = 0;
    });

    const totalTaxableAmount = this.currentReceipt.items
      .filter((item) => item.taxable)
      .reduce((sum, item) => sum + item.price, 0);

    this.currentReceipt.items.forEach((item: ReceiptItem) => {
      let finalPrice = item.price;
      if (item.taxable && totalTaxableAmount > 0) {
        finalPrice +=
          (item.price / totalTaxableAmount) * (this.receiptTax || 0);
      }

      if (item.assignmentType === 'grocery') {
        this.groceryTotal += finalPrice;
      } else if (
        item.assignmentType === 'individual' &&
        item.assigneeId !== undefined
      ) {
        if (this.memberTotals[item.assigneeId] !== undefined) {
          this.memberTotals[item.assigneeId] += finalPrice;
        }
      } else if (item.assignmentType === 'split') {
        this.activeSplitters.forEach((s) => {
          const splitAmount: number =
            finalPrice * ((this.splitPercentages[s.id] || 0) / 100);
          this.memberTotals[s.id] += splitAmount;
        });
      }
    });

    this.currentReceipt.totals = { grocery: this.groceryTotal };
    this.activeSplitters.forEach((s) => {
      if (s.isExtra) {
        this.currentReceipt.totals[`EXTRA_${s.id}_${s.name}`] =
          this.memberTotals[s.id];
      } else {
        this.currentReceipt.totals[s.id.toString()] = this.memberTotals[s.id];
      }
      this.currentReceipt.totals[`SPLIT_PCT_${s.id}`] =
        this.splitPercentages[s.id];
    });

    this.step = 4;
    this.trapBrowserBackButton();
  }

  getGrandTotal(): number {
    let total = this.groceryTotal;
    this.activeSplitters.forEach(
      (s) => (total += this.memberTotals[s.id] || 0)
    );
    return total;
  }

  reconstructExtrasFromReceipt(receipt: Receipt): void {
    this.resetToHouseholdSplitters();
    if (receipt.totals) {
      Object.keys(receipt.totals).forEach((key) => {
        if (key.startsWith('EXTRA_')) {
          const [prefix, idStr, ...nameParts] = key.split('_');
          const id = parseInt(idStr, 10);
          const name = nameParts.join('_');

          if (!this.activeSplitters.find((s) => s.id === id)) {
            this.activeSplitters.push({ id, name, isExtra: true });
          }
        }
      });
      let hasSavedPcts = false;
      this.activeSplitters.forEach((s) => {
        const savedPct = receipt.totals[`SPLIT_PCT_${s.id}`];
        if (savedPct !== undefined) {
          this.splitPercentages[s.id] = savedPct;
          hasSavedPcts = true;
        }
      });
      if (!hasSavedPcts) {
        this.recalculateEvenSplits();
      }
    }
  }

  resumeReceipt(receipt: Receipt): void {
    this.currentReceipt = JSON.parse(JSON.stringify(receipt));
    this.reconstructExtrasFromReceipt(this.currentReceipt);
    this.receiptTax = receipt.receiptTax ?? 0;
    this.expectedSubtotal = receipt.expectedSubtotal ?? null;
    this.expectedItemCount = receipt.expectedItemCount ?? null;
    this.step = 2;
    this.isViewingPastReceipt = false;
    this.trapBrowserBackButton();
  }

  viewReceipt(receipt: Receipt): void {
    this.currentReceipt = JSON.parse(JSON.stringify(receipt));
    this.reconstructExtrasFromReceipt(this.currentReceipt);

    this.groceryTotal = this.currentReceipt.totals['grocery'] || 0;
    this.activeSplitters.forEach((s) => {
      if (s.isExtra) {
        this.memberTotals[s.id] =
          this.currentReceipt.totals[`EXTRA_${s.id}_${s.name}`] || 0;
      } else {
        this.memberTotals[s.id] =
          this.currentReceipt.totals[s.id.toString()] || 0;
      }
    });
    this.step = 4;
    this.isViewingPastReceipt = true;
    this.trapBrowserBackButton();
  }

  saveDraft(): void {
    this.currentReceipt.status = 'DRAFT';
    this.currentReceipt.totals = {};
    for (const person of this.activeSplitters) {
      this.currentReceipt.totals['SPLIT_PCT_' + person.id] = this.splitPercentages[person.id];
      if (person.isExtra) this.currentReceipt.totals['EXTRA_' + person.id + '_' + person.name] = 0;
    }
    this.processSaveRequest('Brouillon sauvegardé avec succès.');
  }

  // =========================================================
  // --- LOGIQUE FONDS D'ÉPICERIE : 0$ & DÉCOUVERT (OVERDRAFT)
  // =========================================================

  // 1. Solde du fonds d'épicerie à la date de la facture
  get fundBalanceAtTime(): number {
    return this.getHistoricalGroceryBalance();
  }

  // 2. Montant déduit pour atteindre 0$ (part prélevée sur le fonds disponible)
  get amountToReachZero(): number {
    if (
      this.currentReceipt.totals &&
      this.currentReceipt.totals['amountToReachZero'] !== undefined
    ) {
      return this.currentReceipt.totals['amountToReachZero'];
    }
    const balance = this.fundBalanceAtTime;
    if (balance <= 0) return 0;
    return Math.min(this.groceryTotal, balance);
  }

  // 3. Montant à découvert (l'excédent non couvert par le fonds)
  get overdraftAmount(): number {
    if (
      this.currentReceipt.totals &&
      this.currentReceipt.totals['overdraftAmount'] !== undefined
    ) {
      return this.currentReceipt.totals['overdraftAmount'];
    }
    const balance = this.fundBalanceAtTime;
    if (balance <= 0) return this.groceryTotal;
    return Math.max(0, Math.round((this.groceryTotal - balance) * 100) / 100);
  }

  // 4. Solde restant dans le fonds après la facture
  get fundBalanceAfter(): number {
    if (
      this.currentReceipt.totals &&
      this.currentReceipt.totals['groceryFundBalanceAfter'] !== undefined
    ) {
      return this.currentReceipt.totals['groceryFundBalanceAfter'];
    }
    return Math.round((this.fundBalanceAtTime - this.groceryTotal) * 100) / 100;
  }

  // Reconstitution historique à rebours (si pas d'instantané présent dans la facture)
  getHistoricalGroceryBalance(): number {
    if (
      this.currentReceipt.totals &&
      this.currentReceipt.totals['groceryFundBalanceAtTime'] !== undefined
    ) {
      return this.currentReceipt.totals['groceryFundBalanceAtTime'];
    }

    const currentBalance = this.financeService.groceryFund()?.balance || 0;
    if (!this.currentReceipt.date) return currentBalance;

    const receiptTimestamp = new Date(this.currentReceipt.date).getTime();
    if (isNaN(receiptTimestamp)) return currentBalance;

    let reconstructed = currentBalance;
    const allTxs = this.financeService.groceryTransactions();

    allTxs.forEach((tx) => {
      const txTime = new Date(tx.date).getTime();
      if (txTime > receiptTimestamp) {
        if (tx.transactionType === 'SPEND') {
          reconstructed += tx.amount;
        } else if (tx.transactionType === 'ADD') {
          reconstructed -= tx.amount;
        }
      }
    });

    return Math.round(reconstructed * 100) / 100;
  }

  saveReceipt(): void {
    this.currentReceipt.status = 'COMPLETED';

    // Fige définitivement les données d'époque dans totals
    this.currentReceipt.totals['groceryFundBalanceAtTime'] =
      this.fundBalanceAtTime;
    this.currentReceipt.totals['amountToReachZero'] = this.amountToReachZero;
    this.currentReceipt.totals['overdraftAmount'] = this.overdraftAmount;
    this.currentReceipt.totals['groceryFundBalanceAfter'] =
      this.fundBalanceAfter;

    this.processSaveRequest('Facture finalisée et assignée !');
  }

  private processSaveRequest(successMessage: string): void {
    if (this.loading || this.isViewingPastReceipt) return;
    this.currentReceipt.receiptTax = this.receiptTax;
    this.analysisStage = 'Enregistrement de la facture…';
    this.loading = true;
    const id = this.currentReceipt.id;
    if (!id) {
      this.loading = false;
      this.messageService.add({ severity: 'error', summary: 'Brouillon introuvable' });
      return;
    }
    this.receiptService.updateReceipt(id, this.currentReceipt).subscribe({
      next: (saved) => {
        if (saved.status === 'COMPLETED') this.financeService.loadFinanceData();
        this.releaseTrap();
        this.step = 1;
        this.isViewingPastReceipt = false;
        this.receiptTax = 0;
        this.currentReceipt = this.getEmptyReceipt();
        this.resetToHouseholdSplitters();
        this.loadSavedReceipts();
        this.messageService.add({
          severity: 'success',
          summary: 'Succès',
          detail: saved.status === 'COMPLETED' && saved.totals['grocery'] > 0
            ? successMessage + ' Débit du fonds d’épicerie : ' +
              saved.totals['grocery'].toLocaleString('fr-CA', { style: 'currency', currency: 'CAD' })
            : successMessage,
        });
        this.loading = false;
      },
      error: () => {
        this.messageService.add({
          severity: 'error',
          summary: 'Erreur',
          detail: 'Impossible de sauvegarder.',
        });
        this.loading = false;
      },
    });
  }

  getItemAssignmentLabel(item: ReceiptItem): string {
    if (item.assignmentType === 'grocery') return 'Compte Conjoint (Épicerie)';
    if (item.assignmentType === 'split') return 'Partagé (Prorata)';
    if (item.assignmentType === 'individual' && item.assigneeId !== undefined) {
      const splitter = this.activeSplitters.find(
        (s) => s.id === item.assigneeId
      );
      return splitter ? `Individuel : ${splitter.name}` : 'Individuel';
    }
    return 'Non assigné';
  }
}
