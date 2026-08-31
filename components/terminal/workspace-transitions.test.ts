// workspace-transitions.ts 纯函数覆盖（issue #6 验收要求）。
// 每个转换函数至少覆盖：正常路径 + 收编/边界规则；全部断言不可变性（不修改传入的 workspace 引用）。

import { describe, expect, it } from 'vitest'
import type { Layout } from 'react-grid-layout/legacy'
import type { PanelInstance } from './panel-registry'
import type { ContainerState } from './panel-container-state'
import {
  addInstanceAsNewContainer,
  addInstanceAsTab,
  closeInstance,
  moveInstanceToContainer,
  setActiveTab,
  splitInstanceToNewContainer,
  toggleSingletonPanel,
  updateActiveWorkspaceTheme,
  updateInstanceConfig,
  type TransitionableWorkspace,
} from './workspace-transitions'

// footprint: multiInstance:true, quoteBound:true（真实 spec，见 panels/footprint.tsx）
// watchlist: multiInstance:false（真实 spec，见 watchlist.tsx）——用这两个真实类型跑用例，
// 不 mock PANEL_META/PANEL_SPECS，保证测试对着真实注册表断言。
const FOOTPRINT = 'footprint' as const
const WATCHLIST = 'watchlist' as const
const CHART = 'chart' as const

function panel(id: string, type: PanelInstance['type'], containerId: string): PanelInstance {
  return { id, type, containerId, group: 'A', config: {} }
}

function container(id: string, memberIds: string[], activeId?: string): ContainerState {
  return { id, memberIds, activeId: activeId ?? memberIds[0] }
}

function emptyWorkspace(): TransitionableWorkspace {
  return { panels: [], containers: [], layout: [] }
}

function oneContainerWorkspace(): TransitionableWorkspace {
  return {
    panels: [panel('footprint-a', FOOTPRINT, 'ct-1')],
    containers: [container('ct-1', ['footprint-a'])],
    layout: [{ i: 'ct-1', x: 0, y: 0, w: 5, h: 16 }] as Layout,
  }
}

describe('addInstanceAsNewContainer', () => {
  it('creates a new instance + new single-tab container + seeds a layout item (multiInstance:true)', () => {
    const ws = emptyWorkspace()
    const { workspace, created, instanceId } = addInstanceAsNewContainer(ws, FOOTPRINT)

    expect(created).toBe(true)
    expect(instanceId).toBeTruthy()
    expect(workspace.panels).toHaveLength(1)
    expect(workspace.panels[0]).toMatchObject({ type: FOOTPRINT, group: 'A', config: {} })
    expect(workspace.panels[0].containerId).toBeTruthy()
    expect(workspace.containers).toHaveLength(1)
    expect(workspace.containers[0].memberIds).toEqual([instanceId])
    expect(workspace.containers[0].activeId).toBe(instanceId)
    expect(workspace.layout).toHaveLength(1)
    expect(workspace.layout[0].i).toBe(workspace.containers[0].id)
    // 不可变性：不修改传入对象
    expect(ws.panels).toHaveLength(0)
  })

  it('multiInstance:true panels can be added repeatedly, each getting a distinct instance+container id', () => {
    let ws = emptyWorkspace()
    const first = addInstanceAsNewContainer(ws, FOOTPRINT)
    ws = first.workspace
    const second = addInstanceAsNewContainer(ws, FOOTPRINT)

    expect(second.created).toBe(true)
    expect(second.instanceId).not.toBe(first.instanceId)
    expect(second.workspace.panels).toHaveLength(2)
    expect(second.workspace.containers).toHaveLength(2)
    expect(second.workspace.containers[0].id).not.toBe(second.workspace.containers[1].id)
  })

  it('multiInstance:false panels dedupe: second call activates existing tab instead of creating', () => {
    const ws = emptyWorkspace()
    const first = addInstanceAsNewContainer(ws, WATCHLIST)
    const second = addInstanceAsNewContainer(first.workspace, WATCHLIST)

    expect(second.created).toBe(false)
    expect(second.instanceId).toBe(first.instanceId)
    expect(second.workspace.panels).toHaveLength(1)
    expect(second.workspace.containers).toHaveLength(1)
  })

  it('activates the correct tab when re-adding a singleton that lives in a multi-tab container', () => {
    const ws: TransitionableWorkspace = {
      panels: [panel('watchlist-1', WATCHLIST, 'ct-1'), panel('chart-1', CHART, 'ct-1')],
      containers: [container('ct-1', ['watchlist-1', 'chart-1'], 'chart-1')],
      layout: [{ i: 'ct-1', x: 0, y: 0, w: 5, h: 16 }] as Layout,
    }
    const { workspace, created } = addInstanceAsNewContainer(ws, WATCHLIST)
    expect(created).toBe(false)
    expect(workspace.containers[0].activeId).toBe('watchlist-1')
    expect(workspace.containers[0].memberIds).toEqual(['watchlist-1', 'chart-1']) // 成员不变
  })

  it('returns the workspace unchanged for an unknown panel type', () => {
    const ws = emptyWorkspace()
    const { workspace, created, instanceId } = addInstanceAsNewContainer(
      ws,
      'not-a-real-type' as PanelInstance['type'],
    )
    expect(created).toBe(false)
    expect(instanceId).toBe('')
    expect(workspace).toBe(ws)
  })
})

