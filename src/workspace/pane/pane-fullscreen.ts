// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 一格全屏（2026-12-02 用户定，照 TradingView 顶栏的全屏钮）：把这一格最大化，再让整个页面进浏览器全屏，顶栏由样式收起
// （shell.css 的 :root:fullscreen），屏幕上只剩这一格。全屏的是整个文档而不是那一格的元素：菜单、对话框、提示都挂在 body 下面，
// 只全屏一个元素的话它们画不出来。退出（Esc、再点一次、系统手势）时，是我们为了全屏才最大化的就还原回去。

export type FullscreenPane = {
  /** 这一格现在是不是最大化着（调用时读最新的）。 */
  maximized: () => boolean
  canMaximize: boolean
  /** 最大化 / 还原这一格（同面板菜单的那个动作）。 */
  toggleMaximize: () => void
}

type Doc = Pick<Document, 'fullscreenElement' | 'exitFullscreen' | 'addEventListener' | 'removeEventListener'> & {
  documentElement: Pick<HTMLElement, 'requestFullscreen'>
}

export function togglePaneFullscreen(pane: FullscreenPane, doc: Doc = document): void {
  if (doc.fullscreenElement) {
    void doc.exitFullscreen()
    return
  }
  const ours = pane.canMaximize && !pane.maximized()
  if (ours) pane.toggleMaximize()
  const undo = () => {
    if (ours && pane.maximized()) pane.toggleMaximize()
  }
  // 浏览器不给全屏（权限、内嵌页、桌面壳不支持）：把刚才的最大化退回去，当没点过。
  doc.documentElement.requestFullscreen().then(() => {
    // 退出（Esc、再点一次、系统手势）时，是我们为了全屏才最大化的就还原回去。进全屏时也会来一次事件，那次不算。
    const done = () => {
      if (doc.fullscreenElement) return
      doc.removeEventListener('fullscreenchange', done)
      undo()
    }
    doc.addEventListener('fullscreenchange', done)
  }, undo)
}

const subscribe = (listener: () => void) => {
  document.addEventListener('fullscreenchange', listener)
  return () => document.removeEventListener('fullscreenchange', listener)
}

/** 页面现在是不是在浏览器全屏里（F11 那种不算，只认脚本请求的）。 */
export const useFullscreen = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => document.fullscreenElement !== null,
    () => false,
  )
