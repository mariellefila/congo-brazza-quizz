import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4174';

export default defineConfig({
  testDir: './integration',
  workers: 1,
  timeout: 60_000,
  outputDir: 'artifacts/dev-integration/traces',
  reporter: [
    ['list'],
    ['json', { outputFile: 'artifacts/dev-integration/results.json' }],
    ['html', { outputFolder: 'artifacts/dev-integration/html', open: 'never' }],
  ],
  use: {
    baseURL,
    browserName: 'chromium',
    serviceWorkers: 'block',
    trace: { mode: 'on', screenshots: false },
  },
  webServer: {
    command: 'python3 -m http.server 4174 --bind 127.0.0.1',
    url: baseURL,
    reuseExistingServer: false,
  },
});
