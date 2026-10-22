// SPDX-License-Identifier: AGPL-3.0-only
import type { InputHTMLAttributes } from 'react'

// 组件卡 Controls · 文本框。外观是卡上的皮肤（ui.css）。

export function TextInput({
  className,
  size,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & { size?: 'sm' }) {
  return <input type="text" {...props} className={`k-in${size ? ` ${size}` : ''}${className ? ` ${className}` : ''}`} />
}
