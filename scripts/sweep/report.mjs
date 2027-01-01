// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检出报告：把一个或几个分片的结果合起来，归成根因，跟基线比，写 causes.json、report.md，有新问题或没测到就红。
// 用法：node scripts/sweep/report.mjs <结果目录…> --out <目录> --mode pr|daily|local [--known <基线目录>]
// 基线目录里是 autocheck-baseline 分支上的三份：baseline.json（只减不增）、latest.json（主线最近一次全量）、inventory.json。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  coverageCheck,
  coverageOf,
  dropFalsePositives,
  newProblems,
  ranFor,
  shrinkBaseline,
  toCauses,
  toPairs,
  unmeasured,
} from './causes.mjs'
import { buildSourceIndex } from './source-index.mjs'

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const json = (file, fallback = null) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback)
const lines = (file) =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : []

const cell = (text) => String(text).replaceAll('|', '\\|').replaceAll('\n', ' ')
const where = (c) => (c.file ? `${c.repo} \`${c.file}\`` : '认不出')
const target = (panel) => panel.split(':').at(-1)
/** 根因表：影响几个面板、什么毛病、代码在哪、怎么重现。 */
export function causeTable(causes, limit = causes.length) {
  const rows = causes
    .slice(0, limit)
    .map(
      (c) =>
        `| ${c.panels.length} | ${cell(c.rule)} | ${cell(c.sample.what)}${c.sample.text ? `：${cell(c.sample.text.slice(0, 40))}` : ''} | ${cell(c.component || c.cls || '—')} | ${where(c)} | \`pnpm sweep:panels ${target(c.sample.panel)}\`（${c.sample.size}） |`,
    )
  return ['| 面板数 | 规则 | 毛病（举一例） | 组件 | 代码 | 重现 |', '|--:|---|---|---|---|---|', ...rows].join('\n')
}

export function report({ dirs, mode, known, falsePositives, index, plan }) {
  const read = (name) => dirs.flatMap((dir) => lines(join(dir, name)))
  const [findings, metrics, inventory] = [read('findings.jsonl'), read('metrics.jsonl'), read('inventory.jsonl')]
  const runs = dirs.map((dir) => json(join(dir, 'run.json'), {}))
  // 分片跑时每片都带着整份目录：少交一片，它那些面板照样在 expected 里，会列进没测到。
  const expected = [
    ...new Set([
      ...dirs.flatMap((dir) => json(join(dir, 'items.json'), []).map(panelId)),
      ...runs.flatMap((run) => run.catalog ?? []),
    ]),
  ]
  const checks = [...new Set(runs.flatMap((run) => run.checks ?? []))]
  const { kept, stale: unmatched } = dropFalsePositives(toCauses(findings, index), falsePositives)
  const stale = unmatched.filter((entry) => ranFor(entry.key.split('|')[0], checks))
  const missing = [
    ...lostShards(runs, mode),
    ...unmeasured({ expected, inventory, findings, metrics, checks, before: known?.latest?.coverage }),
  ]
  const fresh = known ? newProblems(kept, known.baseline?.causes, mode === 'pr' ? known.latest?.causes : null) : []
  // 没测全的那次，基线分支上的三份文件都保持旧的：写回去的话，明天就没有「以前查得到」可比，检查坏了会自己变绿。
  const keep = known && missing.length > 0
  const baseline = keep
    ? known.baseline
    : shrinkBaseline(known?.baseline, kept, coverageCheck({ inventory, findings, metrics }))
  const size = (causes) => Object.values(causes ?? {}).flat().length
  const wobbly = kept.flatMap((c) => c.unsteady ?? [])
  const text = [
    `## 前端自动检查`,
    '',
    `查了 ${expected.length} 个面板${plan ? `（改动影响 ${plan.affected.length} 个${plan.affected.length > expected.length ? '，挑了能盖住改动的一组，其余由每天的全量查' : ''}）` : ''}，${findings.length} 条毛病归成 ${kept.length} 个根因。`,
    known
      ? `基线 ${size(known.baseline?.causes)} 处 → ${size(baseline.causes)} 处；新问题 ${fresh.length} 个根因。`
      : '没读到基线，只列清单，不判新旧。',
    '',
    ...(missing.length ? ['### 没测到（不算通过）', '', ...missing.map((m) => `- ${m}`), ''] : []),
    ...(keep && mode === 'daily' ? ['没测全，这次不改基线分支，只更新这张票。', ''] : []),
    ...(fresh.length ? ['### 新问题', '', causeTable(fresh), ''] : []),
    ...(fresh.length && mode === 'pr'
      ? ['主线今天刚合进来的问题也会列在这里：不像是这个 PR 带来的，先在主线上用「重现」那条命令跑一次。', '']
      : []),
    ...(wobbly.length ? [`只在一个尺寸跳动、随数据到达先后会变的 ${wobbly.length} 个面板只列不拦。`, ''] : []),
    ...(mode === 'daily' && stale.length
      ? ['### 对不上任何问题的误报登记（删掉）', '', ...stale.map((s) => `- \`${s.key}\``), '']
      : []),
    ...(mode === 'daily' || !known ? ['### 根因清单（按影响面板数排）', '', causeTable(kept, 80), ''] : []),
  ].join('\n')
  const failed = missing.length > 0 || fresh.length > 0 || (mode === 'daily' && stale.length > 0)
  const latest = keep ? known.latest : { causes: toPairs(kept), coverage: coverageOf(metrics) }
  return {
    text,
    failed,
    causes: kept,
    fresh,
    missing,
    stale,
    baseline,
    latest,
    inventory: keep ? known.inventory : inventory,
  }
}

