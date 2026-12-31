// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检自己的一份配置：只借面板测试台的服务器，不进 pnpm test:e2e。
import { defineConfig } from '@playwright/test'
import base from './playwright.config'

export default defineConfig({
  ...base,
  testDir: 'e2e/sweep',
  testMatch: 'panels.ts',
  projects: [{ name: 'sweep' }],
  reporter: [['dot']],
  retries: 0,
  outputDir: 'test-results/sweep',
})
