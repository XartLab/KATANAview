// SPDX-License-Identifier: AGPL-3.0-only
// Architectural Debt Ratchet Gate (`pnpm lint:ratchet`, #3737 E4 / #3783 S1):
// Enforces monotonically non-increasing ceilings for type-safety escape hatches, lint suppressions,
// raw JSON.parse boundary calls, monolithic production files (>500 LOC), and handwritten UI controls.
// 所有指标超上限一律阻断报红，只许降不许升；低于上限时仅提示运行 --tighten 收紧基线：
// - rawControls：.tsx 里手写的 <button>、<input>、<select>、<textarea>、<table>；
// - libraryTwins：产品里跟 @katana-ui/react 同名的组件。现有的列在基线的 libraryTwins，换掉一个删一个，不许加。

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const defaultBaselinePath = join(root, 'scripts', 'ratchet-baseline.json')

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'e2e', 'bench', 'target', '.scratch'])

const CEILING_FIX = {
  explicitAny: '[FIX] 用具体类型、泛型或 unknown 配合运行时校验替换 any。',
  asUnknownAs: '[FIX] 用类型守卫、判别联合或边界解析替代 `as unknown as` 双重断言。',
  lintDisable: '[FIX] 修复根因问题，不要新增 `oxlint-disable` / `eslint-disable` 豁免注释。',
  rawJsonParse: '[FIX] 在边界使用带校验的解析封装，避免新增裸 `JSON.parse`。',
  filesOver500Loc: '[FIX] 拆分达到或超过 500 行的生产文件，把纯模型或子视图抽到独立模块。',
  tsIgnoreOrNoCheck: '[FIX] 移除 `@ts-ignore` / `@ts-nocheck` 并修复对应类型错误。',
  rawControls:
    '[FIX] 按钮用 src/ui/Button 或 IconButton，输入框用 TextInput / NumberInput，下拉用 Select，' +
    '多选一用 Segmented，菜单用 DropdownMenu，表格用 DataTable；都不合适就去组件库补。',
}

function walkProdTs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      walkProdTs(full, out)
      continue
    }
    const ext = extname(entry)
    if (ext !== '.ts' && ext !== '.tsx') continue
    if (
      entry.endsWith('.test.ts') ||
      entry.endsWith('.test.tsx') ||
      entry.endsWith('.spec.ts') ||
      entry.endsWith('.d.ts')
    ) {
      continue
    }
    out.push(full)
  }
  return out
}

const RAW_CONTROL = /<(?:button|input|select|textarea|table)(?=[\s>])/g
const COMPONENT = /^(?:export )?(?:default )?function ([A-Z][A-Za-z0-9]*)/gm

/** 组件库公开的组件名：各出口的类型声明里首字母大写的函数与常量。 */
export function libraryComponents(repoRoot = root) {
  const dir = join(repoRoot, 'node_modules', '@katana-ui', 'react', 'lib')
  const names = new Set()
  for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.d.ts')) continue
    const text = readFileSync(join(dir, file), 'utf8')
    for (const [, name] of text.matchAll(/^export declare (?:function|const) ([A-Z][a-z][A-Za-z0-9]*)/gm))
      names.add(name)
  }
  return names
}

/** 去掉注释：注释里提到 <button> 不算。 */
const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

export const countRawControls = (text) => (withoutComments(text).match(RAW_CONTROL) ?? []).length
export const findTwins = (text, library) =>
  [...withoutComments(text).matchAll(COMPONENT)].map((match) => match[1]).filter((name) => library.has(name))

/** 单调收紧基线：把所有低于上限的指标自动压到实际值，并移除已清掉的同名件，绝不抬高上限。 */
export function tightenBaseline(baseline, metrics, twins, measuredOn = baseline.measuredOn) {
  const nextCeilings = {}
  const tightened = []
  for (const [key, ceiling] of Object.entries(baseline.ceilings)) {
    const actual = metrics[key]
    if (typeof actual === 'number' && actual < ceiling) {
      nextCeilings[key] = actual
      tightened.push({ key, from: ceiling, to: actual })
    } else {
      nextCeilings[key] = ceiling
    }
  }
  const activeTwins = new Set(twins)
  const nextTwins = baseline.libraryTwins
    .filter((name) => activeTwins.has(name))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const removedTwins = baseline.libraryTwins.filter((name) => !activeTwins.has(name))
  return {
    baseline: {
      ...baseline,
      measuredOn,
      ceilings: nextCeilings,
      libraryTwins: nextTwins,
    },
    tightened,
    removedTwins,
  }
}

