import { describe, expect, it } from 'vitest'
import { runEvidenceReportAgent } from './evidence-report-agent'
import type { ResearchWorkflowResult } from './research-workflow'

function result(overrides: Partial<ResearchWorkflowResult> = {}): ResearchWorkflowResult {
  return {
    workflowId: 'research-fixed',
    status: 'SUCCEEDED',
    mode: 'DETERMINISTIC WORKFLOW',
    provenance: {
      sourceMode: 'VBT SERVICE',
      strategyId: 'trend',
      strategyVersion: 2,
      factorVersions: { momentum: 3 },
      evidenceId: 'run-123',
    },
    stages: [],
    strategy: {
      id: 'trend',
      version: 2,
      name: 'Trend',
      factor_ids: ['momentum'],
      params: [],
      entry_expression: 'x',
      exit_expression: 'y',
      status: 'active',
      provenance: 'builtin',
    },
    factorEvaluations: [{
      factor_id: 'momentum',
      factor_version: 3,
      sample_count: 100,
      valid_count: 95,
      coverage: 0.95,
      mean: 0.1,
      std: 0.2,
      min: -1,
      max: 1,
      forward_ic: 0.12,
      source: 'vbt',
    }],
    ...overrides,
  }
}

describe('Evidence report agent', () => {
  it('creates a reviewable ready report without execution side effects', () => {
    const report = runEvidenceReportAgent(result())

    expect(report).toMatchObject({
      reportId: 'evidence-report-research-fixed',
      workflowId: 'research-fixed',
      status: 'READY',
      provenance: {
        sourceMode: 'RESEARCH WORKFLOW',
        evidenceId: 'run-123',
        strategyVersion: 2,
      },
    })
    expect(report.findings).toEqual([])
  })

  it('marks missing evidence and low coverage as incomplete evidence', () => {
    const report = runEvidenceReportAgent(result({
      provenance: { ...result().provenance, evidenceId: undefined },
      factorEvaluations: [{ ...result().factorEvaluations[0], coverage: 0.5, forward_ic: -0.2 }],
    }))

    expect(report.status).toBe('INCOMPLETE')
    expect(report.findings.map((finding) => finding.code)).toEqual([
      'EVIDENCE_UNAVAILABLE',
      'FACTOR_COVERAGE_LOW',
      'FACTOR_IC_NEGATIVE',
    ])
  })

  it('preserves failed stage evidence and never reports readiness', () => {
    const report = runEvidenceReportAgent(result({
      status: 'FAILED',
      error: 'provider unavailable',
      stages: [{
        id: 'backtest',
        status: 'failed',
        startedAt: '2026-01-01T00:00:00.000Z',
        finishedAt: '2026-01-01T00:00:01.000Z',
        detail: 'timeout',
      }],
    }))

    expect(report.status).toBe('INCOMPLETE')
    expect(report.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'WORKFLOW_FAILED', severity: 'ERROR' }),
      expect.objectContaining({ code: 'STAGE_FAILED_BACKTEST', severity: 'ERROR', evidenceId: 'run-123' }),
    ]))
  })
})
