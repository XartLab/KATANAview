// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Account, Ledger } from '@katanaview/ledger'
import { useCallback, useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import { downloadText } from '../kit/download'
import type { PanelDialogProps } from '../kit/types'
import { FormRow } from './FormRow'
import { accountText, readAccounts } from './ledger-view'
import { useLedgerRead } from './use-ledger'

type Report = { entries: readonly unknown[] }
type ReportProps<R extends Report> = Pick<PanelDialogProps, 'open' | 'onClose'> & {
  title: string
  description: string
  hint: string
  empty: string
  preview: (count: number) => string
  accountNote?: (account: Account) => string | null
  read: (ledger: Ledger, account: Account) => R
  csv: (report: R) => string
  filename: string
}

export function AccountReportDialog<R extends Report>(props: ReportProps<R>) {
  return (
    <ConsoleDialog
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose()
      }}
      title={props.title}
      description={props.description}
      width={520}
      className="kc-lt-dialog kc-lt-export"
    >
      {props.open && <AccountReportForm {...props} />}
    </ConsoleDialog>
  )
}

function AccountReportForm<R extends Report>({
  onClose,
  read,
  csv,
  filename,
  preview,
  empty,
  hint,
  accountNote,
}: ReportProps<R>) {
  const { t } = useLingui()
  const accounts = useLedgerRead(readAccounts)
  const [picked, setPicked] = useState<string | null>(null)
  const account = accounts.find((a) => a.id === (picked ?? accounts[0]?.id))
  const readReport = useCallback((ledger: Ledger) => (account ? read(ledger, account) : null), [account, read])
  const report = useLedgerRead(readReport)
  const note = account && accountNote?.(account)
  // 预览与下载采用同一份快照，不在下载时重取数据导致行数改变。
  const download = () => {
    if (!report?.entries.length) return
    downloadText(csv(report), filename)
    onClose()
  }
  return (
    <>
      <div className="k-dlg-body kc-lt-form">
        <FormRow label={t`账户`} hint={t`一个账户一个文件；模拟与实盘不混合。`}>
          <Select
            label={t`账户`}
            value={account?.id ?? null}
            options={accounts.map((a) => [a.id, `${accountText(a)} · ${a.id}`])}
            onValue={setPicked}
          />
        </FormRow>
        <div className="kc-lt-preview" role="status" aria-live="polite">
          <p>{account && report?.entries.length ? preview(report.entries.length) : account ? empty : t`还没有账户`}</p>
        </div>
        {account?.venue?.link === 'disconnected' && <p className="kc-lt-hint">{t`账户已断开，台账数据可能过期。`}</p>}
        {account?.archivedAt != null && <p className="kc-lt-hint">{t`账户已归档；以下是最后记账状态。`}</p>}
        {note && <p className="kc-lt-hint">{note}</p>}
        <p className="kc-lt-hint">{hint}</p>
      </div>
      <footer className="k-dlg-foot">
        <span className="k-spacer" />
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant="primary" disabled={!report?.entries.length} onClick={download}>{t`下载 CSV`}</Button>
      </footer>
    </>
  )
}
