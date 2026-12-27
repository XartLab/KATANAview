// SPDX-License-Identifier: AGPL-3.0-only
import { PnlText } from '@katana-ui/react/quotes'
import { useLingui } from '@lingui/react/macro'
import type { ReportStats } from '@katanaview/market/backtest-stats'
import { money, percent, ratio, signed } from '../kit/number-text'

// 关键指标一行：净盈亏、最大回撤、胜率、盈亏比，顺序和名字照 TradingView 策略报告的 Key stats
// （官方帮助中心 Strategy Report「Performance chart」页：Total PnL、Max drawdown、Profitable trades、Profit factor）。
// 金额和百分比并排写；最大回撤点一下，权益图选中最深那一段回撤并列出期间持仓。

export type KeyStatsProps = {
  stats: ReportStats
  initialCapital: number
  /** 权益收益率（含未平），跟「期末权益」同一口径。 */
  totalReturn: number | null
  /** 最大回撤那一段现在是不是选着。 */
  drawdownOn: boolean
  onDrawdown?: () => void
  /** 样本太少：夏普这类比值靠不住。 */
  lowSample: boolean
  sampleOpen: boolean
  onSample: () => void
}

export function KeyStats({
  stats,
  initialCapital,
  totalReturn,
  drawdownOn,
  onDrawdown,
  lowSample,
  sampleOpen,
  onSample,
}: KeyStatsProps) {
  const { t } = useLingui()
  const net = stats.finalEquity - initialCapital
  return (
    <div className="kc-backtest-stats" role="group" aria-label={t`关键指标`}>
      <span data-stat="net">
        <i>{t`净盈亏`}</i>
        <PnlText value={net}>{signed(net)}</PnlText> <small>{percent(totalReturn)}</small>
      </span>
      <button
        type="button"
        className="kc-backtest-stat-button"
        data-stat="drawdown"
        aria-pressed={drawdownOn}
        disabled={!onDrawdown}
        title={t`点一下，权益图选中最深的那段回撤，并列出期间持仓的交易`}
        onClick={onDrawdown}
      >
        <i>{t`最大回撤`}</i>
        <PnlText value={stats.maxDrawdown}>{money(stats.maxDrawdown)}</PnlText>{' '}
        <small>{initialCapital > 0 ? percent(stats.maxDrawdownPct) : ''}</small>
      </button>
      <span data-stat="winRate">
        <i>{t`胜率`}</i>
        <b>{percent(stats.winRate)}</b>{' '}
        <small>
          {stats.wins}/{stats.count}
        </small>
      </span>
      <span data-stat="profitFactor">
        <i>{t`盈亏比`}</i>
        <b>{ratio(stats.profitFactor)}</b>
      </span>
      {lowSample && (
        <button
          type="button"
          className="kc-backtest-tag"
          data-tone="warn"
          data-stat="lowSample"
          aria-expanded={sampleOpen}
          onClick={onSample}
        >
          {t`样本太少`}
        </button>
      )}
    </div>
  )
}
