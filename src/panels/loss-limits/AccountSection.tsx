// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout, type GridRowProps } from '@katana-ui/react/blocks'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { AccountRiskView, PendingChange } from '../../execution/risk'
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

const limitRowProps = (row: LimitRow): GridRowProps => ({
  className: `is-${row.level}`,
  'data-testid': `limit-${row.limit.kind}`,
})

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
  const columns: GridColumn<LimitRow>[] = [
    { id: 'name', rowHeader: true, text: (row) => row.name },
    { id: 'amount', text: (row) => row.limitText },
    {
      id: 'usage',
      type: 'custom',
      text: (row) => (row.usage === null ? '' : `${Math.round(row.usage * 100)}%`),
      cell: (row) => {
        const rowName = row.name
        return <UsageBar usage={row.usage} level={row.level} label={t`${rowName}使用度`} />
      },
    },
    {
      id: 'current',
      type: 'custom',
      text: (row) => row.current ?? '',
      cell: (row) => (
        <span>
          {row.current}
          {row.current !== null && row.estimate && <span className="kc-ll-est"> {t`估算`}</span>}
        </span>
      ),
    },
    { id: 'action', text: (row) => row.actionText },
    {
      id: 'state',
      type: 'custom',
      text: (row) => row.stateText,
      cell: (row) => <span className={`kc-ll-state is-${row.level}`}>{row.stateText}</span>,
    },
    {
      id: 'ops',
      type: 'custom',
      cell: (row) => {
        const rowName = row.name
        return (
          <span className="kc-ll-ops">
            <Button size="sm" aria-label={t`改${rowName}`} onClick={() => onEdit(row)}>
              {t`改`}
            </Button>
            <Button size="sm" variant="danger" aria-label={t`删除${rowName}`} onClick={() => onDelete(row)}>
              {t`删`}
            </Button>
          </span>
        )
      },
    },
  ]
  const layout: GridColumnLayout[] = [
    { id: 'name', label: t`限额`, width: 150, visible: true },
    { id: 'amount', label: t({ message: '额度', context: '限额' }), width: 110, visible: true },
    { id: 'usage', label: t`使用度`, width: 150, visible: true },
    { id: 'current', label: t`当前`, width: 120, visible: true },
    { id: 'action', label: t`越限时`, width: 110, visible: true },
    { id: 'state', label: t`状态`, width: 90, visible: true },
    { id: 'ops', label: t`操作`, width: 110, visible: true, align: 'end' },
  ]
  const pendingNote = (pending: PendingChange) => (
    <div className="kc-ll-pending">
      <span className="kc-ll-pending-text">
        {t`放宽待生效`} · {pendingText(pending, account)} ·{' '}
        {now >= pending.confirmableAt
          ? t`冷却已过，${plural(Math.max(1, Math.ceil((pending.expiresAt - now) / 86_400_000)), { other: '# 天' })}内确认有效`
          : t`剩 ${countdown(pending.confirmableAt - now)}`}
        {t`，期间旧限额继续管用`}
      </span>
      <span className="kc-ll-ops">
        <Button size="sm" onClick={() => onPending('pending.cancel', pending.id)}>
          {t`取消放宽`}
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={now < pending.confirmableAt}
          title={now < pending.confirmableAt ? t({ message: '冷却期还没到', context: 'tooltip' }) : undefined}
          onClick={() => onPending('pending.confirm', pending.id)}
        >
          {t`确认放宽生效`}
        </Button>
      </span>
    </div>
  )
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
        <DataGrid
          // KatanaUI 0.4.0 起表默认收列（KatanaUI #122）；哪些表收、列怎么排优先级在 #2274 定，先保持原来的横向滚动。
          collapseColumns={false}
          columns={columns}
          layout={layout}
          rows={rows}
          rowId={(row) => row.key}
          label={t`限额`}
          rowProps={limitRowProps}
          renderSubRow={(row) => row.pending && pendingNote(row.pending)}
          defaultExpanded={(row) => row.pending !== null}
          density="relaxed"
          selectable={false}
          autoRowHeight
          ruled
          stretch
          fit
          classNames={{ root: 'kc-ll-grid' }}
        />
      )}
    </section>
  )
}
