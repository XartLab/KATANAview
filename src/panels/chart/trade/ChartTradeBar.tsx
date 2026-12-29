// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelContext } from '../../kit/types'
import { TradeBar } from './trade-bar/TradeBar'
import { useTradeNote } from '../../kit/order/trade-note'
import { useTradeBar } from './use-trade-bar'

/** 买卖条没摆出来（关了「买 / 卖按钮」、图例折叠）时，右键菜单、拖线这些操作被拒的原因单独写在图例下面。 */
export function ChartTradeNote({ chart }: { chart: string }) {
  const note = useTradeNote(chart)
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
  return bar ? <TradeBar {...bar} /> : null
}
