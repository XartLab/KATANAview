// heat-walls.test.ts —— Wall Signals 纯函数（CERE-338）：三列合成深度 → 墙 / pulled / iceberg 各 1 条，阈值自动 p90，
// 字形布局（竖线贴串末列格右缘、标签放不下翻左、字形在格中心）与落笔。

import { describe, expect, it } from 'vitest'
import {
  detectWallMarks,
  drawWallMarks,
  layoutWallMarks,
  wallLabel,
  wallThresholdOf,
  ICEBERG_COLOR,
  ICEBERG_GLYPH,
  ICEBERG_MAX_GAP,
  PULLED_COLOR,
  PULLED_GLYPH,
  WALL_GLYPH_FONT,
  WALL_MIN_RUN,
  WALL_SIGNAL_FONT,
  type WallColumn,
  type WallMark,
} from './heat-walls'

/** 合成列：levels [price, bid, ask]，traded = 该列成交触及区间 */
const col = (levels: Array<[number, number, number]>, traded: [number, number] = [101, 102], n = 1, range?: { priceLo?: number; priceHi?: number }): WallColumn => ({
  levels: new Map(levels.map(([p, bid, ask]) => [p, { bid, ask }])),
  n,
  tradedLo: traded[0],
  tradedHi: traded[1],
  ...range,
})
const WALL = (bid = 600): [number, number, number] => [100, bid, 0] // 600 × 100 = 60K
const SMALL: [number, number, number] = [100, 10, 0] // 1K
const THR = 50_000

describe('detectWallMarks（连续 ≥ 3 列 = 墙；消失未触及 = pulled；吃掉后 ≤ 2 列回填 = iceberg）', () => {
  it('三列墙 → 恰 1 条 wall（串末列，峰值名义价值）', () => {
    const marks = detectWallMarks([col([WALL(600)]), col([WALL(700)]), col([WALL(650)])], THR)
    expect(marks).toEqual<WallMark[]>([{ kind: 'wall', price: 100, side: 'bid', col: 2, fromCol: 0, notional: 70_000 }])
  })

  it('三列墙 + 第 4 列消失且价格未触及 → 恰 1 条 pulled（消失列）', () => {
    const marks = detectWallMarks([col([WALL()]), col([WALL()]), col([WALL()]), col([SMALL], [101, 102])], THR)
    expect(marks.filter((m) => m.kind === 'pulled')).toEqual<WallMark[]>([{ kind: 'pulled', price: 100, side: 'bid', col: 3, fromCol: 0, notional: 60_000 }])
    expect(marks.filter((m) => m.kind === 'wall')).toHaveLength(1)
  })

  it('三列墙 + 第 4 列被吃掉（价格触及）+ 第 5 列回填 → 恰 1 条 iceberg（回填列，fromCol = 被吃列）；被吃列本身不标', () => {
    const marks = detectWallMarks([col([WALL()]), col([WALL()]), col([WALL()]), col([], [99, 101]), col([WALL(650)])], THR)
    expect(marks.filter((m) => m.kind === 'iceberg')).toEqual<WallMark[]>([{ kind: 'iceberg', price: 100, side: 'bid', col: 4, fromCol: 3, notional: 65_000 }])
    expect(marks.filter((m) => m.kind === 'pulled')).toHaveLength(0)
    expect(marks.filter((m) => m.kind === 'wall')).toHaveLength(1)
  })

  it('完整序列：墙 · pulled · 墙 · 吃掉 · iceberg，顺序按列稳定', () => {
    const cols = [
      col([WALL()]),
      col([WALL()]),
      col([WALL()]),
      col([SMALL], [101, 102]), // pulled
      col([WALL(700)]),
      col([WALL(700)]),
      col([WALL(700)]),
      col([], [99, 101]), // breached
      col([WALL(650)]), // iceberg
    ]
    expect(detectWallMarks(cols, THR).map((m) => `${m.kind}@${m.col}`)).toEqual(['wall@2', 'pulled@3', 'wall@6', 'iceberg@8'])
  })

  it('串长 < 3 不是墙，消失也不标；回填晚于 2 列不是冰山（新串从头计）；minRun / icebergGap 可覆盖', () => {
    expect(detectWallMarks([col([WALL()]), col([WALL()]), col([SMALL])], THR)).toEqual([])
    const late = [col([WALL()]), col([WALL()]), col([WALL()]), col([], [99, 101]), col([]), col([]), col([WALL()])]
    expect(detectWallMarks(late, THR).map((m) => m.kind)).toEqual(['wall'])
    expect(ICEBERG_MAX_GAP).toBe(2)
    expect(WALL_MIN_RUN).toBe(3)
    expect(detectWallMarks([col([WALL()]), col([WALL()]), col([SMALL])], THR, { minRun: 2 }).map((m) => m.kind)).toEqual(['wall', 'pulled'])
    expect(detectWallMarks(late, THR, { icebergGap: 3 }).map((m) => m.kind)).toEqual(['wall', 'iceberg'])
  })

  it('ask 侧独立判定；同价位两侧各自成串；均值按 n 折算；钳制外档视为不存在', () => {
    const askWall: [number, number, number] = [100, 0, 600]
    const both: [number, number, number] = [100, 600, 600]
    const marks = detectWallMarks([col([both]), col([both]), col([both]), col([askWall], [101, 102])], THR)
    expect(marks.map((m) => `${m.kind}:${m.side}@${m.col}`)).toEqual(['wall:bid@2', 'pulled:bid@3', 'wall:ask@3'])
    // n=2 → 均值 300 × 100 = 30K < 50K → 不是墙
    expect(detectWallMarks([col([WALL()], [101, 102], 2), col([WALL()], [101, 102], 2), col([WALL()], [101, 102], 2)], THR)).toEqual([])
    const clamp = { priceLo: 100.5, priceHi: 102 }
    expect(detectWallMarks([col([WALL()], [101, 102], 1, clamp), col([WALL()], [101, 102], 1, clamp), col([WALL()], [101, 102], 1, clamp)], THR)).toEqual([])
  })

  it('阈值非法（0 / NaN / +∞）或无列 → 无标记', () => {
    const cols = [col([WALL()]), col([WALL()]), col([WALL()])]
    expect(detectWallMarks(cols, 0)).toEqual([])
    expect(detectWallMarks(cols, NaN)).toEqual([])
    expect(detectWallMarks(cols, Infinity)).toEqual([])
    expect(detectWallMarks([], THR)).toEqual([])
  })
})

