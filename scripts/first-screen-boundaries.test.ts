// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// 首屏按需加载边界（#3659）：从 src/main.tsx 沿静态非类型导入展开（经 @katanaview/chart 的命名导出按符号映射），
// 确保已拆离的重型算法块、绘图规格、面板主体、对话框与 Markdown 解析器不再被静态引入首屏；撤回任何一处拆包都会变红。

const ROOT = resolve(import.meta.dirname, '..')
const POSIX = (value: string) => value.replace(/\\/g, '/')

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/gm, '$1')
}

const IMPORT_RE =
  /^\s*(import|export)\s+(?:(type\s+)?(\{[^}]*\}|\*\s+as\s+[A-Za-z0-9_$]+|\*|[A-Za-z0-9_$]+\s*,\s*\{[^}]*\}|[A-Za-z0-9_$]+\s*,\s*\*\s+as\s+[A-Za-z0-9_$]+|[A-Za-z0-9_$]+)\s+from\s+['"]([^'"]+)['"]|['"]([^'"]+)['"])/gm

function parseValueImports(source: string): Array<{ spec: string; names: string[] | null }> {
  const clean = stripComments(source)
  const out: Array<{ spec: string; names: string[] | null }> = []
  for (const match of clean.matchAll(IMPORT_RE)) {
    const keyword = match[1]
    if (match[2]) continue
    const clause = match[3]?.trim()
    const spec = match[4] ?? match[5]
    if (!spec) continue
    if (!clause) {
      if (keyword === 'import') out.push({ spec, names: null })
      continue
    }
    if (clause.startsWith('{') && clause.endsWith('}')) {
      const names = clause
        .slice(1, -1)
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && !part.startsWith('type '))
        .map((part) => part.split(/\s+as\s+/)[0]!.trim())
      if (names.length > 0) out.push({ spec, names })
      continue
    }
    out.push({ spec, names: null })
  }
  return out
}

function isFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile()
  } catch {
    return false
  }
}

function resolveLocal(fromFile: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null
  const base = resolve(dirname(fromFile), spec)
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    resolve(base, 'index.ts'),
    resolve(base, 'index.tsx'),
  ]) {
    if (isFile(candidate)) return candidate
  }
  return null
}

function chartBarrelMap(): Map<string, string> {
  const indexFile = resolve(ROOT, 'packages/chart/src/index.ts')
  const source = stripComments(readFileSync(indexFile, 'utf8'))
  const map = new Map<string, string>()
  for (const match of source.matchAll(IMPORT_RE)) {
    if (match[1] !== 'export' || match[2]) continue
    const clause = match[3]?.trim()
    const spec = match[4]
    if (!clause || !spec || !clause.startsWith('{') || !clause.endsWith('}')) continue
    const target = resolveLocal(indexFile, spec)
    if (!target) continue
    for (const raw of clause.slice(1, -1).split(',')) {
      const item = raw.trim()
      if (!item || item.startsWith('type ')) continue
      const parts = item.split(/\s+as\s+/)
      map.set((parts[1] ?? parts[0]!).trim(), target)
    }
  }
  return map
}

function reachableFromMain(): { files: Set<string>; externals: Set<string> } {
  const chartMap = chartBarrelMap()
  const entry = resolve(ROOT, 'src/main.tsx')
  const seen = new Set<string>([entry])
  const externals = new Set<string>()
  const queue = [entry]
  while (queue.length > 0) {
    const current = queue.pop()!
    const source = readFileSync(current, 'utf8')
    for (const { spec, names } of parseValueImports(source)) {
      const targets: string[] = []
      if (spec === '@katanaview/chart' && names) {
        for (const name of names) {
          const hit = chartMap.get(name)
          if (hit) targets.push(hit)
        }
      } else if (spec === '@katanaview/chart/studies') {
        targets.push(resolve(ROOT, 'packages/chart/src/studies/index.ts'))
      } else if (spec.startsWith('.')) {
        const local = resolveLocal(current, spec)
        if (local) targets.push(local)
      } else if (!spec.startsWith('@katanaview/')) {
        externals.add(spec)
      }
      for (const target of targets) {
        if (seen.has(target)) continue
        seen.add(target)
        queue.push(target)
      }
    }
  }
  return {
    files: new Set([...seen].map((filePath) => POSIX(relative(ROOT, filePath)))),
    externals,
  }
}

describe('首屏静态依赖边界（#3659）', () => {
  const { files: reachable, externals } = reachableFromMain()

  it('预算配置已移除暂时上限 ratchetGzipBytes，直接守住 1.90 MB 目标', () => {
    const budget = JSON.parse(readFileSync(resolve(ROOT, 'scripts/first-screen-budget.json'), 'utf8')) as {
      maxGzipBytes: number
      ratchetGzipBytes?: number
    }
    expect(budget.maxGzipBytes).toBeLessThanOrEqual(1_900_000)
    expect(budget.ratchetGzipBytes).toBeUndefined()
  })

  it.each([
    'packages/chart/src/studies/pine/standard-modules.ts',
    'packages/chart/src/studies/pine/pattern-modules.ts',
    'packages/chart/src/studies/pine/community-modules.ts',
    'packages/chart/src/studies/pine/vendor/standard/supertrend.ts',
    'packages/chart/src/studies/pine/vendor/candlestick-port/adapter.ts',
    'packages/chart/src/drawings/specs.ts',
    'src/panels/chart/alerts/watch-lines.ts',
    'src/panels/heatmap/HeatmapBody.tsx',
    'src/panels/script-screener/ScriptScreenerBody.tsx',
    'src/panels/book-delta/BookDeltaBody.tsx',
    'src/panels/ledger-tables/CloseDialog.tsx',
    'src/panels/ledger-tables/PendingDialog.tsx',
    'src/shell/agents/PendingQueueDialog.tsx',
    'src/panels/journal/ExportDialog.tsx',
    'src/panels/logs/LogsSettingsDialog.tsx',
    'src/panels/orders/OrderReportDialog.tsx',
    'src/panels/rebalance/EditTargetDialog.tsx',
    'src/panels/rebalance/NewTargetDialog.tsx',
    'src/panels/screener/ConditionDialog.tsx',
    'src/panels/screener/ScreenNameDialog.tsx',
    'src/panels/trades/ExportCsvDialog.tsx',
    'src/ui/Markdown.tsx',
    'src/ui/koi-pond/KoiPond.tsx',
  ])('首屏入口 src/main.tsx 不静态引入 %s', (forbidden) => {
    expect(reachable.has(forbidden)).toBe(false)
  })

  it.each(['markdown-it', 'github-slugger', 'oakscriptjs/script'])(
    '首屏入口 src/main.tsx 不静态引入重型第三方包 %s',
    (pkg) => {
      expect(externals.has(pkg)).toBe(false)
    },
  )
})
