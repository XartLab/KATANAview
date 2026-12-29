// SPDX-License-Identifier: AGPL-3.0-only
import { taCore } from 'oakscriptjs'
import { barEndTime } from './bar-time'
import { ema, source } from './moving-averages'
import { AMBER, BLUE, CYAN, fade, int, line, MUTED, n, ORANGE, out, upDown, VIOLET } from './study-kit'
import type { MarkDot, MarkEdge, MarkRect, StudyDef, StudyHud } from './types'

// OpenMarket Cookbook W11、W09（https://openmarket.xyz/wrun/cookbook/overview，见对齐表）。
// 双线默认周期跟两均线交叉一致。着色交给 barPaint，后挂的非空颜色优先。
export const TREND_CANDLES: StudyDef = {
  id: 'trend-candles',
  title: 'Trend candles',
  short: 'Trend candles',
  overlay: true,
  precision: null,
  inputs: [int('fast', 'Fast EMA', 9, 2), int('slow', 'Slow EMA', 18, 2)],
  notes: [
    ['up', 'Up · {n} bars'],
    ['down', 'Down · {n} bars'],
    ['middle', 'Between · {n} bars'],
  ],
  compute(bars, inputs, env) {
    const close = source(bars, 'close')
    const fast = ema(close, n(inputs, 'fast'))
    const slow = ema(close, n(inputs, 'slow'))
    const colors = { ...upDown(env), middle: AMBER }
    const dots: MarkDot[] = []
    const hud: StudyHud[] = []
    // 相同状态与根数共用一张只读卡，逐笔重算时避免为每根创建一套标题和插值参数。
    const cards: Record<keyof typeof colors, StudyHud[]> = { up: [], down: [], middle: [] }
    let previous: keyof typeof colors | undefined
    let count = 0
    const barColors = bars.map((bar, index) => {
      const a = fast[index]!
      const b = slow[index]!
      const state = bar.close > Math.max(a, b) ? 'up' : bar.close < Math.min(a, b) ? 'down' : 'middle'
      const color = colors[state]
      if (previous && state !== previous && state !== 'middle') {
        const up = state === 'up'
        dots.push({ index, price: up ? bar.low : bar.high, offset: up ? 7 : -7, size: 5, color })
      }
      count = state === previous ? count + 1 : 1
      previous = state
      const card = (cards[state][count] ??= {
        anchor: 'top-right',
        title: `${state === 'middle' ? 'Between' : state === 'up' ? 'Up' : 'Down'} · ${count} bars`,
        titleId: `study.trend-candles.text.${state}`,
        titleValues: { n: count },
        tiles: [],
      })
      hud.push(card)
      return color
    })
    return out([line('fast', 'Fast EMA', fast, CYAN, { width: 2 }), line('slow', 'Slow EMA', slow, VIOLET)], {
      marks: { barColors, dots },
      hud,
    })
  },
}

// 活跃区按突破价从远到近排，收盘只检查最靠近的一端。区间只在确认时插入一次，突破时移出一次。
function insertZone(active: MarkRect[], zone: MarkRect, supply: boolean) {
  let lo = 0
  let hi = active.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (supply ? active[mid].top > zone.top : active[mid].bottom < zone.bottom) lo = mid + 1
    else hi = mid
  }
  active.splice(lo, 0, zone)
}

export const SUPPLY_DEMAND_ZONES: StudyDef = {
  id: 'supply-demand-zones',
  title: 'Supply and demand zones',
  short: 'Supply and demand',
  overlay: true,
  precision: null,
  clock: 'minute',
  // 区宽取摆动根影线。没有影线时在高低范围内留一跳。
  inputs: [int('left', 'Bars on the left', 8), int('right', 'Bars to confirm', 8)],
  notes: [['waiting', 'Waiting for a confirmed swing']],
  compute(bars, inputs, env) {
    const left = n(inputs, 'left')
    const right = n(inputs, 'right')
    const last = bars.at(-1)
    const rects: MarkRect[] = []
    const dots: MarkDot[] = []
    const edges: MarkEdge[] = []
    // 有图表时钟时，未收线的尾柱不能确认或击穿区间。无固定周期时等下一根。
    const open = last && env.now !== undefined && (!env.intervalMs || env.now < barEndTime(last.time, env.intervalMs))
    const end = bars.length - (open ? 1 : 0)
    const collect = (supply: boolean) => {
      const pivots = supply
        ? taCore.pivothigh(
            bars.map((bar) => bar.high),
            left,
            right,
          )
        : taCore.pivotlow(
            bars.map((bar) => bar.low),
            left,
            right,
          )
      const active: MarkRect[] = []
      const color = supply ? ORANGE : BLUE
      const fill = fade(color, 0.1)
      for (let i = left + right; i < end; i++) {
        const { close } = bars[i]
        while (active.length) {
          const zone = active[active.length - 1]
          if (supply ? close <= zone.top : close >= zone.bottom) break
          active.pop()
          zone.to = i
          zone.border = MUTED
          zone.fill = fade(MUTED, 0.06)
          dots.push({ index: i, price: supply ? zone.top : zone.bottom, size: 4, color })
        }
        const price = pivots[i]
        if (!Number.isFinite(price)) continue
        const bar = bars[i - right]
        const top = supply ? price : Math.min(bar.high, Math.max(price + env.tick, Math.min(bar.open, bar.close)))
        const bottom = supply ? Math.max(bar.low, Math.min(price - env.tick, Math.max(bar.open, bar.close))) : price
        const zone = { from: i, to: null, top, bottom, below: true, border: color, fill }
        rects.push(zone)
        insertZone(active, zone, supply)
      }
      if (!last) return
      for (let i = active.length - 1; i >= 0; i--) {
        const price = supply ? active[i].top : active[i].bottom
        if (supply ? price < last.close : price > last.close) continue
        edges.push({ price, color, width: 1, length: 18, axis: true })
        break
      }
    }
    if (end > left + right) {
      collect(true)
      collect(false)
    }
    return out([], {
      marks: { rects, dots, edges },
      ...(rects.length ? {} : { notes: bars.map(() => ({ key: 'waiting', text: 'Waiting for a confirmed swing' })) }),
    })
  },
}
