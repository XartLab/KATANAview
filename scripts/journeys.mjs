// SPDX-License-Identifier: AGPL-3.0-only
// pnpm test:journeys：只跑流程测试（e2e/journeys/，面板配置的 dpr-1 项目），结果另存一份 JSON，跑完打出完整度报告（#814）。
// 命令行参数原样交给 Playwright（--grep、--headed……）。
import { spawnSync } from 'node:child_process'

const output = 'test-results/journeys.json'
const { status, error } = spawnSync(
  'pnpm',
  ['exec', 'playwright', 'test', 'e2e/journeys', '--project=dpr-1', '--reporter=list,json', ...process.argv.slice(2)],
  {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: output },
  },
)
if (error) console.error(error)
const report = spawnSync('node', ['scripts/journeys-report.mjs', output], { stdio: 'inherit' })
process.exitCode = status === 0 && report.status === 0 ? 0 : 1
