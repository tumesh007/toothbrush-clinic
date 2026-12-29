import { defineConfig } from 'vite';

const isCapacitorBuild = process.env.CAPACITOR_BUILD === 'true';

export default defineConfig({
  base: isCapacitorBuild ? './' : '/toothbrush-clinic/',
  test: {
    // Only run Vitest unit tests — exclude Playwright .spec files at the root
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude: [
      'test-integration.spec.ts',
      'test-responsive.spec.ts',
      'test-spike.spec.ts',
      '**/node_modules/**',
    ],
  },
});
