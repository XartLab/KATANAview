// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { BINANCE_TUNING, createMarket } from './market.ts'
import { createStreamHub, type HubOptions } from './stream-hub.ts'

vi.mock('./stream-hub.ts', () => ({ createStreamHub: vi.fn(() => ({ subscribe: () => () => {} })) }))

const idleOf = (product: 'spot' | 'perp', tuning = BINANCE_TUNING) => {
  vi.mocked(createStreamHub).mockClear()
  createMarket(product, { tuning }).stream('market')
  return (vi.mocked(createStreamHub).mock.calls[0][0] as HubOptions).idleMs
}

describe('币安连接的探活阈值', () => {
  it('U 本位的阈值超过服务端 3 分钟一次的 ping（容得下错过一个），现货仍按 20 秒一次的 ping', () => {
    expect(idleOf('perp')).toBeGreaterThanOrEqual(2 * 3 * 60_000)
    expect(idleOf('spot')).toBe(45_000)
  })

  it('没单独给 perpIdleMs 时永续沿用 idleMs', () => {
    expect(idleOf('perp', { ...BINANCE_TUNING, perpIdleMs: undefined, idleMs: 600 })).toBe(600)
  })
})
