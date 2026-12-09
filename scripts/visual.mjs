// SPDX-License-Identifier: AGPL-3.0-only
// pnpm test:visual：视觉回归试点（pixelgate，docs/decisions.md 2026-11-17）。跟 scripts/e2e.mjs 同一个做法：E2E_GROUP=visual 选组，
// 只起整个应用要的两个服务（playwright.config.ts），只跑 e2e/visual/*.visual.ts；命令行参数原样交给 playwright test。
// 退出码照 pixelgate 的报告器：有 changed / error / added（CI 上）就是 1。基线与报告在 e2e/visual/pixelgate/。
import { spawnSync } from 'node:child_process'

const { status, error } = spawnSync('pnpm', ['exec', 'playwright', 'test', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, E2E_GROUP: 'visual' },
  shell: process.platform === 'win32',
})
if (error) console.error(error)
process.exitCode = status ?? 1
