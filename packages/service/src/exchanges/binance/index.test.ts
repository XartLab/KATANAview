// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { binanceAdapter } from './index.ts'

describe('币安 REST 排队数', () => {
  it('分别返回现货与永续 REST 限频器的等待数', () => {
    const adapter = binanceAdapter()
    expect(adapter.queuedRequests()).toEqual([
      { scope: 'spot', queued: 0 },
      { scope: 'perp', queued: 0 },
      { scope: 'funding-history', queued: 0 },
      { scope: 'oi-history', queued: 0 },
    ])
  })
})
