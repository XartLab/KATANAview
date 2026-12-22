// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createCorpRecorder } from '@katanaview/execution'
import type { LedgerAction, LedgerResult } from '@katanaview/ledger'
import { createLedger, createMemoryPort, type Cashflow, type Trade } from '@katanaview/ledger'
import { SIM_EX_RIGHTS_DATE, simFactors } from '@katanaview/market/sim'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { corpBoundary, createCorpActions, fundEvents, stockEvents } from './corp-actions.ts'
import type { ReplayScope } from './venues.ts'

// 模拟盘的除权与分红在服务一侧的接线（#2984）：方案从数据集的行换成规划要的样子、到点才跑、取不到写原因；
// 规划与写台账用真的台账与执行包的 corporate（只把数据源换成桩，行是 cn.events / cn.adjustFactors 的形状）。

const STOCK = '004998.XSHE'
const at = (text: string) => Date.parse(`${text}+08:00`)

const dividendRows = (exDate: string, recordDate: string): DatasetRow[] => [
  {
    symbol: STOCK,
    kind: 'dividendRecord',
    tradeDate: recordDate,
    value: 5,
    bonus: 3,
    detail: '10送3股派5元(含税)',
    source: 'sim',
  },
  {
    symbol: STOCK,
    kind: 'dividendEx',
    tradeDate: exDate,
    value: 5,
    bonus: 3,
    detail: '10送3股派5元(含税)',
    source: 'sim',
  },
]

describe('方案的换法', () => {
  it('分红送转行：一条除权行一个方案，登记日取同一方案的登记行；东方财富的报表名写进来源', () => {
    const events = stockEvents(
      [
        ...dividendRows('2026-06-15', '2026-06-12'),
        {
          symbol: '600000.XSHG',
          kind: 'dividendEx',
          tradeDate: '2026-06-16',
          value: 2.5,
          bonus: null,
          detail: '10派2.5元',
          source: 'RPT_SHAREBONUS_DET',
        },
      ],
      'eastmoney',
    )
    expect(events.get(STOCK)).toEqual([
      expect.objectContaining({
        recordDate: '2026-06-12',
        exDate: '2026-06-15',
        payDate: '2026-06-15',
        bonusPer10: '3',
        cashPer10: '5',
      }),
    ])
    // 没有登记行：登记日是除权日的前一个交易日（06-16 周二 → 06-15）
    expect(events.get('600000.XSHG')![0]).toMatchObject({
      recordDate: '2026-06-15',
      bonusPer10: '0',
      cashPer10: '2.5',
      source: { provider: 'eastmoney', dataset: 'cn.events', report: 'RPT_SHAREBONUS_DET' },
    })
  })

  it('ETF 复权因子：每一项跟上一项之比是折算比例（模拟 ETF 1 拆 2 派 0.02）', () => {
    const rows = simFactors('589990.XSHG').map(({ time, factor }) => ({ date: time, factor }))
    const [event] = fundEvents('589990.XSHG', rows, 'sim')
    expect(event).toMatchObject({ asset: 'fund', exDate: '2026-08-17', recordDate: '2026-08-14' })
    // 1 拆 2 再派 0.02：比例略大于 2
    expect(Number(event!.ratio)).toBeGreaterThan(2)
    expect(Number(event!.ratio)).toBeLessThan(2.1)
  })

  it('一天两拍：零点与 15:05', () => {
    expect(corpBoundary(at('2026-06-15T00:00:00'))).toBe('2026-06-15-')
    expect(corpBoundary(at('2026-06-15T15:04:59'))).toBe('2026-06-15-')
    expect(corpBoundary(at('2026-06-15T15:05:00'))).toBe('2026-06-15+')
  })
})

