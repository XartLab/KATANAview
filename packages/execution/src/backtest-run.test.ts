// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { findBreakEven, runBacktest, runSplit, type BacktestSettings } from './backtest-run.ts'
import { barEnds, fundingMeter, type FundingRow } from './funding.ts'
import type { StrategyIntentInput } from './strategy-sim.ts'

// 成本拨杆审查（2026-12-26）给的算例，数字照抄；还有资金费的结算规则。

const HOUR = 3_600_000
const DAY = 24 * HOUR
const GAP = 8 * HOUR + 60_000

const settings: BacktestSettings = {
  initialCapital: 1000,
  commissionPercent: 0,
  slippageTicks: 0,
  tickSize: '0.001',
  qtyStep: '0',
  qtyType: 'fixed',
  qtyValue: 1,
  netRebalance: true,
}
const wholeEquity = { ...settings, qtyType: 'percent_of_equity', qtyValue: 100 } as const
/** 每根一个 [开, 收]；高低就是两头。 */
const barsOf = (prices: [number, number][], step = HOUR) =>
  prices.map(([open, close], index) => ({
    time: index * step,
    open,
    high: Math.max(open, close),
    low: Math.min(open, close),
    close,
    volume: 1e9,
  }))
const enter = (bar: number, qty: number | null = null, direction: 1 | -1 = 1): StrategyIntentInput => ({
  bar,
  kind: 'entry',
  signal: 0,
  direction,
  qty,
})
const close = (bar: number): StrategyIntentInput => ({ bar, kind: 'close', signal: 0 })
/** 每 8 小时一期，rates 里没写的那几期是 0。 */
const funded = (hours: number, rates: Record<number, number>) => ({
  gap: GAP,
  rows: Array.from({ length: Math.floor(hours / 8) + 1 }, (_, at) => ({
    time: at * 8 * HOUR,
    rate: rates[at * 8] ?? 0,
  })),
})
const net = (result: { equity: number[] }) => result.equity.at(-1)! - 1000

// 两笔全仓：第 2 根开盘买，第 9 根开盘卖；第 10 根开盘买，第 11 根开盘卖。
const twoTrades = (first: [number, number], second: [number, number]) => ({
  bars: barsOf([
    [first[0], first[0]],
    [first[0], first[0]],
    ...Array.from({ length: 7 }, () => [first[0], first[0]] as [number, number]),
    [first[1], second[0]],
    [second[0], second[0]],
    [second[1], second[1]],
    [second[1], second[1]],
  ]),
  intents: [enter(1), close(8), enter(9), close(10)],
})

/** 只看得到前几根时的意图。 */
const upTo = (intents: readonly StrategyIntentInput[]) => (count: number) => intents.filter(({ bar }) => bar < count)

