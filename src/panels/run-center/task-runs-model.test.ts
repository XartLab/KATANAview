// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { Run } from '../../connections/sources/tasks'
import { EMPTY_DRAFT, draftInput, stopText, triggerName } from './task-runs-model'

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

describe('说法', () => {
  it('触发方式与停下的原因', () => {
    expect(triggerName({ kind: 'cron', cron: '30 15 * * 1-5', timezone: 'Asia/Shanghai' })).toContain('30 15 * * 1-5')
    const run = { caps: { maxSteps: 2, maxTokens: 9, maxDurationSec: 3 }, stop: { code: 'maxSteps' } } as Run
    expect(stopText(run)).toContain('超过步数上限（2 步）')
    expect(stopText({ ...run, stop: null })).toBeNull()
  })
})
