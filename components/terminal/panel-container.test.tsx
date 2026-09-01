// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PANEL_META, type PanelContext, type PanelInstance } from './panel-registry'
import type * as PanelRegistryModule from './panel-registry'
import { PanelContainer } from './panel-container'
import type { ContainerState } from './panel-container-state'

vi.mock('./panel-registry', async (importOriginal) => {
  const actual = await importOriginal<typeof PanelRegistryModule>()
  return { ...actual, renderPanel: vi.fn(() => null) }
})


const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const ctx = {
  quotes: [],
  indices: [],
  news: [],
  predictions: [],
  groupQuotes: { A: 'AAPL', B: null, C: null, D: null },
  onSelect: vi.fn(),
  executionGateway: {},
} as unknown as PanelContext

function instance(id: string, type: PanelInstance['type'], containerId: string): PanelInstance {
  return { id, type, containerId, group: null, config: {} }
}

function container(id: string, memberIds: string[], activeId = memberIds[0]): ContainerState {
  return { id, memberIds, activeId }
}

function menuItems(): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'))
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
  document.body.querySelectorAll('[data-base-ui-portal]').forEach((node) => node.remove())
})

describe('PanelContainer Base UI menus', () => {
  it('opens add and tab menus and dispatches move/split actions', async () => {
    const first = instance('p1', 'watchlist', 'c1')
    const second = instance('p2', 'heatmap', 'c1')
    const target = instance('p3', 'chart', 'c2')
    const onAddTab = vi.fn()
    const onMoveTab = vi.fn()
    const onSplitTab = vi.fn()

    await act(async () =>
      root.render(
        <PanelContainer
          container={container('c1', ['p1', 'p2'])}
          instances={[first, second]}
          allContainers={[container('c1', ['p1', 'p2']), container('c2', ['p3'])]}
          allPanels={[first, second, target]}
          ctx={ctx}
          onSetActiveTab={vi.fn()}
          onCloseTab={vi.fn()}
          onAddTab={onAddTab}
          onMoveTab={onMoveTab}
          onSplitTab={onSplitTab}
        />,
      ),
    )

    const addButton = host.querySelector<HTMLButtonElement>('button[aria-label="新增标签页"]')!
    await act(async () => addButton.click())
    expect(menuItems().length).toBeGreaterThan(0)
    await act(async () => menuItems()[0].click())
    expect(onAddTab).toHaveBeenCalledTimes(1)

    const tabMenu = host.querySelector<HTMLButtonElement>('button[aria-label="标签页菜单：自选股"]')!
    await act(async () => tabMenu.click())
    expect(menuItems().some((item) => item.textContent?.includes('移到其他容器'))).toBe(true)

    const moveItem = menuItems().find((item) => item.textContent?.includes('移到其他容器'))!
    await act(async () => moveItem.click())
    const targetItem = menuItems().find((item) => item.textContent?.includes('图表'))!
    expect(targetItem).toBeDefined()
    await act(async () => targetItem.click())
    expect(onMoveTab).toHaveBeenCalledWith('p1', 'c2')

    await act(async () => tabMenu.click())
    const splitItem = menuItems().find((item) => item.textContent?.includes('拆出新容器'))!
    await act(async () => splitItem.click())
    expect(onSplitTab).toHaveBeenCalledWith('p1')
  })

  it('keeps disabled Base UI items unfocusable and preserves tab keyboard activation', async () => {
    const panel = instance('p1', 'watchlist', 'c1')
    const onSetActiveTab = vi.fn()

    await act(async () =>
      root.render(
        <PanelContainer
          container={container('c1', ['p1'])}
          instances={[panel]}
          allContainers={[container('c1', ['p1'])]}
          allPanels={[panel]}
          ctx={ctx}
          onSetActiveTab={onSetActiveTab}
          onCloseTab={vi.fn()}
          onAddTab={vi.fn()}
          onMoveTab={vi.fn()}
          onSplitTab={vi.fn()}
        />,
      ),
    )

    const tab = host.querySelector<HTMLElement>('[role="tab"]')!
    const tabActivation = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    await act(async () => tab.dispatchEvent(tabActivation))
    expect(onSetActiveTab).toHaveBeenCalledTimes(1)
    expect(tabActivation.defaultPrevented).toBe(true)

    const menuButton = host.querySelector<HTMLButtonElement>('button[aria-label="标签页菜单：自选股"]')!
    const childKey = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    await act(async () => menuButton.dispatchEvent(childKey))
    expect(onSetActiveTab).toHaveBeenCalledTimes(1)

    await act(async () => menuButton.click())
    const disabledItems = menuItems().filter((item) => item.hasAttribute('data-disabled'))
    expect(disabledItems.length).toBe(2)
    expect(disabledItems.every((item) => item.getAttribute('tabindex') !== '0')).toBe(true)
    expect(host.textContent).toContain(PANEL_META.watchlist.label)
  })
})
