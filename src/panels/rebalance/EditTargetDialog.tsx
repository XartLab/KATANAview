// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { useSelector } from '@tanstack/react-store'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { MultiSelect } from '../../ui/MultiSelect'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { TargetPortfolio } from '../kit/order/targets'
import type { PanelContext } from '../kit/types'
import { FormMessage } from '../ledger-tables/FormMessage'
import { FormRow } from '../ledger-tables/FormRow'
import { readAccounts } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { accountOptions } from './account-options'

// 编辑现在这个目标组合（#337）：改名、改账户范围（币种不能变）、清空目标项、删除。目标项在表里的 Target 列改。

export function EditTargetDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const targets = useSelector(host.store, (state) => state.prefs.targets)
  const chosen = typeof ctx.settings.target === 'string' ? ctx.settings.target : ''
  const target = targets.find((entry) => entry.id === chosen) ?? targets[0] ?? null
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`编辑目标组合`}
      description={t`改名、改账户范围、清空目标项或删除这个目标组合。`}
      width={520}
      className="kc-lt-dialog"
    >
      {target ? (
        <EditTargetForm key={target.id} target={target} onClose={onClose} />
      ) : (
        <p className="kc-lt-hint">{t`没有目标组合。`}</p>
      )}
    </ConsoleDialog>
  )
}

function EditTargetForm({ target, onClose }: { target: TargetPortfolio; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const accounts = useLedgerRead(readAccounts)
  const options = accountOptions(accounts).filter(
    ([id]) => accounts.find((entry) => entry.id === id)?.currency === target.currency,
  )
  const [name, setName] = useState(target.name)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const report = (result: { ok: boolean; message?: string }) =>
    setMessage(result.message ? { text: result.message, bad: !result.ok } : null)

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
            onBlur={() => name !== target.name && report(host.targetAction({ type: 'rename', id: target.id, name }))}
          />
        </FormRow>
        <FormRow label={t`账户`} hint={t({ message: `${target.currency}；改范围不改币种`, context: 'tooltip' })}>
          <MultiSelect
            label={t`账户范围`}
            empty={t`选择账户`}
            values={target.accountIds}
            options={options}
            onValues={(ids) => report(host.targetAction({ type: 'setAccounts', id: target.id, accountIds: ids }))}
            width={220}
          />
        </FormRow>
        <FormRow
          label={t`目标项`}
          hint={t({ message: `${plural(target.items.length, { other: '# 项' })}`, context: 'tooltip' })}
        >
          <Button
            size="sm"
            disabled={target.items.length === 0}
            onClick={() => {
              for (const item of target.items)
                host.targetAction({ type: 'removeItem', id: target.id, instrument: item.instrument })
            }}
          >
            {t`清空`}
          </Button>
        </FormRow>
        <FormMessage text={message?.text ?? null} bad={message?.bad} />
      </div>
      <footer className="k-dlg-foot">
        <Button
          variant="danger"
          onClick={() => {
            host.targetAction({ type: 'delete', id: target.id })
            onClose()
          }}
        >
          {t`删除目标组合`}
        </Button>
        <span className="k-spacer" />
        <Button onClick={onClose}>{t`完成`}</Button>
      </footer>
    </>
  )
}
