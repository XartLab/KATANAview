// SPDX-License-Identifier: AGPL-3.0-only
// 交易日落后数的金样例（#2773）：cn-freshness.vectors.json 的 behind 是我们的口径；tsp 是同一组输入在 TSP 的 _biz_days_behind
// （backend/app/custom/assistant/tools.py:1013，读取提交 ef7a9c9，MIT）里用 Python 3 跑出来的，只作对照、不断言：
// 两边不同的几条就是口径差（休市日、今天还没收盘），见 cn-freshness.ts 的说明。以后搬 Rust 照这份样例对数。
import { describe, expect, it } from 'vite-plus/test'
import { cnTradingDaysBehind, latestClosedCnTradingDay } from './cn-freshness'
import vectors from './cn-freshness.vectors.json'

describe('A 股数据落后几个交易日', () => {
  it.each(vectors)('$name', ({ asOf, now, behind }) => {
    expect(cnTradingDaysBehind(Date.parse(asOf), Date.parse(now))).toBe(behind)
  })

  it('样例里有跟 TSP 不同的（休市日、今天没收盘），证明排休市日这件事真在起作用', () => {
    const differ = vectors.filter((item) => item.behind !== item.tsp).map((item) => item.name)
    expect(differ).toEqual(
      expect.arrayContaining([expect.stringContaining('国庆'), expect.stringContaining('下周一早上')]),
    )
  })

  it('最近一个已收盘的交易日：周末与长假回到节前最后一天，收盘后才算今天', () => {
    expect(latestClosedCnTradingDay(Date.parse('2026-11-29T12:00:00+08:00'))).toBe('2026-11-27')
    expect(latestClosedCnTradingDay(Date.parse('2026-10-07T23:00:00+08:00'))).toBe('2026-09-30')
    expect(latestClosedCnTradingDay(Date.parse('2026-11-30T14:59:00+08:00'))).toBe('2026-11-27')
    expect(latestClosedCnTradingDay(Date.parse('2026-11-30T15:00:00+08:00'))).toBe('2026-11-30')
  })
})
