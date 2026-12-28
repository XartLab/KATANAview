// SPDX-License-Identifier: AGPL-3.0-only
import { builtinRules } from '@katanaview/market/cn-watch-rules'
import { describe, expect, it, vi } from 'vite-plus/test'
import { syncCnWatchLists } from './CnWatchListSync'

describe('自选范围的异动规则跟着自选走', () => {
  const rule = {
    ...builtinRules(0)[0]!,
    scope: { type: 'watchlist' as const, id: 'w-default', name: '自选', symbols: ['600000.XSHG'] },
  }
  const view = { at: 0, rules: [rule], status: {}, channels: null, problem: null, gap: null }
  const run = async (refs: string[], touched: string[], created: string[]) => {
    const update = vi.fn(async () => ({ ok: true as const, rule }))
    const items = refs.map((ref) => ({ type: 'symbol', ref }))
    await syncCnWatchLists(
      [{ id: 'w-default', name: '自选', items }],
      { touched: new Set(touched), created: new Set(created) },
      { view: async () => view, update },
    )
    return update
  }

  it('这次会话里改过这个分组，或规则是本浏览器建的，才把成员推给本机服务', async () => {
    expect(await run(['000001.XSHE'], [], [])).not.toHaveBeenCalled()
    for (const update of [await run(['000001.XSHE'], ['w-default'], []), await run(['000001.XSHE'], [], [rule.id])])
      expect(update).toHaveBeenCalledWith(
        rule.id,
        expect.objectContaining({ scope: expect.objectContaining({ symbols: ['000001.XSHE'] }) }),
      )
  })

  it('没改过、只是本浏览器这个分组是空的：不清掉规则；自己清空的照推', async () => {
    expect(await run([], [], [rule.id])).not.toHaveBeenCalled()
    expect(await run([], ['w-default'], [])).toHaveBeenCalled()
  })
})
