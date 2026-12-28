// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { MultiSelect } from '../../ui/MultiSelect'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import { TARGET_MODES, type TargetMode } from '../kit/order/targets'
import { textOptions } from '../../i18n/text'
import type { PanelContext } from '../kit/types'
import { FormMessage } from '../ledger-tables/FormMessage'
import { FormRow } from '../ledger-tables/FormRow'
import { readAccounts } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { accountOptions } from './account-options'

// 新建目标组合（#337）：名字、账户范围、模式。来源现在只有手填。账户必须同币种、同类（实盘 / 模拟 / 回放不混），规则在 applyTargetAction。

export function NewTargetDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`新建目标组合`}
      description={t`手填目标权重或目标数量；选好范围内的账户。目标组合是计划，不是当前仓位。`}
      width={520}
      className="kc-lt-dialog"
    >
      <NewTargetForm ctx={ctx} onClose={onClose} />
    </ConsoleDialog>
  )
}

function NewTargetForm({ ctx, onClose }: { ctx: PanelContext; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const accounts = useLedgerRead(readAccounts)
  const options = accountOptions(accounts)
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [mode, setMode] = useState<TargetMode>('weights')
  const [message, setMessage] = useState<string | null>(null)

  const create = () => {
    const result = host.targetAction({ type: 'create', name, accountIds: picked, mode })
    if (!result.ok) return setMessage(result.message)
    if (result.id) ctx.dispatch({ type: 'set', key: 'target', value: result.id })
    onClose()
  }
  return (
    <>
      <div className="k-dlg-body kc-lt-form">
        <FormRow label={t`名字`}>
          <TextInput
            size="sm"
            aria-label={t`目标组合名字`}
            value={name}
            maxLength={40}
            onChange={(event) => setName(event.target.value)}
          />
        </FormRow>
        <FormRow label={t`账户`} hint={t({ message: '同币种、同类；实盘、模拟、回放不混', context: 'tooltip' })}>
          <MultiSelect
            label={t`账户范围`}
            empty={t`选择账户`}
            values={picked}
            options={options}
            onValues={setPicked}
            width={220}
          />
        </FormRow>
        <FormRow label={t`模式`} hint={t({ message: '权重和数量不能互转', context: 'tooltip' })}>
          <Segmented
            size="sm"
            label={t`目标模式`}
            value={mode}
            options={textOptions(TARGET_MODES)}
            onValue={(next) => setMode(next as TargetMode)}
          />
        </FormRow>
        <FormRow label={t`目标来源`}>{t`手动`}</FormRow>
        <FormMessage text={message} bad />
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>{t`取消`}</Button>
        <span className="k-spacer" />
        <Button variant="primary" onClick={create}>
          {t`新建`}
        </Button>
      </footer>
    </>
  )
}
