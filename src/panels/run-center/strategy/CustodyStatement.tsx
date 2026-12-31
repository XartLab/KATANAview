// SPDX-License-Identifier: AGPL-3.0-only
import { custodyBalances, reviewHistory, type Statement, type SyncInput, type Review } from './custody-sync'
import { useState } from 'react'
import type { PortfolioAudit } from './use-portfolio-history'
import { useLingui } from '@lingui/react/macro'
import { instanceKey, fillKey } from './selection'
import type { StrategyView } from './types'
import type { readAttribution } from './portfolio-performance'
import { parseDec, ZERO } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { TextInput } from '../../../ui/TextInput'
import { downloadText } from '../../kit/download'
import { ListTable } from '../../kit/table/ListTable'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { observedSnapshots } from './portfolio-performance'

const header = 'account,time,currency,wallet,equity'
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
  instances = [],
  audit,
  accounts,
  margins,
  frame,
  now,
  histories,
  from,
  to,
}: SyncInput & {
  instances?: StrategyView['instances']
  histories: readonly (readonly [string, ReturnType<typeof readAttribution>])[]
  audit: PortfolioAudit
  from: number
  to: number
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [imported, setRows] = useState<Statement[]>([])
  const [reviewer, setReviewer] = useState('')
  const [failed, setFailed] = useState(false)
  const [legacy] = useState(() => {
    try {
      return reviewHistory()
    } catch {
      return null
    }
  })
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const visible = [
    ...(legacy ?? []).filter((e) => accounts.some((a) => a.id === e.account)).map((e) => ({ ...e, id: null })),
    ...audit.events,
  ]
  const notes = new Map(audit.events.map((event) => [event.key, event]))
  const synced = custodyBalances({ accounts, margins, frame, now })
  const rows = [...synced, ...imported]
  const save = async (key: string, account: string, note: string, status: Review['status']) => {
    const ok = await audit.save({
      key,
      account,
      note: note.trim(),
      status,
      reviewer: reviewer.trim(),
      previous: notes.get(key)?.id ?? null,
    })
    setFailed(!ok)
  }
  const [invalid, setInvalid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [only, setOnly] = useState(false)
  const local = new Map(
    histories.flatMap(([account, h]) =>
      observedSnapshots(h, 0, Number.MAX_SAFE_INTEGER, account).map(
        (s) => [identity({ account, time: s.time, currency: s.currency }), s] as const,
      ),
    ),
  )
  const results = rows
    .filter((r) => r.source || (r.time >= from && r.time <= to))
    .map((row) => {
      const live = row.source === 'paper' || row.source === 'engine'
      const snap = live ? undefined : local.get(identity(row))
      const wallet = row.wallet === null ? undefined : parseDec(snap?.wallet)?.minus(row.wallet)
      const equity = row.equity === null ? undefined : parseDec(snap?.equity)?.minus(row.equity)
      const key = JSON.stringify([
        row.source ?? 'csv',
        row.account,
        row.currency,
        live ? null : row.time,
        row.wallet,
        row.equity,
        row.gap,
        snap?.rev,
        snap?.wallet,
        snap?.equity,
      ])
      const review = notes.get(key)
      return {
        live,
        note: drafts[key] ?? review?.note ?? '',
        row,
        key,
        wallet: wallet?.toFixed(),
        equity: equity?.toFixed(),
        matched: live ? parseDec(row.gap)?.isZero() : wallet?.isZero() && equity?.isZero(),
        review,
      }
    })
  const ledgerTrades = new Map(
    histories.map(([id, h]) => [
      id,
      new Map(
        h.trades.filter((t) => t.accountId === id && t.kind === 'fill' && t.deletedAt === null).map((t) => [t.id, t]),
      ),
    ]),
  )
  const receipts = instances.flatMap((instance) => {
    const account = instance.ledgerAccountId
    if (!account || !ledgerTrades.has(account)) return []
    return instance.fills
      .filter((f) => !f.fromLedger && f.tsEvent != null && f.tsEvent >= from && f.tsEvent <= to)
      .map((f) => {
        const trade = f.ledgerId ? ledgerTrades.get(account)?.get(f.ledgerId) : undefined
        const qty = trade ? parseDec(f.lastQty)?.minus(trade.qty) : null
        const price = trade ? parseDec(f.lastPx)?.minus(trade.price) : null
        const fees = trade?.fees.filter((x) => x.kind === 'commission' && x.currency === f.commissionCurrency)
        const fee = fees?.length
          ? parseDec(f.commission)?.minus(fees.reduce((sum, x) => sum.plus(x.amount), ZERO))
          : null
        const conflict =
          trade &&
          (trade.side.toUpperCase() !== f.orderSide ||
            trade.time !== f.tsEvent ||
            !qty?.isZero() ||
            !price?.isZero() ||
            (fee && !fee.isZero()))
        const key = JSON.stringify([
          account,
          instanceKey(instance),
          fillKey(f),
          f.tsEvent,
          f.lastQty,
          f.lastPx,
          f.commission,
          f.commissionCurrency,
          trade?.id,
          trade?.rev,
        ])
        const review = notes.get(key)
        return { key, account, f, trade, qty, price, fee, conflict, review, note: drafts[key] ?? review?.note ?? '' }
      })
  })
  const action = (r: { key: string; account: string; note: string; review?: Review }) => (
    <>
      <TextInput
        size="sm"
        aria-label={t`复核说明`}
        maxLength={200}
        value={r.note}
        disabled={r.review?.status === 'reviewed'}
        onChange={(e) => {
          const value = e.target.value
          setDrafts((prev) => ({ ...prev, [r.key]: value }))
        }}
      />
      <Button
        size="sm"
        disabled={audit.disabled || !r.note.trim() || !reviewer.trim()}
        onClick={() => void save(r.key, r.account, r.note, r.review?.status === 'reviewed' ? 'open' : 'reviewed')}
      >
        {r.review?.status === 'reviewed' ? t`重新打开` : t`确认复核`}
      </Button>
    </>
  )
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
      <summary>
        {t`自动托管对账`} · {synced.length}
      </summary>
      <div className="kc-cost-note">{t`最新回报独立于历史选区。引擎核对总额与可用加冻结，本机核对权益与余额加浮盈。`}</div>
      <div className="kc-cost-chips">
        <TextInput
          size="sm"
          aria-label={t`复核人`}
          placeholder={t`复核人`}
          value={reviewer}
          maxLength={60}
          onChange={(e) => setReviewer(e.target.value)}
        />
        {!legacy && <span role="alert">{t`本机复核记录读写失败`}</span>}
        {(failed || audit.failed) && <span role="alert">{t`服务端复核同步失败，请核对最新记录后重试`}</span>}
        <Button
          size="sm"
          disabled={!visible.length}
          onClick={() => downloadText(JSON.stringify(visible, null, 2), 'custody-history.json', 'application/json')}
        >{t`导出复核历史`}</Button>
      </div>
      <details>
        <summary>
          {t`撮合成交与台账`} · {receipts.length}
        </summary>
        <ListTable
          label={t`撮合成交与台账`}
          rows={receipts}
          rowId={(r) => r.key}
          columns={[
            { id: 'account', label: t`账户`, width: 125, cell: (r) => r.account },
            { id: 'trade', label: t`成交编号`, width: 138, cell: (r) => r.f.tradeId },
            { id: 'symbol', label: t`品种`, width: 128, cell: (r) => r.f.instrumentId },
            { id: 'qty', label: t`数量差`, width: 85, cell: (r) => r.qty?.toFixed() ?? '—' },
            { id: 'px', label: t`价格差`, width: 90, cell: (r) => r.price?.toFixed() ?? '—' },
            {
              id: 'fee',
              label: t`佣金差`,
              width: 104,
              cell: (r) => (r.fee ? r.fee.toFixed() + ' ' + r.f.commissionCurrency : '—'),
            },
            {
              id: 'state',
              label: t`状态`,
              width: 104,
              cell: (r) => (!r.trade ? t`未匹配` : r.conflict ? t`有差额` : !r.fee ? t`费用待核` : t`已核平`),
            },
            { id: 'review', label: t`复核`, width: 280, cell: (r) => (r.conflict || !r.fee ? action(r) : '—') },
          ]}
        />
      </details>
      <details>
        <summary>
          {t`复核留痕`} · {visible.length}
        </summary>
        <ListTable
          label={t`复核留痕`}
          rows={visible
            .slice()
            .reverse()
            .map((e, i) => ({ ...e, i }))}
          rowId={(e) => e.id ?? String(e.i)}
          columns={[
            { id: 'time', label: t`时间`, width: 160, cell: (e) => formatDateTime(e.updated, zone) },
            { id: 'source', label: t`来源`, width: 96, cell: (e) => (e.id ? t`服务端` : t`本机`) },
            { id: 'user', label: t`复核人`, width: 110, cell: (e) => e.reviewer },
            { id: 'account', label: t`账户`, width: 140, cell: (e) => e.account },
            {
              id: 'status',
              label: t`动作`,
              width: 110,
              cell: (e) => (e.status === 'reviewed' ? t`确认复核` : t`重新打开`),
            },
            { id: 'note', label: t`复核说明`, width: 215, cell: (e) => e.note },
            { id: 'ref', label: t`核对依据`, width: 260, cell: (e) => <span title={e.key}>{e.key}</span> },
          ]}
        />
      </details>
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
      </details>
      {!!rows.length && (
        <>
          <div className="kc-cost-chips">
            {t`当前显示`} {results.length} / {rows.length} · {t`待核差异`}{' '}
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
              { id: 'source', label: t`来源`, width: 90, cell: (r) => r.row.source ?? 'CSV' },
              { id: 'balance', label: t`回报余额`, width: 108, cell: (r) => r.row.wallet ?? '—' },
              { id: 'reported', label: t`回报权益`, width: 112, cell: (r) => r.row.equity ?? '—' },
              { id: 'gap', label: t`回报差额`, width: 105, cell: (r) => r.row.gap ?? '—' },
              { id: 'wallet', label: t`钱包差额`, width: 110, cell: (r) => r.wallet ?? '—' },
              { id: 'equity', label: t`权益差额`, width: 110, cell: (r) => r.equity ?? '—' },
              {
                id: 'state',
                label: t`状态`,
                width: 104,
                cell: (r) =>
                  r.matched
                    ? t`已核平`
                    : r.live
                      ? r.row.gap == null
                        ? t`资料不足`
                        : t`有差额`
                      : r.wallet == null || r.equity == null
                        ? t`缺同刻快照`
                        : t`有差额`,
              },
              {
                id: 'note',
                label: t`复核说明`,
                width: 280,
                cell: (r) => (r.matched ? '—' : action({ ...r, account: r.row.account })),
              },
            ]}
          />
        </>
      )}
    </details>
  )
}
