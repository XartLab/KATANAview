// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import type { ReactNode } from 'react'

// 页头的短标签：「不能启动」「跟上一次比」「成本口径」各一个，点开在页头下面展开全文，再点收起。
// tone="warn" 是影响判断的（不能启动、样本太少），颜色走状态警告色，跟普通标签分得开。

export type FoldId = 'blockers' | 'before' | 'costs'

export function FoldTag({
  id,
  open,
  onToggle,
  tone,
  title,
  children,
}: {
  id: FoldId
  open: boolean
  onToggle: (id: FoldId | null) => void
  tone?: 'warn'
  title?: string
  children: ReactNode
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="kc-backtest-tag"
      data-tag={id}
      data-tone={tone}
      aria-expanded={open}
      title={title}
      onClick={() => onToggle(open ? null : id)}
    >
      {children}
    </Button>
  )
}
