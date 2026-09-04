import { defineConfig, devices } from '@playwright/test'

const port = process.env.PW_PORT ?? '3103'

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45_000,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    ...devices['Desktop Chrome'],
    launchOptions: {
      ...(process.env.PW_EXECUTABLE_PATH ? { executablePath: process.env.PW_EXECUTABLE_PATH } : {}),
      args: ['--enable-unsafe-webgpu'],
    },
  },
  ...(process.env.PW_SKIP_SERVER ? {} : {
    webServer: {
      command: `pnpm dev --port ${port}`,
      url: `http://localhost:${port}`,
      reuseExistingServer: true,
      timeout: 120_000,
    },
  }),
})