describe('资金费进权益', () => {
  it('第一笔付掉 1%，第二笔按剩下的权益定仓：亏 0.0505，不是赚 0.05', () => {
    const { bars, intents } = twoTrades([100, 100], [100, 101.005])
    const result = runBacktest(bars, intents, { ...wholeEquity, funding: funded(13, { 8: 1 }) })
    expect(result.trades[1]!.quantity).toBeCloseTo(9.9)
    expect(net(result)).toBeCloseTo(-0.0505, 6)
    expect(result.trades.map((trade) => trade.pnl)).toEqual([expect.closeTo(-10), expect.closeTo(9.9495)])
  })

  it('日线到期按收盘平仓：当天 8 点那一期还拿着，要付；下一天 0 点的不付', () => {
    const bars = barsOf(
      [
        [100, 100],
        [100, 100],
        [100, 100.05],
        [100, 100],
      ],
      DAY,
    )
    const exits = { stopLossPercent: null, takeProfitPercent: null, maxHoldDays: 1 }
    const result = runBacktest(bars, [enter(0)], { ...settings, exits, funding: funded(96, { 56: 0.1, 72: 5 }) })
    expect(result.trades).toMatchObject([{ exitBar: 2, exitReason: 'max-hold', pnl: expect.closeTo(-0.05) }])
    expect(net(result)).toBeCloseTo(-0.05)
  })

  it('同向调仓抵完以后结算：权益、每笔盈亏、逐期金额对得上', () => {
    const bars = barsOf(Array.from({ length: 20 }, (_, at) => [100 + at, 100 + at + 1] as [number, number]))
    const intents = [enter(0, 3), close(4), enter(4, 5), close(12), enter(12, 2), close(17)]
    const result = runBacktest(bars, intents, { ...settings, funding: funded(20, { 8: 0.1, 16: -0.2 }) })
    if (result.funding?.kind !== 'ok') throw new Error('缺资金费')
    expect(result.trades).toHaveLength(1)
    expect(result.funding.charges).toEqual([
      { bar: 8, trade: 0, amount: expect.closeTo(-5 * 108 * 0.001) },
      { bar: 16, trade: 0, amount: expect.closeTo(2 * 116 * 0.002) },
    ])
    expect(result.trades[0]!.pnl).toBeCloseTo(net(result))
    const plain = runBacktest(bars, intents, settings)
    expect(net(result) - net(plain)).toBeCloseTo(-0.54 + 0.464)
  })

  it('历史没盖住持仓：一期都不算，写从哪儿缺', () => {
    const { bars, intents } = twoTrades([100, 110], [110, 120])
    const { rows } = funded(13, { 8: 1 })
    const result = runBacktest(bars, intents, { ...wholeEquity, funding: { gap: GAP, rows: rows.slice(1) } })
    expect(result.funding).toEqual({ kind: 'missing', from: 8 * HOUR, need: 2 * HOUR })
    expect(net(result)).toBeCloseTo(net(runBacktest(bars, intents, wholeEquity)))
  })
})

describe('平衡点', () => {
  it('按权益定仓：带着它重跑就是零，不是零成本盈亏除以成交额的 16.64bp', () => {
    const { bars, intents } = twoTrades([100, 200], [100, 50.5])
    const found = findBreakEven(bars, intents, wholeEquity)
    expect(found).toMatchObject({ exact: true, fixed: false, net: expect.closeTo(10) })
    expect(found.commission! * 100).toBeGreaterThan(20)
    const at = (commissionPercent: number) => net(runBacktest(bars, intents, { ...wholeEquity, commissionPercent }))
    expect(at(0.1664)).toBeCloseTo(3.2998, 3)
    expect(at(0.2)).toBeCloseTo(1.9523, 3)
    expect(at(found.commission!)).toBeCloseTo(0, 2)
  })

  it('数量写死就是盈亏除以成交额；不收成本也亏就没有', () => {
    const { bars, intents } = twoTrades([100, 200], [100, 50.5])
    const fixed = { ...settings, qtyValue: 2 }
    expect(findBreakEven(bars, intents, fixed)).toMatchObject({
      fixed: true,
      commission: expect.closeTo((101 / 901) * 100),
    })
    const losing = twoTrades([100, 90], [100, 90])
    expect(findBreakEven(losing.bars, losing.intents, wholeEquity)).toMatchObject({ commission: null, funding: null })
    const paid = twoTrades([100, 100.5], [100, 100])
    const funding = funded(13, { 8: 1 })
    expect(findBreakEven(paid.bars, paid.intents, { ...settings, funding })).toMatchObject({
      commission: null,
      net: expect.closeTo(-0.5),
      funding: expect.closeTo(-1),
    })
  })

  it('本金大、仓位小：赚的比本金小得多也要找出来', () => {
    const { bars, intents } = twoTrades([100, 100.05], [100, 100])
    const large = { ...settings, initialCapital: 1_000_000 }
    const one = intents.slice(0, 2)
    const found = findBreakEven(bars, one, large)
    expect(found).toMatchObject({ exact: true, net: expect.closeTo(0.05, 6) })
    expect(found.commission! * 100).toBeCloseTo(2.4994, 3)
    const { equity } = runBacktest(bars, one, { ...large, commissionPercent: found.commission! })
    expect(equity.at(-1)! - 1_000_000).toBeCloseTo(0, 6)
  })

  it('数量取整让盈亏跳过零：写不精确，给出还没亏的那一头', () => {
    // 第一笔 99 一手买 10 手，剩 902；第二笔 225 一手买 4 手要 900 加手续费：费率过了 2 / 2782 就只买得起 3 手，盈亏从正的跳到亏二十几。
    const { bars, intents } = twoTrades([99, 89.2], [225, 251])
    const stepped = { ...wholeEquity, qtyStep: '1' }
    const found = findBreakEven(bars, intents, stepped)
    expect(found).toMatchObject({ exact: false, commission: expect.closeTo((2 / 2782) * 100, 3) })
    const at = (commissionPercent: number) => net(runBacktest(bars, intents, { ...stepped, commissionPercent }))
    expect(at(found.commission!)).toBeGreaterThan(2)
    expect(at(found.commission! + 0.001)).toBeLessThan(-20)
  })
})

