// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { buildDailyNav, navPeriod, type DayClose, type NavInput } from './daily-nav.ts'
import { dec, ZERO, type Dec } from './num.ts'
import { pairFills, pnlCurrency, unrealizedPnl, type FillIn, type SpecIn } from './pairing.ts'
import { fifoRounds, roundStats } from './rounds.ts'
import type { Fee } from './types.ts'
import vectors from './daily-nav.vectors.json' with { type: 'json' }

// 金样例：daily-nav.vectors.json 由 tick-stock-panel@51f0929 的 paper.py 原函数跑出（生成办法写在文件的 source 里），
// 这里逐日对净值、市值、停牌标记、超额、最大回撤，逐个对 FIFO 回合与汇总。TSP 的金额舍入到分，所以按分比。

const CNY = 'CNY'
const ASHARE: SpecIn = {
  kind: 'spot',
  base: '600000',
  quote: CNY,
  tickSize: '0.01',
  contractSize: '1',
  allowShort: false,
}
const shanghaiDay = (time: number) => new Date(time + 8 * 3_600_000).toISOString().slice(0, 10)

type Scenario = (typeof vectors.scenarios)[number]

const fillsOf = (scenario: Scenario): FillIn[] =>
  scenario.fills.map((fill) => ({
    id: fill.id,
    kind: 'fill',
    side: fill.side as 'buy' | 'sell',
    qty: fill.qty,
    price: fill.price,
    time: fill.time,
    seq: fill.seq,
    fees: [
      { kind: 'commission', amount: fill.commission, currency: CNY },
      ...(fill.tax === '0.00' ? [] : [{ kind: 'tax' as const, amount: fill.tax, currency: CNY }]),
    ],
  }))

function inputOf(scenario: Scenario): NavInput {
  const closes: DayClose[] = scenario.days.flatMap((day) =>
    day.close === null ? [] : [{ day: day.day, settleAt: day.settleAt, close: day.close }],
  )
  const first = scenario.days[0].settleAt
  const benchmark: DayClose[] = [
    // 起点前一交易日的基准收盘（2026-01-02 15:00 上海）
    { day: scenario.benchmarkBase.day, settleAt: first - 3 * 86_400_000, close: scenario.benchmarkBase.close },
    ...scenario.days.flatMap((day) =>
      day.benchmark === null ? [] : [{ day: day.day, settleAt: day.settleAt, close: day.benchmark }],
    ),
  ]
  return {
    currency: CNY,
    initialCash: scenario.initialCash,
    start: first - 7 * 3_600_000,
    asOf: scenario.days.at(-1)!.settleAt,
    instruments: [{ instrument: scenario.instrument, spec: ASHARE, fills: fillsOf(scenario), closes }],
    benchmark,
  }
}

describe('每日定版净值：对 TSP 金样例', () => {
  for (const scenario of vectors.scenarios) {
    it(scenario.name, () => {
      const series = buildDailyNav(inputOf(scenario))
      const expected = scenario.expect
      expect(series.points.map((point) => point.day)).toEqual(expected.nav.map((row) => row.day))
      expect(series.points.every((point) => point.settled)).toBe(true)
      series.points.forEach((point, index) => {
        const row = expected.nav[index]
        expect(point.nav!.toFixed(2), `${row.day} 净值`).toBe(row.nav)
        expect(point.marketValue!.toFixed(2), `${row.day} 市值`).toBe(row.mv)
        expect(point.nav!.minus(point.marketValue!).toFixed(2), `${row.day} 现金`).toBe(row.cash)
        expect(point.stale.length > 0, `${row.day} 停牌`).toBe(row.stale)
        const excess = expected.excess[index]
        if (excess === null) expect(point.excess).toBeNull()
        else expect(point.excess!).toBeCloseTo(excess, 8)
      })
      expect(-series.summary.maxDrawdownRatio!).toBeCloseTo(expected.maxDrawdownRatio, 8)
      expect(series.benchmarkBase).toMatchObject({ day: scenario.benchmarkBase.day, fromFirst: false })
    })
  }
})

