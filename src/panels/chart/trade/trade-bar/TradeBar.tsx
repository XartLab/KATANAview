// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Tooltip } from '../../../../ui/Tooltip'
import { Checkbox } from '../../../../ui/Checkbox'
import { AccountBadge } from '../../../ledger-tables/AccountBadge'
import { tradeSideLabel } from '../trade-qty'
import type { TradeBarProps, TradeSide } from './trade-bar-contract'
import { TradeQty } from './TradeQty'

// 图例下面的快捷买卖（#253，照 TradingView 2026-12 版图左上角，用户 2026-12-18 截图 10、11）：实色的卖出块（价在上、「卖」在下）、
// 中间一个不带框的数量（TradeQty）、实色的买入块；悬停写「市价买 0.01」与快捷键 Shift+B / Shift+S。
// 颜色用我们的买卖语义（买蓝卖橙，--bid / --ask，不跟涨跌颜色设置），不照抄 TradingView 的红蓝。被拒的原因写在条的右边。

export function TradeBar({
  label,
  account,
  prices,
  qty: amount,
  blocked,
  sellBlocked,
  locked,
  note,
  onTrade,
  clickTrading,
}: TradeBarProps) {
  const { t } = useLingui()
  const qty = amount.stored || amount.fallback
  const tile = (side: TradeSide) => {
    const price = prices[side]
    const off = blocked ?? (side === 'sell' ? sellBlocked : undefined)
    const tip =
      off ??
      (side === 'buy'
        ? locked
          ? t({ message: `市价买 ${qty}（交易已锁定：只许减仓）`, context: 'tooltip' })
          : t({ message: `市价买 ${qty}`, context: 'tooltip' })
        : locked
          ? t({ message: `市价卖 ${qty}（交易已锁定：只许减仓）`, context: 'tooltip' })
          : t({ message: `市价卖 ${qty}`, context: 'tooltip' }))
    return (
      <Tooltip label={tip} hotkey={side === 'buy' ? 'chart.trade.buy' : 'chart.trade.sell'}>
        <button
          type="button"
          className={`kc-trade-tile is-${side}`}
          aria-label={tip}
          disabled={off !== undefined}
          onClick={() => onTrade(side)}
        >
          {price !== null && <span className="kc-trade-tile-price">{price}</span>}
          <span className="kc-trade-tile-side">{tradeSideLabel(side)}</span>
        </button>
      </Tooltip>
    )
  }
  return (
    <div className="kc-legend-row is-trade" role="group" aria-label={label}>
      {tile('sell')}
      <TradeQty {...amount} />
      {tile('buy')}
      {account && (
        <span className="kc-trade-note" title={label}>
          <AccountBadge source={account.source} stale={false} /> {account.name}
        </span>
      )}
      {clickTrading && <Checkbox {...clickTrading}>{t`图上点击下单`}</Checkbox>}
      {note && (
        <span className="kc-trade-note" role="status">
          {note}
        </span>
      )}
    </div>
  )
}