describe('本金亏光（#3219）', () => {
  it('跳空越过强平价：账户最多亏到 0，后面不再开仓，不是赚 20', () => {
    const { bars, intents } = twoTrades([100, 40], [40, 110])
    const result = runBacktest(bars, intents, { ...settings, initialCapital: 100, qtyValue: 2 })
    expect(result).toMatchObject({
      ruined: { bar: 9 },
      trades: [{ open: false, exitReason: 'ruined', exitPrice: 40, pnl: -100 }],
    })
    expect(result.equity.slice(9)).toEqual([0, 0, 0, 0])
  })

  it('还拿着就亏光：在权益到 0 的价平掉，不等收盘，也不等它涨回来', () => {
    const bars = barsOf([
      [100, 100],
      [100, 100],
      [90, 40],
      [40, 300],
    ])
    const result = runBacktest(bars, [enter(0)], { ...settings, initialCapital: 100, qtyValue: 2 })
    expect(result).toMatchObject({ ruined: { bar: 2 }, trades: [{ exitReason: 'ruined', exitPrice: 50, open: false }] })
    expect(result.equity).toEqual([100, 100, 0, 0])
  })

  it('亏光以后才缺资金费：照样停在亏光那一根，后面的信号不能把它救回来', () => {
    const bars = barsOf(
      Array.from({ length: 30 }, (_, hour) => (hour < 8 ? [100, 100] : hour === 8 ? [100, 50.05] : [120, 120])),
    )
    const ruin = { ...settings, initialCapital: 100, qtyValue: 2, funding: { ...funded(16, { 8: 0.1 }) } }
    for (const intents of [[enter(0)], [enter(0), close(15), enter(15)]]) {
      const result = runBacktest(bars, intents, ruin)
      expect(result).toMatchObject({ ruined: { bar: 8 }, funding: { kind: 'ok' } })
      expect(result.equity.at(-1)).toBe(0)
      expect(result.trades).toHaveLength(1)
    }
  })

  it('亏光以后行情再长、资金费历史再短，也不改变亏光', () => {
    for (const hours of [16, 17, 30]) {
      const bars = barsOf(
        Array.from({ length: hours }, (_, hour) => (hour < 8 ? [100, 100] : hour === 8 ? [100, 50.05] : [120, 120])),
      )
      const funding = funded(8, { 8: 0.1 })
      const result = runBacktest(bars, [enter(0)], { ...settings, initialCapital: 100, qtyValue: 2, funding })
      expect(result, `${hours} 根`).toMatchObject({ ruined: { bar: 8 }, funding: { kind: 'ok' } })
      expect(result.equity.at(-1)).toBe(0)
    }
  })

  it('正好亏光只剩浮点误差：也要停', () => {
    const bars = barsOf([
      [16.06, 16.06],
      [16.06, 15.06],
      [15.06, 17.06],
    ])
    const result = runBacktest(bars, [enter(0)], { ...settings, qtyValue: 1000 })
    expect(result.ruined?.bar).toBe(1)
    expect(result.equity.at(-1)).toBeCloseTo(0, 9)
  })

  it('盘中到过 0 又涨回来：到 0 那一刻就平了；空单照样；带手续费也正好停在 0', () => {
    const bars = barsOf(Array.from({ length: 5 }, () => [100, 100]))
    bars[2] = { ...bars[2]!, low: 45, high: 160 }
    for (const direction of [1, -1] as const)
      for (const commissionPercent of [0, 0.1]) {
        const all = { ...settings, initialCapital: 100, qtyValue: 2, commissionPercent }
        const result = runBacktest(bars, [enter(0, null, direction)], all)
        expect(result).toMatchObject({ ruined: { bar: 2 }, trades: [{ exitReason: 'ruined' }] })
        expect(result.trades[0]!.pnl).toBeCloseTo(-100, 9)
        expect(result.equity.slice(2)).toEqual([0, 0, 0])
      }
  })

  it('进场那根就跌穿、止损也在强平价外面：先亏光，不等止损', () => {
    const bars = barsOf(Array.from({ length: 4 }, () => [100, 100]))
    bars[1] = { ...bars[1]!, low: 70 }
    const exits = { stopLossPercent: 20, takeProfitPercent: null, maxHoldDays: null }
    const result = runBacktest(bars, [enter(0)], { ...settings, initialCapital: 100, qtyValue: 10, exits })
    expect(result).toMatchObject({ ruined: { bar: 1 }, trades: [{ exitReason: 'ruined', exitPrice: 90 }] })
    expect(result.equity).toEqual([100, 0, 0, 0])
  })

  it('没亏光：没有这一项，也不改结果', () => {
    const { bars, intents } = twoTrades([100, 90], [90, 80])
    expect(runBacktest(bars, intents, settings)).not.toHaveProperty('ruined')
  })
})

