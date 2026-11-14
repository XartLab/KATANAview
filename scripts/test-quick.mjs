// SPDX-License-Identifier: AGPL-3.0-only
// 开发中的快门禁（`pnpm test:quick`，#1008）：只查改动涉及的部分，目标一分钟上下。
// 改动 = 相对 origin/main 的差异（含未提交与未跟踪）。检查：vp check（只查改动文件）、结构检查（ls-lint、
// 依赖方向、组件文件、排版，全仓库但便宜）、与改动相关的单测（vitest related：沿 import 图找到会碰到改动的测试文件）。
// 不跑 knip、文档链接、许可证、国际化、包打包检查：这些是全局的，推送前跑一次全量 `pnpm test`，CI 也跑。
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const CODE = /\.(?:[cm]?[jt]sx?|json)$/
const TESTED = /^(?:src|packages\/[^/]+\/(?:src|scripts|ds)|scripts)\/.*\.(?:[cm]?[jt]sx?)$/

const out = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : null
}

// TEST_QUICK_BASE 换基准（例：HEAD 只看还没提交的改动）。
const want = process.env.TEST_QUICK_BASE ?? 'origin/main'
// 跟分叉点比，不跟基准的最新一版比：分支落后 main 时，main 上别人的改动不算进这次的改动。
const base = out('git', ['rev-parse', '--verify', '--quiet', want])
  ? (out('git', ['merge-base', 'HEAD', want])?.[0] ?? null)
  : null
const tracked = base
  ? out('git', ['diff', '--name-only', '--diff-filter=d', base])
  : out('git', ['diff', '--name-only', 'HEAD'])
const untracked = out('git', ['ls-files', '--others', '--exclude-standard']) ?? []
const changed = [...new Set([...(tracked ?? []), ...untracked])].filter((f) => existsSync(f))
const code = changed.filter((f) => CODE.test(f))
const tested = changed.filter((f) => TESTED.test(f))

console.log(`改动文件 ${changed.length} 个（基准 ${base ? `${want} 的分叉点` : `HEAD，未找到 ${want}`}）`)

// 怎么调 pnpm：Windows 上 `pnpm` 是 .cmd，spawnSync 不经 shell 找不到它（ENOENT），本脚本在 Windows 上一项也跑不起来。
// `pnpm test:quick` 启动时 pnpm 把自己的路径放进 npm_execpath（本机实测是 pnpm.exe；用 npm 装的 pnpm 是 .cjs），直接调它，不经 shell。
// 没有 npm_execpath（直接 node scripts/test-quick.mjs）时退回 `pnpm`，Windows 上经 shell 找 pnpm.cmd。
const pnpmCommand = (args) => {
  const self = process.env.npm_execpath
  if (self && /pnpm/i.test(self)) {
    return /\.[cm]?js$/.test(self) ? { cmd: process.execPath, args: [self, ...args] } : { cmd: self, args }
  }
  return { cmd: 'pnpm', args, shell: process.platform === 'win32' }
}

const rows = []
let failed = false
const step = (name, pnpmArgs) => {
  console.log(`\n=== ${name} ===`)
  const t = Date.now()
  const { cmd, args, shell = false } = pnpmCommand(pnpmArgs)
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell })
  if (r.error) console.error(`起不来：${r.error.message}`)
  const ok = r.status === 0
  failed ||= !ok
  rows.push({ name, ok, sec: ((Date.now() - t) / 1000).toFixed(1) })
}
const skip = (name, why) => rows.push({ name, ok: null, why })

// 没有改动时 vp check 查全仓库；有改动只查改动的代码文件（没有代码文件就不查）。
// 改动里只有 .json 时 oxlint 一个文件也不查、报「No files found to lint」退出 1，所以带 --no-error-on-unmatched-pattern（格式照查）。
if (changed.length === 0) step('vp check（全仓库）', ['exec', 'vp', 'check'])
else if (code.length > 0)
  step('vp check（改动文件）', ['exec', 'vp', 'check', '--no-error-on-unmatched-pattern', ...code])
else skip('vp check', '没有代码文件改动')

step('结构检查（ls-lint、依赖方向、组件文件、排版）', ['lint:structure'])
// 静态扫浏览器测试，零点几秒：新写的测试不许再有固定等待、一次性读、按位置定位（旧账只许减）。
step('浏览器测试写法（固定等待、一次性读、按位置定位）', ['lint:browser-practice'])
step('Precision Instrument 门禁（原始色值、数字格式，旧账只许减）', ['lint:pi'])

if (tested.length > 0) {
  step('相关单测（vitest related）', ['exec', 'vp', 'test', 'related', ...tested, '--run', '--passWithNoTests'])
} else skip('相关单测', '没有代码文件改动')

console.log('\n=== test:quick 汇总 ===')
for (const r of rows) {
  const state = r.ok === null ? `跳过（${r.why}）` : `${r.ok ? '通过' : '失败'} ${r.sec}s`
  console.log(`${r.name}: ${state}`)
}
console.log('没跑：knip、文档链接、许可证、内部名、国际化、包打包；推送前跑一次 pnpm test。')
process.exitCode = failed ? 1 : 0
