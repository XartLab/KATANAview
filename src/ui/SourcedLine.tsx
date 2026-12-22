// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'

// 带出处的一行（#3009，AI 财务分析的每一句）：正文，行尾跟着出处（报告期小标、来源角标）；前面可以挂一个标记（新旧对比的「新」「消失」）。
// 正文折行时出处跟在最后一行后面，不另起一行、不挤正文；出处不折行。通用件，应搬到 KatanaUI（XartLab/KatanaUI），这一单来不及发版，先放这里。

export function SourcedLine({
  children,
  foot,
  mark,
  muted = false,
}: {
  children: ReactNode
  /** 行尾的出处。 */
  foot?: ReactNode
  /** 行首的标记。 */
  mark?: ReactNode
  /** 弱化（对比里消失的那一句）。 */
  muted?: boolean
}) {
  return (
    <li className={`k-sourced${muted ? ' is-muted' : ''}`}>
      {mark}
      <span className="k-sourced-body">{children}</span>
      {foot && <span className="k-sourced-foot">{foot}</span>}
    </li>
  )
}
