import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, 'tests/e2e/**'],
    coverage: {
      provider: 'v8',
      include: ['shared/**/*.ts'],
      reporter: ['text', 'html'],
      reportsDirectory: '.cache/coverage',
      thresholds: {
        statements: 90,
        branches: 70,
        functions: 85,
        lines: 90
      }
    }
  }
})
