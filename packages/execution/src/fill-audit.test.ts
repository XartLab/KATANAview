// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { auditFills, type AuditContext, type FillAudit } from './fill-audit.ts'
import type { ReportedFill } from './venue-reports.ts'

const AT = 1_800_000_000_000
const fill = (patch: Partial<ReportedFill> = {}): ReportedFill => ({
  execId: 'T-1',
  exchangeOrderId: 'O-1',
  instrument: 'BTCUSDT-PERP.OKX',
  side: 'buy',
  qty: '0.04',
  price: '59000',
  time: AT - 1000,
  fee: { amount: '-0.1', currency: 'USDT' },
  liquidity: 'taker',
  ...patch,
})
const trade = (patch: Partial<Trade> = {}) =>
  ({
    id: 't1',
    execId: 'T-1',
    instrument: 'BTCUSDT-PERP.OKX',
    side: 'buy',
    qty: '0.04',
    price: '59000',
    time: AT - 1000,
    fees: [{ kind: 'commission', amount: '0.1', currency: 'USDT' }],
    ...patch,
  }) as Trade
const audit = (patch: Partial<FillAudit> = {}): FillAudit => ({
  from: AT - 5000,
  to: AT,
  mark: AT - 100,
  endpoint: 'GET /x',
  fills: [fill()],
  gaps: [],
  ...patch,
})
const context = ({
  trades = [trade()],
  ...patch
}: Partial<AuditContext> & { trades?: Trade[] } = {}): AuditContext => ({
  trade: (instrument, execId) =>
    trades.find((item) => item.instrument === instrument && item.execId === execId) ?? null,
  rejected: new Map(),
  known: () => true,
  hedge: false,
  checkedTo: null,
  previous: [],
  added: 0,
  at: AT,
  ...patch,
})

describe('逐笔比两边', () => {
  it('币种不同是一条差异，两边金额和币种都留着', () => {
    const run = auditFills(audit({ fills: [fill({ fee: { amount: '-0.0002', currency: 'BNB' } })] }), context())
    expect(run.diffs).toMatchObject([
      { kind: 'currency', ours: '0.1', theirs: '0.0002', currency: { ours: 'USDT', theirs: 'BNB' } },
    ])
  })

  it('台账没记手续费、交易所收了：我们这边是空，不是零', () => {
    expect(auditFills(audit(), context({ trades: [trade({ fees: [] })] })).diffs).toMatchObject([
      { kind: 'fee', ours: null, theirs: '0.1' },
    ])
  })

  it('返佣是负的，照符号比', () => {
    const rebate = audit({ fills: [fill({ fee: { amount: '0.02', currency: 'USDT' } })] })
    const same = trade({ fees: [{ kind: 'commission', amount: '-0.02', currency: 'USDT' }] })
    expect(auditFills(rebate, context({ trades: [same] })).status).toBe('ok')
  })

  it('数量、价格不同各一条；同号不同合约不混', () => {
    const run = auditFills(audit(), context({ trades: [trade({ qty: '0.05', price: '59001' })] }))
    expect(run.diffs.map((diff) => diff.kind)).toEqual(['qty', 'price'])
    const other = auditFills(audit(), context({ trades: [trade({ instrument: 'ETHUSDT-PERP.OKX' })] }))
    expect(other.diffs.map((diff) => diff.kind)).toEqual(['missing'])
  })

  it('台账有、交易所这一轮没报的不判成多出来', () => {
    expect(auditFills(audit(), context({ trades: [trade(), trade({ id: 't2', execId: 'T-OLD' })] })).status).toBe('ok')
  })
})

describe('上次核全的那一刻比这一轮读到的还早', () => {
  it('中间有一段没人核过：没核全；接得上就是一致；没翻到头时只说没翻到头', () => {
    const long = context({ checkedTo: AT - 9000 })
    expect(auditFills(audit(), long)).toMatchObject({ status: 'incomplete', gaps: [{ kind: 'window' }] })
    expect(auditFills(audit(), context({ checkedTo: AT - 5000 })).status).toBe('ok')
    const capped = auditFills(audit({ gaps: [{ kind: 'truncated', count: 1 }] }), long)
    expect(capped.gaps).toEqual([{ kind: 'truncated', count: 1 }])
  })
})
