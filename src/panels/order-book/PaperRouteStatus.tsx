// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PaperRouteProgress } from '@katanaview/market/wire/trading'
import { StatStrip } from '../../ui/StatStrip'
import { ListTable } from '../kit/table/ListTable'

export function PaperRouteStatus({
  progress,
  label,
}: {
  progress: PaperRouteProgress
  label: (account: string) => string
}) {
  const { t } = useLingui()
  const names = { submit: t`委托`, fill: t`成交`, cancel: t`撤余确认`, reject: t`拒单` }
  return (
    <>
      <StatStrip
        label={t`改派进度`}
        items={[
          { id: 'sor-target', label: t`母单量`, value: progress.target },
          { id: 'sor-filled', label: t`已成交`, value: progress.filled },
          { id: 'sor-left', label: t`未成交`, value: progress.remaining },
          { id: 'sor-duplicate', label: t`重复回报`, value: String(progress.duplicates) },
          { id: 'sor-reordered', label: t`乱序回报`, value: String(progress.reordered) },
        ]}
      />
      <ListTable
        label={t`改派回报`}
        rows={progress.events}
        rowId={(r) => String(r.seq)}
        columns={[
          { id: 'seq', label: t`序号`, width: 60, cell: (r) => String(r.seq) },
          { id: 'event', label: t`事件`, width: 84, cell: (r) => names[r.kind] },
          { id: 'account', label: t`场所`, width: 140, cell: (r) => label(r.account) },
          { id: 'qty', label: t`数量`, width: 80, cell: (r) => r.qty },
          { id: 'attempt', label: t`场所请求号`, width: 250, cell: (r) => r.attempt },
          { id: 'orders', label: t`台账委托号`, width: 250, cell: (r) => r.orders?.join(' · ') ?? '—' },
        ]}
      />
    </>
  )
}
