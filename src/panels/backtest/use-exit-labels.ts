// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { BacktestTrade } from '../../connections/sources/research'

/**
 * 交易列表「出场原因」一格的字（#3039）：信号 / 止损 / 止盈 / 到期；到期写「收盘」（按那天收盘价卖），
 * 被推迟过的写「顺延到开盘（跌停 / T+1）」（下一根能卖的开盘价）；未平是「—」。
 */
export function useExitLabel(): (trade: BacktestTrade) => string {
  const { t } = useLingui()
  return (trade) => {
    if (trade.open || !trade.exitReason) return '—'
    const reason =
      trade.exitReason === 'stop-loss'
        ? t({ message: '止损', context: 'exit reason' })
        : trade.exitReason === 'take-profit'
          ? t({ message: '止盈', context: 'exit reason' })
          : trade.exitReason === 'max-hold'
            ? t({ message: '到期', context: 'exit reason' })
            : trade.exitReason === 'ruined'
              ? t({ message: '本金亏光', context: 'exit reason' })
              : trade.exitReason === 'margin-call'
                ? t({ message: 'Margin call', context: 'exit reason' })
                : t({ message: '信号', context: 'exit reason' })
    if (!trade.exitDeferred) return trade.exitReason === 'max-hold' ? t`${reason} · 收盘` : reason
    const why = trade.exitDeferred === 'limit-down' ? t`跌停` : t`T+1`
    return t`${reason} · 顺延到开盘（${why}）`
  }
}
