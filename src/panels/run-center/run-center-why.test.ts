// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { decisionText } from './run-center-model'

describe('为什么没下单', () => {
  it('复述引擎给的数', () => {
    const text = decisionText({ bar_ts: 0, reason: 'window_short', closes: 3, needed: 21 })
    expect(text).toBe('没下单：K 线不够，有 3 根收盘，要 21 根')
  })

  it('还没评估过、不认得的原因', () => {
    expect(decisionText(null)).toBe('还没评估过 K 线')
    expect(decisionText({ bar_ts: 0, reason: 'new_code' })).toBe('new_code')
  })
})
