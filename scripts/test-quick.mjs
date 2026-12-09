// SPDX-License-Identifier: AGPL-3.0-only
// 开发中的快门禁（`pnpm test:quick`，#1008）：只查改动涉及的部分，目标一分钟上下。
// 改动 = 相对主干 main 的差异（含未提交与未跟踪）。检查：vp check（只查改动文件）、结构检查（ls-lint、
// 依赖方向、组件文件、排版，全仓库但便宜）、与改动相关的单测（vitest related：沿 import 图找到会碰到改动的测试文件）。
// 不跑 knip、文档链接、许可证、国际化、包打包检查：这些是全局的，推送前跑一次全量 `pnpm test`，CI 也跑。
// 相关单测有预算（#2232）：改动碰到经总出口导出的枢纽文件时 vitest related 会退化成全量（实测 494 s），
// 所以先只列不跑，超过 QUICK_TEST_FILE_BUDGET 个测试文件的枢纽文件只跑它近旁的，汇总标「部分（超预算）」。
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import {
  brokenListing,
  byName,
  chunkArgs,
  hubNotice,
  mainRemoteRef,
  pickQuickTests,
  pnpmCommand,
  readBudget,
} from './quick-related.mjs'

const CODE = /\.(?:[cm]?[jt]sx?|json)$/
const TESTED = /^(?:src|packages\/[^/]+\/(?:src|scripts|ds)|scripts)\/.*\.(?:[cm]?[jt]sx?)$/

const out = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : null
}

// 基准：主干仓库的 main，按远端地址认（本机 origin 可能是镜像，#2294）；TEST_QUICK_BASE 换基准（例：HEAD 只看还没提交的改动）。
const remotes = (out('git', ['remote', '-v']) ?? []).map((line) => {
  const [name, url = ''] = line.split(/\s+/)
  return { name, url }
})
const want = process.env.TEST_QUICK_BASE ?? mainRemoteRef(remotes)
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

// 怎么调 pnpm 见 quick-related.mjs 的 pnpmCommand：不经 shell，Windows 上只认 pnpm 自己传进来的路径。
const pnpm = pnpmCommand(process.env, process.platform, process.execPath)
if (!pnpm) {
  console.error(
    'Windows 上请用 `pnpm test:quick` 启动：直接 node scripts/test-quick.mjs 时拿不到 pnpm 自己的路径（npm_execpath）。',
  )
  process.exit(2)
}

const rows = []
let budget
try {
  budget = readBudget(process.env)
} catch (e) {
  console.error(e.message)
  process.exit(2)
}
let failed = false
// files 很多时按命令行长度分批跑（Windows 一次塞太多会 ENAMETOOLONG，#2294），任一批失败这一步就算失败。
const step = (name, before, files = [], after = []) => {
  console.log(`\n=== ${name} ===`)
  const t = Date.now()
  let ok = true
  for (const chunk of files.length ? chunkArgs(files) : [[]]) {
    const [cmd, ...pre] = pnpm
    const r = spawnSync(cmd, [...pre, ...before, ...chunk, ...after], { stdio: 'inherit' })
    if (r.error) console.error(`起不来：${r.error.message}`)
    ok &&= r.status === 0
  }
  failed ||= !ok
  rows.push({ name, ok, sec: ((Date.now() - t) / 1000).toFixed(1) })
}
const skip = (name, why) => rows.push({ name, ok: null, why })
const fail = (name, why) => {
  failed = true
  rows.push({ name, ok: false, sec: '0.0', why })
}

