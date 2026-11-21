// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { readWidgetAppearance } from './widget-tokens'

describe('readWidgetAppearance', () => {
  it('读主题、涨跌色、减少透明度三个开关，没设的不出现', () => {
    expect(readWidgetAppearance({ dataset: { theme: 'graphite', updown: 'cn' } })).toEqual({
      theme: 'graphite',
      updown: 'cn',
    })
  })
  it('别的 data-* 一个都不带（宿主根节点上的别的状态不外泄）', () => {
    expect(readWidgetAppearance({ dataset: { theme: 'console', density: 'high', secret: 'x' } })).toEqual({
      theme: 'console',
    })
  })
})
