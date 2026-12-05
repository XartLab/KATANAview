// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { PriceAlert } from '@katanaview/alerts'
import {
  autoCondition,
  changeFrom,
  chooseCondition,
  draftRule,
  effectiveDraft,
  expiryAt,
  initialDraft,
  priceStep,
} from './alert-form'

const NOW = Date.UTC(2026, 9, 8, 3)
const alert: PriceAlert = {
  id: 'a',
  symbol: 'X.SIM',
  condition: 'below',
  price: 90,
  upper: null,
  window: null,
  repeat: 'every',
  expiresAt: NOW + 1000,
  note: 'n',
  status: 'active',
  createdAt: 0,
  armedAt: 0,
  triggeredAt: null,
}

describe('建提醒窗的表单', () => {
  it('条件按价格在现价哪一边自动选；不知道现价时是上穿', () => {
    expect(autoCondition(110, 100)).toBe('above')
    expect(autoCondition(90, 100)).toBe('below')
    expect(autoCondition(100, 100)).toBe('above')
    expect(autoCondition(90, null)).toBe('above')
  })

  it('新建没给价格：跟着现价走（现价晚到、换了都跟上），条件也跟着；用户改过就不再跟', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X.SIM' }, null)
    expect(effectiveDraft(draft, null, 1)).toEqual({ price: 0, condition: 'above' })
    expect(effectiveDraft(draft, 100.04, 1)).toEqual({ price: 100, condition: 'above' })
    expect(effectiveDraft({ ...draft, price: 95, priceSet: true }, 100, 1)).toEqual({ price: 95, condition: 'below' })
    expect(
      effectiveDraft({ ...draft, price: 95, priceSet: true, condition: 'above', conditionSet: true }, 100, 1),
    ).toEqual({ price: 95, condition: 'above' })
  })

  it('右键给了价：价格不动，条件随现价（现价到了才知道在哪一边）；给了条件就用给的', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X.SIM', price: 95 }, null)
    expect(effectiveDraft(draft, null, 1).condition).toBe('above')
    expect(effectiveDraft(draft, 100, 1)).toEqual({ price: 95, condition: 'below' })
    expect(
      effectiveDraft(initialDraft({ type: 'alert', symbol: 'X.SIM', price: 95, condition: 'above' }, null), 100, 1)
        .condition,
    ).toBe('above')
  })

  it('改的时候是提醒原来的值，到期默认「不变」；拖线没存上时带来的价优先', () => {
    expect(initialDraft({ type: 'alert', id: 'a' }, alert)).toEqual({
      condition: 'below',
      conditionSet: true,
      price: 90,
      priceSet: true,
      upper: null,
      amount: null,
      change: null,
      window: 3_600_000,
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

  it('换到通道：按现价上下各 1% 填好下沿上沿；换到上涨下跌：价差是现价的 1%，百分比是 1，百分比与否变了重填', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X.SIM' }, null)
    const channel = chooseCondition(draft, 'inside', 200, 1)
    expect(draftRule(channel, 200, 1)).toEqual({ condition: 'inside', price: 198, upper: 202, window: null })
    // 已经有上沿了就不再填。
    expect(chooseCondition({ ...channel, upper: 250 }, 'exit', 200, 1).upper).toBe(250)
    const up = chooseCondition(draft, 'up', 200, 1)
    expect(draftRule(up, 200, 1)).toEqual({ condition: 'up', price: 2, upper: null, window: 3_600_000 })
    expect(chooseCondition({ ...up, amount: 7 }, 'down', 200, 1).amount).toBe(7)
    expect(chooseCondition({ ...up, amount: 7 }, 'upPct', 200, 1).amount).toBe(1)
    // 换回价位类：价格还跟着现价。
    expect(draftRule(chooseCondition(up, 'cross', 200, 1), 201, 1)).toEqual({
      condition: 'cross',
      price: 201,
      upper: null,
      window: null,
    })
  })

  it('改上涨下跌的提醒：幅度是提醒的价，价位不跟着它', () => {
    const draft = initialDraft({ type: 'alert', id: 'a' }, { ...alert, condition: 'down', price: 3, window: 60_000 })
    expect(draft).toMatchObject({ amount: 3, price: 0, priceSet: false, window: 60_000 })
  })

  it('换到日涨跌幅：按现在的涨跌幅（一位小数）填阈值，不知道昨收填 0；分时均价类存 0（#2719）', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X.SIM' }, null)
    // 现价 10.37、昨收 10：涨跌幅 (10.37 − 10) ÷ 10 × 100 = 3.7%
    expect(changeFrom(10.37, 10)).toBeCloseTo(3.7, 10)
    expect(changeFrom(10.37, undefined)).toBeNull()
    const change = chooseCondition(draft, 'chgAbove', 10.37, 2, changeFrom(10.37, 10))
    expect(draftRule(change, 10.37, 2)).toEqual({ condition: 'chgAbove', price: 3.7, upper: null, window: null })
    expect(chooseCondition(draft, 'chgLess', 10.37, 2, null).change).toBe(0)
    // 已经有阈值了就不再填。
    expect(chooseCondition({ ...change, change: -2 }, 'chgBelow', 10.37, 2, 3.7).change).toBe(-2)
    expect(draftRule(chooseCondition(draft, 'avgAbove', 10.37, 2), 10.37, 2)).toEqual({
      condition: 'avgAbove',
      price: 0,
      upper: null,
      window: null,
    })
  })

  it('改日涨跌幅的提醒：阈值是提醒的价，价位不跟着它', () => {
    const draft = initialDraft({ type: 'alert', id: 'a' }, { ...alert, condition: 'chgBelow', price: -3 })
    expect(draft).toMatchObject({ change: -3, price: 0, priceSet: false })
  })
})