async function setup(query: (dataset: string, params: Record<string, unknown>) => Promise<{ rows: DatasetRow[] }>) {
  let now = at('2026-06-12T10:00:00')
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => now,
    newId: () => crypto.randomUUID(),
  })
  await ledger.ready
  const write = ledger.claimAdapter('test')
  const account = (
    write({
      type: 'account.create',
      name: '模拟盘',
      currency: 'CNY',
      source: 'paper',
      paper: {
        market: 'ashare',
        initialCash: '100000',
        commissionRate: '0',
        commissionMin: '0',
        stampRate: '0',
        transferRate: '0',
        resets: 0,
        lastResetAt: null,
      },
    }) as { id: string }
  ).id
  write({
    type: 'instrument.upsert',
    spec: {
      ref: STOCK,
      kind: 'stock',
      base: '004998',
      quote: 'CNY',
      tickSize: '0.01',
      qtyStep: '1',
      allowShort: false,
    },
  })
  write({
    type: 'trade.add',
    account,
    trades: [{ instrument: STOCK, side: 'buy', qty: '1000', price: '12.3', time: now }],
  })
  const recorder = createCorpRecorder({ ledger, write })
  const logs: string[] = []
  const scope = {
    clock: { now: () => now, every: () => () => {} },
    sources: { list: () => [{ id: 'sim', venues: ['XSHE', 'XSHG'] }] },
    resolve: () => ({
      query: async (dataset: string, params: Record<string, unknown>) => ({
        dataset,
        asOf: now,
        availableAt: now,
        source: { provider: 'sim', fallback: false },
        rows: (await query(dataset, params)).rows,
      }),
      feed: { getBars: async () => [{ time: 0, open: 12.3, high: 12.3, low: 12.3, close: 12.3, volume: 0 }] },
    }),
  } as unknown as ReplayScope
  const corp = createCorpActions({
    scope,
    allowed: ['sim'],
    recorder: () => recorder,
    transaction: (run) => run(),
    log: (message) => logs.push(message),
    changed: () => {},
  })
  return { ledger, account, corp, logs, write, setNow: (value: number) => (now = value) }
}

describe('盘后管道', () => {
  it('除权日零点到了才记：送转、应收、到账，参考价用登记日收盘；同一拍再跑不再记', async () => {
    const { ledger, account, corp, setNow } = await setup(async () => ({
      rows: dividendRows(SIM_EX_RIGHTS_DATE, '2026-06-12'),
    }))
    // 登记日盘后：还没到除权日
    expect(await corp.run(at('2026-06-12T15:05:00'))).toBe(0)
    setNow(at('2026-06-15T00:00:00'))
    expect(await corp.run(at('2026-06-15T00:00:00'))).toBe(3)
    const position = ledger.derive().positions(account)[0]!
    expect(position.qty).toBe('1300')
    const flows = (ledger.queryAll({ kind: 'cashflows', account }) as Cashflow[]).filter((flow) => flow.corp)
    expect(flows.map((flow) => [flow.corp!.kind, flow.amount])).toEqual([
      ['dividendAccrual', '0'],
      ['dividendPayment', '500'],
    ])
    // (12.30 − 0.5) ÷ 1.3 = 9.0769 → 9.08
    expect(flows[0]!.corp).toMatchObject({
      prevClose: '12.3',
      refPrice: '9.08',
      plan: '10送3股派5元(含税)',
      qtyBefore: '1000',
      qtyAfter: '1300',
    })
    const split = (ledger.queryAll({ kind: 'trades', account }) as Trade[]).find((trade) => trade.corp)
    expect(split).toMatchObject({ side: 'buy', qty: '300', price: '0' })
    expect(await corp.run(at('2026-06-15T15:05:00'))).toBe(0)
  })

  it('取不到方案：有持仓记一条没核对上，原因是数据源的原话；同一天不重复记', async () => {
    const { ledger, account, corp, logs, setNow } = await setup(async () => {
      throw new Error('数据引擎没编好：缺原生模块')
    })
    setNow(at('2026-06-12T15:05:00'))
    const added = await corp.run(at('2026-06-12T15:05:00'))
    expect(logs).toEqual([])
    expect(added).toBe(1)
    const [flow] = (ledger.queryAll({ kind: 'cashflows', account }) as Cashflow[]).filter((item) => item.corp)
    expect(flow!.corp).toMatchObject({
      kind: 'unchecked',
      reason: '数据引擎没编好：缺原生模块',
      source: { dataset: 'cn.events' },
    })
    expect(await corp.run(at('2026-06-12T15:06:00'))).toBe(0)
  })
})

