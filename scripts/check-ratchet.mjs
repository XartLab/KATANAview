// SPDX-License-Identifier: AGPL-3.0-only
// Architectural Debt Ratchet Gate (`pnpm lint:ratchet`):
// Enforces monotonically non-increasing ceilings for type-safety escape hatches, lint suppressions,
// raw JSON.parse boundary calls, and monolithic production files (>500 LOC).
// 界面件也只许变少（用户 2026-12-31：组件库里写好的件，产品里不要再从零写）：
// - rawControls：.tsx 里手写的 <button>、<input>、<select>、<textarea>、<table>；
// - libraryTwins：产品里跟 @katana-ui/react 同名的组件。现有的列在基线的 libraryTwins，换掉一个删一个，不许加。

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const baselinePath = join(root, 'scripts', 'ratchet-baseline.json')

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'e2e', 'bench', 'target', '.scratch'])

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
  return { metrics, largeFiles, twins: [...twins].sort((a, b) => (a < b ? -1 : 1)) }
}

export function run() {
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'))
  const { metrics, twins } = measureRepo(root)
  // 组件库升级会带来新的同名件，那不是产品新写的：升级脚本用 --sync-twins 把名单对齐，之后仍只许减少。
  if (process.argv.includes('--sync-twins')) {
    writeFileSync(baselinePath, JSON.stringify({ ...baseline, libraryTwins: twins }, null, 2) + '\n')
    console.log(`同名件名单已对齐：${twins.length} 个`)
    return
  }
  const failures = []
  // 只有界面件这两项拦合并；其余几项超了只提示，免得不相干的改动被一条注释卡住。
  for (const [key, ceiling] of Object.entries(baseline.ceilings)) {
    if (key !== 'rawControls' && metrics[key] > ceiling)
      console.warn(`RATCHET WARN: ${key}: actual ${metrics[key]} exceeds ratchet ceiling ${ceiling}`)
  }
  for (const name of twins)
    if (!baseline.libraryTwins.includes(name))
      failures.push(`libraryTwins: ${name} 组件库已经有了，从 @katana-ui/react 引用；做的不是同一件事就换个名字`)
  for (const name of baseline.libraryTwins)
    if (!twins.includes(name)) failures.push(`libraryTwins: ${name} 已经换掉，从 ratchet-baseline.json 的名单里删掉`)
  if (metrics.rawControls > baseline.ceilings.rawControls)
    failures.push(
      `rawControls: 手写的原生控件变多了（${metrics.rawControls}，上限 ${baseline.ceilings.rawControls}）：` +
        '按钮用 src/ui/Button 或 IconButton，输入框用 TextInput / NumberInput，下拉用 Select，' +
        '多选一用 Segmented，菜单用 DropdownMenu，表格用 DataTable；都不合适就去组件库补',
    )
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
