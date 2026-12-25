// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'

// 引擎没连着、手动单被引擎限额拒了时给的出口：这个账户不再由引擎管。先说后果、点确认才解除；
// 确认按钮不抢焦点（对话框默认焦点落在右上角的关闭）。

export function ReleaseEngine({ accountName, onRelease }: { accountName: string; onRelease: () => void }) {
  const { t } = useLingui()
  const [asking, setAsking] = useState(false)
  return (
    <>
      <Button size="sm" onClick={() => setAsking(true)}>{t`这个账户不再由引擎管`}</Button>
      {asking && (
        <ReleaseEngineConfirm
          accountName={accountName}
          onClose={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false)
            onRelease()
          }}
        />
      )}
    </>
  )
}

export function ReleaseEngineConfirm({
  accountName,
  onConfirm,
  onClose,
}: {
  accountName: string
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const title = t`这个账户不再由引擎管`
  const consequence = t`之后这个账户的手动单不再查引擎限额。如果引擎其实还在跑，确认后你手动加仓就不再受限额保护。`
  const restore = t`请先确认引擎已经停了。引擎重新连上、快照里仍在管这个账户时，会自动恢复检查。`
  return (
    <ConsoleDialog
      open
      plain
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      description={consequence}
      width={400}
      className="kc-lt-dialog"
    >
      <div className="k-dlg-body">
        <p>{accountName}</p>
        <p>{consequence}</p>
        <p>{restore}</p>
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant="danger" onClick={onConfirm}>{t`确认解除`}</Button>
      </footer>
    </ConsoleDialog>
  )
}
