// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import type { EngineState } from '../../connections/service/engine'
import { symbolRef } from '../run-center/strategy/analysis-engine'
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
    const both = pnl([position('1.5', NOW - 100), position('2', NOW - 9000)])
    expect(both.value).toBe('3.5')
    expect(both.marks.priceTs).toBe(NOW - 9000)
    expect(pnl([position('1'), position(null, null)]).value).toBeNull()
  })
  it('旧引擎（没有价时间字段）和过期快照都不知道', () => {
    expect(pnl([position('7', 'old')]).value).toBeNull()
    const stale = pnl([position('7')], NOW - 3_600_000)
    expect(stale.value).toBeNull()
    expect(stale.marks.current).toBe(false)
  })
})
