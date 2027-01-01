// SPDX-License-Identifier: AGPL-3.0-only
import type { Context2D, PaintInput, PaintPoint } from '../kit/paint/paint-protocol'
import { clickOrder, moved, CANCEL_ZONE, type DomAction } from '../ledger-tables/click-orders'

type Line = { id?: string; ticks: number; label: string; side: 'buy' | 'sell' }
export type HeatTrade = {
  enabled: boolean
  forceStop: boolean
  account: string | undefined
  lines: Line[]
  buy: string
  sell: string
  stop: string
  limit: string
  precision: number
}
type Area = { width: number; height: number; top: number; bottom: number; step: number }
type Touch = { bidTicks: number | null; askTicks: number | null }
type Pointer = Extract<PaintInput, { type: 'pointer' }>
type Press = PaintPoint & {
  drag: boolean
  target: { id: string; cancel: boolean; ticks: number } | Extract<DomAction, { type: 'place' }>
}
export class HeatOrders {
  private area: Area | null = null
  private hits: { id: string; ticks: number; y: number; left: number }[] = []
  private press: Press | null = null
  private seq = 0
  private dragY = 0
  reset() {
    this.area = null
    this.press = null
    this.hits = []
  }
  private ticks(y: number) {
    const a = this.area!
    return Math.round((a.top - (y / a.height) * (a.top - a.bottom)) * a.step)
  }
  private inside(p: PaintPoint) {
    return this.area && p.x >= 0 && p.x <= this.area.width && p.y >= 0 && p.y <= this.area.height
  }
  private hit(p: PaintPoint) {
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const h = this.hits[i]!
      if (Math.abs(h.y - p.y) <= (p.x >= h.left ? 8 : 3)) return h
    }
    return undefined
  }
  private order(p: PaintPoint, sell: boolean, trade: HeatTrade, touch: Touch) {
    const point = { column: sell ? 'asks' : 'bids', ticks: this.ticks(p.y), ...touch }
    const chosen = clickOrder(point)
    if (chosen && trade.forceStop) chosen.kind = 'stop'
    // 按住 V 时价位可能在不能挂止损的那一侧：不发必被拒的单，由主线程说明
    return { ...point, requireValidStop: trade.forceStop, ...(chosen ? { chosen } : {}) }
  }
  input(p: Pointer, trade: HeatTrade, touch: Touch, emit: (action: DomAction) => void) {
    if (p.phase === 'down') {
      this.press = null
      if (!this.inside(p)) return false
      const line = this.hit(p)
      this.press = {
        x: p.x,
        y: p.y,
        drag: false,
        target: line
          ? { id: line.id, ticks: line.ticks, cancel: p.x >= this.area!.width - CANCEL_ZONE }
          : { type: 'place', seq: 0, ...this.order(p, p.button === 'secondary', trade, touch) },
      }
      return !!line
    }
    const press = this.press
    if (!press) return false
    const target = press.target,
      line = 'id' in target
    if (p.phase === 'leave') {
      this.press = null
      return line
    }
    press.drag ||= moved(press, p)
    if (line && press.drag && !target.cancel) this.dragY = p.y
    if (p.phase === 'up') {
      this.press = null
      if (!this.inside(p)) return line
      if (!line) {
        if (!press.drag) emit({ ...target, seq: ++this.seq })
      } else if (target.cancel) {
        if (!press.drag) emit({ type: 'cancel', ids: [target.id], seq: ++this.seq })
      } else if (press.drag) {
        const ticks = this.ticks(p.y)
        if (ticks !== target.ticks) emit({ type: 'move', ids: [target.id], ticks, seq: ++this.seq })
      }
    }
    return line || (p.phase === 'move' && !press.drag)
  }
  draw(
    g: Context2D,
    area: Area,
    view: {
      trade?: HeatTrade
      font: string
      tick: number
      colors: { axisInk: string; bid: string; ask: string; crosshair: string }
    },
    cursor: PaintPoint | null,
    touch: Touch,
  ) {
    this.area = area
    this.hits = []
    const trade = view.trade
    if (!trade) return
    const { width, height, top, bottom, step } = area
    g.save()
    g.font = view.font
    g.textAlign = 'right'
    g.textBaseline = 'middle'
    const line = (y: number, text: string, color: string) => {
      const left = width - g.measureText(text).width - 10
      g.fillStyle = color
      g.fillRect(0, y, width, 1)
      g.fillRect(left, y - 8, width - left, 16)
      g.fillStyle = view.colors.axisInk
      g.fillText(text, width - 5, y)
      return left
    }
    for (const item of trade.lines) {
      const dragging =
        this.press?.drag && 'id' in this.press.target && this.press.target.id === item.id && !this.press.target.cancel
      const ticks = dragging ? this.ticks(this.dragY) : item.ticks
      const y = ((top - ticks / step) / (top - bottom)) * height
      if (y < 0 || y > height) continue
      const left = line(
        y,
        item.label +
          (dragging ? ' ' + (ticks * view.tick).toFixed(trade.precision) : item.id && trade.enabled ? '  ✕' : ''),
        item.side === 'buy' ? view.colors.bid : view.colors.ask,
      )
      if (item.id) this.hits.push({ id: item.id, ticks: item.ticks, y, left })
    }
    if (trade.enabled && cursor && this.inside(cursor) && !this.hit(cursor) && !this.press?.drag) {
      const labels = []
      for (const sell of [false, true]) {
        const point = this.order(cursor, sell, trade, touch)
        if (point.chosen)
          labels.push(
            (sell ? trade.sell : trade.buy) +
              (point.chosen.kind === 'stop' ? trade.stop : trade.limit) +
              ' ' +
              (point.ticks * view.tick).toFixed(trade.precision),
          )
      }
      if (labels.length) line(cursor.y, labels.join('   '), view.colors.crosshair)
    }
    g.restore()
  }
}
