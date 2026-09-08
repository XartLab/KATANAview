'use client'

import { createContext, useContext } from 'react'

/**
 * 停靠态面板 chrome 契约（tasks.md:28 / design.md:43）。
 *
 * 一个容器只允许一行 28px header。容器自己拥有标签页、活动标题、品种与联动组、
 * 新增/移动/关闭；面板实例通过本 context 把**它独有**的 header 内容（最具体的状态、
 * 溯源入口、设置控件）投递进同一行，而不是再画第二行身份/动作 chrome。
 *
 * `slot` 为 null 表示容器还没挂上 slot 节点（首帧），面板此时不渲染 header 内容。
 * context 缺失表示面板不在容器里（自由浮动/测试），PanelShell 走完整 header。
 */
export type DockedPanelChrome = {
  slot: HTMLElement | null
}

const DockedPanelChromeContext = createContext<DockedPanelChrome | null>(null)

export const DockedPanelChromeProvider = DockedPanelChromeContext.Provider

export function useDockedPanelChrome(): DockedPanelChrome | null {
  return useContext(DockedPanelChromeContext)
}
