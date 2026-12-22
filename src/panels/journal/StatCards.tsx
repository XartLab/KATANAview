// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { JournalStats } from '@katanaview/ledger'
import { PnlText } from '@katana-ui/react/quant'
import { formatMoney, formatPercent, formatPnlMoney, formatRatio, pnlClass } from '../ledger-tables/journal-view'

// 统计页顶上六张卡（照 ATAS X，#232 实测；期望值照 TradingView 账户管理器的 Analytics，2026-12-17）：净盈亏（笔数）、胜率（盈 / 亏笔数）、
// 盈亏比（盈 / 亏合计）、期望值（每笔平均）、平均盈 / 亏、最大回撤。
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
  const { t } = useLingui()
  const { currency } = stats
  // 数字与单位之间留一个真的空格（文本里读出来是「+379.21 USDT」）；金额统一按计价币种的显示精度写（#1684）。
  const unit = (
    <>
      {' '}
      <small>{currency}</small>
    </>
  )
  return (
    <div className="kc-jr-cards">
      <Card
        title={t`净盈亏`}
        hint={t({ message: '已平仓的盈亏合计，已扣同币种手续费', context: 'tooltip' })}
        foot={t({ message: `${plural(stats.trades, { other: '# 笔' })}`, context: '交易' })}
      >
        <strong className={pnlClass(stats.netPnl)}>{formatPnlMoney(stats.netPnl, currency)}</strong>
        {unit}
      </Card>
      <Card
        title={t`胜率`}
        hint={t({ message: '盈利笔数 ÷ 总笔数（平局算在总笔数里）', context: 'tooltip' })}
        foot={
          stats.breakeven
            ? t`${stats.wins} 盈 / ${stats.losses} 亏 / ${stats.breakeven} 平`
            : t`${stats.wins} 盈 / ${stats.losses} 亏`
        }
      >
        <strong>{formatPercent(stats.winRate)}</strong>
      </Card>
      <Card
        title={t`盈亏比`}
        hint={t({ message: '盈利笔的合计 ÷ 亏损笔合计的绝对值（Profit factor）', context: 'tooltip' })}
        foot={
          <>
            <PnlText value={stats.grossProfit.toString()}>{formatPnlMoney(stats.grossProfit, currency)}</PnlText> /{' '}
            <PnlText value={stats.grossLoss.toString()} tone="down">
              {formatMoney(stats.grossLoss.negated(), currency)}
            </PnlText>
          </>
        }
      >
        <strong>{formatRatio(stats.profitFactor)}</strong>
      </Card>
      <Card
        title={t`期望值`}
        hint={t({ message: '净盈亏 ÷ 总笔数：平均每笔赚多少（Expectancy）', context: 'tooltip' })}
        foot={t({ message: `${plural(stats.trades, { other: '每笔，共 # 笔' })}`, context: '交易' })}
      >
        <PnlText as="strong" value={stats.expectancy?.toString()}>
          {formatPnlMoney(stats.expectancy, currency)}
        </PnlText>
        {stats.expectancy !== null && unit}
      </Card>
      <Card
        title={t`平均盈 / 亏`}
        hint={t({ message: '盈利笔与亏损笔各自的净盈亏平均', context: 'tooltip' })}
        foot={t`平均盈亏比 ${formatRatio(stats.payoffRatio)}`}
      >
        <PnlText as="strong" value={stats.avgWin?.toString()}>
          {formatPnlMoney(stats.avgWin, currency)}
        </PnlText>
        <span className="kc-jr-slash"> / </span>
        <PnlText as="strong" value={stats.avgLoss?.toString()}>
          {formatPnlMoney(stats.avgLoss, currency)}
        </PnlText>
      </Card>
      <Card
        title={t`最大回撤`}
        hint={t({
          message: '已平盈亏的累计曲线上，从高点到之后低点的最大跌幅（金额，不含浮动）',
          context: 'tooltip',
        })}
        foot={t`恢复系数 ${formatRatio(stats.recoveryFactor)}`}
      >
        <PnlText as="strong" value={null} tone={stats.maxDrawdown.isZero() ? 'flat' : 'down'}>
          {formatMoney(stats.maxDrawdown.negated(), currency)}
        </PnlText>
        {unit}
      </Card>
    </div>
  )
}