describe('样本内不看后面的行情（决策记录 0065）', () => {
  // 拿着 2 单位，第 6 根收盘平掉再开 2 单位；第 7 根量小，平不完或刚好平完，补进场轮到样本外才成交。
  const at = (last: number, after: number) => {
    const bars = barsOf(Array.from({ length: 10 }, () => [100, 100] as [number, number]))
    bars[6] = { ...bars[6]!, low: 90, close: 90, volume: last }
    return bars.map((bar, index) => (index < 7 ? bar : { ...bar, volume: after }))
  }
  const intents = [enter(0, 2), close(5), enter(5, 2)]

  it('只改样本外的成交量，样本内的权益一字不变，整段的结果照样只按差额算', () => {
    for (const last of [1, 2, 4]) {
      const [thin, thick] = [0.5, 10].map((after) => runBacktest(at(last, after), intents, settings))
      expect(thin!.equity.slice(0, 7), `第 7 根量 ${last}`).toEqual(thick!.equity.slice(0, 7))
      // 后面量够，补齐了等于没动过：100 买的 2 单位，最后一根还是 100。
      expect(net(thick!)).toBeCloseTo(0, 9)
    }
  })

  it('样本外资金费历史不够：整段不算，样本内照自己那段算；wholeFunding 是 false 时整段也不算、样本内不变', () => {
    const bars = barsOf(Array.from({ length: 30 }, () => [100, 100]))
    const run = (hours: number, wholeFunding?: boolean) =>
      runSplit(
        bars,
        upTo([enter(0, 10)]),
        { ...settings, funding: funded(hours, { 8: 0.1, 16: 0.1 }) },
        21,
        wholeFunding,
      )
    const [short, long, plain] = [run(16), run(32), run(32, false)]
    expect(short.whole.funding?.kind).toBe('missing')
    expect([short, long, plain].map(({ inSample }) => net(inSample))).toEqual([-2, -2, -2])
    expect([short, long, plain].map(({ whole }) => net(whole))).toEqual([0, -2, 0])
  })

  it('样本外的时间往后挪、历史在那里断了：样本内照样亏光', () => {
    const base = barsOf(
      Array.from({ length: 16 }, (_, hour) => (hour < 8 ? [100, 100] : hour === 8 ? [100, 50.05] : [120, 120])),
    )
    // 从第几根起往后挪；第 11 根是样本外头一根，挪了它，样本内末根也不能多结一期。
    const late = (from: number, hours: number) =>
      base.map((bar, hour) => (hour < from ? bar : { ...bar, time: bar.time + hours * HOUR }))
    for (const bars of [base, late(12, 1), late(11, 1), late(11, 20)]) {
      const all = { ...settings, initialCapital: 100, qtyValue: 2, funding: funded(8, { 8: 0.1 }) }
      const { inSample } = runSplit(bars, upTo([enter(0)]), all, 11)
      expect(inSample.equity[10]).toBe(0)
    }
  })

  it('样本外头一根晚到：断开那段的资金费不算进样本内', () => {
    const base = barsOf(Array.from({ length: 16 }, () => [100, 100]))
    const all = { ...settings, funding: funded(80, Object.fromEntries([8, 16, 24, 32].map((hour) => [hour, 0.1]))) }
    const [near, far] = [0, 20].map((hours) =>
      runSplit(
        base.map((bar, hour) => (hour < 11 ? bar : { ...bar, time: bar.time + hours * HOUR })),
        upTo([enter(0)]),
        all,
        11,
      ),
    )
    expect(near!.inSample.equity[10]).toBeCloseTo(999.9, 9)
    expect(far!.inSample.equity[10]).toBe(near!.inSample.equity[10])
    expect(far!.whole.equity[11]).toBeCloseTo(999.7, 9)
  })

  it('长短不一的 K 线：样本外整个晚到，样本内一样', () => {
    const minutes = [300, 345, 390, 450, 475, 520, 565]
    const all = { ...settings, initialCapital: 100, qtyValue: 2, funding: funded(16, { 8: 0.1 }) }
    const [near, far] = [0, 20].map((late) => {
      const bars = barsOf(minutes.map((_, at) => (at < 3 ? [100, 100] : at === 3 ? [100, 50.05] : [120, 120]))).map(
        (bar, at) => ({ ...bar, time: (minutes[at]! + (at < 4 ? 0 : late)) * 60_000 }),
      )
      return runSplit(bars, upTo([enter(0)]), all, 4).inSample
    })
    expect(near!.trades).toHaveLength(1)
    expect(far).toEqual(near)
  })

  it('历史缺一期、调仓跨过切分点：后面量够不够，都算缺', () => {
    for (const volume of [0, 100]) {
      const bars = barsOf(
        Array.from({ length: 10 }, () => [100, 100]),
        DAY,
      ).map((bar, index) => ({ ...bar, volume: index === 5 ? 1 : index === 6 ? volume : 100 }))
      const { rows, gap } = funded(240, { 160: 0.1 })
      const funding = { gap, rows: rows.filter(({ time }) => time !== 152 * HOUR) }
      const list = [enter(0), close(4), enter(4), close(8)]
      const { whole, inSample } = runSplit(bars, upTo(list), { ...settings, funding }, 7)
      expect(whole.funding?.kind, `量 ${volume}`).toBe('missing')
      expect(whole.equity.at(-1)).toBe(1000)
      expect(inSample.equity.at(-1)).toBe(1000)
    }
  })

  it('月线切在二月底：三月的资金费不算进样本内', () => {
    const bars = barsOf([
      [100, 100],
      [100, 50.05],
      [120, 120],
      [120, 120],
    ]).map((bar, month) => ({ ...bar, time: Date.UTC(2025, month, 1) }))
    const rows = Array.from({ length: 400 }, (_, at) => {
      const time = Date.UTC(2025, 0, 1) + at * 8 * HOUR
      return { time, rate: time === Date.UTC(2025, 2, 2) ? 0.1 : 0 }
    })
    const all = { ...settings, initialCapital: 100, qtyValue: 2, funding: { rows, gap: GAP } }
    const { whole, inSample } = runSplit(bars, upTo([enter(0)]), all, 2)
    expect(inSample.equity[1]).toBeCloseTo(0.1, 9)
    expect(whole.equity.at(-1)).toBeCloseTo(139.76, 9)
  })

  it('行情断一截：断档里的资金费归下一根，断档前那根不提前亏光', () => {
    const hours = [0, 1, 2, 3, 4, 5, 6, 10, 11, 12]
    const bars = barsOf(hours.map((hour) => (hour < 6 ? [100, 100] : hour === 6 ? [100, 50.05] : [120, 120]))).map(
      (bar, index) => ({ ...bar, time: hours[index]! * HOUR }),
    )
    const all = { ...settings, initialCapital: 100, qtyValue: 2, funding: funded(16, { 8: 0.1 }) }
    const result = runBacktest(bars, [enter(0)], all)
    expect(result.ruined).toBeUndefined()
    expect(result.equity[6]).toBeCloseTo(0.1, 9)
    // 08:00 那期按断档前最后一根的开盘 100 算。
    expect(result.equity.at(-1)).toBeCloseTo(139.8, 9)
  })

  it('切在一天中间：最长持有跟只有这一段数据时一样，最后一根当那天的最后一根', () => {
    const bars = barsOf(Array.from({ length: 48 }, () => [100, 100]))
    const days = bars.map(({ time }) => Math.floor((time + 8 * HOUR) / DAY))
    const exits = { stopLossPercent: null, takeProfitPercent: null, maxHoldDays: 1, days }
    const { whole, inSample } = runSplit(bars, upTo([enter(0)]), { ...settings, commissionPercent: 0.1, exits }, 33)
    expect(whole.trades[0]).toMatchObject({ exitBar: 39, exitReason: 'max-hold' })
    expect(inSample.trades[0]).toMatchObject({ exitBar: 32, exitReason: 'max-hold' })
  })

  it('平仓在样本内、补进场在样本外：样本内算几笔不看补没补成', () => {
    const closed = [0, 0.5, 1e9].map((after) => {
      const { inSample } = runSplit(at(2, after), upTo(intents), settings, 7)
      return inSample.trades.filter((trade) => !trade.open && trade.exitBar! < 7).map(({ pnl }) => pnl)
    })
    expect(closed[0]).toHaveLength(1)
    expect(closed[1]).toEqual(closed[0])
    expect(closed[2]).toEqual(closed[0])
  })
})

