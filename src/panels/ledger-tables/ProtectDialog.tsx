// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { AutoStopFields } from './AutoStopFields'
import { resolveRule, type AutoRule } from './auto-rule'
import {
  dec,
  parseDec,
  exitPricesOf,
  formatAvgPrice,
  formatQty,
  paperRatesFor,
  type ExitLegName,
  type Order,
} from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import type { ExitStrategyTemplate } from './exit-templates'
import { ExitTemplates } from './ExitTemplates'
import { FormMessage } from './FormMessage'
import { instrumentCode, readAccounts, readLiveOrders, readSpecs } from './ledger-view'
import { ProtectionLevels } from './ProtectionLevels'
import {
  distanceOf,
  fromPercent,
  levelSnapshot,
  percentage,
  planLevels,
  priceFrom,
  projectedExit,
  splitLevels,
  type ExitUnit,
  type LevelDraft,
} from './position-levels'
import { useInstrumentPlaces, useLedgerRead, usePrices } from './use-ledger'
import {
  asProtectRequest,
  breakevenPrice,
  draftFrom,
  protectAvailability,
  protectionChange,
  stopExitOf,
  ticksFromAvg,
  ticksText,
  type ProtectDraft,
  type ProtectRequest,
} from './position-protect'

// 保护仓位（#1732 F3）：仓位簿行尾 ✎ 与右键「保护仓位…」打开。版式照 2026-10-17 TradingView Paper Trading 的 Protect Position 面板（Exits）：
// 止盈、止损各一行（勾选 + 价格 + 距均价多少跳），止损行旁「设为开仓价」（ATAS 的 Breakeven，只改价格框），右下角放弃 / 确认。
// 打开时从仓位上现有的保护单起草；确认只把改过的那一边交给网关的 setProtection（取消勾选 = 撤掉那一边）。不走确认门槛：这个框本身就是编辑面板。