describe('wallThresholdOf / wallLabel', () => {
  it('手动 > 0 原样；0 = 自动 p90（与 heatWallThreshold 同口径）；无非零档 → +∞', () => {
    expect(wallThresholdOf([], 12_345)).toBe(12_345)
    // 10 个值：p90 名次 = ceil(0.9 × 10) − 1 = 下标 8（第 9 小）——1K × 8 + 60K × 2 → 60K；1K × 9 + 60K → 1K（孤零零的一个大档不成阈值）
    const small8 = Array.from({ length: 8 }, () => col([SMALL]))
    expect(wallThresholdOf([...small8, col([WALL()]), col([WALL()])], 0)).toBe(60_000)
    expect(wallThresholdOf([...small8, col([SMALL]), col([WALL()])], 0)).toBe(1000)
    expect(wallThresholdOf([col([])], 0)).toBe(Infinity)
    // 钳制外档不进样本
    expect(wallThresholdOf([col([WALL()], [101, 102], 1, { priceLo: 101 })], 0)).toBe(Infinity)
  })

  it('wallLabel：`W ` + fmtNotional', () => {
    expect(wallLabel(12_400_000)).toBe('W 12.4M')
    expect(wallLabel(60_000)).toBe('W 60.0K')
    expect(wallLabel(500)).toBe('W 500')
  })
})

