// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import type { PanelContext } from '../kit/types'
import { HotListsPicker } from './HotListsPicker'

// 溢出菜单和快捷入口没有常驻锚点，沿用对话框。
export function HotListsDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  if (!open) return null
  return (
    <HotListsPicker ctx={ctx} onClose={onClose}>
      {(body, actions) => (
        <ConsoleDialog
          open
          onOpenChange={(next) => {
            if (!next) onClose()
          }}
          title={t`热门榜`}
          description={t`选一个市场和榜单，在这个自选面板里显示成只读的列表，跟着数据刷新`}
          width={460}
          height={640}
          className="kc-hot-dialog"
          footer={actions}
        >
          {body}
        </ConsoleDialog>
      )}
    </HotListsPicker>
  )
}
