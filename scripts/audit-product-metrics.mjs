// SPDX-License-Identifier: AGPL-3.0-only
// Unified L0-L4 Engineering-to-Product Quantitative Scorecard (`pnpm audit:metrics`).
// Aggregates live repository evidence across:
//   L0: Formal TLA+ dual-config specification inventory (specs/*)
//   L1: Architecture fitness (cycles, depth-3 bi-edges, ICD) + debt ratchet ceilings
//   L2: First-screen gzip budget and bundle telemetry (when dist/ exists)
//   L3: End-to-end user journey completeness (docs/product/journeys.md + optional test-results)
//   L4: Institutional parity coverage + explicit 'unmeasured' telemetry slots (no fake zeros)

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { measureArchFitness } from './check-arch-fitness.mjs'
import { verifyContracts } from './check-contracts.mjs'
import { measureRepo } from './check-ratchet.mjs'
import { configs as specConfigs } from './check-specs.mjs'
import { readJourneys, summarize as summarizeJourneys } from './journeys-report.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

function inspectSpecs(repoRoot) {
  const specsDir = join(repoRoot, 'specs')
  if (!existsSync(specsDir)) return { modules: [], completeDualConfigCount: 0 }
  const modules = []
  for (const name of readdirSync(specsDir).sort()) {
    const dir = join(specsDir, name)
    if (!statSync(dir).isDirectory()) continue
    const cfgs = specConfigs(dir)
    const hasOk = cfgs.some((c) => c.expect === 'ok')
    const hasBad = cfgs.some((c) => c.expect === 'bad')
    modules.push({ name, hasOk, hasBad, completeDualConfig: hasOk && hasBad })
  }
  return {
    modules,
    completeDualConfigCount: modules.filter((m) => m.completeDualConfig).length,
  }
}

function inspectParity(repoRoot) {
  const path = join(repoRoot, 'docs', 'parity', 'institutional.md')
  if (!existsSync(path)) return { status: 'missing', totalRows: 0, statusCounts: {} }
  const text = readFileSync(path, 'utf8')
  const counts = {}
  let totalRows = 0
  for (const line of text.split('\n')) {
    const match = /^\|\s*[A-Z]\d{2}\s*\|[^|]+\|[^|]+\|\s*([^|]+?)\s*\|/.exec(line)
    if (!match) continue
    totalRows += 1
    const st = match[1].trim()
    counts[st] = (counts[st] ?? 0) + 1
  }
  return { status: 'measured', totalRows, statusCounts: counts }
}

function inspectJourneys(repoRoot) {
  const docPath = join(repoRoot, 'docs', 'product', 'journeys.md')
  if (!existsSync(docPath)) return { defined: 0, status: 'missing' }
  const journeys = readJourneys(readFileSync(docPath, 'utf8'))
  const jsonPath = join(repoRoot, 'test-results', 'journeys.json')
  if (!existsSync(jsonPath)) {
    return {
      defined: journeys.length,
      status: 'not_run',
      passed: null,
      reason: 'test-results/journeys.json absent (run pnpm test:journeys locally)',
    }
  }
  const report = JSON.parse(readFileSync(jsonPath, 'utf8'))
  const summary = summarizeJourneys(report, journeys)
  const states = { pass: 0, stuck: 0, fail: 0, untested: 0 }
  for (const entry of summary.values()) states[entry.state] = (states[entry.state] ?? 0) + 1
  return { defined: journeys.length, status: 'measured', passed: states.pass, states }
}

export function collectProductMetrics(repoRoot = ROOT) {
  const l0Specs = inspectSpecs(repoRoot)
  const l1Arch = measureArchFitness(repoRoot)
  const l1Ratchet = measureRepo(repoRoot).metrics
  const l1Contracts = verifyContracts(repoRoot)
  const knownViolPath = join(repoRoot, '.dependency-cruiser-known-violations.json')
  const knownDepcruiseViolations = existsSync(knownViolPath)
    ? JSON.parse(readFileSync(knownViolPath, 'utf8')).length
    : null
  const budgetPath = join(repoRoot, 'scripts', 'first-screen-budget.json')
  const firstScreenBudget = existsSync(budgetPath)
    ? JSON.parse(readFileSync(budgetPath, 'utf8')).maxGzipBytes
    : null
  const l3Journeys = inspectJourneys(repoRoot)
  const l4Parity = inspectParity(repoRoot)

  return {
    generatedAt: new Date().toISOString(),
    layers: {
      L0_formalInvariants: l0Specs,
      L1_architectureFitness: {
        ...l1Arch.metrics,
        knownDepcruiseViolations,
        debtRatchet: l1Ratchet,
        polyglotContracts: l1Contracts,
      },
      L2_runtimeAndDelivery: {
        firstScreenMaxGzipBytes: firstScreenBudget,
        runtimeLatencyP95Ms: { status: 'unmeasured', value: null, reason: 'requires benchmark or live telemetry' },
      },
      L3_qualityInUse: {
        journeys: l3Journeys,
        susScore: { status: 'unmeasured', value: null, reason: 'requires periodic trader usability panel' },
        nasaTlxWorkload: { status: 'unmeasured', value: null, reason: 'requires periodic trader usability panel' },
        agentTrustCalibration: { status: 'unmeasured', value: null, reason: 'requires live/replay suggestion telemetry' },
      },
      L4_domainAndProductOutcome: {
        institutionalParity: l4Parity,
        multiBenchmarkTcaCage: { status: 'unmeasured', value: null, reason: 'requires live/replay ledger + RFQ fill cohort' },
        retention30dRate: { status: 'unmeasured', value: null, targetFloor: 0.7, reason: 'requires production cohort telemetry' },
      },
    },
  }
}

