// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { tripExcursion } from './excursion.ts'
import { createLedger } from './ledger-store.ts'
import { dec } from './num.ts'
import { pairFills, type FillIn, type Leg, type SpecIn } from './pairing.ts'
import { createMemoryPort } from './port.ts'
import { BTC_PERP, ETH_PERP, fill, PERP, SPOT, T0, trade, usdt } from './test-data.ts'
import { buildTrips, type TripFill } from './trips.ts'
import type { CostMethod, Money } from './types.ts'

const sum = (lists: readonly Money[][]): Record<string, string> => {
  const total: Record<string, ReturnType<typeof dec>> = {}
  for (const list of lists)
    for (const m of list) total[m.currency] = (total[m.currency] ?? dec('0')).plus(dec(m.amount))
  return Object.fromEntries(Object.entries(total).map(([k, v]) => [k, v.toFixed()]))
}

/** 种子固定的伪随机，保证每次跑的序列一样。 */
function rng(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const scope = { accountId: 'a1', instrument: 'BTC' }
const trips = (fills: TripFill[], spec: SpecIn = PERP, method: CostMethod = 'fifo', leg: Leg = 'net') =>
  buildTrips(fills, spec, scope, method, leg)

describe('一笔交易：空仓到空仓', () => {
  it('被强平掉的标出来；自己平的不标', () => {
    const pricing = { basis: 'liquidation' as const, raw: '90', slippageBps: '0' }
    const open = fill('f1', 'buy', '2', '100', 0)
    expect(trips([open, { ...fill('f2', 'sell', '2', '90', 5), pricing }])[0]!.flags).toEqual(['liquidated'])
    expect(trips([open, fill('f2', 'sell', '2', '90', 5)])[0]!.flags).toEqual([])
    expect(trips([open, { ...fill('f2', 'sell', '1', '90', 5), pricing }])[0]).toMatchObject({
      status: 'open',
      flags: ['liquidated'],
    })
  })

  it('单次开平：方向、开平时间、均价、持仓量、盈亏、手续费、净盈亏、成交 id', () => {
    const [trip, ...rest] = trips([
      fill('f1', 'buy', '2', '100', 0, { fees: [usdt('0.4')] }),
      fill('f2', 'sell', '2', '101.5', 5, { fees: [usdt('0.6')] }),
    ])
    expect(rest).toEqual([])
    expect(trip).toMatchObject({
      id: 'a1|BTC|net|t:f1',
      accountId: 'a1',
      instrument: 'BTC',
      leg: 'net',
      direction: 'long',
      status: 'closed',
      openTime: T0,
      closeTime: T0 + 5 * 60_000,
      holdMs: 5 * 60_000,
      maxQty: '2',
      avgEntry: '100',
      avgExit: '101.5',
      fillIds: ['f1', 'f2'],
      pnl: '3',
      pnlCurrency: 'USDT',
      fees: [{ currency: 'USDT', amount: '1' }],
      net: '2',
      // 成交额：每一步 数量 × 乘数 × 价格 加起来，开仓价与平仓价各算一次（统计按品种看资金分布用，#579）
      notional: '403',
      notionalCurrency: 'USDT',
      flags: [],
    })
    expect(trip.steps.map((s) => [s.fillId, s.effect, s.qty, s.price, s.qtyAfter])).toEqual([
      ['f1', 'open', '2', '100', '2'],
      ['f2', 'close', '2', '101.5', '0'],
    ])
  })

  it('空头：方向 short，盈亏随价格下跌为正', () => {
    const [trip] = trips([fill('f1', 'sell', '1', '100', 0), fill('f2', 'buy', '1', '90', 1)])
    expect(trip).toMatchObject({ direction: 'short', pnl: '10', avgEntry: '100', avgExit: '90' })
  })

  it('加仓、减仓都留在同一笔里：最大持仓量、加权均价；FIFO 与均价法分出一样的笔，盈亏一样', () => {
    const fills = [
      fill('f1', 'buy', '1', '100', 0),
      fill('f2', 'buy', '1', '102', 1),
      fill('f3', 'sell', '1', '104', 2),
      fill('f4', 'buy', '1', '103', 3),
      fill('f5', 'sell', '2', '101', 4),
    ]
    const fifo = trips(fills)
    const average = trips(fills, PERP, 'average')
    expect(fifo).toHaveLength(1)
    expect(fifo[0]).toMatchObject({
      maxQty: '2',
      avgEntry: '101.666666666666666667',
      avgExit: '102',
      fillIds: ['f1', 'f2', 'f3', 'f4', 'f5'],
      status: 'closed',
    })
    expect(fifo[0].steps.map((s) => s.qtyAfter)).toEqual(['1', '2', '1', '2', '0'])
    // 总盈亏 = 全部卖出额 − 全部买入额 = (104 + 202) − (100 + 102 + 103) = 1
    expect(fifo[0].pnl).toBe('1')
    expect(average).toHaveLength(1)
    expect(average[0].pnl).toBe('1')
    expect(average[0].id).toBe(fifo[0].id)
  })

  it('回到空仓才算一笔结束：接着再开，是第二笔', () => {
    const result = trips([
      fill('f1', 'buy', '1', '100', 0),
      fill('f2', 'sell', '1', '101', 1),
      fill('f3', 'buy', '1', '102', 2),
      fill('f4', 'sell', '1', '99', 3),
    ])
    expect(result.map((t) => [t.id, t.pnl])).toEqual([
      ['a1|BTC|net|t:f1', '1'],
      ['a1|BTC|net|t:f3', '-3'],
    ])
  })

  it('反手：一笔成交跨过零点，拆成平旧仓的一段和开新仓的一段，手续费按数量比例分、加起来一分不差', () => {
    const fills = [
      fill('f1', 'buy', '1', '100', 0, { fees: [usdt('0.1')] }),
      fill('f2', 'sell', '3', '90', 1, { fees: [usdt('0.3')] }),
      fill('f3', 'buy', '2', '95', 2, { fees: [usdt('0.2')] }),
    ]
    const [first, second, ...rest] = trips(fills)
    expect(rest).toEqual([])
    expect(first).toMatchObject({
      direction: 'long',
      status: 'closed',
      closeTime: T0 + 60_000,
      pnl: '-10',
      fillIds: ['f1', 'f2'],
      flags: ['reversedOut'],
      fees: [{ currency: 'USDT', amount: '0.2' }],
    })
    expect(second).toMatchObject({
      id: 'a1|BTC|net|t:f2',
      direction: 'short',
      status: 'closed',
      openTime: T0 + 60_000,
      maxQty: '2',
      avgEntry: '90',
      avgExit: '95',
      pnl: '-10',
      fillIds: ['f2', 'f3'],
      flags: ['reversedIn'],
      fees: [{ currency: 'USDT', amount: '0.4' }],
    })
    // 反手那笔成交在两笔里各一步，数量是各自那一段
    expect(first.steps[1]).toMatchObject({ fillId: 'f2', effect: 'close', qty: '1', qtyAfter: '0' })
    expect(second.steps[0]).toMatchObject({ fillId: 'f2', effect: 'open', qty: '2', qtyAfter: '2' })
    // 两笔的手续费加起来就是三笔成交的手续费
    expect(sum([first.fees, second.fees])).toEqual({ USDT: '0.6' })
  })

  it('进行中：还没回到空仓的是 open，已实现盈亏只含已平的部分，手续费含还在仓里的', () => {
    const [trip] = trips([
      fill('f1', 'buy', '2', '100', 0, { fees: [usdt('0.2')] }),
      fill('f2', 'sell', '1', '103', 1, { fees: [usdt('0.1')] }),
    ])
    expect(trip).toMatchObject({
      status: 'open',
      closeTime: null,
      holdMs: null,
      maxQty: '2',
      avgEntry: '100',
      avgExit: '103',
      pnl: '3',
      fees: [{ currency: 'USDT', amount: '0.3' }],
      net: '2.8',
    })
    expect(trip.steps.at(-1)?.qtyAfter).toBe('1')
    // 只开了仓、一次也没平过：没有平仓均价，盈亏为零
    const [fresh] = trips([fill('f1', 'sell', '1', '100', 0)])
    expect(fresh).toMatchObject({ status: 'open', direction: 'short', avgExit: null, pnl: '0', net: '0' })
  })

  it('稳定 id：开仓的第一笔成交有交易所成交号就用成交号，没有用台账 id；加平仓、补后面的成交都不改它', () => {
    const open = fill('f1', 'buy', '1', '100', 0) as TripFill
    const withExec: TripFill = { ...open, execId: 'E-77' }
    expect(trips([withExec])[0].id).toBe('a1|BTC|net|x:E-77')
    expect(trips([open])[0].id).toBe('a1|BTC|net|t:f1')
    // 同一笔的成交变多、关掉、后面再开新的一笔，这一笔的 id 都不变
    const more: TripFill[] = [withExec, fill('f2', 'sell', '1', '101', 1), fill('f3', 'buy', '1', '100', 2)]
    expect(trips(more).map((t) => t.id)).toEqual(['a1|BTC|net|x:E-77', 'a1|BTC|net|t:f3'])
    // 台账 id 与成交号撞了名也不会串：t: 与 x: 两个前缀
    expect(trips([{ ...open, id: 'E-77' }])[0].id).not.toBe(trips([{ ...open, id: 'x', execId: 'E-77' }])[0].id)
  })

  it('同一时刻多笔按 time、seq、id 排：乱序输入分出同样的结果', () => {
    const a = fill('f1', 'buy', '1', '100', 0, { seq: 1 })
    const b = fill('f2', 'sell', '1', '101', 0, { seq: 2 })
    expect(trips([b, a])).toEqual(trips([a, b]))
    expect(trips([b, a])).toHaveLength(1)
  })

  it('期初仓位开出的一笔标 fromOpening', () => {
    const [trip] = trips([fill('f1', 'buy', '1', '100', 0, { kind: 'opening' }), fill('f2', 'sell', '1', '101', 1)])
    expect(trip.flags).toEqual(['fromOpening'])
  })
})

describe('一笔交易：不能做空 / 对冲的边界', () => {
  it('现货：空仓时来的卖出没有仓位可平，不属于任何一笔；平的比仓位多，这笔照常关掉并标 missingOpen', () => {
    expect(trips([fill('f1', 'sell', '1', '100', 0)], SPOT)).toEqual([])
    const result = trips(
      [
        fill('f1', 'sell', '1', '100', 0),
        fill('f2', 'buy', '1', '100', 1),
        fill('f3', 'sell', '3', '110', 2),
        fill('f4', 'buy', '1', '100', 3),
      ],
      SPOT,
    )
    expect(result.map((t) => [t.id, t.status, t.flags])).toEqual([
      ['a1|BTC|net|t:f2', 'closed', ['missingOpen']],
      ['a1|BTC|net|t:f4', 'open', []],
    ])
    // 多出的 2 个没有开仓数据，不进盈亏
    expect(result[0].pnl).toBe('10')
  })

  it('现货买入手续费用基础币扣：到手的数量减去手续费，卖掉到手的数量就回到空仓（不留零头仓位）', () => {
    const buy = fill('f1', 'buy', '1', '100', 0, { fees: [{ kind: 'commission', amount: '0.001', currency: 'BTC' }] })
    const [trip, ...rest] = trips([buy, fill('f2', 'sell', '0.999', '110', 1)], SPOT)
    expect(rest).toEqual([])
    expect(trip).toMatchObject({ status: 'closed', maxQty: '0.999' })
    // 手续费折成计价币，和配对一致
    expect(trip.fees).toEqual([{ currency: 'USDT', amount: '0.1' }])
  })

  it('对冲账户：多空两条腿各分各的，同一时间可以各有一笔进行中', () => {
    const longs = [fill('f1', 'buy', '1', '100', 0), fill('f2', 'sell', '1', '101', 2)]
    const shorts = [fill('f3', 'sell', '1', '100', 1)]
    const long = trips(longs, PERP, 'fifo', 'long')
    const short = trips(shorts, PERP, 'fifo', 'short')
    expect(long.map((t) => [t.id, t.direction, t.status])).toEqual([['a1|BTC|long|t:f1', 'long', 'closed']])
    expect(short.map((t) => [t.id, t.direction, t.status])).toEqual([['a1|BTC|short|t:f3', 'short', 'open']])
    // 多腿上来的卖出平多头，不会开空头；平的比持仓多就是缺开仓数据
    const over = trips([fill('f1', 'buy', '1', '100', 0), fill('f2', 'sell', '2', '101', 1)], PERP, 'fifo', 'long')
    expect(over).toHaveLength(1)
    expect(over[0].flags).toEqual(['missingOpen'])
  })
})

function randomFills(random: () => number, count: number): FillIn[] {
  const out: FillIn[] = []
  for (let i = 1; i <= count; i += 1) {
    const buy = random() < 0.5
    // 不能做空的品种也会随机卖出，包括卖得比持仓多、空仓时卖（缺开仓数据）
    const qty = 1 + Math.floor(random() * 3)
    const price = 100 + Math.floor(random() * 20)
    out.push(
      fill(`f${i}`, buy ? 'buy' : 'sell', String(qty), String(price), i, {
        fees: [usdt((0.01 + random() / 10).toFixed(4))],
      }),
    )
  }
  return out
}

describe('一笔交易与整组配对对拍', () => {
  const cases: Array<[string, SpecIn, CostMethod, Leg]> = [
    ['永续 FIFO', PERP, 'fifo', 'net'],
    ['永续 均价法', PERP, 'average', 'net'],
    ['现货 FIFO', SPOT, 'fifo', 'net'],
    ['现货 均价法', SPOT, 'average', 'net'],
    ['对冲多头腿', PERP, 'fifo', 'long'],
    ['对冲空头腿', PERP, 'average', 'short'],
  ]
  it.each(cases)(
    '%s：每笔的盈亏加起来等于整组配对；没属于任何一笔的成交都是空仓时来的平仓，其余成交的手续费加起来等于整组；末笔进行中当且仅当还有仓位',
    (_n, spec, method, leg) => {
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const fills = randomFills(rng(seed), 40)
        const whole = pairFills(fills, spec, method, leg)
        const result = buildTrips(fills, spec, scope, method, leg)
        const label = `seed ${seed}`
        expect(sum([result.map((t) => ({ currency: t.pnlCurrency, amount: t.pnl }))]), label).toEqual(
          sum([whole.realizedPnl]),
        )
        // 空仓时来的平仓（缺开仓数据）不属于任何一笔；除了它们，每个成交都在某一笔里
        const inTrips = new Set(result.flatMap((t) => t.fillIds))
        const loose = fills.filter((f) => !inTrips.has(f.id))
        const looseIds = new Set(whole.matches.filter((m) => m.flags.includes('missingOpen')).map((m) => m.closeId))
        for (const f of loose) expect(looseIds.has(f.id), `${label} ${f.id}`).toBe(true)
        // 手续费：不在任何一笔里的成交（它们没有持仓可平，也不会改变持仓）的手续费不算在笔上，其余加起来等于整组
        const withoutLoose = pairFills(
          fills.filter((f) => inTrips.has(f.id)),
          spec,
          method,
          leg,
        )
        expect(sum(result.map((t) => t.fees)), label).toEqual(sum([withoutLoose.fees]))
        expect(sum([withoutLoose.realizedPnl]), label).toEqual(sum([whole.realizedPnl]))
        // 每一笔只在一处平仓、只在一处开仓，不重叠；时间上首尾相接
        for (const [index, trip] of result.entries()) {
          expect(trip.openTime, label).toBeLessThanOrEqual(trip.closeTime ?? Number.POSITIVE_INFINITY)
          if (index > 0) expect(trip.openTime, label).toBeGreaterThanOrEqual(result[index - 1].closeTime ?? Infinity)
          expect(trip.status === 'open' ? index === result.length - 1 : true, label).toBe(true)
        }
        const last = result.at(-1)
        expect(!!last && last.status === 'open', label).toBe(dec(whole.position.qty).isZero() === false)
        if (last?.status === 'open')
          expect(dec(last.steps.at(-1)!.qtyAfter).abs().toFixed(), label).toBe(dec(whole.position.qty).abs().toFixed())
      }
    },
  )
})