describe('toggleSingletonPanel', () => {
  it('adds a new independent container when not visible', () => {
    const ws = emptyWorkspace()
    const { workspace, nowVisible } = toggleSingletonPanel(ws, WATCHLIST)
    expect(nowVisible).toBe(true)
    expect(workspace.panels).toHaveLength(1)
    expect(workspace.containers).toHaveLength(1)
  })

  it('closes the instance (and collapses its container) when already visible', () => {
    const ws = emptyWorkspace()
    const added = toggleSingletonPanel(ws, WATCHLIST)
    const { workspace, nowVisible } = toggleSingletonPanel(added.workspace, WATCHLIST)
    expect(nowVisible).toBe(false)
    expect(workspace.panels).toHaveLength(0)
    expect(workspace.containers).toHaveLength(0)
    expect(workspace.layout).toHaveLength(0)
  })
})

describe('addInstanceAsTab', () => {
  it('stacks a new instance into an existing container and activates it', () => {
    const ws = oneContainerWorkspace()
    const { workspace, instanceId } = addInstanceAsTab(ws, CHART, 'ct-1')

    expect(instanceId).toBeTruthy()
    expect(workspace.panels).toHaveLength(2)
    expect(workspace.containers).toHaveLength(1) // 没有新容器——堆叠进已有的
    expect(workspace.containers[0].memberIds).toEqual(['footprint-a', instanceId])
    expect(workspace.containers[0].activeId).toBe(instanceId)
    expect(workspace.layout).toHaveLength(1) // layout 不变（同一个容器，没有新 RGL item）
  })

  it('two footprint instances stacked as tabs in the same container (verifies the multi-instance acceptance case)', () => {
    const ws = oneContainerWorkspace() // 已含一个 footprint 实例
    const { workspace, instanceId } = addInstanceAsTab(ws, FOOTPRINT, 'ct-1')

    const footprintInstances = workspace.panels.filter((p) => p.type === FOOTPRINT)
    expect(footprintInstances).toHaveLength(2)
    expect(footprintInstances.map((p) => p.id)).toContain(instanceId)
    expect(workspace.containers[0].memberIds).toHaveLength(2)
  })

  it('returns the workspace unchanged for a non-existent container id', () => {
    const ws = oneContainerWorkspace()
    const { workspace, instanceId } = addInstanceAsTab(ws, CHART, 'does-not-exist')
    expect(instanceId).toBe('')
    expect(workspace).toBe(ws)
  })
})

