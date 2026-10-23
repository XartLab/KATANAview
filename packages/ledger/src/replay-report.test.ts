// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { readFileSync } from 'node:fs'
import { utcClock } from './journal-clock.ts'
import { filterRows } from './journal-filter.ts'
import { statsByCurrency, statTripOf, type JournalStats } from './journal-stats.ts'
import { createLedger } from './ledger-store.ts'
import { createMemoryPort } from './port.ts'
import { buildReplayReport } from './replay-report.ts'
import { BTC_PERP, T0, trade, usdt } from './test-data.ts'
import type { Trip } from './trips.ts'
import type { Account } from './types.ts'

// 回放交易的报告（#253）：与交易日志同一套算法——报告里的数字不是自己算的，是台账派生的一笔笔交易（#579，统计按「一笔」算）和交易日志的统计。
// 这里手算一遍对上，并断言「同一个账户，交易日志统计出来的和报告里的是同一份」。

const options = { clock: utcClock, annualDays: 365 }

/** 一个回放账户（初始资金 10000）和手算得出的两笔平仓：多头 +20、空头 −5，佣金共 1.085。 */
async function build() {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => T0 + 86_400_000 })
  await ledger.ready
  const writer = ledger.claimAdapter('venue')
  const made = writer({
    type: 'account.create',
    name: '回放一',
    currency: 'USDT',
    source: 'replay',
    external: { provider: 'venue', ref: 'x' },
    replay: {
      instrument: BTC_PERP.ref,
      start: T0,
      cash: '10000',
      commissionRate: '0.0004',
      commissionPerUnit: '0',
      slippageTicks: 0,
      limitTouchFills: false,
      lastTime: T0 + 10 * 60_000,
      endedAt: T0 + 10 * 60_000,
    },
  }) as { id: string }
  writer({ type: 'instrument.upsert', spec: BTC_PERP })
  // 另一个手工账户，有自己的成交，报告里不能混进来
  const manual = ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }
  const add = (account: string, trades: unknown[], origin: 'writer' | 'ui' = 'writer') =>
    (origin === 'writer' ? writer : (a: never) => ledger.action(a, 'ui'))({
      type: 'trade.add',
      account,
      trades,
    } as never)
  expect(
    add(made.id, [
      trade(1, 'buy', '2', '100', { fees: [usdt('0.4')] }),
      trade(2, 'sell', '2', '110', { fees: [usdt('0.44')] }),
      trade(3, 'sell', '1', '120', { fees: [usdt('0.12')] }),
      trade(4, 'buy', '1', '125', { fees: [usdt('0.125')] }),
    ]).ok,
  ).toBe(true)
  expect(add(manual.id, [trade(5, 'buy', '1', '100'), trade(6, 'sell', '1', '90')], 'ui').ok).toBe(true)
  const account = (ledger.query({ kind: 'accounts' }) as Account[]).find((a) => a.id === made.id)!
  return { ledger, account, manual: manual.id, writer }
}

const tripsOf = (ledger: Awaited<ReturnType<typeof build>>['ledger']) => ledger.queryAll({ kind: 'trips' }) as Trip[]

