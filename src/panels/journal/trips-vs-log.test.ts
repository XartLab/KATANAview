// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort, dec, utcClock, type Cashflow, type JournalFilter } from '@katanaview/ledger'
import { BTC_PERP, T0, trade, usdt } from '@katanaview/ledger/testing'
import { activateLocale } from '../../i18n/i18n'
import { readJournalData } from './journal-data'
import { tripFillsColumns, type TripFillRow } from '../ledger-tables/journal-columns'
import { tripFills, tripFlows, tripRows, type TripRow } from './trips-view'

// 合成「一笔一行」不能改钱：台账里逐条记下的成交，按「从开仓到平完」合成一行以后，毛盈亏、手续费、净盈亏加起来
// 要和「日志」页逐条配对的结果一模一样。四种形状各造一份：分批开平、反手（一张成交同时平旧开新）、还没平完、
// 两个账户做同一个品种。坏了会红的是这里的加总，不是某一行的写法。

beforeAll(() => activateLocale('zh-CN'))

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

async function seeded() {
  let next = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * 3600_000,
    newId: () => String(++next),
  })
  await ledger.ready
  ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
  const create = (name: string) =>
    (ledger.action({ type: 'account.create', name, currency: 'USDT' }, 'ui') as { id: string }).id
  const add = (account: string, trades: ReturnType<typeof trade>[]) =>
    ledger.action({ type: 'trade.add', account, trades }, 'ui')
  const a1 = create('甲')
  const a2 = create('乙')
  // 甲：分批开（0.3 + 0.2）、分批减（先 0.2，再一张 0.8 的卖单）。后一张卖单先平掉剩下的 0.3 多头，
  // 余下 0.5 在同一张成交里反手开成空头；再分两次买回平空。接着又开了 0.2 多头，没平（trade 7）。
  add(a1, [
    trade(1, 'buy', '0.3', '100', { fees: [usdt('0.03')] }),
    trade(2, 'buy', '0.2', '102', { fees: [usdt('0.02')] }),
    trade(3, 'sell', '0.2', '104', { fees: [usdt('0.02')] }),
    trade(4, 'sell', '0.8', '103', { fees: [usdt('0.08')] }),
    trade(5, 'buy', '0.3', '101', { fees: [usdt('0.03')] }),
    trade(6, 'buy', '0.2', '99', { fees: [usdt('0.02')] }),
    trade(7, 'buy', '0.2', '98', { fees: [usdt('0.02')] }),
  ])
  // 乙：同一个品种，一笔完整的空头
  add(a2, [trade(1, 'sell', '1', '100', { fees: [usdt('0.1')] }), trade(9, 'buy', '1', '97', { fees: [usdt('0.1')] })])
  return { ledger, a1, a2 }
}

const sumOf = (values: readonly string[]) => values.reduce((total, value) => total.plus(dec(value)), dec('0'))