describe('FIFO 回合：对 TSP 金样例', () => {
  for (const scenario of vectors.scenarios) {
    it(scenario.name, () => {
      const { rounds, unmatched } = fifoRounds(fillsOf(scenario), ASHARE, scenario.instrument, shanghaiDay)
      expect(unmatched).toEqual([])
      expect(
        rounds.map((round) => ({
          openDay: round.openDay,
          closeDay: round.closeDay,
          qty: round.qty.toFixed(),
          net: round.net.toFixed(2),
          netPct: Number((round.netRatio! * 100).toFixed(2)),
          holdDays: round.holdDays,
        })),
      ).toEqual(scenario.expect.rounds)
      const stats = roundStats(rounds)
      const want = scenario.expect.stats
      expect(stats.rounds).toBe(want.rounds)
      expect(Number((stats.winRate! * 100).toFixed(2))).toBe(want.winRate)
      expect(stats.payoffRatio === null ? null : Number(stats.payoffRatio.toFixed(2))).toBe(want.payoffRatio)
      expect(Number(stats.avgHoldDays!.toFixed(1))).toBe(want.avgHoldDays)
      expect(stats.net.toFixed(2)).toBe(want.realized)
    })
  }
})

describe('每日定版净值：边界', () => {
  const day = (n: number) => `2026-02-0${n}`
  const at = (n: number) => Date.UTC(2026, 1, n, 7)
  const buy = (id: string, time: number, qty: string, price: string, fee = '0'): FillIn => ({
    id,
    kind: 'fill',
    side: 'buy',
    qty,
    price,
    time,
    seq: 0,
    fees: fee === '0' ? [] : [{ kind: 'commission', amount: fee, currency: CNY }],
  })
  const base = (over: Partial<NavInput>): NavInput => ({
    currency: CNY,
    initialCash: '1000',
    start: at(1) - 3_600_000,
    asOf: at(3),
    instruments: [],
    benchmark: null,
    ...over,
  })

  it('有持仓却从没有过收盘价：净值是 null、列进 missing，不拿成本价冒充', () => {
    const series = buildDailyNav(
      base({
        instruments: [
          {
            instrument: 'X',
            spec: ASHARE,
            fills: [buy('b', at(1) - 1000, '10', '5')],
            closes: [],
          },
        ],
        benchmark: [{ day: day(1), settleAt: at(1), close: '100' }],
      }),
    )
    expect(series.points).toHaveLength(1)
    expect(series.points[0].nav).toBeNull()
    expect(series.points[0].missing).toEqual(['X'])
    expect(series.points[0].excess).toBeNull()
  })

  it('还没收盘的当日：单独一个估算点（settled: false），不进最大回撤', () => {
    const series = buildDailyNav(
      base({
        asOf: at(2) - 3_600_000,
        instruments: [
          {
            instrument: 'X',
            spec: ASHARE,
            fills: [buy('b', at(1) - 1000, '10', '50')],
            closes: [{ day: day(1), settleAt: at(1), close: '50' }],
          },
        ],
        provisional: { day: day(2), prices: { X: '40' } },
      }),
    )
    expect(series.points.map((point) => [point.day, point.settled, point.nav?.toFixed()])).toEqual([
      [day(1), true, '1000'],
      [day(2), false, '900'],
    ])
    expect(series.points[1].drawdown!.toFixed()).toBe('-100')
    expect(series.summary.maxDrawdown.toFixed()).toBe('0')
    expect(series.summary.settledDays).toBe(1)
  })

  it('估算点没有最新价：退到最近收盘并标 stale', () => {
    const series = buildDailyNav(
      base({
        asOf: at(2) - 3_600_000,
        instruments: [
          {
            instrument: 'X',
            spec: ASHARE,
            fills: [buy('b', at(1) - 1000, '10', '50')],
            closes: [{ day: day(1), settleAt: at(1), close: '52' }],
          },
        ],
        provisional: { day: day(2), prices: { X: null } },
      }),
    )
    expect(series.points[1]).toMatchObject({ settled: false, stale: ['X'] })
    expect(series.points[1].nav!.toFixed()).toBe('1020')
  })

  it('不看 asOf 之后的成交和收盘（回放不偷看未来）', () => {
    const series = buildDailyNav(
      base({
        asOf: at(1),
        instruments: [
          {
            instrument: 'X',
            spec: ASHARE,
            fills: [buy('b', at(1) + 1000, '10', '50')],
            closes: [
              { day: day(1), settleAt: at(1), close: '50' },
              { day: day(2), settleAt: at(2), close: '60' },
            ],
          },
        ],
      }),
    )
    expect(series.points.map((point) => point.nav!.toFixed())).toEqual(['1000'])
  })

  it('起点之前没有基准收盘：退到第一个定版日并标 fromFirst', () => {
    const series = buildDailyNav(
      base({
        benchmark: [
          { day: day(1), settleAt: at(1), close: '100' },
          { day: day(2), settleAt: at(2), close: '110' },
        ],
      }),
    )
    expect(series.benchmarkBase).toMatchObject({ day: day(1), fromFirst: true })
    expect(series.points.map((point) => point.benchReturn)).toEqual([0, 0.1])
    expect(series.points[1].excess).toBeCloseTo(-0.1, 12)
  })

  it('没设初始资金：净值是累计净盈亏，收益率与回撤比例都没有', () => {
    const series = buildDailyNav(
      base({
        initialCash: null,
        instruments: [
          {
            instrument: 'X',
            spec: ASHARE,
            fills: [buy('b', at(1) - 1000, '1', '10', '1')],
            closes: [
              { day: day(1), settleAt: at(1), close: '12' },
              { day: day(2), settleAt: at(2), close: '8' },
            ],
          },
        ],
      }),
    )
    expect(series.points.map((point) => point.nav!.toFixed())).toEqual(['1', '-3'])
    expect(series.points[0].navReturn).toBeNull()
    expect(series.summary.maxDrawdownRatio).toBeNull()
    expect(series.summary.maxDrawdown.toFixed()).toBe('-4')
  })

  it('盈亏币种跟账户币种不同（币本位合约盈亏是 BTC、账户是 USD）：净值是 null、列进 foreign，不当成 0 画成平线', () => {
    const inverse: SpecIn = {
      kind: 'inverse',
      base: 'BTC',
      quote: 'USD',
      tickSize: '0.5',
      contractSize: '100',
      allowShort: true,
    }
    const series = buildDailyNav(
      base({
        currency: 'USD',
        instruments: [
          {
            instrument: 'X',
            spec: inverse,
            fills: [buy('b', at(1) - 1000, '1', '50000')],
            closes: [{ day: day(1), settleAt: at(1), close: '55000' }],
          },
        ],
      }),
    )
    expect(series.points[0]).toMatchObject({ nav: null, foreign: ['X'] })
    // 账户币种是 BTC 时照常算：盈利 100 × (1/50000 − 1/55000) BTC
    const inBtc = buildDailyNav(
      base({
        currency: 'BTC',
        initialCash: '1',
        instruments: [
          {
            instrument: 'X',
            spec: inverse,
            fills: [buy('b', at(1) - 1000, '1', '50000')],
            closes: [{ day: day(1), settleAt: at(1), close: '55000' }],
          },
        ],
      }),
    )
    expect(inBtc.points[0].nav!.minus('1').toFixed(12)).toBe('0.000181818182')
    expect(inBtc.points[0].marketValue).toBeNull()
  })

  it('别的币种的手续费单列，不算进净值', () => {
    const series = buildDailyNav(
      base({
        instruments: [
          {
            instrument: 'X',
            spec: ASHARE,
            fills: [
              { ...buy('b', at(1) - 1000, '1', '10'), fees: [{ kind: 'commission', amount: '0.1', currency: 'BNB' }] },
            ],
            closes: [{ day: day(1), settleAt: at(1), close: '10' }],
          },
        ],
      }),
    )
    expect(series.points[0].nav!.toFixed()).toBe('1000')
    expect(series.otherFees).toEqual([{ currency: 'BNB', amount: '0.1' }])
  })
})

