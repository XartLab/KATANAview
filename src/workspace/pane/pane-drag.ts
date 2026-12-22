// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { movePanel, type WorkspaceState } from '../model'
import { splitterTuning } from '../../styles/motion'
import { dropZoneAt, DRAG_START_PX, type DropZone } from './pane-drop'
import { paneTabGap, tabIndexAfterMove, tabInsertGap } from './pane-tabs'
import { splitRects } from './split-tree'
import type { ConsoleController } from '../store'

// 拖面板标题（或格子头部的面板标签）重排布局（#1840）。这里只管指针：按下 → 拖过 4px 开始 → 指针下的格子分五区、算落点预览 → 松手落下 / Esc 取消。
// 拖动期间布局一点没动（预览只是画在上面的一块），所以取消不用还原。拖动状态放在一个小 store 里，只有 PaneDropOverlay 订阅，
// 指针每动一下不会让整个工作区重渲染。落下去走 controller.movePanel（界面与 Agent 共用的那个动作）。

/** 落点预览块的位置与大小（视口坐标）。 */
export type PreviewRect = { left: number; top: number; width: number; height: number }
/** size 是目标格子眼下的像素宽高（movePanel 拿它判断放不放得下）。 */
export type DragTarget = {
  paneId: string
  zone: DropZone
  /** 并成标签时插在第几个（同一格里是调完以后的位置）；不给就排在末尾。 */
  index?: number
  /** 落在标签条上：预览画的是一条插入线（rect 是那条线），不是一块格子。 */
  insert?: boolean
  size: { width: number; height: number }
  rect: PreviewRect
}
/** 拖动中的样子：ghost 的标题与位置（视口坐标）、眼下指着哪个落点（放不下、拖在原地、不在格子上都是 null）。 */
export type DragState = { label: string; x: number; y: number; target: DragTarget | null }

export const createDragStore = () => createStore<DragState | null>(null)
export type DragStore = ReturnType<typeof createDragStore>

/** 插入线的粗细（px）：2，跟落点预览块的描边同粗（#1840）。 */
const LINE_PX = 2

/** 开始拖的地方：头部和标签；里面的按钮、输入框、工具条、标签的关闭叉不算。 */
const CONTROLS = 'button,input,select,textarea,[role="button"],.kc-tool-slot,.kc-widget-tab-close'

export type DragStart = {
  /** 按下去的那个事件（捕获阶段），host 是接着拿指针捕获、挂事件的元素（工作区画布）。 */
  event: PointerEvent
  host: HTMLElement
}

/** 这次按下能不能开始拖：左键、主指针、落在某个格子的头部或标签上（不在里面的控件上）；返回被拖的格子与标签序号。 */
export function dragOrigin(event: PointerEvent): { paneId: string; index: number | null } | null {
  if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return null
  const slot = event.target.closest<HTMLElement>('[data-pane-id]')
  const tab = event.target.closest<HTMLElement>('.kc-widget-tab')
  if (
    !slot ||
    (!tab && !event.target.closest('.kc-panel-header, .kc-pane-toolrow')) ||
    event.target.closest(CONTROLS)
  ) {
    return null
  }
  // 页签在格子里的序号：放不下的页签收进了「…」，它在标签条里排第几不等于它是格子里第几个（#2357）。
  return { paneId: slot.dataset.paneId!, index: tab ? Number(tab.dataset.index) : null }
}

export type PaneDragOptions = {
  start: DragStart
  store: DragStore
  controller: ConsoleController
  workspaceId: string
  /**
   * 被拖的面板：按头部拖是格子里当前的，按标签拖是那个标签的。
   * place 给了就是从面板目录拖来的新面板（#2280，catalog-drop.ts）：预览问它落下后的样子，widgetId 是它预览用的 id；不给就是 movePanel。
   */
  source: {
    widgetId: string
    label: string
    fromTab: boolean
    paneId: string
    index: number
    place?: (
      state: WorkspaceState,
      paneId: string,
      zone: DropZone,
      newPaneId: string,
      options: { size: { width: number; height: number }; index?: number },
    ) => WorkspaceState
  }
  /** 真开始拖了（拖过 4px）：从目录拖时收起菜单。 */
  onStart?: () => void
  /** 松手落在有效的落点上。 */
  onDrop: (target: DragTarget) => void
}

/**
 * 跟踪这一次按下：没拖过 4px 就是一次点击（点标签切换该标签），拖过了才进入拖动。返回取消函数（换工作区、卸载时用）。
 * 事件挂在 window 上，开始拖时再让 host 捕获指针，指针移到 iframe 或窗口外也照样收得到。
 */
