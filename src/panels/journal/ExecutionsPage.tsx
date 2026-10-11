import { Plus, Trash2 } from 'lucide-react'
import { useMemo } from 'react'
import type { LedgerAction, LedgerResult } from '../../ledger/actions'
import type { Account, Batch, Trade } from '../../ledger/types'
import { Button } from '../../ui/Button'
import { PanelState } from '../kit/PanelState'
import { ConfirmButton } from './ConfirmButton'
import { codeOf, exchangeOf, formatAmount, formatDateTime, SIDE_NAMES } from './journal-view'
import { PendingBatches } from './PendingBatches'
import { VirtualTable, type TableColumn } from './VirtualTable'

// 成交页（照 ATAS X Trading Journal 的 Executions 页，#232 实测：Account、Instrument、Exchange、Direction、Volume、Price、Time、
// Exchange ID、Order ID）：台账里的原始成交，用来核对；能手工补录（New execution，补录窗在 ExecutionDialog）。
// ATAS 的右键有 Remove：这里每行末尾一个删除，点两下才删（台账里的记录是敲进去的，误点一下不能就没了）。
// Agent 补录的待确认批次也列在这里，标着「待确认」，上面一栏接受或拒绝。

export function ExecutionsPage({
  trades,
  pending,
  batches,
  accounts,
  onAdd,
  act,
}: {
  trades: readonly Trade[]
  pending: readonly Trade[]
  batches: readonly Batch[]
  accounts: readonly Account[]
  onAdd: () => void
  act: (action: LedgerAction) => LedgerResult
}) {
  const names = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts])
  const pendingIds = useMemo(() => new Set(pending.map((t) => t.id)), [pending])
  const sorted = useMemo(
    () => [...trades, ...pending].sort((a, b) => b.time - a.time || b.seq - a.seq || (a.id < b.id ? -1 : 1)),
    [trades, pending],
  )
  const accountName = (id: string) => names.get(id) ?? '—'
  const columns: TableColumn<Trade>[] = [
    {
      id: 'account',
      label: '账户',
      width: 112,
      render: (t) => (pendingIds.has(t.id) ? `待确认 · ${accountName(t.accountId)}` : accountName(t.accountId)),
    },
    { id: 'instrument', label: '品种', width: 120, render: (t) => codeOf(t.instrument) },
    { id: 'exchange', label: '交易所', width: 84, render: (t) => exchangeOf(t.instrument) || '—' },
    {
      id: 'direction',
      label: '方向',
      width: 72,
      render: (t) => <span className={t.side === 'buy' ? 'is-up' : 'is-down'}>{SIDE_NAMES[t.side]}</span>,
    },
    {
      id: 'qty',
      label: '数量',
      width: 84,
      align: 'end',
      render: (t) => <span className="kc-jr-num">{formatAmount(t.qty)}</span>,
    },
    {
      id: 'price',
      label: '价格',
      width: 96,
      align: 'end',
      render: (t) => <span className="kc-jr-num">{formatAmount(t.price)}</span>,
    },
    {
      id: 'time',
      label: '时间',
      width: 156,
      render: (t) => <span className="kc-jr-num">{formatDateTime(t.time)}</span>,
    },
    { id: 'execId', label: '成交号', width: 120, render: (t) => t.execId ?? '—' },
    { id: 'orderId', label: '委托号', width: 120, grow: true, render: (t) => t.orderId ?? '—' },
    {
      id: 'remove',
      label: '',
      width: 96,
      render: (t) =>
        pendingIds.has(t.id) ? null : (
          <ConfirmButton
            label={`删除成交：${codeOf(t.instrument)} ${formatDateTime(t.time)}`}
            confirmLabel="确认删除？"
            onConfirm={() => act({ type: 'trade.delete', ids: [t.id] })}
          >
            <Trash2 aria-hidden="true" /> 删除
          </ConfirmButton>
        ),
    },
  ]
  return (
    <div className="kc-jr-executions">
      <PendingBatches batches={batches} accountName={accountName} act={act} />
      <div className="kc-jr-exec-bar">
        <span>{sorted.length} 笔成交</span>
        <Button size="sm" onClick={onAdd}>
          <Plus aria-hidden="true" /> 补录成交
        </Button>
      </div>
      {sorted.length === 0 ? (
        <PanelState
          tag="空"
          title="没有成交记录"
          actions={
            <Button variant="primary" onClick={onAdd}>
              补录成交
            </Button>
          }
        >
          <p>台账里还没有符合过滤条件的成交。手工补录一笔，或者导入交易所的成交文件。</p>
        </PanelState>
      ) : (
        <VirtualTable
          label="成交"
          columns={columns}
          rows={sorted}
          rowKey={(t) => t.id}
          rowClass={(t) => (pendingIds.has(t.id) ? 'is-pending' : '')}
          rowTitle={(t) => (pendingIds.has(t.id) ? 'Agent 补录的，待确认：接受以后才进持仓与统计' : undefined)}
        />
      )}
    </div>
  )
}
