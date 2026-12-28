// SPDX-License-Identifier: AGPL-3.0-only
import { animate, type AnimationPlaybackControls } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { gentle } from '../../styles/motion'
import type { WorkspaceLayout } from '../model'

// 松手后各格子的位置过渡（#1840）：FLIP（First, Last, Invert, Play）。落下去之前先量一遍每格的位置，
// 布局换完、浏览器画出来之前（layout effect）再量一遍，把每格从旧位置「倒回去」，再用 gentle 弹簧放开。
// 切出来的新格子没有旧位置，借它里面那个面板原来所在格子的位置出发；量不到的格子不动画。
// 只在落下去那一次做：分隔线拖动、窗口缩放改变的位置不走这里。
// 最大化 / 还原（#2747）：入口很多（标题栏按钮、双击、快捷键、搜索），不逐个包 flip；钩子自己记着上一次排好后每格的位置，
// 发现 maximizedPaneId 变了就拿它当起点。最大化时那一格从原位置长到满屏；还原时它缩回原位，刚显出来的兄弟格子从 0.985 淡入落位。

type Box = { left: number; top: number; width: number; height: number }
type Snapshot = { panes: Map<string, Box>; widgets: Map<string, Box> }

// 每个格子眼下正在放的动画：连着两次落下时，新的要先取消旧的，旧的收尾也不能清掉新的 transform。
const running = new WeakMap<HTMLElement, AnimationPlaybackControls>()

const boxOf = (element: Element): Box => {
  const { left, top, width, height } = element.getBoundingClientRect()
  return { left, top, width, height }
}
const activeWidgetId = (layout: WorkspaceLayout, paneId: string) => {
  const pane = layout.panes.find((item) => item.id === paneId)
  return pane?.widgets[pane.activeWidgetIndex]?.id
}

// 排好之后每格的位置。有格子还在放动画时它的位置带着 transform，不记，沿用上一次的。
function measure(host: HTMLElement, layout: WorkspaceLayout, previous: Snapshot | null): Snapshot {
  const panes = new Map<string, Box>()
  const widgets = new Map<string, Box>()
  for (const slot of host.querySelectorAll<HTMLElement>('[data-pane-id]')) {
    const id = slot.dataset.paneId!
    const box = running.has(slot) ? previous?.panes.get(id) : boxOf(slot)
    if (!box || box.width <= 0 || box.height <= 0) continue
    panes.set(id, box)
    for (const widget of layout.panes.find((pane) => pane.id === id)?.widgets ?? []) widgets.set(widget.id, box)
  }
  return { panes, widgets }
}

/** 返回 flip(move)：先量旧位置再执行 move（改布局，返回动没动成）；布局换完后这个钩子就让各格子从旧位置滑到新位置。 */
export function usePaneFlip(
  root: RefObject<HTMLElement | null>,
  layout: WorkspaceLayout,
  workspaceId: string,
): (move: () => boolean) => void {
  const before = useRef<Snapshot | null>(null)
  const layoutRef = useRef(layout)
  const settled = useRef<Snapshot | null>(null)
  const maximizedBefore = useRef(layout.maximizedPaneId)
  const workspaceBefore = useRef(workspaceId)
  useLayoutEffect(() => {
    const previousLayout = layoutRef.current
    layoutRef.current = layout
    const host = root.current
    // 换了工作区：旧工作区的位置不能当起点（那是另一套格子），整套重记；工作区之间的过渡在 WorkspaceCanvas 里整块做。
    const switched = workspaceBefore.current !== workspaceId
    workspaceBefore.current = workspaceId
    const maximizeChanged = !switched && maximizedBefore.current !== layout.maximizedPaneId
    maximizedBefore.current = layout.maximizedPaneId
    if (switched) before.current = null
    const snapshot = before.current ?? (maximizeChanged ? settled.current : null)
    before.current = null
    if (!host) return
    if (!snapshot) {
      settled.current = measure(host, layout, settled.current)
      return
    }
    // 先把还在放的旧动画取消、transform 清掉再量：量出来的才是新布局里的真实位置（旧的起点已经在 snapshot 里，是落下前一刻看到的位置）。
    for (const slot of host.querySelectorAll<HTMLElement>('[data-pane-id]')) {
      running.get(slot)?.cancel()
      running.delete(slot)
      slot.style.transform = ''
      slot.style.transformOrigin = ''
      slot.style.opacity = ''
    }
    settled.current = measure(host, layout, null)
    for (const slot of host.querySelectorAll<HTMLElement>('[data-pane-id]')) {
      const id = slot.dataset.paneId!
      const widgetId = activeWidgetId(layout, id)
      const from = snapshot.panes.get(id) ?? (widgetId ? snapshot.widgets.get(widgetId) : undefined)
      const to = boxOf(slot)
      if (to.width <= 0 || to.height <= 0) continue
      if (!from) {
        // 最大化还原时刚显出来的兄弟格子：没有旧位置，原地轻落（scale 0.985，gamefeel §1「底层后退」的反向）。
        if (maximizeChanged && previousLayout.maximizedPaneId !== null) {
          const controls = animate(slot, { opacity: [0, 1], scale: [0.985, 1] }, gentle)
          running.set(slot, controls)
          void controls.then(() => {
            if (running.get(slot) !== controls) return
            running.delete(slot)
            slot.style.opacity = ''
            slot.style.transform = ''
            settled.current = measure(host, layoutRef.current, settled.current)
          })
        }
        continue
      }
      const dx = from.left - to.left
      const dy = from.top - to.top
      const sx = from.width / to.width
      const sy = from.height / to.height
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.005 && Math.abs(sy - 1) < 0.005) continue
      slot.style.transformOrigin = '0 0'
      const controls = animate(slot, { x: [dx, 0], y: [dy, 0], scaleX: [sx, 1], scaleY: [sy, 1] }, gentle)
      running.set(slot, controls)
      void controls.then(() => {
        if (running.get(slot) !== controls) return
        running.delete(slot)
        slot.style.transform = ''
        slot.style.transformOrigin = ''
        settled.current = measure(host, layoutRef.current, settled.current)
      })
    }
  }, [layout, root, workspaceId])
  // 窗口缩放、侧栏开合不改 layout 却改了每格位置：宿主尺寸变了就重记，免得之后最大化从旧像素起跳。
  useEffect(() => {
    const host = root.current
    if (!host) return
    const observer = new ResizeObserver(() => {
      settled.current = measure(host, layoutRef.current, settled.current)
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [root])
  return (move) => {
    const host = root.current
    if (!host) {
      move()
      return
    }
    const panes = new Map<string, Box>()
    const widgets = new Map<string, Box>()
    for (const slot of host.querySelectorAll<HTMLElement>('[data-pane-id]')) {
      const id = slot.dataset.paneId!
      const box = boxOf(slot)
      panes.set(id, box)
      for (const widget of layoutRef.current.panes.find((pane) => pane.id === id)?.widgets ?? [])
        widgets.set(widget.id, box)
    }
    before.current = { panes, widgets }
    // 没动成（放不下、拖在原地）就不留着旧位置，免得下一次别的布局变化被当成这次的过渡。
    if (!move()) before.current = null
  }
}
