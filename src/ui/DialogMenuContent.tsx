// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenuContent, InlineOverlays } from '@katana-ui/react'
import type { ComponentProps } from 'react'
import { promoteTopLayer } from './DialogOverlay'

// 对话框里用的下拉菜单内容。复用 DialogOverlay 的统一顶层提升（promoteTopLayer），
// 组件库的菜单换到顶层（XartLab/KatanaUI#542）以后删掉这个文件，直接用 DropdownMenuContent。

function raise(content: HTMLDivElement | null) {
  promoteTopLayer(content?.parentElement ?? null, 'kc-dialog-menu')
}

export function DialogMenuContent(props: Omit<ComponentProps<typeof DropdownMenuContent>, 'ref'>) {
  return (
    <InlineOverlays>
      <DropdownMenuContent ref={raise} {...props} />
    </InlineOverlays>
  )
}
