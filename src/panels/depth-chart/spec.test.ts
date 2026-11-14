// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { depthChartSpec } from './spec'

describe('深度曲线的面板契约', () => {
  it('没有设置项；工具条只有联动与品种（能选品种、能多开）', () => {
    expect(depthChartSpec.kind).toBe('depthChart')
    expect(depthChartSpec.fields).toEqual([])
    expect(depthChartSpec.tabs).toEqual([])
    expect(depthChartSpec.tools?.map((tool) => tool.id)).toEqual(['group', 'symbol'])
  })
})
