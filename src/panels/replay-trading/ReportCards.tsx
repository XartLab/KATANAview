import { Lcd } from '../../ui/Lcd'
import type { OverviewCard } from './replay-trading-view'

// 概览顶上的 KPI 行（组件卡 PerformanceReport：最多 6 格，每格点阵标签 + LCD 大数 + 一行小字）。数字用 src/ui 的 LCD 读数窗，
// 口径写在悬停提示里，数字来自 replay-trading-view.overviewCards。窄了 6 格折成 3 + 3（replay-trading.css）。

export function ReportCards({ cards }: { cards: readonly OverviewCard[] }) {
  return (
    <div className="kc-rt-kpi">
      <div className="kc-rt-kpi-row" role="group" aria-label="概览读数">
        {cards.map((card) => (
          <span key={card.id} title={card.hint} data-card={card.id} className="kc-rt-kpi-cell">
            <Lcd label={card.tag} value={card.value} tone={card.tone} note={card.note} fill />
          </span>
        ))}
      </div>
    </div>
  )
}
