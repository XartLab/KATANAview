// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { linkMainWidgets } from './link-main'
import type { PanelInstance } from './types'

const widget = (id: string, kind: PanelInstance['kind'], group: PanelInstance['group']) =>
  ({ id, kind, group, symbol: null }) as PanelInstance
const all = () => true

describe('联动组的主面板（#2357）', () => {
  it('组里第一个图表；图表不是第一个放进来的也是它', () => {
    const main = linkMainWidgets(
      [widget('dom', 'dom', 'A'), widget('c1', 'chart', 'A'), widget('c2', 'chart', 'A')],
      all,
    )
    expect(main.get('A')).toBe('c1')
  })

  it('组里没有图表：最先放进来的那个', () => {
    const main = linkMainWidgets([widget('d', 'dom', 'B'), widget('t', 'tape', 'B')], all)
    expect(main.get('B')).toBe('d')
  })

  it('各组各算各的；没进组的面板不参与', () => {
    const main = linkMainWidgets(
      [widget('x', 'chart', null), widget('a', 'dom', 'A'), widget('b', 'chart', 'B'), widget('a2', 'chart', 'A')],
      all,
    )
    expect([...main]).toEqual([
      ['A', 'a2'],
      ['B', 'b'],
    ])
  })

  it('画不出品种框的面板不当主面板（不然整组一个品种框也没有）', () => {
    const main = linkMainWidgets(
      [widget('details', 'symbolDetails', 'A'), widget('d', 'dom', 'A')],
      (item) => item.kind !== 'symbolDetails',
    )
    expect(main.get('A')).toBe('d')
  })
})
