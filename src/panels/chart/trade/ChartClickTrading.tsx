// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ChartApi } from '@katanaview/chart'
import { pricePrecision } from '@katanaview/market/rules'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useInstanceFocus } from '../../kit/order/instance-focus'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import { useTopOfBook } from '../../kit/symbol/use-top-of-book'
import type { PanelContext } from '../../kit/types'
import { readSpecs } from '../../ledger-tables/ledger-view'
import { useLedgerRead } from '../../ledger-tables/use-ledger'
import { rescaledNow, useRescaled } from '../appearance/adjust-mode'
import type { PriceGrid } from '../shared'
import { useChartFeedState } from '../hud/feed-state'
import { bindChartClickInput } from './chart-click-input'
import { cursorOrders } from './order-layer/cursor-order-preview'
import { tradeStep } from './trade-inputs'
import { orderKind, selectCursorOrder } from './trade-menu'
import { priceText } from './trade-overlay'
import { useTradeScope } from './use-trade-scope'

type Props = { api: ChartApi; ctx: PanelContext; plot: HTMLElement; grid: PriceGrid }

export function ChartClickTrading({ api, ctx, plot, grid }: Props) {
  const { host, scope, trading } = useTradeScope(ctx)
  const managed = useInstanceFocus(host, ctx) !== undefined
  const rescaled = useRescaled(ctx)
  const specs = useLedgerRead(readSpecs)
  const step = tradeStep(grid, scope ? specs.get(scope.instrument)?.tickSize : undefined)
  const account = scope?.accountId
  const enabled = ctx.settings.chartClickTrading === true
  const [held, setHeld] = useState(false)
  // 行情断了最新价是旧的，挂限价还是止损会判错：跟快捷买卖一样停用
  const disconnected = useChartFeedState(ctx.instance.id) !== null
  const available = account !== undefined && !managed && !rescaled && !disconnected && step !== undefined
  const active = available && (enabled || held)
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  const book = useTopOfBook(
    active && resolved.state === 'ready' && account !== trading.account?.id ? resolved.feed : null,
    ctx.instance.symbol,
  )
  const { t } = useLingui()
  const tags = useRef<HTMLDivElement>(null)
  const [spot, setSpot] = useState<{ price: number; y: number } | null>(null)
  // 十字线可能吸附到柱价。只复用同一鼠标位置的读数，避免快速点击取到上一帧的价格。
  const pointer = useRef<PointerEvent | null>(null)
  const crosshair = useRef<number | null>(null)
  const orders = (price: number) =>
    step === undefined
      ? null
      : cursorOrders(
          price,
          trading.last === null ? null : Number(trading.last),
          priceText(step),
          book,
          ctx.settings.chartClickMode === 'fixed',
          ctx.settings.chartStopType === 'stop_limit',
        )
  const orderAt = useEffectEvent((event: PointerEvent) => {
    if (!available || (event.target as Element).tagName !== 'CANVAS') return null
    const box = api.element.getBoundingClientRect()
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    const main = api.panes()[0]
    if (
      !main ||
      main.collapsed ||
      y < main.top ||
      y >= main.top + main.height ||
      api.regionAt(x, y).kind !== 'plot' ||
      api.hitAt(x, y) !== null ||
      !api.visiblePriceRange()
    )
      return null
    const label = tags.current?.getBoundingClientRect()
    if (
      label &&
      event.clientX >= label.left &&
      event.clientX <= label.right &&
      event.clientY >= label.top &&
      event.clientY <= label.bottom
    )
      return null
    const here = pointer.current?.clientX === event.clientX && pointer.current.clientY === event.clientY
    const price = (here ? crosshair.current : null) ?? api.coordinateToPrice(y - main.top, main.id)
    const order = price === null ? null : orders(price)?.[event.button === 0 ? 0 : 1]
    if (!order) return null
    return {
      key: `${order.side}|${order.orderType}|${order.price}`,
      run: () => selectCursorOrder(host, ctx, order, step, rescaledNow(host, ctx)),
    }
  })
  useEffect(() => {
    if (!available) return
    return bindChartClickInput(plot, api.element, { enabled, onHold: setHeld, orderAt: (event) => orderAt(event) })
  }, [api, plot, enabled, available, account])
  useEffect(() => {
    if (!active) return
    const track = (event: PointerEvent) => {
      pointer.current = event
      crosshair.current = null
    }
    api.element.addEventListener('pointermove', track, true)
    const stop = api.subscribeCrosshair(({ external, pane, price, y }) => {
      const next = !external && pane === 'main' && y !== null && price !== null ? { price, y } : null
      crosshair.current = next?.price ?? null
      setSpot(next)
    })
    return () => {
      stop()
      api.element.removeEventListener('pointermove', track, true)
      pointer.current = null
      crosshair.current = null
      setSpot(null)
    }
  }, [api, active])
  if (!active || !spot) return null
  const pair = orders(spot.price)
  if (!pair) return null
  const precision = Math.max(pricePrecision(grid), api.options().precision ?? 0)
  return (
    <div
      ref={tags}
      style={{
        position: 'absolute',
        top: spot.y,
        left: api.panes()[0]?.left ?? 0,
        transform: 'translateY(-50%)',
        display: 'flex',
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
        fontSize: 'var(--text-caption)',
        fontVariantNumeric: 'tabular-nums',
        color: 'var(--bg-000)',
      }}
    >
      {pair.map(({ side, orderType, price }, index) => (
        <span
          key={side}
          style={{ background: side === 'buy' ? 'var(--signal-green)' : 'var(--signal-red)', paddingInline: 4 }}
        >
          {index === 0 ? t`左键` : t`右键`} {side === 'buy' ? t`买入` : t`卖出`}
          {orderKind(orderType)} {Number(price).toFixed(precision)}
        </span>
      ))}
    </div>
  )
}
