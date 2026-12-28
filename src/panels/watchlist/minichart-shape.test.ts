// SPDX-License-Identifier: AGPL-3.0-only
// 自选小图的几何（#2978）：午休不画空段、末点相对昨收着色、涨跌停对称轴贴边、竞价窄栏、日 K 的方向与排位。
import type { Bar } from '@katanaview/market/datafeed'
import { describe, expect, it } from 'vite-plus/test'
import { candleShape, freshness, intradayShape, sessionBase, sessionDayState } from './minichart-shape'

const at = (clock: string) => Date.parse(`2026-10-27T${clock}:00+08:00`)
const bar = (clock: string, close: number, volume = 100): Bar => ({
  time: at(clock),
  open: close,
  high: close,
  low: close,
  close,
  volume,
})
/** path 的 d 拆成点。 */
const points = (d: string) =>
  [...d.matchAll(/[ML]([\d.-]+) ([\d.-]+)/g)].map((match) => [Number(match[1]), Number(match[2])] as const)

describe('分时小图的几何', () => {
  const day = [bar('09:30', 10.1), bar('11:29', 10.3), bar('13:00', 10.2), bar('14:59', 9.9)]
  const base = { bars: day, base: 10, band: { up: 11, down: 9 }, width: 240, height: 30 }

  it('午休不画空段：11:29 与 13:00 两根挨着（差一格），全天铺满宽度', () => {
    const shape = intradayShape({ ...base, mode: 'auto', auction: false })!
    const xs = points(shape.price).map(([x]) => x)
    expect(xs[0]).toBe(0)
    expect(xs[3]).toBe(240)
    // 坐标保留两位小数：一格 240 / 239 ≈ 1.004 像素。
    expect(xs[2] - xs[1]).toBeCloseTo(240 / 239, 1)
  })

  it('末点在昨收之下是跌；昨收线在价格区间里', () => {
    const shape = intradayShape({ ...base, mode: 'auto', auction: false })!
    expect(shape.tone).toBe('down')
    expect(shape.baseY).toBeGreaterThan(2)
    expect(shape.baseY).toBeLessThan(28)
    expect(intradayShape({ ...base, bars: day.slice(0, 2), mode: 'auto', auction: false })!.tone).toBe('up')
    expect(intradayShape({ ...base, bars: [bar('09:30', 10)], mode: 'auto', auction: false })!.tone).toBe('flat')
  })

  it('涨跌停对称轴：昨收在正中，涨停价、跌停价在上下沿（贴着留白）', () => {
    const shape = intradayShape({ ...base, mode: 'limit', auction: false })!
    expect(shape.limited).toBe(true)
    expect(shape.baseY).toBe(15.5)
    expect(shape.band).toEqual({ upY: 2.5, downY: 28.5 })
    // 贴着涨停：最高点就在上沿。
    const sealed = intradayShape({ ...base, bars: [...day, bar('14:59', 11)], mode: 'limit', auction: false })!
    expect(sealed.last.y).toBe(2)
    // 不设涨跌幅（没有涨跌停价）：退回自适应，不画带。
    const free = intradayShape({ ...base, band: null, mode: 'limit', auction: false })!
    expect(free.limited).toBe(false)
    expect(free.band).toBeNull()
  })

  it('竞价窄栏：左边让出 10 像素（加 3 像素间隔），栏中间一个点画开盘价；09:30 之前那一点的价优先', () => {
    const shape = intradayShape({ ...base, mode: 'auto', auction: true })!
    expect(shape.plotX0).toBe(10 + 3)
    expect(points(shape.price)[0][0]).toBe(13)
    expect(shape.auction).toMatchObject({ x: 5, x1: 10, price: 10.1, tone: 'up' })
    const preOpen = intradayShape({ ...base, bars: [bar('09:25', 9.8), ...day], mode: 'auto', auction: true })!
    expect(preOpen.auction).toMatchObject({ price: 9.8, tone: 'down' })
    // 关着时 09:30 之前的点不画、不占宽度。
    expect(intradayShape({ ...base, bars: [bar('09:25', 9.8), ...day], mode: 'auto', auction: false })!.plotX0).toBe(0)
  })

  it('开头没成交不画均价；没有交易时段里的柱返回 null', () => {
    const quiet = intradayShape({
      ...base,
      bars: day.map((item) => ({ ...item, volume: 0 })),
      mode: 'auto',
      auction: false,
    })!
    expect(quiet.average).toBeNull()
    expect(intradayShape({ ...base, bars: [bar('09:25', 9.8)], mode: 'auto', auction: false })).toBeNull()
  })
})

