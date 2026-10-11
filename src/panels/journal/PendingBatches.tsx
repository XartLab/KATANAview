import type { LedgerAction, LedgerResult } from '../../ledger/actions'
import type { Batch } from '../../ledger/types'
import { Button } from '../../ui/Button'

// Agent 补录的批次先是「待确认」，不进持仓与统计（AGENTS.md：Agent 输出人工接受后才生效，决策记录 0014）。
// 在成交页上面列出来，人看过成交后接受或拒绝（batch.accept / batch.reject）。

export function PendingBatches({
  batches,
  accountName,
  act,
}: {
  batches: readonly Batch[]
  accountName: (accountId: string) => string
  act: (action: LedgerAction) => LedgerResult
}) {
  if (batches.length === 0) return null
  return (
    <ul className="kc-jr-pending" aria-label="待确认的补录">
      {batches.map((batch) => (
        <li key={batch.id}>
          <span>
            Agent 往「{accountName(batch.accountId)}」补录了 {batch.added} 条，待确认（确认前不进统计）
          </span>
          <Button size="sm" variant="primary" onClick={() => act({ type: 'batch.accept', batch: batch.id })}>
            接受
          </Button>
          <Button size="sm" onClick={() => act({ type: 'batch.reject', batch: batch.id })}>
            拒绝
          </Button>
        </li>
      ))}
    </ul>
  )
}
