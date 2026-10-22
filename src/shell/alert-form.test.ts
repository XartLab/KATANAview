// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { PriceAlert } from '../panels/kit/alerts'
import { autoCondition, effectiveDraft, expiryAt, initialDraft, priceStep } from './alert-form'

const NOW = Date.UTC(2026, 9, 8, 3)
const alert: PriceAlert = {
  id: 'a',
  symbol: 'X@sim',
  condition: 'below',
  price: 90,
  repeat: 'every',
  expiresAt: NOW + 1000,
  note: 'n',
  status: 'active',
  createdAt: 0,
  armedAt: 0,
  triggeredAt: null,
}

describe('建告警窗的表单', () => {
  it('条件按价格在现价哪一边自动选；不知道现价时是上穿', () => {
    expect(autoCondition(110, 100)).toBe('above')
    expect(autoCondition(90, 100)).toBe('below')
    expect(autoCondition(100, 100)).toBe('above')
    expect(autoCondition(90, null)).toBe('above')
  })

  it('新建没给价格：跟着现价走（现价晚到、换了都跟上），条件也跟着；用户改过就不再跟', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X@sim' }, null)
    expect(effectiveDraft(draft, null, 1)).toEqual({ price: 0, condition: 'above' })
    expect(effectiveDraft(draft, 100.04, 1)).toEqual({ price: 100, condition: 'above' })
    expect(effectiveDraft({ ...draft, price: 95, priceSet: true }, 100, 1)).toEqual({ price: 95, condition: 'below' })
    expect(
      effectiveDraft({ ...draft, price: 95, priceSet: true, condition: 'above', conditionSet: true }, 100, 1),
    ).toEqual({ price: 95, condition: 'above' })
  })

  it('右键给了价：价格不动，条件随现价（现价到了才知道在哪一边）；给了条件就用给的', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X@sim', price: 95 }, null)
    expect(effectiveDraft(draft, null, 1).condition).toBe('above')
    expect(effectiveDraft(draft, 100, 1)).toEqual({ price: 95, condition: 'below' })
    expect(
      effectiveDraft(initialDraft({ type: 'alert', symbol: 'X@sim', price: 95, condition: 'above' }, null), 100, 1)
        .condition,
    ).toBe('above')
  })

  it('改的时候是告警原来的值，到期默认「不变」；拖线没存上时带来的价优先', () => {
    expect(initialDraft({ type: 'alert', id: 'a' }, alert)).toEqual({
      condition: 'below',
      conditionSet: true,
      price: 90,
      priceSet: true,
      repeat: 'every',
      expiry: 'keep',
      note: 'n',
    })
    expect(initialDraft({ type: 'alert', id: 'a', price: 93 }, alert).price).toBe(93)
    expect(initialDraft({ type: 'alert', id: 'a' }, { ...alert, expiresAt: null }).expiry).toBe('never')
  })

  it('到期：不过期是 null，「不变」是 undefined，其余从现在起算', () => {
    expect(expiryAt('never', NOW)).toBeNull()
    expect(expiryAt('keep', NOW)).toBeUndefined()
    expect(expiryAt('1h', NOW)).toBe(NOW + 3_600_000)
    expect(expiryAt('1w', NOW)).toBe(NOW + 7 * 86_400_000)
  })

  it('步进：品种的最小价位；不知道时按量级取五位有效数字那一位', () => {
    expect(priceStep(0.01, 100)).toBe(0.01)
    expect(priceStep(0.25, 5000)).toBe(0.25)
    expect(priceStep(null, 96_512)).toBe(1)
    expect(priceStep(null, 0.00001234)).toBeCloseTo(1e-9, 15)
    expect(priceStep(null, 0)).toBe(1)
  })
})
