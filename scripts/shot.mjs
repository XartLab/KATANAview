// SPDX-License-Identifier: AGPL-3.0-only
// 单命令可复现面板截图入口（pnpm shot，#3737 E2）：
// 无界面运行 + 可控虚拟时间，支持任意面板与状态，并可连截 N 次逐字节校验像素完全一致。
// 用法：
//   pnpm shot --panel=accounts --state=disconnected --time=2026-10-08T03:00:00Z --repeat=3 --verify-identical
//   pnpm shot --panel=analysis:cn-auction --state=empty --time=ashare --advance-ms=5000
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseShotArgs } from '../e2e/shot/plan.ts'
import { prepareBrowserHost } from './playwright-winldd.mjs'
import { pnpmCommand } from './quick-related.mjs'

const HELP = [
  '用法：pnpm shot --panel=<种类>[:<工具编号>] [选项]',
  '选项：',
  '  --state=normal|empty|one|long|disconnected  数据/连接状态（默认 normal）',
  '  --time=<ISO|ms|default|ashare>              初始虚拟时间（默认 2026-10-08T03:00:00Z）',
  '  --advance-ms=<毫秒>                         加载后推进虚拟时间（默认 0）',
  '  --width=<px> --height=<px> --dpr=<倍率>     视口与缩放（默认 520x360 @1x）',
  '  --symbol=<品种|none>                        品种代码（默认 SIM1USDT-PERP.SIM）',
  '  --settings=<JSON>                           面板设置覆盖对象',
  '  --toolbar / --full-page                     绘制工具栏 / 截取整页',
  '  --repeat=<N>                                连续截取次数（启用 --verify-identical 时默认 3）',
  '  --verify-identical                          逐字节校验全部连截结果完全一致（零容差）',
  '  --out=<目录>                                输出目录（默认 test-results/shot）',
].join('\n')

const argv = process.argv.slice(2)
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(HELP)
  process.exit(0)
}

let plan
try {
  plan = parseShotArgs(argv)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(2)
}

const outDir = resolve(plan.outDir)
mkdirSync(outDir, { recursive: true })
const planPath = join(outDir, 'plan.json')
writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`)

const pnpm = pnpmCommand(process.env, process.platform, process.execPath)
if (!pnpm) {
  console.error('Windows 请通过 pnpm shot 调用，使 npm_execpath 解析到 pnpm。')
  process.exit(2)
}

prepareBrowserHost()
const { status, error } = spawnSync(
  pnpm[0],
  [...pnpm.slice(1), 'exec', 'playwright', 'test', '-c', 'e2e/shot/playwright.config.ts'],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      E2E_GROUP: 'panel',
      SHOT_PLAN: planPath,
    },
  },
)
if (error) console.error(error)

const manifestPath = join(outDir, 'manifest.json')
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  console.log(
    `[shot] panel=${manifest.panel} state=${manifest.state} time=${manifest.timeIso} advanceMs=${manifest.advanceMs} repeat=${manifest.repeat} sha256=${manifest.sha256}`,
  )
  console.log(`[shot] ${manifest.message}`)
}

process.exitCode = status ?? 1
