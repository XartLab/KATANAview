// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { PanelState } from './PanelState'

/**
 * 面板统一错误态（S2，#3783）：经由面板壳的 PanelState 渲染点阵标签、标题、原因说明与可选重试动作，
 * 避免各面板和错误边界各自拼装错误视图。保留既有外观与文案钩子。
 */
export function PanelErrorState({
  tag,
  title,
  detail,
  children,
  retryLabel,
  onRetry,
  actions,
}: {
  tag: string
  title: string
  detail?: string | null
  children?: ReactNode
  retryLabel?: string
  onRetry?: () => void
  actions?: ReactNode
}) {
  const actionNode = actions ?? (onRetry && retryLabel ? <Button onClick={onRetry}>{retryLabel}</Button> : undefined)
  return (
    <PanelState tag={tag} title={title} actions={actionNode}>
      {children ?? (detail ? <p>{detail}</p> : null)}
    </PanelState>
  )
}
