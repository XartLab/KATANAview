// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'

// 台账对话框共用的表单行：名字在左（可带一行小字）、控件在右。

export function FormRow({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="kc-lt-row">
      <span className="kc-lt-label">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <span className="kc-lt-control">{children}</span>
    </div>
  )
}
