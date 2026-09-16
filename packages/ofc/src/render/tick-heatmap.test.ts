// render/tick-heatmap.test.ts —— Tick · Heatmap（CERE-342）纯几何单测：chart-type 枚举 / 三个钳位 / 列排布（右对齐、放不下出屏）/
// 深度范围 / 以现价为中心的行网格（自动 · 手动行高 × 自动 · 手动聚合）/ 时间轴标签 / time ↔ x 映射。

import { describe, expect, it } from 'vitest'
import { OFC_DEFAULT_OPTIONS } from '../options'
import {
  CHART_TYPES,
  clampTickColumnWidth,
  clampTickGrouping,
  clampTickRowHeight,
  isChartType,
  layoutTickColumns,
  layoutTickRows,
  layoutTickTimeLabels,
  tickDepthRange,
  tickSlotAt,
  tickTimeAtX,
  tickTimeLabel,
  tickXForTime,
  TICK_COLUMN_WIDTH_DEFAULT,
  TICK_COLUMN_WIDTH_MAX,
  TICK_COLUMN_WIDTH_MIN,
  TICK_EMPTY_HALF_ROWS,
  TICK_GROUPING_AUTO,
  TICK_GROUPING_MAX,
  TICK_ROW_HEIGHT_AUTO,
  TICK_ROW_HEIGHT_MAX,
  TICK_ROW_HEIGHT_MIN,
  TICK_ROW_MIN_PX,
} from './tick-heatmap'

describe('chart type 枚举与出厂默认', () => {
  it('三种主图类型；引擎出厂 footprint、列宽 4、行高 / 聚合自动（options.ts 字面值与本模块常量一致）', () => {
    expect(CHART_TYPES).toEqual(['candle', 'footprint', 'tickHeatmap'])
    expect(isChartType('tickHeatmap')).toBe(true)
    expect(isChartType('heatmap')).toBe(false)
    expect(isChartType(3)).toBe(false)
    expect(OFC_DEFAULT_OPTIONS.chartType).toBe('footprint')
    expect(OFC_DEFAULT_OPTIONS.tickColumnWidth).toBe(TICK_COLUMN_WIDTH_DEFAULT)
    expect(OFC_DEFAULT_OPTIONS.tickRowHeight).toBe(TICK_ROW_HEIGHT_AUTO)
    expect(OFC_DEFAULT_OPTIONS.tickPriceGrouping).toBe(TICK_GROUPING_AUTO)
  })

  it('钳位：列宽 2–12 取整（非法回默认）；行高 ≤ 0 = 自动、否则 2–40；聚合 < 1 = 自动、否则 ≥ 1 取整 ≤ 上限', () => {
    expect(clampTickColumnWidth(NaN)).toBe(TICK_COLUMN_WIDTH_DEFAULT)
    expect(clampTickColumnWidth('8')).toBe(TICK_COLUMN_WIDTH_DEFAULT)
    expect(clampTickColumnWidth(1)).toBe(TICK_COLUMN_WIDTH_MIN)
    expect(clampTickColumnWidth(99)).toBe(TICK_COLUMN_WIDTH_MAX)
    expect(clampTickColumnWidth(5.4)).toBe(5)
    expect(clampTickRowHeight(0)).toBe(TICK_ROW_HEIGHT_AUTO)
    expect(clampTickRowHeight(-3)).toBe(TICK_ROW_HEIGHT_AUTO)
    expect(clampTickRowHeight(Infinity)).toBe(TICK_ROW_HEIGHT_AUTO)
    expect(clampTickRowHeight(1)).toBe(TICK_ROW_HEIGHT_MIN)
    expect(clampTickRowHeight(100)).toBe(TICK_ROW_HEIGHT_MAX)
    expect(clampTickRowHeight(7.6)).toBe(8)
    expect(clampTickGrouping(0)).toBe(TICK_GROUPING_AUTO)
    expect(clampTickGrouping(0.4)).toBe(TICK_GROUPING_AUTO)
    expect(clampTickGrouping(NaN)).toBe(TICK_GROUPING_AUTO)
    expect(clampTickGrouping(2.6)).toBe(3)
    expect(clampTickGrouping(1e9)).toBe(TICK_GROUPING_MAX)
  })
})

