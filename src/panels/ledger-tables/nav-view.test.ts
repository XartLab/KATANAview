// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec, fifoRounds, type Trade } from '@katanaview/ledger'
import {
  benchmarkSymbol,
  dayCloses,
  fitColumns,
  navCurve,
  navEvents,
  navSeries,
  navSettled,
  navWithLast,
  orderBatches,
  roundRows,
  roundsModel,
  settleKey,
  tradingDayOf,
  navWindow,
} from './nav-view'

const DAY = 86_400_000
const SPOT = {
  kind: 'spot' as const,
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  allowShort: false,
}

const trade = (id: string, side: 'buy' | 'sell', qty: string, price: string, time: number, orderId: string | null) =>
  ({
    id,
    kind: 'fill',
    side,
    qty,
    price,
    time,
    seq: time,
    orderId,
    fees: [{ kind: 'commission', amount: '0.1', currency: 'USDT' }],
  }) as unknown as Trade

describe('日 K → 交易日收盘', () => {
  it('A 股按上海时区写交易日，北京时间 15:05 定版（收盘 15:00 留 5 分钟落定，#2728）；带高低价与这根的起止', () => {
    // 2026-01-05 00:00 上海 = 2026-01-04 16:00 UTC
    const bar = { time: Date.UTC(2026, 0, 4, 16), open: 1, high: 11, low: 9.5, close: 10.5, volume: 1 }
    expect(dayCloses([bar], '600000.XSHG')).toEqual([
      {
        day: '2026-01-05',
        settleAt: Date.UTC(2026, 0, 5, 7, 5),
        close: '10.5',
        open: bar.time,
        end: bar.time + DAY,
        high: '11',
        low: '9.5',
      },
    ])
    expect(tradingDayOf(Date.UTC(2026, 0, 4, 17), '600000.XSHG')).toBe('2026-01-05')
  })

  it('没有交易规则的（加密货币）按 UTC 日，这根日 K 结束才收盘；收盘价不正的丢掉', () => {
    const t = Date.UTC(2026, 10, 24)
    expect(
      dayCloses(
        [
          { time: t, open: 1, high: 1, low: 1, close: 97000.5, volume: 1 },
          { time: t + DAY, open: 1, high: 1, low: 1, close: 0, volume: 1 },
        ],
        'SIM1USDT-PERP.SIM',
      ),
    ).toEqual([{ day: '2026-11-24', settleAt: t + DAY, close: '97000.5', open: t, end: t + DAY, high: '1', low: '1' }])
  })

  it('收盘边界的记号只在跨过收盘时变', () => {
    const before = Date.UTC(2026, 0, 5, 7, 4)
    const after = Date.UTC(2026, 0, 5, 7, 5)
    expect(settleKey(before, '600000.XSHG')).not.toBe(settleKey(after, '600000.XSHG'))
    expect(settleKey(after, '600000.XSHG')).toBe(settleKey(Date.UTC(2026, 0, 5, 15), '600000.XSHG'))
    expect(settleKey(Date.UTC(2026, 0, 5, 1), 'X.SIM')).toBe(settleKey(Date.UTC(2026, 0, 5, 23), 'X.SIM'))
  })
})

describe('基准的选法', () => {
  it('自动：A 股对沪深 300，别的对 BTC（#2728）；本品种持有是自己；不对比是 null', () => {
    expect(benchmarkSymbol('auto', '600000.XSHG')).toBe('000300.XSHG')
    expect(benchmarkSymbol('auto', 'SIM1USDT-PERP.SIM')).toBe('BTCUSDT.BINANCE')
    expect(benchmarkSymbol('self', 'SIM1USDT-PERP.SIM')).toBe('SIM1USDT-PERP.SIM')
    expect(benchmarkSymbol('000905.XSHG', 'SIM1USDT-PERP.SIM')).toBe('000905.XSHG')
    expect(benchmarkSymbol('none', '600000.XSHG')).toBeNull()
  })
})

