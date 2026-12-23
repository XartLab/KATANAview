// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import { depthChartSpec } from './spec'

describe('深度曲线的面板契约', () => {
  it('默认显示精简图，专业画布可切换、可保存；工具条保留联动与品种', () => {
    expect(depthChartSpec.kind).toBe('depthChart')
    expect(resolveSettings(depthChartSpec, {}).view).toBe('compact')
    expect(resolveSettings(depthChartSpec, { view: 'professional' }).view).toBe('professional')
    expect(depthChartSpec.tabs).toEqual([])
    expect(depthChartSpec.tools?.map((tool) => tool.id)).toEqual(['group', 'symbol'])
  })
})
