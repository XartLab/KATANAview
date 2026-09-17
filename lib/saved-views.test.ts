import { describe, expect, it } from 'vitest'
import { createSavedView, parseSavedViews, removeSavedView, restoreSavedView, snapshotWorkspace, upsertSavedView } from './saved-views'
import type { Workspace as WorkspaceModel } from '@/lib/workspace-model'
import type { PanelType } from '@/lib/panel-meta'

type Workspace = WorkspaceModel<PanelType>

const workspace: Workspace = {
  id: 'ws-1',
  name: 'Desk',
  panels: [{ id: 'chart-1', type: 'chart', containerId: 'ct-chart-1', group: 'A', config: { interval: '5m' } }],
  containers: [{ id: 'ct-chart-1', memberIds: ['chart-1'], activeId: 'chart-1' }],
  layout: [{ i: 'ct-chart-1', x: 0, y: 0, w: 12, h: 10 }],
  theme: 'dark',
  filters: { sector: '科技' },
  universe: 'all',
  templateId: 'research-desk',
  templateFamily: 'research',
  groupQuotes: { A: 'AAPL', B: 'BTC-USDT', C: 'EURUSD', D: 'CL1!' },
}

describe('saved views', () => {
  it('round-trips workspace state without sharing mutable references', () => {
    const view = createSavedView(workspace, '  核心视图  ', new Date('2026-09-02T00:00:00.000Z'))
    expect(view.name).toBe('核心视图')
    const restored = restoreSavedView({ ...workspace, name: 'Other' }, view)
    expect(restored.name).toBe('Other')
    expect(restored.panels).toEqual(workspace.panels)
    expect(restored.templateId).toBe('research-desk')
    expect(restored.templateFamily).toBe('research')
    restored.panels[0].config.interval = '1h'
    expect(workspace.panels[0].config.interval).toBe('5m')
  })

  it('rejects malformed storage and keeps valid views', () => {
    expect(parseSavedViews('{bad')).toEqual([])
    const view = createSavedView(workspace, 'view', new Date('2026-09-02T00:00:00.000Z'))
    expect(parseSavedViews(JSON.stringify([view, { id: 'bad' }]))).toEqual([view])
  })

  it('upserts and removes by stable id', () => {
    const first = createSavedView(workspace, 'one', new Date('2026-09-02T00:00:00.000Z'))
    const second = { ...first, name: 'renamed', snapshot: snapshotWorkspace(workspace) }
    expect(upsertSavedView([first], second)).toEqual([second])
    expect(removeSavedView([first, createSavedView(workspace, 'two', new Date('2026-09-02T00:00:01.000Z'))], first.id)).toHaveLength(1)
  })
})