describe('回合按委托合批', () => {
  it('同一张委托连着的几笔成交合成一批（均价、费用相加），平仓吃出一个回合而不是几十个', () => {
    const trades = [
      trade('a1', 'buy', '1', '100', 1, 'o1'),
      trade('a2', 'buy', '2', '103', 2, 'o1'),
      trade('b1', 'buy', '1', '110', 3, null),
      trade('c1', 'sell', '1.5', '120', 4, 'o2'),
      trade('c2', 'sell', '1.5', '121', 5, 'o2'),
    ]
    const batches = orderBatches(trades, 'spot')
    expect(batches.map((fill) => [fill.id, fill.qty, fill.price, fill.fees.length])).toEqual([
      ['a1', '3', '102', 2],
      ['b1', '1', '110', 1],
      ['c1', '3', '120.5', 2],
    ])
    const { rounds } = fifoRounds(batches, SPOT, 'X', String)
    expect(rounds.map((round) => [round.openId, round.qty.toFixed(), round.lotLeft.toFixed()])).toEqual([
      ['a1', '3', '0'],
    ])
    // 没合批时是两段平仓各吃一段
    expect(
      fifoRounds(
        orderBatches(
          trades.map((item) => ({ ...item, orderId: null })),
          'spot',
        ),
        SPOT,
        'X',
        String,
      ).rounds,
    ).toHaveLength(3)
  })
})

describe('回合按委托合批：币本位用调和均价', () => {
  const INVERSE = {
    kind: 'inverse' as const,
    base: 'BTC',
    quote: 'USD',
    tickSize: '0.5',
    contractSize: '100',
    allowShort: true,
  }
  it('合批前后的毛盈亏相等（币本位的盈亏随 1 / 价格走，算术均价会算错）', () => {
    const trades = [
      trade('a1', 'buy', '1', '50000', 1, 'o1'),
      trade('a2', 'buy', '3', '40000', 2, 'o1'),
      trade('c1', 'sell', '4', '60000', 3, 'o2'),
    ].map((item) => ({ ...item, fees: [] }) as Trade)
    const gross = (fills: ReturnType<typeof orderBatches>) =>
      fifoRounds(fills, INVERSE, 'X', String).rounds.reduce((sum, round) => sum.plus(round.gross), dec('0'))
    const merged = gross(orderBatches(trades, 'inverse'))
    const exact = gross(
      orderBatches(
        trades.map((item) => ({ ...item, orderId: null }) as Trade),
        'inverse',
      ),
    )
    expect(merged.minus(exact).abs().lt('1e-15')).toBe(true)
    // 算术均价（当成线性合批）对不上
    const wrong = gross(orderBatches(trades, 'linear'))
    expect(wrong.minus(exact).abs().gt('1e-6')).toBe(true)
  })
})

describe('回合表的行', () => {
  const { rounds } = fifoRounds(
    orderBatches(
      [
        trade('a', 'buy', '2', '100', 1, null),
        trade('b', 'sell', '1', '90', DAY, null),
        trade('c', 'sell', '1', '130', 2 * DAY, null),
      ],
      'spot',
    ),
    SPOT,
    'X',
    (time) => new Date(time).toISOString().slice(0, 10),
  )

  it('只排回合这一层，展开的批次与平仓两行跟在自己下面', () => {
    const rows = roundRows(rounds, { id: 'rdNet', desc: true }, new Set([rounds[0].id]))
    expect(rows.map((row) => [row.kind, row.round.closeId])).toEqual([
      ['round', 'c'],
      ['round', 'b'],
      ['open', 'b'],
      ['close', 'b'],
    ])
    expect(roundRows(rounds, { id: 'rdNet', desc: false }, new Set()).map((row) => row.round.closeId)).toEqual([
      'b',
      'c',
    ])
  })
})

