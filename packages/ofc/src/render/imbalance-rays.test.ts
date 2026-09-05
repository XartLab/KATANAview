// render/imbalance-rays.test.ts —— Retest Ray 纯函数直测（CERE-335，PRD v2 footprint-panel.md §6 Display 层 3 = ATAS Imbalance lines）。
// 检测在 imbalance.test.ts，tint / 括号在 imbalance-overlay.test.ts；这里只验：stacked 圆点 → 区间 + 逐 bar 回测判定、
// 射线 / 起源框像素几何（终点落在触及 bar、未触及延到轴列前）、Keep Filled Rays 的 alpha 0.35 与 Max Filled Rays 截断、Max Age、窗口裁剪、
// Canvas2D 提交（线宽 / 线型 / dash 复位）。

import { describe, expect, it } from 'vitest'
import type { ImbalanceDot, ImbalanceSide } from '../imbalance'
import type { FootprintBar } from '../types'
import {
  clampRayLineWidth,
  computeImbalanceZones,
  drawImbalanceRays,
  drawOriginBoxes,
  layoutImbalanceRays,
  ORIGIN_BOX_ALPHA,
  RAY_DASH,
  RAY_FILLED_ALPHA,
  RAY_LINE_STYLES,
  type ImbalanceZone,
  type RayGeom,
  type RayOpts,
} from './imbalance-rays'

const bar = (time: number, low: number, high: number): FootprintBar => ({
  time,
  open: low,
  high,
  low,
  close: high,
  levels: [],
  totalVolume: 0,
  delta: 0,
  bidVolume: 0,
  askVolume: 0,
  pocPrice: low,
  pocVolume: 0,
})
const dot = (barTime: number, price: number, side: ImbalanceSide, isStacked = true, ratio = 3): ImbalanceDot => ({ barTime, price, side, ratio, isStacked })
const TICK = { tick: 0.01, step: 0.01 }

describe('computeImbalanceZones（区间 + 逐 bar 回测判定）', () => {
  // 起源 bar(10) 100.00..100.04 带卖堆叠 100.01..100.03；bar(20) 100.05..100.08 在区间之上（未触及）；bar(30) 100.00..100.05 触及；bar(40) 100.02..100.03
  const bars = [bar(10, 100.0, 100.04), bar(20, 100.05, 100.08), bar(30, 100.0, 100.05), bar(40, 100.02, 100.03)]
  const sellStack = [dot(10, 100.03, 'sell'), dot(10, 100.02, 'sell'), dot(10, 100.01, 'sell'), dot(10, 100.0, 'sell', false)]

  it('三根 bar 序列（起源 / 未触及 / 触及）→ filledIdx 落在触及 bar，filledAt = 其时间；单行失衡不成区间', () => {
    const zones = computeImbalanceZones(bars, sellStack, TICK)
    expect(zones).toEqual([{ side: 'sell', barTime: 10, barIdx: 0, priceLo: 100.01, priceHi: 100.03, filledIdx: 2, filledAt: 30 }])
  })

  it('后续 bar 都不触及 → filledIdx -1（naked）；触及只看 [low, high] 与区间有交集，边界相等算触及（同 Naked POC）', () => {
    const buyStack = [dot(20, 100.08, 'buy'), dot(20, 100.07, 'buy'), dot(20, 100.06, 'buy')]
    const naked = computeImbalanceZones(bars, buyStack, TICK)
    expect(naked).toEqual([{ side: 'buy', barTime: 20, barIdx: 1, priceLo: 100.06, priceHi: 100.08, filledIdx: -1, filledAt: undefined }])
    // bar(30) high 100.05 == priceLo → 触及
    const touchedAtEdge = computeImbalanceZones([bars[0], bars[1], bar(30, 100.0, 100.05)], [dot(20, 100.07, 'buy'), dot(20, 100.06, 'buy'), dot(20, 100.05, 'buy')], TICK)
    expect(touchedAtEdge[0]).toMatchObject({ priceLo: 100.05, filledIdx: 2, filledAt: 30 })
  })

  it('同侧被空档隔开 → 两段；相邻的买 / 卖堆叠各自成段；输出按 barIdx 升序、同 bar 按 priceHi 降序', () => {
    const dots = [
      dot(10, 100.0, 'sell'),
      dot(10, 100.01, 'sell'),
      dot(10, 100.02, 'sell'),
      // 100.03 无失衡
      dot(10, 100.06, 'sell'),
      dot(10, 100.05, 'sell'),
      dot(10, 100.04, 'sell'),
      dot(10, 100.09, 'buy'),
      dot(10, 100.08, 'buy'),
      dot(10, 100.07, 'buy'),
      dot(20, 100.08, 'buy'),
      dot(20, 100.07, 'buy'),
      dot(20, 100.06, 'buy'),
    ]
    const zones = computeImbalanceZones([bar(10, 100.0, 100.09), bar(20, 100.06, 100.08), bar(30, 100.0, 100.02)], dots, TICK)
    expect(zones.map((z) => [z.barIdx, z.side, z.priceLo, z.priceHi, z.filledIdx])).toEqual([
      [0, 'buy', 100.07, 100.09, 1],
      [0, 'sell', 100.04, 100.06, 1],
      [0, 'sell', 100.0, 100.02, 2],
      [1, 'buy', 100.06, 100.08, -1],
    ])
  })

  it('聚合 step > tick：相邻判定按 step，桶上沿 = priceHi + step − tick（桶内原始 tick 也算触及）', () => {
    const dots = [dot(10, 100.04, 'buy'), dot(10, 100.02, 'buy'), dot(10, 100.0, 'buy')]
    const grouped = computeImbalanceZones([bar(10, 100.0, 100.05), bar(20, 100.05, 100.09)], dots, { tick: 0.01, step: 0.02 })
    // bar(20).low = 100.05 落在顶桶 [100.04, 100.06) 内 → 触及
    expect(grouped).toEqual([{ side: 'buy', barTime: 10, barIdx: 0, priceLo: 100.0, priceHi: 100.04, filledIdx: 1, filledAt: 20 }])
    // 同样的圆点按 step = tick 判定：100.04 / 100.02 / 100.00 互不相邻 → 三段单档区间，且 100.05 不触及 100.04
    const raw = computeImbalanceZones([bar(10, 100.0, 100.05), bar(20, 100.05, 100.09)], dots, TICK)
    expect(raw.map((z) => [z.priceLo, z.priceHi, z.filledIdx])).toEqual([
      [100.04, 100.04, -1],
      [100.02, 100.02, -1],
      [100.0, 100.0, -1],
    ])
  })

  it('空输入 / 圆点 barTime 不在 bars 中 / 全是单行 → 空', () => {
    expect(computeImbalanceZones([], sellStack, TICK)).toEqual([])
    expect(computeImbalanceZones(bars, [], TICK)).toEqual([])
    expect(computeImbalanceZones(bars, [dot(99, 100.03, 'sell'), dot(99, 100.02, 'sell'), dot(99, 100.01, 'sell')], TICK)).toEqual([])
    expect(computeImbalanceZones(bars, [dot(10, 100.03, 'sell', false), dot(10, 100.02, 'sell', false)], TICK)).toEqual([])
  })
})

