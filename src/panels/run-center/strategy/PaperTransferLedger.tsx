// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { parseDec, ZERO, type Cashflow } from '@katanaview/ledger'
import type { PaperTransferEvent, TradingOpInput } from '@katanaview/market/wire/trading'
import { usePanelHost } from '../../kit/host'
import { Button } from '../../../ui/Button'
import { ListTable } from '../../kit/table/ListTable'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'

type Props = { from: string; to: string; currency: string; amount: string; entries?: readonly Cashflow[] }
type Step = TradingOpInput<'account.paper.transfer'>['step']

export function PaperTransferLedger({ from, to, currency, amount, entries }: Props) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { execution } = usePanelHost()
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
    const matches =
      event.phase === 'pending'
        ? debit.eq(amount.negated()) && credit.isZero()
        : event.phase === 'settled'
          ? credit.eq(amount) && debit.isZero()
          : debit.eq(amount) && (flows.length === 1 ? credit.isZero() : credit.eq(amount.negated()))
    return matches ? t`已核平` : t`有差额`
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
            {
              id: 'action',
              label: t`交收`,
              width: 205,
              cell: (r) =>
                latest.get(r.id) === r && r.phase !== 'reversed' ? (
                  <>
                    <Button size="sm" disabled={busy} onClick={() => void send({ kind: 'settle', id: r.id })}>
                      {r.phase === 'pending' ? t`确认到账` : t`重放到账回报`}
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void send({ kind: 'reverse', id: r.id })}
                    >{t`冲正`}</Button>
                  </>
                ) : (
                  '—'
                ),
            },
            { id: 'id', label: t`调拨编号`, width: 158, cell: (r) => <span title={r.id}>{r.id}</span> },
            { id: 'entries', label: t`流水号`, width: 225, cell: (r) => r.entries.join(' / ') },
          ]}
        />
      )}
    </section>
  )
}
