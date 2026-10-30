// SPDX-License-Identifier: AGPL-3.0-only
// pnpm test:journeys：只跑流程测试（e2e/journeys/，面板配置的 dpr-1 项目），结果另存一份 JSON，跑完打出完整度报告（#814）。
// 命令行参数原样交给 Playwright（--grep、--headed……）。
import { spawnSync } from 'node:child_process'

// 流程测试只走整个应用：E2E_GROUP=app 让 Playwright 只起本机服务和整个应用的 vite。不设会连面板测试台的 vite 也起（同 scripts/e2e.mjs 的分组），
// 两个 vite 加本机服务近 4GB，云端机器的内存上限 6.1GB 装不下：两个 worker 开 Chrome 时内核 OOM 杀掉浏览器进程，
// 页面崩溃或卡住，用例就在 hover 或等工具条时耗到超时（#1446，dmesg 里有 headless_shell 的 oom-kill）。

const output = 'test-results/journeys.json'
const { status, error } = spawnSync(
  'pnpm',
  ['exec', 'playwright', 'test', 'e2e/journeys', '--project=dpr-1', '--reporter=list,json', ...process.argv.slice(2)],
  {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, E2E_GROUP: 'app', PLAYWRIGHT_JSON_OUTPUT_NAME: output },
  },
)
if (error) console.error(error)
const report = spawnSync('node', ['scripts/journeys-report.mjs', output], { stdio: 'inherit' })
process.exitCode = status === 0 && report.status === 0 ? 0 : 1
