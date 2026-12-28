// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_OPTIONS, type Bar, type SeriesMarker } from '../model/types'
import { seriesMarkersPrimitive } from './series-markers'
import { fillMarkersPrimitive } from './fill-markers'
import { mergeArrows } from './marker-layout'
import type { PrimitiveScope } from './primitive'

const bars: Bar[] = [0, 1, 2, 3].map((index) => ({
  time: index * 60_000,
  open: 10 + index,
  high: 12 + index,
  low: 8 + index,
  close: 11 + index,
  volume: 1,
}))

/** 一块假画布：只记下 fill 与 fillText 的次数，坐标换算用 x = 100 + 40 * 序号、y = 200 - 10 * 价。 */
function scope(): { scope: PrimitiveScope; fills: () => number; texts: string[] } {
  let fills = 0
  const texts: string[] = []
  const ctx = new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'measureText'
          ? (text: string) => ({ width: text.length * 6 })
          : key === 'fill'
            ? () => fills++
            : key === 'fillText'
              ? (text: string) => texts.push(text)
              : () => {},
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D
  return {
    fills: () => fills,
    texts,
    scope: {
      ctx,
      dpr: 1,
      width: 400,
      height: 200,
      bars,
      visible: { from: 0, to: 3 },
      barSpacing: 40,
      options: DEFAULT_OPTIONS,
      precision: 2,
      now: 0,
      x: (logical) => 100 + 40 * logical,
      y: (price) => 200 - 10 * price,
      logicalAt: () => 0,
      priceAt: () => 0,
      column: (index) => 100 + 40 * index,
      format: String,
      overlayValues: () => [],
      legend: null,
      covers: [],
      studyShapes: () => [],
    },
  }
}

const marker = (patch: Partial<SeriesMarker> = {}): SeriesMarker => ({
  id: 'a',
  time: 60_000,
  position: 'belowBar',
  shape: 'arrowUp',
  color: '#00ff00',
  ...patch,
})

/** 标记层与说明牌层各画一遍（引擎里它们在两个叠放层）。 */
const drawAll = (item: ReturnType<typeof seriesMarkersPrimitive>, view: PrimitiveScope) => {
  item.primitive.draw!(view)
  item.tip.draw!(view)
}

