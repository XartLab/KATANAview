// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'

// 删分组连同品种前先问一句（#1060，照 TradingView 删分组前确认）。只在界面层：动作仍是 removeSection + withSymbols，
// 经 watchlistAction 走；留下品种的删法不丢东西，不问。params 是 { list, section, name, count }。

type Params = { list: string; section: string; name: string; count: number }
const paramsOf = (params: unknown): Params | null => {
  const p = params as Partial<Params> | undefined
  return p &&
    typeof p.list === 'string' &&
    typeof p.section === 'string' &&
    typeof p.name === 'string' &&
    typeof p.count === 'number'
    ? (p as Params)
    : null
}

export function SectionDeleteDialog({ open, onClose, params }: PanelDialogProps) {
  const { t } = useLingui()
  const host = usePanelHost()
  const target = paramsOf(params)
  const name = target?.name ?? ''
  const count = target?.count ?? 0
  return (
    <ConsoleDialog
      open={open && target !== null}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`删除分组`}
      plain
      description={t`删除分组「${name}」和其中 ${plural(count, { other: '# 个品种' })}？不可撤销。`}
      width={420}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button
            variant="danger"
            onClick={() => {
              if (target)
                host.watchlistAction({
                  type: 'removeSection',
                  list: target.list,
                  section: target.section,
                  withSymbols: true,
                })
              onClose()
            }}
          >
            {t`删除`}
          </Button>
        </>
      }
    >
      <p>{t`删除分组「${name}」和其中 ${plural(count, { other: '# 个品种' })}？不可撤销。`}</p>
    </ConsoleDialog>
  )
}
