// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import type { PanelContext } from '../kit/types'
import { TimeframePanel } from './TimeframePanel'

// 工具条放不下、周期按钮收进 ⋮ 之后，用对话框装同一块周期面板（面板嵌不进菜单）。

export function TimeframeDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="时间框架"
      description="选一个周期，点星收藏的出现在工具条上。"
      width={300}
      height={520}
      footer={<Button onClick={onClose}>完成</Button>}
    >
      <div className="k-dlg-body kc-tf-dialog">
        <TimeframePanel
          ctx={ctx}
          onPicked={onClose}
          onAdd={() => {
            onClose()
            ctx.openPanelDialog('customInterval')
          }}
        />
      </div>
    </ConsoleDialog>
  )
}