function renderMarkdown(scorecard) {
  const { L0_formalInvariants: l0, L1_architectureFitness: l1, L2_runtimeAndDelivery: l2, L3_qualityInUse: l3, L4_domainAndProductOutcome: l4 } = scorecard.layers
  const journeyVal = l3.journeys.status === 'measured'
    ? `${l3.journeys.passed}/${l3.journeys.defined} passed`
    : `— (${l3.journeys.status}; ${l3.journeys.defined} defined)`
  const lines = [
    '# KATANAview L0-L4 Engineering-to-Product Scorecard',
    '',
    '| Layer | Metric | Value | Status |',
    '|---|---|---|---|',
    `| L0 Formal Specs | Dual-config TLA+ modules (.ok/.bad) | ${l0.completeDualConfigCount}/${l0.modules.length} (${l0.modules.map((m) => m.name).join(', ')}) | measured |`,
    `| L1 Architecture | Package / File runtime cycles | ${l1.packageRuntimeCycles} / ${l1.srcFileRuntimeTwoCycles} | measured |`,
    `| L1 Architecture | Packages ICD / src Modules ICD | ${l1.packagesIcd} / ${l1.srcModuleIcd} | measured |`,
    `| L1 Architecture | src depth-3 bi-edges (all / sibling) | ${l1.srcDirDepth3AllBiEdges} / ${l1.srcDirDepth3SiblingBiEdges} | measured |`,
    `| L1 Boundaries | Known depcruise violations / rawJsonParse | ${l1.knownDepcruiseViolations ?? '—'} / ${l1.debtRatchet.rawJsonParse} | measured |`,
    `| L1 Polyglot Contracts | Schemas / QMT golden / Replay / MCP tools | ${l1.polyglotContracts.schemasCount} / ${l1.polyglotContracts.qmtGoldenValid}+${l1.polyglotContracts.qmtGoldenInvalid} / ${l1.polyglotContracts.replayScenarios} / ${l1.polyglotContracts.mcpTools} (${l1.polyglotContracts.passed ? 'ok' : 'fail'}) | measured |`,
    `| L1 Debt Ratchet | explicitAny / tsIgnore / >500 LOC | ${l1.debtRatchet.explicitAny} / ${l1.debtRatchet.tsIgnoreOrNoCheck} / ${l1.debtRatchet.filesOver500Loc} | measured |`,
    `| L2 Delivery | First-screen gzip budget ceiling | ${l2.firstScreenMaxGzipBytes ?? '—'} bytes | budget-locked |`,
    `| L3 Quality in Use | User journeys (docs/product/journeys.md) | ${journeyVal} | ${l3.journeys.status} |`,
    `| L3 Quality in Use | SUS / NASA-TLX / Agent Trust Calibration | — | unmeasured (requires user/telemetry cohort) |`,
    `| L4 Product Outcome | Institutional parity rows | ${l4.institutionalParity.totalRows} rows (${JSON.stringify(l4.institutionalParity.statusCounts)}) | ${l4.institutionalParity.status} |`,
    `| L4 Product Outcome | Multi-benchmark TCA cage / 30d Retention | — (floor >= 0.70) | unmeasured (requires live/replay cohort) |`,
  ]
  return lines.join('\n')
}

export function run(argv = process.argv.slice(2)) {
  const scorecard = collectProductMetrics(ROOT)
  if (argv.includes('--json')) {
    console.log(JSON.stringify(scorecard, null, 2))
  } else {
    console.log(renderMarkdown(scorecard))
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run()
}
