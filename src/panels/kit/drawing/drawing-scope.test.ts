// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Drawing } from '@katanaview/chart'
import { sharedDrawings } from './drawing-scope'
import type { DrawingSync, PanelInstance } from '../types'

const line = { id: 'd1' } as unknown as Drawing
const chart = (id: string, drawings?: Record<string, readonly Drawing[]>): PanelInstance =>
  ({ id, kind: 'chart', symbol: 'BTCUSDT.SIM', ...(drawings ? { drawings } : {}) }) as unknown as PanelInstance
const workspace = (id: string, widgets: PanelInstance[], drawingSync?: Exclude<DrawingSync, 'off'>) => ({
  id,
  ...(drawingSync ? { drawingSync } : {}),
  layout: { panes: [{ widgets }] },
})

describe('sharedDrawings', () => {
  it('同步范围里新加的图没存过这个品种：读别的图那一份（同一个数组）', () => {
    const list = [line]
    const workspaces = [workspace('w1', [chart('a', { 'BTCUSDT.SIM': list }), chart('b')], 'layout')]
    expect(sharedDrawings(workspaces, 'b', 'BTCUSDT.SIM')).toBe(list)
  })

  it('自己存过就用自己的', () => {
    const mine: Drawing[] = []
    const workspaces = [
      workspace('w1', [chart('a', { 'BTCUSDT.SIM': [line] }), chart('b', { 'BTCUSDT.SIM': mine })], 'layout'),
    ]
    expect(sharedDrawings(workspaces, 'b', 'BTCUSDT.SIM')).toBe(mine)
  })

  it('没开同步、或别的工作区没开全局：不读别人的', () => {
    const others = [chart('a', { 'BTCUSDT.SIM': [line] }), chart('b')]
    expect(sharedDrawings([workspace('w1', others)], 'b', 'BTCUSDT.SIM')).toBeUndefined()
    const split = [workspace('w1', [chart('a', { 'BTCUSDT.SIM': [line] })]), workspace('w2', [chart('b')], 'global')]
    expect(sharedDrawings(split, 'b', 'BTCUSDT.SIM')).toBeUndefined()
  })

  it('全局：从别的开了全局同步的工作区读', () => {
    const list = [line]
    const workspaces = [
      workspace('w1', [chart('a', { 'BTCUSDT.SIM': list })], 'global'),
      workspace('w2', [chart('b')], 'global'),
    ]
    expect(sharedDrawings(workspaces, 'b', 'BTCUSDT.SIM')).toBe(list)
  })
})