describe('一笔一行的净盈亏加总（随机成交序列）', () => {
  it.each([
    ['FIFO', 'fifo'],
    ['均价法', 'average'],
  ] as const)('%s：任意成交序列最后平掉，每笔净盈亏加起来 = 账户已实现盈亏 − 手续费', (_n, method) => {
    for (const seed of [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]) {
      const fills = randomFills(rng(seed), 30)
      // 最后补一张把仓位平到 0 的成交：这样没有进行中的一笔，所有手续费都落在某一笔里
      const position = pairFills(fills, PERP, method, 'net').position
      const rest = dec(position.qty)
      if (!rest.isZero())
        fills.push(
          fill('flat', rest.gt(0) ? 'sell' : 'buy', rest.abs().toFixed(), '107', 99, { fees: [usdt('0.0500')] }),
        )
      const whole = pairFills(fills, PERP, method, 'net')
      const result = buildTrips(fills, PERP, scope, method, 'net')
      expect(
        result.every((t) => t.status === 'closed'),
        `seed ${seed}`,
      ).toBe(true)
      const net = result.reduce((acc, t) => acc.plus(dec(t.net)), dec('0'))
      const realized = whole.realizedPnl.reduce((acc, m) => acc.plus(dec(m.amount)), dec('0'))
      const fees = whole.fees.reduce((acc, m) => acc.plus(dec(m.amount)), dec('0'))
      expect(net.toFixed(), `seed ${seed}`).toBe(realized.minus(fees).toFixed())
    }
  })
})

