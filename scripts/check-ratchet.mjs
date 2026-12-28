// SPDX-License-Identifier: AGPL-3.0-only
// Architectural Debt Ratchet Gate (`pnpm lint:ratchet`):
// Enforces monotonically non-increasing ceilings for type-safety escape hatches, lint suppressions,
// raw JSON.parse boundary calls, and monolithic production files (>500 LOC).

import { readFileSync, readdirSync, statSync } from 'node:fs'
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
  }
  const largeFiles = []
  for (const file of files) {
    const txt = readFileSync(file, 'utf8')
    const loc = txt.split('\n').length
    if (loc >= 500) {
      metrics.filesOver500Loc += 1
      largeFiles.push({ path: relative(repoRoot, file), loc })
    }
    metrics.explicitAny += (txt.match(/(?::\s*any\b|\bas\s+any\b|<any>)/g) ?? []).length
    metrics.asUnknownAs += (txt.match(/\bas\s+unknown\s+as\b/g) ?? []).length
    metrics.lintDisable += (txt.match(/(?:oxlint|eslint)-disable/g) ?? []).length
    metrics.rawJsonParse += (txt.match(/\bJSON\.parse\b/g) ?? []).length
    metrics.tsIgnoreOrNoCheck += (txt.match(/@ts-ignore|@ts-nocheck/g) ?? []).length
  }
  return { metrics, largeFiles }
}

export function run() {
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'))
  const { metrics } = measureRepo(root)
  const failures = []
  for (const [key, ceiling] of Object.entries(baseline.ceilings)) {
    const actual = metrics[key]
    if (actual > ceiling) {
      failures.push(`${key}: actual ${actual} exceeds ratchet ceiling ${ceiling}`)
    }
  }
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
