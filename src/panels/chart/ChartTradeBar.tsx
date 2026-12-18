// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useState } from 'react'
import { formatAxisPrice } from '@katanaview/chart'
import type { PanelContext } from '../kit/types'
import { confirmThen, notionalOf } from '../kit/confirm-rule'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { Tooltip } from '../../ui/Tooltip'
import { ChartTradeQty } from './ChartTradeQty'
import { tradeSideLabel } from './trade-qty'
import { placeMarket, tradeQty } from './trade-actions'
import { useLastClose } from './last-close'
import { noteResult, useTradeNote } from '../kit/trade-note'
import { useTradeScope } from './use-trade-scope'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { useTopOfBook } from '../kit/use-top-of-book'

// 图例下面的快捷买卖（#253，照 TradingView 2026-12 版图左上角，用户 2026-12-18 截图 10、11）：实色的卖出块（价在上、「卖」在下）、
// 中间一个不带框的数量（点一下改，滚轮或 ↑↓ 加减一格，见 ChartTradeQty）、实色的买入块；悬停写「市价买 0.01」与快捷键 Shift+B / Shift+S。
// 颜色用我们的买卖语义（涨跌色），不照抄 TradingView 的红蓝。块上的价：卖写买一、买写卖一；回放没有盘口时两边写最新价，只是参考，成交价由撮合定。
// 下单（点块、按快捷键，快捷键经面板动作 quickTrade 递来）都按「超过这个名义价值要确认」那一条规则，经执行客户端发给服务里的网关；
// 被拒（锁着、没有最新价……）的原因写在条的右边。

// 块上的价跟价格轴、图例是同一种写法（图表自己的 formatAxisPrice：按品种精度、不带千分位）；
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
  const qty = scope ? tradeQty(ctx.settings.orderQty, scope.instrument) : ''
  // 锁着时按钮不灰：减仓的单服务放行，开仓的单服务拒，原因写在条的右边（决策记录 0029 第 4 节）
  const blocked = !trading.connected
    ? t`未连接本机服务`
    : trading.last === null
      ? scope?.accountId === trading.account?.id
        ? t`回放到第一笔成交后才有最新价`
        : t`图上还没有价格`
      : undefined
  const go = (side: 'buy' | 'sell') => {
    if (busy || !scope || blocked !== undefined) return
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
  const shortcut = useEffectEvent((side: 'buy' | 'sell') => go(side))
  useEffect(
    () =>
      host.link.subscribe(ctx.instance.id, (message) => {
        if (message.type === 'quickTrade') shortcut(message.side)
      }),
    [host, ctx.instance.id],
  )
  if (!scope) return null
  const last = trading.last === null ? null : tradePrice(trading.last, close?.precision)
  const quoted = (value: number | null | undefined) => (value ? tradePrice(String(value), close?.precision) : last)
  const tile = (side: 'buy' | 'sell') => {
    const price = quoted(side === 'buy' ? book?.ask : book?.bid)
    const label =
      blocked ??
      (side === 'buy'
        ? trading.locked
          ? t({ message: `市价买 ${qty}（交易已锁定：只许减仓）`, context: 'tooltip' })
          : t({ message: `市价买 ${qty}`, context: 'tooltip' })
        : trading.locked
          ? t({ message: `市价卖 ${qty}（交易已锁定：只许减仓）`, context: 'tooltip' })
          : t({ message: `市价卖 ${qty}`, context: 'tooltip' }))
    return (
      <Tooltip label={label} hotkey={side === 'buy' ? 'chart.trade.buy' : 'chart.trade.sell'}>
        <button
          type="button"
          className={`kc-trade-tile is-${side}`}
          aria-label={label}
          disabled={blocked !== undefined}
          onClick={() => go(side)}
        >
          {price !== null && <span className="kc-trade-tile-price">{price}</span>}
          <span className="kc-trade-tile-side">{tradeSideLabel(side)}</span>
        </button>
      </Tooltip>
    )
  }
  return (
    <div
      className="kc-legend-row is-trade"
      role="group"
      aria-label={scope.accountId === trading.account?.id ? t`回放交易下单` : t`模拟盘下单`}
    >
      {tile('sell')}
      <ChartTradeQty ctx={ctx} fallback={tradeQty(0, scope.instrument)} instrument={scope.instrument} />
      {tile('buy')}
      {note && (
        <span className="kc-trade-note" role="status">
          {note.text}
        </span>
      )}
    </div>
  )
}
