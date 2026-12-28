// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_OPTIONS, type Bar } from '../model/types'
import { EVENT_FLAG_LANES, eventFlagTarget, eventFlagsPrimitive, type EventFlagItem } from './event-flags'
import type { PrimitiveScope } from './primitive'

const bars: Bar[] = Array.from({ length: 40 }, (_, i) => ({
  time: i,
  open: 1,
  high: 1,
  low: 1,
  close: 1,
  volume: 0,
}))

/** 假画布：字宽每字 6px，x = 10 * 序号，y = 200 - 10 * 价。 */
function scope(width = 400, height = 200) {
  const texts: string[] = []
  const ctx = new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'measureText'
          ? (text: string) => ({ width: text.length * 6 })
          : key === 'fillText'
            ? (text: string) => texts.push(text)
            : () => {},
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D
  const value: PrimitiveScope = {
    ctx,
    dpr: 1,
    width,
    height,
    bars,
    visible: { from: 0, to: bars.length - 1 },
    barSpacing: 10,
    options: DEFAULT_OPTIONS,
    precision: 2,
    now: 0,
    x: (logical) => 10 * logical,
    y: (price) => 200 - 10 * price,
    logicalAt: () => 0,
    priceAt: () => 0,
    column: (index) => 10 * index,
    format: String,
    overlayValues: () => [],
    legend: null,
    covers: [],
    studyShapes: () => [],
  }
  return { value, texts }
}

const item = (id: string, time: number, label = id): EventFlagItem => ({
  id,
  time,
  price: 1,
  label,
  at: `t${time}`,
  color: '#f00',
})

describe('事件旗可画层（#2423）', () => {
  it('同一根叠成一面写「+N」；悬停展开后逐条可点', () => {
    const flags = eventFlagsPrimitive()
    flags.set([item('0', 5, 'AI'), item('1', 5, 'Chip'), item('2', 5, 'Power')])
    const first = scope()
    flags.primitive.draw!(first.value)
    expect(first.texts).toEqual(['AI +2'])
    const head = flags.primitive.hitTest!(52, 8)!
    expect(eventFlagTarget(head.id)).toBe('0')

    flags.primitive.hoverChanged!(head.id)
    const open = scope()
    flags.tip.draw!(open.value)
    expect(open.texts).toEqual(['t5 AI', 't5 Chip', 't5 Power'])
    // 第二行：旗下沿 16，行高 18。
    const row = flags.tip.hitTest!(55, 16 + 18 + 9)!
    expect(eventFlagTarget(row.id)).toBe('1')
    // 指针挪到行上，列表不收。
    flags.primitive.hoverChanged!(row.id)
    const again = scope()
    flags.tip.draw!(again.value)
    expect(again.texts).toHaveLength(3)
    flags.primitive.hoverChanged!(null)
    expect(flags.tip.hitTest!(55, 43)).toBeNull()
  })

  it('挨得近的旗换道，道用完叠进左边最近的旗，一条不丢', () => {
    const flags = eventFlagsPrimitive()
    flags.set(Array.from({ length: EVENT_FLAG_LANES + 2 }, (_, i) => item(String(i), i, 'Sector')))
    const { value, texts } = scope()
    flags.primitive.draw!(value)
    expect(texts).toEqual(['Sector', 'Sector', 'Sector +2'])
  })

  it('列表比窗格高时分列，不截掉', () => {
    const flags = eventFlagsPrimitive()
    flags.set(Array.from({ length: 8 }, (_, i) => item(String(i), 5)))
    const drawn = scope(400, 80)
    flags.primitive.draw!(drawn.value)
    flags.primitive.hoverChanged!(flags.primitive.hitTest!(52, 8)!.id)
    const open = scope(400, 80)
    flags.tip.draw!(open.value)
    expect(open.texts).toHaveLength(8)
  })

  it('靠右的旗向左摆；缺价的虚线连到底，不当成 0；有旗时给顶上留出三道', () => {
    const flags = eventFlagsPrimitive()
    expect(flags.primitive.autoscaleMargins!(bars, 0, 39)).toBeNull()
    flags.set([{ ...item('0', 39, 'Late'), price: null }])
    flags.primitive.draw!(scope().value)
    expect(flags.primitive.hitTest!(391, 8)).toBeNull()
    expect(flags.primitive.hitTest!(380, 8)).not.toBeNull()
    expect(flags.primitive.autoscaleMargins!(bars, 0, 39)).toEqual({ above: 56, below: 0 })
  })

  it('窗格比旗还窄：旗收进窗格里，不伸出左边', () => {
    const flags = eventFlagsPrimitive()
    flags.set([item('0', 2, '模拟概念板块名字很长 +7.8% 龙头 模拟股份')])
    flags.primitive.draw!(scope(100, 180).value)
    expect(flags.primitive.hitTest!(0, 8)).not.toBeNull()
    expect(flags.primitive.hitTest!(-1, 8)).toBeNull()
    expect(flags.primitive.hitTest!(101, 8)).toBeNull()
  })

  it('二十条超出窗格宽高（300×180）：翻页，每一条都能在窗格里点到', () => {
    const flags = eventFlagsPrimitive()
    flags.set(
      Array.from({ length: 20 }, (_, i) => ({
        ...item(String(i), 5, `模拟概念板块${i} +7.8%`),
        at: '09:35',
        detail: '龙头 模拟股份',
      })),
    )
    const draw = () => {
      flags.primitive.draw!(scope(300, 180).value)
      flags.tip.draw!(scope(300, 180).value)
    }
    draw()
    flags.primitive.hoverChanged!(flags.primitive.hitTest!(52, 8)!.id)
    draw()
    const reached = new Set<string>()
    for (let turn = 0; turn < 20; turn++) {
      let pager: { id: string; x: number; y: number } | null = null
      for (let y = 0; y < 180; y += 3)
        for (let x = 0; x < 300; x += 3) {
          const hit = flags.tip.hitTest!(x, y)
          if (!hit) continue
          const target = eventFlagTarget(hit.id)
          if (target !== null) reached.add(target)
          else if (hit.id.startsWith('mark:flag-page:')) pager = { id: hit.id, x, y }
        }
      if (!pager || reached.size === 20) break
      // 指针停在翻页行上点一下：列表不收，换下一页。
      flags.primitive.hoverChanged!(pager.id)
      expect(flags.click(pager.id)).toBe(true)
      draw()
    }
    expect(reached.size).toBe(20)
    expect(flags.click('mark:flag-row:3')).toBe(false)
  })
})
