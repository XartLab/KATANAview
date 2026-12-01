// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'

// 删除分组连同其中的品种前先问一句（#1060）：这一下会把品种从列表里删掉，没有撤销。写法同下单确认（kit/ConfirmOrder.tsx，
// 全应用一种确认）：标题是那一句问话，取消与「删除」并排右下。「删除分组（品种留下）」不丢东西，不问；Agent 接口不经这里，不弹。

export function RemoveSectionDialog({
  name,
  count,
  onConfirm,
  onClose,
}: {
  name: string
  count: number
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open
      plain
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`删除分组「${name}」和其中 ${plural(count, { other: '# 个品种' })}？`}
      description={t`分组和其中的品种都会从这个列表里删掉，不能撤销。`}
      width={400}
    >
      <div className="k-dlg-body">
        <p>{t`分组和其中的品种都会从这个列表里删掉，不能撤销。`}</p>
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant="danger" onClick={onConfirm}>
          {t`删除`}
        </Button>
      </footer>
    </ConsoleDialog>
  )
}
