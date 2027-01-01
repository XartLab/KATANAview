// SPDX-License-Identifier: AGPL-3.0-only
// 开发中的快门禁（`pnpm test:quick`，#1008）：只查改动涉及的部分，目标一分钟上下。
// 改动 = 相对主干 main 的差异（含未提交与未跟踪）。检查：vp check（只查改动文件）、结构检查（ls-lint、
// 依赖方向、组件文件、排版，全仓库但便宜）、与改动相关的单测（vitest related：沿 import 图找到会碰到改动的测试文件）。
// 决策按改动范围补跨层反例。文档链接、knip 等全局检查留给整批合并前的 pnpm test。
// 相关单测有预算（#2232）：改动碰到经总出口导出的枢纽文件时 vitest related 会退化成全量（实测 494 s），
// 所以先只列不跑，超过 QUICK_TEST_FILE_BUDGET 个测试文件的枢纽文件只跑它近旁的，汇总标「部分（超预算）」。
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { catalog, inspect } from './decisions/catalog.mjs'
import { affectedTests, context } from './decisions/context.mjs'
import { working } from './decisions/guard.mjs'
import {
  chunkArgs,
  hubNotice,
  mainRemoteRef,
  parseRemotes,
  planRun,
  pnpmCommand,
  readBudget,
  scansRepo,
  slowIncluded,
} from './quick-related.mjs'
import { worktreeFiles } from './worktree-files.mjs'

const STARTED = Date.now()
// 一分钟是用户定的标准（2026-11-18：快检查一分钟跑不完就是 bug）；超了只在汇总里点名，不拦推送。
const QUICK_BUDGET_SECONDS = 60
// 慢测试清单：scripts/quick-slow-tests.json（文件 → 实测秒数）；单测核对清单里的文件都还在。
const slowTests = slowIncluded(process.env)
  ? new Set()
  : new Set(Object.keys(JSON.parse(readFileSync('scripts/quick-slow-tests.json', 'utf8')).tests))

// 扫仓库的测试不在 import 图上，有改动就全跑（怎么认见 quick-related.mjs 的 scansRepo，#3541）；慢测试照上面的规则不算在内。
const readSource = (file) => (existsSync(file) && statSync(file).isFile() ? readFileSync(file, 'utf8') : null)
const repoTests = worktreeFiles(['src', 'scripts', 'packages']).filter(
  (file) => /\.test\.tsx?$/.test(file) && !slowTests.has(file) && scansRepo(file, readSource),
)

const CODE = /\.(?:[cm]?[jt]sx?|json)$/
const TESTED = /^(?:src|packages\/[^/]+\/(?:src|scripts|ds)|scripts)\/.*\.(?:[cm]?[jt]sx?)$/

// git 失败就停（基准找不到、不在仓库里……）：失败时输出是空的，不停就成了「改动 0 个」的假绿（#2294）。
// -z 加 core.quotepath=false：非 ASCII 路径不被加引号转八进制，原样拿到。
const git = (args) => {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) {
    console.error(
      `git ${args.join(' ')} 失败（退出码 ${r.status}）：${(r.stderr || r.error?.message || '').trim().split('\n')[0]}`,
    )
    process.exit(2)
  }
  return r.stdout
}
const paths = (stdout) => stdout.split('\0').filter(Boolean)

// 基准：主干仓库的 main，按远端地址认（本机 origin 可能是镜像，#2294）；TEST_QUICK_BASE 换基准（例：HEAD 只看还没提交的改动）。
const want = process.env.TEST_QUICK_BASE ?? mainRemoteRef(parseRemotes(git(['remote', '-v'])))
// 基准找不到就停，不退回只看未提交的改动：那样已提交的改动全丢，照样报绿。
if (spawnSync('git', ['rev-parse', '--verify', '--quiet', `${want}^{commit}`]).status !== 0) {
  console.error(
    `找不到基准 ${want}：先 git fetch 对应的远端，或用 TEST_QUICK_BASE=<提交> 指定（TEST_QUICK_BASE=HEAD 只看未提交的改动）。`,
  )
  process.exit(2)
}
// 跟分叉点比，不跟基准的最新一版比：分支落后 main 时，main 上别人的改动不算进这次的改动。
const base = git(['merge-base', 'HEAD', want]).trim()
const tracked = paths(git(['diff', '--no-renames', '--name-only', '-z', base]))
const untracked = paths(git(['ls-files', '--others', '--exclude-standard', '-z']))
const touched = [...new Set([...tracked, ...untracked])]
const changed = touched.filter((f) => existsSync(f))
const code = changed.filter((f) => CODE.test(f))
const impact = working(touched)
const required = affectedTests(impact.paths)
const tested = [...new Set([...changed.filter((f) => TESTED.test(f)), ...required])]

