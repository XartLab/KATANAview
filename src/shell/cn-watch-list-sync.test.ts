// SPDX-License-Identifier: AGPL-3.0-only
import { builtinRules } from '@katanaview/market/cn-watch-rules'
import { describe, expect, it, vi } from 'vite-plus/test'
import { syncCnWatchLists } from './CnWatchListSync'

describe('自选范围的异动规则跟着自选走', () => {
  it('不开规则面板，应用常驻处就把新成员同步给本机服务', async () => {
    const rule = {
      ...builtinRules(0)[0]!,
      scope: { type: 'watchlist' as const, id: 'w', name: '持仓', symbols: ['600000.XSHG'] },
    }
    const view = { at: 0, rules: [rule], status: {}, channels: null, problem: null, gap: null }
    const update = vi.fn(async () => ({ ok: true as const, rule }))
    await syncCnWatchLists([{ id: 'w', name: '持仓', items: [{ type: 'symbol', ref: '000001.XSHE' }] }], {
      view: async () => view,
      update,
    })
    expect(update).toHaveBeenCalledWith(
      rule.id,
      expect.objectContaining({ scope: expect.objectContaining({ symbols: ['000001.XSHE'] }) }),
    )
  })
})