// 只列不跑：每个改动文件各自的相关测试文件，加上其中哪些本身是 vitest 会收的测试。文件清单走 stdin，不受命令行长度限制。
// 起不来或输出读不出时返回 null，调用方退回照旧的 vitest related。
const listRelated = (files) => {
  const r = spawnSync(process.execPath, ['scripts/list-related-tests.mjs'], {
    input: JSON.stringify(files),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (r.status !== 0) {
    console.error(
      `列相关测试失败（退出码 ${r.status}）：${(r.stderr || r.error?.message || '').trim().split('\n').pop()}`,
    )
    return null
  }
  try {
    return JSON.parse(r.stdout.trim().split('\n').pop())
  } catch {
    console.error('列相关测试的输出读不出')
    return null
  }
}

// 没有改动时 vp check 查全仓库；有改动只查改动的代码文件（没有代码文件就不查）。
// 改动里只有 .json 时 oxlint 一个文件也不查、报「No files found to lint」退出 1，所以带 --no-error-on-unmatched-pattern（格式照查）。
if (changed.length === 0) step('vp check（全仓库）', ['exec', 'vp', 'check'])
else if (code.length > 0) step('vp check（改动文件）', ['exec', 'vp', 'check', '--no-error-on-unmatched-pattern'], code)
else skip('vp check', '没有代码文件改动')

step('结构检查（ls-lint、依赖方向、组件文件、排版）', ['lint:structure'])
// 静态扫浏览器测试，零点几秒：新写的测试不许再有固定等待、一次性读、按位置定位（旧账只许减）。
step('浏览器测试写法（固定等待、一次性读、按位置定位）', ['lint:browser-practice'])

const relatedAll = () =>
  step('相关单测（vitest related）', ['exec', 'vp', 'test', 'related'], tested, ['--run', '--passWithNoTests'])
if (tested.length === 0) skip('相关单测', '没有代码文件改动')
else if (budget <= 0) relatedAll()
else {
  const t = Date.now()
  const listing = listRelated(tested)
  if (!listing) relatedAll()
  else {
    const { related, testFiles } = listing
    // 自检：改动的测试文件要认出它自己，认不出就是列举坏了（#2294 的路径写法就是这样），不许当「没有相关测试」放过。
    const broken = brokenListing(related, (file) => testFiles.includes(file))
    if (broken.length) fail('相关单测（列举自检）', `改动的测试文件没被认出：${broken.join('、')}，列举坏了`)
    const pick = pickQuickTests(related, budget)
    // 改动的测试文件不论预算都跑：改了测试却不跑它，等于没查。
    const files = [...new Set([...pick.files, ...testFiles])].sort(byName)
    console.log(
      `\n相关测试文件 ${pick.total.length} 个（预算 ${budget}，列出用 ${((Date.now() - t) / 1000).toFixed(1)}s）`,
    )
    for (const hub of pick.hubs) console.log(hubNotice(hub))
    const untested = tested.filter((file) => related[file]?.length === 0)
    if (untested.length) console.log(`没有单测引到：${untested.join('、')}`)
    if (files.length === 0) {
      if (pick.partial)
        rows.push({ name: '相关单测', ok: true, sec: '0.0', partial: '部分（超预算，近旁没有测试，一个没跑）' })
      else skip('相关单测', `没找到相关测试（${tested.length} 个改动文件都没有单测引到）`)
    } else {
      step(
        `相关单测（${pick.partial ? `${files.length}/${pick.total.length} 个，超预算` : `${files.length} 个`}）`,
        ['exec', 'vp', 'test', 'run'],
        files,
        ['--passWithNoTests'],
      )
      if (pick.partial) rows[rows.length - 1].partial = '部分（超预算）'
    }
  }
}

console.log('\n=== test:quick 汇总 ===')
for (const r of rows) {
  // 超预算时只跑了近旁的：写「部分（超预算）」，不写「通过」，免得被当成跑全了。
  const state =
    r.ok === null
      ? `跳过（${r.why}）`
      : `${r.ok ? (r.partial ?? '通过') : `失败${r.why ? `（${r.why}）` : ''}`} ${r.sec}s`
  console.log(`${r.name}: ${state}`)
}
console.log('没跑：knip、文档链接、许可证、内部名、国际化、包打包；推送前跑一次 pnpm test。')
process.exitCode = failed ? 1 : 0
