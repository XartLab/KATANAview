// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { PriceAlert } from '@katanaview/alerts'
import {
  autoCondition,
  changeStatus,
  changeTarget,
  chooseCondition,
  draftRule,
  effectiveDraft,
  expiryOf,
  initialDraft,
  priceStep,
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

  it('新建没给价格：跟着现价走（现价晚到、换了都跟上），条件也跟着；用户改过就不再跟', () => {
    const draft = initialDraft({ type: 'alert', symbol: 'X.SIM' }, null, UTC)
    expect(effectiveDraft(draft, null, 1)).toEqual({ price: 0, condition: 'above' })
    expect(effectiveDraft(draft, 100.04, 1)).toEqual({ price: 100, condition: 'above' })
    expect(effectiveDraft({ ...draft, price: 95, priceSet: true }, 100, 1)).toEqual({ price: 95, condition: 'below' })
    expect(
      effectiveDraft({ ...draft, price: 95, priceSet: true, condition: 'above', conditionSet: true }, 100, 1),
    ).toEqual({ price: 95, condition: 'above' })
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
      change: 0,
      changeSet: false,
      window: 3_600_000,
      repeat: 'every',
      expiryOpen: false,
      expiryDate: '2026-10-08',
      expiryTime: '03:00',
      expiryTouched: false,
      note: 'n',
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
    // 换回价位类：价格还跟着现价。
    expect(draftRule(chooseCondition(up, 'cross', 200, 1), 201, 1)).toEqual({
      condition: 'cross',
      price: 201,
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

describe('日涨跌幅与分时均价', () => {
  const blank = initialDraft({ type: 'alert', symbol: 'X' }, null, UTC)

  it('换到日涨跌幅：阈值先填现在往那个方向的下一个整数；用户改过就不动；右键带来的价换成它的涨跌幅', () => {
    expect(chooseCondition(blank, 'chgAbove', 10.12, 2, 10, 10.12).change).toBe(2)
    expect(chooseCondition(blank, 'chgBelow', 10.12, 2, 10, 10.12).change).toBe(1)
    expect(chooseCondition(blank, 'chgLess', 9.95, 2, 10, 9.95).change).toBe(-1)
    expect(chooseCondition(blank, 'chgAbove', 0, 2).change).toBe(1)
    const typed = { ...blank, change: 7, changeSet: true }
    expect(chooseCondition(typed, 'chgBelow', 10.12, 2, 10, 10.12).change).toBe(7)
    const clicked = initialDraft({ type: 'alert', symbol: 'X', price: 10.5 }, null, UTC)
    expect(chooseCondition(clicked, 'chgAbove', 10.5, 2, 10, 10.12).change).toBe(5)
  })

  it('存的是阈值（可以是负数），均价类没有阈值', () => {
    const down = { ...blank, condition: 'chgBelow' as const, conditionSet: true, change: -3 }
    expect(draftRule(down, 10, 2)).toEqual({ condition: 'chgBelow', price: -3, upper: null, window: null })
    expect(draftRule({ ...blank, condition: 'avgAbove', conditionSet: true }, 10, 2)).toEqual({
      condition: 'avgAbove',
      price: 0,
      upper: null,
      window: null,
    })
    const editing = initialDraft({ type: 'alert', id: 'a' }, { ...alert, condition: 'chgBelow', price: -3 }, UTC)
    expect(editing).toMatchObject({ change: -3, changeSet: true, price: 0, priceSet: false })
  })

  it('离阈值多远：还差几个点；已经满足；已经过了线', () => {
    expect(changeStatus('chgAbove', 3, 1.25)).toEqual({ state: 'gap', gap: 1.75 })
    expect(changeStatus('chgBelow', -3, 1.25)).toEqual({ state: 'gap', gap: 4.25 })
    expect(changeStatus('chgGreater', 1, 1.25)).toEqual({ state: 'met' })
    expect(changeStatus('chgAbove', 1, 1.25)).toEqual({ state: 'past' })
    expect(changeStatus('chgBelow', 1.25, 1.25)).toEqual({ state: 'past' })
  })

  it('阈值对应的价；超过涨停、低于跌停的说出来，正好 10% 不算超过', () => {
    const limits = { limitUp: 11.14, limitDown: 9.12 }
    expect(changeTarget(10, 10.13, limits, 0.01)).toMatchObject({ beyond: null })
    expect(changeTarget(-10, 10.13, limits, 0.01).beyond).toBeNull()
    expect(changeTarget(10.2, 10.13, limits, 0.01).beyond).toBe('up')
    expect(changeTarget(-11, 10.13, limits, 0.01).beyond).toBe('down')
    expect(changeTarget(300, 10.13, { limitUp: null }, 0.01)).toEqual({ price: expect.closeTo(40.52), beyond: null })
  })
})
