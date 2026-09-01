import {
  evaluateVbtFactor,
  fetchVbtBacktest,
  fetchVbtFactors,
  fetchVbtStrategies,
  type VbtBacktestResponse,
  type VbtFactor,
  type VbtFactorEvaluation,
  type VbtStrategy,
} from './vbt-client'
import { runWithLifecycleRecovery } from './agent-lifecycle'

export type ResearchWorkflowRequest = {
  symbol: string
  strategyId: string
  bars?: number
  params?: Record<string, unknown>
}

export type ResearchWorkflowStage = {
  id: 'registry' | 'backtest' | 'factor-evaluation'
  status: 'succeeded' | 'failed'
  startedAt: string
  finishedAt: string
  detail?: string
}

export type ResearchWorkflowResult = {
  workflowId: string
  status: 'SUCCEEDED' | 'FAILED'
  mode: 'DETERMINISTIC WORKFLOW'
  provenance: {
    sourceMode: 'VBT SERVICE'
    strategyId: string
    strategyVersion: number
    factorVersions: Record<string, number>
    evidenceId?: string
  }
  stages: ResearchWorkflowStage[]
  strategy: VbtStrategy
  backtest?: VbtBacktestResponse
  factorEvaluations: VbtFactorEvaluation[]
  error?: string
}

export type ResearchWorkflowDependencies = {
  listFactors: typeof fetchVbtFactors
  listStrategies: typeof fetchVbtStrategies
  backtest: typeof fetchVbtBacktest
  evaluateFactor: typeof evaluateVbtFactor
}

const defaultDependencies: ResearchWorkflowDependencies = {
  listFactors: fetchVbtFactors,
  listStrategies: fetchVbtStrategies,
  backtest: fetchVbtBacktest,
  evaluateFactor: evaluateVbtFactor,
}

export async function runResearchWorkflow(
  request: ResearchWorkflowRequest,
  dependencies: ResearchWorkflowDependencies = defaultDependencies,
): Promise<ResearchWorkflowResult> {
  const workflowId = `research-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const stages: ResearchWorkflowStage[] = []
  const factorEvaluations: VbtFactorEvaluation[] = []
  const startedAt = new Date().toISOString()
  let strategies: VbtStrategy[] = []
  let factors: VbtFactor[] = []
  try {
    factors = (await runWithLifecycleRecovery(() => dependencies.listFactors())).value
    strategies = (await runWithLifecycleRecovery(() => dependencies.listStrategies())).value
    const strategy = strategies.find((item) => item.id === request.strategyId)
    if (!strategy) throw new Error(`unknown strategy: ${request.strategyId}`)
    const registryFinishedAt = new Date().toISOString()
    stages.push({ id: 'registry', status: 'succeeded', startedAt, finishedAt: registryFinishedAt })

    const backtestStartedAt = registryFinishedAt
    const backtest = (await runWithLifecycleRecovery(() => dependencies.backtest(request.symbol, {
      strategy: strategy.id,
      params: request.params,
      bars: request.bars,
    }))).value
    const backtestFinishedAt = new Date().toISOString()
    stages.push({ id: 'backtest', status: 'succeeded', startedAt: backtestStartedAt, finishedAt: backtestFinishedAt })

    const evaluationStartedAt = backtestFinishedAt
    const activeFactors = factors.filter((factor) => strategy.factor_ids.includes(factor.id))
    const evaluations = await Promise.all(
      activeFactors.map((factor) => runWithLifecycleRecovery(() => dependencies.evaluateFactor(factor.id, {
        symbol: request.symbol,
        bars: request.bars,
        params: request.params,
      })).then((recovered) => recovered.value)),
    )
    factorEvaluations.push(...evaluations)
    stages.push({ id: 'factor-evaluation', status: 'succeeded', startedAt: evaluationStartedAt, finishedAt: new Date().toISOString() })

    return {
      workflowId,
      status: 'SUCCEEDED',
      mode: 'DETERMINISTIC WORKFLOW',
      provenance: {
        sourceMode: 'VBT SERVICE',
        strategyId: strategy.id,
        strategyVersion: strategy.version,
        factorVersions: Object.fromEntries(activeFactors.map((factor) => [factor.id, factor.version])),
        evidenceId: backtest.evidence?.evidence_id,
      },
      stages,
      strategy,
      backtest,
      factorEvaluations,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'research workflow failed'
    const strategy = strategies.find((item) => item.id === request.strategyId)
    if (stages.length === 0) stages.push({ id: 'registry', status: 'failed', startedAt, finishedAt: new Date().toISOString(), detail: message })
    return {
      workflowId,
      status: 'FAILED',
      mode: 'DETERMINISTIC WORKFLOW',
      provenance: {
        sourceMode: 'VBT SERVICE',
        strategyId: request.strategyId,
        strategyVersion: strategy?.version ?? 0,
        factorVersions: {},
      },
      stages,
      strategy: strategy ?? {
        id: request.strategyId,
        version: 0,
        name: request.strategyId,
        factor_ids: [],
        params: [],
        entry_expression: '',
        exit_expression: '',
        status: 'draft',
        provenance: 'user',
      },
      factorEvaluations,
      error: message,
    }
  }
}
