// SPDX-License-Identifier: AGPL-3.0-only
import type { OverviewCard } from './replay-trading-view'

// 概览顶上的几张数字卡（外观沿用交易日志的统计卡，journal.css）。口径写在悬停提示里，数字来自 replay-trading-view.overviewCards。

export function ReportCards({ cards }: { cards: readonly OverviewCard[] }) {
  return (
    <div className="kc-jr-cards">
      {cards.map((card) => (
        <section key={card.id} className="kc-jr-card" title={card.hint} data-card={card.id}>
          <h4>{card.label}</h4>
          <div className="kc-jr-card-main">
            <strong className={card.value.tone}>{card.value.text}</strong>
          </div>
          {card.foot && <div className="kc-jr-card-foot">{card.foot}</div>}
        </section>
      ))}
    </div>
  )
}