console.log(`改动文件 ${changed.length} 个（基准 ${want} 的分叉点）`)
const problems = [...inspect(), ...impact.errors]
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(context(catalog(), '', impact.paths))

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
// 起不来或输出读不出时返回 null，调用方记失败：列不出就不知道该跑什么，不能当没有相关测试。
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

step('结构检查（ls-lint、依赖方向、组件文件、排版、外形）', ['lint:structure'])
// 静态扫浏览器测试，零点几秒：新写的测试不许再有固定等待、一次性读、按位置定位（旧账只许减）。
step('源码文件的许可声明', ['lint:license'])
step('浏览器测试写法（固定等待、一次性读、按位置定位）', ['lint:browser-practice'])

if (touched.length === 0) skip('相关单测', '没有改动')
else {
  const t = Date.now()
  const listing = tested.length ? listRelated(tested) : { related: {}, testFiles: [] }
  if (!listing) fail('相关单测（列举）', '列不出相关测试，不知道该跑什么')
  else {
    const plan = planRun({ ...listing, budget, slow: slowTests, always: repoTests })
    const missing = required.filter((file) => !listing.testFiles.includes(file) || !plan.files.includes(file))
    if (missing.length) fail('ADR 关联单测', '没有进入执行清单 ' + missing.join('、'))
    // 自检：改动的测试文件要认出它自己，认不出就是列举坏了（#2294 的路径写法就是这样），不许当「没有相关测试」放过。
    if (plan.broken.length) fail('相关单测（列举自检）', `改动的测试文件没被认出：${plan.broken.join('、')}，列举坏了`)
    console.log(
      `\n相关测试文件 ${plan.total.length} 个（预算 ${budget || '不设'}，列出用 ${((Date.now() - t) / 1000).toFixed(1)}s）`,
    )
    for (const hub of plan.hubs) console.log(hubNotice(hub))
    if (plan.skippedSlow.length)
      console.log(
        `跳过慢测试 ${plan.skippedSlow.length} 个（各 5 s 以上，留给全量；要跑设 TEST_QUICK_SLOW=include）：${plan.skippedSlow.join('、')}`,
      )
    if (plan.untested.length) console.log(`没有单测引到：${plan.untested.join('、')}`)
    const uncovered = plan.untested.length ? `，${plan.untested.length} 个改动文件没有单测引到` : ''
    // 大改动在 CI 里分几路跑（QUICK_SHARD=第几路/共几路）：每个文件只归一路，几路合起来就是全部。
    if (process.env.QUICK_SHARD) {
      const [index, count] = process.env.QUICK_SHARD.split('/').map(Number)
      if (!(index >= 1 && index <= count)) throw new Error(`QUICK_SHARD 要写成 1/3 这样：${process.env.QUICK_SHARD}`)
      plan.files = [...plan.files].sort((a, b) => a.localeCompare(b)).filter((_, i) => i % count === index - 1)
    }
    if (plan.files.length === 0) {
      if (plan.partial)
        rows.push({
          name: '相关单测',
          ok: true,
          sec: '0.0',
          partial: `部分（超预算，近旁没有测试，一个没跑${uncovered}）`,
        })
      else skip('相关单测', `没找到相关测试（${tested.length} 个改动文件都没有单测引到）`)
    } else {
      // 不带 --passWithNoTests：给了文件却一个没匹配上，说明路径写法又坏了，要红。
      step(
        `相关单测（${plan.partial ? `${plan.files.length}/${plan.total.length} 个，超预算` : `${plan.files.length} 个`}）`,
        ['exec', 'vp', 'test', 'run'],
        plan.files,
      )
      const row = rows[rows.length - 1]
      const slowNote = plan.skippedSlow.length ? `，跳过慢测试 ${plan.skippedSlow.length} 个` : ''
      if (row.ok && plan.partial) row.partial = `部分（超预算${slowNote}${uncovered}）`
      else if (row.ok && slowNote) row.partial = `部分（${slowNote.slice(1)}${uncovered}）`
      else if (row.ok && uncovered) row.partial = `通过${uncovered}`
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
const total = (Date.now() - STARTED) / 1000
console.log(
  `总耗时 ${total.toFixed(0)}s（标准 ${QUICK_BUDGET_SECONDS}s${total > QUICK_BUDGET_SECONDS ? '，超了：看上面哪一步慢，不要靠多等' : ''}）`,
)
console.log('knip、文档链接、许可证、内部名、国际化、包打包留给整批合并前的 pnpm test。')
process.exitCode = failed ? 1 : 0
