// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { changedLimits, loosenedLimits, tightensDailyLoss } from './engine-limits-model'

const now = { max_daily_loss: '100', max_quote_age: null, max_fills_per_window: 5, fill_window_secs: 60 }

describe('引擎限额表单', () => {
  it('只带改过的项，空着是不查，整数项给数', () => {
    expect(changedLimits(now, { max_daily_loss: '100', max_fills_per_window: '3' })).toEqual({
      ok: true,
      values: { max_fills_per_window: 3 },
    })
    expect(changedLimits(now, { max_daily_loss: '' })).toEqual({ ok: true, values: { max_daily_loss: null } })
    expect(changedLimits(now, { fill_window_secs: '' })).toEqual({ ok: false, field: 'fill_window_secs' })
  })

  it('变大、改成不查是放宽；窗口反过来；原来不查怎么改都是收紧', () => {
    expect(loosenedLimits(now, { max_daily_loss: null, fill_window_secs: 30, max_quote_age: '5' })).toEqual([
      'max_daily_loss',
      'fill_window_secs',
    ])
    expect(tightensDailyLoss(now, { max_daily_loss: '50' })).toBe(true)
    expect(tightensDailyLoss(now, { max_daily_loss: '150' })).toBe(false)
  })
})
