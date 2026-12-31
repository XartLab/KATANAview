// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { Ledger, ReconcileRun } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { ListTable } from '../../kit/table/ListTable'
import { useLedgerRead } from '../../ledger-tables/use-ledger'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'

export function VenueChecks({ ids, from, to }: { ids: string; from: number; to: number }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [picked, setPicked] = useState('')
  const runs = useLedgerRead(
    useCallback(
      (ledger: Ledger) =>
        (JSON.parse(ids) as string[])
          .flatMap((account) =>
            (ledger.queryAll({ kind: 'reconcileRuns', account }) as ReconcileRun[]).filter(
              (run) => run.deletedAt === null && run.to >= from && run.from <= to,
            ),
          )
          .sort((a, b) => b.at - a.at),
      [ids, from, to],
    ),
  )
  const key = (r: ReconcileRun) => JSON.stringify([r.accountId, r.id])
  const current = runs.find((r) => key(r) === picked) ?? runs.find((r) => r.status !== 'ok') ?? runs[0]
  if (!current) return null
  const layers = { trades: t`成交`, bills: t`账单`, balance: t`余额` }
  const statuses = { ok: t`已核平`, diff: t`有差额`, incomplete: t`资料不足` }
  return (
    <details>
      <summary>
        {t`交易所核对批次`} · {runs.length}
      </summary>
      <ListTable
        label={t`交易所核对批次`}
        rows={runs}
        rowId={key}
        columns={[
          {
            id: 'account',
            label: t`账户`,
            width: 142,
            cell: (r) => (
              <Button size="sm" aria-pressed={current === r} onClick={() => setPicked(key(r))}>
                {r.accountId}
              </Button>
            ),
          },
          { id: 'layer', label: t`类别`, width: 86, cell: (r) => layers[r.layer] },
          { id: 'at', label: t`核对时间`, width: 166, cell: (r) => formatDateTime(r.at, zone) },
          { id: 'state', label: t`状态`, width: 108, cell: (r) => statuses[r.status] },
          { id: 'ours', label: t`台账`, width: 88, cell: (r) => String(r.counts.ours) },
          { id: 'theirs', label: t`交易所`, width: 90, cell: (r) => String(r.counts.theirs) },
          { id: 'matched', label: t`匹配数`, width: 90, cell: (r) => String(r.counts.matched) },
        ]}
      />
      <div className="kc-cost-note">
        {current.endpoint} · {formatDateTime(current.from, zone)} – {formatDateTime(current.to, zone)}{' '}
        {current.gaps?.map((g) => g.kind + ' × ' + g.count).join(' · ')}
      </div>
      {!!current.diffs.length && (
        <ListTable
          label={t`批次差异`}
          rows={current.diffs.map((diff, i) => ({ ...diff, i }))}
          rowId={(r) => String(r.i)}
          columns={[
            { id: 'field', label: t`字段`, width: 103, cell: (r) => r.field ?? r.kind },
            { id: 'local', label: t`台账编号`, width: 168, cell: (r) => r.ourId ?? '—' },
            { id: 'remote', label: t`交易所编号`, width: 168, cell: (r) => r.theirId ?? '—' },
            { id: 'ours', label: t`台账`, width: 145, cell: (r) => (r.ours ?? '—') + ' ' + (r.currency?.ours ?? '') },
            {
              id: 'theirs',
              label: t`交易所`,
              width: 145,
              cell: (r) => (r.theirs ?? '—') + ' ' + (r.currency?.theirs ?? ''),
            },
          ]}
        />
      )}
    </details>
  )
}
