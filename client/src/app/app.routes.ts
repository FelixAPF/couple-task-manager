import { Routes } from '@angular/router';
import { LoginComponent } from './authentication/login/login.component';
import { RegisterComponent } from './authentication/register/register.component';
import { authGuard } from './guard/authentication/auth.guard';
import { AdminGuard } from './guard/admin.guard';

export const routes: Routes = [
  { path: 'login', component: LoginComponent },
  {
    path: 'privacy-policy',
    loadComponent: () =>
      import('./privacy/privacy.component').then((m) => m.PrivacyComponent),
  },
  { path: 'register', component: RegisterComponent },
  {
    path: 'server-error',
    loadComponent: () =>
      import('./server-error/server-error.component').then(
        (m) => m.ServerErrorComponent
      ),
  },
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  {
    path: 'dashboard',
    loadComponent: () =>
      import('./app/pages/dashboard/dashboard.component').then(
        (m) => m.DashboardComponent
      ),
    canActivate: [authGuard],
  },

  // Lazy-loaded Finance routes
  {
    path: 'finance',
    canActivate: [authGuard],
    children: [
      {
        path: 'dashboard',
        loadComponent: () =>
          import('./finance/finance-dashboard/finance-dashboard.component').then(
            (m) => m.FinanceDashboardComponent
          ),
      },
      {
        path: 'paycheck-config',
        loadComponent: () =>
          import('./finance/paycheck-config/paycheck-config.component').then(
            (m) => m.PaycheckConfigComponent
          ),
      },
      {
        path: 'household-expenses',
        loadComponent: () =>
          import('./finance/household-expenses/household-expenses.component').then(
            (m) => m.HouseholdExpensesComponent
          ),
      },
      {
        path: 'personal-expenses',
        loadComponent: () =>
          import('./finance/personal-expenses/personal-expenses.component').then(
            (m) => m.PersonalExpensesComponent
          ),
      },
      {
        path: 'bank-accounts',
        loadComponent: () =>
          import('./finance/bank-accounts/bank-accounts.component').then(
            (m) => m.BankAccountsComponent
          ),
      },
      {
        path: 'grocery-fund',
        loadComponent: () =>
          import('./finance/grocery-fund/grocery-fund.component').then(
            (m) => m.GroceryFundComponent
          ),
      },
      {
        path: 'household-fund',
        loadComponent: () =>
          import('./finance/household-fund/household-fund.component').then(
            (m) => m.HouseholdFundComponent
          ),
      },
      {
        path: 'electricity-fund',
        loadComponent: () =>
          import('./finance/electricity-fund/electricity-fund.component').then(
            (m) => m.ElectricityFundComponent
          ),
      },
      {
        path: 'pending-transfers',
        loadComponent: () =>
          import('./finance/pending-transfers/pending-transfers.component').then(
            (m) => m.PendingTransfersComponent
          ),
      },
      { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
    ],
  },

  {
    path: 'shopping-list',
    loadComponent: () =>
      import('./shopping-planning/shopping-list/shopping-list.component').then(
        (m) => m.ShoppingListComponent
      ),
    canActivate: [authGuard],
  },
  {
    path: 'procedures',
    loadComponent: () =>
      import('./procedures/procedures-list/procedures-list.component').then(
        (m) => m.ProceduresListComponent
      ),
    canActivate: [authGuard],
  },
  {
    path: 'meals',
    loadComponent: () =>
      import('./meal-planning/meals-section/meals-section.component').then(
        (m) => m.MealsSectionComponent
      ),
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./meal-planning/meals-list/meals-list.component').then(
            (m) => m.MealsListComponent
          ),
        outlet: 'meals',
        canActivate: [authGuard],
      },
      {
        path: 'recipes',
        loadComponent: () =>
          import('./meal-planning/recipes-list/recipes-list.component').then(
            (m) => m.RecipesListComponent
          ),
        outlet: 'meals',
        canActivate: [authGuard],
      },
    ],
    canActivate: [authGuard],
  },
  {
    path: 'tasks',
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./tasks/tasks.component').then((m) => m.TasksComponent),
        canActivate: [authGuard],
      },
      {
        path: 'add-task',
        loadComponent: () =>
          import('./tasks/add-task/add-task.component').then(
            (m) => m.AddTaskComponent
          ),
        canActivate: [authGuard],
      },
      {
        path: 'history/:id',
        loadComponent: () =>
          import('./tasks/task-history/task-history.component').then(
            (m) => m.TaskHistoryComponent
          ),
        canActivate: [authGuard],
      },
    ],
  },
  {
    path: 'food-tracking',
    children: [
      {
        path: '',
        loadComponent: () =>
          import(
            './food-intake-tracking-dashboard/food-intake-tracking-dashboard.component'
          ).then((m) => m.FoodIntakeTrackingDashboardComponent),
        canActivate: [authGuard],
      },
    ],
  },
  {
    path: 'household',
    children: [
      {
        path: 'manage',
        loadComponent: () =>
          import('./household/manage-household/manage-household.component').then(
            (m) => m.ManageHouseholdComponent
          ),
        canActivate: [authGuard],
      },
      {
        path: 'ways-to-care',
        loadComponent: () =>
          import('./household/ways-to-care/ways-to-care.component').then(
            (m) => m.WaysToCareComponent
          ),
        canActivate: [authGuard],
      },
      {
        path: 'rewards',
        loadComponent: () =>
          import('./household/rewards/rewards.component').then(
            (m) => m.RewardsComponent
          ),
        canActivate: [authGuard],
      },
      {
        path: 'to-do',
        loadComponent: () =>
          import('./household/to-do-list/to-do-list.component').then(
            (m) => m.ToDoListComponent
          ),
        canActivate: [authGuard],
      },
      {
        path: 'wish-list',
        loadComponent: () =>
          import('./household/wish-list/wish-list.component').then(
            (m) => m.WishListComponent
          ),
        canActivate: [authGuard],
      },
      {
        path: 'travel',
        loadComponent: () =>
          import(
            './service/components/travel/travel-checklist/travel-checklist.component'
          ).then((m) => m.TravelChecklistComponent),
        canActivate: [authGuard],
      },
      {
        path: 'contacts',
        loadComponent: () =>
          import('./household/contacts/contacts.component').then(
            (m) => m.ContactsComponent
          ),
        canActivate: [authGuard],
      },
    ],
  },
  {
    path: 'letters',
    canActivate: [authGuard],
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./letters/letter-list/letter-list.component').then(
            (m) => m.LetterListComponent
          ),
      },
      {
        path: 'new',
        loadComponent: () =>
          import('./letters/create-letter/create-letter.component').then(
            (m) => m.CreateLetterComponent
          ),
      },
      {
        path: 'view/:id',
        loadComponent: () =>
          import('./letters/letter-detail/letter-detail.component').then(
            (m) => m.LetterDetailComponent
          ),
      },
    ],
  },
  {
    path: 'receipt-splitter',
    loadComponent: () =>
      import('./recipe-splitter/recipe-splitter.component').then(
        (m) => m.ReceiptSplitterComponent
      ),
    canActivate: [authGuard],
  },
  {
    path: 'admin/dashboard',
    loadComponent: () =>
      import('./admin/admin-dashboard/admin-dashboard.component').then(
        (m) => m.AdminDashboardComponent
      ),
    canActivate: [AdminGuard],
  },
  {
    path: 'admin/blind-boxes',
    loadComponent: () =>
      import('./admin/blind-box-admin/blind-box-admin.component').then(
        (m) => m.BlindBoxAdminComponent
      ),
    canActivate: [AdminGuard],
  },
  {
    path: 'pokedex',
    loadComponent: () =>
      import('./blindbox/pokedex/pokedex.component').then(
        (m) => m.PokedexComponent
      ),
    canActivate: [authGuard],
  },
  {
    path: 'games/hitster',
    loadComponent: () =>
      import('./games/spot-the-year/spot-the-year.component').then(
        (m) => m.SpotTheYearComponent
      ),
    canActivate: [authGuard],
  },
  {
    path: 'games/spot-the-year',
    redirectTo: '/games/hitster',
    pathMatch: 'full',
  },
  {
    path: 'spotify-callback',
    loadComponent: () =>
      import('./games/spot-the-year/spotify-callback.component').then(
        (m) => m.SpotifyCallbackComponent
      ),
  },
  { path: '**', redirectTo: '/dashboard', pathMatch: 'full' },
];