// 性质测试（钱路径口径：不变式 + 不正常起点 + 非零手续费，含以基础币计的）。仓库没有 fast-check，
// 照 packages/chart/src/data/trade-bars.test.ts 的做法用可复现的随机数（mulberry32）生成几百组成交序列。
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1)
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Case = { spec: SpecIn; fills: FillIn[]; closes: DayClose[]; days: number }

const PERP: SpecIn = {
  kind: 'linear',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '0.01',
  allowShort: true,
}
const SPOT: SpecIn = { kind: 'spot', base: 'BTC', quote: 'USDT', tickSize: '0.1', contractSize: '1', allowShort: false }
/** 币本位（inverse）永续：面值 100 USD 一张，盈亏与手续费都是基础币。 */
const INVERSE: SpecIn = {
  kind: 'inverse',
  base: 'BTC',
  quote: 'USD',
  tickSize: '0.5',
  contractSize: '100',
  allowShort: true,
}

/** 随机成交：同日多笔、部分平仓、反手（合约）、非零手续费（现货买入有时用基础币扣）。现货不卖超（那是缺开仓数据，另测）。 */
/** 手续费金额：计价币几块钱；币本位合约按基础币，量级跟盈亏（数量 × 面值 ÷ 价格）相当。 */
const feeAmount = (roll: number, spec: SpecIn): string =>
  spec.kind === 'inverse' ? (roll * 0.02).toFixed(8) : (roll * 2).toFixed(4)

