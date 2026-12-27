// SPDX-License-Identifier: AGPL-3.0-only
import { PnlText } from '@katana-ui/react/quotes'
import { useLingui } from '@lingui/react/macro'
import type { ReportStats } from '@katanaview/market/backtest-stats'
import { money, percent, ratio, signed } from '../kit/number-text'

export function KeyStats({
  stats,
  initialCapital,
  sharpe,
  held,
  openCount,
  drawdownOn,
  onDrawdown,
}: {
  stats: ReportStats
  initialCapital: number
  sharpe: number | null
  held: number | null
  openCount: number
  drawdownOn: boolean
  onDrawdown?: (() => void) | undefined
}) {
  const { t } = useLingui()
  return (
    <div className="kc-backtest-stats" role="group" aria-label={t`关键指标`}>
      <span data-stat="net">
        <i>{t({ message: '净利润', context: 'strategy tester' })}</i>
        <b>
          <PnlText value={stats.netProfit}>{signed(stats.netProfit)}</PnlText>
        </b>
        <small>
          <PnlText value={stats.netProfit}>{percent(initialCapital > 0 ? stats.totalReturn : null)}</PnlText>
        </small>
      </span>
      <span data-stat="winRate">
        <i>{t`胜率`}</i>
        <b>{percent(stats.winRate)}</b>
        <small>{t`${stats.wins} 胜 / ${stats.losses} 负`}</small>
      </span>
      <span data-stat="profitFactor">
        <i>{t`盈亏比`}</i>
        <b>{ratio(stats.profitFactor)}</b>
      </span>
      <button
        type="button"
        data-stat="drawdown"
        className="kc-backtest-stat-button"
        aria-pressed={drawdownOn}
        disabled={!onDrawdown}
        onClick={onDrawdown}
      >
        <i>{t`最大回撤`}</i>
        <b>
          <PnlText value={stats.maxDrawdown}>{percent(initialCapital > 0 ? stats.maxDrawdownPct : null)}</PnlText>
        </b>
        <small>
          <PnlText value={stats.maxDrawdown}>{money(stats.maxDrawdown)}</PnlText>
        </small>
      </button>
      <span data-stat="sharpe">
        <i>{t`夏普`}</i>
        <b>{ratio(sharpe)}</b>
      </span>
      <span data-stat="trades">
        <i>{t`笔数`}</i>
        <b>{stats.count}</b>
        <small>
          {openCount > 0 && t`${openCount} 未平 · `}
          {t`持仓占比`} {percent(held)}
        </small>
      </span>
    </div>
  )
}