describe('红利税盘后补扣', () => {
  it('除权日之后盘中卖出：上午那一次不扣，15:05 那一次扣，记在盘后', async () => {
    const { ledger, account, corp, setNow } = await setup(async () => ({
      rows: dividendRows(SIM_EX_RIGHTS_DATE, '2026-06-12'),
    }))
    setNow(at('2026-06-15T00:00:00'))
    await corp.run(at('2026-06-15T00:00:00'))
    const write = ledger.claimAdapter('seller')
    setNow(at('2026-06-16T10:00:00'))
    write({
      type: 'trade.add',
      account,
      trades: [{ instrument: STOCK, side: 'sell', qty: '1300', price: '9.5', time: at('2026-06-16T10:00:00') }],
    })
    const taxes = () =>
      (ledger.queryAll({ kind: 'cashflows', account }) as Cashflow[]).filter(
        (flow) => flow.corp?.kind === 'dividendTax',
      )
    expect(await corp.run(at('2026-06-16T10:00:00'))).toBe(0)
    expect(taxes()).toHaveLength(0)
    setNow(at('2026-06-16T15:06:00'))
    expect(await corp.run(at('2026-06-16T15:06:00'))).toBe(1)
    // 持有不到 1 个月：500 × 20%；记在 15:05 定版之后 1 毫秒
    expect(taxes().map((flow) => [flow.amount, flow.time])).toEqual([['-100', at('2026-06-16T15:05:00') + 1]])
  })
})

describe('评审 #2988 的两个 P1', () => {
  const paperAccount = (write: (action: LedgerAction) => LedgerResult, name: string) =>
    (
      write({
        type: 'account.create',
        name,
        currency: 'CNY',
        source: 'paper',
        paper: {
          market: 'ashare',
          initialCash: '100000',
          commissionRate: '0',
          commissionMin: '0',
          stampRate: '0',
          transferRate: '0',
          resets: 0,
          lastResetAt: null,
        },
      }) as { id: string }
    ).id

  it('同一品种另一个账户已空仓：不把持仓账户的方案盖成空的（5012423856）', async () => {
    const { ledger, account, corp, write, setNow } = await setup(async () => ({
      rows: dividendRows(SIM_EX_RIGHTS_DATE, '2026-06-12'),
    }))
    // 后开的账户：登记日之前买了又卖光
    const flat = paperAccount(write, '空仓的')
    write({
      type: 'trade.add',
      account: flat,
      trades: [
        { instrument: STOCK, side: 'buy', qty: '100', price: '12', time: at('2026-06-11T10:00:00') },
        { instrument: STOCK, side: 'sell', qty: '100', price: '12.1', time: at('2026-06-11T11:00:00') },
      ],
    })
    setNow(at('2026-06-15T00:00:00'))
    await corp.run(at('2026-06-15T00:00:00'))
    expect(ledger.derive().positions(account)[0]!.qty).toBe('1300')
    expect(ledger.derive().positions(flat)[0]!.qty).toBe('0')
  })

  it('除权日零点没取到、盘中卖光：15:05 按没核对上的记录补取，红利与红利税都记上（5012423869）', async () => {
    let broken = true
    const { ledger, account, corp, write, setNow } = await setup(async () => {
      if (broken) throw new Error('数据源断了')
      return { rows: dividendRows(SIM_EX_RIGHTS_DATE, '2026-06-12') }
    })
    setNow(at('2026-06-15T00:00:00'))
    await corp.run(at('2026-06-15T00:00:00'))
    const kinds = () =>
      (ledger.queryAll({ kind: 'cashflows', account }) as Cashflow[]).flatMap((flow) =>
        flow.corp ? [flow.corp.kind] : [],
      )
    expect(kinds()).toEqual(['unchecked'])
    // 盘中卖光（还没送转，只卖得掉 1000）
    setNow(at('2026-06-15T10:00:00'))
    write({
      type: 'trade.add',
      account,
      trades: [{ instrument: STOCK, side: 'sell', qty: '1000', price: '9.1', time: at('2026-06-15T10:00:00') }],
    })
    broken = false
    setNow(at('2026-06-15T15:06:00'))
    await corp.run(at('2026-06-15T15:06:00'))
    expect(kinds()).toEqual(expect.arrayContaining(['unchecked', 'dividendAccrual', 'dividendPayment', 'dividendTax']))
    // 送转的 300 股照样到账（登记日持有 1000）
    expect(ledger.derive().positions(account)[0]!.qty).toBe('300')
  })
})