describe('layoutWallMarks / drawWallMarks', () => {
  const geom = { slotX: (c: number) => c * 80, slotW: 80, rowOf: (p: number) => (p === 100 ? 25 : -1), rowH: 8, plotW: 836, measure: (s: string) => s.length * 6 }
  const marks: WallMark[] = [
    { kind: 'wall', price: 100, side: 'bid', col: 2, fromCol: 0, notional: 60_000 },
    { kind: 'pulled', price: 100, side: 'bid', col: 3, fromCol: 0, notional: 60_000 },
    { kind: 'iceberg', price: 100, side: 'bid', col: 8, fromCol: 7, notional: 65_000 },
    { kind: 'wall', price: 999, side: 'bid', col: 2, fromCol: 0, notional: 1 }, // 行不在范围 → 丢
  ]

  it('wall：竖线贴串末列格右缘（x = slotX + slotW），标签在线右 4px；pulled / iceberg 字形在格中心', () => {
    const glyphs = layoutWallMarks(marks, geom)
    expect(glyphs).toEqual([
      { kind: 'wall', x: 240, y0: 200, y1: 208, text: 'W 60.0K', textX: 244, textY: 204, align: 'left' },
      { kind: 'pulled', x: 280, y: 204, text: PULLED_GLYPH, color: PULLED_COLOR },
      { kind: 'iceberg', x: 680, y: 204, text: ICEBERG_GLYPH, color: ICEBERG_COLOR },
    ])
  })

  it('标签放不下（线 + 4 + 文本宽 > plotW）→ 翻到线左右对齐；列出屏 → 丢', () => {
    const near = layoutWallMarks([{ kind: 'wall', price: 100, side: 'bid', col: 9, fromCol: 7, notional: 60_000 }], geom)
    expect(near).toEqual([{ kind: 'wall', x: 800, y0: 200, y1: 208, text: 'W 60.0K', textX: 796, textY: 204, align: 'right' }])
    expect(layoutWallMarks([{ kind: 'wall', price: 100, side: 'bid', col: 11, fromCol: 9, notional: 1 }], geom)).toEqual([])
    expect(layoutWallMarks([{ kind: 'pulled', price: 100, side: 'bid', col: 11, fromCol: 9, notional: 1 }], geom)).toEqual([])
  })

  it('drawWallMarks：2px 白线 stroke + bold 10px 白字；字形 bold 12px 居中、各自颜色；结束把 lineWidth 复位为 1', () => {
    const calls: Array<Record<string, unknown>> = []
    const state = { fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: '', lineWidth: 0 }
    const rec = (fn: string) => (...args: unknown[]) => calls.push({ fn, args, ...state })
    const ctx = { ...state, beginPath: rec('beginPath'), moveTo: rec('moveTo'), lineTo: rec('lineTo'), stroke: rec('stroke'), fillText: rec('fillText') }
    for (const k of Object.keys(state) as Array<keyof typeof state>) {
      Object.defineProperty(ctx, k, { get: () => state[k], set: (v) => ((state as Record<string, unknown>)[k] = v) })
    }
    drawWallMarks(ctx as unknown as CanvasRenderingContext2D, layoutWallMarks(marks, geom))
    const stroke = calls.find((c) => c.fn === 'stroke')!
    expect(stroke).toMatchObject({ strokeStyle: 'rgba(255, 255, 255, 0.9)', lineWidth: 2 })
    expect(calls.filter((c) => c.fn === 'moveTo' || c.fn === 'lineTo').map((c) => c.args)).toEqual([[240, 200], [240, 208]])
    const texts = calls.filter((c) => c.fn === 'fillText')
    expect(texts).toHaveLength(3)
    expect(texts[0]).toMatchObject({ args: ['W 60.0K', 244, 204], font: WALL_SIGNAL_FONT, fillStyle: '#FFFFFF', textAlign: 'left', textBaseline: 'middle' })
    expect(texts[1]).toMatchObject({ args: [PULLED_GLYPH, 280, 204], font: WALL_GLYPH_FONT, fillStyle: PULLED_COLOR, textAlign: 'center' })
    expect(texts[2]).toMatchObject({ args: [ICEBERG_GLYPH, 680, 204], font: WALL_GLYPH_FONT, fillStyle: ICEBERG_COLOR, textAlign: 'center' })
    expect(state.lineWidth).toBe(1)
    drawWallMarks(ctx as unknown as CanvasRenderingContext2D, [])
    expect(calls).toHaveLength(texts.length + 4) // 空数组不落笔
  })
})
