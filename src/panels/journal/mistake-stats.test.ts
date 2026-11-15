// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  buildTrips,
  utcClock,
  type Account,
  type JournalFilter,
  type Tag,
  type TripFill,
  type TripReview,
} from '@katanaview/ledger'
import { mistakeStats } from './mistake-stats'
import { tripRows } from './trips-view'

const spec = {
  ref: 'BTCUSDT.BINANCE',
  kind: 'linear',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.01',
  contractSize: '1',
  qtyStep: '0.001',
  allowShort: true,
} as unknown as Parameters<typeof buildTrips>[1]
const T = (day: number, hour: number) => Date.UTC(2026, 9, day, hour)
let seq = 0
const fill = (id: string, side: 'buy' | 'sell', qty: string, price: string, time: number): TripFill => ({
  id,
  kind: 'fill',
  side,
  qty,
  price,
  time,
  seq: seq++,
  fees: [],
})
const account = { id: 'a1', name: 'a1', source: 'manual', currency: 'USDT', archivedAt: null } as unknown as Account
const all: JournalFilter = {
  period: 'all',
  from: '',
  to: '',
  account: '',
  source: '',
  instrument: '',
  playbook: '',
  fills: '',
}
// 四笔已平：+10、−4、+6、0（平局）；一笔进行中（已平的一段 +3）
const trips = buildTrips(
  [
    fill('f1', 'buy', '1', '100', T(1, 1)),
    fill('f2', 'sell', '1', '110', T(1, 2)),
    fill('f3', 'buy', '1', '100', T(2, 1)),
    fill('f4', 'sell', '1', '96', T(2, 2)),
    fill('f5', 'buy', '1', '100', T(3, 1)),
    fill('f6', 'sell', '1', '106', T(3, 2)),
    fill('f7', 'buy', '1', '100', T(4, 1)),
    fill('f8', 'sell', '1', '100', T(4, 2)),
    fill('f9', 'buy', '2', '100', T(5, 1)),
    fill('f10', 'sell', '1', '103', T(5, 2)),
  ],
  spec,
  { accountId: 'a1', instrument: 'BTCUSDT.BINANCE' },
)
const tags = [
  { id: 'chase', name: '追高' },
  { id: 'nostop', name: '没设止损' },
] as Tag[]
const review = (index: number, tagIds: string[]) =>
  ({ id: trips[index].id, accountId: 'a1', note: '', playbookId: null, tagIds }) as TripReview
const rows = (reviews: TripReview[], filter = all) =>
  tripRows({ trips, reviews, accounts: [account], filter, now: T(9, 0), clock: utcClock })
const reviews = [review(0, ['chase', 'nostop']), review(1, ['chase']), review(2, [])]
const byName = (list: ReturnType<typeof mistakeStats>) => new Map(list.map((s) => [s.name, s]))

describe('按错误类型的统计', () => {
  it('一笔带两个类型时两行各计一次', () => {
    const stats = byName(mistakeStats(rows(reviews), tags, 'USDT', '没有错误类型'))
    // 追高：+10 和 −4；没设止损：只有 +10
    expect(stats.get('追高')).toMatchObject({ trades: 2, wins: 1, winRate: 0.5 })
    expect(stats.get('追高')!.net.toString()).toBe('6')
    expect(stats.get('追高')!.average!.toString()).toBe('3')
    expect(stats.get('没设止损')).toMatchObject({ trades: 1, wins: 1, winRate: 1 })
    expect(stats.get('没设止损')!.net.toString()).toBe('10')
  })
  it('没打类型（含没写复盘、复盘里类型已删）的归「没有错误类型」；平局进笔数不算盈利；进行中的不算', () => {
    const stats = byName(mistakeStats(rows([...reviews, review(3, ['gone'])]), tags, 'USDT', '没有错误类型'))
    const none = stats.get('没有错误类型')!
    // 第三笔（+6，写了复盘但没勾类型）和第四笔（平局，复盘里只有已删的类型）
    expect(none).toMatchObject({ id: null, trades: 2, wins: 1, winRate: 0.5 })
    expect(none.net.toString()).toBe('6')
    // 进行中的那一笔（+3）哪里都不进
    const total = [...stats.values()].reduce((sum, s) => sum + s.trades, 0)
    expect(total).toBe(5) // 追高 2 + 没设止损 1 + 没有 2（第一笔计了两次）
  })
  it('没有一笔的类型照列，数值是空', () => {
    const stats = byName(mistakeStats(rows([]), tags, 'USDT', '没有错误类型'))
    expect(stats.get('追高')).toMatchObject({ trades: 0, winRate: null, average: null })
    expect(stats.get('没有错误类型')!.trades).toBe(4)
  })
  it('金额合计与「交易」页同过滤下已平行的合计对得上（每笔只在一行时）', () => {
    const one = [review(0, ['chase']), review(1, ['nostop'])]
    const list = rows(one)
    const stats = mistakeStats(list, tags, 'USDT', '没有错误类型')
    const sum = stats.reduce((total, s) => total + Number(s.net), 0)
    const page = list.filter((row) => row.status === 'closed').reduce((total, row) => total + Number(row.net), 0)
    expect(sum).toBe(page)
    expect(page).toBe(12)
  })
  it('按过滤行过滤：只看后两天开仓的笔', () => {
    const filter = { ...all, period: 'custom', from: '2026-10-03', to: '2026-10-04' } as JournalFilter
    const stats = byName(mistakeStats(rows(reviews, filter), tags, 'USDT', '没有错误类型'))
    expect(stats.get('追高')!.trades).toBe(0)
    expect(stats.get('没有错误类型')!.trades).toBe(2)
  })
  it('只算选中的那一种币种', () => {
    const stats = mistakeStats(rows(reviews), tags, 'USD', '没有错误类型')
    expect(stats.every((s) => s.trades === 0)).toBe(true)
  })
})
