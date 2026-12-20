// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'

// 「恢复默认布局」的确认框（#2278）：写法照关闭确认（CloseConfirmDialog）：标题一句、正文一句，右下取消与主按钮。
// 恢复以后可以用「撤销布局」撤回，所以只问这一次、不带「不再询问」。

export function ResetLayoutDialog({
  name,
  onCancel,
  onConfirm,
}: {
  /** 要恢复的工作区名字；null 是关着。 */
  name: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useLingui()
  // 关上时留着上一次的名字，收起的动画里字不跳（在渲染时调整，不用 effect）。
  const [shown, setShown] = useState(name)
  if (name !== null && name !== shown) setShown(name)
  return (
    <ConsoleDialog
      open={name !== null}
      plain
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
      title={t`恢复默认布局`}
      description={t`把工作区的格子与面板换回新建时的样子。`}
      width={420}
    >
      <div className="k-dlg-body">
        <p>{t`「${shown}」的格子与面板会换回新建时的样子，现在的面板和它们的设置、指标、画图都会换掉。之后可以用「撤销布局」撤回。`}</p>
      </div>
      <footer className="k-dlg-foot">
        <span className="k-spacer" />
        <Button onClick={onCancel}>{t`取消`}</Button>
        <Button variant="primary" onClick={onConfirm}>
          {t`恢复默认布局`}
        </Button>
      </footer>
    </ConsoleDialog>
  )
}