describe('layoutTickColumns：每 snapshot 一列、最新列贴右缘', () => {
  it('8 列 × 4px 右对齐到 plotW；slotX 单调；tickSlotAt 命中 / 出列', () => {
    const l = layoutTickColumns(8, 836, 4)
    expect(l).toMatchObject({ cols: 8, startIdx: 0, slotW: 4, x0: 804 })
    expect(l.slotX(0)).toBe(804)
    expect(l.slotX(7)).toBe(832)
    expect(tickSlotAt(804, l)).toBe(0)
    expect(tickSlotAt(835.9, l)).toBe(7)
    expect(tickSlotAt(803, l)).toBe(-1)
    expect(tickSlotAt(836, l)).toBe(-1)
  })

  it('放不下的最旧列出屏：300 列 × 4px 在 836px 里只留 209 列（startIdx 91，x0 = 0）；maxCols 另作硬上限', () => {
    const l = layoutTickColumns(300, 836, 4)
    expect(l).toMatchObject({ cols: 209, startIdx: 91, x0: 0 })
    const capped = layoutTickColumns(300, 836, 4, 100)
    expect(capped).toMatchObject({ cols: 100, startIdx: 200, x0: 436 })
  })

  it('0 列 → cols 0、x0 = plotW；列宽 ≤ 0 回默认 4', () => {
    expect(layoutTickColumns(0, 836, 4)).toMatchObject({ cols: 0, startIdx: 0, x0: 836 })
    expect(layoutTickColumns(3, 836, 0).slotW).toBe(TICK_COLUMN_WIDTH_DEFAULT)
    expect(tickSlotAt(10, layoutTickColumns(0, 836, 4))).toBe(-1)
  })
})

describe('tickDepthRange', () => {
  it('取可见列有挂单档的最低 / 最高价；零量档不算；无档 → null', () => {
    const c1 = { levels: new Map([[100.02, { bid: 0, ask: 5 }], [99.97, { bid: 3, ask: 0 }], [99.5, { bid: 0, ask: 0 }]]) }
    const c2 = { levels: new Map([[100.1, { bid: 0, ask: 1 }]]) }
    expect(tickDepthRange([c1, c2])).toEqual({ lo: 99.97, hi: 100.1 })
    expect(tickDepthRange([{ levels: new Map() }])).toBeNull()
    expect(tickDepthRange([])).toBeNull()
  })
})

