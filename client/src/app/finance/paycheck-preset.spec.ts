import '@angular/compiler';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { of } from 'rxjs';
import { expect, it, vi } from 'vitest';
import { FinanceService } from '../service/finance.service';
import { FinanceDashboardComponent } from './finance-dashboard/finance-dashboard.component';
import { PersonalExpensesComponent } from './personal-expenses/personal-expenses.component';

// Exercise the wizard directly without scheduling dashboard chart updates.
vi.mock('@angular/core', async importOriginal => ({
  ...await importOriginal<typeof import('@angular/core')>(), effect: () => undefined,
}));

function setup() {
  const service = {
    personalPresetStatus: signal('ready'),
    personalExpensePresets: signal([{ isActive: true, skipHouseholdContribution: true }]),
    paycheckConfig: () => ({ amount: 2000, cycle: '14_DAYS' }),
    householdMembers: () => [{ isCurrentUser: true, userId: 1, proratedPercentage: 50 }],
    bankAccounts: () => [],
    commonExpenses: () => ['GROCERY', 'ELECTRICITY', 'HOUSEHOLD'].map(targetFund =>
      ({ targetFund, amount: 400, splitType: 'EQUAL' })),
    personalExpenses: signal([{ amount: 200, frequency: 'Mensuel', targetBankAccountId: 'bank', isGrocery: true }]),
    addGroceryTransaction: vi.fn(() => of({})),
    addElectricityTransaction: vi.fn(() => of({})),
    addHouseholdTransaction: vi.fn(() => of({})),
    markPaycheckActioned: vi.fn(() => of({})),
  };
  const injector = Injector.create({ providers: [
    { provide: FinanceService, useValue: service },
    { provide: Router, useValue: {} },
    { provide: MessageService, useValue: {} },
  ] });
  return runInInjectionContext(injector, () => ({
    service, dashboard: new FinanceDashboardComponent(), personal: new PersonalExpensesComponent(),
  }));
}

it('keeps the third pay personal and restores shared contributions with the regular preset', () => {
  const { dashboard, personal, service } = setup();
  dashboard.pendingPaycheckDate = new Date();
  dashboard.initiatePaycheck();
  expect(dashboard.wizardStep).toBe(2);
  expect(dashboard.jointTransferAmount).toBe(0);
  expect(dashboard.remainingAmount).toBe(1900);
  expect(personal.remainingPaycheck()).toBe(1900);
  expect(dashboard.householdYourShareMonthly()).toBe(600);
  dashboard.completePaycheckWizard();
  expect(service.markPaycheckActioned).toHaveBeenCalledOnce();
  expect(service.addGroceryTransaction).not.toHaveBeenCalled();
  expect(service.addElectricityTransaction).not.toHaveBeenCalled();
  expect(service.addHouseholdTransaction).not.toHaveBeenCalled();

  service.personalExpensePresets.set([{ isActive: true, skipHouseholdContribution: false }]);
  dashboard.initiatePaycheck();
  expect(dashboard.wizardStep).toBe(1);
  expect(dashboard.jointTransferAmount).toBe(300);
  expect(dashboard.remainingAmount).toBe(1600);
  expect(personal.remainingPaycheck()).toBe(1600);
  dashboard.completePaycheckWizard();
  expect(service.addHouseholdTransaction).toHaveBeenCalledOnce();
});

it('waits for the preset and preserves explicit personal transfers to the joint account', () => {
  const { dashboard, service } = setup();
  service.personalPresetStatus.set('loading');
  dashboard.initiatePaycheck();
  expect(dashboard.showPaycheckWizard).toBe(false);
  service.personalPresetStatus.set('ready');
  service.personalExpenses.set([{ ...service.personalExpenses()[0], targetBankAccountId: 'JOINT_ACCOUNT' }]);
  dashboard.initiatePaycheck();
  expect(dashboard.wizardStep).toBe(1);
  expect(dashboard.jointTransferAmount).toBe(100);
  expect(dashboard.groceryTransferAmount).toBe(0);
});
