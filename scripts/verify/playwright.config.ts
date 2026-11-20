// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm verify drive` 用的 Playwright 配置：跑 e2e/journeys/ 下的旅程，连 `pnpm verify launch --lane` 已经起好的车道（所以没有 webServer）。
// 端口与管理 token 由 drive 从状态文件放进环境变量（E2E_PORT、KATANA_TEST_ADMIN_TOKEN），夹具（e2e/journeys/app.ts）照常读。
// 与 playwright.config.ts 一致的：中文界面、UTC 时区、只跑 1 倍缩放。不一致的：不重试、一个 worker、证据另有报告器（./reporter.mjs）。
import { defineConfig } from '@playwright/test'

const out = process.env.VERIFY_OUT
if (!out) throw new Error('VERIFY_OUT 没设：请经 pnpm verify drive 跑，不要直接用这份配置')

export default defineConfig({
  testDir: '../../e2e/journeys',
  // *.journey.ts 是 verify 专用的旅程；jNN-*.spec.ts 是冒烟集里的流程，同样的夹具，也能经 drive 跑。
  testMatch: ['**/*.journey.ts', '**/j[0-9][0-9]-*.spec.ts'],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  outputDir: `${out}/playwright-output`,
  reporter: [['list'], ['./reporter.mjs']],
  use: { timezoneId: 'UTC', locale: 'zh-CN' },
  projects: [{ name: 'dpr-1', use: { deviceScaleFactor: 1 } }],
})
