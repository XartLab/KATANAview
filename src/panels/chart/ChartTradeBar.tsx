// SPDX-License-Identifier: AGPL-3.0-only
import { formatAxisPrice } from '@katanaview/chart'
import type { PanelContext } from '../kit/types'
import { ChartTradeQty } from './ChartTradeQty'
import { tradeButtonText } from './trade-qty'
import { placeMarket, tradeQty } from './trade-actions'
import { useLastClose } from './last-close'
import { noteResult, useTradeNote } from './trade-note'
import { useTradeScope } from './use-trade-scope'

// 图例下面的买卖条（#253，照 TradingView 图左上角的 Sell / Buy）：这张图正在回放交易时出现，市价买、市价卖。
// 数量框在两个按钮中间（ChartTradeQty，设置 orderQty，没填用品种的默认数量：1，外汇 1000）；按钮上的价是回放到的最新价，只是参考，成交价由撮合定。
// 下单经 Execution Gateway；被拒（锁着、没有最新价……）的原因写在条的右边。TradingView 的买卖按钮上写买一卖一，我们没有回放到的盘口：待核对。

// 按钮上的价跟价格轴、图例是同一种写法（图表自己的 formatAxisPrice：按品种精度、不带千分位）；
// 图还没读数（拿不到图的精度）时按回放价自己的小数位写。
const tradePrice = (last: string, precision: number | undefined) =>
  formatAxisPrice(Number(last), precision ?? last.split('.')[1]?.length ?? 0)

export function ChartTradeBar({ ctx }: { ctx: PanelContext }) {
  const { host, trading, scope } = useTradeScope(ctx)
  const note = useTradeNote(ctx.instance.id)
  const close = useLastClose(ctx.instance.id)
  if (!scope) return null
  const qty = tradeQty(ctx.settings.orderQty, scope.instrument)
  const price = trading.last === null ? null : tradePrice(trading.last, close?.precision)
  const blocked = trading.locked ? '交易已锁定' : trading.last === null ? '回放到第一笔成交后才有最新价' : undefined
  const go = (side: 'buy' | 'sell') => noteResult(ctx.instance.id, placeMarket(host.execution, scope, side, qty))
  return (
    <div className="kc-legend-row is-trade" role="group" aria-label="回放交易下单">
      <button
        type="button"
        className="kc-trade-btn is-sell"
        title={blocked ?? `市价卖 ${qty}`}
        disabled={blocked !== undefined}
        onClick={() => go('sell')}
      >
        {tradeButtonText('卖', price)}
      </button>
      <ChartTradeQty ctx={ctx} fallback={tradeQty(0, scope.instrument)} />
      <button
        type="button"
        className="kc-trade-btn is-buy"
        title={blocked ?? `市价买 ${qty}`}
        disabled={blocked !== undefined}
        onClick={() => go('buy')}
      >
        {tradeButtonText('买', price)}
      </button>
      {note && (
        <span className="kc-trade-note" role="status">
          {note.text}
        </span>
      )}
    </div>
  )
}
