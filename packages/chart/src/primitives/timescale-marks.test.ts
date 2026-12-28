// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_OPTIONS, type Bar, type TimescaleGroupStyle, type TimescaleMark } from '../model/types'
import {
  TIMESCALE_BAND,
  TIMESCALE_GROUP_PREFIX,
  TIMESCALE_MARK_PREFIX,
  timescaleGroupIds,
  timescaleMarksPrimitive,
} from './timescale-marks'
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
function scope(
  visible = { from: 0, to: 5 },
  measure: (text: string) => number = (text) => text.length * 5,
): { scope: PrimitiveScope; calls: Call[] } {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get: (target, key) => {
      if (key === 'measureText') return (text: string) => ({ width: measure(text) })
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
      covers: [],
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
  it('带颜色的说明：每段用自己的颜色画，不给的用牌的字色；hitInfo 拼成纯文本；内容一样的新数组不重画', () => {
    const item = timescaleMarksPrimitive()
    let updates = 0
    item.primitive.attached!({ requestUpdate: () => updates++ })
    const rich = () => ['2026-11-24 · 4 条', [{ text: '次日 ' }, { text: '+1.20%', color: '#ff0000', tabular: true }]]
    item.set([mark({ tooltip: rich() })])
    item.set([mark({ tooltip: rich() })])
    expect(updates).toBe(1)
    expect(item.primitive.describeHit!(`${TIMESCALE_MARK_PREFIX}a`)?.tooltip).toBe('2026-11-24 · 4 条\n次日 +1.20%')
    const view = scope()
    item.primitive.draw!(view.scope)
    item.primitive.hoverChanged!(`${TIMESCALE_MARK_PREFIX}a`)
    item.tip.draw!(view.scope)
    const texts = view.calls.filter((call) => call.kind === 'text')
    const styleOf = (text: string) => texts.find((call) => call.args[0] === text)?.style
    expect(styleOf('次日 ')).toBe(DEFAULT_OPTIONS.colors.crosshairLabelText)
    // tabular 的段逐字画：数字与符号都是红的。
    for (const char of ['+', '1', '.', '2', '0', '%']) expect(styleOf(char)).toBe('#ff0000')
  })
  it('tabular 的段里每个数字占同样宽（0–9 里最宽的那个）：窄的 1 跟宽的 8 占的格一样', () => {
    const item = timescaleMarksPrimitive()
    // 假字体：1 宽 2，别的数字宽 6，别的字宽 4。
    const measure = (text: string) =>
      text.split('').reduce((sum, char) => sum + (char === '1' ? 2 : /\d/.test(char) ? 6 : 4), 0)
    const xsOf = (digits: string) => {
      item.set([mark({ text: '', tooltip: [[{ text: digits, tabular: true }]] })])
      const view = scope(undefined, measure)
      item.primitive.draw!(view.scope)
      item.primitive.hoverChanged!(`${TIMESCALE_MARK_PREFIX}a`)
      item.tip.draw!(view.scope)
      return view.calls.filter((call) => call.kind === 'text').map((call) => call.args[1] as number)
    }
    const ones = xsOf('111')
    const eights = xsOf('888')
    expect(ones[1] - ones[0]).toBe(6)
    expect(ones[1] - ones[0]).toBe(eights[1] - eights[0])
  })

  describe('挤不下并成一簇（给了 TimescaleGroupStyle）', () => {
    // 假字体每个字宽 5：「99+」宽 15，加左右各 4 是 23，连背后错开的 2、外圈两边各 1 是 27；单个连环最宽 18。间距 = 27 + air。
    // 假画布柱距 40：air 16 时间距 43 > 40，相邻两根并；air 0 时间距 27 < 40，不并。
    const style = (patch: Partial<TimescaleGroupStyle> = {}): TimescaleGroupStyle => ({
      color: '#cccccc',
      textColor: '#000000',
      edge: '#777777',
      size: 14,
      font: 9,
      pad: 4,
      air: 16,
      tooltip: (members) => members.map((one) => one.id).join(' + '),
      ...patch,
    })
    const pair = () => [
      mark({ id: 'd1', time: 60_000, count: 4, text: '4' }),
      mark({ id: 'd2', time: 120_000, count: 5, text: '5' }),
    ]
    it('相邻两根挤不下：画一个写合计 9 的气泡（在两根中点），不画两个圆', () => {
      const item = timescaleMarksPrimitive()
      item.set(pair(), style())
      const view = scope()
      item.primitive.draw!(view.scope)
      expect(view.calls.filter((call) => call.kind === 'arc')).toHaveLength(0)
      const texts = view.calls.filter((call) => call.kind === 'text')
      expect(texts.map((call) => call.args[0])).toEqual(['9'])
      // 两根在 140 与 180，气泡写在中点 160，字是 textColor。
      expect(texts[0].args[1]).toBe(160)
      expect(texts[0].style).toBe('#000000')
      expect(view.calls.find((call) => call.kind === 'fill')!.style).toBe('#cccccc')
      expect(view.calls.find((call) => call.kind === 'stroke')!.style).toBe('#777777')
    })
    it('命中一簇给 mark:time-group: 加成员 id；describeHit 与悬停牌用宿主的 tooltip(成员)', () => {
      const item = timescaleMarksPrimitive()
      item.set(pair(), style())
      const view = scope()
      item.primitive.draw!(view.scope)
      const hit = item.primitive.hitTest!(160, 191)!
      expect(hit.id.startsWith(TIMESCALE_GROUP_PREFIX)).toBe(true)
      expect(timescaleGroupIds(hit.id)).toEqual(['d1', 'd2'])
      expect(timescaleGroupIds(`${TIMESCALE_MARK_PREFIX}d1`)).toBeNull()
      expect(item.primitive.describeHit!(hit.id)).toEqual({ tooltip: 'd1 + d2', value: null, time: 60_000 })
      item.primitive.hoverChanged!(hit.id)
      item.tip.draw!(view.scope)
      expect(view.calls.filter((call) => call.kind === 'text').map((call) => call.args[0])).toContain('d1 + d2')
    })
    it('间距够（air 0）不并；同一份标记柱距变大（放大、图变宽）自己拆开', () => {
      const loose = timescaleMarksPrimitive()
      loose.set(pair(), style({ air: 0 }))
      const a = scope()
      loose.primitive.draw!(a.scope)
      expect(a.calls.filter((call) => call.kind === 'arc')).toHaveLength(2)

      const item = timescaleMarksPrimitive()
      item.set(pair(), style())
      const wide = scope()
      item.primitive.draw!({ ...wide.scope, barSpacing: 80, x: (logical) => 100 + 80 * logical })
      expect(wide.calls.filter((call) => call.kind === 'arc')).toHaveLength(2)
      expect(item.primitive.hitTest!(180, 191)).toEqual({ id: `${TIMESCALE_MARK_PREFIX}d1`, cursor: 'pointer' })
      expect(item.primitive.hitTest!(260, 191)).toEqual({ id: `${TIMESCALE_MARK_PREFIX}d2`, cursor: 'pointer' })
    })
    it('合计到 100 写「99+」；没给 count 的算 1', () => {
      const item = timescaleMarksPrimitive()
      item.set([mark({ id: 'x', time: 60_000, count: 99 }), mark({ id: 'y', time: 120_000 })], style())
      const view = scope()
      item.primitive.draw!(view.scope)
      expect(view.calls.filter((call) => call.kind === 'text').map((call) => call.args[0])).toEqual(['99+'])
    })
    it('气泡外面描一圈 1px 的图背景色：跟背后的量柱、错开的那道边分得开', () => {
      const item = timescaleMarksPrimitive()
      item.set(pair(), style())
      const view = scope()
      item.primitive.draw!(view.scope)
      const strokes = view.calls.filter((call) => call.kind === 'stroke').map((call) => call.style)
      expect(strokes).toEqual(['#777777', DEFAULT_OPTIONS.colors.background])
    })
    it('气泡宽按等宽数字算：合计 11 与 88 的气泡一样宽（字形窄的 1 不让气泡变窄）', () => {
      // 假字体「1」宽 2、别的数字宽 6：按字形量「11」宽 4、「88」宽 12；等宽按 0–9 里最宽的 6 算，都是 12，加左右各 8 是 28。
      const narrow = (text: string) =>
        text.split('').reduce((sum, char) => sum + (char === '1' ? 2 : /\d/.test(char) ? 6 : 4), 0)
      const widthOf = (a: number, b: number) => {
        const item = timescaleMarksPrimitive()
        item.set(
          [mark({ id: 'd1', time: 60_000, count: a }), mark({ id: 'd2', time: 120_000, count: b })],
          style({ pad: 8 }),
        )
        const view = scope(undefined, narrow)
        item.primitive.draw!(view.scope)
        let left = 160
        let right = 160
        while (item.primitive.hitTest!(left - 1, 191)) left--
        while (item.primitive.hitTest!(right + 1, 191)) right++
        return right - left
      }
      expect(widthOf(5, 6)).toBe(widthOf(40, 48))
    })
    it('没给样子就不并（叠着画，跟原来一样）', () => {
      const item = timescaleMarksPrimitive()
      item.set(pair())
      const view = scope()
      item.primitive.draw!({ ...view.scope, barSpacing: 4, x: (logical) => 100 + 4 * logical })
      expect(view.calls.filter((call) => call.kind === 'arc')).toHaveLength(2)
    })
  })
  it('命中挑中心离指针最近的：外框放宽后跟邻居重叠的地方不被后画的那个抢走', () => {
    const item = timescaleMarksPrimitive()
    item.set([mark({ id: 'l', time: 60_000 }), mark({ id: 'r', time: 120_000 })])
    const view = scope()
    // 柱距 14：两个直径 14 的圆中心 114 与 128，外框放 3px 后在 118 到 124 之间两个都算命中。
    item.primitive.draw!({ ...view.scope, barSpacing: 14, x: (logical) => 100 + 14 * logical })
    expect(item.primitive.hitTest!(120, 191)).toEqual({ id: `${TIMESCALE_MARK_PREFIX}l`, cursor: 'pointer' })
    expect(item.primitive.hitTest!(122, 191)).toEqual({ id: `${TIMESCALE_MARK_PREFIX}r`, cursor: 'pointer' })
  })
})
