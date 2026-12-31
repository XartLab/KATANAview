// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, expect, it } from 'vite-plus/test'
import { utcClock, type BookLeaf, type JournalRow, type PositionRow } from '@katanaview/ledger'
import { activateLocale } from '../../i18n/i18n'
import type { NewsRow } from '../kit/news/news-data'
import { UNKNOWN_OWNER } from './attribution'
import { todaySeries, todayView, todayWindow } from './today-model'
import { stopDistance } from './position-book'

beforeAll(() => activateLocale('zh-CN'))
const now = Date.UTC(2026, 11, 29, 12)
const start = now - 12 * 3600000
const row = (
  id: string,
  pnl: string | null,
  currency = 'USD',
  source: JournalRow['accountSource'] = 'paper',
): JournalRow => ({
  key: id,
  accountId: id,
  accountSource: source,
  estimated: false,
  instrument: 'BTCUSDT.BINANCE',
  closeId: id,
  openId: null,
  direction: 'long',
  qty: '1',
  openPrice: '10',
  closePrice: '11',
  openTime: start,
  closeTime: now,
  ticks: null,
  pnl,
  pnlCurrency: currency,
  fees: [{ currency, amount: '0.1' }],
  flags: [],
  note: '',
  playbookId: null,
  notional: '11',
  notionalCurrency: currency,
})
it('按日志时区日切，含起点，不读未来', () => {
  const range = todayWindow(now, utcClock)
  expect([start - 1, start, now, now + 1].filter(range.includes)).toEqual([start, now])
})
it('按平仓委托归属，同品种两策略不串，扣费后按模式和币种分列', () => {
  const rows = [row('甲', '2'), row('乙', '-1'), row('丙', '3', 'EUR'), row('丁', '7', 'USD', 'live')]
  const series = todaySeries(rows, (r) => r.closeId)
  expect(series.map((s) => s.net?.toString())).toEqual(['0.8', '2.9', '6.9'])
  expect(series[0]!.bars.map((b) => [b.key, b.value])).toEqual([
    ['甲', 1.9],
    ['乙', -1.1],
  ])
  expect(
    todaySeries(
      rows.filter((r) => r.closeId === '乙'),
      (r) => r.closeId,
    )[0]!.net?.toString(),
  ).toBe('-1.1')
})
it('缺成本不补零，异币费用不冒充已扣', () => {
  expect(todaySeries([row('甲', null), row('乙', '3')], () => '甲')[0]!.net).toBeNull()
  expect(todaySeries([{ ...row('甲', '3'), fees: [{ amount: '1', currency: 'EUR' }] }], () => '甲')[0]!.net).toBeNull()
})
it('离止损优先用标记价，停价或没有止损时不报距离', () => {
  const row = { mark: '100', last: '95', stoppedAt: null, stopLoss: '98' }
  expect(stopDistance(row)).toBeCloseTo(2)
  expect(stopDistance({ ...row, stoppedAt: 1 })).toBeUndefined()
  expect(stopDistance({ ...row, stopLoss: null })).toBeUndefined()
})
it('持仓归开仓批次的策略：别的策略刚挂了没成交的单也不改名，混合批次不冒充某一个', () => {
  const view = (lots: string[], selected: string, news: NewsRow[] = []) =>
    todayView(
      {
        accounts: [],
        owners: new Map(),
        orders: [],
        intentStrategy: new Map(),
        funding: [],
        trades: [],
        rows: [],
        owner: (id) => (id === '?' ? UNKNOWN_OWNER : { kind: 'strategy', name: id }),
      },
      todayWindow(now, utcClock),
      [
        {
          accountId: 'a',
          instrument: 'BTC',
          leg: 'net',
          lots: lots.map((id) => ({ id, qty: '1', price: '90', direction: 'long' })),
        },
      ] as unknown as PositionRow[],
      [
        { id: 'l', account: { id: 'a' }, instrument: 'BTC', leg: 'net', held: true, qty: '1', strategy: '乙' },
      ] as BookLeaf[],
      new Map(),
      news,
      'strategy',
      selected,
    )
  expect(view(['甲'], 'strategy:甲').held.map((l) => l.strategy)).toEqual(['甲'])
  expect(view(['甲'], 'strategy:乙').held).toEqual([])
  expect(view(['甲'], '').held.map((l) => l.strategy)).toEqual(['甲'])
  // 账户仅一份持仓，若未平批次合计两份，即使都是甲也不能认领。
  expect(view(['甲', '甲'], 'strategy:甲')).toMatchObject({ held: [], ambiguous: true })
  expect(view(['甲', '乙'], '').held.map((l) => l.strategy)).toEqual(['未归属'])
  expect(view(['甲', '乙'], 'strategy:甲')).toMatchObject({ held: [], ambiguous: true })
  const story = (key: string, time: number, symbol: string) => ({ key, time, symbols: [symbol] }) as NewsRow
  // 自己持仓的消息在前，后来的无关消息在后
  expect(
    view(['甲'], '', [story('旧', now - 2, 'BTC'), story('新', now - 1, 'ETH')]).stories.map((r) => r.key),
  ).toEqual(['旧', '新'])
})
