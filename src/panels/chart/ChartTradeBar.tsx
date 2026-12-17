// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { formatAxisPrice } from '@katanaview/chart'
import type { PanelContext } from '../kit/types'
import { confirmThen, notionalOf } from '../kit/confirm-rule'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { ChartTradeQty } from './ChartTradeQty'
import { tradeButtonText } from './trade-qty'
import { placeMarket, tradeQty } from './trade-actions'
import { useLastClose } from './last-close'
import { noteResult, useTradeNote } from '../kit/trade-note'
import { useTradeScope } from './use-trade-scope'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { useTopOfBook } from '../kit/use-top-of-book'

// 图例下面的买卖条（#253，照 TradingView 图左上角的 Sell / Buy）：这张图正在回放交易时出现，市价买、市价卖。
// 数量框在两个按钮中间（ChartTradeQty，设置 orderQty，没填用品种的默认数量：1，外汇 1000）；按钮上的价是回放到的最新价，只是参考，成交价由撮合定。
// 下单经执行客户端发给服务里的网关；被拒（锁着、没有最新价……）的原因写在条的右边。
// 按钮上的价照 TradingView（2026-12-17 截图）：卖写买一、买写卖一；回放没有回放到的盘口、数据源不给盘口时两边都写最新价。

// 按钮上的价跟价格轴、图例是同一种写法（图表自己的 formatAxisPrice：按品种精度、不带千分位）；
// 图还没读数（拿不到图的精度）时按回放价自己的小数位写。
const tradePrice = (last: string, precision: number | undefined) =>
  formatAxisPrice(Number(last), precision ?? last.split('.')[1]?.length ?? 0)

export function ChartTradeBar({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const { host, trading, scope } = useTradeScope(ctx)
  const note = useTradeNote(ctx.instance.id)
  const close = useLastClose(ctx.instance.id)
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  const replaying = scope !== null && scope.accountId === trading.account?.id
  const book = useTopOfBook(resolved.state === 'ready' && !replaying ? resolved.feed : null, ctx.instance.symbol)
  // 命令发给服务、等回答：这期间再点不发第二张单（按钮不置灰：置灰会丢掉键盘焦点）
  const [busy, setBusy] = useState(false)
  if (!scope) return null
  const qty = tradeQty(ctx.settings.orderQty, scope.instrument)
  const price = trading.last === null ? null : tradePrice(trading.last, close?.precision)
  const quoted = (value: number | null | undefined) => (value ? tradePrice(String(value), close?.precision) : price)
  // 锁着时按钮不灰：减仓的单服务放行，开仓的单服务拒，原因写在条的右边（决策记录 0029 第 4 节）
  const blocked = !trading.connected
    ? t`未连接本机服务`
    : trading.last === null
      ? scope.accountId === trading.account?.id
        ? t`回放到第一笔成交后才有最新价`
        : t`图上还没有价格`
      : undefined
  const go = (side: 'buy' | 'sell') => {
    if (busy) return
    const code = instrumentCode(scope.instrument)
    const name = side === 'buy' ? t`买入` : t`卖出`
    confirmThen(host, ctx, notionalOf(qty, trading.last), {
      side,
      title: t`确认${name} ${code}`,
      lines: [t`${name} ${code} · 市价 ${qty}`, ...(trading.account ? [trading.account.name] : [])],
      run: () => {
        setBusy(true)
        void noteResult(ctx.instance.id, placeMarket(host.execution, scope, side, qty)).finally(() => setBusy(false))
      },
    })
  }
  return (
    <div
      className="kc-legend-row is-trade"
      role="group"
      aria-label={scope.accountId === trading.account?.id ? t`回放交易下单` : t`模拟盘下单`}
    >
      <button
        type="button"
        className="kc-trade-btn is-sell"
        title={
          blocked ??
          (trading.locked
            ? t({ message: `市价卖 ${qty}（交易已锁定：只许减仓）`, context: 'tooltip' })
            : t({ message: `市价卖 ${qty}`, context: 'tooltip' }))
        }
        disabled={blocked !== undefined}
        onClick={() => go('sell')}
      >
        {tradeButtonText('sell', quoted(book?.bid))}
      </button>
      <ChartTradeQty ctx={ctx} fallback={tradeQty(0, scope.instrument)} />
      <button
        type="button"
        className="kc-trade-btn is-buy"
        title={
          blocked ??
          (trading.locked
            ? t({ message: `市价买 ${qty}（交易已锁定：只许减仓）`, context: 'tooltip' })
            : t({ message: `市价买 ${qty}`, context: 'tooltip' }))
        }
        disabled={blocked !== undefined}
        onClick={() => go('buy')}
      >
        {tradeButtonText('buy', quoted(book?.ask))}
      </button>
      {note && (
        <span className="kc-trade-note" role="status">
          {note.text}
        </span>
      )}
    </div>
  )
}
