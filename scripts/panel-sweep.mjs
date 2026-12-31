// SPDX-License-Identifier: AGPL-3.0-only
// pnpm sweep:panels [选项] [面板…]：把面板在三种大小下打开，列出能自动认的毛病（字被切、字压字、控件出界、点了没反应、
// 键盘遍历、控件名称与角色、骨架对齐与延迟布局跳动、动画中途反向、交互样式重算开销、大段说明、坏值、对比度、打开后自己跳动），再喂超长、一行、空的数据各看一遍。不给面板名就查全部，约 15 分钟。
// 面板名是目录里的种类，内置工具写工具编号，例：orderTicket cn-auction。
// 可选参数：--checks <列表>（逗号分隔，如 keyboard-walk,a11y-tree,skeleton-match,delayed-layout-shift,interrupt,style-cost）、--out <目录>、--sizes <宽x高,...>、--no-shots、--skip-worst。
// 结果在 test-results/panel-sweep/（或 --out）：findings.jsonl 一行一条，metrics.jsonl 记检查覆盖与未测到统计，*.png 是截图。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const DEFAULT_SWEEP_OUT = 'test-results/panel-sweep'
const SWEEP_DATA_FILES = ['items.json', 'findings.jsonl', 'metrics.jsonl']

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

function main(args) {
  const wanted = []
  let outDir = DEFAULT_SWEEP_OUT
  let checks = process.env.SWEEP_CHECKS ?? ''
  let sizes = process.env.SWEEP_SIZES ?? ''
  let noShots = false
  let skipWorst = process.env.SWEEP_SKIP_WORST === '1'

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === '--checks' && args[i + 1]) {
      checks = args[++i]
    } else if (arg === '--out' && args[i + 1]) {
      outDir = args[++i]
    } else if (arg === '--sizes' && args[i + 1]) {
      sizes = args[++i]
    } else if (arg === '--no-shots') {
      noShots = true
    } else if (arg === '--skip-worst') {
      skipWorst = true
    } else {
      wanted.push(arg)
    }
  }

  const dir = prepareSweepOutputDir(outDir)
  const [items, out, metricsFile] = [join(dir, 'items.json'), join(dir, 'findings.jsonl'), join(dir, 'metrics.jsonl')]
  const run = (cmdArgs, env) => {
    const { status } = spawnSync('pnpm', ['exec', ...cmdArgs], {
      stdio: 'inherit',
      shell: true,
      env: { ...process.env, SWEEP_ITEMS: items, ...env },
    })
    if (status !== 0) process.exit(status ?? 1)
  }
  run(['vp', 'test', 'run', 'src/panels/catalog-list.test.ts'])
  const all = JSON.parse(readFileSync(items, 'utf8'))
  const picked = wanted.length ? all.filter((item) => wanted.includes(item.tool ?? item.kind)) : all
  const unknown = wanted.filter((name) => !all.some((item) => (item.tool ?? item.kind) === name))
  if (unknown.length) throw new Error(`目录里没有：${unknown.join('、')}`)
  writeFileSync(items, JSON.stringify(picked))
  const axe = process.env.SWEEP_AXE ?? ''
  if (!axe) console.log('没给 SWEEP_AXE（axe-core 的 axe.min.js 路径），不查对比度和读屏那几条')
  run(['playwright', 'test', '-c', 'playwright.sweep.config.ts', `--workers=${process.env.SWEEP_WORKERS ?? 6}`], {
    SWEEP_OUT: out,
    SWEEP_METRICS: metricsFile,
    SWEEP_CHECKS: checks,
    SWEEP_SIZES: sizes,
    SWEEP_SKIP_WORST: skipWorst ? '1' : '',
    SWEEP_AXE: axe,
    SWEEP_SHOTS: noShots ? '' : dir,
    E2E_GROUP: 'panel',
  })
  const found = existsSync(out)
    ? readFileSync(out, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : []
  const count = Map.groupBy(found, (f) => f.rule)
  for (const [rule, list] of [...count].sort((a, b) => b[1].length - a[1].length))
    console.log(`${String(list.length).padStart(5)}  ${rule}  ${new Set(list.map((f) => f.panel)).size} 个面板`)

  const metrics = existsSync(metricsFile)
    ? readFileSync(metricsFile, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : []
  if (metrics.length > 0) {
    console.log('--- 检查覆盖统计（没测到的不计通过）---')
    const byCheck = Map.groupBy(metrics, (m) => m.check)
    for (const [check, list] of [...byCheck].sort((a, b) => a[0].localeCompare(b[0]))) {
      const ok = list.filter((m) => m.status === 'ok').length
      const failed = list.filter((m) => m.status === 'failed').length
      const unmeasured = list.filter((m) => m.status === 'not-measured' || (m.notMeasuredCount ?? 0) > 0).length
      const totalChecked = list.reduce((sum, m) => sum + (m.checked ?? 0), 0)
      const totalUnmeasured = list.reduce((sum, m) => sum + (m.notMeasuredCount ?? 0), 0)
      console.log(
        `  ${check}: checked=${totalChecked}, ok=${ok}, failed=${failed}, not-measured=${unmeasured} (unmeasuredItems=${totalUnmeasured})`,
      )
    }
  }

  if (wanted.length)
    for (const f of found)
      console.log(`${f.panel} | ${f.rule} | ${f.sizes.join(' ')} | ${f.what} | ${f.where} | ${f.text}`)
  console.log(`${picked.length} 个面板，${found.length} 条，${out}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
}
