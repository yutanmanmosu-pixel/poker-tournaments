import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // E2E（tests/e2e の *.spec.ts）は Playwright で動かすので、ここでは単体テストだけを拾う
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
