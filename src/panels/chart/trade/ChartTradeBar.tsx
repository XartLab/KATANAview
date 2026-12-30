// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from 'react'
import { usePanelHost } from '../../kit/host'
import type { PanelContext } from '../../kit/types'
import { TradeBar } from './trade-bar/TradeBar'
import { useTradeNote } from '../../kit/order/trade-note'
import { noteHiddenSell } from './trade-menu'
import { useTradeBar } from './use-trade-bar'
import { useTradeScope } from './use-trade-scope'

/** 买卖条没摆出来（关了「买 / 卖按钮」、图例折叠）时，右键菜单、拖线这些操作被拒的原因单独写在图例下面。 */
export function ChartTradeNote({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const note = useTradeNote(ctx.instance.id)
  useEffect(() => noteHiddenSell(host, ctx), [host, ctx])
  return note ? (
    <div className="kc-legend-row">
      <span className="kc-trade-note" role="status">
        {note.text}
      </span>
    </div>
  ) : null
}

export function ChartTradeBar({ ctx }: { ctx: PanelContext }) {
  const bar = useTradeBar(ctx)
  const { hold } = useTradeScope(ctx)
  if (bar) return <TradeBar {...bar} />
  return hold ? (
    <div className="kc-legend-row">
      <span className="kc-trade-note" role="status">
        {hold}
      </span>
    </div>
  ) : null
}
