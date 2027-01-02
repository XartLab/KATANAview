// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import type { Account, InstrumentSpec } from '@katanaview/ledger'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import { qtyUnit } from '../ledger-tables/trades-ask'
import { isAshare } from '../kit/order/backtest-setup'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { PanelContext } from '../kit/types'
import './paper-strategy.css'

export function StartPaperStrategy({
  strategy,
  openDialog,
}: {
  strategy: NonNullable<StrategyRun['paperStrategy']>
  openDialog: PanelContext['openDialog']
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const { ledger, execution } = host
  useSelector(ledger.store, (s) => s.version)
  const market = isAshare(strategy.instrument) ? 'ashare' : 'crypto'
  const accounts = (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
    (a) => a.source === 'paper' && a.archivedAt === null && a.paper?.market === market,
  )
  const spec = (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((i) => i.ref === strategy.instrument)
  const qtyText = spec?.kind === 'stock' ? t`股` : qtyUnit(spec)
  const quote = spec?.quote
  const [open, setOpen] = useState(false)
  const [selected, select] = useState<string | null>(null)
  const [qty, setQty] = useState('')
  const [loss, setLoss] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const account = accounts.find((a) => a.id === selected) ?? accounts[0]
  const start = async () => {
    if (!account || busy) return
    if (!(Number(qty) > 0 && Number(loss) > 0 && Number.isFinite(Number(qty)) && Number.isFinite(Number(loss))))
      return setError(t`数量和单日亏损上限都要大于 0`)
    setBusy(true)
    try {
      const reply = await execution.startPaperStrategy({
        ...strategy,
        account: account.id,
        quantity: Number(qty),
        dailyLoss: Number(loss),
      })
      if (!reply.ok) return setError(reply.message)
      setOpen(false)
      host.showPanel('runCenter')
    } catch (reason) {
      setError(String(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        variant="primary"
        size="sm"
        onClick={() => {
          setOpen(true)
          setError('')
          if (!account) openDialog({ type: 'connections', page: 'connections', add: { paperMarket: market } })
        }}
      >{t`放到模拟户跑`}</Button>
      {open && account && (
        <ConsoleDialog
          open
          onOpenChange={setOpen}
          title={t`放到模拟户跑`}
          description={`${strategy.name} · ${strategy.instrument} · ${strategy.interval}`}
          width={420}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>{t`取消`}</Button>
              <Button variant="primary" disabled={busy} onClick={() => void start()}>{t`确认启动`}</Button>
            </>
          }
        >
          <form
            className="k-dlg-body kc-paper-strategy"
            onSubmit={(event) => {
              event.preventDefault()
              void start()
            }}
          >
            <span>{t`模拟户`}</span>
            <Select
              label={t`模拟户`}
              options={accounts.map((a) => [a.id, a.name])}
              value={account.id}
              onValue={select}
            />
            <label>
              {qtyText ? t`每次数量（${qtyText}）` : t`每次数量`}
              <TextInput
                type="number"
                step="any"
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </label>
            <label>
              {quote ? t`单日最多亏多少（${quote}）` : t`单日最多亏多少`}
              <TextInput
                type="number"
                step="any"
                inputMode="decimal"
                value={loss}
                onChange={(e) => setLoss(e.target.value)}
              />
            </label>
            {error && <span role="alert">{error}</span>}
          </form>
        </ConsoleDialog>
      )}
    </>
  )
}
