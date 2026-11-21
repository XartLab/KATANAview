// SPDX-License-Identifier: AGPL-3.0-only
import { DATASET_SHAPES } from '@katanaview/market/wire'
import { describe, expect, it } from 'vite-plus/test'
import { COMPONENT_NAMES } from './definition'
import { VIEW_SHAPES, viewsFor } from './shapes'

// 决策记录 0058：目录里每个组件都声明吃哪种形状；加组件不登记，这里红。
describe('视图按形状挂', () => {
  it('目录里的组件与形状表一一对应', () => {
    expect(Object.keys(VIEW_SHAPES).sort()).toEqual([...COMPONENT_NAMES].sort())
  })

  it('每种形状除了表格还有专门的视图', () => {
    for (const shape of DATASET_SHAPES) expect(viewsFor(shape).filter((name) => name !== 'Table')).not.toEqual([])
  })

  it('按形状列出能画的组件', () => {
    expect(viewsFor('event')).toEqual(['Table', 'Feed', 'Timeline', 'Calendar'])
    expect(viewsFor('matrix')).toEqual(['Table', 'Plot'])
  })
})
