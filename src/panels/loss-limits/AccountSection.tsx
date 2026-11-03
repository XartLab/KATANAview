// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { AccountRiskView } from '../../execution/risk'
import type { Account } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Led } from '../../ui/Led'
import { SOURCE_NAMES } from '../ledger-tables/ledger-view'
import { UsageBar } from './UsageBar'
import {
  countdown,
  ENFORCE_TEXT,
  ENFORCE_TIP,
  limitRows,
  lockText,
  pendingText,
  todayText,
  type LimitRow,
} from '../ledger-tables/loss-limits-model'
import { useDisplayZone } from '../../time/use-display-zone'

// 一个账户的限额：标题行（账户、是否经网关、被锁的话写锁）、今日盈亏、限额表、待生效的放宽。
// 列照设计卡 LossLimits：限额 · 使用度条 · 当前 · 触发动作 · 状态。

export function AccountSection({
  account,
  view,
  now,
  onAdd,
  onEdit,
  onDelete,
  onPending,
}: {
  account: Account
  view: AccountRiskView
  now: number
  onAdd: () => void
  onEdit: (row: LimitRow) => void
  onDelete: (row: LimitRow) => void
  onPending: (type: 'pending.confirm' | 'pending.cancel', id: string) => void
}) {
  const { i18n, t } = useLingui()
  useDisplayZone()
  const rows = limitRows(view, account)
  const lock = lockText(view, account)
  const accountName = account.name
  return (
    <section className="kc-ll-account" aria-label={t`${accountName} 的限额`}>
      <header className="kc-ll-acc-head">
        <h3>{account.name}</h3>
        <span className="kc-ll-tag">
          {i18n._(SOURCE_NAMES[account.source])} · {account.currency}
        </span>
        {!view.enforced && (
          <span className="kc-ll-tag is-soft" title={i18n._(ENFORCE_TIP)}>
            {i18n._(ENFORCE_TEXT)}
          </span>
        )}
        {lock && (
          <span className="kc-ll-lock" role="status">
            <Led state="danger" label={t`账户被限额锁住`} />
            {lock}
          </span>
        )}
        <Button size="sm" aria-label={t`给${accountName}添加限额`} onClick={onAdd}>
          {t`添加限额…`}
        </Button>
      </header>
      <p className="kc-ll-today">{todayText(view, account)}</p>
      {rows.length === 0 ? (
        <p className="kc-lt-hint">{t`这个账户还没有限额。`}</p>
      ) : (
        <table className="kc-ll-table">
          <thead>
            <tr>
              <th scope="col">{t`限额`}</th>
              <th scope="col">{t({ message: '额度', context: '限额' })}</th>
              <th scope="col">{t`使用度`}</th>
              <th scope="col">{t`当前`}</th>
              <th scope="col">{t`越限时`}</th>
              <th scope="col">{t`状态`}</th>
              <th scope="col">
                <span className="kc-visually-hidden">{t`操作`}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.flatMap((row) => {
              const rowName = row.name
              return [
                <tr key={row.key} className={`is-${row.level}`} data-testid={`limit-${row.limit.kind}`}>
                  <th scope="row">{row.name}</th>
                  <td>{row.limitText}</td>
                  <td>
                    <UsageBar usage={row.usage} level={row.level} label={t`${rowName}使用度`} />
                  </td>
                  <td>
                    {row.current}
                    {row.current !== null && row.estimate && <span className="kc-ll-est"> {t`估算`}</span>}
                  </td>
                  <td>{row.actionText}</td>
                  <td className={`kc-ll-state is-${row.level}`}>{row.stateText}</td>
                  <td className="kc-ll-ops">
                    <Button size="sm" aria-label={t`改${rowName}`} onClick={() => onEdit(row)}>
                      {t`改`}
                    </Button>
                    <Button size="sm" variant="danger" aria-label={t`删除${rowName}`} onClick={() => onDelete(row)}>
                      {t`删`}
                    </Button>
                  </td>
                </tr>,
                ...(row.pending
                  ? [
                      <tr key={`${row.key}-pending`} className="kc-ll-pending">
                        <td colSpan={7}>
                          <span className="kc-ll-pending-text">
                            {t`放宽待生效`} · {pendingText(row.pending, account)} ·{' '}
                            {now >= row.pending.confirmableAt
                              ? t`冷却已过，${plural(Math.max(1, Math.ceil((row.pending.expiresAt - now) / 86_400_000)), { other: '# 天' })}内确认有效`
                              : t`剩 ${countdown(row.pending.confirmableAt - now)}`}
                            {t`，期间旧限额继续管用`}
                          </span>
                          <span className="kc-ll-ops">
                            <Button size="sm" onClick={() => onPending('pending.cancel', row.pending!.id)}>
                              {t`取消放宽`}
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={now < row.pending.confirmableAt}
                              title={
                                now < row.pending.confirmableAt
                                  ? t({ message: '冷却期还没到', context: 'tooltip' })
                                  : undefined
                              }
                              onClick={() => onPending('pending.confirm', row.pending!.id)}
                            >
                              {t`确认放宽生效`}
                            </Button>
                          </span>
                        </td>
                      </tr>,
                    ]
                  : []),
              ]
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}
