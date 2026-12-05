// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  auctionLimitState,
  auctionRows,
  auctionTrails,
  liveReturns,
  pastReturns,
  type AuctionSnapshot,
} from './cn-auction'

const row = (symbol: string, last: number, changePercent: number, amount: number) => ({
  symbol,
  name: symbol,
  board: 'main',
  last,
  changePercent,
  amount,
  volume: 1,
})

describe('竞价走势 auctionTrails', () => {
  it('一分钟一格共 11 格；整份缺的分钟与快照里没有这只票的分钟是 null，不插值', () => {
    const snapshots: AuctionSnapshot[] = [
      { minute: 9 * 60 + 15, rows: [row('A', 10, 1, 1), row('B', 10, -1, 1)] },
      { minute: 9 * 60 + 16, rows: [row('A', 10, 2, 1)] },
      // 09:17 整份缺
      { minute: 9 * 60 + 18, rows: [row('A', 10, 3, 1), row('B', 10, -2, 1)] },
      { minute: 9 * 60 + 25, rows: [row('A', 10, 5, 1), row('B', 10, -3, 1)] },
      // 区间外的不收
      { minute: 9 * 60 + 26, rows: [row('A', 10, 9, 1)] },
    ]
    const trails = auctionTrails(snapshots)
    expect(trails.get('A')).toEqual([1, 2, null, 3, null, null, null, null, null, null, 5])
    expect(trails.get('B')).toEqual([-1, null, null, -2, null, null, null, null, null, null, -3])
  })
})

describe('竞价涨停 auctionLimitState', () => {
  const main = { percent: 10, tick: 0.01 }
  it('竞价价到涨停价是 up、到跌停价是 down、其余 none', () => {
    // 昨收 10.00：涨停 11.00、跌停 9.00。
    expect(auctionLimitState(11, 10, main)).toBe('up')
    expect(auctionLimitState(9, -10, main)).toBe('down')
    expect(auctionLimitState(10.99, 9.9, main)).toBe('none')
  })
  it('四舍五入后不到整 10% 的涨停价也认得（昨收 2.13 的涨停是 2.34，涨幅 9.86%）', () => {
    expect(auctionLimitState(2.34, 9.86, main)).toBe('up')
    expect(auctionLimitState(2.33, 9.39, main)).toBe('none')
  })
  it('高价股：两位小数的涨幅还原出好几个昨收、判得不一样就判不了；有昨收照判', () => {
    // 1358.03 / 1234.57 与 / 1234.58 都是 +10.00%：前者涨停价正是 1358.03，后者是 1358.04。
    expect(auctionLimitState(1358.03, 10.0, main)).toBeNull()
    expect(auctionLimitState(1358.03, 10.0, { ...main, prevClose: 1234.57 })).toBe('up')
    // 几个候选都判一样的照给结论：昨收 10.00 的 11.00 只还原得出一个昨收。
    expect(auctionLimitState(11, 10, main)).toBe('up')
  })
  it('反推的昨收有歧义时判不了（#2668 评审：昨收 300 与 299.99 下竞价 329.99 都是 +10.00%）；给了昨收就按它判', () => {
    expect(auctionLimitState(329.99, 10, main)).toBeNull()
    expect(auctionLimitState(329.99, 10, { ...main, prevClose: 300 })).toBe('none')
    expect(auctionLimitState(329.99, 10, { ...main, prevClose: 299.99 })).toBe('up')
    // 有昨收时涨幅缺也判得了。
    expect(auctionLimitState(330, null, { ...main, prevClose: 300 })).toBe('up')
  })
  it('ST 是 5%、创业板 20%；缺价、缺涨幅、不设涨跌幅判不了是 null', () => {
    expect(auctionLimitState(3.37, 4.98, { percent: 5, tick: 0.01 })).toBe('up')
    expect(auctionLimitState(12, 20, { percent: 20, tick: 0.01 })).toBe('up')
    expect(auctionLimitState(null, 1, main)).toBeNull()
    expect(auctionLimitState(10, null, main)).toBeNull()
    expect(auctionLimitState(10, 1, null)).toBeNull()
  })
})

describe('收益对照', () => {
  it('往日：开盘买到收盘、全天、次日（次日收盘对次日的昨收，除权日不把分红算成跌）', () => {
    expect(pastReturns({ open: 10, close: 11, prev: 10.5 }, { open: 11, close: 10.45, prev: 10.45 })).toEqual({
      fromOpen: 10,
      dayChange: 4.76,
      nextChange: 0,
    })
  })
  it('日线存档里没有那天或下一天：那几列是 null，不写 0', () => {
    expect(pastReturns({ open: 10, close: 11, prev: 10 }, null)).toEqual({
      fromOpen: 10,
      dayChange: 10,
      nextChange: null,
    })
    expect(pastReturns(null, null)).toEqual({ fromOpen: null, dayChange: null, nextChange: null })
    expect(pastReturns({ open: Number.NaN, close: 11, prev: 10 }, null).fromOpen).toBeNull()
  })
  it('当天：现价涨幅、现价对竞价价，次日是 null', () => {
    expect(liveReturns(10.5, 5, 10)).toEqual({ fromOpen: 5, dayChange: 5, nextChange: null })
    expect(liveReturns(null, null, 10)).toEqual({ fromOpen: null, dayChange: null, nextChange: null })
  })
})

describe('竞价榜 auctionRows', () => {
  const input = (snapshots: AuctionSnapshot[]) => ({
    snapshots,
    prevStreaks: new Map([['A', 2]]),
    themes: new Map([['A', '机器人+减速器']]),
    limitOf: () => ({ percent: 10, tick: 0.01 }),
    returnsOf: (symbol: string) => pastReturns(symbol === 'A' ? { open: 11, close: 12.1, prev: 10 } : null, null),
  })

  it('最后一份是竞价结果，叠题材、昨日连板（不在池里是 0）、竞价涨停、走势与收益', () => {
    const rows = auctionRows(
      input([
        { minute: 9 * 60 + 25, rows: [row('A', 11, 10, 8e7), row('B', 9.8, -2, 5e7)] },
        { minute: 9 * 60 + 20, rows: [row('A', 10.8, 8, 3e7), row('B', 9.9, -1, 5e7)] },
      ]),
    )
    expect(rows[0]).toMatchObject({
      symbol: 'A',
      price: 11,
      lateAmount: 5e7,
      themes: '机器人+减速器',
      prevStreak: 2,
      limit: 'up',
      fromOpen: 10,
      dayChange: 21,
      nextChange: null,
    })
    expect(JSON.parse(String(rows[0]!.trail))).toEqual([null, null, null, null, null, 8, null, null, null, null, 10])
    expect(rows[1]).toMatchObject({ themes: null, prevStreak: 0, limit: 'none', lateAmount: 0, dayChange: null })
  })

  it('昨日涨停池取不到：prevStreak 整列是 null，不写 0；没有快照是空表', () => {
    const rows = auctionRows({ ...input([{ minute: 9 * 60 + 25, rows: [row('B', 10, 0, 1)] }]), prevStreaks: null })
    expect(rows[0]!.prevStreak).toBeNull()
    expect(auctionRows(input([]))).toEqual([])
  })
})