describe('closeInstance', () => {
  it('collapses the container (and removes its layout item) when closing the only member', () => {
    const ws = oneContainerWorkspace()
    const next = closeInstance(ws, 'footprint-a')

    expect(next.panels).toHaveLength(0)
    expect(next.containers).toHaveLength(0)
    expect(next.layout).toHaveLength(0)
  })

  it('removes just the tab (keeps the container) when other members remain, and does not touch layout', () => {
    const ws: TransitionableWorkspace = {
      panels: [panel('a', FOOTPRINT, 'ct-1'), panel('b', CHART, 'ct-1'), panel('c', WATCHLIST, 'ct-1')],
      containers: [container('ct-1', ['a', 'b', 'c'], 'b')],
      layout: [{ i: 'ct-1', x: 0, y: 0, w: 5, h: 16 }] as Layout,
    }
    const next = closeInstance(ws, 'a')

    expect(next.panels.map((p) => p.id)).toEqual(['b', 'c'])
    expect(next.containers).toHaveLength(1)
    expect(next.containers[0].memberIds).toEqual(['b', 'c'])
    expect(next.containers[0].activeId).toBe('b') // 关闭的不是激活 tab，activeId 不变
    expect(next.layout).toHaveLength(1) // 容器还在，layout item 不动
  })

  it('reassigns activeId to the next sibling when the closed tab was active', () => {
    const ws: TransitionableWorkspace = {
      panels: [panel('a', FOOTPRINT, 'ct-1'), panel('b', CHART, 'ct-1'), panel('c', WATCHLIST, 'ct-1')],
      containers: [container('ct-1', ['a', 'b', 'c'], 'b')],
      layout: [{ i: 'ct-1', x: 0, y: 0, w: 5, h: 16 }] as Layout,
    }
    const next = closeInstance(ws, 'b')
    expect(next.containers[0].activeId).toBe('c') // 摘除位置(idx 1)的下一个是 c
  })

  it('reassigns activeId to the last remaining member when the active tab was the last one', () => {
    const ws: TransitionableWorkspace = {
      panels: [panel('a', FOOTPRINT, 'ct-1'), panel('b', CHART, 'ct-1')],
      containers: [container('ct-1', ['a', 'b'], 'b')],
      layout: [{ i: 'ct-1', x: 0, y: 0, w: 5, h: 16 }] as Layout,
    }
    const next = closeInstance(ws, 'b')
    expect(next.containers[0].memberIds).toEqual(['a'])
    expect(next.containers[0].activeId).toBe('a')
  })

  it('is a no-op for an unknown instance id', () => {
    const ws = oneContainerWorkspace()
    const next = closeInstance(ws, 'does-not-exist')
    expect(next).toBe(ws)
  })
})

describe('setActiveTab', () => {
  it('switches the active tab within a container', () => {
    const ws: TransitionableWorkspace = {
      panels: [panel('a', FOOTPRINT, 'ct-1'), panel('b', CHART, 'ct-1')],
      containers: [container('ct-1', ['a', 'b'], 'a')],
      layout: [] as Layout,
    }
    const next = setActiveTab(ws, 'ct-1', 'b')
    expect(next.containers[0].activeId).toBe('b')
    expect(next.containers[0].memberIds).toEqual(['a', 'b']) // 成员构成不变
  })

  it('is a no-op when the target instance is not a member of the container', () => {
    const ws = oneContainerWorkspace()
    const next = setActiveTab(ws, 'ct-1', 'not-a-member')
    expect(next).toBe(ws)
  })

  it('is a no-op for an unknown container id', () => {
    const ws = oneContainerWorkspace()
    const next = setActiveTab(ws, 'does-not-exist', 'footprint-a')
    expect(next).toBe(ws)
  })
})