describe('净值曲线', () => {
  it('起点是初始资金，基准按初始资金折算到同一根轴；当日未收盘的估算点单列，不进实线', () => {
    const t = Date.UTC(2026, 10, 24)
    const closes = [
      { day: '2026-11-23', settleAt: t, close: '100' },
      { day: '2026-11-24', settleAt: t + DAY, close: '110' },
    ]
    const series = navSeries({
      instruments: [
        {
          instrument: 'X.SIM',
          spec: SPOT,
          fills: [{ id: 'b', kind: 'fill', side: 'buy', qty: '10', price: '100', time: t + 1000, seq: 1, fees: [] }],
          closes,
          last: '120',
        },
      ],
      currency: 'USDT',
      cash: '1000',
      start: t + 500,
      asOf: t + DAY + 3_600_000,
      benchmark: closes,
      day: tradingDayOf(t + DAY + 3_600_000, 'X.SIM'),
      yearDays: 365,
    })
    const curve = navCurve(series, {
      cash: '1000',
      start: t + 500,
      currency: 'USDT',
      when: String,
      startTitle: 'start',
    })
    expect(curve.points.map((point) => point.equity)).toEqual([1000, 1100])
    expect(curve.benchmark).toEqual([1000, 1100])
    expect(curve.provisional).toMatchObject({ time: t + DAY + 3_600_000, nav: 1200 })
    expect(dec(series.summary.excess!.toString()).toFixed()).toBe('0')
  })
})

