import { defineConfig } from '@playwright/test';

// Interface benchmarks (tests/perf-ui): one browser at a time, nothing else running, never in the e2e suite.
export default defineConfig({
  testDir: 'tests/perf-ui',
  testMatch: /\.ui\.ts$/,
  timeout: 15 * 60_000,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off', screenshot: 'off', actionTimeout: 20_000 },
});
