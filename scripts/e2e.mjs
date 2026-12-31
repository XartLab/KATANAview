// SPDX-License-Identifier: AGPL-3.0-only
// pnpm test:e2e：图表包、面板组、整个应用组依次各跑一遍（#1171）。
// 面板的两组是同一份 playwright.config.ts，用 E2E_GROUP 选组，每组只起自己要的开发服务器：同时起两个 vite 近 4GB，
// 云端机器的内存上限 6.1GB 装不下（分组名单与原因见 e2e/app-specs.ts）。
// 没有路径参数时，命令行参数原样交给每一组；带 --shard=i/n 时按轮询取模均衡分配 spec（#3737 E1），避免慢用例扎堆单个分片。
// 参数里有指向 spec 文件或目录的路径时（`e2e/…` 属于面板，`packages/chart/…` 属于图表包），按路径只跑对应那一套，
// 其余参数交给要跑的每一套（#1074；规则与路径的写法见 e2e-route.mjs）。
// 为什么不是 `a && b`：package.json 里的 && 链只会把多出来的参数交给最后一个命令，--shard 就只分到了面板；
// 也不是一边挂了就不跑另一边：分片的 CI 要两边的 blob 报告都在，失败信息才完整。要跑的几套都跑完，任何一套挂了就以 1 退出。
import { spawnSync } from 'node:child_process'
import { globSync } from 'node:fs'
import { sep } from 'node:path'
import { MIXED_SPECS, inAppSpecs } from '../e2e/app-specs.ts'
import { balanceSuiteArgs, hasExplicitE2ePaths, routeE2eArgs } from './e2e-route.mjs'
import { prepareBrowserHost } from './playwright-winldd.mjs'

// 没有用例的组不跑（#2135）：浏览器测试只剩冒烟集以后面板组一条用例都没有（图表包以后也可能没有），Playwright 遇到「没有用例」按失败退出，
// 还白起一遍那一组的服务器。哪一组以后又有了 spec，自己就回来。
const chartSpecs = globSync('packages/chart/e2e/**/*.spec.ts')
  .map((path) => path.split(sep).join('/').slice('packages/chart/'.length))
  .sort()
const allE2eRel = globSync('e2e/**/*.spec.ts')
  .map((path) => path.split(sep).join('/').slice('e2e/'.length))
  .sort()
const panelSpecs = allE2eRel
  .filter((path) => !inAppSpecs(path) || MIXED_SPECS.includes(path))
  .map((path) => `e2e/${path}`)
const appSpecs = allE2eRel.filter((path) => inAppSpecs(path)).map((path) => `e2e/${path}`)

const hasSpecs = {
  图表包: chartSpecs.length > 0,
  面板: panelSpecs.length > 0,
  整个应用: appSpecs.length > 0,
}

const rawArgs = process.argv.slice(2)
const explicitPaths = hasExplicitE2ePaths(rawArgs)
const routed = routeE2eArgs(rawArgs)
const suites = [
  {
    name: '图表包',
    command: ['--filter', '@katanaview/chart', 'exec', 'playwright', 'test'],
    args: balanceSuiteArgs(routed.chart, chartSpecs, explicitPaths),
  },
  {
    name: '面板',
    command: ['exec', 'playwright', 'test'],
    args: balanceSuiteArgs(routed.panel, panelSpecs, explicitPaths),
    env: { E2E_GROUP: 'panel' },
  },
  {
    name: '整个应用',
    command: ['exec', 'playwright', 'test'],
    args: balanceSuiteArgs(routed.app, appSpecs, explicitPaths),
    // 两组都写 blob-report/：每组开跑时清自己的输出目录，整个应用组放子目录才不会删掉面板组刚写的报告（CI 上传 blob-report 整个目录）。
    env: { E2E_GROUP: 'app', PLAYWRIGHT_BLOB_OUTPUT_DIR: 'blob-report/app' },
  },
].filter((suite) => suite.args !== null && hasSpecs[suite.name])

let failed = false
prepareBrowserHost()
for (const { name, command, args, env } of suites) {
  console.log(`\n== ${name}的浏览器测试：playwright test ${args.join(' ')}`.trimEnd())
  const { status, error } = spawnSync('pnpm', [...command, ...args], {
    stdio: 'inherit',
    env: { ...process.env, ...env },
    shell: process.platform === 'win32',
  })
  if (error) console.error(error)
  if (status !== 0) {
    failed = true
    console.error(`== ${name}的浏览器测试没过（退出码 ${status ?? '无'}）`)
  }
}
process.exitCode = failed ? 1 : 0