describe('序列标记（#1820）', () => {
  it('画出来：每个标记一个形状，字写在形状外侧；比第一根还早的不画', () => {
    const item = seriesMarkersPrimitive()
    item.set([marker({ text: 'Buy' }), marker({ id: 'b', time: -1 })])
    const view = scope()
    item.primitive.draw!(view.scope)
    expect(view.fills()).toBe(1)
    expect(view.texts).toEqual(['Buy'])
  })

  it('命中：箭头所在的位置命中 mark:series:id，旁边没命中；belowBar 在低点之下、aboveBar 在高点之上', () => {
    const item = seriesMarkersPrimitive()
    item.set([marker(), marker({ id: 'up', time: 120_000, position: 'aboveBar', shape: 'circle' })])
    item.primitive.draw!(scope().scope)
    // 第 1 根低点 9：y = 110；形状在低点之下 4px 起、高 8px：y 在 114..122。
    expect(item.primitive.hitTest!(140, 118)).toMatchObject({ id: 'mark:series:a', cursor: 'pointer' })
    expect(item.primitive.hitTest!(140, 100)).toBeNull()
    // 第 2 根高点 14：y = 60；形状在其上 4px 起往上 8px：y 在 48..56。
    expect(item.primitive.hitTest!(180, 52)).toMatchObject({ id: 'mark:series:up' })
    expect(item.primitive.hitTest!(300, 52)).toBeNull()
  })

  it('同一根同一边的几个往外排，各命中各的', () => {
    const item = seriesMarkersPrimitive()
    item.set([marker({ id: 'one' }), marker({ id: 'two' })])
    item.primitive.draw!(scope().scope)
    expect(item.primitive.hitTest!(140, 118)?.id).toBe('mark:series:one')
    expect(item.primitive.hitTest!(140, 130)?.id).toBe('mark:series:two')
  })

  it('说明：tooltip 没有就用 text；value 取 atPrice 的价，别的取它指着那根的高点、低点或中点；time 是那根的开盘时间', () => {
    const item = seriesMarkersPrimitive()
    item.set([
      marker({ id: 'below', tooltip: 'T' }),
      marker({ id: 'above', position: 'aboveBar', text: 'X' }),
      marker({ id: 'in', position: 'inBar' }),
      marker({ id: 'at', position: 'atPriceTop', price: 12.5, time: 150_000 }),
    ])
    item.primitive.draw!(scope().scope)
    expect(item.primitive.describeHit!('mark:series:below')).toEqual({ tooltip: 'T', value: 9, time: 60_000 })
    expect(item.primitive.describeHit!('mark:series:above')).toEqual({ tooltip: 'X', value: 13, time: 60_000 })
    expect(item.primitive.describeHit!('mark:series:in')).toEqual({ tooltip: null, value: 11, time: 60_000 })
    expect(item.primitive.describeHit!('mark:series:at')).toEqual({ tooltip: null, value: 12.5, time: 120_000 })
    expect(item.primitive.describeHit!('mark:series:nope')).toBeNull()
    expect(item.primitive.describeHit!('other:a')).toBeNull()
  })

  it('悬停：命中的标记有 tooltip 就多画一块说明牌；移开就没了', () => {
    const item = seriesMarkersPrimitive()
    item.set([marker({ tooltip: 'Engulfing' })])
    const plain = scope()
    drawAll(item, plain.scope)
    item.primitive.hoverChanged!('mark:series:a')
    const hover = scope()
    drawAll(item, hover.scope)
    expect(hover.texts).toEqual(['Engulfing'])
    expect(plain.texts).toEqual([])
    item.primitive.hoverChanged!(null)
    const after = scope()
    drawAll(item, after.scope)
    expect(after.texts).toEqual([])
  })

  it('说明牌与图例相交时翻到另一侧', () => {
    const item = seriesMarkersPrimitive()
    item.set([marker({ id: 'hi', time: 120_000, position: 'aboveBar', tooltip: 'Tip' })])
    const rects = (legend: PrimitiveScope['legend']) => {
      const view = scope()
      const calls: number[][] = []
      const ctx = view.scope.ctx as unknown as { roundRect?: unknown }
      ctx.roundRect = undefined
      const proxied = new Proxy(view.scope.ctx, {
        get: (target, key) =>
          key === 'roundRect' ? (...args: number[]) => calls.push(args) : (target as never)[key as never],
      })
      item.primitive.draw!({ ...view.scope, ctx: proxied, legend })
      item.primitive.hoverChanged!('mark:series:hi')
      item.tip.draw!({ ...view.scope, ctx: proxied, legend })
      item.primitive.hoverChanged!(null)
      return calls[0]
    }
    const free = rects(null)
    // 第 2 根高点 14 在 y = 60，形状在其上，说明牌默认在形状之上；图例盖住那一块就翻到下面。
    const flipped = rects({ left: 0, top: 0, right: 400, bottom: free[1] / 1 + 30 })
    expect(flipped[1]).toBeGreaterThan(free[1])
  })

  it('只排可见那一段：时间在可见范围之外很远的标记不画，也不影响别的；乱序给也按时间排', () => {
    const item = seriesMarkersPrimitive()
    item.set([marker({ id: 'z', time: 180_000 }), marker({ id: 'a', time: 60_000 })])
    expect(item.markers().map((one) => one.id)).toEqual(['a', 'z'])
    const view = scope()
    view.scope.visible = { from: 0, to: 1 }
    item.primitive.draw!(view.scope)
    expect(item.primitive.hitTest!(140, 118)?.id).toBe('mark:series:a')
    expect(item.primitive.hitTest!(220, 118)).toBeNull()
  })

  it('叠放按位置分开：aboveBar 的叠放不推开同一根上的 atPriceTop', () => {
    const item = seriesMarkersPrimitive()
    item.set([
      marker({ id: 'a1', position: 'aboveBar', shape: 'circle' }),
      marker({ id: 'a2', position: 'aboveBar', shape: 'circle' }),
      marker({ id: 'p', position: 'atPriceTop', price: 10, shape: 'circle' }),
    ])
    item.primitive.draw!(scope().scope)
    // 第 1 根 price 10 在 y = 100：atPriceTop 形状在其上 4px 起：y 在 88..96，不被上面两个推开。
    expect(item.primitive.hitTest!(140, 92)?.id).toBe('mark:series:p')
  })

  it('不合规的丢掉：atPrice 没给价、时间不是数、id 为空', () => {
    const item = seriesMarkersPrimitive()
    item.set([
      marker({ id: 'x', position: 'atPriceBottom' }),
      marker({ id: 'y', time: Number.NaN }),
      marker({ id: '' }),
      marker({ id: 'ok' }),
    ])
    expect(item.markers().map((one) => one.id)).toEqual(['ok'])
  })
})

