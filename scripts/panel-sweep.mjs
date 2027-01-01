// SPDX-License-Identifier: AGPL-3.0-only
// pnpm sweep:panels [选项] [面板…]：前端自动检查。把面板在三种大小下打开，再喂超长、一行、空的数据，量出能自动认的毛病，
// 归成根因，跟基线比：有新问题、白屏或没测到就红。不给面板名就查全部。面板名是目录里的种类，内置工具写工具编号，例：orderTicket cn-auction。
// 选项：--changed [提交]（只查跟它比改动影响到的面板，默认主线）、--shard i/n、--checks <列表>、--sizes <宽x高,...>、
//       --out <目录>、--known <基线目录>（默认从 autocheck-baseline 分支取）、--no-shots、--skip-worst、--no-report（只出原始结果，合并时再判）。
// 结果在 test-results/panel-sweep/（或 --out）：report.md 是结论，causes.json 是根因，findings.jsonl 一行一条毛病，
// metrics.jsonl 记每条检查查了几个，inventory.jsonl 记每个面板里有哪些组件，*.png 是截图。
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { pickPanels, touched } from './sweep/affected.mjs'
import { panelId, readKnown, writeReport } from './sweep/report.mjs'
import { buildSourceIndex } from './sweep/source-index.mjs'

export const DEFAULT_SWEEP_OUT = 'test-results/panel-sweep'
const SWEEP_DATA_FILES = ['items.json', 'findings.jsonl', 'metrics.jsonl', 'inventory.jsonl', 'run.json', 'plan.json']

/** 只清理本工具上次写出的结果文件，绝不递归清空用户通过 --out 指定的已有目录。 */
export function prepareSweepOutputDir(outDir, defaultOutDir = DEFAULT_SWEEP_OUT) {
  const dir = resolve(outDir)
  mkdirSync(dir, { recursive: true })
  for (const name of SWEEP_DATA_FILES) {
    rmSync(join(dir, name), { force: true })
  }
  if (dir === resolve(defaultOutDir)) {
    for (const entry of readdirSync(dir)) {
      if (entry.endsWith('.png')) rmSync(join(dir, entry), { force: true })
    }
  }
  return dir
}

/**
 * 默认跑的检查。没进来的五项写 --checks 单独跑，依据是 2027-01-01 本机全量（161 个面板）：
 * - interrupt（动画中途反向）：一个面板超过 4 分钟，试的 6 个面板每个都报，没核出一个真问题；
 * - skeleton-match：报的 22 处都是拿居中的加载圈跟表格比，产品里没有它要查的骨架；
 * - style-cost：报的是总共几毫秒里的占比，量级小到不影响操作。
 * - delayed-layout-shift（服务延迟 500ms 再看跳动）：26 个面板里 25 个 layout-shift 已经报了，同一个提交两次还有 5 个对不上；
 * - reconnect（服务断开再连）：CI 全量两次，一处都没查出来，每个面板多花约 10 秒。
 */
export const DEFAULT_CHECKS = [
  'measure',
  'axe',
  'layout-shift',
  'themes',
  'keyboard-walk',
  'a11y-tree',
  'dead-buttons',
  'slow',
]
const EXTRA_CHECKS = [
  'interrupt',
  'skeleton-match',
  'style-cost',
  'delayed-layout-shift',
  'reconnect',
  'visual-quality',
]
const BASELINE_BRANCH = 'autocheck-baseline'
// PR 上最多查几个面板。实测用时见 docs/contributing/testing.md「前端自动检查」。
const CHANGED_BUDGET = 24

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })

/** 主线仓库的远端名：各个工作副本起的名字不一样，按地址认。 */
function upstream() {
  const line = git('remote', '-v')
    .stdout.split('\n')
    .find((row) => /github\.com[/:]XartLab\/KATANAview(\.git)?\s/i.test(row))
  return line?.split('\t')[0] ?? 'origin'
}

