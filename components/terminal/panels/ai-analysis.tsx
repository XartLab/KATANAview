'use client'

import { useMemo } from 'react'
import { fmtPrice, type Quote } from '@/lib/market-data'
import { getAiAnalysis } from '@/lib/terminal-data'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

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
            background: `conic-gradient(var(--term-series-accent, var(--md-sys-color-primary)) ${ai.score * 3.6}deg, var(--md-sys-color-surface-variant) 0deg)`,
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

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const AI_ANALYSIS_SPEC: PanelSpec<'ai'> = {
  type: 'ai',
  component: AiAnalysisPanel,
  meta: {
    label: 'AI 分析',
    icon: 'neurology',
    w: 3,
    h: 13,
    minW: 3,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['AI'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