describe('台账里的分笔：多品种交错、关联复盘', () => {
  let counter = 0
  async function setup() {
    const ledger = createLedger({
      open: () => Promise.resolve(createMemoryPort()),
      now: () => T0 + 24 * 3600_000,
      newId: () => String(++counter),
    })
    await ledger.ready
    const id = (ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }).id
    ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
    ledger.action({ type: 'instrument.upsert', spec: ETH_PERP }, 'ui')
    return { ledger, id }
  }
  const eth = (minutes: number, side: 'buy' | 'sell', qty: string, price: string, extra = {}) => ({
    ...trade(minutes, side, qty, price, extra),
    instrument: ETH_PERP.ref,
  })

  it('两个品种的成交交错着来，各分各的；按账户、品种、时间范围查', async () => {
    const { ledger, id } = await setup()
    ledger.action(
      {
        type: 'trade.add',
        account: id,
        trades: [
          trade(0, 'buy', '1', '100.0'),
          eth(1, 'sell', '2', '50.00'),
          trade(2, 'buy', '1', '101.0'),
          eth(3, 'buy', '1', '49.00'),
          trade(4, 'sell', '2', '103.0'),
          eth(5, 'buy', '1', '48.00'),
          trade(6, 'sell', '1', '104.0'),
        ],
      },
      'ui',
    )
    const all = ledger.query({ kind: 'trips' }) as { id: string; instrument: string; status: string; pnl: string }[]
    expect(all.map((t) => [t.instrument, t.status, t.pnl])).toEqual([
      [BTC_PERP.ref, 'closed', '5'],
      [ETH_PERP.ref, 'closed', '3'],
      [BTC_PERP.ref, 'open', '0'],
    ])
    expect(ledger.query({ kind: 'trips', instrument: ETH_PERP.ref })).toHaveLength(1)
    expect(ledger.query({ kind: 'trips', account: id, from: T0 + 5 * 60_000 })).toHaveLength(1)
    expect(ledger.query({ kind: 'trips', account: 'nope' })).toEqual([])
    // 派生的结果和 journal 的行对得上：同账户同币种，毛盈亏加起来一样
    const rows = ledger.journalRows()
    expect(rows.reduce((total, r) => total.plus(dec(r.pnl ?? '0')), dec('0')).toFixed()).toBe(
      all.reduce((total, t) => total.plus(dec(t.pnl)), dec('0')).toFixed(),
    )
  })

  it('补录一笔更晚的成交，已经关掉的那一笔 id 不变；待确认批次里的成交不算', async () => {
    const { ledger, id } = await setup()
    ledger.action(
      { type: 'trade.add', account: id, trades: [trade(0, 'buy', '1', '100.0'), trade(1, 'sell', '1', '101.0')] },
      'ui',
    )
    const before = (ledger.query({ kind: 'trips' }) as { id: string }[]).map((t) => t.id)
    ledger.action({ type: 'trade.add', account: id, trades: [trade(2, 'buy', '1', '102.0')] }, 'ui')
    // Agent 的补录先是待确认，不进分笔
    ledger.action({ type: 'trade.add', account: id, trades: [trade(3, 'sell', '1', '90.0')] }, 'agent')
    const after = ledger.query({ kind: 'trips' }) as { id: string; status: string }[]
    expect(after.map((t) => t.id).slice(0, 1)).toEqual(before)
    expect(after.map((t) => t.status)).toEqual(['closed', 'open'])
  })

  it('同一笔成交删掉后用同一个成交号重新导入：台账 id 换了，这一笔的 id（所以复盘）不变', async () => {
    const { ledger, id } = await setup()
    const rows = [trade(0, 'buy', '1', '100.0', { execId: 'E-1' }), trade(1, 'sell', '1', '101.0', { execId: 'E-2' })]
    const first = ledger.action({ type: 'trade.add', account: id, trades: rows }, 'ui') as { batchId: string }
    const [trip] = ledger.query({ kind: 'trips' }) as { id: string }[]
    expect(trip.id).toBe(`${id}|${BTC_PERP.ref}|net|x:E-1`)
    ledger.action({ type: 'batch.undo', batch: first.batchId }, 'ui')
    expect(ledger.query({ kind: 'trips' })).toEqual([])
    ledger.action({ type: 'trade.add', account: id, trades: rows }, 'ui')
    expect((ledger.query({ kind: 'trips' }) as { id: string }[])[0].id).toBe(trip.id)
  })

  it('对冲账户：多空两条腿各出各的笔', async () => {
    const { ledger } = await setup()
    const hedge = (
      ledger.action({ type: 'account.create', name: '对冲', currency: 'USDT', positionMode: 'hedge' }, 'ui') as {
        id: string
      }
    ).id
    ledger.action(
      {
        type: 'trade.add',
        account: hedge,
        trades: [
          trade(0, 'buy', '1', '100.0', { positionSide: 'long' }),
          trade(1, 'sell', '1', '100.0', { positionSide: 'short' }),
          trade(2, 'sell', '1', '101.0', { positionSide: 'long' }),
        ],
      },
      'ui',
    )
    const result = ledger.query({ kind: 'trips', account: hedge }) as { leg: string; status: string }[]
    expect(result.map((t) => [t.leg, t.status])).toEqual([
      ['long', 'closed'],
      ['short', 'open'],
    ])
  })
})

