// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { isPrimaryReference } from '../kit/table/EquityCurve'
import { shouldResetReportView } from './report-view-state'

describe('report-view-state', () => {
  it('同层策略更新时不重置报告页，换另一份策略或首次打开才重置', () => {
    expect(shouldResetReportView('chart1:layer1', 'chart1:layer1')).toBe(false)
    expect(shouldResetReportView('chart1:layer2', 'chart1:layer1')).toBe(true)
    expect(shouldResetReportView('chart1:layer1', undefined)).toBe(true)
  })

  it('支持单个或多个主对照线直接显示在图例行', () => {
    expect(isPrimaryReference('buyHold', 'buyHold')).toBe(true)
    expect(isPrimaryReference('buyHold', 'before')).toBe(false)
    expect(isPrimaryReference(['buyHold', 'before'], 'buyHold')).toBe(true)
    expect(isPrimaryReference(['buyHold', 'before'], 'before')).toBe(true)
    expect(isPrimaryReference(['buyHold', 'before'], 'gross')).toBe(false)
    expect(isPrimaryReference(undefined, 'before')).toBe(false)
  })
})