const NO_EXITS = { takeProfit: null, stopLoss: null, autoStop: undefined } as const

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
  const position = host.execution.positions(request.accountId).find((row) => row.instrument === request.instrument)
  const qty = entry ? (entry.side === 'buy' ? entry.qty : '-' + entry.qty) : (position?.qty ?? '0')
  // 仓位没了（打开后被平掉）：不读出场单（方向无从谈起），框里只写空态
  const flat = dec(qty).isZero()
  const current = entry?.current ?? (flat ? NO_EXITS : exitPricesOf(orders, request.accountId, request.instrument, qty))
  // 打开那一刻的保护单是草稿的起点；之后台账再变（别处改了）不覆盖用户正在填的

  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const state = protectAvailability(
    [{ accountId: request.accountId, instrument: request.instrument, leg: 'net', qty }],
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
  // 能分档的：本机加密模拟盘、OKX 永续净持仓（网关 replaceLevels 只收这两种）
  const multi =
    !!paper ||
    (!entry &&
      !flat &&
      account?.external?.provider === 'okx' &&
      account.positionMode !== 'hedge' &&
      !account.venue?.hedge &&
      spec?.kind === 'linear')
  // 打开时冻结原保护单和持仓量，确认只能替换这一组。父单可能已成交，不限于在途订单。
  const [snapshot] = useState(() =>
    multi
      ? levelSnapshot(host.ledger.queryAll({ kind: 'orders', account: request.accountId }) as Order[], request, qty)
      : null,
  )
  const [levels, setLevels] = useState<LevelDraft[] | null>(() =>
    snapshot &&
    (snapshot.levels.length > 1 || (snapshot.levels.length === 1 && !dec(snapshot.levels[0]!.qty).eq(dec(qty).abs())))
      ? snapshot.levels
      : null,
  )
  const [unit, setUnit] = useState<ExitUnit>('price')
  const [edited, setDraft] = useState<ProtectDraft>(() => {
    const next = draftFrom(current)
    const key = request.preset === 'takeProfit' ? 'takeProfit' : 'stopLoss'
    if (!request.preset) return next
    return {
      ...next,
      [key]: {
        on: true,
        price:
          request.preset === 'breakeven' && position?.avgPrice
            ? breakevenPrice(position.avgPrice, qty, tick)
            : next[key].price,
      },
    }
  })
  const [opened] = useState(current)
  const draft =
    edited.stopLoss.on &&
    opened.stopLoss !== null &&
    current.stopLoss !== null &&
    edited.stopLoss.price === opened.stopLoss &&
    request.preset !== 'breakeven'
      ? { ...edited, stopLoss: { on: true, price: current.stopLoss } }
      : edited
  const [savedExit] = useState(() => stopExitOf(orders, request, qty, entry?.id))
  const savedAuto = savedExit?.auto
  const [auto, setAuto] = useState<AutoRule | undefined>(savedAuto)
  const autoChanged = auto !== savedAuto && draft.stopLoss.on
  const rule = auto && resolveRule(auto, qty, tick ?? '')
  // 停住的规则（手动改过保护单，或交易所拒了改单）：确认一次就按现在的止损价重新开始
  const stalled = !autoChanged && savedExit?.auto && (savedExit.watching || savedExit.fault) ? savedExit : null

  const expanded = levels !== null
  const prices = usePrices(useMemo(() => (multi ? [request.instrument] : []), [multi, request.instrument]))
  // 交易所账户用它自己那个市场的价（模拟盘和实盘不一样）；本机模拟盘用行情
  const quoted = prices.get(request.instrument)
  const last = (account?.external ? (position?.last ?? quoted) : (quoted ?? position?.last)) ?? null
  const plan = levels && snapshot && spec ? planLevels(levels, snapshot, spec, last) : null
  const changed = !!snapshot && (!multi || snapshot.positionQty !== qty)
  const avg = entry ? null : (position?.avgPrice ?? null)
  const long = dec(qty).gt(0)
  const planned = protectionChange(current, draft)
  const unchanged = !autoChanged && 'change' in planned && Object.keys(planned.change).length === 0
  const immediate = (['stopLoss', 'takeProfit'] as const).find((key) => {
    const px = parseDec(draft[key].price)
    if (!draft[key].on || !px || !last || !qty) return false
    return (key === 'stopLoss') === long ? px.gte(last) : px.lte(last)
  })
  const disabled =
    busy ||
    !connected ||
    !state.ok ||
    (expanded ? changed || !plan || !!plan.error || plan.unchanged : unchanged || (draft.stopLoss.on && rule === null))

  // 模板里存的是离开仓价的距离；挂着的入场单按委托价算
  const ref = entry?.price ?? avg
  const away = (leg: ExitLegName, price: string, mode: 'ticks' | 'percent') =>
    distanceOf(leg, price, mode, ref, long, tick ?? '')
  const preset = (): Parameters<typeof ExitTemplates>[0]['current'] => {
    if (!ref || !tick) return null
    const mode = expanded && unit === 'percent' ? 'percent' : 'ticks'
    if (!levels) {
      const [stopLoss, takeProfit] = (['stopLoss', 'takeProfit'] as const).map((leg) =>
        draft[leg].on ? away(leg, draft[leg].price, mode) : '',
      ) as [string, string]
      return stopLoss || takeProfit
        ? { mode, stopLoss, takeProfit, ...(auto && draft.stopLoss.on ? { autoStop: auto } : {}) }
        : null
    }
    return plan && !plan.error
      ? {
          mode,
          stopLoss: '',
          takeProfit: '',
          levels: levels.map((x) => ({
            percent: percentage(x.qty, qty),
            stopLoss: away('stopLoss', x.stopLoss, mode),
            takeProfit: away('takeProfit', x.takeProfit, mode),
          })),
        }
      : null
  }
  const applyTemplate = (template: ExitStrategyTemplate) => {
    const at = (leg: ExitLegName, text: string) => priceFrom(leg, text, template.mode, ref, long, tick ?? '')
    if (template.levels) {
      setUnit(template.mode)
      setLevels(
        template.levels.map((x) => ({
          qty: fromPercent(x.percent, qty, spec?.qtyStep ?? '1'),
          percent: x.percent,
          stopLoss: at('stopLoss', x.stopLoss),
          takeProfit: at('takeProfit', x.takeProfit),
        })),
      )
      return
    }
    setDraft({
      stopLoss: { on: template.stopLoss !== '', price: at('stopLoss', template.stopLoss) },
      takeProfit: { on: template.takeProfit !== '', price: at('takeProfit', template.takeProfit) },
    })
    setAuto(template.autoStop)
  }

  const patch = (leg: ExitLegName, next: Partial<ProtectDraft[ExitLegName]>) =>
    setDraft((prev) => ({ ...prev, [leg]: { ...prev[leg], ...next } }))

  const send = async (change: Parameters<typeof host.execution.setProtection>[2]) => {
    setBusy(true)
    try {
      const result = entry
        ? await host.execution.setBrackets(entry.id, change)
        : await host.execution.setProtection(request.accountId, request.instrument, change)
      if (result.ok) onClose()
      else setMessage({ text: result.message, bad: true })
    } finally {
      setBusy(false)
    }
  }

  const confirm = async () => {
    if (disabled) return
    const error = beforeConfirm?.()
    if (error) return setMessage({ text: error, bad: true })
    const resolved = plan ?? planned
    if (!('change' in resolved)) return setMessage({ text: resolved.error, bad: true })
    const change =
      autoChanged && !expanded
        ? { ...resolved.change, stopLoss: draft.stopLoss.price, autoStop: rule ?? null }
        : resolved.change
    await send(change)
  }

  // 开、平都按吃单费率估，不少算（同图上保护线的金额）
  const rate = paper && spec ? paperRatesFor(paper, spec.kind, 'taker').commissionRate : '0'
  const row = (leg: ExitLegName, label: string) => {
    const value = draft[leg]
    const estimate =
      paper && spec && value.on && value.price.trim()
        ? projectedExit({ qty: dec(qty).abs().toFixed() }, value.price, qty, avg, spec, rate)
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
      width={expanded ? 640 : multi ? 520 : 440}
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
        {multi && spec && snapshot && (
          <Segmented
            label={t`出场方式`}
            value={expanded ? 'levels' : 'simple'}
            options={[
              ['simple', t`简单`],
              ['levels', t`多级`],
            ]}
            onValue={(next) => setLevels(next === 'levels' ? splitLevels(draft, qty, spec.qtyStep) : null)}
          />
        )}
        {!flat && (
          <ExitTemplates
            key={expanded ? 'levels' : 'simple'}
            multi={expanded}
            current={preset()}
            disabled={busy || !state.ok || !ref || !tick}
            onApply={applyTemplate}
          />
        )}
        {levels && plan && multi && spec && (
          <ProtectionLevels
            rows={levels}
            unit={unit}
            onUnit={(next) => {
              setUnit(next)
              setLevels(levels.map((x) => ({ ...x, text: undefined })))
            }}
            onChange={setLevels}
            plan={plan}
            spec={spec}
            average={avg}
            rate={rate}
            last={last}
            disabled={busy || changed || !state.ok}
          />
        )}
        {!expanded && !flat && row('takeProfit', t`止盈`)}
        {!expanded && !flat && row('stopLoss', t({ message: '止损', context: '止盈止损腿' }))}
        {!expanded && !flat && (
          <AutoStopFields
            value={auto}
            change={setAuto}
            enabled={state.ok && draft.stopLoss.on}
            tick={tick ?? ''}
            qty={qty}
            stop={draft.stopLoss.price}
            cost={entry?.price ?? avg ?? ''}
            long={long}
            last={entry ? null : last}
            running={autoChanged ? undefined : savedExit}
          />
        )}
        {!expanded && stalled && (
          <div className="kc-auto-stalled" role="alert">
            <span>
              {stalled.fault
                ? t`自动移动停了：${stalled.fault}`
                : t`观察模式：你手动改过止盈或止损，自动保本和移动止损先停着。`}
            </span>
            <Button
              size="sm"
              disabled={busy || !connected || current.stopLoss === null}
              onClick={() => void send({ stopLoss: current.stopLoss, autoStop: stalled.auto ?? null })}
            >{t`重新启动`}</Button>
            <Button
              size="sm"
              disabled={busy || !connected || current.stopLoss === null}
              onClick={() => void send({ stopLoss: current.stopLoss, autoStop: null })}
            >{t`关掉自动`}</Button>
          </div>
        )}
        {!expanded && immediate && (
          <FormMessage
            bad
            text={immediate === 'stopLoss' ? t`止损会立刻触发，请核对方向和价格` : t`止盈会立刻成交，请核对方向和价格`}
          />
        )}
        {expanded && changed && <FormMessage text={t`仓位已变化，请重新打开保护仓位`} bad />}
        {!state.ok && !flat && <p className="kc-pb-plan-sub">{state.why}</p>}
        {message && <FormMessage text={message.text} bad={message.bad} />}
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>{t`放弃`}</Button>
        <Button variant="primary" disabled={disabled} onClick={confirm}>
          {t`确认`}
        </Button>
      </footer>
    </ConsoleDialog>
  )
}
