// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { parseDec } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { TextInput } from '../../../ui/TextInput'
import { downloadText } from '../../kit/download'
import { ListTable } from '../../kit/table/ListTable'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { observedSnapshots, type AccountHistory } from './portfolio-performance'

const header = 'account,time,currency,wallet,equity'
type Statement = { account: string; time: number; currency: string; wallet: string; equity: string }
type Review = { note: string; status: 'open' | 'reviewed'; updated: number }
const identity = (r: Pick<Statement, 'account' | 'time' | 'currency'>) =>
  JSON.stringify([r.account, r.time, r.currency])

function parseStatement(text: string, ids: Set<string>) {
  const [first, ...lines] = text.trim().split(/\r?\n/)
  if (first !== header || !lines.length) throw Error()
  const seen = new Set<string>()
  return lines.map((line) => {
    const cells = line.split(',').map((s) => s.trim())
    const [account, stamp, currency, wallet, equity] = cells
    const time = /^\d{13}$/.test(stamp) ? Number(stamp) : /T.+(Z|[+-]\d\d:\d\d)$/.test(stamp) ? Date.parse(stamp) : NaN
    const row = { account, time, currency, wallet, equity }
    if (
      cells.length !== 5 ||
      !ids.has(account) ||
      !Number.isSafeInteger(time) ||
      !/^[A-Z0-9]{2,16}$/.test(currency) ||
      ![wallet, equity].every((n) => /^-?\d{1,30}(\.\d{1,30})?$/.test(n) && parseDec(n)) ||
      seen.has(identity(row))
    )
      throw Error()
    seen.add(identity(row))
    return row
  })
}

export function CustodyStatement({
  histories,
  from,
  to,
}: {
  histories: readonly (readonly [string, AccountHistory])[]
  from: number
  to: number
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [rows, setRows] = useState<Statement[]>([])
  const [notes, setNotes] = useState<Record<string, Review>>({})
  const [invalid, setInvalid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [only, setOnly] = useState(true)
  const local = new Map(
    histories.flatMap(([account, h]) =>
      observedSnapshots(h, from, to, account).map(
        (s) => [identity({ account, time: s.time, currency: s.currency }), s] as const,
      ),
    ),
  )
  const results = rows
    .filter((r) => r.time >= from && r.time <= to)
    .map((row) => {
      const snap = local.get(identity(row))
      const wallet = parseDec(snap?.wallet)?.minus(row.wallet)
      const equity = parseDec(snap?.equity)?.minus(row.equity)
      const key = JSON.stringify([identity(row), snap?.rev, snap?.wallet, snap?.equity])
      return {
        row,
        key,
        wallet: wallet?.toFixed(),
        equity: equity?.toFixed(),
        matched: wallet?.isZero() && equity?.isZero(),
        review: notes[key],
      }
    })
  const breaks = results.filter((r) => !r.matched)
  const template = () =>
    downloadText(
      [
        header,
        ...histories.map(([id, h]) => {
          const last = observedSnapshots(h, from, to, id).at(-1)
          return [id, last?.time ?? to, last?.currency ?? '', '', ''].join(',')
        }),
      ].join('\r\n'),
      'custody-template.csv',
    )
  return (
    <details>
      <summary>{t`外部托管对账`} · CSV</summary>
      <div className="kc-cost-note">{t`按账户、时刻和原币精确匹配，差额为台账减托管。时间用毫秒或带时区的 ISO 时间。`}</div>
      <div className="kc-cost-chips">
        <Button size="sm" onClick={template}>{t`下载对账模板`}</Button>
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label={t`导入托管对账单`}
          disabled={busy}
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!file) return
            setBusy(true)
            try {
              if (file.size > 2000000) throw Error()
              const parsed = parseStatement(await file.text(), new Set(histories.map(([id]) => id)))
              setRows(parsed)
              setNotes({})
              setInvalid(false)
            } catch {
              setInvalid(true)
            } finally {
              setBusy(false)
            }
          }}
        />
        {invalid && <span role="alert">{t`导入失败，请检查账户、时间、金额及重复行，文件上限 2 MB。`}</span>}
      </div>
      {!!rows.length && (
        <>
          <div className="kc-cost-chips">
            {t`选区内`} {results.length} / {rows.length} · {t`待核差异`}{' '}
            {breaks.filter((r) => r.review?.status !== 'reviewed').length}
            <Button size="sm" aria-pressed={only} onClick={() => setOnly(!only)}>{t`仅差异`}</Button>
            <Button
              size="sm"
              disabled={!results.length}
              onClick={() =>
                downloadText(JSON.stringify({ from, to, results }, null, 2), 'custody-review.json', 'application/json')
              }
            >{t`导出选区核对记录`}</Button>
          </div>
          <ListTable
            label={t`托管核对明细`}
            rows={only ? breaks : results}
            rowId={(r) => r.key}
            columns={[
              { id: 'account', label: t`账户`, width: 145, cell: (r) => r.row.account },
              { id: 'time', label: t`时间`, width: 164, cell: (r) => formatDateTime(r.row.time, zone) },
              { id: 'currency', label: t`币种`, width: 70, cell: (r) => r.row.currency },
              { id: 'wallet', label: t`钱包差额`, width: 110, cell: (r) => r.wallet ?? '—' },
              { id: 'equity', label: t`权益差额`, width: 110, cell: (r) => r.equity ?? '—' },
              {
                id: 'state',
                label: t`状态`,
                width: 104,
                cell: (r) => (r.matched ? t`已核平` : r.wallet == null || r.equity == null ? t`缺同刻快照` : t`有差额`),
              },
              {
                id: 'note',
                label: t`复核说明`,
                width: 200,
                cell: (r) =>
                  r.matched ? (
                    '—'
                  ) : (
                    <TextInput
                      size="sm"
                      aria-label={t`复核说明`}
                      value={r.review?.note ?? ''}
                      maxLength={200}
                      onChange={(e) => {
                        const note = e.target.value
                        setNotes((prev) => ({ ...prev, [r.key]: { note, status: 'open', updated: Date.now() } }))
                      }}
                    />
                  ),
              },
              {
                id: 'review',
                label: t`复核`,
                width: 105,
                cell: (r) =>
                  r.matched ? (
                    '—'
                  ) : (
                    <Button
                      size="sm"
                      disabled={!r.review?.note.trim()}
                      onClick={() =>
                        setNotes((prev) => ({
                          ...prev,
                          [r.key]: {
                            ...r.review,
                            status: r.review?.status === 'reviewed' ? 'open' : 'reviewed',
                            updated: Date.now(),
                          },
                        }))
                      }
                    >
                      {r.review?.status === 'reviewed' ? t`重新打开` : t`确认复核`}
                    </Button>
                  ),
              },
            ]}
          />
        </>
      )}
    </details>
  )
}
