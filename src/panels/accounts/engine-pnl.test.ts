// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import type { EngineState } from '../../connections/service/engine'
import { symbolRef } from '../kit/engine-symbol'
import { engineMarks } from './engine-pnl'

const NOW = 1_000_000
const account = { external: { provider: 'engine', ref: 'engine:U1:demo' } } as unknown as Account
const position = (unrealizedPnl: string | null, priceTs: number | null | 'old' = NOW - 5000) => ({
  instrumentId: 'BTC-USDT-SWAP.OKX',
  positionSide: 'LONG',
  unrealizedPnl,
  ...(priceTs === 'old' ? {} : { priceTs }),
})
const state = (positions: unknown[], receivedAt = NOW) =>
  ({
    view: {
      link: 'connected',
      receivedAt,
      snapshot: { engine: { exec: 'okx-demo', state: 'running' }, account: { accountId: 'U1' }, positions },
    },
  }) as unknown as EngineState
const ref = symbolRef('BTC-USDT-SWAP.OKX')
const pnl = (positions: unknown[], at = NOW) => {
  const marks = engineMarks(account, state(positions, at), NOW)!
  const [first] = positions as { instrumentId: string }[]
  return { marks, value: first ? marks.pnl(symbolRef(first.instrumentId)) : marks.pnl(ref) }
}

describe('引擎账户的浮盈', () => {
  it('不是引擎账户不管', () => {
    expect(engineMarks({} as Account, state([]), NOW)).toBeNull()
  })
  it('用引擎的值，"0" 和 null 分开，带最旧的价时间', () => {
    expect(pnl([position('0')]).value).toBe('0')
    expect(pnl([position(null, null)]).value).toBeNull()
    const one = pnl([position('1.5', NOW - 100)])
    expect(one.value).toBe('1.5')
    expect(one.marks.priceTs).toBe(NOW - 100)
    expect(one.marks.shared).toEqual([])
  })
  it('同一品种多个实例：不相加，列为多实例持有', () => {
    const two = pnl([position('1.5'), position('2')])
    expect(two.value).toBeNull()
    expect(two.marks.shared).toEqual([ref])
  })
  it('价时间取 account.pnl 那一行，含多实例持有的品种', () => {
    const given = state([position('1', NOW - 10), position('2', NOW - 20)])
    Object.assign(given.view!.snapshot!.account, {
      pnl: [{ currency: 'USDT', unrealized: '3', priceTs: NOW - 9000 }],
    })
    expect(engineMarks({ ...account, currency: 'USDT' }, given, NOW)!.priceTs).toBe(NOW - 9000)
  })
  it('账户合计只取 account.pnl，不把持仓加起来', () => {
    const total = (rows: unknown) => {
      const given = state([position('1.5')])
      ;(given.view!.snapshot!.account as { pnl?: unknown }).pnl = rows
      return engineMarks(account, given, NOW)!.total('USDT')
    }
    expect(total(undefined)).toBeNull()
    expect(total([])).toBe('0')
    expect(total([{ currency: 'USDT', unrealized: '9', priceTs: null }])).toBe('9')
    expect(total([{ currency: 'USDT', unrealized: null, priceTs: null }])).toBeNull()
    expect(total([{ currency: 'BTC', unrealized: '9', priceTs: null }])).toBeNull()
  })
  it('旧引擎（没有价时间字段）和过期快照都不知道', () => {
    expect(pnl([position('7', 'old')]).value).toBeNull()
    const stale = pnl([position('7')], NOW - 3_600_000)
    expect(stale.value).toBeNull()
    expect(stale.marks.current).toBe(false)
  })
})
