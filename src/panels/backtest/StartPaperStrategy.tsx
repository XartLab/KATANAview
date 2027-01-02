// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import { frameLabel } from '@katanaview/market/frames'
import type { PineInput } from '@katanaview/pine-wasm'
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import type { Account, InstrumentSpec } from '@katanaview/ledger'
import { useMemo, useState } from 'react'
import { translateText } from '../../i18n/translate-message'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import { NumberInput } from '../../ui/NumberInput'
import { usePanelHost } from '../kit/host'
import { qtyUnit } from '../ledger-tables/trades-ask'
import type { BacktestResult } from '../../connections/sources/research'
import { signed } from '../kit/number-text'
import { isAshare } from '../kit/order/backtest-setup'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { Prospect } from '../kit/prospect/Prospect'
import {
  expectationOf,
  futuresOf,
  outlookOf,
  pastOf,
  startLimit,
  startQuantity,
  type Span,
} from '../kit/prospect/prospect-model'
import type { PanelContext } from '../kit/types'
import { launchContextKey, launchParamItems } from './paper-launch-model'
import './paper-strategy.css'

export function StartPaperStrategy({
  strategy,
  schema,
  result,
  span,
  openDialog,
}: {
  strategy: NonNullable<StrategyRun['paperStrategy']>
  schema?: readonly Pick<PineInput, 'id' | 'title'>[]
  result: BacktestResult
  span: Span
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
  const symbolText = parseSymbolRef(strategy.instrument).code
  const frameText = translateText(frameLabel(strategy.interval))
  const summary = `${strategy.name} · ${symbolText} · ${frameText}`
  const paramItems = useMemo(() => launchParamItems(strategy.inputs, schema), [strategy.inputs, schema])
  const contextKey = useMemo(() => launchContextKey(strategy), [strategy])
  const [open, setOpen] = useState(false)
  const [selected, select] = useState<string | null>(null)
  const past = useMemo(() => pastOf(result.trades, span), [result, span])
  const futures = useMemo(() => (open ? futuresOf(past) : null), [open, past])
  const [ownQty, setOwnQty] = useState<{ key: string; value: number } | null>(null)
  const [ownLoss, setOwnLoss] = useState<{ key: string; value: number } | null>(null)
  const qty =
    (ownQty?.key === contextKey ? ownQty.value : null) ?? startQuantity(result.trades, Number(spec?.qtyStep ?? 0)) ?? 0
  const loss = (ownLoss?.key === contextKey ? ownLoss.value : null) ?? startLimit(past, qty) ?? 0
  const setQty = (value: number) => setOwnQty({ key: contextKey, value })
  const setLoss = (value: number) => setOwnLoss({ key: contextKey, value })
  const outlook = useMemo(() => futures && outlookOf(futures, qty, loss || Infinity), [futures, qty, loss])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const account = accounts.find((a) => a.id === selected) ?? accounts[0]
  const formatParamValue = (value: number | string | boolean) =>
    typeof value === 'boolean' ? (value ? t`开启` : t`关闭`) : String(value)
  const start = async () => {
    if (!account || busy) return
    if (!(qty > 0 && loss > 0)) return setError(t`数量和单日亏损上限都要大于 0`)
    setBusy(true)
    try {
      const reply = await execution.startPaperStrategy({
        ...strategy,
        account: account.id,
        quantity: qty,
        dailyLoss: loss,
        ...(outlook ? { expect: expectationOf(past, outlook, qty) } : {}),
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
          meta={summary}
          description={summary}
          width={880}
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
            {paramItems.length > 0 && (
              <div className="kc-launch-params" data-launch-params aria-label={t`当前启动参数`}>
                <span className="kc-launch-params-label">{t`生效参数`}</span>
                <dl>
                  {paramItems.map((item) => (
                    <div key={item.id}>
                      <dt>{item.label}</dt>
                      <dd>{formatParamValue(item.value)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            {outlook ? (
              <div className="kc-launch-odds" aria-live="polite">
                <p data-odds="stopped">
                  <Trans>
                    每 100 种未来，<b>{Math.round(outlook.stopShare * 100)}</b> 种会亏到上限停机
                  </Trans>
                  <small>{t`停机不平仓，手上的仓位还会继续盈亏`}</small>
                </p>
                <dl>
                  <dt>{t`30 天后居中`}</dt>
                  <dd>{signed(outlook.median)}</dd>
                  <dt>{t`最差的 5%`}</dt>
                  <dd>{signed(outlook.bad)}</dd>
                </dl>
              </div>
            ) : (
              <p className="kc-launch-few">{t`回测只平了 ${past.steps.length} 笔，还推不出后面会怎样`}</p>
            )}
            <div className="kc-launch-figure">
              <Prospect past={past} futures={futures} outlook={outlook} quantity={qty} limit={loss} onLimit={setLoss} />
            </div>
            <div className="kc-launch-set">
              <Select
                label={t`模拟户`}
                options={accounts.map((a) => [a.id, a.name])}
                value={account.id}
                onValue={select}
              />
              <NumberInput
                caption={t`每次数量`}
                label={t`每次数量`}
                unit={qtyText ?? ''}
                value={qty}
                min={0}
                step={Number(spec?.qtyStep ?? 0) || 1}
                onValueChange={setQty}
              />
              <NumberInput
                caption={t`单日最多亏`}
                label={t`单日最多亏多少`}
                unit={quote ?? ''}
                value={loss}
                min={0}
                step={Math.max(0.01, Number((loss / 20).toPrecision(1)))}
                onValueChange={setLoss}
              />
            </div>
            {error && <span role="alert">{error}</span>}
          </form>
        </ConsoleDialog>
      )}
    </>
  )
}
