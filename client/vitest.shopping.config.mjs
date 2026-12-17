// Match Angular's experimentalDecorators when running these specs directly in Node.
export default {
  oxc: { decorator: { legacy: true } },
  test: {
    include: [
      'src/app/finance/paycheck-preset.spec.ts',
      'src/app/shopping-planning/shopping-list/price-comparison.spec.ts',
      'src/app/service/shopping-sync.service.spec.ts',
      'src/app/app/pages/dashboard/dashboard-layout.spec.ts',
    ],
  },
};
