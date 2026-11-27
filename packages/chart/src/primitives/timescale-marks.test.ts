// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_OPTIONS, type Bar, type TimescaleMark } from '../model/types'
import { TIMESCALE_BAND, TIMESCALE_MARK_PREFIX, timescaleMarksPrimitive } from './timescale-marks'
import type { PrimitiveScope } from './primitive'

const bars: Bar[] = [0, 1, 2, 3, 4, 5].map((index) => ({
  time: index * 60_000,
  open: 10,
  high: 12,
  low: 8,
  close: 11,
  volume: 1,
}))

type Call = { kind: 'arc' | 'rect' | 'fill' | 'stroke' | 'text'; args: unknown[]; style: unknown }

/** 一块假画布：记下 arc / rect / fill / stroke / fillText 的调用与当时的 fillStyle、strokeStyle；坐标换算 x = 100 + 40 * 序号。 */
function scope(visible = { from: 0, to: 5 }): { scope: PrimitiveScope; calls: Call[] } {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get: (target, key) => {
      if (key === 'measureText') return (text: string) => ({ width: text.length * 5 })
      if (key === 'arc' || key === 'rect')
        return (...args: unknown[]) => calls.push({ kind: key, args, style: undefined })
      if (key === 'fill') return () => calls.push({ kind: 'fill', args: [], style: target.fillStyle })
      if (key === 'stroke') return () => calls.push({ kind: 'stroke', args: [], style: target.strokeStyle })
      if (key === 'fillText') return (...args: unknown[]) => calls.push({ kind: 'text', args, style: target.fillStyle })
      if (key in target) return target[key as string]
      return () => {}
    },
    set: (target, key, value) => {
      target[key as string] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return {
    calls,
    scope: {
      ctx,
      dpr: 1,
      width: 400,
      height: 200,
      bars,
      visible,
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
      studyShapes: () => [],
    },
  }
}

const mark = (patch: Partial<TimescaleMark> = {}): TimescaleMark => ({
  id: 'a',
  time: 60_000,
  color: '#00ff00',
  shape: 'circle',
  size: 14,
  text: '4',
  tooltip: 'tip',
  ...patch,
})

describe('时间轴标记（#2189）', () => {
  it('画在主图最下面的 18px 带里：圆心 y = 窗格高 - 9，x 是那一根的中线，字写在圆里', () => {
    const item = timescaleMarksPrimitive()
    item.set([mark()])
    const view = scope()
    item.primitive.draw!(view.scope)
    const arc = view.calls.find((call) => call.kind === 'arc')!
    expect(arc.args).toEqual([140, 200 - TIMESCALE_BAND / 2, 7, 0, Math.PI * 2])
    expect(view.calls.find((call) => call.kind === 'text')!.args).toEqual(['4', 140, 191.5])
    expect(view.calls.find((call) => call.kind === 'fill')!.style).toBe('#00ff00')
  })
  it('方块画 rect；空心只描边不填；ring 在外面再描一圈（半径多 1px）', () => {
    const item = timescaleMarksPrimitive()
    item.set([
      mark({ id: 's', shape: 'square', time: 0 }),
      mark({ id: 'h', hollow: true, time: 60_000, text: '' }),
      mark({ id: 'r', ring: true, ringColor: '#888888', time: 120_000, text: '' }),
    ])
    const view = scope()
    item.primitive.draw!(view.scope)
    expect(view.calls.filter((call) => call.kind === 'rect')).toHaveLength(1)
    // 圆：空心 1 个（只 stroke）、带环的 2 个 arc（填充 + 环）
    expect(view.calls.filter((call) => call.kind === 'arc').map((call) => call.args[2])).toEqual([7 - 0.5, 7, 7.5])
    // 填充：方块与带环的圆两次；空心没有
    expect(view.calls.filter((call) => call.kind === 'fill')).toHaveLength(2)
    expect(view.calls.filter((call) => call.kind === 'stroke').map((call) => call.style)).toEqual([
      '#00ff00',
      '#888888',
    ])
  })
  it('直径夹在 6 到 16 之间：带高放得下', () => {
    const item = timescaleMarksPrimitive()
    item.set([mark({ id: 'big', size: 40, time: 0 }), mark({ id: 'small', size: 1, time: 60_000 })])
    const view = scope()
    item.primitive.draw!(view.scope)
    expect(view.calls.filter((call) => call.kind === 'arc').map((call) => call.args[2])).toEqual([8, 3])
  })
  it('只画可见的那一段：比第一根早的不画，远在可见范围之外的不画', () => {
    const item = timescaleMarksPrimitive()
    item.set([mark({ id: 'early', time: -1 }), mark({ id: 'in', time: 120_000 }), mark({ id: 'far', time: 300_000 })])
    const view = scope({ from: 1, to: 2 })
    item.primitive.draw!(view.scope)
    expect(view.calls.filter((call) => call.kind === 'arc')).toHaveLength(1)
  })
  it('命中：落在标记外框往外 3px 内给 mark:time:id，光标变手指；describeHit 给说明与那一根的时间，没有价', () => {
    const item = timescaleMarksPrimitive()
    item.set([mark({ tooltip: '2026-11-24 · 4 条' })])
    item.primitive.draw!(scope().scope)
    expect(item.primitive.hitTest!(140, 191)).toEqual({ id: `${TIMESCALE_MARK_PREFIX}a`, cursor: 'pointer' })
    expect(item.primitive.hitTest!(140 + 7 + 3, 191)).not.toBeNull()
    expect(item.primitive.hitTest!(140 + 7 + 4, 191)).toBeNull()
    expect(item.primitive.hitTest!(140, 150)).toBeNull()
    expect(item.primitive.describeHit!(`${TIMESCALE_MARK_PREFIX}a`)).toEqual({
      tooltip: '2026-11-24 · 4 条',
      value: null,
      time: 60_000,
    })
    expect(item.primitive.describeHit!('mark:series:a')).toBeNull()
    expect(item.primitive.describeHit!(`${TIMESCALE_MARK_PREFIX}nope`)).toBeNull()
  })
  it('整份替换：换了一份旧的消失；内容没变不重画；没有时间或 id 的丢掉', () => {
    const item = timescaleMarksPrimitive()
    let updates = 0
    item.primitive.attached!({ requestUpdate: () => updates++ })
    item.set([mark()])
    item.set([mark()])
    expect(updates).toBe(1)
    item.set([mark({ id: 'b' })])
    expect(updates).toBe(2)
    item.set([mark({ id: '' }), mark({ id: 'x', time: Number.NaN })])
    const view = scope()
    item.primitive.draw!(view.scope)
    expect(view.calls).toEqual([])
    expect(item.primitive.describeHit!(`${TIMESCALE_MARK_PREFIX}a`)).toBeNull()
  })
  it('悬停说明牌画在 top 层：悬停的那个有 tooltip 才出牌', () => {
    const item = timescaleMarksPrimitive()
    item.set([mark({ tooltip: '两行\n说明' }), mark({ id: 'quiet', time: 120_000, tooltip: '' })])
    expect(item.tip.layer).toBe('top')
    const view = scope()
    item.primitive.draw!(view.scope)
    item.primitive.hoverChanged!(`${TIMESCALE_MARK_PREFIX}quiet`)
    item.tip.draw!(view.scope)
    const textsAfterQuiet = view.calls.filter((call) => call.kind === 'text' && call.args[0] === '两行').length
    expect(textsAfterQuiet).toBe(0)
    item.primitive.hoverChanged!(`${TIMESCALE_MARK_PREFIX}a`)
    item.tip.draw!(view.scope)
    expect(view.calls.filter((call) => call.kind === 'text').map((call) => call.args[0])).toContain('两行')
    expect(view.calls.filter((call) => call.kind === 'text').map((call) => call.args[0])).toContain('说明')
  })
})