describe('一笔一行与逐条配对：钱一分不差', () => {
  it('已平的几笔：毛盈亏、手续费、净盈亏的合计等于日志页逐条之和', async () => {
    const { ledger } = await seeded()
    const data = readJournalData(ledger)
    const closed = tripRows({
      trips: data.trips,
      reviews: [],
      accounts: data.accounts,
      filter: all,
      now: T0 + 24 * 3600_000,
      clock: utcClock,
    }).filter((row) => row.status === 'closed')
    // 甲 2 笔已平（多头、反手出来的空头）+ 乙 1 笔
    expect(closed).toHaveLength(3)
    const fromLog = data.rows.filter((row) => row.closeId !== undefined && row.pnl !== null)
    const logPnl = sumOf(fromLog.map((row) => row.pnl!))
    // 逐条的手续费只分摊到已平的段；未平那一笔的开仓手续费不在里面（见下一条）
    const logNet = sumOf(
      fromLog.map((row) =>
        dec(row.pnl!)
          .minus(sumOf(row.fees.map((fee) => fee.amount)))
          .toFixed(),
      ),
    )
    const closedPnl = sumOf(closed.map((row) => row.pnl))
    expect(closedPnl.toFixed()).toBe(logPnl.toFixed())
    expect(sumOf(closed.map((row) => row.net)).toFixed()).toBe(logNet.toFixed())
    for (const row of closed)
      expect(dec(row.net).toFixed(), row.id).toBe(
        dec(row.pnl)
          .minus(sumOf(row.fees.map((fee) => fee.amount)))
          .toFixed(),
      )
  })

  it('还没平完的一笔：已平部分的毛盈亏算进去，手续费只扣已平部分分摊的；总手续费等于全部成交之和', async () => {
    const { ledger, a1 } = await seeded()
    const data = readJournalData(ledger)
    const rows = tripRows({
      trips: data.trips,
      reviews: [],
      accounts: data.accounts,
      filter: all,
      now: T0 + 24 * 3600_000,
      clock: utcClock,
    })
    const open = rows.filter((row) => row.status === 'open')
    expect(open).toHaveLength(1)
    expect(open[0]).toMatchObject({ accountId: a1, direction: 'long', qty: '0.2', closeTime: null, holdMs: null })
    // 空头平完后又买了 0.2 开出的多头，一点都没平：净盈亏是 0，开仓的手续费另列着
    expect(open[0].pnl).toBe('0')
    expect(open[0].net).toBe('0')
    expect(open[0].fees).toEqual([{ currency: 'USDT', amount: '0.02' }])
    expect(open[0].closedFees).toEqual([])
    // 手续费总和：每张成交的手续费都落在某一笔里，不多不少
    const everyFee = sumOf(data.trades.flatMap((item) => item.fees.map((fee) => fee.amount)))
    expect(sumOf(rows.flatMap((row) => row.fees.map((fee) => fee.amount))).toFixed()).toBe(everyFee.toFixed())
  })

  it('反手：一张成交同时平掉旧仓、开出新仓，拆成两笔，各自带对应数量的手续费，手续费一分不丢', async () => {
    const { ledger, a1 } = await seeded()
    const data = readJournalData(ledger)
    const mine = tripRows({
      trips: data.trips,
      reviews: [],
      accounts: data.accounts,
      filter: { ...all, account: a1 },
      now: T0 + 24 * 3600_000,
      clock: utcClock,
    }).sort((x, y) => x.openTime - y.openTime)
    expect(mine.map((row) => [row.direction, row.status, row.qty])).toEqual([
      ['long', 'closed', '0.5'],
      ['short', 'closed', '0.5'],
      ['long', 'open', '0.2'],
    ])
    // 多头那一笔：0.3@100 + 0.2@102 买入，0.2@104 卖出，再 0.3@103 卖出（反手那张 0.8 的前 0.3）
    expect(mine[0]).toMatchObject({ avgEntry: '100.8', avgExit: '103.4' })
    expect(dec(mine[0].pnl).toFixed()).toBe('1.3')
    // 空头那一笔：反手那张 0.8 卖单的后 0.5@103，0.3@101 与 0.2@99 买回
    expect(mine[1]).toMatchObject({ avgEntry: '103', avgExit: '100.2' })
    expect(dec(mine[1].pnl).toFixed()).toBe('1.4')
    // 反手那张 0.8 的手续费 0.08 按数量拆：0.03 归多头，0.05 归空头
    const fee = (row: TripRow) => sumOf(row.fees.map((item) => item.amount)).toFixed()
    expect(fee(mine[0])).toBe('0.1')
    expect(fee(mine[1])).toBe('0.1')
  })

  it('两个账户做同一个品种：各分各的，不串账，合计等于各账户的和', async () => {
    const { ledger, a1, a2 } = await seeded()
    const data = readJournalData(ledger)
    const rows = tripRows({
      trips: data.trips,
      reviews: [],
      accounts: data.accounts,
      filter: all,
      now: T0 + 24 * 3600_000,
      clock: utcClock,
    })
    const of = (account: string) => rows.filter((row) => row.accountId === account)
    expect(of(a2)).toHaveLength(1)
    expect(of(a2)[0]).toMatchObject({ direction: 'short', status: 'closed', qty: '1', avgEntry: '100', avgExit: '97' })
    expect(of(a2)[0].net).toBe('2.8')
    expect(sumOf(rows.map((row) => row.net)).toFixed()).toBe(
      sumOf(of(a1).map((row) => row.net))
        .plus(sumOf(of(a2).map((row) => row.net)))
        .toFixed(),
    )
  })

  it('反手那张成交在两笔详情里各写分到的数量和手续费，并带着整张多大', async () => {
    const { ledger, a1 } = await seeded()
    const data = readJournalData(ledger, a1)
    const [long, short] = [...data.trips].sort((x, y) => x.openTime - y.openTime)
    const reversal = (trip: (typeof data.trips)[number]) =>
      tripFills(trip, data.trades)
        .filter((item) => item.splitFrom !== null)
        .map(({ trade: item, splitFrom }) => [item.qty, item.fees, splitFrom])
    expect(reversal(long)).toEqual([['0.3', [{ kind: 'commission', amount: '0.03', currency: 'USDT' }], '0.8']])
    expect(reversal(short)).toEqual([['0.5', [{ kind: 'commission', amount: '0.05', currency: 'USDT' }], '0.8']])
    // 详情表里的手续费加起来就是汇总里的手续费
    for (const trip of data.trips)
      expect(
        sumOf(tripFills(trip, data.trades).flatMap(({ trade: item }) => item.fees.map((fee) => fee.amount))).toFixed(),
      ).toBe(sumOf(trip.fees.map((fee) => fee.amount)).toFixed())
    const qty = tripFillsColumns.find((column) => column.id === 'executions-qty')!
    const row = { qty: '0.3', splitFrom: '0.8', places: { price: 1, qty: 1 } } as TripFillRow
    expect(qty.text(row)).toContain('原单 0.8')
  })

  it('资金费按这一笔的持有时间单列，不进净盈亏；反手那一刻的只算一次', () => {
    const flow = (time: number, amount: string, patch = {}) =>
      ({ kind: 'funding', accountId: 'a', instrument: 'X', currency: 'USDT', time, amount, ...patch }) as Cashflow
    const flows = [
      flow(10, '-9'),
      flow(20, '-2'),
      flow(30, '-1'),
      flow(20, '5', { accountId: 'b' }),
      flow(20, '7', { kind: 'interest' }),
    ]
    const scope = { accountId: 'a', instrument: 'X' }
    expect(tripFlows('funding', { ...scope, openTime: 10, closeTime: 30 }, flows)).toEqual([
      { currency: 'USDT', amount: '-3' },
    ])
    expect(tripFlows('funding', { ...scope, openTime: 30, closeTime: null }, flows)).toEqual([])
    expect(
      tripFlows('platform_cover', { ...scope, openTime: 10, closeTime: 30 }, [
        ...flows,
        flow(30, '158', { kind: 'platform_cover' }),
      ]),
    ).toEqual([{ currency: 'USDT', amount: '158' }])
  })
})
