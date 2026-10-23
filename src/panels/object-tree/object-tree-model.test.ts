// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { HostWorkspaces } from '../kit/host'
import type { PanelInstance } from '../kit/types'
import { pickChart, targetCharts } from './object-tree-model'

const config = { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null }
const widget = (id: string, kind: string, group: PanelInstance['group']): PanelInstance => ({
  id,
  kind,
  symbol: null,
  group,
  config,
})

const workspaces: HostWorkspaces = {
  workspaces: [
    {
      id: 'w1',
      name: 'one',
      layout: {
        panes: [
          { widgets: [widget('c1', 'chart', 'A'), widget('dom', 'dom', 'A')] },
          { widgets: [widget('c2', 'chart', 'B'), widget('c3', 'chart', null)] },
        ],
      },
    },
    { id: 'w2', name: 'two', layout: { panes: [{ widgets: [widget('c9', 'chart', 'A')] }] } },
  ],
}

describe('对象树跟哪张图', () => {
  it('进了联动组只看本工作区同组的图', () => {
    expect(targetCharts(workspaces, 'w1', { group: 'A' }).map((c) => c.id)).toEqual(['c1'])
    expect(targetCharts(workspaces, 'w1', { group: 'B' }).map((c) => c.id)).toEqual(['c2'])
  })

  it('没进组看本工作区所有的图，不看别的工作区', () => {
    expect(targetCharts(workspaces, 'w1', { group: null }).map((c) => c.id)).toEqual(['c1', 'c2', 'c3'])
    expect(targetCharts(workspaces, 'nope', { group: null })).toEqual([])
  })

  it('选中的那张不在候选里时退回第一张', () => {
    const charts = targetCharts(workspaces, 'w1', { group: null })
    expect(pickChart(charts, 'c2')?.id).toBe('c2')
    expect(pickChart(charts, 'c9')?.id).toBe('c1')
    expect(pickChart([], null)).toBeNull()
  })
})