function generate(seed: number, spec: SpecIn): Case {
  const next = random(seed)
  const days = 2 + Math.floor(next() * 6)
  const fills: FillIn[] = []
  const closes: DayClose[] = []
  let price = 100 + Math.floor(next() * 50)
  let held = ZERO
  let seq = 0
  for (let d = 1; d <= days; d++) {
    const settleAt = Date.UTC(2026, 2, d, 7)
    const count = Math.floor(next() * 4)
    for (let i = 0; i < count; i++) {
      price = Math.max(1, price + Math.round((next() - 0.5) * 10))
      let side: 'buy' | 'sell' = next() < 0.55 ? 'buy' : 'sell'
      let qty = dec(String(1 + Math.floor(next() * 9)))
      if (!spec.allowShort && side === 'sell') {
        if (held.isZero()) side = 'buy'
        else if (qty.gt(held)) qty = held
      }
      const fees: Fee[] = []
      const feeRoll = next()
      if (feeRoll < 0.6) fees.push({ kind: 'commission', amount: feeAmount(next(), spec), currency: pnlCurrency(spec) })
      if (side === 'sell' && feeRoll < 0.3)
        fees.push({ kind: 'tax', amount: feeAmount(next() / 4, spec), currency: pnlCurrency(spec) })
      if (spec.kind === 'spot' && side === 'buy' && feeRoll > 0.85)
        fees.push({ kind: 'commission', amount: '0.001', currency: spec.base })
      seq++
      fills.push({
        id: `f${seq}`,
        kind: 'fill',
        side,
        qty: qty.toFixed(),
        price: String(price),
        time: settleAt - 4 * 3_600_000 + i * 60_000,
        seq,
        fees,
      })
      const signed = side === 'buy' ? qty : qty.negated()
      held = held.plus(spec.kind === 'spot' && side === 'buy' && feeRoll > 0.85 ? signed.minus('0.001') : signed)
    }
    // 第 3 天之后偶尔停牌（没有收盘）
    if (d < 3 || next() > 0.2)
      closes.push({ day: `d${d}`, settleAt, close: String(price + Math.round((next() - 0.5) * 6)) })
  }
  return { spec, fills, closes, days }
}

const navOf = (c: Case, initial = '100000') =>
  buildDailyNav({
    currency: pnlCurrency(c.spec),
    initialCash: initial,
    start: Date.UTC(2026, 2, 1),
    asOf: Date.UTC(2026, 2, 28),
    instruments: [{ instrument: 'X', spec: c.spec, fills: c.fills, closes: c.closes }],
    benchmark: null,
  })

