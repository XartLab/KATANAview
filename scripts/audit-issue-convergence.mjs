// SPDX-License-Identifier: AGPL-3.0-only
// Empirical Issue Convergence & Queueing Auditor for KATANAview:
//   1. Computes queueing traffic intensity rho = lambda / mu across 7d, 14d, 30d, and overall windows.
//   2. Detects frozen milestones (open issues with negligible 14d movement and median age >= 45d).
//   3. Partitions open issues into 7 mutually exclusive convergence buckets (B1..B7).
//   4. Projects linear backlog trajectories B(t) = max(0, B0 + (lambda - mu) * t) for scenarios S0..S3.
//   5. Emits a read-only --dry-run triage proposal (never mutates live GitHub issues).
// Usage:
//   node scripts/audit-issue-convergence.mjs --input=issues.json [--as-of=2026-12-27T19:40:00Z] [--json]
//   GITHUB_TOKEN=... node scripts/audit-issue-convergence.mjs --repo=XartLab/KATANAview [--dry-run] [--json]
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const MS_PER_DAY = 86_400_000
const MS_PER_WEEK = 7 * MS_PER_DAY

const HIGH_PRIORITY_LABELS = new Set(['P0-核心', 'P1-重要', 'tier:1'])
const BLOCKED_LABELS = new Set(['blocked', 'waiting', 'on-hold', 'needs-decision', 'status:blocked'])
const EXTENDED_MILESTONE_RE = /^M(?:09|1[0-5])\b/i
const ACTIVE_MILESTONE_RE = /^M0[1-8]\b/i
const AGENT_FACTORY_LABEL_RE = /agent[-_ ]?factory|epic|umbrella/i

function median(values) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function round(value, digits = 2) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function extractLabels(issue) {
  const raw = issue.labels ?? []
  if (Array.isArray(raw)) {
    return raw.map((item) => (typeof item === 'string' ? item : item?.name ?? '')).filter(Boolean)
  }
  if (Array.isArray(raw.nodes)) {
    return raw.nodes.map((item) => item?.name ?? '').filter(Boolean)
  }
  return []
}

function extractMilestoneTitle(issue) {
  if (!issue.milestone) return 'UNASSIGNED'
  return typeof issue.milestone === 'string' ? issue.milestone : (issue.milestone.title ?? 'UNASSIGNED')
}

export function computeQueueMetrics(issues, asOfIso = new Date().toISOString(), windowDays = 14) {
  const asOfMs = Date.parse(asOfIso)
  const cutoffMs = asOfMs - windowDays * MS_PER_DAY
  const weeks = windowDays / 7
  let opened = 0
  let closed = 0
  for (const issue of issues) {
    const createdMs = Date.parse(issue.createdAt)
    if (Number.isFinite(createdMs) && createdMs >= cutoffMs && createdMs <= asOfMs) {
      opened += 1
    }
    if (issue.closedAt) {
      const closedMs = Date.parse(issue.closedAt)
      if (Number.isFinite(closedMs) && closedMs >= cutoffMs && closedMs <= asOfMs) {
        closed += 1
      }
    }
  }
  const lambdaPerWeek = opened / weeks
  const muPerWeek = closed / weeks
  const rho = muPerWeek > 0 ? lambdaPerWeek / muPerWeek : Number.POSITIVE_INFINITY
  return {
    windowDays,
    opened,
    closed,
    netDelta: opened - closed,
    lambdaPerWeek: round(lambdaPerWeek),
    muPerWeek: round(muPerWeek),
    rho: Number.isFinite(rho) ? round(rho) : null,
    converging: muPerWeek > lambdaPerWeek,
  }
}

