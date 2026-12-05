// SPDX-License-Identifier: AGPL-3.0-only
// 竞价 vs 收盘（#2704）的金样例：cn-auction-close.vectors.json 的期望值按文件头的口径手算（如 P：(1.10 ÷ 1.05 − 1) = 4.76%），
// 不是跑实现得来的。
import { describe, expect, it } from 'vite-plus/test'
import { auctionCloseRows, auctionCloseSummary } from './cn-auction-close'
import vectors from './cn-auction-close.vectors.json'

describe('竞价 vs 收盘（#2704）', () => {
  it.each(vectors)('金样例：$name', ({ input, rows, summary }) => {
    const got = auctionCloseRows({
      auction: input.auction,
      close: new Map(input.close as [string, number | null][]),
      limitUp: input.limitUp ? new Set(input.limitUp) : null,
      limit: input.limit,
    })
    expect(got).toEqual(rows)
    expect(auctionCloseSummary(got)).toEqual(summary)
  })
})