describe('现货手续费扣币留下的零头', () => {
  const spec: SpecIn = { ...SPOT, dustBelow: '0.00001' }
  const btc = (amount: string) => ({ kind: 'commission' as const, amount, currency: 'BTC' })
  const round = (n: number, price: string, sold = '0.00099') => [
    fill(`b${n}`, 'buy', '0.001', price, n * 10, { fees: [btc('0.000001')] }),
    fill(`s${n}`, 'sell', sold, '110', n * 10 + 1),
  ]

  it('剩下的不足一个数量步长就算平完，下一次买入另起一笔，零头记在留下它的那一笔', () => {
    const list = trips([...round(1, '100'), ...round(2, '100')], spec)
    expect(list.map((trip) => [trip.status, trip.fillIds, trip.residue, trip.flags])).toEqual([
      ['closed', ['b1', 's1'], '0.000009', []],
      ['closed', ['b2', 's2'], '0.000009', []],
    ])
    expect(list[0].closeTime).toBe(T0 + 11 * 60_000)
    // 不知道步长就不认零头
    expect(trips(round(1, '100'), SPOT)[0].status).toBe('open')
    // 剩下的够一个步长：还是进行中
    expect(trips(round(1, '100', '0.00098'), spec)[0]).toMatchObject({ status: 'open', residue: '0' })
  })

  it('攒下的零头随后一笔一起卖掉：不算缺开仓，按原来的买价算盈亏，零头清掉', () => {
    const fills = [...round(1, '100'), ...round(2, '100'), ...round(3, '105', '0.00101')]
    const list = trips(fills, spec)
    expect(list).toHaveLength(3)
    expect(list[2]).toMatchObject({ status: 'closed', flags: [], carriedIn: '0.000011', residue: '0' })
    expect(list.map((trip) => trip.residue)).toEqual(['0', '0.000007', '0'])
    // 零头也全卖掉时，毛盈亏的合计跟整组配对一分不差
    const all = [...round(1, '100'), ...round(2, '100'), ...round(3, '105', '0.001017')]
    const total = pairFills(all, spec).realizedPnl[0].amount
    expect(sum(trips(all, spec).map((trip) => [{ currency: 'USDT', amount: trip.pnl }])).USDT).toBe(total)
  })

  it('卖出里含的零头不虚增最大浮盈；平完以后才卖的零头不改极值', () => {
    const flat = (n: number, sold: string) => [
      fill(`b${n}`, 'buy', '0.001', '100000', n * 10, { fees: [btc('0.000001')] }),
      fill(`s${n}`, 'sell', sold, '100000', n * 10 + 1),
    ]
    const price = (minute: number, value: string) => ({ time: T0 + minute * 60_000 + 1, high: value, low: value })
    const base = [...flat(1, '0.00099'), ...flat(2, '0.001')]
    const second = trips(base, spec)[1]
    expect(second).toMatchObject({ pnl: '0', carriedIn: '0.000001' })
    expect(tripExcursion(second, spec, [price(20, '100000')])).toMatchObject({ mae: '0', mfe: '0' })
    // 平完以后零头卖了个高价：最大浮盈还是持仓期间的
    const later = trips(
      [...flat(1, '0.00099'), ...flat(2, '0.00099'), fill('d', 'sell', '0.00001', '200000', 99)],
      spec,
    )[1]
    const result = tripExcursion(later, spec, [price(20, '100000')])!
    expect(result.mfe).toBe('0')
    expect(result.mfeTime).toBeLessThanOrEqual(later.closeTime!)
  })

  it('单独卖零头：以前留下的零头排在本笔开仓之前配对，净盈亏不随成交编号变', () => {
    const nets = (ids: string[]) => {
      const fees = [btc('0.000001')]
      return trips(
        [
          fill(ids[0]!, 'buy', '0.001', '60000', 0, { fees }),
          fill(ids[1]!, 'sell', '0.00099', '60000', 1),
          fill(ids[2]!, 'buy', '0.001', '100000', 2, { fees }),
          fill(ids[3]!, 'sell', '0.00099', '100000', 3),
          fill(ids[4]!, 'sell', '0.00001', '100000', 4),
        ],
        spec,
      ).map((trip) => trip.net)
    }
    // 零头 0.000009 按 60000 买、100000 卖赚 0.36，减手续费 0.1
    expect(nets(['t-53', 't-54', 't-55', 't-56', 't-57'])[1]).toBe('0.26')
    expect(nets(['t-47', 't-46', 't-45', 't-44', 't-43'])[1]).toBe('0.26')
  })

  it('空仓时单独卖掉攒下的零头：补进最后一笔，平仓时间不动；卖得比零头多的照旧不归任何一笔', () => {
    const base = [...round(1, '100'), ...round(2, '100')]
    const list = trips([...base, fill('d', 'sell', '0.00001', '120', 99)], spec)
    expect(list).toHaveLength(2)
    expect(list[1]).toMatchObject({ fillIds: ['b2', 's2', 'd'], closeTime: T0 + 21 * 60_000, residue: '0.000008' })
    expect(list[0].residue).toBe('0')
    const other = trips([...base, fill('d', 'sell', '1', '120', 99)], spec)
    expect(other[1].fillIds).toEqual(['b2', 's2'])
  })
})

it('进行中的净盈亏只扣已平部分分摊的手续费', () => {
  const [trip] = trips([fill('f1', 'buy', '10', '100', 0, { fees: [usdt('1')] }), fill('f2', 'sell', '1', '100.5', 5)])
  expect(trip).toMatchObject({
    status: 'open',
    pnl: '0.5',
    closedFees: [{ currency: 'USDT', amount: '0.1' }],
    fees: [{ currency: 'USDT', amount: '1' }],
    net: '0.4',
  })
})