export function classifyOpenIssue(issue, asOfMs) {
  const labels = extractLabels(issue)
  const labelSet = new Set(labels.map((l) => l.toLowerCase()))
  const milestone = extractMilestoneTitle(issue)
  const ageDays = Math.max(0, (asOfMs - Date.parse(issue.createdAt)) / MS_PER_DAY)

  if (labels.some((l) => BLOCKED_LABELS.has(l.toLowerCase())) || labelSet.has('waiting-for-user')) {
    return 'B1_BLOCKED_WAITING'
  }
  if (labels.some((l) => HIGH_PRIORITY_LABELS.has(l))) {
    return 'B2_PRIORITY_RELEASE_GATE'
  }
  if (labels.some((l) => AGENT_FACTORY_LABEL_RE.test(l))) {
    return 'B3_AGENT_FACTORY_EPIC'
  }
  if (EXTENDED_MILESTONE_RE.test(milestone)) {
    return 'B5_EXTENDED_MILESTONE'
  }
  if (ACTIVE_MILESTONE_RE.test(milestone) || milestone !== 'UNASSIGNED') {
    return 'B4_ACTIVE_MILESTONE_CORE'
  }
  if (ageDays < 30) {
    return 'B6_RECENT_UNASSIGNED'
  }
  return 'B7_STALE_UNASSIGNED'
}

export function bucketOpenIssues(issues, asOfIso = new Date().toISOString()) {
  const asOfMs = Date.parse(asOfIso)
  const open = issues.filter((i) => String(i.state).toUpperCase() === 'OPEN')
  const order = [
    ['B1_BLOCKED_WAITING', 'Blocked / Waiting', 'park_or_close'],
    ['B2_PRIORITY_RELEASE_GATE', 'High-Priority / Release Gate (P0/P1/tier:1)', 'active_core'],
    ['B3_AGENT_FACTORY_EPIC', 'Agent-Factory / Umbrella', 'active_core'],
    ['B4_ACTIVE_MILESTONE_CORE', 'Active Milestone Core (M01-M08)', 'active_core'],
    ['B5_EXTENDED_MILESTONE', 'Extended Milestone Scope (M09-M15)', 'park_or_defer'],
    ['B6_RECENT_UNASSIGNED', 'Recent Unassigned (<30d)', 'triage_now'],
    ['B7_STALE_UNASSIGNED', 'Stale Unassigned (>=30d)', 'park_or_close'],
  ]
  const grouped = new Map(order.map(([id]) => [id, []]))
  for (const issue of open) {
    const bucketId = classifyOpenIssue(issue, asOfMs)
    grouped.get(bucketId).push(issue)
  }
  const buckets = order.map(([id, label, action]) => {
    const items = grouped.get(id)
    const ages = items.map((i) => Math.max(0, (asOfMs - Date.parse(i.createdAt)) / MS_PER_DAY))
    return {
      id,
      label,
      action,
      count: items.length,
      pctOfOpen: open.length > 0 ? round((100 * items.length) / open.length, 1) : 0,
      medianAgeDays: round(median(ages), 1),
    }
  })
  const parkableCount = buckets
    .filter((b) => b.action.startsWith('park_'))
    .reduce((acc, b) => acc + b.count, 0)
  return {
    openTotal: open.length,
    parkableCount,
    activeCoreCount: open.length - parkableCount,
    buckets,
  }
}

export function detectFrozenMilestones(issues, asOfIso = new Date().toISOString(), minAgeDays = 45) {
  const asOfMs = Date.parse(asOfIso)
  const cutoff14d = asOfMs - 14 * MS_PER_DAY
  const byMilestone = new Map()
  for (const issue of issues) {
    const title = extractMilestoneTitle(issue)
    if (!byMilestone.has(title)) byMilestone.set(title, [])
    byMilestone.get(title).push(issue)
  }
  const frozen = []
  for (const [title, items] of byMilestone.entries()) {
    if (title === 'UNASSIGNED') continue
    const open = items.filter((i) => String(i.state).toUpperCase() === 'OPEN')
    if (open.length === 0) continue
    const opened14d = items.filter((i) => Date.parse(i.createdAt) >= cutoff14d).length
    const closed14d = items.filter((i) => i.closedAt && Date.parse(i.closedAt) >= cutoff14d).length
    const medianAge = median(open.map((i) => (asOfMs - Date.parse(i.createdAt)) / MS_PER_DAY))
    if (medianAge >= minAgeDays && opened14d === 0 && closed14d <= 1) {
      frozen.push({
        milestone: title,
        openCount: open.length,
        opened14d,
        closed14d,
        medianOpenAgeDays: round(medianAge, 1),
      })
    }
  }
  return frozen.sort((a, b) => b.openCount - a.openCount)
}

