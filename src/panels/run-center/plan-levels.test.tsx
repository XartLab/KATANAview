// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { planLevelsChange, planLevelsFailure } from './PlanLevelsDialog'

const opened = { id: 'trend-btc', stop: '68000', takeProfit: '75000' }

describe('改价框发什么', () => {
  it('只带改过的项；止盈清空是撤掉', () => {
    expect(planLevelsChange(opened, '69000', '75000')).toEqual({ stop: '69000' })
    expect(planLevelsChange(opened, '68000', '76000')).toEqual({ takeProfit: '76000' })
    expect(planLevelsChange(opened, '68000', ' ')).toEqual({ takeProfit: null })
    expect(planLevelsChange({ ...opened, takeProfit: null }, '68000', '76000')).toEqual({ takeProfit: '76000' })
  })

  it('没改、止损清空、不是正数都不给发', () => {
    expect(planLevelsChange(opened, '68000', '75000')).toBeNull()
    for (const [stop, takeProfit] of [
      ['', '75000'],
      ['0', '75000'],
      ['-1', '75000'],
      ['68,000', '75000'],
      ['69000', 'abc'],
    ])
      expect(planLevelsChange(opened, stop!, takeProfit!)).toBeNull()
  })
})

describe('没成时说什么', () => {
  beforeAll(() => activateLocale('zh-CN'))
  const failed = (outcome?: string) =>
    planLevelsFailure({ ok: false, message: 'why', ...(outcome === undefined ? {} : { outcome }) })

  it('拒绝改价只说明没改，保留引擎对挂单的说明', () => {
    for (const message of ['场上没有本计划的止损单', '价格越界，原单还在']) {
      const result = planLevelsFailure({ ok: false, outcome: 'refused', message })
      expect(result.text).toBe(`没改：${message}`)
    }
  })

  it('结果不明或只完成部分操作时不保证原单还在', () => {
    for (const outcome of [undefined, 'unconfirmed', 'later-value', 'partial', 'unsaved']) {
      expect(failed(outcome).text).not.toContain('原单还在')
      expect(failed(outcome).text).toContain('why')
    }
    for (const outcome of [undefined, 'unconfirmed', 'later-value'])
      expect(failed(outcome).text).toContain('没确认改成')
  })

  it('partial 和 unsaved 是严重的，别的不是', () => {
    expect(failed('partial')).toMatchObject({ severe: true, text: expect.stringContaining('只改成了一项') })
    expect(failed('unsaved')).toMatchObject({ severe: true, text: expect.stringContaining('重启后可能改回去') })
    for (const outcome of ['refused', 'unconfirmed', undefined]) expect(failed(outcome).severe).toBe(false)
  })

  it('没等到回执：不知道改没改成', () => {
    expect(planLevelsFailure({ ok: false, message: 'timeout', unanswered: true }).text).toContain('不知道改没改成')
  })
})