describe('日 K 小图的几何', () => {
  const daily = (open: number, close: number, i: number): Bar => ({
    time: Date.UTC(2026, 9, 1 + i),
    open,
    high: Math.max(open, close) + 0.1,
    low: Math.min(open, close) - 0.1,
    close,
    volume: 1,
  })

  it('方向：收高于开是涨；一字板按前一根收盘定；最新的在右边，不够根数时靠右排', () => {
    const bars = [daily(10, 10.5, 0), daily(10.5, 10.2, 1), daily(10.6, 10.6, 2)]
    const shape = candleShape(bars, 20, 200, 30)!
    expect(shape.candles.map((item) => item.tone)).toEqual(['up', 'down', 'up'])
    // 一格 10 像素：实体 9、间距 1，影线在实体正中那一列；三根靠右排在 170–200。
    expect(shape.rects.map((rect) => [rect.left, rect.bodyWidth, rect.x])).toEqual([
      [170, 9, 174.5],
      [180, 9, 184.5],
      [190, 9, 194.5],
    ])
    expect(shape.rects.every((rect) => rect.bodyHeight >= 1 && rect.high <= rect.top)).toBe(true)
  })

  it('20 根放 150 像素：实体 6 像素、间距至少 1；60 根放 150 像素：实体 2 像素、铺满列宽、不叠', () => {
    const bars = Array.from({ length: 61 }, (_, i) => daily(10 + i * 0.01, 10 + i * 0.01 + 0.005, i))
    const twenty = candleShape(bars, 20, 150, 30)!
    expect([twenty.slot, twenty.rects[0].bodyWidth]).toEqual([7.5, 6])
    const gaps = (shape: typeof twenty) =>
      shape.rects.slice(1).map((rect, i) => rect.left - shape.rects[i].left - shape.rects[i].bodyWidth)
    expect(Math.min(...gaps(twenty))).toBe(1)
    const sixty = candleShape(bars, 60, 150, 30)!
    expect([sixty.slot, sixty.rects[0].bodyWidth]).toEqual([2.5, 2])
    expect(Math.min(...gaps(sixty))).toBe(0)
    expect(sixty.rects[0].left).toBe(0)
    expect(sixty.rects[59].left + 2).toBeLessThanOrEqual(150)
  })

  it('60 根放进 84 像素（最窄列）：一根 1 像素；没有柱返回 null', () => {
    const bars = Array.from({ length: 61 }, (_, i) => daily(10 + i * 0.01, 10 + i * 0.01 + 0.005, i))
    const shape = candleShape(bars, 60, 84, 18)!
    expect(shape.rects).toHaveLength(60)
    expect(shape.slot).toBeCloseTo(1.4, 5)
    expect(shape.rects[0].bodyWidth).toBe(1)
    expect(candleShape([], 20, 84, 18)).toBeNull()
  })
})

describe('画哪一天', () => {
  it('今天有分钟线画今天；盘前与休市日画最近一个交易日；开市过了 09:31 还没有今天的是停牌（写「—」）', () => {
    expect(sessionDayState('2026-10-27', '2026-10-27', '10:30', true)).toBe('today')
    expect(sessionDayState('2026-10-26', '2026-10-27', '09:20', true)).toBe('earlier')
    expect(sessionDayState('2026-10-26', '2026-10-27', '09:30', true)).toBe('earlier')
    expect(sessionDayState('2026-10-26', '2026-10-27', '09:31', true)).toBe('halted')
    expect(sessionDayState('2026-10-26', '2026-10-27', '16:00', true)).toBe('halted')
    expect(sessionDayState('2026-10-30', '2026-10-31', '10:00', false)).toBe('earlier')
  })
})

describe('分时小图的昨收与数据新旧', () => {
  const at = (text: string) => Date.parse(`${text}+08:00`)
  const bar = (text: string, close: number) => ({
    time: at(text),
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
  })
  const bars = [bar('2026-10-26T15:00:00', 20), bar('2026-10-27T09:31:00', 10)]
  const session = { day: '2026-10-27', bars: bars.slice(1), previousClose: 20 }
  const base = (isToday: boolean, prevClose: number | null, exDays: string[] | null) =>
    sessionBase({ bars, session, isToday, prevClose, exDays })

  it('今天用行情给的昨收', () => {
    expect(base(true, 10.1, null)).toEqual({ base: 10.1, exRights: null })
  })
  it('没有交易所昨收时，只有确认没除权才用前一天最后一根收盘', () => {
    expect(base(false, 10.1, [])).toEqual({ base: 20, exRights: null })
    expect(base(true, null, ['2026-10-01'])).toEqual({ base: 20, exRights: null })
    expect(base(false, 10.1, ['2026-10-27'])).toEqual({ base: null, exRights: 'yes' })
    expect(base(true, null, null)).toEqual({ base: null, exRights: 'unknown' })
  })
  it('没有昨收时只画价格线：没有基线、涨跌停带，颜色取平', () => {
    const shape = intradayShape({
      bars: session.bars,
      base: null,
      band: null,
      mode: 'auto',
      auction: true,
      width: 100,
      height: 30,
    })!
    expect(shape.price).not.toBe('')
    expect(shape.baseY).toBeNull()
    expect(shape.tone).toBe('flat')
    expect(shape.auction!.tone).toBe('flat')
  })
  it('取数失败：有旧柱是「不是当前数据」，换了日是取数失败而不是停牌', () => {
    expect(freshness('超时', 'today')).toBe('stale')
    expect(freshness('超时', 'earlier')).toBe('stale')
    expect(freshness('超时', 'halted')).toBe('failed')
    expect(freshness(null, 'halted')).toBe('halted')
    expect(freshness(null, 'today')).toBe('current')
  })
})