export function trackPaneDrag({
  start,
  store,
  controller,
  workspaceId,
  source,
  onStart,
  onDrop,
}: PaneDragOptions): () => void {
  const { event: down, host } = start
  let started = false

  const targetAt = (x: number, y: number): DragTarget | null => {
    const element = document.elementFromPoint(x, y)
    const slot = element?.closest<HTMLElement>('[data-pane-id]')
    if (!slot || !host.contains(slot)) return null
    const bar = element?.closest<HTMLElement>('.kc-widget-tabs')
    const box = slot.getBoundingClientRect()
    const paneId = slot.dataset.paneId!
    // 落在标签条上 = 插进指针所在的那条缝（越过相邻标签的中线才算过它）；别处按位置分五区。
    const tabRects = bar ? Array.from(bar.children, (child) => child.getBoundingClientRect()) : []
    const gap = bar
      ? tabInsertGap(
          tabRects.map((rect) => rect.left + rect.width / 2),
          x,
        )
      : undefined
    // 条上只画了排得下的页签：缝换算成格子里的缝，被收进「…」的页签排在最后一个可见页签的后面。
    const shown = bar ? Array.from(bar.children, (child) => Number((child as HTMLElement).dataset.index)) : []
    const slotGap = gap === undefined ? undefined : paneTabGap(shown, gap)
    const index =
      slotGap === undefined ? undefined : paneId === source.paneId ? tabIndexAfterMove(source.index, slotGap) : slotGap
    const zone = bar ? 'center' : dropZoneAt(x - box.left, y - box.top, box.width, box.height)
    // 放不放得下、动不动得了，问的就是松手后要执行的那个函数：跟它不一致的预览不会出现。
    const state = controller.store.state.workspace
    const size = { width: box.width, height: box.height }
    const options = { size, ...(index === undefined ? {} : { index }) }
    const next = source.place
      ? source.place(state, paneId, zone, 'p-preview', options)
      : movePanel(state, source.widgetId, paneId, zone, 'p-preview', options)
    if (next === state) return null
    if (bar && gap !== undefined) {
      // 插入线画在那条缝里（两个标签之间、或者首尾），不出标签条。
      const barBox = bar.getBoundingClientRect()
      const before = tabRects[gap - 1]
      const after = tabRects[gap]
      const seam = before && after ? (before.right + after.left) / 2 : (before?.right ?? after?.left ?? barBox.left)
      const left = Math.min(Math.max(seam - LINE_PX / 2, barBox.left), barBox.right - LINE_PX)
      return {
        paneId,
        zone,
        index: index!,
        insert: true,
        size,
        rect: { left, top: barBox.top, width: LINE_PX, height: barBox.height },
      }
    }
    // 预览就是松手后的样子：真把这一步走一遍（movePanel 对着当前状态算出新的分格树），再摊进画布的矩形里。
    // 不能只拿目标格子切一半：被拖的面板原来的格子收掉以后，目标格子常常跟着变大。
    const layout = next.workspaces.find((item) => item.id === workspaceId)?.layout
    const landed = layout?.panes.find((pane) => pane.widgets.some((widget) => widget.id === source.widgetId))
    const canvas = host.getBoundingClientRect()
    const place =
      layout &&
      landed &&
      splitRects(
        layout.tree,
        { x: canvas.left, y: canvas.top, width: canvas.width, height: canvas.height },
        splitterTuning.gapPx,
      ).get(landed.id)
    if (!place) return null
    return {
      paneId,
      zone,
      size,
      rect: { left: place.x, top: place.y, width: place.width, height: place.height },
    }
  }

  const show = (x: number, y: number) => {
    store.setState(() => ({ label: source.label, x, y, target: targetAt(x, y) }))
  }

  // 拖完以后浏览器还会补一个 click（落在头部、标签上，会切标签、触发双击最大化）：吞掉。click 比 pointerup 晚多久不定，
  // 不用定时器兜底，而是留着直到下一次 pointerdown（下一个 click 一定跟着新的按下）才撤。只吞一个：
  // 拖完没补 click 时，接下来用键盘触发的 click（回车按钮）不带 pointerdown，不能被吞。
  const CAPTURE = { capture: true } as const
  const swallowClick = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
    releaseClick()
  }
  // 加挂与撤掉都写 { capture: true } 对象形式：Node 22.23 的 EventTarget 不认 removeEventListener 的布尔第三参（实测：
  // add(…, true) 后 remove(…, true) 撤不掉，remove(…, { capture: true }) 才撤得掉，2026-11-26，#2349），单测里「只吞一个」因此红；
  // 浏览器两种写法等价，统一写对象形式。
  const releaseClick = () => {
    window.removeEventListener('click', swallowClick, CAPTURE)
    window.removeEventListener('pointerdown', releaseClick, CAPTURE)
  }

  // 只停一次：下一次按下会先调上一次的 stop（WorkspaceCanvas 的 stopDrag），上一次拖过的话再调一遍会重新挂上「吞掉 click」，
  // 把这次按下的 click 吞掉（#2280：Esc 取消一次从目录的拖动后，再点目录项不新开面板，2026-11-23 实测）。
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onCancel, true)
    window.removeEventListener('keydown', onKey, true)
    document.documentElement.classList.remove('is-pane-dragging')
    store.setState(() => null)
    if (host.hasPointerCapture(down.pointerId)) host.releasePointerCapture(down.pointerId)
    if (started) {
      window.addEventListener('click', swallowClick, CAPTURE)
      window.addEventListener('pointerdown', releaseClick, CAPTURE)
    }
  }

  function onMove(event: PointerEvent) {
    if (event.pointerId !== down.pointerId) return
    if (!started) {
      if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < DRAG_START_PX) return
      onStart?.()
      started = true
      host.setPointerCapture(down.pointerId)
      document.documentElement.classList.add('is-pane-dragging')
    }
    show(event.clientX, event.clientY)
  }
  function onUp(event: PointerEvent) {
    if (event.pointerId !== down.pointerId) return
    const target = started ? targetAt(event.clientX, event.clientY) : null
    const wasDrag = started
    stop()
    if (!wasDrag) {
      if (source.fromTab) controller.selectWidgetTab(workspaceId, source.paneId, source.index)
      return
    }
    if (target) onDrop(target)
  }
  function onCancel(event: PointerEvent) {
    if (event.pointerId === down.pointerId) stop()
  }
  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !started) return
    // Esc 只用来取消这次拖动，不再往下传（不然会顺带关掉菜单、对话框）。
    event.preventDefault()
    event.stopImmediatePropagation()
    stop()
  }

  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onCancel, true)
  window.addEventListener('keydown', onKey, true)
  return stop
}
