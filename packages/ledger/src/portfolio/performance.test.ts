// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { AccountSnapshot, Cashflow, CashflowKind, SnapshotReason } from '../types.ts'
import { accountPerformance, PERFORMANCE_GAP_MS } from './performance.ts'

const DAY = 86_400_000
const HOUR = 3_600_000
const T0 = Date.UTC(2026, 0, 1)

const snapshot = (
  time: number,
  equity: string,
  reason: SnapshotReason = 'day_roll',
  currency = 'USD',
): AccountSnapshot => ({
  id: `s${time}`,
  accountId: 'a1',
  time,
  equity,
  wallet: null,
  unrealized: null,
  currency,
  source: 'exchange',
  reason,
  batchId: 'b1',
  origin: 'adapter:test',
  rev: 0,
  deletedAt: null,
})

const cashflow = (time: number, amount: string, kind: CashflowKind = 'deposit', currency = 'USD'): Cashflow => ({
  id: `c${time}`,
  accountId: 'a1',
  time,
  kind,
  currency,
  amount,
  instrument: null,
  note: '',
  batchId: 'b1',
  origin: 'ui',
  rev: 0,
  deletedAt: null,
})

// 夹具：三个日切点，中间那天中午入金 500（台账记出入金时立刻写一条快照，值是入账后的净值）。
//   第 0 天 00:00  1000
//   第 1 天 00:00  1100          第一段 1100 / 1000 − 1 = 10%
//   第 1 天 12:00  1650（入金 500 之后）  第二段 (1650 − 500) / 1100 − 1 = 1150 / 1100 − 1 ≈ 4.545%（入金前涨了 50）
//   第 2 天 00:00  1815          第三段 1815 / 1650 − 1 = 10%
// TWR = 1.1 × (1150 / 1100) × 1.1 − 1 = 1.21 × 1150 / 1100 − 1 = 1391.5 / 1100 − 1 = 1.265 − 1 = 26.5%。
// 不扣出入金的简单收益是 1815 / 1000 − 1 = 81.5%，差在那 500 是存进来的钱，不是赚的。
const withDeposit = {
  snapshots: [
    snapshot(T0, '1000'),
    snapshot(T0 + DAY, '1100'),
    snapshot(T0 + DAY + 12 * HOUR, '1650', 'cashflow'),
    snapshot(T0 + 2 * DAY, '1815'),
  ],
  cashflows: [cashflow(T0 + DAY + 12 * HOUR, '500')],
}

