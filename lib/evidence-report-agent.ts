import type { ResearchWorkflowResult } from './research-workflow'

export type EvidenceFindingSeverity = 'ERROR' | 'WARNING' | 'INFO'

export type EvidenceFinding = {
  code: string
  severity: EvidenceFindingSeverity
  message: string
  evidenceId?: string
}

export type EvidenceReport = {
  reportId: string
  workflowId: string
  status: 'READY' | 'INCOMPLETE'
  summary: string
  findings: EvidenceFinding[]
  provenance: {
    sourceMode: 'RESEARCH WORKFLOW'
    workflowId: string
    evidenceId?: string
    strategyId: string
    strategyVersion: number
    factorVersions: Record<string, number>
  }
}

/**
 * Deterministic, read-only report over a completed research workflow.
 * This agent never promotes a result to governance or execution.
 */
export function runEvidenceReportAgent(result: ResearchWorkflowResult): EvidenceReport {
  const findings: EvidenceFinding[] = []
  const evidenceId = result.provenance.evidenceId ?? result.backtest?.evidence?.evidence_id

  if (result.status === 'FAILED') {
    findings.push({ code: 'WORKFLOW_FAILED', severity: 'ERROR', message: result.error ?? '研究工作流失败' })
  }

  for (const stage of result.stages) {
    if (stage.status === 'failed') {
      findings.push({
        code: `STAGE_FAILED_${stage.id.toUpperCase()}`,
        severity: 'ERROR',
        message: stage.detail ?? `阶段 ${stage.id} 失败`,
        evidenceId,
      })
    }
  }

  if (!evidenceId) {
    findings.push({
      code: 'EVIDENCE_UNAVAILABLE',
      severity: 'WARNING',
      message: '回测未提供可持久化的运行证据 ID',
    })
  }

  for (const evaluation of result.factorEvaluations) {
    if (evaluation.coverage < 0.8) {
      findings.push({
        code: 'FACTOR_COVERAGE_LOW',
        severity: 'WARNING',
        message: `因子 ${evaluation.factor_id} 有效覆盖率为 ${(evaluation.coverage * 100).toFixed(1)}%`,
        evidenceId,
      })
    }
    if (evaluation.forward_ic !== null && evaluation.forward_ic < 0) {
      findings.push({
        code: 'FACTOR_IC_NEGATIVE',
        severity: 'INFO',
        message: `因子 ${evaluation.factor_id} 的 forward IC 为 ${evaluation.forward_ic.toFixed(4)}`,
        evidenceId,
      })
    }
  }

  const status = result.status === 'SUCCEEDED' && !findings.some((finding) => finding.severity !== 'INFO')
    ? 'READY'
    : 'INCOMPLETE'
  const summary = status === 'READY'
    ? '研究运行证据完整，可供人工复核'
    : '研究运行证据不完整，不能作为治理或交易授权依据'

  return {
    reportId: `evidence-report-${result.workflowId}`,
    workflowId: result.workflowId,
    status,
    summary,
    findings,
    provenance: {
      sourceMode: 'RESEARCH WORKFLOW',
      workflowId: result.workflowId,
      evidenceId,
      strategyId: result.provenance.strategyId,
      strategyVersion: result.provenance.strategyVersion,
      factorVersions: { ...result.provenance.factorVersions },
    },
  }
}
