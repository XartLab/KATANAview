import type { OverviewCard } from './replay-trading-view'

// 概览顶上的几张数字卡（外观沿用交易日志的统计卡，journal.css）。口径写在悬停提示里，数字来自 replay-trading-view.overviewCards。
// 数字用界面字体（等宽的字体族在窄卡里把「10,000.00 USDT」挤成两行），数字与币种之间不换行；币种是数字后面的小号灰字。

export function ReportCards({ cards }: { cards: readonly OverviewCard[] }) {
  return (
    <div className="kc-jr-cards kc-rt-cards">
      {cards.map((card) => (
        <section
          key={card.id}
          className={`kc-jr-card${card.muted ? ' is-muted' : ''}${card.small ? ' is-small' : ''}`}
          title={card.hint}
          data-card={card.id}
        >
          <h4>{card.label}</h4>
          <div className="kc-jr-card-main">
            <strong className={card.value.tone}>{card.value.text}</strong>
            {card.unit && <small className="kc-jr-card-unit">{card.unit}</small>}
          </div>
          {card.foot && <div className="kc-jr-card-foot">{card.foot}</div>}
        </section>
      ))}
    </div>
  )
}