describe('layoutImbalanceRays（射线 / 起源框几何）', () => {
  // 900×500 画布：plotW 836，barW 80，4 根可见：xAt(0..3) = 516 / 596 / 676 / 756；行高 24（chip 高 23），档 100.00 顶边 y=200
  const geom: RayGeom = {
    startIdx: 0,
    visCount: 4,
    barW: 80,
    plotW: 836,
    plotH: 480,
    rowPx: 23,
    cellTop: (p) => 200 - Math.round((p - 100) / 0.01) * 24,
    xAt: (i) => 836 - (4 - i) * 80,
  }
  const colorOf = (side: ImbalanceSide) => (side === 'buy' ? '#0FBF9F' : '#F23645')
  const base: RayOpts = { keepFilledRays: false, maxFilledRays: 20, originBox: false, minBarTime: -Infinity, colorOf }
  const zA: ImbalanceZone = { side: 'sell', barTime: 10, barIdx: 0, priceLo: 100.01, priceHi: 100.03, filledIdx: 2, filledAt: 30 }
  const zB: ImbalanceZone = { side: 'buy', barTime: 20, barIdx: 1, priceLo: 100.06, priceHi: 100.08, filledIdx: -1 }
  const zC: ImbalanceZone = { side: 'buy', barTime: 20, barIdx: 1, priceLo: 100.0, priceHi: 100.0, filledIdx: 3, filledAt: 40 }
  const zones = [zA, zB, zC]

  it('未触及：从起源 bar 右缘延到 plotW（轴列前），上下沿两条线，alpha 1；keepFilledRays 关时已触及不画', () => {
    const { rays, boxes } = layoutImbalanceRays(zones, geom, base)
    expect(boxes).toEqual([])
    expect(rays).toEqual([
      { side: 'buy', x0: 596 + 80, x1: 836, y: 200 - 8 * 24, filled: false, color: '#0FBF9F', alpha: 1 },
      { side: 'buy', x0: 676, x1: 836, y: 200 - 6 * 24 + 23, filled: false, color: '#0FBF9F', alpha: 1 },
    ])
  })

  it('keepFilledRays 开：已触及线终点 x 落在触及 bar 中心，alpha 0.35，filled 标记', () => {
    const { rays } = layoutImbalanceRays(zones, geom, { ...base, keepFilledRays: true })
    const filled = rays.filter((r) => r.filled)
    expect(filled).toEqual([
      { side: 'sell', x0: 516 + 80, x1: 676 + 40, y: 200 - 3 * 24, filled: true, color: '#F23645', alpha: RAY_FILLED_ALPHA },
      { side: 'sell', x0: 596, x1: 716, y: 200 - 24 + 23, filled: true, color: '#F23645', alpha: RAY_FILLED_ALPHA },
      { side: 'buy', x0: 676, x1: 756 + 40, y: 200, filled: true, color: '#0FBF9F', alpha: RAY_FILLED_ALPHA },
      { side: 'buy', x0: 676, x1: 796, y: 223, filled: true, color: '#0FBF9F', alpha: RAY_FILLED_ALPHA },
    ])
    expect(RAY_FILLED_ALPHA).toBe(0.35)
    expect(rays.filter((r) => !r.filled)).toHaveLength(2)
  })

  it('maxFilledRays 截断：最近触及者优先（filledIdx 降序）；0 = 不保留；naked 不受上限影响', () => {
    const one = layoutImbalanceRays(zones, geom, { ...base, keepFilledRays: true, maxFilledRays: 1 })
    expect(one.rays.filter((r) => r.filled).map((r) => [r.side, r.x1])).toEqual([
      ['buy', 796],
      ['buy', 796],
    ])
    expect(one.rays.filter((r) => !r.filled)).toHaveLength(2)
    const none = layoutImbalanceRays(zones, geom, { ...base, keepFilledRays: true, maxFilledRays: 0 })
    expect(none.rays.every((r) => !r.filled)).toBe(true)
    expect(none.rays).toHaveLength(2)
  })

  it('originBox：只给有线可画的区间出框，x/w = 起源 bar 槽位，y/h = 区间顶边..底边，alpha 0.12', () => {
    const off = layoutImbalanceRays(zones, geom, { ...base, originBox: true })
    expect(off.boxes).toEqual([{ side: 'buy', x: 596, y: 8, w: 80, h: 200 - 6 * 24 + 23 - 8, color: '#0FBF9F', alpha: ORIGIN_BOX_ALPHA }])
    expect(ORIGIN_BOX_ALPHA).toBe(0.12)
    const on = layoutImbalanceRays(zones, geom, { ...base, originBox: true, keepFilledRays: true })
    expect(on.boxes.map((b) => [b.side, b.x, b.y, b.h])).toEqual([
      ['sell', 516, 128, 199 - 128],
      ['buy', 596, 8, 71],
      ['buy', 596, 200, 23],
    ])
  })

  it('Max Age：起源 bar 早于 minBarTime 的区间整段不画', () => {
    const { rays } = layoutImbalanceRays(zones, geom, { ...base, keepFilledRays: true, minBarTime: 20 })
    expect(rays.every((r) => r.side === 'buy')).toBe(true)
    expect(rays).toHaveLength(4)
  })

  it('窗口裁剪：起源 bar 在窗口左侧 → x0 钳到 0 且不出框；触及 bar 也在左侧 → 整条不画；起源 = 最右一根 → 零长不画', () => {
    const panned: RayGeom = { ...geom, startIdx: 12, visCount: 4 }
    const { rays, boxes } = layoutImbalanceRays(zones, panned, { ...base, keepFilledRays: true, originBox: true })
    expect(boxes).toEqual([])
    expect(rays.map((r) => [r.side, r.x0, r.x1])).toEqual([
      ['buy', 0, 836],
      ['buy', 0, 836],
    ])
    const lastBar: ImbalanceZone = { ...zB, barIdx: 3 }
    expect(layoutImbalanceRays([lastBar], geom, base).rays).toEqual([])
  })

  it('纵向裁剪：主图 [0, plotH] 之外的那条沿不画；起源框钳到主图内', () => {
    const short: RayGeom = { ...geom, plotH: 100 }
    const high: ImbalanceZone = { side: 'buy', barTime: 20, barIdx: 1, priceLo: 100.09, priceHi: 100.09, filledIdx: -1 }
    const { rays, boxes } = layoutImbalanceRays([high], short, { ...base, originBox: true })
    // cellTop(100.09) = −16 → 上沿丢弃；下沿 −16 + 23 = 7 保留
    expect(rays.map((r) => r.y)).toEqual([7])
    expect(boxes).toEqual([{ side: 'buy', x: 596, y: 0, w: 80, h: 7, color: '#0FBF9F', alpha: ORIGIN_BOX_ALPHA }])
    const low: ImbalanceZone = { ...high, priceLo: 99.9, priceHi: 99.9 }
    expect(layoutImbalanceRays([low], short, base).rays).toEqual([])
  })

  it('空 zones → 空', () => {
    expect(layoutImbalanceRays([], geom, base)).toEqual({ rays: [], boxes: [] })
  })
})

