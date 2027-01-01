// SPDX-License-Identifier: AGPL-3.0-only
import { InlineOverlays } from '@katana-ui/react'
import { useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

// 弹窗里的下拉列表与菜单。弹窗（和 UI SDK 的弹层）用原生 popover 开在顶层，挂在 body 下的 Radix 浮层 z-index 再大也被它盖住。
// 所以触发器在这种顶层里时，浮层挂进去，自己也用原生 popover 升到顶层：排在它上面，不被它裁切和位移，位置仍由 Radix 按触发器算。
// 等 XartLab/KatanaUI#542（KatanaUI#589 B4-2）把 Select / Menu 迁进顶层后整体移除本过渡层。

const TOP_LAYER = 'dialog[open], [popover]'

/** 把指定定位层升进浏览器顶层（manual popover），避免被顶层对话框遮挡或裁切。 */
export function promoteTopLayer(layer: HTMLElement | null, className?: string) {
  if (!layer || typeof layer.showPopover !== 'function') return
  if (layer.hasAttribute('popover') || layer.matches(':popover-open')) return
  layer.popover = 'manual'
  if (className) {
    layer.classList.add(className)
  } else {
    // 去掉浏览器给 popover 的居中、边框、底色；left、top 由 Radix 写着
    Object.assign(layer.style, {
      right: 'auto',
      bottom: 'auto',
      margin: '0',
      border: '0',
      padding: '0',
      background: 'none',
      color: 'inherit',
      overflow: 'visible',
    })
  }
  layer.showPopover()
}

/** trigger 挂在触发器上，打开时调 locate；dialog 是触发器所在的顶层弹窗，不在弹窗里是 null（照旧挂 body）。 */
export function useDialogOverlay() {
  const trigger = useRef<HTMLButtonElement>(null)
  const [dialog, setDialog] = useState<HTMLElement | null>(null)
  const locate = (open: boolean) => {
    if (open) setDialog(trigger.current?.closest<HTMLElement>(TOP_LAYER) ?? null)
  }
  return { trigger, dialog, locate }
}

/** 浮层内容挂进 dialog；null 时照组件库的默认。 */
export function DialogOverlay({ dialog, children }: { dialog: HTMLElement | null; children: ReactNode }) {
  return dialog ? createPortal(<InlineOverlays>{children}</InlineOverlays>, dialog) : children
}

/** 浮层内容的 ref：在弹窗里时把 Radix 的定位层升到顶层。 */
export function raiseInDialog(content: HTMLElement | null) {
  const layer = content?.closest<HTMLElement>('[data-radix-popper-content-wrapper]')
  if (!layer?.parentElement?.closest(TOP_LAYER)) return
  promoteTopLayer(layer)
}
