// Match Angular's experimentalDecorators when running these specs directly in Node.
export default {
  oxc: { decorator: { legacy: true } },
  test: {
    include: [
      'src/app/service/shopping-sync.service.spec.ts',
      'src/app/app/pages/dashboard/dashboard-layout.spec.ts',
    ],
  },
};
