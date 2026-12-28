// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { ReasonGroup } from './ReasonGroup'

export type StackGap = 'tight' | 'normal' | 'loose'

/**
 * 分析组件的排布：Column 竖着排、Row 横着排（放不下换行）。
 * 横排是一组读数：里面取不到的原因在这一排下面写一次（ReasonGroup）。竖排不成组：竖排里的结论句、读数原因照旧写在自己下面，
 * 不然一句结论的原因会落到下面整张表的后面；竖排在横排里（「市场状态」每项是名字加数的竖排）时，原因交给外面那一排。
 */
export function StackView({
  direction,
  gap = 'normal',
  children,
}: {
  direction: 'column' | 'row'
  gap?: StackGap
  children: ReactNode
}) {
  const stack = <div className={`kc-an-stack is-${direction} gap-${gap}`}>{children}</div>
  return direction === 'row' ? <ReasonGroup>{stack}</ReasonGroup> : stack
}
