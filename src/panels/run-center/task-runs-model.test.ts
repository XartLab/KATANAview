// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { Run, Task } from '../../connections/tasks'
import { EMPTY_DRAFT, draftInput, draftOf, stopText, triggerName } from './task-runs-model'

void activateLocale('zh-CN')

const FILLED = {
  ...EMPTY_DRAFT,
  name: '复盘',
  prompt: '写复盘',
  cron: '30 15 * * 1-5',
  maxSteps: '10',
  maxTokens: '5000',
  maxDurationSec: '60',
}

describe('任务表单', () => {
  // 「功能不在就会失败」：给上限三项补默认值，下面「空着不让存」立刻红。
  it('上限三项必填：空着或不是整数都不让存，不替用户猜', () => {
    for (const field of ['maxSteps', 'maxTokens', 'maxDurationSec'] as const) {
      expect(draftInput({ ...FILLED, [field]: '' }, [])).toEqual({ ok: false, field })
      expect(draftInput({ ...FILLED, [field]: '1.5' }, [])).toEqual({ ok: false, field })
    }
  })

  it('填全了：上限原样进任务，默认只读（没有写工具）', () => {
    const checked = draftInput(FILLED, [])
    expect(checked).toMatchObject({
      ok: true,
      input: { caps: { maxSteps: 10, maxTokens: 5000, maxDurationSec: 60 }, writes: false },
    })
  })
})

describe('任务表单的时区（#2220）', () => {
  const trigger = (draft: Parameters<typeof draftInput>[0]) => {
    const checked = draftInput(draft, [])
    if (!checked.ok) throw new Error(checked.field)
    return checked.input.trigger
  }
  // 「功能不在就会失败」：draftInput 不写交易所时区，或把显示时区写死进任务，下面两项立刻红。
  it('勾了只在 A 股交易日：存交易所时区，输入框里写的别的时区不算', () => {
    expect(trigger({ ...FILLED, tradingDays: true })).toEqual({
      kind: 'cron',
      cron: '30 15 * * 1-5',
      timezone: 'Asia/Shanghai',
      tradingDays: 'cn',
    })
    expect(trigger({ ...FILLED, tradingDays: true, timezone: 'America/New_York' })).toMatchObject({
      timezone: 'Asia/Shanghai',
    })
  })
  it('普通定时任务：时区空着就不写，跟着用户的显示时区走；明写了就照写', () => {
    expect(trigger(FILLED)).toEqual({ kind: 'cron', cron: '30 15 * * 1-5' })
    expect(trigger({ ...FILLED, timezone: ' Europe/London ' })).toEqual({
      kind: 'cron',
      cron: '30 15 * * 1-5',
      timezone: 'Europe/London',
    })
  })
  it('改旧任务：没写时区的还是空着，明写的原样带回', () => {
    const task = (timezone?: string): Task => ({
      id: 't',
      name: 'n',
      prompt: 'p',
      credential: null,
      tools: [],
      writes: false,
      missed: 'skip',
      trigger: { kind: 'cron', cron: '0 8 * * *', ...(timezone ? { timezone } : {}) },
      caps: { maxSteps: 1, maxTokens: 1, maxDurationSec: 1 },
      enabled: true,
      createdAt: 0,
      schedule: null,
    })
    expect(draftOf(task()).timezone).toBe('')
    expect(draftOf(task('Asia/Shanghai')).timezone).toBe('Asia/Shanghai')
  })
})

describe('说法', () => {
  it('触发方式与停下的原因', () => {
    expect(triggerName({ kind: 'cron', cron: '30 15 * * 1-5', timezone: 'Asia/Shanghai' })).toContain('30 15 * * 1-5')
    expect(triggerName({ kind: 'cron', cron: '30 15 * * 1-5', tradingDays: 'cn' }, '15:30 上海 · 你那边 08:30')).toBe(
      '定时 30 15 * * 1-5（15:30 上海 · 你那边 08:30），只在 A 股交易日',
    )
    expect(triggerName({ kind: 'afterClose' }, '15:05 上海 · 你那边 08:05')).toBe(
      '收盘后（A 股交易日 15:05 上海 · 你那边 08:05）',
    )
    const run = { caps: { maxSteps: 2, maxTokens: 9, maxDurationSec: 3 }, stop: { code: 'maxSteps' } } as Run
    expect(stopText(run)).toContain('超过步数上限（2 步）')
    expect(stopText({ ...run, stop: null })).toBeNull()
  })
})
