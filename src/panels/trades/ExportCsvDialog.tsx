// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import type { Account, Ledger, Trade } from '@katanaview/ledger'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { DateTimeInput } from '../../ui/DateTimeInput'
import { Select } from '../../ui/Select'
import { downloadText } from '../kit/download'
import type { PanelDialogProps } from '../kit/types'
import { FormRow } from '../ledger-tables/FormRow'
import { SIDE_NAMES, instrumentCode, readAccounts } from '../ledger-tables/ledger-view'
import { tradeColumnSpecs } from '../ledger-tables/trades-columns'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { csvFileName, shownRange, tradesCsv, tradesInRange, type CsvRange } from './trades-csv'

// 交易表的「导出 CSV」（#2788，TSP P07）：选一个账户、选区间（默认全部），导出前写出「将导出 N 行，区间 X – Y」与文件名。
// 读的是台账全量（ledger.queryAll，决策记录 0014），不是表里显示的、筛过的那些（不变量：导出不跟着显示变少）。CSV 的写法在 trades-csv.ts。

const readTradesByAccount = (ledger: Ledger): Map<string, Trade[]> => {
  const byAccount = new Map<string, Trade[]>()
  for (const trade of ledger.queryAll({ kind: 'trades' }) as Trade[]) {
    const list = byAccount.get(trade.accountId) ?? []
    list.push(trade)
    byAccount.set(trade.accountId, list)
  }
  return byAccount
}

const columnLabel = (id: string): string => textOf(tradeColumnSpecs.find((column) => column.id === id)!.label)

export function ExportCsvDialog({ open, onClose }: PanelDialogProps) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`导出成交 CSV`}
      description={t({
        message: '按账户导出台账里的全部成交（不是表里显示的那些），Excel 可以直接打开。',
        context: 'tooltip',
      })}
      width={480}
      className="kc-lt-dialog kc-lt-export"
    >
      {open && <ExportCsvForm onClose={onClose} />}
    </ConsoleDialog>
  )
}

function ExportCsvForm({ onClose }: { onClose: () => void }) {
  const { t } = useLingui()
  const accounts = useLedgerRead(readAccounts)
  const byAccount = useLedgerRead(readTradesByAccount)
  // 默认选第一个有成交的账户；多账户各自导出，一次一个文件
  const [picked, setPicked] = useState<string | null>(null)
  const accountId = picked ?? accounts.find((account) => byAccount.has(account.id))?.id ?? accounts[0]?.id ?? null
  const account: Account | undefined = accounts.find((item) => item.id === accountId)
  const [range, setRange] = useState<CsvRange>({ from: '', to: '' })
  const all = useMemo(() => (accountId ? (byAccount.get(accountId) ?? []) : []), [byAccount, accountId])
  const rows = useMemo(() => tradesInRange(all, range), [all, range])
  const shown = shownRange(rows, range)
  const count = rows.length
  const shownFrom = shown?.from ?? ''
  const shownTo = shown?.to ?? ''
  const title = t`成交台账`
  const fileName = account && shown ? csvFileName(account.name, title, shown) : null
  const inverted = range.from !== '' && range.to !== '' && range.from > range.to
  const options = accounts.map((item) => {
    const count = byAccount.get(item.id)?.length ?? 0
    const name = item.name
    return [item.id, t`${name}（${plural(count, { other: '# 笔' })}）`] as const
  })
  const download = () => {
    if (!account || !fileName) return
    const csv = tradesCsv(rows, account.name, {
      headers: {
        account: columnLabel('account'),
        instrument: columnLabel('instrument'),
        side: columnLabel('side'),
        qty: columnLabel('qty'),
        price: columnLabel('price'),
        time: t`时间（北京时间）`,
        fees: columnLabel('fees'),
        note: columnLabel('note'),
      },
      feeCurrency: t`手续费币种`,
      side: (side) => i18n._(SIDE_NAMES[side]),
      instrument: instrumentCode,
    })
    // downloadText 给 CSV 补 BOM（Excel 按 UTF-8 打开中文）
    downloadText(csv, fileName)
    onClose()
  }
  return (
    <>
      <div className="k-dlg-body kc-lt-form">
        <FormRow label={t`账户`} hint={t`每个账户导出一个文件`}>
          <Select label={t`账户`} width={260} value={accountId} options={options} onValue={setPicked} />
        </FormRow>
        <FormRow label={t`区间`} hint={t`北京时间；留空不限`}>
          <DateTimeInput
            label={t`起始`}
            size="sm"
            date={range.from}
            onDate={(from) => setRange((current) => ({ ...current, from }))}
          />
          <span className="kc-lt-dash" aria-hidden="true">
            –
          </span>
          <DateTimeInput
            label={t`截止`}
            size="sm"
            date={range.to}
            onDate={(to) => setRange((current) => ({ ...current, to }))}
          />
        </FormRow>
        <div className="kc-lt-preview" role="status" aria-live="polite">
          {inverted ? (
            <p className="is-warn">{t`起始晚于截止：这段区间里没有成交`}</p>
          ) : shown ? (
            <>
              <p>
                <Trans>
                  将导出 <strong>{count}</strong> 行，区间{' '}
                  <strong>
                    {shownFrom} – {shownTo}
                  </strong>
                </Trans>
              </p>
              <p className="kc-lt-preview-file" title={fileName ?? undefined}>
                {fileName}
              </p>
            </>
          ) : (
            <p>{account ? t`这个账户在这段区间里没有成交` : t`还没有账户`}</p>
          )}
        </div>
        <p className="kc-lt-hint">
          {t({
            message:
              '区间含起止两天。列与交易表一致：账户、品种、方向、数量、价格、时间、手续费（币种单列）、备注。数值不带千分位，时间是北京时间。要能导回台账的完整格式，用「台账 › 整库导出」。',
            context: 'tooltip',
          })}
        </p>
      </div>
      <footer className="k-dlg-foot">
        {(range.from || range.to) && <Button onClick={() => setRange({ from: '', to: '' })}>{t`清空区间`}</Button>}
        <span className="k-spacer" />
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant="primary" disabled={rows.length === 0 || inverted} onClick={download}>
          {t`下载 CSV`}
        </Button>
      </footer>
    </>
  )
}
