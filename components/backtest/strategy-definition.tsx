'use client'

import { type BacktestResult, type StrategyRule } from '@/lib/backtest-lab-data'

const KIND_META: Record<
  StrategyRule['kind'],
  { label: string; className: string }
> = {
  entry: { label: '入场', className: 'kind-entry' },
  exit: { label: '离场', className: 'kind-exit' },
  sizing: { label: '仓位', className: 'kind-sizing' },
  risk: { label: '风控', className: 'kind-risk' },
}

const KIND_ORDER: StrategyRule['kind'][] = ['entry', 'exit', 'sizing', 'risk']

export function StrategyDefinition({ result }: { result: BacktestResult }) {
  const grouped = KIND_ORDER.map((kind) => ({
    kind,
    meta: KIND_META[kind],
    rules: result.rules.filter((r) => r.kind === kind),
  })).filter((g) => g.rules.length > 0)

  return (
    <div className="bt-def">
      <div className="bt-def-header">
        <div>
          <div className="md-typescale-title-small bt-def-name">{result.name}</div>
          <p className="md-typescale-body-small bt-def-desc">{result.description}</p>
        </div>
        <div className="bt-def-tags">
          <span className="bt-def-tag">{result.symbol}</span>
          <span className="bt-def-tag">{result.timeframe}</span>
        </div>
      </div>

      <dl className="bt-def-list">
        {grouped.map((g) =>
          g.rules.map((rule, i) => (
            <div className="bt-def-row" key={`${g.kind}-${i}`}>
              <div className="bt-def-icon-wrap">
                <md-icon class="bt-def-icon">{rule.icon}</md-icon>
              </div>
              <div className="bt-def-content">
                <dt className="bt-def-term">
                  <span className={`bt-def-kind ${g.meta.className}`}>{g.meta.label}</span>
                  <span className="md-typescale-label-large bt-def-label">{rule.label}</span>
                </dt>
                <dd className="md-typescale-body-medium bt-def-value">{rule.value}</dd>
              </div>
            </div>
          )),
        )}
      </dl>

      <div className="bt-def-footer md-typescale-label-small">
        <div className="bt-def-foot-item">
          <span>回测区间</span>
          <b>
            {result.startDate} → {result.endDate}
          </b>
        </div>
        <div className="bt-def-foot-item">
          <span>初始资金</span>
          <b>${result.initialCapital.toLocaleString('en-US')}</b>
        </div>
      </div>
    </div>
  )
}
