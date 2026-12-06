// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Account, Trade } from '@katanaview/ledger'
import {
  accountBenchmark,
  mainInstrument,
  navAccountMeta,
  navAccounts,
  navFills,
  pickNavAccount,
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
