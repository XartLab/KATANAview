// SPDX-License-Identifier: AGPL-3.0-only
import { DATASET_SHAPES } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { checkDefinition, COMPONENT_NAMES, INTENTS } from './definition'
import { INTENT_VIEWS, VIEW_SHAPES, viewsFor } from './shapes'

// 决策记录 0058：目录里每个组件都声明吃哪种形状；加组件不登记，这里红。
describe('视图按形状挂', () => {
  it('目录里的组件与形状表一一对应', () => {
    expect(Object.keys(VIEW_SHAPES).sort()).toEqual([...COMPONENT_NAMES].sort())
  })

  it('每种形状除了表格还有专门的视图', () => {
    for (const shape of DATASET_SHAPES) expect(viewsFor(shape).filter((name) => name !== 'Table')).not.toEqual([])
  })

  it('按形状列出能画的组件', () => {
    expect(viewsFor('event')).toEqual([
      'Table',
      'Feed',
      'Timeline',
      'Calendar',
      'CnEvents',
      'KeyNews',
      'ReminderList',
      'KatanaNewsReader',
      'KatanaNewsFeed',
      'KatanaDocReader',
      'KatanaEventTimeline',
    ])
    expect(viewsFor('matrix')).toEqual(['Table', 'Plot', 'KatanaStatementTable'])
  })
})

// 决策记录 0059：排版组件登记成 layout；意图九类各有对应的组件（空间除外）。
describe('排版组件与意图', () => {
  it('Grid、Sidebar 在目录里，登记成 layout', () => {
    expect(COMPONENT_NAMES).toEqual(expect.arrayContaining(['Grid', 'Sidebar']))
    expect(VIEW_SHAPES.Grid).toBe('layout')
    expect(VIEW_SHAPES.Sidebar).toBe('layout')
  })

  it('九类意图各有一行；列出的组件都在目录里，且不是排版、文字、输入', () => {
    expect(Object.keys(INTENT_VIEWS).sort()).toEqual([...INTENTS].sort())
    for (const views of Object.values(INTENT_VIEWS))
      for (const name of views) {
        expect(COMPONENT_NAMES).toContain(name)
        expect(['layout', 'text', 'input']).not.toContain(VIEW_SHAPES[name])
      }
  })

  it('按推荐顺序列：排名先条形榜、变化先序列图；空间没有（目录里没有地图）', () => {
    expect(INTENT_VIEWS.ranking).toEqual(['BarList', 'Table', 'KatanaCompsTable'])
    expect(INTENT_VIEWS.change).toEqual(['Series', 'Sparkline', 'Plot'])
    expect(INTENT_VIEWS.partToWhole).toEqual(['Treemap', 'SegmentBar'])
    expect(INTENT_VIEWS.distribution).toEqual(['Histogram', 'Plot'])
    expect(INTENT_VIEWS.deviation).toEqual(['Waterfall', 'BarList', 'Plot'])
    expect(INTENT_VIEWS.correlation).toEqual(['Plot'])
    expect(INTENT_VIEWS.magnitude).toEqual(['BarList', 'Readout', 'Gauge'])
    expect(INTENT_VIEWS.flow).toEqual(['Attribution', 'Waterfall'])
    expect(INTENT_VIEWS.spatial).toEqual([])
  })

  it('意图的取值进定义校验：九类之内可以不写，写了要是其中一个', () => {
    const base = {
      title: '测试',
      components: [{ id: 'root', component: 'Text', text: 'x' }],
    }
    for (const intent of INTENTS) expect(checkDefinition({ ...base, intent }).ok).toBe(true)
    expect(checkDefinition(base).ok).toBe(true)
    for (const bad of ['rank', 'Ranking', '', 3, null]) expect(checkDefinition({ ...base, intent: bad }).ok).toBe(false)
  })

  it('Sidebar 要恰好两个子组件', () => {
    const tree = (children: string[]) => ({
      title: '测试',
      components: [
        { id: 'root', component: 'Sidebar', children },
        { id: 'a', component: 'Text', text: 'a' },
        { id: 'b', component: 'Text', text: 'b' },
        { id: 'c', component: 'Text', text: 'c' },
      ],
    })
    expect(checkDefinition(tree(['a', 'b'])).ok).toBe(true)
    expect(checkDefinition(tree(['a'])).ok).toBe(false)
    expect(checkDefinition(tree(['a', 'b', 'c'])).ok).toBe(false)
  })
})
