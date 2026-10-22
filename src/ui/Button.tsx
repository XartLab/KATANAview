// SPDX-License-Identifier: AGPL-3.0-only
import type { ButtonHTMLAttributes } from 'react'

// 组件卡 Controls · 按钮。外观是卡上的皮肤（ui.css）。

export function Button({
  variant,
  size,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'danger' | 'link'; size?: 'sm' }) {
  const classes = [
    'k-btn',
    variant === 'primary' ? 'pri' : variant === 'danger' ? 'dan' : variant === 'link' ? 'lnk' : '',
    size ?? '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')
  return <button type="button" {...props} className={classes} />
}
