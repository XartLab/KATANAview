// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ActionResult } from '../../panels/kit/types'
import type { ConsoleController } from '../../workspace/store'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { MyStuff } from './MyStuff'

// 「菜单 › 我的」（#724）：用户（和 Agent）做过的东西放在一个固定的地方。每次打开由父组件换 key 重新挂载，标签、改名框与撤销从头来。
export function MyStuffDialog({
  open,
  onOpenChange,
  controller,
  workspaceId,
  onLoad,
  onRemoveWorkspace,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  controller: ConsoleController
  workspaceId: string
  onLoad: (id: string) => void
  onRemoveWorkspace: (id: string) => Promise<ActionResult>
}) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t`我的`}
      description={t`做过的脚本、图表模板与工作区：打开、改名、删除；删了能撤销。`}
      width={680}
      height={520}
      className="kc-mine-dialog"
      footer={<Button onClick={() => onOpenChange(false)}>{t`完成`}</Button>}
    >
      <MyStuff
        controller={controller}
        workspaceId={workspaceId}
        onLoad={(id) => {
          onLoad(id)
          onOpenChange(false)
        }}
        onRemoveWorkspace={onRemoveWorkspace}
      />
    </ConsoleDialog>
  )
}