/** 每天那次要交齐所有片；哪一片没交，写出是第几片。 */
function lostShards(runs, mode) {
  if (mode !== 'daily') return []
  const total = Math.max(0, ...runs.map((run) => run.shard?.n ?? 0))
  if (!total) return ['一片结果都没交上来']
  const here = new Set(runs.map((run) => run.shard?.i))
  return Array.from({ length: total }, (_, at) => at + 1)
    .filter((i) => !here.has(i))
    .map((i) => `第 ${i}/${total} 片：没有交上来`)
}

export const panelId = (item) => (item.tool ? `${item.kind}:${item.tool}` : item.kind)

export function readKnown(dir) {
  if (!dir || !existsSync(join(dir, 'baseline.json'))) return null
  return {
    baseline: json(join(dir, 'baseline.json')),
    latest: json(join(dir, 'latest.json')),
    inventory: json(join(dir, 'inventory.json'), []),
  }
}

export function writeReport({ dirs, out, mode, knownDir, plan }) {
  const known = readKnown(knownDir)
  // 每天那次会写回基线。没有旧基线就会把现有问题全当成认可的，修好又坏掉的也混进去，所以宁可不写。
  if (mode === 'daily' && !(known?.baseline && known.latest))
    throw new Error('读不到 autocheck-baseline 上的基线，不收紧也不写回')
  const result = report({
    dirs,
    mode,
    plan,
    known,
    falsePositives: json(join(root, 'scripts/sweep/false-positives.json'), []),
    index: buildSourceIndex(root),
  })
  mkdirSync(out, { recursive: true })
  const put = (name, value) =>
    writeFileSync(join(out, name), typeof value === 'string' ? value : `${JSON.stringify(value, null, 1)}\n`)
  put('report.md', result.text)
  put('causes.json', result.causes)
  put('baseline.json', result.baseline)
  put('latest.json', result.latest)
  put('inventory.json', result.inventory)
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const take = (name) => {
    const at = args.indexOf(name)
    return at < 0 ? undefined : args.splice(at, 2)[1]
  }
  const [out, mode, knownDir] = [
    take('--out') ?? 'test-results/panel-sweep',
    take('--mode') ?? 'local',
    take('--known'),
  ]
  const plan = json(take('--plan') ?? '', undefined)
  const result = writeReport({ dirs: args, out, mode, knownDir, plan })
  console.log(result.text)
  process.exitCode = result.failed ? 1 : 0
}