describe('平仓和补进场不在同一根', () => {
  // 第 1 根 100 进 1 单位；第 6 根收盘平掉再开；第 7 根的量只够平仓，第 8 根起价格 110 才补上；第 9 根收盘平。
  const swap = (volume: number, side: 1 | -1 = 1) => {
    const bars = barsOf(Array.from({ length: 12 }, (_, hour) => (hour < 8 ? [100, 100] : [110, 110])))
    bars[7] = { ...bars[7]!, volume }
    const open = (bar: number) => enter(bar, null, side)
    return { bars, intents: [open(0), close(6), open(6), close(9)] }
  }

  it('撮合没理会的重复进场信号，不改变抵扣', () => {
    const { bars, intents } = swap(1)
    const again = [...intents.slice(0, 3), enter(7), intents[3]!]
    const [plain, repeated] = [intents, again].map((list) => runBacktest(bars, list, settings))
    expect(net(plain!)).toBeCloseTo(10, 9)
    expect(repeated).toEqual(plain)
  })

  it('中间那一期资金费照样付：量够不够，结果一样', () => {
    const funding = funded(12, { 8: 0.1 })
    for (const side of [1, -1] as const) {
      const [thin, thick] = [1, 1000].map((volume) => {
        const { bars, intents } = swap(volume, side)
        return runBacktest(bars, intents, { ...settings, funding })
      })
      expect(net(thick!)).toBeCloseTo(side * 9.89, 9)
      expect(net(thin!)).toBeCloseTo(side * 9.89, 9)
      expect(thin!.trades[0]!.pnl).toBeCloseTo(side * 9.89, 9)
      const paid = thin!.funding?.kind === 'ok' ? thin!.funding.charges : []
      expect(paid.filter(({ amount }) => amount !== 0)).toEqual([
        { bar: 8, trade: 0, amount: expect.closeTo(-side * 0.11, 9) },
      ])
    }
  })
})