describe('moveInstanceToContainer', () => {
  function twoContainerWorkspace(): TransitionableWorkspace {
    return {
      panels: [panel('a', FOOTPRINT, 'ct-1'), panel('b', CHART, 'ct-1'), panel('c', WATCHLIST, 'ct-2')],
      containers: [container('ct-1', ['a', 'b'], 'a'), container('ct-2', ['c'], 'c')],
      layout: [
        { i: 'ct-1', x: 0, y: 0, w: 5, h: 16 },
        { i: 'ct-2', x: 5, y: 0, w: 5, h: 16 },
      ] as Layout,
    }
  }

  it('moves an instance into the target container as a new tab and activates it there', () => {
    const ws = twoContainerWorkspace()
    const next = moveInstanceToContainer(ws, 'a', 'ct-2')

    const moved = next.panels.find((p) => p.id === 'a')
    expect(moved?.containerId).toBe('ct-2')
    const target = next.containers.find((c) => c.id === 'ct-2')
    expect(target?.memberIds).toEqual(['c', 'a'])
    expect(target?.activeId).toBe('a')
  })

  it('removes the tab from the source container (source survives if other members remain)', () => {
    const ws = twoContainerWorkspace()
    const next = moveInstanceToContainer(ws, 'a', 'ct-2')

    const source = next.containers.find((c) => c.id === 'ct-1')
    expect(source?.memberIds).toEqual(['b'])
    expect(source?.activeId).toBe('b') // 'a' 曾是激活 tab，移出后顺移到剩下的 'b'
    expect(next.layout).toHaveLength(2) // 源容器还在，layout 不删
  })

  it('collapses the source container and removes its layout item when it becomes empty', () => {
    const ws = twoContainerWorkspace()
    const next = moveInstanceToContainer(ws, 'c', 'ct-1') // ct-2 只有一个成员 'c'

    expect(next.containers.find((c) => c.id === 'ct-2')).toBeUndefined()
    expect(next.layout.find((l: Layout[number]) => l.i === 'ct-2')).toBeUndefined()
    expect(next.layout).toHaveLength(1)
  })

  it('is a no-op when the instance is already in the target container', () => {
    const ws = twoContainerWorkspace()
    const next = moveInstanceToContainer(ws, 'a', 'ct-1')
    expect(next).toBe(ws)
  })

  it('is a no-op for an unknown instance or target container id', () => {
    const ws = twoContainerWorkspace()
    expect(moveInstanceToContainer(ws, 'does-not-exist', 'ct-2')).toBe(ws)
    expect(moveInstanceToContainer(ws, 'a', 'does-not-exist')).toBe(ws)
  })
})

describe('splitInstanceToNewContainer', () => {
  it('pulls a tab out into a brand-new container with a fresh layout item', () => {
    const ws: TransitionableWorkspace = {
      panels: [panel('a', FOOTPRINT, 'ct-1'), panel('b', CHART, 'ct-1')],
      containers: [container('ct-1', ['a', 'b'], 'a')],
      layout: [{ i: 'ct-1', x: 0, y: 0, w: 5, h: 16 }] as Layout,
    }
    const next = splitInstanceToNewContainer(ws, 'b')

    const moved = next.panels.find((p) => p.id === 'b')
    expect(moved).toBeDefined()
    const newContainer = next.containers.find((c) => c.memberIds.includes('b'))
    expect(newContainer).toBeDefined()
    expect(newContainer?.id).not.toBe('ct-1')
    expect(newContainer?.memberIds).toEqual(['b'])
    expect(newContainer?.activeId).toBe('b')
    expect(moved?.containerId).toBe(newContainer?.id)

    // 源容器保留剩下的成员
    const source = next.containers.find((c) => c.id === 'ct-1')
    expect(source?.memberIds).toEqual(['a'])

    // layout 新增一个 item 指向新容器，原 item 还在
    expect(next.layout).toHaveLength(2)
    expect(next.layout.some((l: Layout[number]) => l.i === newContainer?.id)).toBe(true)
    expect(next.layout.some((l: Layout[number]) => l.i === 'ct-1')).toBe(true)
  })

  it('reassigns the source container activeId when the split tab was active', () => {
    const ws: TransitionableWorkspace = {
      panels: [panel('a', FOOTPRINT, 'ct-1'), panel('b', CHART, 'ct-1')],
      containers: [container('ct-1', ['a', 'b'], 'a')],
      layout: [{ i: 'ct-1', x: 0, y: 0, w: 5, h: 16 }] as Layout,
    }
    const next = splitInstanceToNewContainer(ws, 'a')
    const source = next.containers.find((c) => c.id === 'ct-1')
    expect(source?.activeId).toBe('b')
  })

  it('is a no-op when the tab is already alone in its container', () => {
    const ws = oneContainerWorkspace()
    const next = splitInstanceToNewContainer(ws, 'footprint-a')
    expect(next).toBe(ws)
  })

  it('is a no-op for an unknown instance id', () => {
    const ws = oneContainerWorkspace()
    const next = splitInstanceToNewContainer(ws, 'does-not-exist')
    expect(next).toBe(ws)
  })
})