const sum = (values: readonly Dec[]) => values.reduce((total, value) => total.plus(value), ZERO)
const feesIn = (fills: readonly FillIn[], currency: string, spec: SpecIn) =>
  sum(
    fills.flatMap((fill) =>
      fill.fees.map((fee) =>
        fee.currency === currency
          ? dec(fee.amount)
          : fee.currency === spec.base && spec.kind === 'spot' && fill.side === 'buy'
            ? dec(fee.amount).times(fill.price)
            : ZERO,
      ),
    ),
  )

describe('每日定版净值与 FIFO 回合：性质', () => {
  const cases = [
    ...Array.from({ length: 150 }, (_, i) => generate(i + 1, PERP)),
    ...Array.from({ length: 150 }, (_, i) => generate(i + 1001, SPOT)),
    ...Array.from({ length: 150 }, (_, i) => generate(i + 2001, INVERSE)),
  ]
  const linear = cases.filter((c) => c.spec.kind !== 'inverse')

  it('净值 = 初始资金 − Σ(买入额) + Σ(卖出额) − 手续费 + 持仓数量 × 收盘（现金流水对拍，线性品种）', () => {
    for (const c of linear) {
      const series = navOf(c)
      for (const point of series.points) {
        const cutoff = point.time
        const upto = c.fills.filter((fill) => fill.time <= cutoff)
        let cash = dec('100000')
        let qty = ZERO
        for (const fill of upto) {
          const notional = dec(fill.qty).times(fill.price).times(c.spec.contractSize)
          const baseFee = fill.fees.find(
            (fee) => fee.currency === c.spec.base && c.spec.kind === 'spot' && fill.side === 'buy',
          )
          cash = fill.side === 'buy' ? cash.minus(notional) : cash.plus(notional)
          const got = baseFee ? dec(fill.qty).minus(baseFee.amount) : dec(fill.qty)
          qty = fill.side === 'buy' ? qty.plus(got) : qty.minus(got)
        }
        cash = cash.minus(
          sum(upto.flatMap((fill) => fill.fees.filter((fee) => fee.currency === 'USDT').map((fee) => dec(fee.amount)))),
        )
        if (qty.isZero()) {
          expect(point.nav!.toFixed(), `种子 ${c.fills[0]?.id} ${point.day}`).toBe(cash.toFixed())
          continue
        }
        const close = [...c.closes].reverse().find((item) => item.settleAt <= cutoff)
        if (!close) {
          expect(point.nav).toBeNull()
          continue
        }
        expect(point.stale.length > 0).toBe(close.day !== point.day)
        expect(point.nav!.toFixed()).toBe(cash.plus(qty.times(close.close).times(c.spec.contractSize)).toFixed())
      }
    }
  })

  it('FIFO 剩余批次的数量 = 买入 − 卖出；每个批次最后一个回合之后剩的 = 还没平的', () => {
    for (const c of cases) {
      const { rounds, openLots, unmatched } = fifoRounds(c.fills, c.spec, 'X', (t) =>
        String(Math.floor(t / 86_400_000)),
      )
      expect(unmatched).toEqual([])
      const paired = pairFills(c.fills, c.spec, 'fifo')
      const signedLots = sum(openLots.map((lot) => (lot.direction === 'long' ? dec(lot.qty) : dec(lot.qty).negated())))
      expect(signedLots.toFixed()).toBe(dec(paired.position.qty).toFixed())
      const lastLeft = new Map<string, Dec>()
      for (const round of rounds) lastLeft.set(round.openId, round.lotLeft)
      for (const [openId, left] of lastLeft) {
        const lot = openLots.find((item) => item.id === openId)
        expect(left.toFixed(), openId).toBe(lot ? dec(lot.qty).toFixed() : '0')
      }
      for (const round of rounds) expect(round.lotLeft.gte(0) && round.lotLeft.lt(round.lotQty)).toBe(true)
    }
  })

  it('回合毛盈亏之和 − 全部手续费 + 浮动盈亏 = 末日净值 − 初始资金；回合净盈亏 = 毛 − 开仓费 − 平仓费', () => {
    for (const c of cases) {
      const { rounds } = fifoRounds(c.fills, c.spec, 'X', (t) => String(Math.floor(t / 86_400_000)))
      for (const round of rounds)
        expect(round.net.toFixed()).toBe(round.gross.minus(round.openFee).minus(round.closeFee).toFixed())
      const last = navOf(c).points.at(-1)
      if (!last?.nav) continue
      const all = c.fills.filter((fill) => fill.time <= last.time)
      const paired = pairFills(all, c.spec, 'fifo')
      const close = [...c.closes].reverse().find((item) => item.settleAt <= last.time)
      const floating = close ? unrealizedPnl(paired.position, c.spec, close.close) : null
      const gross = sum(fifoRounds(all, c.spec, 'X', String).rounds.map((round) => round.gross))
      const lhs = gross.minus(feesIn(all, pnlCurrency(c.spec), c.spec)).plus(floating ? dec(floating.amount) : ZERO)
      expect(lhs.toFixed()).toBe(last.nav.minus('100000').toFixed())
    }
  })

  // 币本位不在这条里：pairing 的均价法按价格算术平均，而币本位的盈亏随 1 / 价格走，两种方法本来就不等（台账原有口径，不是这里的事）
  it('净值跟记账方法无关：FIFO 与均价法的已实现 + 浮动相等（线性品种）', () => {
    for (const c of linear) {
      const close = c.closes.at(-1)!.close
      const total = (method: 'fifo' | 'average') => {
        const paired = pairFills(c.fills, c.spec, method)
        const realized = sum(paired.realizedPnl.map((money) => dec(money.amount)))
        const floating = unrealizedPnl(paired.position, c.spec, close)
        return realized.plus(floating ? dec(floating.amount) : ZERO)
      }
      expect(total('average').minus(total('fifo')).abs().lt('1e-12')).toBe(true)
    }
  })

  it('回合收益率的分子分母同一量纲：成本按盈亏币种（币本位 = 数量 × 面值 ÷ 开仓价 + 开仓费），收益率 × 成本 = 净盈亏', () => {
    for (const c of cases) {
      for (const round of fifoRounds(c.fills, c.spec, 'X', String).rounds) {
        const size = dec(c.spec.contractSize)
        const value =
          c.spec.kind === 'inverse'
            ? round.qty.times(size).div(round.openPrice)
            : round.openPrice.times(round.qty).times(size)
        expect(round.cost.toFixed()).toBe(value.plus(round.openFee).toFixed())
        expect(round.currency).toBe(pnlCurrency(c.spec))
        if (round.netRatio !== null) expect(round.netRatio * round.cost.toNumber()).toBeCloseTo(round.net.toNumber(), 9)
      }
    }
  })

  it('币本位例子：面值 100 USD 一张，50,000 → 55,000、无费用，收益率约 9.09%（盈利 0.000181818… BTC ÷ 入场 0.002 BTC）', () => {
    const fills: FillIn[] = [
      { id: 'b', kind: 'fill', side: 'buy', qty: '1', price: '50000', time: 1, seq: 1, fees: [] },
      { id: 's', kind: 'fill', side: 'sell', qty: '1', price: '55000', time: 2, seq: 2, fees: [] },
    ]
    const [round] = fifoRounds(fills, INVERSE, 'X', String).rounds
    expect(round.cost.toFixed()).toBe('0.002')
    expect(round.gross.toFixed(12)).toBe('0.000181818182')
    expect(round.netRatio!).toBeCloseTo(1 / 11, 12)
    // 以基础币计的开仓费进成本：0.00001 BTC
    const withFee = fifoRounds(
      [{ ...fills[0], fees: [{ kind: 'commission', amount: '0.00001', currency: 'BTC' }] }, fills[1]],
      INVERSE,
      'X',
      String,
    ).rounds[0]
    expect(withFee.cost.toFixed()).toBe('0.00201')
    expect(withFee.openFee.toFixed()).toBe('0.00001')
  })

  it('最大回撤 ≤ 0，等于各定版点回撤的最小值，估算点不算', () => {
    for (const c of cases) {
      const series = navOf(c)
      const settled = series.points.filter((point) => point.settled && point.drawdownRatio !== null)
      const deepest = Math.min(0, ...settled.map((point) => point.drawdownRatio!))
      expect(series.summary.maxDrawdownRatio).toBe(deepest)
    }
  })

  it('现货卖超（缺开仓数据）：多出的那段不成回合，单列 unmatched', () => {
    const fills: FillIn[] = [
      { id: 'b', kind: 'fill', side: 'buy', qty: '1', price: '10', time: 1, seq: 1, fees: [] },
      {
        id: 's',
        kind: 'fill',
        side: 'sell',
        qty: '3',
        price: '12',
        time: 2,
        seq: 2,
        fees: [{ kind: 'commission', amount: '0.3', currency: 'USDT' }],
      },
    ]
    const { rounds, unmatched } = fifoRounds(fills, SPOT, 'X', String)
    expect(rounds.map((round) => [round.qty.toFixed(), round.closeFee.toFixed(), round.net.toFixed()])).toEqual([
      ['1', '0.1', '1.9'],
    ])
    expect(unmatched.map((match) => [match.qty, match.flags])).toEqual([['2', ['missingOpen']]])
  })
})

