// SPDX-License-Identifier: AGPL-3.0-only
import { Button, buttonVariants, cn } from '@katana-ui/react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { HotkeyId } from '../hotkeys/hotkey-table'
import { Tooltip } from './Tooltip'

// 组件卡 Controls · 图标按钮。里面是 @katana-ui/react 的 Button（icon 变体，#1795）；外观照 OpenMarket asd-panel-close，在包里。
// 原来是 ui.css 里的 .k-icon-btn 皮肤。.k-icon-btn 留作钩子（面板里有按它调的规则）。悬停出 Tooltip（名字，给了 hotkey 再带快捷键，#720）；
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
      <Button
        variant="icon"
        size="icon"
        aria-label={label}
        {...props}
        className={`k-icon-btn${className ? ` ${className}` : ''}`}
      >
        {children}
      </Button>
    </Tooltip>
  )
}

/** 图标按钮的类名：不是 <button> 的地方（弹层的关闭、对话框的关闭）要画成图标按钮时用。 */
export function iconButtonClass(className?: string) {
  return cn(buttonVariants({ variant: 'icon', size: 'icon' }), 'k-icon-btn', className)
}
