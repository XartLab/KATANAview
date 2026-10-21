// SPDX-License-Identifier: AGPL-3.0-only
// pnpm test:e2e / test:e2e:update：图表包与面板两套 Playwright 配置各跑一遍，命令行参数原样交给两边
// （--shard=2/4、--update-snapshots=changed、--grep、--workers……）。
// 为什么不是 `a && b`：package.json 里的 && 链只会把多出来的参数交给最后一个命令，--shard 就只分到了面板；
// 也不是一边挂了就不跑另一边：分片的 CI 要两边的 blob 报告都在，失败信息才完整。两边都跑完，任何一边挂了就以 1 退出。
// 只想跑某一个 spec：进对应的目录直接 `pnpm exec playwright test <文件>`（文件名只属于其中一套配置，这里会让另一套报「没有用例」）。
import { spawnSync } from 'node:child_process'

const args = process.argv.slice(2)
const suites = [
  { name: '图表包', command: ['--filter', '@katanaview/chart', 'exec', 'playwright', 'test'] },
  { name: '面板', command: ['exec', 'playwright', 'test'] },
]

let failed = false
for (const { name, command } of suites) {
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
