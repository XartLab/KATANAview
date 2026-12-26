// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import {
  dec,
  exitLegOf,
  exitPricesOf,
  formatAvgPrice,
  formatQty,
  type ExitLegName,
  type Order,
} from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import { FormMessage } from './FormMessage'
import { instrumentCode, readAccounts, readLiveOrders, readSpecs } from './ledger-view'
import { ProtectionLevels } from './ProtectionLevels'
import { levelSnapshot, planLevels, projectedExit, splitLevels, type LevelDraft } from './position-levels'
import { useInstrumentPlaces, useLedgerRead, usePrices } from './use-ledger'
import {
  asProtectRequest,
  breakevenPrice,
  draftFrom,
  protectAvailability,
  protectionChange,
  protectionReadback,
  ticksFromAvg,
  ticksText,
  type ProtectChange,
  type ProtectDraft,
  type ProtectRequest,
} from './position-protect'

// 保护仓位（#1732 F3）：仓位簿行尾 ✎ 与右键「保护仓位…」打开。版式照 2026-10-17 TradingView Paper Trading 的 Protect Position 面板（Exits）：
// 止盈、止损各一行（勾选 + 价格 + 距均价多少跳），止损行旁「设为开仓价」（ATAS 的 Breakeven，只改价格框），右下角放弃 / 确认。
// 打开时从仓位上现有的保护单起草；确认只把改过的那一边交给网关的 setProtection（取消勾选 = 撤掉那一边）。不走确认门槛：这个框本身就是编辑面板。

const NO_EXITS = { takeProfit: null, stopLoss: null } as const
const readAllOrders = (ledger: Parameters<typeof readLiveOrders>[0]) => ledger.queryAll({ kind: 'orders' }) as Order[]

type Entry = { id: string; qty: string; price: string; side: 'buy' | 'sell'; current: ReturnType<typeof exitPricesOf> }

export function ProtectDialog({
  onClose,
  params,
  beforeConfirm,
  entry,
}: PanelDialogProps & { entry?: Entry; beforeConfirm?: () => string | null }) {
  const request = asProtectRequest(params)
  return request ? (
    <ProtectForm entry={entry} request={request} onClose={onClose} beforeConfirm={beforeConfirm} />
  ) : null
}