describe('回合表按宽度收列', () => {
  const specs = [
    { id: 'a', width: 100 },
    { id: 'b', width: 100 },
    { id: 'c', width: 100 },
    { id: 'd', width: 100 },
  ]
  it('从前往后放，放不下的整列收起，至少留前三列', () => {
    expect(fitColumns(specs, 350).shown.map((spec) => spec.id)).toEqual(['a', 'b', 'c'])
    expect(fitColumns(specs, 350).hidden.map((spec) => spec.id)).toEqual(['d'])
    expect(fitColumns(specs, 400).hidden).toEqual([])
    expect(fitColumns(specs, 120).shown.map((spec) => spec.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('净值图的标注轨与回合内最大浮亏', () => {
  it('点中的回合框出持仓区间；最大回撤画峰到谷、回到峰值再接一段；冲正过的定版日一个点', () => {
    const t = Date.UTC(2026, 10, 24)
    const closes = [
      { day: '2026-11-23', settleAt: t, close: '100' },
      { day: '2026-11-24', settleAt: t + DAY, close: '80' },
      { day: '2026-11-25', settleAt: t + 2 * DAY, close: '130' },
    ]
    const series = navSeries({
      instruments: [
        {
          instrument: 'X.SIM',
          spec: SPOT,
          fills: [
            { id: 'b', kind: 'fill', side: 'buy', qty: '10', price: '100', time: t - 1000, seq: 1, fees: [] },
            // 11-24 收盘后才补记的 11-24 的一笔
            {
              id: 'late',
              kind: 'fill',
              side: 'sell',
              qty: '1',
              price: '90',
              time: t + 1000,
              seq: 2,
              fees: [],
              recordedAt: t + DAY + 60_000,
            },
          ],
          closes,
          last: null,
        },
      ],
      currency: 'USDT',
      cash: '1000',
      start: t - 2000,
      asOf: t + 2 * DAY + 1,
      benchmark: null,
      day: '2026-11-25',
      yearDays: 365,
    })
    const rounds = roundsModel([
      {
        instrument: 'X.SIM',
        spec: SPOT,
        fills: [
          { id: 'b', kind: 'fill', side: 'buy', qty: '10', price: '100', time: t - 1000, seq: 1, fees: [] },
          { id: 's', kind: 'fill', side: 'sell', qty: '10', price: '120', time: t + 2 * DAY - 1, seq: 2, fees: [] },
        ],
        dayOf: (time) => new Date(time).toISOString().slice(0, 10),
        bars: dayCloses(
          [
            { time: t - DAY, open: 1, high: 101, low: 99, close: 100, volume: 1 },
            { time: t, open: 1, high: 100, low: 75, close: 80, volume: 1 },
          ],
          'X.SIM',
        ),
      },
    ])
    const round = rounds.rounds[0]
    // 日 K 的低价 75：(75 − 100) × 10 = −250，按 K 线估、偏宽
    expect(rounds.excursions.get(round.id)?.mae.toFixed()).toBe('-250')
    expect(rounds.excursions.get(round.id)?.approximate).toBe(true)
    const events = navEvents(series, {
      start: t - 2000,
      selected: round,
      holdText: () => 'hold',
      drawdownText: 'dd',
      recoverText: 'back',
      correctionText: (point) => `fix ${point.day}`,
    })
    expect(events.map((event) => [event.track, event.time, event.end ?? null, event.label])).toEqual([
      ['hold', t - 1000, t + 2 * DAY - 1, 'hold'],
      ['drawdown', t - 2000, t + DAY, 'dd'],
      ['drawdown', t + DAY, t + 2 * DAY, 'back'],
      ['correction', t + DAY, null, 'fix 2026-11-24'],
    ])
  })

  it('最大浮亏排序：没有行情的排在最后（正序、倒序都是）', () => {
    const base = fifoRounds(
      [
        { id: 'b', kind: 'fill', side: 'buy', qty: '3', price: '10', time: 1, seq: 1, fees: [] },
        { id: 's1', kind: 'fill', side: 'sell', qty: '1', price: '10', time: 2, seq: 2, fees: [] },
        { id: 's2', kind: 'fill', side: 'sell', qty: '1', price: '10', time: 3, seq: 3, fees: [] },
        { id: 's3', kind: 'fill', side: 'sell', qty: '1', price: '10', time: 4, seq: 4, fees: [] },
      ],
      SPOT,
      'X.SIM',
      String,
    ).rounds
    const hit = (mae: string) => ({ mae: dec(mae), maeRatio: null, price: dec('1'), time: 0, approximate: true })
    const excursions = new Map([
      [base[0].id, hit('-5')],
      [base[2].id, hit('-1')],
    ])
    const order = (desc: boolean) =>
      roundRows(base, { id: 'rdMae', desc }, new Set(), excursions).map((row) => row.round.closeId)
    expect(order(false)).toEqual(['s1', 's3', 's2'])
    expect(order(true)).toEqual(['s3', 's1', 's2'])
  })
})

describe('净值分两步算', () => {
  it('先算定版、再补估算点，跟一次算整条一样', () => {
    const t = Date.UTC(2026, 10, 24)
    const closes = [
      { day: '2026-11-23', settleAt: t, close: '100' },
      { day: '2026-11-24', settleAt: t + DAY, close: '90' },
    ]
    const input = {
      instruments: [
        {
          instrument: 'X.SIM',
          spec: SPOT,
          fills: [
            {
              id: 'b',
              kind: 'fill' as const,
              side: 'buy' as const,
              qty: '10',
              price: '100',
              time: t - 1,
              seq: 1,
              fees: [],
            },
          ],
          closes,
          last: '130',
        },
      ],
      currency: 'USDT',
      cash: '1000',
      start: t - 10,
      asOf: t + DAY + 3_600_000,
      benchmark: closes,
      day: '2026-11-25',
      yearDays: 365,
    }
    const whole = navSeries(input)
    const split = navWithLast(navSettled(input), input)
    expect(split.points.map((point) => [point.day, point.settled, point.nav?.toFixed(), point.drawdownRatio])).toEqual(
      whole.points.map((point) => [point.day, point.settled, point.nav?.toFixed(), point.drawdownRatio]),
    )
    expect(split.points.at(-1)).toMatchObject({ settled: false })
    expect(split.points.at(-1)!.nav!.toFixed()).toBe('1300')
  })
})

describe('图上选的一段换到现在的点数', () => {
  it('没选或拉满是全部，来了新的定版日也还是全部', () => {
    expect(navWindow(null, 5)).toEqual({ window: [0, 5], whole: true })
    expect(navWindow({ window: [0, 5], total: 5 }, 6)).toEqual({ window: [0, 6], whole: true })
  })
  it('右端贴着最新点的跟着走，宽度不变；没贴着的停在原来的日子', () => {
    expect(navWindow({ window: [2, 5], total: 5 }, 6)).toEqual({ window: [3, 6], whole: false })
    expect(navWindow({ window: [1, 4], total: 5 }, 6)).toEqual({ window: [1, 4], whole: false })
  })
})
