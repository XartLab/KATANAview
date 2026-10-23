// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import type { JournalStats } from '@katanaview/ledger'
import { formatAmount, formatPercent, formatPnl, formatRatio, pnlClass } from '../ledger-tables/journal-view'

// 统计页顶上五张卡（照 ATAS X，#232 实测）：净盈亏（笔数）、胜率（盈 / 亏笔数）、盈亏比（盈 / 亏合计）、平均盈 / 亏、最大回撤。
// 每个数的口径写在 ledger/journal-stats.ts 开头与用户文档《交易日志》里，悬停看一句话。

function Card({ title, hint, children, foot }: { title: string; hint: string; children: ReactNode; foot?: ReactNode }) {
  return (
    <section className="kc-jr-card" title={hint}>
      <h4>{title}</h4>
      <div className="kc-jr-card-main">{children}</div>
      {foot && <div className="kc-jr-card-foot">{foot}</div>}
    </section>
  )
}

export function StatCards({ stats }: { stats: JournalStats }) {
  const unit = <small>{stats.currency}</small>
  return (
    <div className="kc-jr-cards">
      <Card title="净盈亏" hint="已平仓的盈亏合计，已扣同币种手续费" foot={`${stats.trades} 笔`}>
        <strong className={pnlClass(stats.netPnl)}>{formatPnl(stats.netPnl)}</strong>
        {unit}
      </Card>
      <Card
        title="胜率"
        hint="盈利笔数 ÷ 总笔数（平局算在总笔数里）"
        foot={`${stats.wins} 盈 / ${stats.losses} 亏${stats.breakeven ? ` / ${stats.breakeven} 平` : ''}`}
      >
        <strong>{formatPercent(stats.winRate)}</strong>
      </Card>
      <Card
        title="盈亏比"
        hint="盈利笔的合计 ÷ 亏损笔合计的绝对值（Profit factor）"
        foot={
          <>
            <span className="is-up">{formatPnl(stats.grossProfit)}</span> /{' '}
            <span className="is-down">{formatAmount(stats.grossLoss.negated())}</span>
          </>
        }
      >
        <strong>{formatRatio(stats.profitFactor)}</strong>
      </Card>
      <Card
        title="平均盈 / 亏"
        hint="盈利笔与亏损笔各自的净盈亏平均"
        foot={`平均盈亏比 ${formatRatio(stats.payoffRatio)}`}
      >
        <strong className="is-up">{formatPnl(stats.avgWin, 2)}</strong>
        <span className="kc-jr-slash"> / </span>
        <strong className="is-down">{formatPnl(stats.avgLoss, 2)}</strong>
      </Card>
      <Card
        title="最大回撤"
        hint="已平盈亏的累计曲线上，从高点到之后低点的最大跌幅（金额，不含浮动）"
        foot={`恢复系数 ${formatRatio(stats.recoveryFactor)}`}
      >
        <strong className={stats.maxDrawdown.isZero() ? '' : 'is-down'}>
          {stats.maxDrawdown.isZero() ? '0' : formatAmount(stats.maxDrawdown.negated())}
        </strong>
        {unit}
      </Card>
    </div>
  )
}
