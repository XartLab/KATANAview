// SPDX-License-Identifier: AGPL-3.0-only
import type { Ledger, ReconcileDiff, ReconcileRun } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { checkNeedsLook, checkRows, checkVerdict, checkRange } from './fill-check'
import { formatMonthDayMinute, formatTime, formatDate } from '../../time/format'

const AT = Date.UTC(2026, 11, 26, 12)
const run = (patch: Partial<ReconcileRun>): ReconcileRun =>
  ({
    accountId: 'a1',
    from: AT - 3_600_000,
    to: AT,
    layer: 'trades',
    status: 'ok',
    counts: { ours: 3, theirs: 3, matched: 3 },
    diffs: [],
    at: AT,
    ...patch,
  }) as ReconcileRun
const trade = {
  instrument: 'BTCUSDT-PERP.OKX',
  side: 'buy' as const,
  qty: '0.03',
  price: '59000.05',
  time: AT - 1000,
  orderId: 'O-1',
}
const missing: ReconcileDiff = {
  kind: 'missing',
  ourId: null,
  theirId: 'BTCUSDT-PERP.OKX:T-1',
  field: null,
  ours: null,
  theirs: '0.03',
  trade,
  reason: {
    id: 'ledger.import.batchRejected',
    message: '{list}{more}（整批没有写入）',
    values: {
      list: {
        id: 'ledger.trade.tickSize',
        message: '{where}：price {price} 不是最小价位 {tickSize} 的整数倍',
        values: { where: '第 1 笔', price: '59000.05', tickSize: '0.1' },
      },
      more: '',
    },
  },
}
const fee: ReconcileDiff = {
  ...missing,
  kind: 'fee',
  ourId: 't1',
  field: 'fee',
  ours: '0.1',
  theirs: '0.25',
  currency: { ours: 'USDT', theirs: 'USDT' },
  reason: undefined,
}
const order = { id: 'o1', accountId: 'a1', instrument: trade.instrument, exchangeOrderId: 'O-1' }
const ours = { id: 't1', accountId: 'a1', instrument: trade.instrument, orderId: 'o9' }
const ledger = {
  queryAll: ({ kind }: { kind: string }) => (kind === 'orders' ? [order] : [ours]),
} as unknown as Ledger

describe('一行结论', () => {
  it('同一分钟内的核对窗口精确到毫秒，能区分两张子单的回报', () => {
    const from = AT + 1500,
      to = AT + 3000
    const range = checkRange(run({ from, to }))
    expect(range).toContain(formatDate(from))
    expect(range).toContain(formatTime(from, true))
    expect(range).toContain(formatTime(to, true))
    expect(checkRange(run({}))).toContain(formatMonthDayMinute(AT - 3600000))
  })
  it('一致时安静，写笔数和补上的', () => {
    expect(checkVerdict(run({ added: 2 }))).toBe('3 笔成交和手续费与交易所一致 · 补上 2 笔')
    expect(checkNeedsLook(run({}))).toBe(false)
  })

  it('没核全的写原因，任何一种都不说一致', () => {
    const kinds = ['truncated', 'window', 'no_spec', 'no_fee', 'unreadable', 'hedge'] as const
    for (const kind of kinds) {
      const text = checkVerdict(run({ status: 'incomplete', gaps: [{ kind, count: 2, instruments: ['X-PERP.OKX'] }] }))
      expect(text).toContain('没核全：')
      expect(text).not.toContain('一致')
    }
  })

  it('成交还在后面读：写没核全、差几笔或从哪一刻起', () => {
    const gap = (count: number) => run({ status: 'incomplete', gaps: [{ kind: 'unread', count, from: AT }] })
    expect(checkVerdict(gap(2))).toContain('没核全：2 笔成交还没读回来')
    expect(checkVerdict(gap(0))).toContain(`没核全：${formatMonthDayMinute(AT)} 以后的成交还在读`)
  })

  it('以后也核不了的那段写明几号到几号和原因', () => {
    const [from, to] = [Date.UTC(2026, 11, 9, 12), Date.UTC(2026, 11, 23, 12)]
    const span = `没核全：${formatMonthDayMinute(from)} 到 ${formatMonthDayMinute(to)} 没核，`
    const text = (kind: 'window' | 'truncated') =>
      checkVerdict(run({ status: 'incomplete', gaps: [{ kind, count: 0, from, to }] }))
    expect(text('window')).toBe(`${span}交易所接口只给近 3 天的成交`)
    expect(text('truncated')).toBe(`${span}第一次连上时成交太多，没读完`)
  })

  it('有差异又没核全，两件都写', () => {
    const text = checkVerdict(run({ status: 'incomplete', diffs: [fee], gaps: [{ kind: 'no_fee', count: 1 }] }))
    expect(text).toBe('3 笔成交，1 处和交易所对不上 · 没核全：1 笔交易所没给手续费')
  })
})

describe('差异的每一行', () => {
  const rows = (diffs: ReconcileDiff[]) => checkRows(run({ diffs }), ledger, () => ({ price: 1, qty: 2 }))

  it('漏的成交：台账没有、差多少、为什么没收下，按交易所委托号找到原委托', () => {
    expect(rows([missing])[0]).toMatchObject({
      ours: '没有',
      theirs: '买入 0.03 @ 59,000.05',
      gap: '漏记 0.03',
      orderId: 'o1',
      reason: '价格 59000.05 不是最小价位 0.1 的整数倍',
    })
  })

  it('同号只跳同账户、同品种的唯一委托，遇到重号或相互矛盾的成交不猜测', () => {
    const wrong = { ...order, id: 'other', instrument: 'ETHUSDT-PERP.OKX' }
    const check = (orders: (typeof order)[], trades: (typeof ours)[]) =>
      checkRows(
        run({ diffs: [missing, fee] }),
        {
          queryAll: ({ kind }: { kind: string }) => (kind === 'orders' ? orders : trades),
        } as unknown as Ledger,
        () => ({ price: 1, qty: 2 }),
      ).map((row) => row.orderId)
    expect(check([wrong, order], [ours])).toEqual(['o1', 'o9'])
    expect(check([order, { ...order, id: 'o2' }], [{ ...ours, instrument: wrong.instrument }])).toEqual([null, null])
    expect(check([{ ...order, accountId: 'a2' }], [{ ...ours, accountId: 'a2' }])).toEqual([null, null])
    expect(check([order], [])).toEqual(['o1', null])
  })

  it('错费：两边各多少、少记还是多记；台账没记的写没有', () => {
    expect(rows([fee])[0]).toMatchObject({
      ours: '0.1 USDT',
      theirs: '0.25 USDT',
      gap: '少记 0.15 USDT',
      orderId: 'o9',
    })
    expect(rows([{ ...fee, ours: '0.3' }])[0]!.gap).toBe('多记 0.05 USDT')
    expect(rows([{ ...fee, ours: null, currency: { ours: null, theirs: 'USDT' } }])[0]).toMatchObject({
      ours: '没有',
      gap: '少记 0.25 USDT',
    })
  })
})