describe('回合汇总', () => {
  it('净盈亏为 0 算平局，不进亏损与平均亏损（跟 TSP 不同，同 journal-stats 的胜负口径）', () => {
    const fill = (id: string, side: 'buy' | 'sell', price: string, time: number): FillIn => ({
      id,
      kind: 'fill',
      side,
      qty: '1',
      price,
      time,
      seq: time,
      fees: [],
    })
    const { rounds } = fifoRounds(
      [fill('a', 'buy', '10', 1), fill('b', 'sell', '10', 2), fill('c', 'buy', '10', 3), fill('d', 'sell', '12', 4)],
      SPOT,
      'X',
      String,
    )
    const stats = roundStats(rounds)
    expect([stats.rounds, stats.wins, stats.losses, stats.breakeven]).toEqual([2, 1, 0, 1])
    expect(stats.avgLoss).toBeNull()
    expect(stats.payoffRatio).toBeNull()
    expect(stats.winRate).toBe(0.5)
  })
})

describe('选一段看盈亏', () => {
  // 手算：本金 10000。第 1 天 10 元买 100 股（费 5），收 11；第 2 天收 12；第 3 天 13 元卖 40 股（费 2），收 9；第 4 天没有成交，收 10。
  // 净值：10095、10195、10000+120−7−60=10053、10113
  const DAY = 86_400_000
  const at = (day: number) => day * DAY
  const trade = (id: string, side: 'buy' | 'sell', qty: string, price: string, time: number, fee: string): FillIn => ({
    id,
    kind: 'fill',
    side,
    qty,
    price,
    time,
    seq: 0,
    fees: [{ kind: 'commission', amount: fee, currency: CNY }],
  })
  const input = (closes: Record<number, string> = { 1: '11', 2: '12', 3: '9', 4: '10' }): NavInput => ({
    currency: CNY,
    initialCash: '10000',
    start: 0,
    asOf: at(4),
    instruments: [
      {
        instrument: 'A',
        spec: ASHARE,
        fills: [trade('1', 'buy', '100', '10', at(1) - 9, '5'), trade('2', 'sell', '40', '13', at(3) - 9, '2')],
        closes: Object.entries(closes).map(([day, close]) => ({ day: `D${day}`, settleAt: at(Number(day)), close })),
      },
    ],
    // 日历由基准补齐，品种缺一天收盘也有那天的点
    benchmark: [1, 2, 3, 4].map((day) => ({ day: `D${day}`, settleAt: at(day), close: '1' })),
  })
  const pick = (first: number, last: number, source = input()) => {
    const period = navPeriod(buildDailyNav(source), source, first, last)!
    const { from, to, pnl, parts } = period
    return {
      from: [from.day, from.nav?.toFixed()],
      to: [to.day, to.nav?.toFixed()],
      pnl: pnl?.toFixed(),
      parts: parts && [parts.realized.toFixed(), parts.unrealized.toFixed(), parts.fees.toFixed()],
      holdings: period.holdings.map((row) => [row.instrument, row.qty, row.close, row.stale, row.unrealized?.amount]),
    }
  }

  it('全部：期初是初始资金', () => {
    expect(pick(0, 4)).toEqual({
      from: [null, '10000'],
      to: ['D4', '10113'],
      pnl: '113',
      parts: ['120', '0', '7'],
      holdings: [['A', '60', '10', false, '0']],
    })
  })

  it('中间一段：期初是第 1 天收盘，期末是第 3 天收盘，仓位也停在第 3 天', () => {
    expect(pick(1, 3)).toEqual({
      from: ['D1', '10095'],
      to: ['D3', '10053'],
      pnl: '-42',
      // 浮动从 +100 变成 −60；期内手续费只有卖出那笔的 2
      parts: ['120', '-160', '2'],
      holdings: [['A', '60', '9', false, '-60']],
    })
    expect(pick(1, 2).holdings).toEqual([['A', '100', '12', false, '200']])
  })

  it('当天没有收盘价的品种用前一次收盘，并标出来', () => {
    expect(pick(2, 3, input({ 1: '11', 2: '12', 4: '10' })).holdings).toEqual([['A', '60', '12', true, '120']])
  })

  it('有一头缺价：区间盈亏是 null，不拿别的日子顶', () => {
    const late = input({ 3: '9', 4: '10' })
    expect(pick(1, 3, late)).toMatchObject({ from: ['D1', undefined], pnl: undefined, parts: null })
    expect(pick(3, 4, late).pnl).toBe('60')
  })

  it('没有定版日：没有区间', () => {
    const none = { ...input({}), benchmark: null }
    expect(navPeriod(buildDailyNav(none), none, 0, 3)).toBeNull()
  })
})