describe('抵掉的那段等于一直拿着', () => {
  it('中间少一期资金费历史：量够不够都算缺', () => {
    const equity = [100, 4].map((volume) => {
      const bars = barsOf(
        Array.from({ length: 5 }, () => [100, 100]),
        DAY,
      ).map((bar, index) => ({ ...bar, volume: index === 2 ? volume : 100 }))
      const { rows, gap } = funded(120, Object.fromEntries(Array.from({ length: 16 }, (_, at) => [at * 8, 0.1])))
      const run = (list: FundingRow[]) =>
        runBacktest(bars, [enter(0), close(1), enter(1), close(2)], { ...settings, funding: { gap, rows: list } })
      expect(net(run(rows)), `量 ${volume}`).toBeCloseTo(-0.6, 9)
      const broken = run(rows.filter(({ time }) => time !== 48 * HOUR))
      expect(broken.funding?.kind).toBe('missing')
      return net(broken)
    })
    expect(equity).toEqual([0, 0])
  })
})

describe('样本内不看后面的行情：随机的行情、成交量和信号', () => {
  it('切分点以后换一套行情，样本内的权益和平仓一样，两段接得上', () => {
    let seed = 7
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
    const SPLIT = 28
    const bar = (index: number) => {
      const [open, last] = [90 + random() * 20, 90 + random() * 20]
      const [high, low] = [Math.max(open, last) + random() * 3, Math.min(open, last) - random() * 3]
      return { time: index * HOUR, open, high, low, close: last, volume: random() * 12 }
    }
    for (let round = 0; round < 300; round++) {
      const bars = Array.from({ length: 40 }, (_, index) => bar(index))
      // 后面那段不光换价和量，有的还整个晚到几十小时。
      const later = round % 3 ? 0 : Math.floor(random() * 40) * HOUR
      const other = bars.map((item, index) => {
        if (index < SPLIT) return item
        const next = bar(index)
        return { ...next, time: next.time + later }
      })
      const intents = bars.flatMap((_, index) => {
        const dice = random()
        if (dice < 0.6) return []
        if (dice < 0.7) return [close(index)]
        const side = random() < 0.8 ? (1 as const) : (-1 as const)
        return [close(index), { ...enter(index, 1 + random() * 5), direction: side }]
      })
      const all: BacktestSettings = {
        ...settings,
        initialCapital: 200 + random() * 2000,
        commissionPercent: 0.05,
        slippageTicks: 1,
        funding: funded(120, { 8: 0.1, 16: -0.2, 24: 0.3, 32: 0.4 }),
      }
      const [one, two] = [bars, other].map((data) => {
        const { whole, inSample } = runSplit(data, upTo(intents), all, SPLIT)
        expect(whole.equity[SPLIT - 1]).toBeCloseTo(inSample.equity[SPLIT - 1]!, 6)
        // 逐笔盈亏加起来就是权益的变化；资金费逐期加起来就是有它和没它的差（数量写死、没亏光时）。
        const end = whole.equity.at(-1)! - all.initialCapital
        expect(whole.trades.reduce((sum, trade) => sum + trade.pnl, 0)).toBeCloseTo(end, 6)
        const { funding: _funding, ...free } = all
        const plain = runBacktest(data, intents, free)
        if (whole.funding?.kind === 'ok' && whole.ruined === undefined && plain.ruined === undefined)
          expect(whole.funding.charges.reduce((sum, charge) => sum + charge.amount, 0)).toBeCloseTo(
            end - (plain.equity.at(-1)! - all.initialCapital),
            6,
          )
        return {
          equity: inSample.equity.slice(0, SPLIT),
          closed: inSample.trades
            .filter((trade) => !trade.open && trade.exitBar! < SPLIT)
            .map(({ exitBar, pnl }) => [exitBar, pnl.toFixed(6)]),
        }
      })
      expect(one, `第 ${round} 组`).toEqual(two)
    }
  })
})

