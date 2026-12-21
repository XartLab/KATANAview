// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '../../../ui/Button'
import { ConsoleDialog } from '../../../ui/ConsoleDialog'
import type { PanelContext } from '../../kit/types'
import { TimeframePanel } from './TimeframePanel'

// 工具条放不下、周期按钮收进 ⋮ 之后，用对话框装同一块周期面板（面板嵌不进菜单）。

export function TimeframeDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`时间框架`}
      description={t({ message: '选一个周期，点星收藏的出现在工具条上。', context: 'tooltip' })}
      width={300}
      height={520}
      footer={
        <Button onClick={onClose}>
          <Trans>完成</Trans>
        </Button>
      }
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