it('日末净值与持仓穿透使用相同成本法，双向账户同一品种不轧差', () => {
  const fill = (id: number, side: FillIn['side'], price: string): FillIn => ({
    id: String(id),
    time: id,
    seq: id,
    kind: 'fill',
    qty: '1',
    side,
    price,
    fees: [],
  })
  const base = {
    instrument: 'A',
    spec: { ...ASHARE, kind: 'linear' as const, allowShort: true },
    closes: [{ day: '2026-12-30', settleAt: 10, close: '25' }],
  }
  const long = {
    ...base,
    leg: 'long' as const,
    fills: [fill(1, 'buy', '10'), fill(2, 'buy', '20'), fill(3, 'sell', '30')],
  }
  const short = { ...base, leg: 'short' as const, fills: [fill(4, 'sell', '30')] }
  const run = (costMethod: 'average' | 'fifo') => {
    const input: NavInput = {
      currency: CNY,
      start: 0,
      asOf: 10,
      initialCash: null,
      benchmark: null,
      instruments: [
        { ...long, costMethod },
        { ...short, costMethod },
      ],
    }
    const series = buildDailyNav(input)
    const row = series.points[0]
    const legs = navPeriod(series, input, 0, 1)!.holdings
    return {
      net: row.nav?.toFixed(),
      realized: row.realized.toFixed(),
      floating: row.unrealized?.toFixed(),
      legs: legs.map((l) => [l.qty, l.avgPrice]),
    }
  }
  expect(run('fifo')).toEqual({
    net: '30',
    realized: '20',
    floating: '10',
    legs: [
      ['1', '20'],
      ['-1', '30'],
    ],
  })
  expect(run('average')).toEqual({
    net: '30',
    realized: '15',
    floating: '15',
    legs: [
      ['1', '15'],
      ['-1', '30'],
    ],
  })
})