describe('layoutTickRows：现价居中的行网格（Smart DOM 行高 / tick 聚合）', () => {
  const base = { plotH: 480, last: 100, tick: 0.01 }

  it('自动行高 + 自动聚合：深度半跨 10 tick → 上下各 10 行、共 21 行铺满绘图区，现价桶中心正好在 plotH / 2', () => {
    const g = layoutTickRows({ ...base, depth: { lo: 99.9, hi: 100.05 }, rowHeight: 0, grouping: 0 })
    expect(g.grouping).toBe(1)
    expect(g.step).toBeCloseTo(0.01, 12)
    expect(g.halfRows).toBe(10)
    expect(g.rows).toBe(21)
    expect(g.rowH).toBeCloseTo(480 / 21, 9)
    expect(g.center).toBeCloseTo(100, 9)
    expect(g.hi).toBeCloseTo(100.105, 9)
    expect(g.lo).toBeCloseTo(99.895, 9)
    expect(g.y(100)).toBeCloseTo(240, 9) // 现价居中
    expect(g.rowOf(100)).toBe(10)
    expect(g.rowOf(100.05)).toBe(5)
    expect(g.rowOf(99.9)).toBe(20)
    expect(g.rowOf(100.11)).toBe(-1)
    expect(g.rowOf(99.89)).toBe(-1)
    expect(g.rowOf(NaN)).toBe(-1)
    // y 与 priceAt 互逆；行 r 顶边 y = r × rowH 对应价 hi − r × step
    expect(g.priceAt(g.y(100.03))).toBeCloseTo(100.03, 9)
    expect(g.y(g.hi - 5 * g.step)).toBeCloseTo(5 * g.rowH, 9)
  })

  it('深度范围很宽（±5.00 = 500 tick）时自动抬高聚合倍数，保证行 ≥ TICK_ROW_MIN_PX', () => {
    const g = layoutTickRows({ ...base, depth: { lo: 95, hi: 105 }, rowHeight: 0, grouping: 0 })
    expect(g.grouping).toBe(5) // maxN = 119 行 → ceil(5 / 1.19) = 5
    expect(g.halfRows).toBe(100)
    expect(g.rows).toBe(201)
    expect(g.rowH).toBeGreaterThanOrEqual(TICK_ROW_MIN_PX)
    expect(g.y(100)).toBeCloseTo(240, 9)
    expect(g.rowOf(100)).toBe(100)
    expect(g.rowOf(100.05)).toBe(99) // 5 tick 一行
    expect(g.rowOf(100.02)).toBe(100) // round(10002 / 5) = 2000 = 同桶
  })

  it('手动行高 8px：行数 ≈ plotH / 8，现价桶中心距 plotH / 2 不超过半行；聚合自动时取能装下深度的最小倍数', () => {
    const narrow = layoutTickRows({ ...base, depth: { lo: 99.9, hi: 100.05 }, rowHeight: 8, grouping: 0 })
    expect(narrow.rowH).toBe(8)
    expect(narrow.halfRows).toBe(30)
    expect(narrow.rows).toBe(60)
    expect(narrow.grouping).toBe(1)
    expect(Math.abs(narrow.y(narrow.center) - 240)).toBeLessThanOrEqual(4 + 1e-6)
    const wide = layoutTickRows({ ...base, depth: { lo: 99, hi: 101 }, rowHeight: 8, grouping: 0 })
    expect(wide.grouping).toBe(4) // ceil(1.00 / (30 × 0.01))
    expect(wide.rowOf(99)).toBeLessThanOrEqual(59)
    expect(wide.rowOf(101)).toBeGreaterThanOrEqual(0)
  })

  it('手动聚合 5 + 自动行高：半跨 4 tick → 上下各 1 行、共 3 行；手动聚合 1 + 超宽深度 → 行数封顶（远端深度出屏）', () => {
    const coarse = layoutTickRows({ ...base, depth: { lo: 99.96, hi: 100.04 }, rowHeight: 0, grouping: 5 })
    expect(coarse.grouping).toBe(5)
    expect(coarse.rows).toBe(3)
    expect(coarse.rowH).toBe(160)
    expect(coarse.rowOf(100.04)).toBe(0)
    expect(coarse.rowOf(99.96)).toBe(2)
    const clipped = layoutTickRows({ ...base, depth: { lo: 90, hi: 110 }, rowHeight: 0, grouping: 1 })
    expect(clipped.grouping).toBe(1)
    expect(clipped.rows).toBe(239) // maxN 119
    expect(clipped.rowH).toBeGreaterThanOrEqual(TICK_ROW_MIN_PX)
    expect(clipped.rowOf(110)).toBe(-1)
  })

  it('无深度数据：现价上下各 TICK_EMPTY_HALF_ROWS 行；非法 tick 回 0.01', () => {
    const g = layoutTickRows({ ...base, depth: null, rowHeight: 0, grouping: 0 })
    expect(g.halfRows).toBe(TICK_EMPTY_HALF_ROWS)
    expect(g.rows).toBe(2 * TICK_EMPTY_HALF_ROWS + 1)
    expect(layoutTickRows({ ...base, tick: 0, depth: null, rowHeight: 0, grouping: 0 }).step).toBeCloseTo(0.01, 12)
  })

  it('引擎 deriveTick 的浮点 tick（0.009999999999990905）+ 键控档价：半跨 4 tick 仍是 4 行而不是 5 行（相对容差）', () => {
    const tick = 0.009999999999990905
    const key = (p: number) => Math.round(p / tick) * tick
    const g = layoutTickRows({ plotH: 480, last: 100, tick, depth: { lo: key(99.96), hi: key(100.04) }, rowHeight: 0, grouping: 0 })
    expect(g.halfRows).toBe(4)
    expect(g.rows).toBe(9)
    expect(g.rowOf(key(100.03))).toBe(1)
    expect(g.rowOf(key(99.96))).toBe(8)
  })

  it('现价不在深度范围内也居中（半跨取远端）', () => {
    const g = layoutTickRows({ ...base, last: 100.5, depth: { lo: 99.9, hi: 100.05 }, rowHeight: 0, grouping: 0 })
    expect(g.center).toBeCloseTo(100.5, 9)
    expect(g.y(100.5)).toBeCloseTo(240, 9)
    expect(g.rowOf(99.9)).toBe(g.rows - 1)
  })
})

