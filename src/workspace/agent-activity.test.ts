// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vite-plus/test'
import { agentActivity, changedWidgetIds, parseMoment } from './agent-activity'
import type { WorkspaceState } from './model'

const state = (widgets: Record<string, object>, id = 'w1') =>
  ({
    workspaces: [
      { id, layout: { panes: [{ widgets: Object.entries(widgets).map(([wid, w]) => ({ id: wid, ...w })) }] } },
    ],
  }) as unknown as WorkspaceState

test('changedWidgetIds：新开的和对象换了的算，没动的不算，别的工作区不看', () => {
  const before = state({ a: {}, b: {} })
  const kept = before.workspaces[0]!.layout.panes[0]!.widgets[0]!
  const after = state({ a: {}, b: {}, c: {} })
  after.workspaces[0]!.layout.panes[0]!.widgets[0] = kept
  expect(changedWidgetIds(before, after, 'w1')).toEqual(['b', 'c'])
  expect(changedWidgetIds(before, after, 'other')).toEqual([])
})

test('touch：被动过的面板拿到新号并通知订阅者；空列表不通知', () => {
  let calls = 0
  const stop = agentActivity.subscribe(() => {
    calls += 1
  })
  expect(agentActivity.latest(['x', 'y'])).toBe('')
  agentActivity.touch([])
  expect(calls).toBe(0)
  agentActivity.touch(['x'])
  expect(calls).toBe(1)
  const first = agentActivity.latest(['x', 'y'])
  expect(parseMoment(first)).toBe('touch')
  expect(agentActivity.latest(['y'])).toBe('')
  agentActivity.touch(['y'])
  expect(agentActivity.latest(['x', 'y'])).not.toBe(first)
  stop()
  agentActivity.touch(['x'])
  expect(calls).toBe(2)
})

test('settle：接受与还原各是一种，盖过之前的写；最近的一下说了算', () => {
  agentActivity.touch(['p', 'q'])
  agentActivity.settle(['p'], true)
  expect(parseMoment(agentActivity.latest(['p']))).toBe('accept')
  expect(parseMoment(agentActivity.latest(['q']))).toBe('touch')
  expect(parseMoment(agentActivity.latest(['p', 'q']))).toBe('accept')
  agentActivity.settle(['q'], false)
  expect(parseMoment(agentActivity.latest(['p', 'q']))).toBe('revert')
  expect(parseMoment('')).toBeNull()
})
