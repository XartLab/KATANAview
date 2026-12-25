// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { MetricCard, MetricCardGrid } from '@katana-ui/react/quotes'
import type { OverviewCard } from './replay-trading-view'

// 概览、交易分析和结束弹窗共用；值和说明由 replay-trading-view 按当前回放账户计算。
export function ReportCards({ cards, label }: { cards: readonly OverviewCard[]; label?: string }) {
  const { t } = useLingui()
  return (
    <MetricCardGrid className="kc-rt-kpi" label={label ?? t`概览读数`} minWidth={150}>
      {cards.map((card) => (
        <div key={card.id} title={card.hint} data-card={card.id} className="kc-rt-kpi-cell">
          <MetricCard label={card.tag} value={card.value} data-tone={card.tone} source={card.note} />
        </div>
      ))}
    </MetricCardGrid>
  )
}
