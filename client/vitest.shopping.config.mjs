// Match Angular's experimentalDecorators when running these specs directly in Node.
export default {
  oxc: { decorator: { legacy: true } },
  test: {
    include: [
      'src/app/household/manage-household/household-year.spec.ts',
      'src/app/blindbox/card-crop.spec.ts',
      'src/app/household/manage-household/household-trend.component.spec.ts',
      'src/app/admin/blind-box-admin/import/import-studio.spec.ts',
      'src/app/shared/decimal-input.directive.spec.ts',
      'src/app/shared/pipes/private-image.pipe.spec.ts',
      'src/app/service/offline-state.service.spec.ts',
      'src/app/service/task-offline.service.spec.ts',
      'src/app/tasks/task-activity.spec.ts',
      'src/app/service/meal-offline.service.spec.ts',
      'src/app/service/finance-offline.service.spec.ts',
      'src/app/service/app-log.service.spec.ts',
      'src/app/service/release-notes.service.spec.ts',
      'src/app/service/file-upload.service.spec.ts',
      'src/app/blindbox/reveal/effect-library.spec.ts',
      'src/app/blindbox/pokedex/pack-opening.spec.ts',
      'src/app/utils/blindbox-tier.utils.spec.ts',
      'src/app/finance/paycheck-preset.spec.ts',
      'src/app/shopping-planning/shopping-list/price-comparison.spec.ts',
      'src/app/service/shopping-sync.service.spec.ts',
      'src/app/app/pages/dashboard/dashboard-layout.spec.ts',
    ],
  },
};
