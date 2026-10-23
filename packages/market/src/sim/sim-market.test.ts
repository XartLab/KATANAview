// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '@katanaview/chart/datafeed'
import { combineBars } from '../resample'
import { SIM_EPOCH } from './minute'
import { SIM_INSTRUMENTS, simBars, simQuote, simTimeframes } from './sim-market'

const NOW = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const MIN = 60_000
const [SIM1, SIM2, , SIM4] = SIM_INSTRUMENTS

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))

function expectValid(bars: readonly Bar[], precision: number) {
  const factor = 10 ** precision
  for (const bar of bars) {
    expect(bar.high).toBeGreaterThanOrEqual(Math.max(bar.open, bar.close))
    expect(bar.low).toBeLessThanOrEqual(Math.min(bar.open, bar.close))
    expect(bar.low).toBeGreaterThan(0)
    expect(bar.volume).toBeGreaterThanOrEqual(0)
    expect(bar.buyVolume!).toBeLessThanOrEqual(bar.volume + 1e-9)
    for (const price of [bar.open, bar.high, bar.low, bar.close])
      expect(Math.round(price * factor) / factor).toBe(price)
  }
}

describe('模拟市场', () => {
  it('同一个品种、同一段时间，每次算出来都一样；不同品种不一样', () => {
    const a = simBars(SIM1, 'M5', { limit: 200, now: NOW })
    expect(simBars(SIM1, 'M5', { limit: 200, now: NOW })).toEqual(a)
    expect(simBars(SIM2, 'M5', { limit: 200, now: NOW }).map((bar) => bar.close)).not.toEqual(a.map((bar) => bar.close))
  })

  it('1 小时 K 线就是其中 60 根 1 分钟 K 线合起来：开、收、高、低、量都对得上', () => {
    const hour = simBars(SIM1, 'H1', { end: NOW - 3 * 3_600_000, limit: 1, now: NOW })[0]
    const minutes = simBars(SIM1, 'M1', { end: hour.time + 59 * MIN, limit: 60, now: NOW })
    expect(minutes[0].time).toBe(hour.time)
    const merged = combineBars(hour.time, minutes)
    expect([merged.open, merged.high, merged.low, merged.close]).toEqual([hour.open, hour.high, hour.low, hour.close])
    expect(close(merged.volume, hour.volume)).toBe(true)
    expect(close(merged.buyVolume!, hour.buyVolume!)).toBe(true)
  })

  it('1 分钟 K 线就是其中 60 根 1 秒 K 线合起来', () => {
    const minute = simBars(SIM2, 'M1', { end: NOW - 10 * MIN, limit: 1, now: NOW })[0]
    const seconds = simBars(SIM2, 'S1', { end: minute.time + 59_000, limit: 60, now: NOW })
    expect(seconds).toHaveLength(60)
    const merged = combineBars(minute.time, seconds)
    expect([merged.open, merged.high, merged.low, merged.close]).toEqual([
      minute.open,
      minute.high,
      minute.low,
      minute.close,
    ])
    expect(close(merged.volume, minute.volume)).toBe(true)
    expect(close(merged.buyVolume!, minute.buyVolume!)).toBe(true)
  })

  it('日线、周线、月线由同一条路径合成，日线就是当天的 1440 根分钟线', () => {
    const day = simBars(SIM4, 'D', { end: NOW - 5 * 86_400_000, limit: 1, now: NOW })[0]
    const minutes = simBars(SIM4, 'M1', { end: day.time + 1439 * MIN, limit: 1440, now: NOW })
    const merged = combineBars(day.time, minutes)
    expect([merged.open, merged.high, merged.low, merged.close]).toEqual([day.open, day.high, day.low, day.close])
    expect(close(merged.volume, day.volume)).toBe(true)
  })

  it('周线从周一开始，月线从 1 号开始', () => {
    for (const bar of simBars(SIM1, 'W', { limit: 20, now: NOW })) expect(new Date(bar.time).getUTCDay()).toBe(1)
    for (const bar of simBars(SIM1, 'MN', { limit: 12, now: NOW })) expect(new Date(bar.time).getUTCDate()).toBe(1)
  })

  it('历史从起点开始：之前没有数据，翻到头就停', () => {
    expect(simBars(SIM1, 'D', { end: SIM_EPOCH - 1, limit: 10, now: NOW })).toEqual([])
    const all = simBars(SIM1, 'MN', { limit: 1000, now: NOW })
    expect(all[0].time).toBe(SIM_EPOCH)
    expect(all.at(-1)!.time).toBe(Date.UTC(2026, 9, 1))
  })

  it('往左翻页：上一页正好接在这一页前面，不重不漏', () => {
    const page = simBars(SIM1, 'M15', { limit: 100, now: NOW })
    const before = simBars(SIM1, 'M15', { end: page[0].time - 1, limit: 100, now: NOW })
    expect(before).toHaveLength(100)
    expect(page[0].time - before.at(-1)!.time).toBe(15 * MIN)
  })

  it('实时那一根只走到现在；走完之后跟历史里的同一根一样', () => {
    const live = simBars(SIM1, 'M1', { limit: 1, now: NOW })[0]
    expect(live.time).toBe(Date.UTC(2026, 9, 6, 12, 34))
    const second = simBars(SIM1, 'S1', { limit: 1, now: NOW })[0]
    expect(second.time).toBe(Date.UTC(2026, 9, 6, 12, 34, 56))
    expect(live.close).toBe(second.close)
    // 正在走的那一秒随时钟往前：过一会儿成交更多了。
    expect(simBars(SIM1, 'S1', { limit: 1, now: NOW + 400 })[0].volume).toBeGreaterThan(second.volume)
    const later = NOW + 10 * MIN
    const settled = simBars(SIM1, 'M1', { end: live.time, limit: 1, now: later })[0]
    expect(simBars(SIM1, 'M1', { end: live.time, limit: 1, now: later + 86_400_000 })[0]).toEqual(settled)
    expect(settled.high).toBeGreaterThanOrEqual(live.high)
    expect(settled.low).toBeLessThanOrEqual(live.low)
  })

  // 精度最粗和最细的两个品种；日线以上第一次要把起点以来的每一天都算一遍（约 0.6 秒 / 品种），给足时间。
  it('每个周期的 K 线都合法：高低包住开收、价格按精度取整、主动买量不超过总量', { timeout: 20_000 }, () => {
    for (const timeframe of simTimeframes()) {
      for (const instrument of [SIM1, SIM4])
        expectValid(simBars(instrument, timeframe, { limit: 50, now: NOW }), instrument.precision)
    }
  })

  // 自定义周期（#225）：模拟市场对任意合法的「单位 + 数字」都从它自己的分钟、秒路径合成，用较小周期逐根合出来对照。
  it('7 分钟 K 线就是其中的 1 分钟 K 线合起来；当天最后一根只有 5 分钟，次日从 0 点重新起算', () => {
    const DAY = 86_400_000
    const now = Date.UTC(2026, 9, 6, 12, 0, 0)
    const sevens = simBars(SIM1, 'M7', { start: now - 3 * DAY, end: now - DAY, limit: 2000, now })
    const midnights = sevens.filter((bar) => bar.time % DAY === 0)
    expect(midnights.length).toBeGreaterThanOrEqual(2)
    for (const bar of sevens) expect((bar.time % DAY) % (7 * MIN)).toBe(0)
    const last = sevens.find((bar) => bar.time % DAY === 23 * 60 * MIN + 55 * MIN)!
    const parts = simBars(SIM1, 'M1', { start: last.time, end: last.time + 4 * MIN, limit: 100, now })
    expect(parts).toHaveLength(5)
    // 这一根的下一根是次日 0 点开的，不接着 23:55 往后数。
    expect(sevens[sevens.indexOf(last) + 1]?.time).toBe(last.time + 5 * MIN)
    const merged = combineBars(last.time, parts)
    expect([merged.open, merged.high, merged.low, merged.close]).toEqual([last.open, last.high, last.low, last.close])
    expect(close(merged.volume, last.volume)).toBe(true)
    for (const bar of sevens.slice(5, 60)) {
      const ones = simBars(SIM1, 'M1', { start: bar.time, end: bar.time + 6 * MIN, limit: 7, now })
      const sum = combineBars(bar.time, ones)
      expect([sum.open, sum.high, sum.low, sum.close]).toEqual([bar.open, bar.high, bar.low, bar.close])
      expect(close(sum.volume, bar.volume)).toBe(true)
    }
  })

  it('45 秒 K 线是其中 45 根 1 秒 K 线合起来，不跟分钟对齐', () => {
    const bars = simBars(SIM2, 'S45', { end: NOW - 10 * MIN, limit: 4, now: NOW })
    expect(bars.map((bar) => bar.time % 45_000)).toEqual([0, 0, 0, 0])
    expect(bars[1].time - bars[0].time).toBe(45_000)
    for (const bar of bars) {
      const seconds = simBars(SIM2, 'S1', { start: bar.time, end: bar.time + 44_000, limit: 45, now: NOW })
      expect(seconds).toHaveLength(45)
      const merged = combineBars(bar.time, seconds)
      expect([merged.open, merged.high, merged.low, merged.close]).toEqual([bar.open, bar.high, bar.low, bar.close])
      expect(close(merged.volume, bar.volume)).toBe(true)
    }
  })

  it('3 小时、2 日、2 周、6 月也能取，都是更小周期合出来的', () => {
    const [hours] = simBars(SIM4, 'H3', { end: NOW - 86_400_000, limit: 1, now: NOW })
    const hourly = simBars(SIM4, 'H1', { start: hours.time, end: hours.time + 2 * 3_600_000, limit: 3, now: NOW })
    const sum = combineBars(hours.time, hourly)
    expect([sum.open, sum.high, sum.low, sum.close]).toEqual([hours.open, hours.high, hours.low, hours.close])
    const [days] = simBars(SIM4, 'D2', { end: NOW - 10 * 86_400_000, limit: 1, now: NOW })
    const daily = simBars(SIM4, 'D', { start: days.time, end: days.time + 86_400_000, limit: 2, now: NOW })
    expect(daily).toHaveLength(2)
    const twoDays = combineBars(days.time, daily)
    expect([twoDays.open, twoDays.high, twoDays.low, twoDays.close]).toEqual([
      days.open,
      days.high,
      days.low,
      days.close,
    ])
    for (const frame of ['W2', 'MN6']) expectValid(simBars(SIM4, frame, { limit: 3, now: NOW }), SIM4.precision)
  })

  it('不认识的周期直接报错', () => {
    expect(() => simBars(SIM1, 'M0', { limit: 10, now: NOW })).toThrow('模拟行情不提供这个周期：M0')
  })

  it('24 小时行情的最新价就是最新那根分钟线的收盘价', () => {
    const quote = simQuote(SIM2, NOW)!
    expect(quote.last).toBe(simBars(SIM2, 'M1', { limit: 1, now: NOW })[0].close)
    expect(quote.quoteVolume).toBeGreaterThan(0)
  })
})

describe('模拟品种的数量步长', () => {
  it('每个模拟加密品种都有数量步长和最小下单量（正数），再平衡、下单表单才有整手可取整（A 股的手数由交易规则给）', () => {
    const crypto = SIM_INSTRUMENTS.filter((item) => item.category === 'crypto')
    for (const item of crypto) {
      expect(item.qtyStep).toBeGreaterThan(0)
      expect(item.minQty).toBeGreaterThan(0)
      // 步长是 10 的幂的 1 倍或 5 倍…这里只要求：最小下单量不比步长小
      expect(item.minQty!).toBeGreaterThanOrEqual(item.qtyStep!)
    }
    expect(crypto.map((item) => [item.base, item.qtyStep])).toEqual([
      ['SIM1', 0.00001],
      ['SIM2', 0.0001],
      ['SIM3', 0.001],
      ['SIM4', 0.1],
    ])
  })
})
