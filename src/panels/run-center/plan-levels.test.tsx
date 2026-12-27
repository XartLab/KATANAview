// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { planLevelsChange } from './PlanLevelsDialog'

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