export function projectConvergenceScenarios(openTotal, activeCoreCount, lambdaBase, muBase) {
  const specs = [
    {
      id: 'S0_STATUS_QUO',
      label: 'Status Quo (no pruning, current inflow/outflow)',
      b0: openTotal,
      lambda: lambdaBase,
      mu: muBase,
    },
    {
      id: 'S1_PRUNE_ONLY',
      label: 'One-Time Backlog Pruning Only',
      b0: activeCoreCount,
      lambda: lambdaBase,
      mu: muBase,
    },
    {
      id: 'S2_PRUNE_AND_THROTTLE',
      label: 'Prune + 60% Inflow Throttle',
      b0: activeCoreCount,
      lambda: lambdaBase * 0.4,
      mu: muBase,
    },
    {
      id: 'S3_FULL_CONVERGENCE',
      label: 'Prune + 75% Inflow Throttle + PR Close-Yield Recovery (+35% mu)',
      b0: activeCoreCount,
      lambda: lambdaBase * 0.25,
      mu: muBase * 1.35,
    },
  ]
  return specs.map((spec) => {
    const netPerWeek = spec.lambda - spec.mu
    const rho = spec.mu > 0 ? spec.lambda / spec.mu : Number.POSITIVE_INFINITY
    const weeksToZero = netPerWeek < 0 ? round(spec.b0 / -netPerWeek, 1) : null
    const projectedWeek12 = Math.max(0, Math.round(spec.b0 + netPerWeek * 12))
    const projectedWeek24 = Math.max(0, Math.round(spec.b0 + netPerWeek * 24))
    return {
      id: spec.id,
      label: spec.label,
      startingOpen: spec.b0,
      lambdaPerWeek: round(spec.lambda, 2),
      muPerWeek: round(spec.mu, 2),
      rho: Number.isFinite(rho) ? round(rho, 2) : null,
      weeksToZero,
      projectedWeek12,
      projectedWeek24,
    }
  })
}

export function buildDryRunTriagePlan(issues, asOfIso = new Date().toISOString()) {
  const asOfMs = Date.parse(asOfIso)
  const open = issues.filter((i) => String(i.state).toUpperCase() === 'OPEN')
  const candidates = []
  for (const issue of open) {
    const bucket = classifyOpenIssue(issue, asOfMs)
    if (bucket === 'B1_BLOCKED_WAITING' || bucket === 'B5_EXTENDED_MILESTONE' || bucket === 'B7_STALE_UNASSIGNED') {
      candidates.push({
        number: issue.number,
        title: issue.title ?? '',
        bucket,
        recommendedAction: bucket === 'B5_EXTENDED_MILESTONE' ? 'defer:post-preview' : 'park:backlog-icebox',
      })
    }
  }
  return {
    dryRun: true,
    totalOpenEvaluated: open.length,
    recommendedParkCount: candidates.length,
    candidates,
  }
}

export function parseCli(argv) {
  let inputPath = null
  let repo = 'XartLab/KATANAview'
  let asOf = new Date().toISOString()
  let jsonOutput = false
  let dryRun = true
  for (const arg of argv) {
    if (arg.startsWith('--input=')) inputPath = arg.slice('--input='.length)
    else if (arg.startsWith('--repo=')) repo = arg.slice('--repo='.length)
    else if (arg.startsWith('--as-of=')) asOf = arg.slice('--as-of='.length)
    else if (arg === '--json') jsonOutput = true
    else if (arg === '--dry-run') dryRun = true
  }
  return { inputPath, repo, asOf, jsonOutput, dryRun }
}

