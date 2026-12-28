// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY, type StoragePort } from '../model'
import { createDragStore, trackPaneDrag } from './pane-drag'
import { createConsoleController } from '../store'

// 拖面板的指针跟踪（#1840）：拖过以后吞掉浏览器补的那一个 click，下一次按下撤掉。
// stop 只执行一次（#2280）：下一次按下会先调上一次的 stop（WorkspaceCanvas 的 stopDrag），再挂一次「吞 click」就把这次按下的 click 吞了。

const memory = (): StoragePort => {
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

// 控制器在换上假 window 之前建好：它建的时候看到有 window 就往 window、document 上挂监听（窗口锁），假的接不住。拖动不落到格子上，用不到它。
const controller = createConsoleController(memory())

/** 单测环境没有 DOM：window 用一个 EventTarget，指针事件是带上坐标与 pointerId 的普通事件。 */
const pointer = (type: string, x = 0, y = 0) => Object.assign(new Event(type), { pointerId: 1, clientX: x, clientY: y })
/** 派一个 click，返回它有没有被吞掉（preventDefault）。 */
const clickSwallowed = () => {
  const click = new Event('click', { cancelable: true })
  window.dispatchEvent(click)
  return click.defaultPrevented
}

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', {
    documentElement: { classList: { add: () => {}, remove: () => {} } },
    elementFromPoint: () => null,
  })
})
afterEach(() => void vi.unstubAllGlobals())

function startDrag() {
  const host = {
    setPointerCapture: () => {},
    hasPointerCapture: () => false,
    releasePointerCapture: () => {},
    contains: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  } as unknown as HTMLElement
  const stop = trackPaneDrag({
    start: { event: pointer('pointerdown') as unknown as PointerEvent, host },
    store: createDragStore(),
    controller,
    workspaceId: controller.store.state.workspace.activeWorkspaceId,
    source: { widgetId: 'w', label: '图表', fromTab: false, paneId: 'p1', index: 0 },
    onDrop: () => {},
  })
  // 拖过 4px 才算开始拖
  window.dispatchEvent(pointer('pointermove', 20, 0))
  return stop
}

describe('trackPaneDrag 的 stop', () => {
  it('拖过以后停下：吞掉接着来的一个 click，只吞一个', () => {
    const stop = startDrag()
    stop()
    expect(clickSwallowed()).toBe(true)
    expect(clickSwallowed()).toBe(false)
  })

  it('第二次调 stop 不再挂上吞 click：下一次按下之后的 click 照常送到', () => {
    const stop = startDrag()
    stop()
    // 下一次按下：先撤掉上一次留下的吞 click，WorkspaceCanvas 接着又调一遍上一次的 stop
    window.dispatchEvent(pointer('pointerdown'))
    stop()
    expect(clickSwallowed()).toBe(false)
  })
})
