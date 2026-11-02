// SPDX-License-Identifier: AGPL-3.0-only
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
  const { i18n } = useLingui()
  useDisplayZone()
  const rows = limitRows(view, account)
  const lock = lockText(view, account)
  return (
    <section className="kc-ll-account" aria-label={`${account.name} 的限额`}>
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
            <Led state="danger" label="账户被限额锁住" />
            {lock}
          </span>
        )}
        <Button size="sm" aria-label={`给${account.name}添加限额`} onClick={onAdd}>
          添加限额…
        </Button>
      </header>
      <p className="kc-ll-today">{todayText(view, account)}</p>
      {rows.length === 0 ? (
        <p className="kc-lt-hint">这个账户还没有限额。</p>
      ) : (
        <table className="kc-ll-table">
          <thead>
            <tr>
              <th scope="col">限额</th>
              <th scope="col">额度</th>
              <th scope="col">使用度</th>
              <th scope="col">当前</th>
              <th scope="col">越限时</th>
              <th scope="col">状态</th>
              <th scope="col">
                <span className="kc-visually-hidden">操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.flatMap((row) => [
              <tr key={row.key} className={`is-${row.level}`} data-testid={`limit-${row.limit.kind}`}>
                <th scope="row">{row.name}</th>
                <td>{row.limitText}</td>
                <td>
                  <UsageBar usage={row.usage} level={row.level} label={`${row.name}使用度`} />
                </td>
                <td>
                  {row.current}
                  {row.current !== null && row.estimate && <span className="kc-ll-est"> 估算</span>}
                </td>
                <td>{row.actionText}</td>
                <td className={`kc-ll-state is-${row.level}`}>{row.stateText}</td>
                <td className="kc-ll-ops">
                  <Button size="sm" aria-label={`改${row.name}`} onClick={() => onEdit(row)}>
                    改
                  </Button>
                  <Button size="sm" variant="danger" aria-label={`删除${row.name}`} onClick={() => onDelete(row)}>
                    删
                  </Button>
                </td>
              </tr>,
              ...(row.pending
                ? [
                    <tr key={`${row.key}-pending`} className="kc-ll-pending">
                      <td colSpan={7}>
                        <span className="kc-ll-pending-text">
                          放宽待生效 · {pendingText(row.pending, account)} ·{' '}
                          {now >= row.pending.confirmableAt
                            ? `冷却已过，${Math.max(1, Math.ceil((row.pending.expiresAt - now) / 86_400_000))} 天内确认有效`
                            : `剩 ${countdown(row.pending.confirmableAt - now)}`}
                          ，期间旧限额继续管用
                        </span>
                        <span className="kc-ll-ops">
                          <Button size="sm" onClick={() => onPending('pending.cancel', row.pending!.id)}>
                            取消放宽
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={now < row.pending.confirmableAt}
                            title={now < row.pending.confirmableAt ? '冷却期还没到' : undefined}
                            onClick={() => onPending('pending.confirm', row.pending!.id)}
                          >
                            确认放宽生效
                          </Button>
                        </span>
                      </td>
                    </tr>,
                  ]
                : []),
            ])}
          </tbody>
        </table>
      )}
    </section>
  )
}
