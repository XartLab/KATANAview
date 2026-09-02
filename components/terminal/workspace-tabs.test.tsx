// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceTabs } from './workspace-tabs'
import type { Workspace } from './dashboard'
import type { SavedView } from '@/lib/saved-views'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const workspace: Workspace = {
  id: 'ws-1',
  name: '主工作台',
  panels: [],
  containers: [],
  layout: [],
  theme: 'dark',
  filters: {},
  universe: 'all',
}

const savedView: SavedView = {
  id: 'view-1',
  name: '盘中复盘',
  createdAt: '2026-09-02T00:00:00.000Z',
  updatedAt: '2026-09-02T00:00:00.000Z',
  snapshot: {
    panels: [],
    containers: [],
    layout: [],
    theme: 'dark',
    filters: {},
    universe: 'all',
    templateId: 'intraday-overview',
    templateFamily: 'market-monitor',
  },
}

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  document.body.querySelectorAll('[data-base-ui-portal], .ws-template-menu').forEach((node) => node.remove())
})

describe('workspace tabs migration controls', () => {
  it('saves, loads, and deletes views through the visible controls', async () => {
    const onSaveView = vi.fn()
    const onLoadView = vi.fn()
    const onDeleteView = vi.fn()

    await act(async () => root.render(
      <WorkspaceTabs
        workspaces={[workspace]}
        activeId={workspace.id}
        onSwitch={vi.fn()}
        onAdd={vi.fn()}
        onClose={vi.fn()}
        onRename={vi.fn()}
        savedViews={[savedView]}
        onSaveView={onSaveView}
        onLoadView={onLoadView}
        onDeleteView={onDeleteView}
      />,
    ))

    expect(host.querySelector('[aria-label="保存当前视图"]')).toBeTruthy()
    expect(host.querySelector('[aria-label="打开保存视图"]')).toBeTruthy()

    await act(async () => (host.querySelector<HTMLButtonElement>('[aria-label="保存当前视图"]')!).click())
    await act(async () => (host.querySelector<HTMLButtonElement>('[aria-label="确认保存视图"]')!).click())
    expect(onSaveView).toHaveBeenCalledWith('主工作台')

    await act(async () => (host.querySelector<HTMLButtonElement>('[aria-label="打开保存视图"]')!).click())
    await act(async () => (host.querySelector<HTMLButtonElement>('[role="menuitem"]')!).click())
    expect(onLoadView).toHaveBeenCalledWith(savedView)

    await act(async () => (host.querySelector<HTMLButtonElement>('[aria-label="打开保存视图"]')!).click())
    await act(async () => (host.querySelector<HTMLButtonElement>('[aria-label="删除 盘中复盘"]')!).click())
    expect(onDeleteView).toHaveBeenCalledWith('view-1')
  })

  it('keeps the template picker discoverable at a narrow viewport', async () => {
    window.innerWidth = 390
    const onAdd = vi.fn()
    await act(async () => root.render(
      <WorkspaceTabs
        workspaces={[workspace]}
        activeId={workspace.id}
        onSwitch={vi.fn()}
        onAdd={onAdd}
        onClose={vi.fn()}
        onRename={vi.fn()}
        savedViews={[]}
        onSaveView={vi.fn()}
        onLoadView={vi.fn()}
        onDeleteView={vi.fn()}
      />,
    ))

    await act(async () => (host.querySelector<HTMLButtonElement>('[aria-label="新建工作区"]')!).click())
    expect(document.querySelector('[role="dialog"]')).toBeTruthy()
    expect(document.body.textContent).toContain('ETF 资产监控')
    expect(document.body.textContent).toContain('外汇工作台')
    expect(document.body.textContent).toContain('商品工作台')
  })
})
