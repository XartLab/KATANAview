// SPDX-License-Identifier: AGPL-3.0-only
import { animate, type AnimationPlaybackControls } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { gentle } from '../../styles/motion'
import type { WorkspaceLayout } from '../model'
import { visualBoxFromTransform, type Box, type TransformOriginMode } from './pane-motion'

// 松手后各格子的位置过渡（#1840）：FLIP（First, Last, Invert, Play）。落下去之前先量一遍每格的位置，
// 布局换完、浏览器画出来之前（layout effect）再量一遍，把每格从旧位置「倒回去」，再用 gentle 弹簧放开。
// 切出来的新格子没有旧位置，借它里面那个面板原来所在格子的位置出发；量不到的格子不动画。
// 只在落下去那一次做：分隔线拖动、窗口缩放改变的位置不走这里。
// 最大化 / 还原（#2747）：入口很多（标题栏按钮、双击、快捷键、搜索），不逐个包 flip；钩子自己记着上一次排好后每格的位置，
// 发现 maximizedPaneId 变了就拿它当起点；若上一次最大化或还原还在半路，按打断那一刻的 transform 算出真实可见位置再接着走（#2806）。
// 最大化时那一格从原位置长到满屏；还原时它缩回原位，刚显出来的兄弟格子从 0.985 淡入落位。

type Snapshot = { panes: Map<string, Box>; widgets: Map<string, Box>; opacities?: Map<string, number> }
type Running = { controls: AnimationPlaybackControls; origin: TransformOriginMode }

// 每个格子眼下正在放的动画：连着两次落下或中途打断最大化/还原时，新的要先量出当前可见位置再取消旧的，旧收尾也不能清掉新的样式。
const running = new WeakMap<HTMLElement, Running>()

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

// layout effect 执行时浏览器已提交新布局，直接读 getBoundingClientRect 会把旧 transform 叠到新布局上；
// 对仍在动画中的格子，用上一次排好后的布局框乘以当前计算样式里的 transform，得到打断瞬间的真实视觉位置。
function captureLiveSnapshot(
  host: HTMLElement,
  previousLayout: WorkspaceLayout,
  base: Snapshot | null,
): Snapshot | null {
  if (!base) return null
  const panes = new Map(base.panes)
  const widgets = new Map(base.widgets)
  const opacities = new Map<string, number>()
  for (const slot of host.querySelectorAll<HTMLElement>('[data-pane-id]')) {
    const active = running.get(slot)
    if (!active) continue
    const id = slot.dataset.paneId!
    const settledBox = base.panes.get(id)
    if (!settledBox) continue
    const style = getComputedStyle(slot)
    const liveBox = visualBoxFromTransform(settledBox, style.transform, active.origin)
    panes.set(id, liveBox)
    for (const widget of previousLayout.panes.find((pane) => pane.id === id)?.widgets ?? [])
      widgets.set(widget.id, liveBox)
    const opacity = Number.parseFloat(style.opacity)
    if (Number.isFinite(opacity) && opacity < 0.995) opacities.set(id, Math.max(0, opacity))
  }
  return { panes, widgets, opacities }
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
    if (!host) {
      before.current = null
      return
    }
    const fallback = maximizeChanged ? captureLiveSnapshot(host, previousLayout, settled.current) : null
    const snapshot = before.current ?? fallback
    before.current = null
    if (!snapshot) {
      settled.current = measure(host, layout, settled.current)
      return
    }
    // 先把还在放的旧动画取消、transform 清掉再量：量出来的才是新布局里的真实位置（旧的起点已经在 snapshot 里，是打断那一刻看到的位置）。
    for (const slot of host.querySelectorAll<HTMLElement>('[data-pane-id]')) {
      running.get(slot)?.controls.cancel()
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
          running.set(slot, { controls, origin: 'center' })
          void controls.then(() => {
            if (running.get(slot)?.controls !== controls) return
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
      const fromOpacity = snapshot.opacities?.get(id)
      const fadeFrom = fromOpacity !== undefined && fromOpacity < 0.995 ? fromOpacity : null
      const needsGeometry =
        Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5 || Math.abs(sx - 1) >= 0.005 || Math.abs(sy - 1) >= 0.005
      if (!needsGeometry && fadeFrom === null) continue
      if (needsGeometry) slot.style.transformOrigin = '0 0'
      const keyframes =
        fadeFrom !== null
          ? needsGeometry
            ? { x: [dx, 0], y: [dy, 0], scaleX: [sx, 1], scaleY: [sy, 1], opacity: [fadeFrom, 1] }
            : { opacity: [fadeFrom, 1] }
          : { x: [dx, 0], y: [dy, 0], scaleX: [sx, 1], scaleY: [sy, 1] }
      const controls = animate(slot, keyframes, gentle)
      running.set(slot, { controls, origin: needsGeometry ? 'top-left' : 'center' })
      void controls.then(() => {
        if (running.get(slot)?.controls !== controls) return
        running.delete(slot)
        slot.style.transform = ''
        slot.style.transformOrigin = ''
        slot.style.opacity = ''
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
