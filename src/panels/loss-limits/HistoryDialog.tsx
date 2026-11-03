// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t as coreT } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { type Account, formatMoneyAmount } from '@katanaview/ledger'
import { LIMIT_INFO, limitName, type HistoryEntry } from '../../execution/risk'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { formatDateTime } from '../../time/format'
import { ACTION_NAMES } from '../ledger-tables/loss-limits-model'
import { useDisplayZone } from '../../time/use-display-zone'

// 触发历史（设计卡 LossLimits：时间、对象、限额、当时值、动作、解除时间）。只在这台电脑的浏览器里留最近 500 条。

const valueText = (entry: HistoryEntry, account: Account | undefined, raw: string): string => {
  const unit = LIMIT_INFO[entry.kind].unit
  if (unit === 'money') return `${formatMoneyAmount(raw, account?.currency ?? '')} ${account?.currency ?? ''}`.trim()
  if (unit === 'percent') return `${Number(raw).toFixed(1)}%`
  const count = Number(raw)
  return coreT`${plural(count, { other: '# 笔' })}`
}

export function HistoryDialog({
  history,
  accounts,
  onClose,
}: {
  history: readonly HistoryEntry[]
  accounts: readonly Account[]
  onClose: () => void
}) {
  const { i18n, t } = useLingui()
  useDisplayZone()
  const byId = new Map(accounts.map((account) => [account.id, account]))
  const rows = [...history].sort((a, b) => b.time - a.time)
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`触发历史`}
      description={t`限额越限的记录：时间、账户、限额、当时的值、动作和解除时间。`}
      width={760}
      footer={<Button onClick={onClose}>{t`关闭`}</Button>}
    >
      <div className="kc-ll-history">
        {rows.length === 0 ? (
          <p className="kc-lt-hint">{t`还没有触发过。`}</p>
        ) : (
          <table className="kc-ll-table">
            <thead>
              <tr>
                <th scope="col">{t`时间`}</th>
                <th scope="col">{t`账户`}</th>
                <th scope="col">{t`限额`}</th>
                <th scope="col">{t`限额值`}</th>
                <th scope="col">{t`当时（估算）`}</th>
                <th scope="col">{t`动作`}</th>
                <th scope="col">{t`解除`}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((entry) => {
                const account = byId.get(entry.accountId)
                return (
                  <tr key={entry.id}>
                    <td>{formatDateTime(entry.time)}</td>
                    <td>{account?.name ?? entry.accountId}</td>
                    <td>{limitName(entry.kind)}</td>
                    <td>{valueText(entry, account, entry.limit)}</td>
                    <td>{valueText(entry, account, entry.current)}</td>
                    <td>{i18n._(ACTION_NAMES[entry.action])}</td>
                    <td>
                      {entry.action === 'notify'
                        ? t`无需解除`
                        : entry.releasedAt === null
                          ? t`未解除`
                          : formatDateTime(entry.releasedAt)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </ConsoleDialog>
  )
}
