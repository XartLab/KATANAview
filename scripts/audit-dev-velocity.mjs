// SPDX-License-Identifier: AGPL-3.0-only
// Static dev-velocity auditor for KATANAview:
//   1. Computes static import-graph blast radius (how many test files each production module
//      transitively reaches) against QUICK_TEST_FILE_BUDGET (80) in scripts/quick-related.mjs.
//   2. Classifies packages/service/**/*.test.ts by static isolation hazards so zero-hazard tests
//      can be audited and migrated from Vitest's ISOLATED project into shared workers safely.
// Usage:
//   node scripts/audit-dev-velocity.mjs [--json] [--top=20]
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const QUICK_TEST_FILE_BUDGET = 80

const IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?[^;'"]*?\bfrom\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g

const ISOLATION_HAZARDS = [
  { id: 'vi.mock', pattern: /\bvi\.mock\s*\(/ },
  { id: 'vi.stub', pattern: /\bvi\.(?:stubEnv|stubGlobal|spyOn)\s*\(/ },
  { id: 'fake-timers', pattern: /\bvi\.useFakeTimers\s*\(/ },
  { id: 'network-port', pattern: /\b(?:createServer|\.listen\s*\(|node:http|node:net|WebSocketServer)\b/ },
  { id: 'child-process', pattern: /\b(?:node:child_process|spawnSync|execFileSync|spawn\(|execFile\()\b/ },
  { id: 'fs-sqlite-tmp', pattern: /\b(?:node:sqlite|DatabaseSync|mkdtempSync|tmpdir)\b/ },
  { id: 'process-env', pattern: /\bprocess\.env\b/ },
]

function walkCode(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'target') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkCode(full, out)
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(full)
  }
  return out
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

export function classifyIsolationHazards(sourceText) {
  const cleaned = stripComments(sourceText)
  return ISOLATION_HAZARDS.filter((h) => h.pattern.test(cleaned)).map((h) => h.id)
}

function resolveImport(root, fromRel, spec, pkgMap) {
  if (spec.startsWith('.')) {
    const base = join(root, dirname(fromRel), spec.split('?')[0])
    for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
      if (/\.tsx?$/.test(cand) && existsSync(cand)) return relative(root, cand).replaceAll('\\', '/')
    }
    return null
  }
  const direct = pkgMap.get(spec)
  if (direct) return direct
  for (const [prefix, dir] of pkgMap.entries()) {
    if (!prefix.endsWith('/')) continue
    if (spec.startsWith(prefix)) {
      const sub = spec.slice(prefix.length)
      const base = join(root, dir, sub)
      for (const cand of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
        if (existsSync(cand)) return relative(root, cand).replaceAll('\\', '/')
      }
    }
  }
  return null
}

function buildPackageMap(root) {
  const map = new Map()
  const pkgRoot = join(root, 'packages')
  if (!existsSync(pkgRoot)) return map
  for (const entry of readdirSync(pkgRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const pj = join(pkgRoot, entry.name, 'package.json')
    if (!existsSync(pj)) continue
    const meta = JSON.parse(readFileSync(pj, 'utf8'))
    const name = meta.name
    if (!name) continue
    const exp = meta.exports
    if (typeof exp === 'string') {
      const resolved = join('packages', entry.name, exp.replace(/^\.\//, '')).replaceAll('\\', '/')
      if (existsSync(join(root, resolved))) map.set(name, resolved)
    } else if (exp && typeof exp === 'object') {
      for (const [sub, target] of Object.entries(exp)) {
        if (typeof target !== 'string') continue
        if (sub.includes('*')) {
          const pre = `${name}/${sub.replace(/^\.\//, '').split('*')[0]}`
          const dir = join('packages', entry.name, target.replace(/^\.\//, '').split('*')[0]).replaceAll('\\', '/')
          map.set(pre, dir)
        } else {
          const key = sub === '.' ? name : `${name}/${sub.replace(/^\.\//, '')}`
          const resolved = join('packages', entry.name, target.replace(/^\.\//, '')).replaceAll('\\', '/')
          if (existsSync(join(root, resolved))) map.set(key, resolved)
        }
      }
    }
  }
  return map
}

export function computeBlastRadius(edges, testFiles) {
  const reverse = new Map()
  for (const [from, targets] of edges.entries()) {
    for (const to of targets) {
      let list = reverse.get(to)
      if (!list) {
        list = []
        reverse.set(to, list)
      }
      list.push(from)
    }
  }
  const results = []
  for (const node of edges.keys()) {
    if (testFiles.has(node)) continue
    const visited = new Set([node])
    const queue = [node]
    let reachedTests = 0
    while (queue.length > 0) {
      const cur = queue.pop()
      for (const parent of reverse.get(cur) ?? []) {
        if (visited.has(parent)) continue
        visited.add(parent)
        if (testFiles.has(parent)) reachedTests += 1
        queue.push(parent)
      }
    }
    const directImporters = (reverse.get(node) ?? []).length
    results.push({ file: node, directImporters, reachedTests })
  }
  results.sort(
    (a, b) => b.reachedTests - a.reachedTests || b.directImporters - a.directImporters || a.file.localeCompare(b.file),
  )
  return results
}

export function auditRepo(root = REPO, top = 20) {
  const files = [...walkCode(join(root, 'src')), ...walkCode(join(root, 'packages'))]
  const pkgMap = buildPackageMap(root)
  const edges = new Map()
  const testFiles = new Set()

  for (const abs of files) {
    const rel = relative(root, abs).replaceAll('\\', '/')
    if (/\.test\.tsx?$/.test(rel)) testFiles.add(rel)
    const text = stripComments(readFileSync(abs, 'utf8'))
    const deps = []
    for (const m of text.matchAll(IMPORT_RE)) {
      const spec = m[1] ?? m[2] ?? m[3]
      if (!spec) continue
      const target = resolveImport(root, rel, spec, pkgMap)
      if (target) deps.push(target)
    }
    edges.set(rel, deps)
  }

  const ranked = computeBlastRadius(edges, testFiles)
  const overBudget = ranked.filter((item) => item.reachedTests >= QUICK_TEST_FILE_BUDGET)

  const serviceTests = [...testFiles]
    .filter((f) => f.startsWith('packages/service/'))
    .sort((a, b) => a.localeCompare(b))
  const serviceZeroHazard = []
  const serviceHazardous = []
  for (const rel of serviceTests) {
    const hazards = classifyIsolationHazards(readFileSync(join(root, rel), 'utf8'))
    if (hazards.length === 0) serviceZeroHazard.push(rel)
    else serviceHazardous.push({ file: rel, hazards })
  }

  return {
    totalFiles: files.length,
    totalTestFiles: testFiles.size,
    quickBudget: QUICK_TEST_FILE_BUDGET,
    filesExceedingQuickBudget: overBudget.length,
    topHubs: ranked.slice(0, top),
    serviceTests: {
      total: serviceTests.length,
      zeroHazardCount: serviceZeroHazard.length,
      hazardousCount: serviceHazardous.length,
      zeroHazardCandidates: serviceZeroHazard,
      hazardous: serviceHazardous,
    },
  }
}

function parseArgs(argv) {
  let json = false
  let top = 20
  for (const arg of argv) {
    if (arg === '--json') json = true
    else if (arg.startsWith('--top=')) {
      const parsed = Number(arg.slice('--top='.length))
      if (Number.isInteger(parsed) && parsed > 0) top = parsed
    }
  }
  return { json, top }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { json, top } = parseArgs(process.argv.slice(2))
  const report = auditRepo(REPO, top)
  if (json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(
      `[dev-velocity] files=${report.totalFiles} tests=${report.totalTestFiles} hubs_ge_${report.quickBudget}_tests=${report.filesExceedingQuickBudget}`,
    )
    console.log('\nTop import-graph blast-radius hubs:')
    for (const hub of report.topHubs) {
      console.log(
        `  ${String(hub.reachedTests).padStart(4)} tests | ${String(hub.directImporters).padStart(3)} direct | ${hub.file}`,
      )
    }
    console.log(
      `\npackages/service test isolation candidates: ${report.serviceTests.zeroHazardCount}/${report.serviceTests.total} zero static hazards (${report.serviceTests.hazardousCount} require ISOLATED)`,
    )
  }
}
