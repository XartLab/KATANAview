// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Ledger } from '@katanaview/ledger'
import { useCallback, useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import { downloadText } from '../kit/download'
import type { PanelDialogProps } from '../kit/types'
import { FormRow } from '../ledger-tables/FormRow'
import { accountText, readAccounts } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { orderReportCsv, readOrderReport } from './order-report'

export function OrderReportDialog({ open, onClose }: PanelDialogProps) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`导出订单报告`}
      description={t`读取所选账户的全部台账委托和拒绝意图，不受订单表的筛选、折叠及显示条数影响。`}
      width={520}
      className="kc-lt-dialog kc-lt-export"
    >
      {open && <OrderReportForm onClose={onClose} />}
    </ConsoleDialog>
  )
}

function OrderReportForm({ onClose }: { onClose: () => void }) {
  const { t } = useLingui()
  const accounts = useLedgerRead(readAccounts)
  const [picked, setPicked] = useState<string | null>(null)
  const account = accounts.find((a) => a.id === (picked ?? accounts[0]?.id))
  const read = useCallback((ledger: Ledger) => (account ? readOrderReport(ledger, account) : null), [account])
  const report = useLedgerRead(read)
  // 预览行数和实际下载使用同一份台账快照。
  const download = () => {
    if (!report?.entries.length) return
    downloadText(orderReportCsv(report), 'orders-report.csv')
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
          {account && report?.entries.length ? (
            <p>{t`将导出 ${report.entries.length} 行（包含母单、子单与被拒绝的意图）`}</p>
          ) : (
            <p>{account ? t`这个账户没有订单记录` : t`还没有账户`}</p>
          )}
        </div>
        <p className="kc-lt-hint">{t`导出本机已记入台账的记录，不向交易所补取历史；包含完整品种、母单编号及 UTC 时间；空值表示台账未记或不适用。`}</p>
      </div>
      <footer className="k-dlg-foot">
        <span className="k-spacer" />
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant="primary" disabled={!report?.entries.length} onClick={download}>{t`下载 CSV`}</Button>
      </footer>
    </>
  )
}
