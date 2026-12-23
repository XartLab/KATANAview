// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { BacktestTrade } from '../../connections/sources/research'

/** 交易列表「出场原因」一格的字（#3039）：信号 / 止损 / 止盈 / 到期，被推迟过的加「顺延（跌停 / T+1）」；未平是「—」。 */
export function useExitLabel(): (trade: BacktestTrade) => string {
  const { t } = useLingui()
  return (trade) => {
    if (trade.open) return '—'
    const reason =
      trade.exitReason === 'stop-loss'
        ? t({ message: '止损', context: 'exit reason' })
        : trade.exitReason === 'take-profit'
          ? t({ message: '止盈', context: 'exit reason' })
          : trade.exitReason === 'max-hold'
            ? t({ message: '到期', context: 'exit reason' })
            : t({ message: '信号', context: 'exit reason' })
    if (!trade.exitDeferred) return reason
    const why = trade.exitDeferred === 'limit-down' ? t`跌停` : t`T+1`
    return t`${reason} · 顺延（${why}）`
  }
}