describe('收益表现：时间加权收益（照 Wealthfolio 的 TWR，扣出入金）', () => {
  it('一段日切快照中间带一次入金：TWR 与手算的 26.5% 一致，和不扣出入金的 81.5% 不同', () => {
    const result = accountPerformance(withDeposit)
    expect(result.twr).toBe('0.265')
    expect(result.twr).not.toBe('0.815')
    expect(result.reasons).toEqual([])
    expect(result.noCashflows).toBe(false)
    // 逐点的累计 TWR：0、10%、1.1 × 1150 / 1100 − 1 = 15%、26.5%
    expect(result.points.map((point) => [point.equity, point.twr])).toEqual([
      ['1000', '0'],
      ['1100', '0.1'],
      ['1650', '0.15'],
      ['1815', '0.265'],
    ])
  })

  it('出入金只扣 deposit、withdraw：资金费、利息照样算收益；出金按负数扣', () => {
    const funding = accountPerformance({
      ...withDeposit,
      cashflows: [cashflow(T0 + DAY + 12 * HOUR, '500', 'funding')],
    })
    // 资金费不扣：第二段 1650 / 1100 − 1 = 50%，TWR = 1.1 × 1.5 × 1.1 − 1 = 81.5%（这时就等于不扣出入金）
    expect(funding.twr).toBe('0.815')
    expect(funding.noCashflows).toBe(true)
    // 出金 100：1000 → 第 1 天 1210（出金后 1110）→ 第 2 天 1221；(1110 + 100) / 1000 − 1 = 21%，1221 / 1110 − 1 = 10%
    const out = accountPerformance({
      snapshots: [snapshot(T0, '1000'), snapshot(T0 + DAY, '1110', 'cashflow'), snapshot(T0 + 2 * DAY, '1221')],
      cashflows: [cashflow(T0 + DAY, '-100', 'withdraw')],
    })
    expect(out.twr).toBe('0.331')
  })

  it('台账里一笔出入金都没有：带上标记（收益可能含出入金）', () => {
    const result = accountPerformance({ snapshots: withDeposit.snapshots, cashflows: [] })
    expect(result.noCashflows).toBe(true)
    expect(result.twr).toBe('0.815')
  })

  it('区间不满 1 年：年化是 null，原因 underOneYear；满 365 天按自然日折算', () => {
    const short = accountPerformance(withDeposit)
    expect([short.annualized, short.annualizedReason]).toEqual([null, 'underOneYear'])
    // 两年翻一倍：(1 + 1)^(365 / 730) − 1 = √2 − 1
    const long = accountPerformance({
      snapshots: [snapshot(T0, '100'), snapshot(T0 + 730 * DAY, '200')],
      cashflows: [],
    })
    expect(long.annualizedReason).toBeNull()
    expect(Number(long.annualized)).toBeCloseTo(Math.SQRT2 - 1, 10)
  })

  it('中间缺 3 天：缺口列出来，曲线不插值（只有真有快照的点），缺口两边照样连乘', () => {
    const result = accountPerformance({
      snapshots: [
        snapshot(T0, '100'),
        snapshot(T0 + DAY, '110'),
        snapshot(T0 + 5 * DAY, '121'),
        snapshot(T0 + 6 * DAY, '133.1'),
      ],
      cashflows: [],
    })
    expect(result.gaps).toEqual([{ from: T0 + DAY, to: T0 + 5 * DAY }])
    expect(result.points.map((point) => point.time)).toEqual([T0, T0 + DAY, T0 + 5 * DAY, T0 + 6 * DAY])
    expect(result.twr).toBe('0.331')
    // 相隔正好 36 小时不算缺口，再多 1 毫秒算
    const edge = accountPerformance({
      snapshots: [
        snapshot(T0, '1'),
        snapshot(T0 + PERFORMANCE_GAP_MS, '1'),
        snapshot(T0 + 2 * PERFORMANCE_GAP_MS + 1, '1'),
      ],
      cashflows: [],
    })
    expect(edge.gaps).toEqual([{ from: T0 + PERFORMANCE_GAP_MS, to: T0 + 2 * PERFORMANCE_GAP_MS + 1 }])
  })

  it('最大回撤按累计 TWR 的净值曲线算：100 → 120 → 90 → 110，从 120 回落到 90 是 25%', () => {
    const result = accountPerformance({
      snapshots: [
        snapshot(T0, '100'),
        snapshot(T0 + DAY, '120'),
        snapshot(T0 + 2 * DAY, '90'),
        snapshot(T0 + 3 * DAY, '110'),
      ],
      cashflows: [],
    })
    expect(result.maxDrawdown).toBe('0.25')
  })

  it('区间只取 [from, to] 里的快照；不到两个点、计价币不对的出入金、链开始以后的非正数净值：TWR 不给，写原因', () => {
    const inRange = accountPerformance({ ...withDeposit, from: T0 + DAY, to: T0 + 2 * DAY })
    // 从 1100 起：1150 / 1100 × 1.1 − 1 = 15%
    expect(inRange.twr).toBe('0.15')
    expect(accountPerformance({ snapshots: [snapshot(T0, '1')], cashflows: [] })).toMatchObject({
      twr: null,
      reasons: ['tooFewPoints'],
      annualizedReason: 'noReturn',
    })
    const usdt = accountPerformance({
      ...withDeposit,
      cashflows: [cashflow(T0 + DAY + 12 * HOUR, '500', 'deposit', 'USDT')],
    })
    expect([usdt.twr, usdt.reasons]).toEqual([null, ['flowCurrency']])
    const wiped = accountPerformance({
      snapshots: [snapshot(T0, '100'), snapshot(T0 + DAY, '0'), snapshot(T0 + 2 * DAY, '50')],
      cashflows: [],
    })
    expect([wiped.twr, wiped.reasons, wiped.maxDrawdown]).toEqual([null, ['nonPositiveValue'], null])
  })

  it('开头几个点净值不是正数（还没入金）时链还没开始，跳过，从第一个正数起算；删掉的快照不算', () => {
    const result = accountPerformance({
      snapshots: [
        snapshot(T0, '0'),
        snapshot(T0 + DAY, '1000', 'cashflow'),
        snapshot(T0 + 2 * DAY, '1100'),
        { ...snapshot(T0 + 3 * DAY, '9999'), deletedAt: 1 },
      ],
      cashflows: [cashflow(T0 + DAY, '1000')],
    })
    expect([result.twr, result.reasons]).toEqual(['0.1', []])
    expect(result.points).toHaveLength(3)
  })
})
