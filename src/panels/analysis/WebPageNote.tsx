// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'

/**
 * 网页格里的一段说明（#2746）：标题、原因、网址模板（占位原样显示），下面放按钮。用在网址嵌不了、没选品种、品种对不上、对方拒嵌。
 * 通用件，应搬到 KatanaUI。
 */
export function WebPageNote({
  title,
  reason,
  template,
  children,
}: {
  title: string
  reason: string
  template?: string
  children?: ReactNode
}) {
  return (
    <div className="kc-web-note" role="status">
      <b className="kc-web-note-title">{title}</b>
      <span className="kc-web-note-reason">{reason}</span>
      {template ? <code className="kc-web-template">{template}</code> : null}
      {children ? <span className="kc-web-note-actions">{children}</span> : null}
    </div>
  )
}