describe('月线', () => {
  it('28 天的二月不改三月什么时候结束：三月的资金费算在三月', () => {
    const bars = barsOf([
      [100, 100],
      [100, 100],
      [100, 50.05],
      [120, 120],
    ]).map((bar, month) => ({ ...bar, time: Date.UTC(2025, month, 1) }))
    const rows = Array.from({ length: 400 }, (_, at) => {
      const time = Date.UTC(2025, 0, 1) + at * 8 * HOUR
      return { time, rate: time === Date.UTC(2025, 2, 30) ? 0.1 : 0 }
    })
    const funding = { rows, gap: GAP }
    const result = runBacktest(bars, [enter(0)], { ...settings, initialCapital: 100, qtyValue: 2, funding })
    expect(result.ruined?.bar).toBe(2)
    expect(result.equity.at(-1)).toBe(0)
  })
})

describe('每根到什么时候为止', () => {
  const at = (...dates: string[]) => dates.map((date) => ({ time: Date.parse(`${date}Z`) }))
  const ends = (bars: { time: number }[]) => barEnds(bars).map((time) => new Date(time).toISOString().slice(0, 16))

  it('4 周线不是月线；月线按日历，UTC 和北京时间都认', () => {
    expect(ends(at('2025-05-12T00:00', '2025-06-09T00:00')).at(-1)).toBe('2025-07-07T00:00')
    expect(ends(at('2025-01-01T00:00', '2025-02-01T00:00')).at(-1)).toBe('2025-03-01T00:00')
    expect(ends(at('2025-01-31T16:00', '2025-02-28T16:00')).at(-1)).toBe('2025-03-31T16:00')
  })

  it('每种日内周期，在哪根截断，末根都到该到的地方', () => {
    const start = Date.parse('2026-12-15T00:00Z')
    const day = 86_400_000
    const steps = [...Array.from({ length: 23 }, (_, at) => (at + 1) * 60), 7, 25, 45, 50, 90, 100, 721]
    for (const minutes of steps) {
      const bars: { time: number; end: number }[] = []
      for (let from = start; from < start + 3 * day; from += day)
        for (let time = from; time < from + day; time += minutes * 60_000)
          bars.push({ time, end: Math.min(time + minutes * 60_000, from + day) })
      for (let first = 0; first < Math.min(bars.length, 4); first++)
        for (let count = 3; first + count <= bars.length; count++) {
          const part = bars.slice(first, first + count)
          expect([minutes, first, count, barEnds(part).at(-1)]).toEqual([minutes, first, count, part.at(-1)!.end])
        }
    }
    // 交易所的 12 小时线从北京时间零点起算，跨 UTC 日末不截。
    expect(ends(at('2025-01-01T04:00', '2025-01-01T16:00')).at(-1)).toBe('2025-01-02T04:00')
  })

  it('9 小时线每天末根短一截，断档不拖长前一根', () => {
    expect(
      ends(at('2025-01-01T00:00', '2025-01-01T09:00', '2025-01-01T18:00', '2025-01-02T00:00', '2025-01-03T00:00')),
    ).toEqual(['2025-01-01T09:00', '2025-01-01T18:00', '2025-01-02T00:00', '2025-01-02T09:00', '2025-01-03T09:00'])
  })
})

