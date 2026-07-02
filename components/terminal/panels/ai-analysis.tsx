'use client'

import { useMemo } from 'react'
import { fmtPrice, type Quote } from '@/lib/market-data'
import { getAiAnalysis } from '@/lib/terminal-data'
import { PanelShell } from '../panel-shell'

export function AiAnalysisPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const ai = useMemo(() => getAiAnalysis(quote), [quote])
  const bullish = ai.score >= 58
  const bearish = ai.score < 42
  const tone = bullish ? 'value-up' : bearish ? 'value-down' : ''

  return (
    <PanelShell
      icon="neurology"
      title={`AI 分析 · ${quote.symbol}`}
      hint="Neuberg AI"
      onClose={onClose}
      bodyClassName="ai-body"
    >
      <div className="ai-score-row">
        <div
          className="ai-gauge"
          style={{
            background: `conic-gradient(var(--md-sys-color-primary) ${ai.score * 3.6}deg, var(--md-sys-color-surface-variant) 0deg)`,
          }}
        >
          <div className="ai-gauge-inner">
            <span className="md-typescale-headline-small">{ai.score}</span>
            <span className="md-typescale-label-small">评分</span>
          </div>
        </div>
        <div className="ai-verdict">
          <span className={`ai-rating md-typescale-title-medium ${tone}`}>
            {ai.rating}
          </span>
          <span className="md-typescale-body-small ai-target">
            目标价 <b className={tone}>{fmtPrice(ai.target)}</b>
          </span>
        </div>
      </div>

      <p className="ai-summary md-typescale-body-medium">{ai.summary}</p>

      <div className="ai-drivers">
        <span className="ai-drivers-title md-typescale-label-medium">关键因子</span>
        <ul>
          {ai.drivers.map((d, i) => (
            <li key={i} className="md-typescale-body-small">
              <md-icon
                aria-hidden="true"
                class={d.positive ? 'value-up' : 'value-down'}
              >
                {d.positive ? 'trending_up' : 'trending_down'}
              </md-icon>
              <span>{d.label}</span>
            </li>
          ))}
        </ul>
      </div>

      <p className="ai-disclaimer md-typescale-label-small">
        AI 生成内容，仅供参考，不构成投资建议。
      </p>
    </PanelShell>
  )
}