describe('时间轴标签 / time ↔ x', () => {
  const hhmmss = (ts: number) => {
    const d = new Date(ts * 1000)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
  }

  it('tickTimeLabel = 本地 HH:MM:SS', () => {
    expect(tickTimeLabel(1_700_000_000)).toBe(hhmmss(1_700_000_000))
    expect(tickTimeLabel(1_700_000_007)).toMatch(/^\d\d:\d\d:\d\d$/)
  })

  it('layoutTickTimeLabels：从最新列起每 ceil(minPx / slotW) 列一个，升序返回，x = 列中心', () => {
    const l = layoutTickColumns(8, 836, 4)
    const ts = (slot: number) => 1_700_000_000 + slot
    const one = layoutTickTimeLabels(ts, l, 72)
    expect(one).toHaveLength(1)
    expect(one[0]).toEqual({ slot: 7, x: l.slotX(7) + 2, text: hhmmss(ts(7)) })
    const wide = layoutTickColumns(30, 836, 12)
    const many = layoutTickTimeLabels(ts, wide, 72)
    expect(many.map((m) => m.slot)).toEqual([5, 11, 17, 23, 29])
    expect(layoutTickTimeLabels(ts, layoutTickColumns(0, 836, 4))).toEqual([])
    expect(layoutTickTimeLabels(() => NaN, l)).toEqual([])
  })

  it('tickXForTime：列中心代表列时间，列间插值，两端钳到首 / 末列中心；无列 → null', () => {
    const l = layoutTickColumns(3, 12, 4) // x0 = 0，中心 2 / 6 / 10
    const ts = (slot: number) => [10, 20, 30][slot]
    expect(tickXForTime(15, ts, l)).toBe(4)
    expect(tickXForTime(10, ts, l)).toBe(2)
    expect(tickXForTime(5, ts, l)).toBe(2)
    expect(tickXForTime(30, ts, l)).toBe(10)
    expect(tickXForTime(99, ts, l)).toBe(10)
    expect(tickXForTime(15, ts, layoutTickColumns(0, 12, 4))).toBeNull()
  })

  it('tickTimeAtX：x → 时间（列中心 ↔ 列 ts），列区外 → null；与 tickXForTime 互逆', () => {
    const l = layoutTickColumns(3, 12, 4)
    const ts = (slot: number) => [10, 20, 30][slot]
    expect(tickTimeAtX(4, ts, l)).toBe(15)
    expect(tickTimeAtX(0, ts, l)).toBe(10)
    expect(tickTimeAtX(12, ts, l)).toBe(30)
    expect(tickTimeAtX(13, ts, l)).toBeNull()
    expect(tickTimeAtX(-1, ts, l)).toBeNull()
    expect(tickXForTime(tickTimeAtX(7, ts, l)!, ts, l)).toBeCloseTo(7, 9)
  })
})