describe('updateInstanceConfig', () => {
  it('replaces the config of the targeted instance, leaving other instances untouched', () => {
    const ws: TransitionableWorkspace = {
      panels: [panel('chart-1', CHART, 'ct-1'), panel('footprint-a', FOOTPRINT, 'ct-2')],
      containers: [container('ct-1', ['chart-1']), container('ct-2', ['footprint-a'])],
      layout: [] as Layout,
    }
    const nextConfig = { indicators: [{ id: 'ind-1', indicatorId: 'sma', params: { period: 20 } }] }
    const next = updateInstanceConfig(ws, 'chart-1', nextConfig)
    expect(next.panels.find((p) => p.id === 'chart-1')?.config).toEqual(nextConfig)
    expect(next.panels.find((p) => p.id === 'footprint-a')?.config).toEqual({})
  })

  it('does not mutate the input workspace (returns a new object)', () => {
    const ws = oneContainerWorkspace()
    const next = updateInstanceConfig(ws, 'footprint-a', { foo: 'bar' })
    expect(next).not.toBe(ws)
    expect(ws.panels[0].config).toEqual({})
  })

  it('is a no-op for an unknown instance id', () => {
    const ws = oneContainerWorkspace()
    const next = updateInstanceConfig(ws, 'does-not-exist', { foo: 'bar' })
    expect(next).toBe(ws)
  })
})

describe('updateActiveWorkspaceTheme', () => {
  it('changes only the active workspace and preserves independent theme and filter state', () => {
    const first = {
      id: 'workspace-a',
      theme: 'dark' as const,
      filters: { symbols: ['AAPL'] },
    }
    const second = {
      id: 'workspace-b',
      theme: 'light' as const,
      filters: { symbols: ['BTC-USDT'] },
    }

    const next = updateActiveWorkspaceTheme([first, second], 'workspace-b', 'tv')

    expect(next.map(({ id, theme, filters }) => ({ id, theme, filters }))).toEqual([
      { id: 'workspace-a', theme: 'dark', filters: { symbols: ['AAPL'] } },
      { id: 'workspace-b', theme: 'tv', filters: { symbols: ['BTC-USDT'] } },
    ])
    expect(next[0]).toBe(first)
    expect(next[1]).not.toBe(second)
  })

  it('does not change any workspace when the active id is absent', () => {
    const workspaces = [
      { id: 'workspace-a', theme: 'dark' as const },
      { id: 'workspace-b', theme: 'light' as const },
    ]

    const next = updateActiveWorkspaceTheme(workspaces, 'missing', 'tv')

    expect(next).toEqual(workspaces)
    expect(next[0]).toBe(workspaces[0])
    expect(next[1]).toBe(workspaces[1])
  })
})
