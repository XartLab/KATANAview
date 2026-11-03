// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'

// 重置风控设置前的确认：重置会清掉所有账户的限额、待生效的放宽和触发历史，没法撤销（设计评审 #352：撤销不了的破坏性操作弹确认）。

export function ResetDialog({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`重置风控设置`}
      description={t`设置读不出来，重置后重新开始。`}
      width={420}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="danger" onClick={onConfirm}>
            {t`确认重置`}
          </Button>
        </>
      }
    >
      <p className="kc-lt-hint">
        <Trans>
          会清掉所有账户的限额、待生效的放宽和触发历史，<b>没法撤销</b>。重置之后各账户都没有限额，要自己重新设。
        </Trans>
      </p>
    </ConsoleDialog>
  )
}
