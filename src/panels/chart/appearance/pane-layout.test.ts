// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig, moveLayer, updateLayer } from '../../kit/config'
import type { Layer } from '../../kit/types'
import { paneChangeActions, storedPaneLayout } from './pane-layout'

const layers: Layer[] = [
  { id: 'a', ref: 'rsi', hidden: false },
  { id: 'b', ref: 'macd', hidden: false, collapsed: true },
  { id: 'c', ref: 'cci', hidden: false },
]

describe('副图布局的存法', () => {
  it('存着的折叠（图层上）与最大化（设置里）合成引擎的 PaneLayout', () => {
    expect(storedPaneLayout(layers, {})).toEqual({ collapsed: ['b'], maximized: null })
    expect(storedPaneLayout(layers, { maximizedPane: 'c' })).toEqual({ collapsed: ['b'], maximized: 'c' })
    expect(storedPaneLayout(layers, { maximizedPane: '' }).maximized).toBeNull()
  })

  it('图上折叠 / 展开：只对变了的图层发 layer 动作', () => {
    expect(
      paneChangeActions({ type: 'layout', layout: { collapsed: ['b', 'a'], maximized: null } }, layers, {}),
    ).toEqual([{ type: 'layer', id: 'a', collapsed: true }])
    expect(paneChangeActions({ type: 'layout', layout: { collapsed: [], maximized: null } }, layers, {})).toEqual([
      { type: 'layer', id: 'b', collapsed: false },
    ])
  })

  it('图上最大化 / 还原：存最大化的图层 id，还原存空；退出最大化的同时折叠两件事都发', () => {
    expect(paneChangeActions({ type: 'layout', layout: { collapsed: ['b'], maximized: 'c' } }, layers, {})).toEqual([
      { type: 'set', key: 'maximizedPane', value: 'c' },
    ])
    expect(
      paneChangeActions({ type: 'layout', layout: { collapsed: ['b', 'c'], maximized: null } }, layers, {
        maximizedPane: 'c',
      }),
    ).toEqual([
      { type: 'layer', id: 'c', collapsed: true },
      { type: 'set', key: 'maximizedPane', value: '' },
    ])
  })

  it('换位：图层挪到被换的那一格的位置；那一格不在图层里不发', () => {
    expect(paneChangeActions({ type: 'move', id: 'c', over: 'b' }, layers, {})).toEqual([
      { type: 'moveLayer', id: 'c', to: 1 },
    ])
    expect(paneChangeActions({ type: 'move', id: 'c', over: 'gone' }, layers, {})).toEqual([])
  })

  it('存下来再读出来：折叠与先后都在配置里，放回图上跟图上的一样', () => {
    let config = { ...emptyConfig(), layers: layers.map((layer) => ({ ...layer })) }
    const apply = (next: ReturnType<typeof moveLayer>) => {
      if (typeof next === 'string') throw new Error(next)
      config = next
    }
    apply(moveLayer(config, 'c', 1))
    apply(updateLayer(config, 'a', { collapsed: true }))
    apply(updateLayer(config, 'b', { collapsed: false }))
    expect(config.layers.map((layer) => layer.id)).toEqual(['a', 'c', 'b'])
    expect(storedPaneLayout(config.layers, config.settings)).toEqual({ collapsed: ['a'], maximized: null })
    // 展开不留 collapsed: false（只存 true）。
    expect('collapsed' in config.layers.find((layer) => layer.id === 'b')!).toBe(false)
  })
})
