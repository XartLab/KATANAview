// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { volumeStatsSpec } from './spec'

describe('成交量统计的面板契约', () => {
  it('照 OpenMarket 没有设置项；工具条只有联动与品种（能选品种、能多开，#38 决定 1）', () => {
    expect(volumeStatsSpec.fields).toEqual([])
    expect(volumeStatsSpec.tabs).toEqual([])
    expect(volumeStatsSpec.tools?.map((tool) => tool.id)).toEqual(['group', 'symbol'])
  })
})
