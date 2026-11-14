// SPDX-License-Identifier: AGPL-3.0-only
import { EmptyState } from '@katana-ui/react/blocks'
import type { ReactNode } from 'react'

// states.md 五态的「空」形：点阵标签 + 一行说明 + 一个动作。不画假数据。
// 件在 @katana-ui/react/blocks 的 EmptyState（#1869），这里只给它挂旧的类名钩子（应用的样式与浏览器测试按它们找）。
const HOOKS = {
  root: 'kc-panel-state',
  tag: 'kc-state-tag',
  text: 'kc-panel-state-text',
  actions: 'kc-panel-state-actions',
} as const

export function PanelState({
  tag,
  title,
  children,
  actions,
}: {
  tag?: string
  title: string
  children?: ReactNode
  actions?: ReactNode
}) {
  return (
    <EmptyState tag={tag} title={title} actions={actions} classNames={HOOKS}>
      {children}
    </EmptyState>
  )
}
