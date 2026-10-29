// SPDX-License-Identifier: AGPL-3.0-only
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { HotkeyId } from '../hotkeys/hotkey-table'
import { Tooltip } from './Tooltip'

// 组件卡 Controls · 图标按钮。外观是卡上的皮肤（ui.css）。悬停出 Tooltip（名字，给了 hotkey 再带快捷键，#720）；
// title 给了就是提示里的字（比 label 多一句说明时用），不再落成原生 title。

export function IconButton({
  label,
  hotkey,
  title,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; hotkey?: HotkeyId; children: ReactNode }) {
  return (
    <Tooltip label={title ?? label} hotkey={hotkey}>
      <button type="button" aria-label={label} {...props} className={`k-icon-btn${className ? ` ${className}` : ''}`}>
        {children}
      </button>
    </Tooltip>
  )
}
