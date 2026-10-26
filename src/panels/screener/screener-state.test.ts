// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { columnActions } from './screener-state'

describe('列组合（#705）', () => {
  it('换成这几列：品种固定在最前，其余不在里面的藏起来，按给的顺序排', () => {
    const actions = columnActions(['changePercent', 'last', 'nope'])
    expect(actions.filter((action) => action.type === 'column' && action.visible)).toEqual([
      { type: 'column', id: 'last', visible: true },
      { type: 'column', id: 'changePercent', visible: true },
    ])
    expect(actions.some((action) => action.type === 'column' && action.id === 'symbol')).toBe(false)
    expect(actions.filter((action) => action.type === 'moveColumn')).toEqual([
      { type: 'moveColumn', id: 'symbol', to: 0 },
      { type: 'moveColumn', id: 'changePercent', to: 1 },
      { type: 'moveColumn', id: 'last', to: 2 },
    ])
  })
})