/** 评估当前指标与基线的偏差，返回阻断失败与提示警告（每条均带 [FIX] 修复指引）。 */
export function evaluateRatchet(baseline, metrics, twins) {
  const failures = []
  const warnings = []

  // 所有棘轮上限超限一律阻断报红；低于上限只提示不阻断，避免两个并行 PR 各自降债合并到主线后相互卡红。
  for (const [key, ceiling] of Object.entries(baseline.ceilings)) {
    const actual = metrics[key]
    if (typeof actual !== 'number') continue
    if (actual > ceiling) {
      const fix = CEILING_FIX[key] ?? '[FIX] 回退新增的架构债或拆分改动，使其不高于锁定上限。'
      if (key === 'rawControls') {
        failures.push(`rawControls: 手写的原生控件变多了（${actual}，上限 ${ceiling}）。${fix}`)
      } else {
        failures.push(`${key}: actual ${actual} exceeds ratchet ceiling ${ceiling} (${fix})`)
      }
    } else if (actual < ceiling) {
      if (key === 'rawControls') {
        warnings.push(
          `RATCHET WARN: rawControls: 实际值（${actual}）已低于锁定上限（${ceiling}），可收紧基线以防回退。` +
            '[FIX] 运行 node scripts/check-ratchet.mjs --tighten',
        )
      } else {
        warnings.push(
          `RATCHET WARN: ${key}: actual ${actual} is below ceiling ${ceiling} ([FIX] 运行 node scripts/check-ratchet.mjs --tighten 收紧上限)`,
        )
      }
    }
  }

  for (const name of twins) {
    if (!baseline.libraryTwins.includes(name)) {
      failures.push(
        `libraryTwins: ${name} 组件库已经有了，从 @katana-ui/react 引用；做的不是同一件事就换个名字。[FIX] 改用 @katana-ui/react 导出或重命名应用专用组件，避免与组件库重名。`,
      )
    }
  }

  for (const name of baseline.libraryTwins) {
    if (!twins.includes(name)) {
      failures.push(
        `libraryTwins: ${name} 已经换掉，请从 ratchet-baseline.json 的名单里删掉。[FIX] 运行 node scripts/check-ratchet.mjs --tighten`,
      )
    }
  }

  return { failures, warnings }
}

export function measureRepo(repoRoot = root) {
  const files = []
  for (const sub of ['src', 'packages']) {
    const target = join(repoRoot, sub)
    try {
      if (statSync(target).isDirectory()) walkProdTs(target, files)
    } catch {
      // Optional directory absent
    }
  }
  const metrics = {
    scannedFiles: files.length,
    explicitAny: 0,
    asUnknownAs: 0,
    lintDisable: 0,
    rawJsonParse: 0,
    filesOver500Loc: 0,
    tsIgnoreOrNoCheck: 0,
    rawControls: 0,
  }
  const largeFiles = []
  const library = libraryComponents(repoRoot)
  const twins = new Set()
  for (const file of files) {
    const txt = readFileSync(file, 'utf8')
    const loc = txt.split('\n').length
    if (loc >= 500) {
      metrics.filesOver500Loc += 1
      largeFiles.push({ path: relative(repoRoot, file), loc })
    }
    if (file.endsWith('.tsx')) {
      metrics.rawControls += countRawControls(txt)
      for (const name of findTwins(txt, library)) twins.add(name)
    }
    metrics.explicitAny += (txt.match(/(?::\s*any\b|\bas\s+any\b|<any>)/g) ?? []).length
    metrics.asUnknownAs += (txt.match(/\bas\s+unknown\s+as\b/g) ?? []).length
    metrics.lintDisable += (txt.match(/(?:oxlint|eslint)-disable/g) ?? []).length
    metrics.rawJsonParse += (txt.match(/\bJSON\.parse\b/g) ?? []).length
    metrics.tsIgnoreOrNoCheck += (txt.match(/@ts-ignore|@ts-nocheck/g) ?? []).length
  }
  return { metrics, largeFiles, twins: [...twins].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) }
}

function resolveBaselinePath(argv) {
  const flag = argv.find((arg) => arg.startsWith('--baseline='))
  return flag ? resolve(flag.slice('--baseline='.length)) : defaultBaselinePath
}

export function run(argv = process.argv.slice(2)) {
  const baselinePath = resolveBaselinePath(argv)
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'))
  const { metrics, twins } = measureRepo(root)
  // 组件库升级会带来新的同名件，那不是产品新写的：升级脚本用 --sync-twins 把名单对齐，之后仍只许减少。
  if (argv.includes('--sync-twins')) {
    writeFileSync(baselinePath, `${JSON.stringify({ ...baseline, libraryTwins: twins }, null, 2)}\n`)
    console.log(`同名件名单已对齐：${twins.length} 个`)
    return
  }
  if (argv.includes('--tighten')) {
    const today = new Date().toISOString().slice(0, 10)
    const { baseline: next, tightened, removedTwins } = tightenBaseline(baseline, metrics, twins, today)
    writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`)
    console.log(
      `棘轮基线已收紧：下调上限 ${tightened.length} 项（${tightened.map((t) => `${t.key}:${t.from}->${t.to}`).join(', ') || '无'}），移除同名件 ${removedTwins.length} 个`,
    )
    return
  }

  const { failures, warnings } = evaluateRatchet(baseline, metrics, twins)
  for (const warn of warnings) console.warn(warn)
  console.log('Ratchet metrics:', JSON.stringify(metrics))
  if (failures.length > 0) {
    for (const msg of failures) console.error('RATCHET FAIL:', msg)
    process.exitCode = 1
    return
  }
  console.log('Ratchet check PASS: all metrics at or below locked ceilings.')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run()
}
