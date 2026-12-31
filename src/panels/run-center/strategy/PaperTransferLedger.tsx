// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { parseDec, ZERO, type Cashflow } from '@katanaview/ledger'
import type { PaperTransferEvent, TradingOpInput } from '@katanaview/market/wire/trading'
import { usePanelHost } from '../../kit/host'
import { TextInput } from '../../../ui/TextInput'
import { LimitAt } from './LimitObservations'
import { usePortfolioHistory, type PortfolioAudit } from './use-portfolio-history'
import { Button } from '../../../ui/Button'
import { ListTable } from '../../kit/table/ListTable'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'

type Props = {
  audit?: PortfolioAudit
  from: string
  to: string
  currency: string
  amount: string
  entries?: readonly Cashflow[]
}
type Step = TradingOpInput<'account.paper.transfer'>['step']

export function PaperTransferLedger({ from, to, currency, amount, entries, audit: shared }: Props) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { execution } = usePanelHost()
  const local = usePortfolioHistory(JSON.stringify([from, to]), !shared)
  const audit = shared ?? local
  const [draft, setDraft] = useState({ id: '', received: '', reviewer: '', note: '' })
  const change = (id: string, key: 'received' | 'reviewer' | 'note', value: string) =>
    setDraft((old) => ({
      ...old,
      ...(old.id === id ? {} : { id, received: '', reviewer: '', note: '' }),
      [key]: value,
    }))
  const [records, setRecords] = useState<PaperTransferEvent[]>([])
  const [check, setCheck] = useState<{ amount: string; available: string; id: string } | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef(0)
  const phases = { pending: t`在途`, settled: t`到账`, reversed: t`已冲正` }
  useEffect(() => {
    const id = ++request.current
    void execution.paperTransfer({ from, to, currency, step: { kind: 'history' } }).then((reply) => {
      if (id !== request.current) return
      if (reply.ok) setRecords(reply.records)
      else setMessage(reply.message)
    })
  }, [execution, from, to, currency])
  const send = async (step: Step) => {
    const id = ++request.current
    setBusy(true)
    setMessage('')
    setCheck(null)
    try {
      const reply = await execution.paperTransfer({ from, to, currency, step })
      if (id !== request.current) return
      if (!reply.ok) {
        setMessage(reply.message)
        return
      }
      setRecords(reply.records)
      if (step.kind !== 'check') {
        audit.refresh()
        setDraft({ id: '', received: '', reviewer: '', note: '' })
      }
      if (reply.checked) setCheck({ ...reply.checked, amount })
      if (reply.duplicate) setMessage(t`重复回报，未重复记账`)
    } finally {
      if (id === request.current) setBusy(false)
    }
  }
  const latest = new Map(records.map((r) => [r.id, r]))
  const transit = [...latest.values()].reduce((sum, r) => sum.plus(r.transit), ZERO)
  const posted = new Map(entries?.filter((f) => f.deletedAt === null && f.currency === currency).map((f) => [f.id, f]))
  const reconcile = (event: PaperTransferEvent) => {
    const flows = event.entries.map((id) => posted.get(id))
    if (!flows.length || flows.some((f) => !f)) return t`待入账`
    const debit = flows.filter((f) => f?.accountId === from).reduce((s, f) => s.plus(f!.amount), ZERO)
    const credit = flows.filter((f) => f?.accountId === to).reduce((s, f) => s.plus(f!.amount), ZERO)
    const amount = parseDec(event.amount)
    if (!amount) return t`资料不足`
    const received = parseDec(event.received ?? event.amount)
    if (!received) return t`资料不足`
    const matches =
      event.phase === 'pending'
        ? debit.eq(amount.negated()) && credit.isZero()
        : event.phase === 'settled'
          ? credit.eq(amount) && debit.isZero()
          : debit.eq(amount) && (flows.length === 1 ? credit.isZero() : credit.eq(received.negated()))
    if (!matches) return t`有差额`
    if (event.reconciliation === 'cleared') {
      const all = records
        .filter((r) => r.id === event.id)
        .flatMap((r) => r.entries)
        .map((id) => posted.get(id))
      if (all.some((f) => !f)) return t`待入账`
      if (
        [from, to].some(
          (id) =>
            !all
              .filter((f) => f?.accountId === id)
              .reduce((s, f) => s.plus(f!.amount), ZERO)
              .isZero(),
        )
      )
        return t`有差额`
      return t`重新核平`
    }
    return t`已核平`
  }
  const action = (r: PaperTransferEvent) => {
    if (latest.get(r.id) !== r || r.phase === 'reversed') return '—'
    const { id } = r
    const active = draft.id === id
    if (r.reconciliation === 'short' && !r.reviewId) {
      return (
        <>
          <TextInput
            size="sm"
            aria-label={t`复核人`}
            placeholder={t`复核人`}
            maxLength={60}
            value={active ? draft.reviewer : ''}
            onChange={(e) => change(id, 'reviewer', e.target.value)}
          />
          <TextInput
            size="sm"
            aria-label={t`复核说明`}
            placeholder={t`复核说明`}
            maxLength={200}
            value={active ? draft.note : ''}
            onChange={(e) => change(id, 'note', e.target.value)}
          />
          <Button
            size="sm"
            disabled={busy || !active || !draft.note.trim() || !draft.reviewer.trim() || !r.received}
            onClick={() =>
              void send({ kind: 'review', id, received: r.received!, reviewer: draft.reviewer, note: draft.note })
            }
          >{t`确认复核`}</Button>
        </>
      )
    }
    const value = active ? draft.received.trim() : ''
    const valid = !value || !!(parseDec(value)?.gt(0) && parseDec(r.amount)?.gte(value))
    return (
      <>
        {r.phase === 'pending' && (
          <TextInput
            size="sm"
            aria-label={t`模拟实收金额`}
            placeholder={r.amount}
            value={value}
            maxLength={40}
            onChange={(e) => change(id, 'received', e.target.value)}
          />
        )}
        {r.reconciliation !== 'short' && (
          <Button
            size="sm"
            disabled={busy || !valid}
            onClick={() => void send({ kind: 'settle', id, ...(value ? { received: value } : {}) })}
          >
            {r.phase === 'pending' ? t`确认到账` : t`重放到账回报`}
          </Button>
        )}
        <Button size="sm" disabled={busy} onClick={() => void send({ kind: 'reverse', id })}>{t`冲正`}</Button>
      </>
    )
  }
  return (
    <section aria-label={t`本机模拟交收`}>
      <div className="kc-cost-chips">
        <Button
          size="sm"
          disabled={busy || !parseDec(amount)?.gt(0)}
          onClick={() => void send({ kind: 'check', amount })}
        >{t`预检调拨`}</Button>
        {check && amount === check.amount && (
          <>
            <span>
              {t`预检可用`} {check.available} {currency}
            </span>
            <Button size="sm" disabled={busy} onClick={() => void send({ kind: 'submit', id: check.id })}>
              {t`确认模拟调拨`} {amount} {currency}
            </Button>
          </>
        )}
        <Button size="sm" disabled={busy} onClick={() => void send({ kind: 'history' })}>{t`刷新调拨流水`}</Button>
        <span>{t`确认后扣减本机模拟余额，到账后转入。冲正按原币退回。`}</span>
        <span>
          {t`在途资金`} {transit.toFixed()} {currency}
        </span>
        {message && <span role="status">{message}</span>}
      </div>
      {records.length > 0 && (
        <ListTable
          label={t`本机模拟调拨流水`}
          rows={[...records].reverse()}
          rowId={(r) => r.id + r.phase}
          columns={[
            { id: 'time', label: t`时间`, width: 150, cell: (r) => formatDateTime(r.time, zone) },
            ...(entries ? [{ id: 'posting', label: t`台账核对`, width: 97, cell: reconcile }] : []),
            { id: 'phase', label: t`阶段`, width: 76, cell: (r) => phases[r.phase] },
            { id: 'amount', label: t`调拨金额`, width: 96, cell: (r) => r.amount + ' ' + currency },
            { id: 'sender', label: t`转出户余额`, width: 114, cell: (r) => r.fromBalance },
            { id: 'via', label: t`在途资金`, width: 98, cell: (r) => r.transit },
            { id: 'recipient', label: t`转入户余额`, width: 114, cell: (r) => r.toBalance },
            { id: 'action', label: t`交收`, width: 310, cell: action },
            {
              id: 'received',
              label: t`实收金额`,
              width: 106,
              cell: (r) => (r.phase === 'settled' ? (r.received ?? r.amount) + ' ' + currency : '—'),
            },
            {
              id: 'gap',
              label: t`到账差异`,
              width: 136,
              cell: (r) =>
                r.reconciliation === 'short'
                  ? t`少收` + ' ' + r.transit + ' ' + currency
                  : r.reconciliation === 'cleared'
                    ? t`重新核平`
                    : '—',
            },
            {
              id: 'review',
              label: t`复核留痕`,
              width: 300,
              cell: (r) => {
                const event = r.reviewId && audit.events.find((e) => e.id === r.reviewId && e.account === to)
                return event
                  ? [event.reviewer, formatDateTime(event.updated, zone), event.note].join(' · ')
                  : (r.reviewId ?? '—')
              },
            },
            {
              id: 'fromRisk',
              label: t`转出户生效限额`,
              width: 220,
              cell: (r) => <LimitAt audit={audit} account={from} time={r.time} version={r.fromVersion} />,
            },
            {
              id: 'toRisk',
              label: t`转入户生效限额`,
              width: 220,
              cell: (r) => <LimitAt audit={audit} account={to} time={r.time} version={r.toVersion} />,
            },
            { id: 'id', label: t`调拨编号`, width: 158, cell: (r) => <span title={r.id}>{r.id}</span> },
            { id: 'entries', label: t`流水号`, width: 225, cell: (r) => r.entries.join(' / ') },
          ]}
        />
      )}
    </section>
  )
}
