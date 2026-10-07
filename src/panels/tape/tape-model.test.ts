import { describe, expect, it } from 'vitest'
import type { Trade } from '@katanaview/chart'
import { formatTime } from '../kit/time-format'
import { LARGE_MULTIPLE, MAX_TRADES, filterTrades, formatSize, isLarge, mergeTrades, recentStats, tradeRate } from './tape-model'

const trade = (id: string, time: number, price: number, amount: number, side: Trade['side'] = 'buy'): Trade => ({ id, time, price, amount, side })

describe('Tape 模型', () => {
  it('合并：按 id 去重、最新的在前、最多 MAX_TRADES 笔', () => {
    const history = [trade('a', 1, 10, 1), trade('b', 2, 10, 1), trade('c', 3, 10, 1)]
    const merged = mergeTrades([], history)
    expect(merged.map((item) => item.id)).toEqual(['c', 'b', 'a'])
    // 实时推来的跟历史有重叠（先订再拉）：重的那笔只留一份。
    const next = mergeTrades(merged, [trade('c', 3, 10, 1), trade('d', 4, 10, 1)])
    expect(next.map((item) => item.id)).toEqual(['d', 'c', 'b', 'a'])
    // 历史回来之前先到的实时成交跟历史拼成一批进来：这一批里自己重的也只留一份。
    expect(mergeTrades([], [...history, trade('c', 3, 10, 1)]).map((item) => item.id)).toEqual(['c', 'b', 'a'])
    const many = Array.from({ length: MAX_TRADES + 10 }, (_, index) => trade(`t${index}`, index, 10, 1))
    const capped = mergeTrades([], many)
    expect(capped).toHaveLength(MAX_TRADES)
    expect(capped[0].id).toBe(`t${MAX_TRADES + 9}`)
  })

  it('筛选：方向与最小金额（按美元）', () => {
    const trades = [trade('a', 1, 100, 1, 'buy'), trade('b', 2, 100, 3, 'sell'), trade('c', 3, 100, 0.5, 'sell')]
    expect(filterTrades(trades, { side: 'all', minNotional: 0 }).map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(filterTrades(trades, { side: 'sell', minNotional: 0 }).map((item) => item.id)).toEqual(['b', 'c'])
    expect(filterTrades(trades, { side: 'all', minNotional: 100 }).map((item) => item.id)).toEqual(['a', 'b'])
    expect(filterTrades(trades, { side: 'buy', minNotional: 200 })).toEqual([])
  })

  it('大单：金额到最近平均的 LARGE_MULTIPLE 倍才加粗；强度条按最近最大的一笔', () => {
    const trades = [trade('w', 9, 100, 20), ...Array.from({ length: 9 }, (_, index) => trade(`s${index}`, index, 100, 1))]
    const { average, max } = recentStats(trades)
    expect(average).toBeCloseTo((2000 + 900) / 10)
    expect(max).toBe(2000)
    expect(isLarge(trades[0], average)).toBe(2000 >= LARGE_MULTIPLE * average)
    expect(isLarge(trades[1], average)).toBe(false)
    expect(recentStats([])).toEqual({ average: 0, max: 0 })
  })

  it('速率：最近 10 秒的笔数 ÷ 10', () => {
    const now = 100_000
    const trades = [trade('a', now - 100, 1, 1), trade('b', now - 5_000, 1, 1), trade('c', now - 9_999, 1, 1), trade('d', now - 10_000, 1, 1), trade('e', now - 20_000, 1, 1)]
    expect(tradeRate(trades, now)).toBeCloseTo(0.3)
    expect(tradeRate([], now)).toBe(0)
  })

  it('时间是本地时间到秒；数量按单位', () => {
      const date = new Date(2026, 9, 7, 9, 5, 3, 456)
      expect(formatTime(date.getTime())).toBe('09:05:03')
      expect(formatSize(trade('a', 0, 60_000, 0.5), 'usd')).toBe('$30.0K')
      expect(formatSize(trade('a', 0, 60_000, 4), 'usd')).toBe('$240.0K')
      expect(formatSize(trade('a', 0, 60_000, 40), 'usd')).toBe('$2.40M')
      expect(formatSize(trade('a', 0, 60_000, 0.0123), 'base')).toBe('0.0123')
      expect(formatSize(trade('a', 0, 0.5, 25_000), 'base')).toBe('25.0K')
      expect(formatSize(trade('a', 0, 1, 1_234), 'base')).toBe('1,234')
  })

  it('时间可带毫秒（ATAS 的「显示毫秒」）', () => {
    expect(formatTime(new Date(2026, 9, 7, 9, 5, 3, 7).getTime(), true)).toBe('09:05:03.007')
  })

  it('数量的写法：不缩写时整数加千分位；指定小数位时缩写与不缩写都照它', () => {
    const whale = trade('a', 0, 60_000, 4.5)
    expect(formatSize(whale, 'usd', { abbreviate: false, digits: null })).toBe('$270,000')
    expect(formatSize(whale, 'usd', { abbreviate: true, digits: 0 })).toBe('$270K')
    expect(formatSize(whale, 'usd', { abbreviate: false, digits: 2 })).toBe('$270,000.00')
    expect(formatSize(trade('a', 0, 0.5, 12_345.6), 'base', { abbreviate: false, digits: null })).toBe('12,346')
    expect(formatSize(trade('a', 0, 0.5, 12_345.6), 'base', { abbreviate: true, digits: 3 })).toBe('12.346K')
    expect(formatSize(trade('a', 0, 60_000, 0.0123), 'base', { abbreviate: false, digits: null })).toBe('0.0123')
  })
})