describe('结算规则', () => {
  const bars = Array.from({ length: 48 }, (_, index) => ({ time: index * HOUR, open: 100 + index }))
  const rows: FundingRow[] = [0, 8, 16, 24, 32, 40, 48].map((hour) => ({ time: hour * HOUR, rate: 0.01 }))
  const run = (fills: [hour: number, qty: number, trade?: number][], history = rows) => {
    const meter = fundingMeter(bars, { rows: history, gap: GAP })
    for (const [hour, qty, trade = 0] of fills) {
      meter.settle(hour * HOUR)
      meter.fill(trade, qty, hour * HOUR)
    }
    meter.settle(48 * HOUR - 1)
    return meter.finish(48 * HOUR)
  }

  it('多头付、空头收；结算那一刻才进场的不付，才平仓的照付', () => {
    expect(
      run([
        [8, 2],
        [24, -2],
        [25, -1, 1],
        [33, 1, 1],
      ]),
    ).toEqual({
      kind: 'ok',
      charges: [
        { bar: 16, trade: 0, amount: expect.closeTo(-2 * 116 * 0.0001) },
        { bar: 24, trade: 0, amount: expect.closeTo(-2 * 124 * 0.0001) },
        { bar: 32, trade: 1, amount: expect.closeTo(132 * 0.0001) },
      ],
    })
  })

  it('历史从持仓中途才开始、中间漏一期、末尾没到：都算缺，不当 0', () => {
    const held: [number, number][] = [[1, 1]]
    expect(run(held, rows.slice(2))).toEqual({ kind: 'missing', from: 16 * HOUR, need: HOUR })
    expect(
      run(
        held,
        rows.filter((_, at) => at !== 2),
      ).kind,
    ).toBe('missing')
    expect(run(held, rows.slice(0, 5)).kind).toBe('missing')
    expect(run(held, [])).toEqual({ kind: 'missing', from: null, need: HOUR })
  })

  it('没盖住的那段空着仓就不算缺', () => {
    expect(
      run(
        [
          [17, 1],
          [26, -1],
        ],
        rows.slice(2, 5),
      ),
    ).toMatchObject({ kind: 'ok', charges: [{ bar: 24 }] })
    expect(run([], [])).toEqual({ kind: 'ok', charges: [] })
  })
})
