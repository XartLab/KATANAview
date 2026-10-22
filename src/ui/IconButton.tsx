// SPDX-License-Identifier: AGPL-3.0-only
import type { ButtonHTMLAttributes, ReactNode } from 'react'

// 组件卡 Controls · 图标按钮。外观是卡上的皮肤（ui.css）。

export function IconButton({
  label,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={props.title ?? label}
      {...props}
      className={`k-icon-btn${className ? ` ${className}` : ''}`}
    >
      {children}
    </button>
  )
}