/** 从基线分支取三份文件放到结果目录；取不到返回空。 */
function fetchKnown(dir) {
  if (git('fetch', '--quiet', '--depth=1', upstream(), BASELINE_BRANCH).status !== 0) return null
  mkdirSync(dir, { recursive: true })
  for (const name of ['baseline.json', 'latest.json', 'inventory.json']) {
    const { status, stdout } = git('show', `FETCH_HEAD:${name}`)
    if (status !== 0) return null
    writeFileSync(join(dir, name), stdout)
  }
  return dir
}

/** 改动了哪些文件，以及文件改之前的内容。 */
function changesSince(base) {
  const from = base ?? `${upstream()}/main`
  // 反复合入主线的分支有几个共同起点，git diff --merge-base 会直接报错；取 merge-base 给的第一个。
  const start = git('merge-base', from, 'HEAD')
  const { status, stdout, stderr } = start.status === 0 ? git('diff', '--name-only', start.stdout.trim()) : start
  if (status !== 0) throw new Error(`跟 ${from} 比不出改动：${stderr.trim()}`)
  const at = start.stdout.trim()
  return { files: stdout.split('\n').filter(Boolean), before: (file) => git('show', `${at}:${file}`).stdout }
}

export function parseArgs(args) {
  const options = {
    wanted: [],
    out: DEFAULT_SWEEP_OUT,
    checks: DEFAULT_CHECKS,
    sizes: '',
    shots: true,
    worst: true,
    report: true,
    workspace: false,
  }
  const rest = [...args]
  const value = (name) => {
    if (!rest.length || rest[0].startsWith('--')) throw new Error(`${name} 后面要给值`)
    return rest.shift()
  }
  while (rest.length) {
    const arg = rest.shift()
    if (arg === '--checks') {
      options.checks = value(arg)
        .split(',')
        .map((name) => name.trim())
      // 写错名字的那项不会跑，报告上也看不出来，所以直接拦下。
      const all = [...DEFAULT_CHECKS, ...EXTRA_CHECKS]
      const unknown = options.checks.filter((name) => !all.includes(name))
      if (unknown.length) throw new Error(`没有这项检查：${unknown.join('、')}。有的是：${all.join('、')}`)
    } else if (arg === '--out') options.out = value(arg)
    else if (arg === '--sizes') options.sizes = value(arg)
    else if (arg === '--known') options.known = value(arg)
    else if (arg === '--shard') {
      const [, i, n] = /^(\d+)\/(\d+)$/.exec(value(arg)) ?? []
      if (!(i >= 1 && +i <= +n)) throw new Error('--shard 写成 1/4 这样')
      options.shard = { i: Number(i), n: Number(n) }
    } else if (arg === '--changed') {
      options.changed = true
      if (rest.length && /^HEAD|^[0-9a-f]{7,40}$|\//.test(rest[0])) options.base = rest.shift()
    } else if (arg === '--no-shots') options.shots = false
    else if (arg === '--skip-worst') options.worst = false
    else if (arg === '--no-report') options.report = false
    else if (arg === '--workspace') options.workspace = true
    else if (arg.startsWith('--')) throw new Error(`不认识的选项 ${arg}`)
    else options.wanted.push(arg)
  }
  return options
}

function main(args) {
  const options = parseArgs(args)
  const dir = prepareSweepOutputDir(options.out)
  const file = (name) => join(dir, name)
  const run = (cmdArgs, env) =>
    spawnSync('pnpm', ['exec', ...cmdArgs], {
      stdio: 'inherit',
      shell: true,
      env: { ...process.env, SWEEP_ITEMS: file('items.json'), ...env },
    }).status ?? 1
  if (options.workspace) {
    const wsArgs = [
      '--no-warnings',
      '--experimental-strip-types',
      join(root, 'scripts/sweep/workspace-visual-quality.mjs'),
      '--out',
      dir,
    ]
    if (options.sizes) wsArgs.push('--sizes', options.sizes)
    if (options.known) wsArgs.push('--known', options.known)
    if (!options.report) wsArgs.push('--no-report')
    if (options.checks?.length) wsArgs.push('--checks', options.checks.join(','))
    const status =
      spawnSync(process.execPath, wsArgs, {
        cwd: root,
        stdio: 'inherit',
      }).status ?? 1
    process.exit(status)
  }
  if (run(['vp', 'test', 'run', 'src/panels/catalog-list.test.ts']) !== 0) process.exit(1)

  const all = JSON.parse(readFileSync(file('items.json'), 'utf8'))
  const { wanted, shard } = options
  const unknown = wanted.filter((name) => !all.some((item) => (item.tool ?? item.kind) === name))
  if (unknown.length) throw new Error(`目录里没有：${unknown.join('、')}`)
  let picked = wanted.length ? all.filter((item) => wanted.includes(item.tool ?? item.kind)) : all
  const knownDir = options.known ?? fetchKnown(file('known'))
  let plan
  if (options.changed) {
    const known = readKnown(knownDir)
    if (!known) throw new Error(`取不到 ${BASELINE_BRANCH} 分支上的基线，算不出改动影响哪些面板`)
    const ids = new Set(all.map(panelId))
    const old = known.inventory.filter((row) => ids.has(row.panel))
    const { files, before } = changesSince(options.base)
    plan = pickPanels(touched(files, buildSourceIndex(root), old, before), old, CHANGED_BUDGET)
    // 主线上还没有的新面板一定查。
    const added = [...ids].filter((id) => !old.some((row) => row.panel === id))
    plan.affected.push(...added)
    plan.picked.push(...added)
    writeFileSync(file('plan.json'), JSON.stringify(plan))
    picked = all.filter((item) => plan.picked.includes(panelId(item)))
    console.log(`改动影响 ${plan.affected.length} 个面板，这次查 ${picked.length} 个：${plan.picked.join('、')}`)
  }
  if (shard) picked = picked.filter((_, at) => at % shard.n === shard.i - 1)
  writeFileSync(file('items.json'), JSON.stringify(picked))
  // 没拆开的几项在 metrics 里各有自己的名字，按那个名字核对有没有查到东西。
  const names = options.checks.flatMap((name) =>
    name === 'a11y-tree' ? ['a11y-accessible-name', 'a11y-role-match'] : [name],
  )
  const worst = options.worst && options.checks.includes('measure') ? ['worst-long', 'worst-one', 'worst-empty'] : []
  writeFileSync(
    file('run.json'),
    JSON.stringify({ checks: [...names, ...worst], ...(shard && { shard, catalog: all.map(panelId) }) }),
  )
  if (picked.length === 0) {
    console.log('改动没有影响到任何面板，不用查')
    return
  }

  const status = run(
    ['playwright', 'test', '-c', 'playwright.sweep.config.ts', `--workers=${process.env.SWEEP_WORKERS ?? 6}`],
    {
      SWEEP_OUT: file('findings.jsonl'),
      SWEEP_METRICS: file('metrics.jsonl'),
      SWEEP_INVENTORY: file('inventory.jsonl'),
      SWEEP_CHECKS: options.checks.join(','),
      SWEEP_SIZES: options.sizes,
      SWEEP_SKIP_WORST: options.worst ? '' : '1',
      SWEEP_AXE: createRequire(import.meta.url).resolve('axe-core/axe.min.js'),
      SWEEP_SHOTS: options.shots ? dir : '',
      E2E_GROUP: 'panel',
    },
  )
  if (!options.report) process.exit(status)
  const result = writeReport({ dirs: [dir], out: dir, mode: options.changed ? 'pr' : 'local', knownDir, plan })
  console.log(result.text)
  process.exit(status || (result.failed ? 1 : 0))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
}
