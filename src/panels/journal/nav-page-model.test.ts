// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Account, Trade } from '@katanaview/ledger'
import {
  accountBenchmark,
  mainInstrument,
  navAccountMeta,
  navAccounts,
  navFills,
  navLastPrices,
  pickNavAccount,
  underwaterPoints,
} from './nav-page-model'

const account = (id: string, extra: Partial<Account>) =>
  ({ id, name: id, currency: 'CNY', archivedAt: null, createdAt: 100, source: 'manual', ...extra }) as Account
const PAPER = {
  market: 'ashare' as const,
  initialCash: '1000000',
  commissionRate: '0.00025',
  commissionMin: '5',
  stampRate: '0.0005',
  transferRate: '0',
  resets: 0,
  lastResetAt: null,
}

describe('净值页：选账户', () => {
  const paper = account('p', { source: 'paper', paper: PAPER })
  const replay = account('r', {
    source: 'replay',
    replay: { instrument: 'X.SIM', start: 5, cash: '1000', lastTime: 50, endedAt: null } as Account['replay'],
  })
  const noCash = account('n', {
    source: 'replay',
    replay: { instrument: 'X.SIM', start: 5, cash: null, lastTime: 50, endedAt: null } as Account['replay'],
  })
  const archived = account('a', { source: 'paper', paper: PAPER, archivedAt: 1 })
  it('只有带初始资金、没归档的模拟盘与回放账户', () => {
    expect(navAccounts([account('m', {}), paper, replay, noCash, archived]).map((item) => item.id)).toEqual(['p', 'r'])
  })
  it('选过的优先，其次过滤条里的账户，再其次第一个模拟盘', () => {
    expect(pickNavAccount([replay, paper], 'r', '')?.id).toBe('r')
    expect(pickNavAccount([replay, paper], 'gone', 'r')?.id).toBe('r')
    expect(pickNavAccount([replay, paper], '', '')?.id).toBe('p')
    expect(pickNavAccount([], '', '')).toBeNull()
  })
  it('模拟盘从最后一次重置算起、算到现在、成交带记账时刻；回放到它记到的最后一刻、不带', () => {
    expect(navAccountMeta(account('p', { source: 'paper', paper: { ...PAPER, lastResetAt: 77 } }), 999)).toMatchObject({
      start: 77,
      asOf: 999,
      yearDays: 242,
      recorded: true,
      cash: '1000000',
    })
    expect(navAccountMeta(paper, 999)?.start).toBe(100)
    expect(navAccountMeta(replay, 999)).toMatchObject({ start: 5, asOf: 50, yearDays: 365, recorded: false })
  })
})

describe('净值页：成交与基准', () => {
  const trade = (id: string, instrument: string, batchId: string) =>
    ({
      id,
      instrument,
      batchId,
      kind: 'fill',
      side: 'buy',
      qty: '1',
      price: '1',
      time: 10,
      seq: 1,
      fees: [],
    }) as unknown as Trade
  it('记账时刻取批次时刻；回放不带', () => {
    const batches = new Map([['b1', { time: 500 }]])
    expect(navFills([trade('t', 'A', 'b1')], batches, true)[0].recordedAt).toBe(500)
    expect(navFills([trade('t', 'A', 'b1')], batches, false)[0].recordedAt).toBeUndefined()
    expect(navFills([trade('t', 'A', 'gone')], batches, true)[0].recordedAt).toBeUndefined()
  })
  it('成交最多的品种；同数按代码', () => {
    expect(mainInstrument([trade('1', 'B', ''), trade('2', 'A', ''), trade('3', 'B', '')])).toBe('B')
    expect(mainInstrument([trade('1', 'B', ''), trade('2', 'A', '')])).toBe('A')
    expect(mainInstrument([])).toBeNull()
  })
  it('自动：A 股账户对沪深 300、加密对 BTC；本品种持有是成交最多的品种', () => {
    expect(accountBenchmark('auto', '600000.XSHG', 'ashare')).toBe('000300.XSHG')
    expect(accountBenchmark('auto', 'SIM1USDT-PERP.SIM', 'crypto')).toBe('BTCUSDT.BINANCE')
    expect(accountBenchmark('self', 'SIM1USDT-PERP.SIM', 'crypto')).toBe('SIM1USDT-PERP.SIM')
    expect(accountBenchmark('none', 'X', 'crypto')).toBeNull()
  })
})

describe('净值页：估算点的价按账户来源取（#2732 评审 P1）', () => {
  const live = new Map([
    ['A', '101'],
    ['B', '202'],
  ])
  // 执行客户端的 ownQuote：只有正在回放的那个回放账户有价；别的回放账户是 null；不是回放账户是 undefined
  const ownQuote = (accountId: string, instrument: string) =>
    accountId === 'replaying' ? (instrument === 'A' ? '55' : null) : accountId.startsWith('r') ? null : undefined
  it('回放账户用它自己回放到的价，不拿实时价', () => {
    expect(navLastPrices({ id: 'replaying', source: 'replay' }, ['A'], live, ownQuote)).toEqual({
      source: 'replay',
      prices: new Map([['A', '55']]),
      missing: [],
    })
  })
  it('回放已结束或正在回放别的账户：没有价，列进 missing（不画估算点），不退到实时价', () => {
    const last = navLastPrices({ id: 'r-old', source: 'replay' }, ['A', 'B'], live, ownQuote)
    expect([[...last.prices], last.missing]).toEqual([[], ['A', 'B']])
  })
  it('模拟盘用实时价；没有实时价的有仓位品种列进 missing；空仓的品种不要价', () => {
    const last = navLastPrices({ id: 'p', source: 'paper' }, ['A', 'C'], live, ownQuote)
    expect([last.source, [...last.prices], last.missing]).toEqual(['live', [['A', '101']], ['C']])
  })
})

describe('水下回撤', () => {
  const close = { time: 2, day: '2026-12-18', settled: true, drawdownRatio: -0.125 }
  const missing = { ...close, time: 3, day: '2026-12-21', drawdownRatio: null }
  const latest = { ...close, time: 4, day: '2026-12-22', settled: false }
  it('与净值共用起点，保留定版比例和缺价断点，不画未定版估算', () => {
    expect(underwaterPoints([close, missing, latest], 1)).toEqual([
      { time: 1, day: '', drawdown: 0 },
      { time: 2, day: close.day, drawdown: -0.125 },
      { time: 3, day: missing.day, drawdown: null },
    ])
  })
  it('无有效定版比例时不靠起点补零，有效零回撤则保留', () => {
    expect(underwaterPoints([missing, latest], 1)).toEqual([])
    expect(underwaterPoints([{ ...close, drawdownRatio: 0 }], 1)).toHaveLength(2)
  })
})
