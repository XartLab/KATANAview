// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState, type ComponentProps } from 'react'
import { useTradeNote } from '../kit/order/trade-note'
import { NO_EXITS } from '../ledger-tables/panel-exits'
import { QuickTrade } from '../ledger-tables/QuickTrade'
import { TradeBar } from '../ledger-tables/TradeBar'
import './book-trade.css'

type Props = Pick<ComponentProps<typeof QuickTrade>, 'ctx' | 'symbol' | 'trading' | 'base'>

/**
 * 订单簿「点击下单」的交易条：默认收成一行，高度留给档位（点档位才是主要的下单方式）；点「更多」才展开持仓、
 * 随单止盈止损、数量档和平仓撤单。下不了单或出错时自动全展开，原因要看得见。
 */
export function BookTrade(props: Props) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const { trading, ctx } = props
  const note = useTradeNote(ctx.instance.id)
  const blocked = !trading.account || trading.reason !== null || !!note
  const exits = String(ctx.settings.exitTemplate ?? NO_EXITS) !== NO_EXITS
  const full = open || blocked
  return (
    <div className="kc-book-trade">
      {full && <TradeBar {...props} positionOnly={false} />}
      <QuickTrade
        {...props}
        more={
          blocked
            ? undefined
            : {
                open,
                label: open ? t`收起` : exits ? t`更多 · 带止盈止损` : t`更多`,
                onToggle: () => setOpen(!open),
              }
        }
      />
    </div>
  )
}
