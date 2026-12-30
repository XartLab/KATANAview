// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenuContent, InlineOverlays } from '@katana-ui/react'
import type { ComponentProps } from 'react'

// 对话框里用的下拉菜单内容。组件库的对话框画在浏览器顶层（top layer），菜单挂在 body 下，z-index 再大也被盖住；点它又算点窗外，
// 点击被吞掉、窗也关了（2026-12-30 在连接窗实测，同 XartLab/KatanaUI#542 的 Select）。所以菜单原地长在对话框里（点它就是点窗内），
// 再把定位外壳放进顶层（不被对话框的 overflow 裁掉）。组件库的菜单换到顶层以后删掉这个文件，直接用 DropdownMenuContent。

function raise(content: HTMLDivElement | null) {
  const shell = content?.parentElement
  if (!shell || shell.hasAttribute('popover') || typeof shell.showPopover !== 'function') return
  shell.setAttribute('popover', 'manual')
  shell.classList.add('kc-dialog-menu')
  shell.showPopover()
}

export function DialogMenuContent(props: Omit<ComponentProps<typeof DropdownMenuContent>, 'ref'>) {
  return (
    <InlineOverlays>
      <DropdownMenuContent ref={raise} {...props} />
    </InlineOverlays>
  )
}
