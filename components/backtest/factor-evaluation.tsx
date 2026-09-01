'use client'

import { useEffect, useState } from 'react'
import { evaluateVbtFactor, fetchVbtFactors, type VbtFactorEvaluation } from '@/lib/vbt-client'
import type { ResearchWorkflowResult } from '@/lib/research-workflow'

type FactorResult = VbtFactorEvaluation & { name: string }

function formatMetric(value: number | null, digits = 3): string {
  return value == null || !Number.isFinite(value) ? '—' : value.toFixed(digits)
}


export function FactorEvaluation({ symbol }: { symbol: string }) {
  const requestedSymbol = symbol.includes('/') ? symbol.replace('/', '-') : symbol
  const [results, setResults] = useState<FactorResult[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [workflow, setWorkflow] = useState<ResearchWorkflowResult | null>(null)
  const [workflowLoading, setWorkflowLoading] = useState(false)
  async function runWorkflow() {
    setWorkflowLoading(true)
    try {
      const response = await fetch('/api/research/workflow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: requestedSymbol, strategyId: 'ma_cross', bars: 365 }),
      })
      const result = (await response.json()) as ResearchWorkflowResult
      setWorkflow(result)
    } catch {
      setWorkflow(null)
    } finally {
      setWorkflowLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    async function load() {
      setState('loading')
      try {
        const factors = await fetchVbtFactors()
        const evaluated = await Promise.all(
          factors.slice(0, 6).map(async (factor) => ({
            ...(await evaluateVbtFactor(factor.id, { symbol: requestedSymbol, bars: 365 })),
            name: factor.name,
          })),
        )
        if (!cancelled) {
          setResults(evaluated)
          setState('ready')
        }
      } catch {
        if (!cancelled) {
          setResults([])
          setState('unavailable')
        }
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [requestedSymbol])

  return (
    <section className="bt-factor-evaluation bt-card" aria-label="因子评估">
      <header className="bt-card-head">
        <md-icon>query_stats</md-icon>
        <span className="md-typescale-label-large bt-card-title">因子评估</span>
        <span className="md-typescale-label-small bt-card-sub">{requestedSymbol} · 1D</span>
        <button type="button" className="bt-workflow-btn" onClick={() => { void runWorkflow() }} disabled={workflowLoading}>
          {workflowLoading ? '运行中…' : '运行研究流程'}
        </button>
      </header>
      <div className="bt-card-body">
        {state === 'loading' && <p className="bt-evaluation-state">正在读取 Registry 与评估结果…</p>}
        {state === 'unavailable' && (
          <p className="bt-evaluation-state">UNAVAILABLE · 回测服务未连接，未使用模拟评估结果。</p>
        )}
        {state === 'ready' && (
          <div className="bt-evaluation-table" role="table" aria-label="因子评估指标">
            <div className="bt-evaluation-row bt-evaluation-head" role="row">
              <span>因子</span><span>覆盖率</span><span>均值</span><span>Forward IC</span>
            </div>
            {results.map((result) => (
              <div className="bt-evaluation-row" role="row" key={`${result.factor_id}:${result.factor_version}`}>
                <strong>{result.name}</strong>
                <span>{(result.coverage * 100).toFixed(1)}%</span>
                <span>{formatMetric(result.mean, 2)}</span>
                <span className={result.forward_ic != null && result.forward_ic >= 0 ? 'bt-up-text' : 'bt-down-text'}>
                  {formatMetric(result.forward_ic)}
                </span>
              </div>
            ))}
          </div>
        )}
        {workflow && (
          <div className={`bt-workflow-result ${workflow.status === 'SUCCEEDED' ? 'is-success' : 'is-failed'}`} role="status">
            <strong>{workflow.status} · {workflow.mode}</strong>
            <span>{workflow.stages.map((stage) => `${stage.id}:${stage.status}`).join(' · ')}</span>
            {workflow.provenance.evidenceId && <span>Evidence {workflow.provenance.evidenceId}</span>}
            {workflow.error && <span>{workflow.error}</span>}
          </div>
        )}
      </div>
    </section>
  )
}
