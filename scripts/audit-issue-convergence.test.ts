// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  analyzeIssues,
  bucketOpenIssues,
  buildDryRunTriagePlan,
  computeQueueMetrics,
  detectFrozenMilestones,
  parseCli,
  projectConvergenceScenarios,
} from './audit-issue-convergence.mjs'

const AS_OF = '2026-12-27T19:40:00Z'

const SAMPLE_ISSUES = [
  {
    number: 1,
    title: 'Blocked item',
    state: 'OPEN',
    createdAt: '2026-10-20T00:00:00Z',
    closedAt: null,
    milestone: { title: 'M03 - Execution' },
    labels: [{ name: 'blocked' }],
  },
  {
    number: 2,
    title: 'Release gate P0',
    state: 'OPEN',
    createdAt: '2026-12-20T00:00:00Z',
    closedAt: null,
    milestone: null,
    labels: [{ name: 'P0-核心' }],
  },
  {
    number: 3,
    title: 'Extended scope feature',
    state: 'OPEN',
    createdAt: '2026-10-22T00:00:00Z',
    closedAt: null,
    milestone: { title: 'M12 - Extended' },
    labels: [],
  },
  {
    number: 4,
    title: 'Stale unassigned',
    state: 'OPEN',
    createdAt: '2026-11-01T00:00:00Z',
    closedAt: null,
    milestone: null,
    labels: [],
  },
  {
    number: 5,
    title: 'Recent unassigned',
    state: 'OPEN',
    createdAt: '2026-12-25T00:00:00Z',
    closedAt: null,
    milestone: null,
    labels: [],
  },
  {
    number: 6,
    title: 'Closed recently',
    state: 'CLOSED',
    createdAt: '2026-12-18T00:00:00Z',
    closedAt: '2026-12-21T00:00:00Z',
    milestone: null,
    labels: [],
  },
]

describe('audit-issue-convergence', () => {
  it('computes queueing traffic intensity rho = lambda / mu over the requested window', () => {
    const q14 = computeQueueMetrics(SAMPLE_ISSUES, AS_OF, 14)
    expect(q14.opened).toBe(3)
    expect(q14.closed).toBe(1)
    expect(q14.rho).toBe(3)
    expect(q14.converging).toBe(false)
  })

  it('partitions open issues into mutually exclusive buckets summing to openTotal', () => {
    const result = bucketOpenIssues(SAMPLE_ISSUES, AS_OF)
    expect(result.openTotal).toBe(5)
    const sum = result.buckets.reduce((acc, b) => acc + b.count, 0)
    expect(sum).toBe(result.openTotal)
    expect(result.parkableCount).toBe(3)
    expect(result.activeCoreCount).toBe(2)
  })

  it('detects frozen milestones with zero recent inflow and median age >= 45d', () => {
    const frozen = detectFrozenMilestones(SAMPLE_ISSUES, AS_OF)
    expect(frozen.map((f) => f.milestone)).toEqual(['M03 - Execution', 'M12 - Extended'])
  })

  it('projects convergence weeks when S3 brings rho below 1', () => {
    const scenarios = projectConvergenceScenarios(1058, 305, 86, 48)
    const s0 = scenarios.find((s) => s.id === 'S0_STATUS_QUO')
    const s3 = scenarios.find((s) => s.id === 'S3_FULL_CONVERGENCE')
    expect(s0?.weeksToZero).toBeNull()
    expect(s3?.rho).toBeLessThan(1)
    expect(s3?.weeksToZero).toBe(7)
  })

  it('produces a dry-run triage plan without mutating inputs and parses CLI flags', () => {
    const plan = buildDryRunTriagePlan(SAMPLE_ISSUES, AS_OF)
    expect(plan.dryRun).toBe(true)
    expect(plan.recommendedParkCount).toBe(3)
    expect(parseCli(['--input=a.json', '--json', '--dry-run'])).toMatchObject({
      inputPath: 'a.json',
      jsonOutput: true,
      dryRun: true,
    })
    const full = analyzeIssues(SAMPLE_ISSUES, AS_OF)
    expect(full.totalIssues).toBe(SAMPLE_ISSUES.length)
  })
})
