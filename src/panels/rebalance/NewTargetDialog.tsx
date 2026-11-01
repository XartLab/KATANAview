// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { MultiSelect } from '../../ui/MultiSelect'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import { TARGET_MODES, type TargetMode } from '../kit/targets'
import { textOptions } from '../kit/text'
import type { PanelContext } from '../kit/types'
import { FormMessage } from '../ledger-tables/FormMessage'
import { FormRow } from '../ledger-tables/FormRow'
import { readAccounts } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { accountOptions } from './account-options'

// 新建目标组合（#337）：名字、账户范围、模式。来源现在只有手填。账户必须同币种、同类（实盘 / 模拟 / 回放不混），规则在 applyTargetAction。

export function NewTargetDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="新建目标组合"
      description="手填目标权重或目标数量；选好范围内的账户。目标组合是计划，不是当前仓位。"
      width={520}
      className="kc-lt-dialog"
    >
      <NewTargetForm ctx={ctx} onClose={onClose} />
    </ConsoleDialog>
  )
}

function NewTargetForm({ ctx, onClose }: { ctx: PanelContext; onClose: () => void }) {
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
        <FormRow label="名字">
          <TextInput
            size="sm"
            aria-label="目标组合名字"
            value={name}
            maxLength={40}
            onChange={(event) => setName(event.target.value)}
          />
        </FormRow>
        <FormRow label="账户" hint="同币种、同类；实盘、模拟、回放不混">
          <MultiSelect
            label="账户范围"
            empty="选择账户"
            values={picked}
            options={options}
            onValues={setPicked}
            width={220}
          />
        </FormRow>
        <FormRow label="模式" hint="权重和数量不能互转">
          <Segmented
            size="sm"
            label="目标模式"
            value={mode}
            options={textOptions(TARGET_MODES)}
            onValue={(next) => setMode(next as TargetMode)}
          />
        </FormRow>
        <FormRow label="目标来源">手动</FormRow>
        <FormMessage text={message} bad />
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>取消</Button>
        <span className="k-spacer" />
        <Button variant="primary" onClick={create}>
          新建
        </Button>
      </footer>
    </>
  )
}
