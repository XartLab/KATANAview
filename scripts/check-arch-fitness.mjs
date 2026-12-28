// SPDX-License-Identifier: AGPL-3.0-only
// L1 Architecture Fitness & Coupling Ratchet Gate (`pnpm lint:arch-fitness`):
// Enforces zero package/file runtime cycles, monotonically non-increasing depth-3
// directory bidirectional dependencies, and Intra-modular Coupling Density (ICD;
// Ramirez et al. 2024, Information Sciences) floors across packages/* and src/*.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const BASELINE_PATH = join(ROOT, 'scripts', 'arch-fitness-baseline.json')
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'e2e', 'bench', 'target', '.scratch', 'upstream'])

const STATIC_IMPORT_RE = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm
const DYNAMIC_IMPORT_RE = /import\(\s*['"]([^'"]+)['"]\s*\)/g

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

function collectProdTs(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      collectProdTs(full, out)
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

function extractSpecs(source) {
  const clean = stripComments(source)
  const specs = []
  for (const match of clean.matchAll(STATIC_IMPORT_RE)) specs.push(match[1])
  for (const match of clean.matchAll(DYNAMIC_IMPORT_RE)) specs.push(match[1])
  return specs
}

function countDirectedCycles(adj) {
  const visited = new Set()
  const stack = new Set()
  let cycles = 0
  const dfs = (u) => {
    visited.add(u)
    stack.add(u)
    for (const v of adj.get(u) ?? []) {
      if (stack.has(v)) cycles += 1
      else if (!visited.has(v)) dfs(v)
    }
    stack.delete(u)
  }
  for (const node of adj.keys()) {
    if (!visited.has(node)) dfs(node)
  }
  return cycles
}

function computeIcd(fileCounts, ciIn, ciOut) {
  const active = [...fileCounts.entries()].filter(([, count]) => count > 0)
  const totalFiles = active.reduce((acc, [, count]) => acc + count, 0)
  if (active.length === 0 || totalFiles === 0) return 0
  let sum = 0
  for (const [mod, count] of active) {
    const inside = ciIn.get(mod) ?? 0
    const outside = ciOut.get(mod) ?? 0
    const denom = inside + outside
    const ratio = denom > 0 ? inside / denom : 1
    sum += ((totalFiles - count) / totalFiles) * ratio
  }
  return Number((sum / active.length).toFixed(4))
}

function resolveRelativeTs(fromFile, spec, knownSet) {
  const base = resolve(dirname(fromFile), spec)
  const candidates = []
  if (base.endsWith('.js') || base.endsWith('.mjs')) {
    const stem = base.slice(0, base.lastIndexOf('.'))
    candidates.push(`${stem}.ts`, `${stem}.tsx`)
  }
  candidates.push(base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx'))
  for (const cand of candidates) {
    if (knownSet.has(cand)) return cand
  }
  return null
}

function dirAtDepth(rootDir, file, maxDepth) {
  const rel = relative(rootDir, file).replace(/\\/g, '/')
  const parts = rel.split('/').slice(0, -1)
  return parts.length > 0 ? parts.slice(0, maxDepth).join('/') : '.'
}

function topModule(rootDir, file) {
  const rel = relative(rootDir, file).replace(/\\/g, '/')
  const parts = rel.split('/')
  return parts.length > 1 ? parts[0] : '_root'
}

export function measureArchFitness(repoRoot = ROOT) {
  const packagesRoot = join(repoRoot, 'packages')
  const pkgNameToDir = new Map()
  const pkgDirs = existsSync(packagesRoot)
    ? readdirSync(packagesRoot)
        .filter((d) => existsSync(join(packagesRoot, d, 'package.json')))
        .sort()
    : []

  for (const dirName of pkgDirs) {
    const pkgJson = JSON.parse(readFileSync(join(packagesRoot, dirName, 'package.json'), 'utf8'))
    if (pkgJson.name) pkgNameToDir.set(pkgJson.name, dirName)
  }

  const pkgEdges = new Map()
  const pkgCounts = new Map()
  const pkgIn = new Map()
  const pkgOut = new Map()

  for (const dirName of pkgDirs) {
    const files = collectProdTs(join(packagesRoot, dirName, 'src'))
    pkgCounts.set(dirName, files.length)
    for (const file of files) {
      const specs = extractSpecs(readFileSync(file, 'utf8'))
      for (const spec of specs) {
        if (spec.startsWith('.')) {
          pkgIn.set(dirName, (pkgIn.get(dirName) ?? 0) + 1)
          continue
        }
        for (const [pkgName, targetDir] of pkgNameToDir.entries()) {
          if (spec === pkgName || spec.startsWith(`${pkgName}/`)) {
            if (targetDir === dirName) {
              pkgIn.set(dirName, (pkgIn.get(dirName) ?? 0) + 1)
            } else {
              if (!pkgEdges.has(dirName)) pkgEdges.set(dirName, new Set())
              pkgEdges.get(dirName).add(targetDir)
              pkgOut.set(dirName, (pkgOut.get(dirName) ?? 0) + 1)
            }
          }
        }
      }
    }
  }

  const srcRoot = join(repoRoot, 'src')
  const srcFiles = collectProdTs(srcRoot).map((f) => resolve(f))
  const srcSet = new Set(srcFiles)
  const fileEdges = new Map()
  const dir3Edges = new Map()
  const topCounts = new Map()
  const topIn = new Map()
  const topOut = new Map()

  for (const file of srcFiles) {
    const t1 = topModule(srcRoot, file)
    topCounts.set(t1, (topCounts.get(t1) ?? 0) + 1)
    const d3 = dirAtDepth(srcRoot, file, 3)
    const specs = extractSpecs(readFileSync(file, 'utf8'))
    for (const spec of specs) {
      if (!spec.startsWith('.')) continue
      const target = resolveRelativeTs(file, spec, srcSet)
      if (!target || target === file) continue
      if (!fileEdges.has(file)) fileEdges.set(file, new Set())
      fileEdges.get(file).add(target)
      const td3 = dirAtDepth(srcRoot, target, 3)
      if (td3 !== d3) {
        if (!dir3Edges.has(d3)) dir3Edges.set(d3, new Set())
        dir3Edges.get(d3).add(td3)
      }
      const tt1 = topModule(srcRoot, target)
      if (tt1 === t1) topIn.set(t1, (topIn.get(t1) ?? 0) + 1)
      else topOut.set(t1, (topOut.get(t1) ?? 0) + 1)
    }
  }

  let srcFileRuntimeTwoCycles = 0
  for (const [u, vs] of fileEdges.entries()) {
    for (const v of vs) {
      if (u < v && fileEdges.get(v)?.has(u)) srcFileRuntimeTwoCycles += 1
    }
  }

  const allBiPairs = []
  const siblingBiPairs = []
  for (const [u, vs] of dir3Edges.entries()) {
    for (const v of vs) {
      if (u < v && dir3Edges.get(v)?.has(u)) {
        allBiPairs.push([u, v])
        if (!v.startsWith(`${u}/`) && !u.startsWith(`${v}/`)) siblingBiPairs.push([u, v])
      }
    }
  }
  allBiPairs.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
  siblingBiPairs.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))

  return {
    metrics: {
      activeTsPackages: [...pkgCounts.values()].filter((c) => c > 0).length,
      packageRuntimeCycles: countDirectedCycles(pkgEdges),
      packagesIcd: computeIcd(pkgCounts, pkgIn, pkgOut),
      srcModules: topCounts.size,
      srcFileRuntimeTwoCycles,
      srcDirDepth3AllBiEdges: allBiPairs.length,
      srcDirDepth3SiblingBiEdges: siblingBiPairs.length,
      srcModuleIcd: computeIcd(topCounts, topIn, topOut),
    },
    siblingBiPairs,
  }
}

export function run(argv = process.argv.slice(2)) {
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  const report = measureArchFitness(ROOT)
  const { metrics } = report
  const failures = []

  for (const [key, ceiling] of Object.entries(baseline.ceilings)) {
    if (metrics[key] > ceiling) {
      failures.push(`${key}: actual ${metrics[key]} exceeds ceiling ${ceiling}`)
    }
  }
  for (const [key, floor] of Object.entries(baseline.floors)) {
    if (metrics[key] < floor) {
      failures.push(`${key}: actual ${metrics[key]} dropped below floor ${floor}`)
    }
  }

  if (argv.includes('--json')) {
    console.log(JSON.stringify({ ...report, baseline, passed: failures.length === 0, failures }, null, 2))
  } else {
    console.log('L1 Architecture Fitness:', JSON.stringify(metrics))
    if (failures.length > 0) {
      for (const msg of failures) console.error('ARCH FITNESS FAIL:', msg)
    } else {
      console.log('L1 Architecture Fitness PASS: all coupling ceilings and ICD floors satisfied.')
    }
  }

  if (failures.length > 0) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run()
}