it('密集箭头让开邻柱，放大后恢复每次成交的命中', () => {
  const item = seriesMarkersPrimitive()
  const compact = (n: number) => `${n} fills`
  item.set([marker({ compact }), marker({ compact, id: 'b', time: 120_000 })])
  const dense = scope()
  drawAll(item, { ...dense.scope, barSpacing: 3, x: (index) => 100 + 3 * index })
  expect(dense.fills()).toBe(1)
  expect(item.primitive.hitTest!(103, 128)?.id).toBe('mark:series:a')
  expect(item.primitive.hitTest!(103, 118)).toBeNull()
  expect(item.primitive.describeHit!('mark:series:a')?.tooltip).toBe('2 fills')
  const wide = scope()
  drawAll(item, wide.scope)
  expect(wide.fills()).toBe(2)
  expect(item.primitive.hitTest!(180, 108)?.id).toBe('mark:series:b')
})

it('同柱两种成交分开命中，成交合并按实际笔数，放大重算', () => {
  expect(mergeArrows(14.9, 10)).toBe(true)
  expect(mergeArrows(15, 10)).toBe(false)
  const series = seriesMarkersPrimitive()
  const account = fillMarkersPrimitive(undefined, series)
  const compact = (n: number) => `${n} fills`
  series.set([marker({ compact, hollow: true })])
  const buy = { id: 'b', time: 60_000, price: 11, side: 'buy' as const, text: '', compact, tooltip: '1 @ 11' }
  account.set([buy, { ...buy, time: 120_000, id: 'c', count: 2 }])
  const view = scope()
  const dense = { ...view.scope, barSpacing: 3, x: (i: number) => 100 + 3 * i, column: (i: number) => 100 + 3 * i }
  drawAll(series, dense)
  account.primitive.draw!(dense)
  expect(series.primitive.hitTest!(103, 128)?.id).toBe('mark:series:a')
  expect(account.primitive.hitTest!(103, 128)).toBeNull()
  expect(account.primitive.hitTest!(103, 141)?.id).toBe('fill:b')
  account.primitive.hoverChanged!('fill:b')
  account.tip.draw!(dense)
  expect(view.texts).toContain('3 fills')
  drawAll(series, view.scope)
  account.primitive.draw!(view.scope)
  account.tip.draw!(view.scope)
  expect(view.texts).toContain('1 @ 11')
})

it('极值价格标注挡住箭头时，命中跟着箭头外移', () => {
  const item = seriesMarkersPrimitive()
  item.set([marker({ compact: String })])
  const view = scope()
  drawAll(item, { ...view.scope, labels: [{ left: 120, right: 165, top: 113, bottom: 129 }] })
  expect(item.primitive.hitTest!(140, 118)).toBeNull()
  expect(item.primitive.hitTest!(140, 137)?.id).toBe('mark:series:a')
})