async function fetchIssuesFromGitHub(repoSlug, token) {
  const [owner, name] = repoSlug.split('/')
  if (!owner || !name) throw new Error(`Invalid --repo=${repoSlug}; expected owner/name`)
  const query = `query($owner:String!, $name:String!, $cursor:String) {
    repository(owner:$owner, name:$name) {
      issues(first:100, after:$cursor, orderBy:{field:CREATED_AT, direction:ASC}) {
        pageInfo { hasNextPage endCursor }
        nodes {
          number title state createdAt closedAt
          milestone { title }
          labels(first:20) { nodes { name } }
        }
      }
    }
  }`
  const all = []
  let cursor = null
  while (true) {
    const resp = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        Authorization: `bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'katanaview-issue-convergence-auditor',
      },
      body: JSON.stringify({ query, variables: { owner, name, cursor } }),
    })
    if (!resp.ok) throw new Error(`GitHub GraphQL HTTP ${resp.status}`)
    const payload = await resp.json()
    if (payload.errors?.length) throw new Error(payload.errors.map((e) => e.message).join('; '))
    const conn = payload.data.repository.issues
    all.push(...conn.nodes)
    if (!conn.pageInfo.hasNextPage) break
    cursor = conn.pageInfo.endCursor
  }
  return all
}

export function analyzeIssues(issues, asOfIso = new Date().toISOString()) {
  const q7 = computeQueueMetrics(issues, asOfIso, 7)
  const q14 = computeQueueMetrics(issues, asOfIso, 14)
  const q30 = computeQueueMetrics(issues, asOfIso, 30)
  const buckets = bucketOpenIssues(issues, asOfIso)
  const frozenMilestones = detectFrozenMilestones(issues, asOfIso)
  const scenarios14d = projectConvergenceScenarios(
    buckets.openTotal,
    buckets.activeCoreCount,
    q14.lambdaPerWeek,
    q14.muPerWeek,
  )
  const scenarios30d = projectConvergenceScenarios(
    buckets.openTotal,
    buckets.activeCoreCount,
    q30.lambdaPerWeek,
    q30.muPerWeek,
  )
  const triagePlan = buildDryRunTriagePlan(issues, asOfIso)
  return {
    asOf: asOfIso,
    totalIssues: issues.length,
    queueWindows: { d7: q7, d14: q14, d30: q30 },
    buckets,
    frozenMilestones,
    scenarios: { base14d: scenarios14d, base30d: scenarios30d },
    triageSummary: {
      dryRun: triagePlan.dryRun,
      totalOpenEvaluated: triagePlan.totalOpenEvaluated,
      recommendedParkCount: triagePlan.recommendedParkCount,
    },
  }
}

async function main() {
  const opts = parseCli(process.argv.slice(2))
  let issues
  if (opts.inputPath) {
    issues = JSON.parse(readFileSync(opts.inputPath, 'utf8'))
  } else {
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
    if (!token) {
      console.error('Provide --input=<issues.json> or set GITHUB_TOKEN to query GitHub GraphQL.')
      process.exitCode = 1
      return
    }
    issues = await fetchIssuesFromGitHub(opts.repo, token)
  }
  const report = analyzeIssues(issues, opts.asOf)
  if (opts.jsonOutput) {
    console.log(JSON.stringify(report, null, 2))
    return
  }
  console.log(`Issue Convergence Audit (${report.asOf}) — ${report.totalIssues} total, ${report.buckets.openTotal} open`)
  console.log(`  14d queue: lambda=${report.queueWindows.d14.lambdaPerWeek}/wk, mu=${report.queueWindows.d14.muPerWeek}/wk, rho=${report.queueWindows.d14.rho}`)
  console.log(`  30d queue: lambda=${report.queueWindows.d30.lambdaPerWeek}/wk, mu=${report.queueWindows.d30.muPerWeek}/wk, rho=${report.queueWindows.d30.rho}`)
  console.log(`  Partition: activeCore=${report.buckets.activeCoreCount}, parkable=${report.buckets.parkableCount}, frozenMilestones=${report.frozenMilestones.length}`)
  for (const s of report.scenarios.base14d) {
    console.log(`  [14d base] ${s.id}: rho=${s.rho}, weeksToZero=${s.weeksToZero ?? 'diverges'}, W12=${s.projectedWeek12}`)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main()
}
