// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { formatBarTime, type ChartApi, type PrimitiveHost, type PrimitiveScope } from '@katanaview/chart'
import type { BacktestTrade } from '../../../connections/sources/research'
import { signed, tradeQuantity } from '../../kit/number-text'

export type StripTrade = Pick<
  BacktestTrade,
  'entryTime' | 'exitTime' | 'entryPrice' | 'exitPrice' | 'side' | 'pnl' | 'quantity' | 'open' | 'entryBar' | 'exitBar'
>

// 沿用交易白板的时间轴上沿。空仓只见细底线，持仓从入场柱中心连到平仓柱中心。
type Segment = { index: number; left: number; right: number; top: number; bottom: number }
const hitId = (index: number) => `holding-strip:${index}`

export function barIndex(bars: PrimitiveScope['bars'], time: number, hint: number | null) {
  if (hint !== null && bars[hint]?.time === time) return hint
  // 加载更早的历史后，回测的序号可能偏移，按实际开盘时间重新定位。
  let lo = 0
  let hi = bars.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (bars[mid].time <= time) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

function detail(scope: PrimitiveScope, segment: Segment, trade: StripTrade) {
  const { ctx, options, format } = scope
  const date = (time: number) => options.timeFormatter?.(time) ?? formatBarTime(time, options)
  const pnl = signed(trade.pnl)
  const lines = [
    `#${segment.index + 1}   ${trade.side === 'long' ? t`多` : t`空`} × ${tradeQuantity(trade.quantity)}     ${trade.open ? t`浮动盈亏` : t`盈亏`} ${pnl}`,
    t`开   ${date(trade.entryTime)}   @ ${format(trade.entryPrice)}`,
    trade.exitTime === null || trade.exitPrice === null
      ? t`持仓中`
      : t`平   ${date(trade.exitTime)}   @ ${format(trade.exitPrice)}`,
  ]
  ctx.font = options.font
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const pad = 6
  const line = 17
  const width = Math.min(scope.width, Math.max(...lines.map((text) => ctx.measureText(text).width)) + pad * 2)
  const height = line * lines.length + pad * 2
  const left = Math.max(0, Math.min(scope.width - width, (segment.left + segment.right - width) / 2))
  const top = Math.max(0, segment.top - height - pad)
  ctx.fillStyle = options.colors.crosshairLabel
  ctx.beginPath()
  ctx.roundRect(left, top, width, height, 3)
  ctx.fill()
  ctx.fillStyle = options.colors.crosshairLabelText
  lines.forEach((text, i) => ctx.fillText(text, left + pad, top + pad + line * (i + 0.5), width - pad * 2))
}

export function drawHoldingStrip(
  api: ChartApi,
  trades: readonly StripTrade[],
  selected: number | null,
  pick: (index: number) => void,
  /** 回放时只画这一刻以前开的仓。 */
  until = Number.POSITIVE_INFINITY,
): () => void {
  let host: PrimitiveHost | null = null
  let hovered: string | null = null
  let segments: Segment[] = []
  const detach = api.attachPrimitive({
    attached(next) {
      host = next
    },
    detached() {
      host = null
    },
    draw(scope) {
      const {
        bars,
        ctx,
        dpr,
        width,
        height,
        options: { colors },
      } = scope
      segments = []
      if (!bars.length) return
      const top = height - 11
      const bottom = height - 2
      const pixel = 1 / dpr
      const align = (x: number) => Math.round(x * dpr) / dpr
      ctx.save()
      ctx.scale(dpr, dpr)
      ctx.fillStyle = colors.grid
      ctx.fillRect(0, align((top + bottom) / 2), width, pixel)
      for (const [index, trade] of trades.entries()) {
        if (trade.entryTime > until) continue
        // 账户逐笔没有柱号，和原生成交标记一样，最新柱开盘之后的成交也落在这根柱上。
        if (trade.entryBar >= 0 && trade.entryTime > bars[bars.length - 1].time) continue
        if (trade.exitTime !== null && trade.exitTime < bars[0].time) continue
        const from = barIndex(bars, trade.entryTime, trade.entryBar)
        const to = trade.exitTime === null ? bars.length - 1 : barIndex(bars, trade.exitTime, trade.exitBar)
        const entry = align(scope.x(from))
        const exit = align(scope.x(to) + (trade.open ? scope.barSpacing / 2 : 0))
        // 同柱开平保留一个设备像素，相接的两笔之间留一条分隔线。
        const left = Math.max(0, entry)
        const right = Math.min(width, Math.max(entry + pixel, exit - 1))
        if (right <= left) continue
        const active = index === selected || hovered === hitId(index)
        const segment = { index, left, right, top, bottom }
        segments.push(segment)
        ctx.fillStyle = trade.pnl > 0 ? colors.up : trade.pnl < 0 ? colors.down : colors.textMuted
        ctx.globalAlpha = active ? 1 : 0.65
        ctx.fillRect(left, top + 2, right - left, bottom - top - 4)
        ctx.globalAlpha = 1
        // 入场端向上伸出表示多，向下表示空。未平仓不封右端。
        if (entry >= 0) ctx.fillRect(left, trade.side === 'long' ? top : top + 2, 1, bottom - top - 2)
        if (!trade.open && exit <= width) ctx.fillRect(right - pixel, top + 1, pixel, bottom - top - 2)
        if (active) {
          ctx.strokeStyle = colors.text
          ctx.lineWidth = 1
          ctx.strokeRect(left - 0.5, top + 0.5, right - left + 1, bottom - top - 1)
        }
      }
      const current = segments.find((segment) => hitId(segment.index) === hovered)
      if (current) detail(scope, current, trades[current.index])
      ctx.restore()
    },
    hitTest(x, y) {
      for (let i = segments.length - 1; i >= 0; i--) {
        const item = segments[i]
        if (x >= item.left && x <= item.right && y >= item.top && y <= item.bottom)
          return { id: hitId(item.index), cursor: 'pointer' }
      }
      return null
    },
    hoverChanged(id) {
      const next = id?.startsWith('holding-strip:') ? id : null
      if (hovered === next) return
      hovered = next
      host?.requestUpdate()
    },
  })
  const off = api.subscribeClick((event) => {
    const chosen = segments.find((item) => hitId(item.index) === event.hovered)
    if (chosen) pick(chosen.index)
  })
  return () => {
    off()
    detach()
  }
}
