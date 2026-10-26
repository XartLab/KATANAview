// SPDX-License-Identifier: AGPL-3.0-only
// pnpm test:e2e / test:e2e:update：图表包与面板两套 Playwright 配置各跑一遍。
// 没有路径参数时，命令行参数原样交给两边（--shard=2/4、--update-snapshots=changed、--grep、--workers……）。
// 参数里有指向 spec 文件或目录的路径时（`e2e/…` 属于面板，`packages/chart/…` 属于图表包），按路径只跑对应那一套，
// 其余参数交给要跑的每一套（#1074；规则与路径的写法见 e2e-route.mjs）。
// 为什么不是 `a && b`：package.json 里的 && 链只会把多出来的参数交给最后一个命令，--shard 就只分到了面板；
// 也不是一边挂了就不跑另一边：分片的 CI 要两边的 blob 报告都在，失败信息才完整。要跑的几套都跑完，任何一套挂了就以 1 退出。
import { spawnSync } from 'node:child_process'
import { routeE2eArgs } from './e2e-route.mjs'

const routed = routeE2eArgs(process.argv.slice(2))
const suites = [
  { name: '图表包', command: ['--filter', '@katanaview/chart', 'exec', 'playwright', 'test'], args: routed.chart },
  { name: '面板', command: ['exec', 'playwright', 'test'], args: routed.panel },
].filter((suite) => suite.args !== null)

let failed = false
for (const { name, command, args } of suites) {
  console.log(`\n== ${name}的浏览器测试：playwright test ${args.join(' ')}`.trimEnd())
  const { status, error } = spawnSync('pnpm', [...command, ...args], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  if (error) console.error(error)
  if (status !== 0) {
    failed = true
    console.error(`== ${name}的浏览器测试没过（退出码 ${status ?? '无'}）`)
  }
}
process.exitCode = failed ? 1 : 0