function ProtectForm({
  request,
  onClose,
  beforeConfirm,
  entry,
}: {
  entry?: Entry
  request: ProtectRequest
  onClose: () => void
  beforeConfirm?: () => string | null
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const accounts = useLedgerRead(readAccounts)
  const orders = useLedgerRead(readLiveOrders)
  const specs = useLedgerRead(readSpecs)
  const places = useInstrumentPlaces()(request.instrument)
  const connected = useSelector(host.execution.store, (state) => state.connected)
  useSelector(host.execution.store, (state) => state.version)
  useSelector(host.execution.store, (state) => state.quoteVersion)
  const account = accounts.find((item) => item.id === request.accountId)
  const position = host.execution
    .positions(request.accountId)
    .find((row) => row.instrument === request.instrument && row.leg === (request.leg ?? 'net'))
  const size = position?.qty ?? '0'
  const qty = entry
    ? entry.side === 'buy'
      ? entry.qty
      : '-' + entry.qty
    : request.leg === 'short'
      ? dec(size).abs().negated().toFixed()
      : size
  // 交易所账户：提交返回只是发出去了，挂没挂上看场所回报
  const okx = account?.external?.provider === 'okx' && !entry
  // 仓位没了（打开后被平掉）：不读出场单（方向无从谈起），框里只写空态
  const flat = dec(qty).isZero()
  // 交易所账户只认单独挂的保护单：随开仓单带的那一对这里改不了
  const own = okx ? orders.filter((order) => exitLegOf(order)?.protection) : orders
  const current = entry?.current ?? (flat ? NO_EXITS : exitPricesOf(own, request.accountId, request.instrument, qty))
  // 打开那一刻的保护单是草稿的起点；之后台账再变（别处改了）不覆盖用户正在填的
  const [draft, setDraft] = useState<ProtectDraft>(() => draftFrom(current))
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{
    change: ProtectChange
    before: ReadonlyMap<string, string>
    side: 'buy' | 'sell'
  } | null>(null)
  const [late, setLate] = useState(false)
  const allOrders = useLedgerRead(readAllOrders)
  const readback = sent
    ? protectionReadback(allOrders, sent.before, { ...request, side: sent.side }, sent.change)
    : null
  const waiting = !!readback?.some((item) => item.state === 'pending')
  useEffect(() => {
    if (!sent) return
    const timer = setTimeout(() => setLate(true), 15_000)
    return () => clearTimeout(timer)
  }, [sent])
  const state = protectAvailability(
    [{ accountId: request.accountId, instrument: request.instrument, leg: request.leg ?? 'net', qty }],
    account,
    { accountId: host.execution.replayAccount()?.id ?? null, tradable: (item) => host.execution.tradable(item) },
  )
  const spec = specs.get(request.instrument)
  const tick = spec?.tickSize
  const paper =
    !entry &&
    account?.source === 'paper' &&
    account.paper?.market === 'crypto' &&
    account.positionMode === 'netting' &&
    !account.venue?.bit &&
    !account.venue?.hedge &&
    !flat
      ? account.paper
      : null
  // 打开时冻结原保护单和持仓量，确认只能替换这一组。父单可能已成交，不限于在途订单。
  const [snapshot] = useState(() =>
    paper
      ? levelSnapshot(host.ledger.queryAll({ kind: 'orders', account: request.accountId }) as Order[], request, qty)
      : null,
  )
  const [levels, setLevels] = useState<LevelDraft[] | null>(() =>
    snapshot &&
    (snapshot.levels.length > 1 || (snapshot.levels.length === 1 && !dec(snapshot.levels[0]!.qty).eq(dec(qty).abs())))
      ? snapshot.levels
      : null,
  )
  const expanded = levels !== null
  const prices = usePrices(useMemo(() => (paper ? [request.instrument] : []), [paper, request.instrument]))
  const last = prices.get(request.instrument) ?? null
  const plan = levels && snapshot && spec ? planLevels(levels, snapshot, spec, last) : null
  const changed = !!snapshot && (!paper || snapshot.positionQty !== qty)
  const avg = entry ? null : (position?.avgPrice ?? null)
  const long = dec(qty).gt(0)
  const planned = protectionChange(current, draft)
  const unchanged = 'change' in planned && Object.keys(planned.change).length === 0
  const disabled =
    busy ||
    (waiting && !late) ||
    !connected ||
    !state.ok ||
    (expanded ? changed || !plan || !!plan.error || plan.unchanged : unchanged)

  const patch = (leg: ExitLegName, next: Partial<ProtectDraft[ExitLegName]>) =>
    setDraft((prev) => ({ ...prev, [leg]: { ...prev[leg], ...next } }))

  const confirm = async () => {
    if (disabled) return
    const error = beforeConfirm?.()
    if (error) return setMessage({ text: error, bad: true })
    const resolved = plan ?? planned
    if (!('change' in resolved)) return setMessage({ text: resolved.error, bad: true })
    setBusy(true)
    const before = new Map(allOrders.map((order) => [order.id, order.comment]))
    try {
      const result = entry
        ? await host.execution.setBrackets(entry.id, resolved.change)
        : await host.execution.setProtection(request.accountId, request.instrument, {
            ...resolved.change,
            ...(request.leg === 'long' || request.leg === 'short' ? { leg: request.leg } : {}),
          })
      if (!result.ok) return setMessage({ text: result.message, bad: true })
      if (!okx) return onClose()
      setMessage(null)
      setLate(false)
      setSent({ change: resolved.change as ProtectChange, before, side: long ? 'sell' : 'buy' })
    } finally {
      setBusy(false)
    }
  }

  const row = (leg: ExitLegName, label: string) => {
    const value = draft[leg]
    const estimate =
      paper && spec && value.on && value.price.trim()
        ? projectedExit({ qty: dec(qty).abs().toFixed() }, value.price, qty, avg, spec, paper.commissionRate)
        : null
    const bad = 'error' in planned && planned.leg === leg
    return (
      <div className="kc-pb-protect-row" role="group" aria-label={label}>
        <Checkbox checked={value.on} onChange={(on) => patch(leg, { on })} disabled={!state.ok}>
          {label}
        </Checkbox>
        <TextInput
          size="sm"
          inputMode="decimal"
          aria-label={t`${label}价`}
          aria-invalid={bad}
          disabled={!state.ok || !value.on}
          placeholder={t`价格`}
          value={value.price}
          onChange={(event) => patch(leg, { price: event.target.value })}
        />
        <span className="kc-pb-plan-sub kc-pb-protect-ticks">
          {!entry && value.on && value.price.trim() !== '' ? ticksText(ticksFromAvg(value.price, avg, tick)) : ''}
          {estimate && (
            <>
              <br />
              {estimate}
            </>
          )}
        </span>
        {!entry && leg === 'stopLoss' && (
          <Button
            size="sm"
            disabled={!state.ok || avg === null}
            onClick={() => avg !== null && patch('stopLoss', { on: true, price: breakevenPrice(avg, qty, tick) })}
          >
            {t`设为开仓价`}
          </Button>
        )}
      </div>
    )
  }

  return (
    <ConsoleDialog
      open
      plain
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={entry ? t`挂单止盈止损` : t`保护仓位`}
      description={
        expanded
          ? t`确认后，用所列档位替换该仓位的现有止盈止损。剩余数量不设保护。`
          : entry
            ? t`止盈止损随这张挂单成交生效。取消勾选可撤掉对应的止盈或止损。`
            : t({ message: '给这条仓位挂止盈、止损：方向与持仓相反，数量是现在的持仓量。', context: 'tooltip' })
      }
      width={expanded ? 640 : paper ? 520 : 440}
      className="kc-lt-dialog"
    >
      <div className="k-dlg-body kc-pb-confirm">
        <p className="kc-pb-plan-main">
          {instrumentCode(request.instrument)} ·{' '}
          {entry ? (
            <>
              {entry.side === 'buy' ? t`买入` : t`卖出`} {entry.qty} @ {entry.price}
            </>
          ) : flat ? (
            t`没有仓位`
          ) : (
            <>
              {long ? t`多` : t`空`} {formatQty(dec(qty).abs().toFixed(), places.qty)}
              {avg ? ` @ ${formatAvgPrice(avg, places.price)}` : ''}
            </>
          )}
        </p>
        <p className="kc-pb-plan-sub">
          {account?.name ?? request.accountId}
          {entry && <> · {entry.id}</>}
          {paper && !expanded && (
            <>
              {' '}
              · {t`最新价`} {last ?? '—'} · {t`预估盈亏含开平手续费`}
            </>
          )}
        </p>
        {levels && plan && paper && spec && (
          <ProtectionLevels
            rows={levels}
            onChange={setLevels}
            plan={plan}
            spec={spec}
            average={avg}
            rate={paper.commissionRate}
            last={last}
            disabled={busy || changed || !state.ok}
          />
        )}
        {!expanded && !flat && row('takeProfit', t`止盈`)}
        {!expanded && !flat && row('stopLoss', t({ message: '止损', context: '止盈止损腿' }))}
        {expanded && changed && <FormMessage text={t`仓位已变化，请重新打开保护仓位`} bad />}
        {!expanded && paper && spec && snapshot && (
          <div>
            <Button
              size="sm"
              disabled={busy || changed || !state.ok}
              onClick={() => setLevels(splitLevels(draft, qty, spec.qtyStep))}
            >{t`添加档位`}</Button>
          </div>
        )}
        {!state.ok && !flat && <p className="kc-pb-plan-sub">{state.why}</p>}
        {readback?.map((item) => {
          const label = item.leg === 'takeProfit' ? t`止盈` : t({ message: '止损', context: '止盈止损腿' })
          const why = item.why
          const text =
            item.state === 'done'
              ? item.remove
                ? t`${label}已撤掉`
                : t`${label}已挂上`
              : item.state === 'failed'
                ? item.remove
                  ? t`${label}没撤掉：${why}`
                  : t`${label}没挂上：${why}`
                : late
                  ? t`${label}没从交易所回读到，不能确认结果，请到交易所核对委托`
                  : t`${label}已发出，正在从交易所回读`
          return (
            <FormMessage key={item.leg} text={text} bad={item.state === 'failed' || (late && item.state !== 'done')} />
          )
        })}
        {okx && <p className="kc-pb-plan-sub">{t`交易所账户的止盈止损还没有用真实账户实测过。`}</p>}
        {message && <FormMessage text={message.text} bad={message.bad} />}
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>{sent ? t`关闭` : t`放弃`}</Button>
        <Button variant="primary" disabled={disabled} onClick={confirm}>
          {t`确认`}
        </Button>
      </footer>
    </ConsoleDialog>
  )
}