type Call = { fn: string; args: unknown[]; strokeStyle: string; fillStyle: string; lineWidth: number }
function recorder() {
  const calls: Call[] = []
  const state = { strokeStyle: '', fillStyle: '', lineWidth: 0 }
  const rec = (fn: string) => (...args: unknown[]) => calls.push({ fn, args, ...state })
  const ctx = {
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fillRect: rec('fillRect'),
    setLineDash: rec('setLineDash'),
  } as Record<string, unknown>
  for (const k of Object.keys(state) as Array<keyof typeof state>) {
    Object.defineProperty(ctx, k, {
      get: () => state[k],
      set: (v) => {
        ;(state as Record<string, unknown>)[k] = v
      },
    })
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, state }
}

describe('drawImbalanceRays / drawOriginBoxes / clampRayLineWidth', () => {
  it('线宽钳到 1–3 取整，非有限值回 1；线型枚举', () => {
    expect(clampRayLineWidth(0)).toBe(1)
    expect(clampRayLineWidth(2.4)).toBe(2)
    expect(clampRayLineWidth(7)).toBe(3)
    expect(clampRayLineWidth(NaN)).toBe(1)
    expect([...RAY_LINE_STYLES]).toEqual(['solid', 'dashed'])
  })

  it('solid 1px：坐标 +0.5 对齐像素；已触及线用 alpha 0.35 的 rgba；结束后 lineWidth 复位 1，不碰 dash', () => {
    const { ctx, calls, state } = recorder()
    drawImbalanceRays(
      ctx,
      [
        { side: 'buy', x0: 676, x1: 836, y: 8, filled: false, color: '#0FBF9F', alpha: 1 },
        { side: 'sell', x0: 596, x1: 716, y: 128, filled: true, color: '#F23645', alpha: RAY_FILLED_ALPHA },
      ],
      { lineWidth: 1, lineStyle: 'solid' },
    )
    expect(calls.filter((c) => c.fn === 'setLineDash')).toEqual([])
    expect(calls.filter((c) => c.fn === 'moveTo').map((c) => [c.args, c.strokeStyle, c.lineWidth])).toEqual([
      [[676, 8.5], '#0FBF9F', 1],
      [[596, 128.5], 'rgba(242, 54, 69, 0.35)', 1],
    ])
    expect(calls.filter((c) => c.fn === 'lineTo').map((c) => c.args)).toEqual([
      [836, 8.5],
      [716, 128.5],
    ])
    expect(calls.filter((c) => c.fn === 'stroke')).toHaveLength(2)
    expect(state.lineWidth).toBe(1)
  })

  it('dashed 2px：setLineDash(RAY_DASH) 开头、[] 收尾；偶数宽不加 0.5', () => {
    const { ctx, calls } = recorder()
    drawImbalanceRays(ctx, [{ side: 'buy', x0: 0, x1: 836, y: 40, filled: false, color: '#0FBF9F', alpha: 1 }], { lineWidth: 2, lineStyle: 'dashed' })
    expect(calls.map((c) => c.fn)).toEqual(['setLineDash', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'setLineDash'])
    expect(calls[0].args).toEqual([[...RAY_DASH]])
    expect(calls[5].args).toEqual([[]])
    expect(calls[2]).toMatchObject({ args: [0, 40], lineWidth: 2 })
  })

  it('空射线不触碰 ctx；起源框 = 同色 alpha 0.12 的 fillRect', () => {
    const { ctx, calls } = recorder()
    drawImbalanceRays(ctx, [], { lineWidth: 1, lineStyle: 'dashed' })
    expect(calls).toEqual([])
    drawOriginBoxes(ctx, [{ side: 'buy', x: 596, y: 8, w: 80, h: 71, color: '#0FBF9F', alpha: ORIGIN_BOX_ALPHA }])
    expect(calls).toEqual([{ fn: 'fillRect', args: [596, 8, 80, 71], fillStyle: 'rgba(15, 191, 159, 0.12)', strokeStyle: '', lineWidth: 0 }])
  })
})
