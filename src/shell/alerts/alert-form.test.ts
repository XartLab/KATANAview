// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { PriceAlert } from '@katanaview/alerts'
import {
  autoCondition,
  chooseCondition,
  draftRule,
  effectiveDraft,
  expiryOf,
  initialDraft,
  priceStep,
  roundPrice,
  setExpiryOpen,
  DEFAULT_EXPIRY_MS,
} from './alert-form'
import type { DisplayZone } from '../../time/zone'

const NOW = Date.UTC(2026, 9, 8, 3)
const UTC: DisplayZone = 'utc'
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

  it('新建没给价格：默认价在现价上方一点（现价晚到、换了都跟上），绝不等于现价，建好不会马上响；用户改过就不再跟', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X.SIM' }, null, UTC)
    expect(effectiveDraft(draft, null, 1)).toEqual({ price: 0, condition: 'above' })
    expect(effectiveDraft(draft, 100.04, 1)).toEqual({ price: 100.5, condition: 'above' })
    expect(effectiveDraft({ ...draft, price: 95, priceSet: true }, 100, 1)).toEqual({ price: 95, condition: 'below' })
    expect(
      effectiveDraft({ ...draft, price: 95, priceSet: true, condition: 'above', conditionSet: true }, 100, 1),
    ).toEqual({ price: 95, condition: 'above' })
  })

  it('默认价永远离开现价至少一格：价很小、精度很细、不知道精度都一样；选了下穿或低于就放在下方', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X.SIM' }, null, UTC)
    for (const [last, precision] of [
      [100, 1],
      [0.00001234, 8],
      [3, 0],
      [1234.5678, null],
      [0.5, 1],
    ] as const) {
      const { price } = effectiveDraft(draft, last, precision)
      expect(price).toBeGreaterThan(roundPrice(last, precision))
    }
    expect(effectiveDraft(draft, 3, 0).price).toBe(4)
    const below = chooseCondition(draft, 'below', 100, 1)
    expect(effectiveDraft(below, 100, 1)).toEqual({ price: 99.5, condition: 'below' })
    expect(effectiveDraft(chooseCondition(draft, 'less', 3, 0), 3, 0).price).toBe(2)
    const made = draftRule(draft, 100, 1)
    expect(made.price).not.toBe(100)
  })

  it('默认价落在最小跳动的整数倍上：方向对、不为 0、不等于现价；放不下（下穿会到 0）就留空', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X.SIM' }, null, UTC)
    const down = chooseCondition(draft, 'below', 1, 8)
    // 审查：现价 1e-8、精度 8、下穿，原来是 0，存不了；现在留空让人填
    expect(effectiveDraft(down, 0.00000001, 8, 0.00000001).price).toBe(0)
    // 审查：现价 1、精度 2、最小跳动 0.1，原来是 1.01 / 0.99，都不在档位上
    expect(effectiveDraft(draft, 1, 2, 0.1).price).toBe(1.1)
    expect(effectiveDraft(chooseCondition(draft, 'below', 1, 2), 1, 2, 0.1).price).toBe(0.9)
    // 现价不在档位上也是：1.03 的上一档、下一档（1.1）、上一档（1.0）
    expect(effectiveDraft(draft, 1.03, 2, 0.1).price).toBe(1.1)
    expect(effectiveDraft(chooseCondition(draft, 'below', 1.03, 2), 1.03, 2, 0.1).price).toBe(1)
    // 期货 0.25 一档、价 5000：0.5% = 25 = 100 档
    expect(effectiveDraft(draft, 5000, 2, 0.25).price).toBe(5025)
    for (const [last, precision, tick] of [
      [100, 1, 0.1],
      [0.5, 1, 0.1],
      [3, 0, 1],
      [62000.4, 1, 0.1],
      [0.0000007, 8, 1e-8],
    ] as const) {
      const up = effectiveDraft(draft, last, precision, tick).price
      const lower = effectiveDraft(chooseCondition(draft, 'below', last, precision), last, precision, tick).price
      expect(up).toBeGreaterThan(last)
      expect(Math.round(up / tick) * tick).toBeCloseTo(up, 8)
      if (lower !== 0) {
        expect(lower).toBeLessThan(last)
        expect(Math.round(lower / tick) * tick).toBeCloseTo(lower, 8)
      }
    }
  })

  it('右键给了价：价格不动，条件随现价（现价到了才知道在哪一边）；给了条件就用给的', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X.SIM', price: 95 }, null, UTC)
    expect(effectiveDraft(draft, null, 1).condition).toBe('above')
    expect(effectiveDraft(draft, 100, 1)).toEqual({ price: 95, condition: 'below' })
    expect(
      effectiveDraft(initialDraft({ type: 'alert', symbol: 'X.SIM', price: 95, condition: 'above' }, null, UTC), 100, 1)
        .condition,
    ).toBe('above')
  })

  it('改的时候是提醒原来的值，到期默认「不变」；拖线没存上时带来的价优先', () => {
    expect(initialDraft({ type: 'alert', id: 'a' }, alert, UTC)).toEqual({
      condition: 'below',
      conditionSet: true,
      price: 90,
      priceSet: true,
      upper: null,
      amount: null,
      window: 3_600_000,
      repeat: 'every',
      expiryOpen: false,
      expiryDate: '2026-10-08',
      expiryTime: '03:00',
      expiryTouched: false,
      note: 'n',
      sound: 'follow',
    })
    expect(initialDraft({ type: 'alert', id: 'a', price: 93 }, alert, UTC).price).toBe(93)
    expect(initialDraft({ type: 'alert', id: 'a' }, { ...alert, expiresAt: null }, UTC).expiryOpen).toBe(true)
  })

  it('到期：新建默认不过期（null）；关掉不过期先填 30 天后；改的时候没碰到期就不动（undefined）', () => {
    const fresh = initialDraft({ type: 'alert', symbol: 'X.SIM' }, null, UTC)
    expect(expiryOf(fresh, false, UTC)).toBeNull()
    const dated = setExpiryOpen(fresh, false, NOW, UTC)
    expect(dated).toMatchObject({ expiryOpen: false, expiryDate: '2026-11-07', expiryTime: '03:00' })
    expect(expiryOf(dated, false, UTC)).toBe(NOW + DEFAULT_EXPIRY_MS)
    expect(expiryOf({ ...dated, expiryDate: '2026-13-40' }, false, UTC)).toBe('invalid')
    expect(expiryOf(setExpiryOpen(dated, true, NOW, UTC), false, UTC)).toBeNull()
    const editing = initialDraft({ type: 'alert', id: 'a' }, alert, UTC)
    expect(expiryOf(editing, true, UTC)).toBeUndefined()
    // 改的时候原来有到期：关掉「不过期」不覆盖原来的日期；碰过了就按框里的日期存。
    expect(setExpiryOpen({ ...editing, expiryOpen: true }, false, NOW, UTC)).toMatchObject({ expiryDate: '2026-10-08' })
    expect(expiryOf({ ...editing, expiryTouched: true }, true, UTC)).toBe(Date.UTC(2026, 9, 8, 3))
  })

  it('步进：品种的最小价位；不知道时按量级取五位有效数字那一位', () => {
    expect(priceStep(0.01, 100)).toBe(0.01)
    expect(priceStep(0.25, 5000)).toBe(0.25)
    expect(priceStep(null, 96_512)).toBe(1)
    expect(priceStep(null, 0.00001234)).toBeCloseTo(1e-9, 15)
    expect(priceStep(null, 0)).toBe(1)
  })

  it('换到通道：按现价上下各 1% 填好下沿上沿；换到上涨下跌：价差是现价的 1%，百分比是 1，百分比与否变了重填', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X.SIM' }, null, UTC)
    const channel = chooseCondition(draft, 'inside', 200, 1)
    expect(draftRule(channel, 200, 1)).toEqual({ condition: 'inside', price: 198, upper: 202, window: null })
    // 已经有上沿了就不再填。
    expect(chooseCondition({ ...channel, upper: 250 }, 'exit', 200, 1).upper).toBe(250)
    const up = chooseCondition(draft, 'up', 200, 1)
    expect(draftRule(up, 200, 1)).toEqual({ condition: 'up', price: 2, upper: null, window: 3_600_000 })
    expect(chooseCondition({ ...up, amount: 7 }, 'down', 200, 1).amount).toBe(7)
    expect(chooseCondition({ ...up, amount: 7 }, 'upPct', 200, 1).amount).toBe(1)
    // 换回价位类：价格还跟着现价（在它上方一点）。
    expect(draftRule(chooseCondition(up, 'cross', 200, 1), 201, 1)).toEqual({
      condition: 'cross',
      price: 202.1,
      upper: null,
      window: null,
    })
  })

  it('改上涨下跌的提醒：幅度是提醒的价，价位不跟着它', () => {
    const draft = initialDraft(
      { type: 'alert', id: 'a' },
      { ...alert, condition: 'down', price: 3, window: 60_000 },
      UTC,
    )
    expect(draft).toMatchObject({ amount: 3, price: 0, priceSet: false, window: 60_000 })
  })
})
