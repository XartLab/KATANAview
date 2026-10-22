// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'

export type StackGap = 'tight' | 'normal' | 'loose'

/** 分析组件的排布：Column 竖着排、Row 横着排（放不下换行）。 */
export function StackView({
  direction,
  gap = 'normal',
  children,
}: {
  direction: 'column' | 'row'
  gap?: StackGap
  children: ReactNode
}) {
  return <div className={`kc-an-stack is-${direction} gap-${gap}`}>{children}</div>
}