describe('回放交易报告', () => {
  it('手算：多头 +20 − 佣金 0.84 = 19.16；空头 −5 − 佣金 0.245 = −5.245；合计 13.915，权益 10013.915', async () => {
    const { ledger, account } = await build()
    const report = buildReplayReport(account, tripsOf(ledger), ledger.journalRows(), options)!
    expect(report.rows).toHaveLength(2)
    const net = (side: 'all' | 'long' | 'short') => report.stats[side].netPnl.toFixed()
    expect([net('all'), net('long'), net('short')]).toEqual(['13.915', '19.16', '-5.245'])
    expect(report.stats.all).toMatchObject({ trades: 2, wins: 1, losses: 1 })
    expect(report.stats.long).toMatchObject({ trades: 1, wins: 1 })
    expect(report.stats.short).toMatchObject({ trades: 1, losses: 1 })
    expect(report.stats.all.maxDrawdown.toFixed()).toBe('5.245')
    // 权益曲线：起点是回放起点的初始资金，然后每笔平仓一个点（只含已平）
    expect(report.equity.map((p) => [p.time, p.equity.toFixed()])).toEqual([
      [T0, '10000'],
      [T0 + 2 * 60_000, '10019.16'],
      [T0 + 4 * 60_000, '10013.915'],
    ])
    expect(report.finalEquity?.toFixed()).toBe('10013.915')
    expect(report.returnRatio).toBeCloseTo(0.0013915, 10)
    expect(report.drawdownRatio).toBeCloseTo(0.0005245, 10)
  })

  it('只算这个账户：手工账户的成交不进报告；没设初始资金就没有权益和比例', async () => {
    const { ledger, account, manual } = await build()
    expect(
      buildReplayReport(account, tripsOf(ledger), ledger.journalRows(), options)!.rows.every(
        (r) => r.accountId === account.id,
      ),
    ).toBe(true)
    expect(ledger.journalRows().some((r) => r.accountId === manual)).toBe(true)
    const noCash = { ...account, replay: { ...account.replay!, cash: null } }
    const report = buildReplayReport(noCash, tripsOf(ledger), ledger.journalRows(), options)!
    expect(report).toMatchObject({ cash: null, finalEquity: null, returnRatio: null, drawdownRatio: null })
    expect(report.equity[0].equity.toFixed()).toBe('0')
    // 手工账户没有回放设置，没有报告
    const plain = (ledger.query({ kind: 'accounts' }) as Account[]).find((a) => a.id === manual)!
    expect(buildReplayReport(plain, tripsOf(ledger), ledger.journalRows(), options)).toBeNull()
  })

  it('跟交易日志是同一份：交易日志按这个账户挑出的交易、按币种统计出来的，字段一个不差', async () => {
    const { ledger, account } = await build()
    const trips = tripsOf(ledger)
    const journal = statsByCurrency(
      trips.filter((trip) => trip.accountId === account.id).map((trip) => statTripOf(trip)),
      options,
    )
    expect(journal).toHaveLength(1)
    const report = buildReplayReport(account, trips, ledger.journalRows(), options)!
    const same = (a: JournalStats, b: JournalStats) => expect(a).toEqual(b)
    same(report.stats.all, journal[0])
    // 按来源筛回放也是同一批行
    const bySource = filterRows(
      ledger.journalRows(),
      { period: 'all', from: '', to: '', account: '', source: 'replay', instrument: '', playbook: '', fills: '' },
      0,
      utcClock,
    )
    expect(bySource.map((r) => r.key)).toEqual(report.rows.map((r) => r.key))
  })

  it('一笔分几次平：报告按一笔数，交易列表仍是一次平仓一行', async () => {
    const { ledger, account, writer } = await build()
    // 买 3、分三次平 1：一笔（毛 +3），列表里三行；加上原来的两笔，一共三笔
    expect(
      writer({
        type: 'trade.add',
        account: account.id,
        trades: [
          trade(7, 'buy', '3', '100'),
          trade(8, 'sell', '1', '101'),
          trade(9, 'sell', '1', '101'),
          trade(10, 'sell', '1', '101'),
        ],
      } as never).ok,
    ).toBe(true)
    const report = buildReplayReport(account, tripsOf(ledger), ledger.journalRows(), options)!
    expect(report.stats.all).toMatchObject({ trades: 3, wins: 2, losses: 1 })
    expect(report.stats.long).toMatchObject({ trades: 2 })
    expect(report.rows).toHaveLength(5)
  })

  it('报告不自己算盈亏：源码里只用交易日志的 computeStats', () => {
    const source = readFileSync(new URL('./replay-report.ts', import.meta.url), 'utf8')
    expect(source).toContain("from './journal-stats.ts'")
    expect(source).toMatch(/computeStats\(/)
    // 没有自己的胜率、盈亏比、回撤、夏普实现
    expect(source).not.toMatch(/winRate\s*[:=]|profitFactor\s*[:=]|sharpe\s*[:=]|Math\.sqrt/)
  })
})
