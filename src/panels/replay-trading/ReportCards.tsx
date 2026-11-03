// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Lcd } from '../../ui/Lcd'
import type { OverviewCard } from './replay-trading-view'

// KPI 行（概览用组件卡 PerformanceReport，交易分析页用 TradeStats：最多 6 格，每格点阵标签 + LCD 大数 + 一行小字）。数字用 src/ui 的 LCD 读数窗，
// 口径写在悬停提示里，数字来自 replay-trading-view.overviewCards。窄了 6 格折成 3 + 3，最窄 2 × 3（replay-trading.css）。

export function ReportCards({ cards, label }: { cards: readonly OverviewCard[]; label?: string }) {
  const { t } = useLingui()
  return (
    <div className="kc-rt-kpi">
      <div className="kc-rt-kpi-row" role="group" aria-label={label ?? t`概览读数`}>
        {cards.map((card) => (
          <span key={card.id} title={card.hint} data-card={card.id} className="kc-rt-kpi-cell">
            <Lcd label={card.tag} value={card.value} tone={card.tone} note={card.note} fill />
          </span>
        ))}
      </div>
    </div>
  )
}
