// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { openSourceIds } from '../../connections/connection'
import { useLiveQuotes } from '../../connections/data-sources'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import type { Tif } from '../../execution/client'
import { appDefaultQty, appQtyStep } from '../../execution/replay-hints'
import { rememberedQty, rememberQty } from '../kit/last-qty'
import {
  dec,
  formatMoneyAmount,
  formatPrice,
  formatQty,
  paperFeeTotal,
  parseDec,
  type Account,
  type Dec,
  type InstrumentSpec,
  type OrderType,
  type Side,
} from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { startReplayFromPanel } from '../kit/start-replay'
import type { PanelContext } from '../kit/types'
import { AccountModeTag } from './AccountModeTag'
import { pickTradeAccount, tradableAccounts } from '../kit/trade-accounts'
import { useTrading, type TradingState } from '../kit/use-trading'
import { FormMessage } from '../ledger-tables/FormMessage'
import { instrumentCode, readAccounts, readSpecs, readSummaries } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import {
  CONDITIONAL_TYPES,
  describeRequest,
  ENTRY_TABS,
  entryOf,
  exitsAllowed,
  feeOf,
  hasTif,
  isOrderType,
  needsPrice,
  needsStop,
  planOf,
  tabOf,
  ticketRequest,
  typeName,
  type TicketDraft,
} from '../kit/order-ticket-model'
import { textOf, textOptions } from '../../i18n/text'
import {
  contractsForPct,
  faceValueOf,
  fromContracts,
  requestText,
  isMoneyUnit,
  isQtyUnit,
  orderContracts,
  pctOfAvailable,
  switchUnit,
  unitFor,
  unitsOf,
  unitText,
  UNIT_NAMES,
  type QtyBasis,
} from '../kit/order-ticket-qty'
import '../../styles/replay-trading.css'
import { EstimateBadge } from '../kit/EstimateBadge'
import { ConfirmOrder } from '../kit/ConfirmOrder'
import { DirectionPicker } from './DirectionPicker'
import { ExitRow } from './ExitRow'
import { LeverageDialog } from './LeverageDialog'
import { StepField } from './StepField'
import { TicketEstimate, type EstimateRow } from './TicketEstimate'
import { TifRow } from './TifRow'
import {
  entryRef,
  exitPriceAt,
  exitTicks,
  priceAtTicks,
  REF_NAMES,
  signedTicks,
  ticksFrom,
  type TopOfBook,
} from '../kit/order-ticket-offset'
import { useTopOfBook } from '../kit/use-top-of-book'
import { tradeEntry } from './no-account'
import { QtyBlock } from './QtyBlock'
import { useMarginEstimate, useMarginSetting } from './use-margin-read'

// 下单面板（#387 界面第一刀，照第三版对齐稿；最早一版是 #253）。从上到下：品种与账户、模式牌（REPLAY）、永续的保证金模式与杠杆；
// 卖出 | 买入两块选方向；市价 / 限价 / 条件三个页签（条件里再选止损、止损限价）；价格与数量框带 − / +（按最小价位、最小下单量走）；
// 估算块；出场（止盈、止损各一个开关，开着填价，下面写到了赚 / 亏多少）和计划（风险多少、几 R，J06）；提交钮两行（方向 + 品种，数量 @ 价 · 类型）；
// 持仓一行。提交先预检（order.check，被拒把原因写在提交钮上方），再按「一键交易」开关决定弹不弹确认框，确认后经执行客户端发给服务里的网关下单
// （host.execution.place，唯一入口，决策记录 0016、0029；命令是异步的，等回答期间提交钮置灰）。面板不写台账的订单和成交。
// 订单类型和数量存成面板设置（下次打开还在）；方向、价格、止盈止损只在这次表单里。
// 永续的「全仓 20x」两个字都能点，开调杠杆弹层改保证金模式与杠杆（#1043）。
// 数量一行的标签是单位下拉（永续 / 期货：张、币、名义价值、保证金；现货：币、名义价值），框里写的是当前单位的数，
// 提交前换回张并向下取整到最小下单量，框下小字写实际会下多少；下面一条 5 档百分比滑块按可用保证金（现货是可用余额）填数量（#1044）。
// 限价类订单的「更多设置」里有有效期（#1046）：能选哪些由网关按账户的场所报，回放账户只有 GTC，写成文字、不给下拉。
// 照 TradingView 新版下单面板（用户 2026-12-17 截图）补的：卖出 / 买入两块写买一、卖一和价差（有盘口时）；价格、止盈、止损框里右边写另一种读数
// （入场价写离卖一 / 买一几跳，止盈止损写离入场价几跳），⇄ 换成按跳数填，按跳数填时价跟着参考价走；有效期直接摆一行；
// 面板设置开了「止损决定数量」时数量单位多「风险金额」（打到止损亏多少）；模拟盘账户的手续费按账户费率估（跟网关记账同一份算法）。

const MARGIN_KINDS: readonly string[] = ['linear', 'inverse', 'future']

/** 现货 / 股票可用于买入的余额：交易所账户取交易所报的账户币种的可用额，回放与本机账户取台账算的现金；读不到是 null。 */
function spotAvailable(account: Account, summary: { balance: string } | undefined): string | null {
  if (account.venue)
    return account.venue.balances?.items.find((item) => item.ccy === account.currency)?.available ?? null
  return summary?.balance ?? null
}

type Prices = Pick<TicketDraft, 'price' | 'stopPrice' | 'takeProfit' | 'stopLoss'>
const BLANK: Prices = { price: '', stopPrice: '', takeProfit: '', stopLoss: '' }

/** 面板上这张单要的品种规格里用得到的几项（回放账户从台账读，交易所账户从品种目录读）。 */
type TicketSpec = Pick<InstrumentSpec, 'tickSize' | 'contractSize' | 'qtyStep' | 'base'> & {
  /** 最小下单量（基础币）：默认数量取它，不是 1。 */
  minQty?: string
  /** 一张合约折多少基础币（品种目录的合约乘数）；没有就不能按「张」下单。 */
  faceValue?: string
  /** 永续 / 期货（有杠杆和保证金）：数量单位多「张」和「保证金」两个（交易所账户由品种目录的 product 判，回放账户由台账里的品种类别判）。 */
  margin?: boolean
}

export function OrderTicketBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const trading = useTrading(host)
  const accounts = useLedgerRead(readAccounts)
  const tradeAccount = useSelector(host.store, (state) => state.prefs.tradeAccount)
  // 能下单的账户（网关报了场所、账户通道连着；回放账户是这一段回放里没结束的那个），回放账户排前面
  const choices = tradableAccounts(host, accounts)
  const account = pickTradeAccount(choices, tradeAccount)
  if (!account) return <NoAccount ctx={ctx} trading={trading} />
  if (account.source === 'replay') {
    const instrument = account.replay?.instrument ?? null
    if (!instrument) return null
    return (
      <OrderTicketForm
        ctx={ctx}
        trading={trading}
        account={account}
        choices={choices}
        instrument={instrument}
        last={trading.last}
      />
    )
  }
  return <ExchangeTicket ctx={ctx} trading={trading} account={account} choices={choices} />
}

/**
 * 没有能下单的账户（#1667）：「连接交易账户」是主按钮，能走通就写它解锁什么，走不通（服务没连上、服务没装配账户场所）就禁用并写原因；
 * 「开始回放」是次按钮，写明在回放账户里练手、不碰真钱。回放已经开着但还没建账户时，次按钮是「打开回放交易」。
 */
function NoAccount({ ctx, trading }: { ctx: PanelContext; trading: TradingState }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const venues = useSelector(host.execution.store, (state) => state.venues)
  const storage = useSelector(host.execution.store, (state) => state.storage.state)
  const entry = tradeEntry(trading.connected, venues, storage)
  return (
    <PanelState
      tag={t`不能下单`}
      title={trading.replaying ? t`还没有回放账户` : t`没有能下单的账户`}
      actions={
        <>
          <Button
            variant="primary"
            disabled={!entry.open}
            title={entry.open ? undefined : entry.reason}
            onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', add: {} })}
          >
            {t`连接交易账户`}
          </Button>
          {trading.replaying ? (
            <Button onClick={() => host.showPanel('replayTrading')}>{t`打开回放交易`}</Button>
          ) : (
            <Button onClick={() => startReplayFromPanel(host, ctx.workspaceId)}>{t`开始回放`}</Button>
          )}
        </>
      }
    >
      {!entry.open && <p role="status">{entry.reason}</p>}
    </PanelState>
  )
}

/** 交易所账户的单：品种是面板自己的品种（联动组里换），规格与最新价来自它的数据源（品种目录、实时行情）。 */
function ExchangeTicket({
  ctx,
  trading,
  account,
  choices,
}: {
  ctx: PanelContext
  trading: TradingState
  account: Account
  choices: Account[]
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const symbol = ctx.instance.symbol
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const resolved = useResolvedSymbol(symbol)
  const quotes = useLiveQuotes(symbol ? [symbol] : [], resolved.state === 'ready' ? [resolved.source.id] : connections)
  const book = useTopOfBook(resolved.state === 'ready' ? resolved.feed : null, symbol)
  if (!symbol || resolved.state !== 'ready')
    return (
      <PanelState tag={t`不能下单`} title={symbol ? t`品种还没就绪` : t`还没选品种`}>
        {symbol && <p>{t`${symbol} 的品种目录还没取到，或它的数据源没连接。`}</p>}
      </PanelState>
    )
  const instrument = resolved.instrument
  const faceValue = faceValueOf(instrument)
  const spec: TicketSpec = {
    tickSize: String(instrument.tickSize),
    // 数量按基础币记（决策记录 #1659），永续的面值已经换算进数量步长
    contractSize: '1',
    qtyStep: String(instrument.qtyStep ?? 0),
    base: instrument.base,
    margin: instrument.product !== 'spot',
    ...(instrument.minQty === undefined ? {} : { minQty: String(instrument.minQty) }),
    ...(faceValue === null ? {} : { faceValue }),
  }
  // 现货模式的账户（OKX acctLv 1）下不了合约单：先说明原因与怎么改，不等交易所拒（51010）
  const blocked =
    instrument.product !== 'spot' && account.venue?.level === '1'
      ? t`这个账户是现货模式，不能下合约单：到 OKX「交易设置 › 账户模式」改成合约模式（单币种保证金）。`
      : null
  const live = quotes.get(symbol) ?? resolved.quote
  return (
    <OrderTicketForm
      ctx={ctx}
      trading={trading}
      account={account}
      choices={choices}
      instrument={symbol}
      last={live ? String(live.last) : null}
      spec={spec}
      blocked={blocked}
      book={book}
    />
  )
}

function OrderTicketForm({
  ctx,
  trading,
  account,
  choices,
  instrument,
  last,
  spec: given,
  blocked = null,
  book = null,
}: {
  ctx: PanelContext
  trading: TradingState
  account: Account
  choices: Account[]
  instrument: string
  last: string | null
  spec?: TicketSpec
  /** 不能下单的原因（交易所账户的账户模式不对）；有它提交钮置灰并把原因写出来。 */
  blocked?: string | null
  /** 买一卖一（数据源给盘口时）；回放账户没有。 */
  book?: TopOfBook | null
}) {
  const { t } = useLingui()
  const sideName = (value: Side) => (value === 'buy' ? t`买入` : t`卖出`)
  const host = usePanelHost()
  const oneTap = useSelector(host.store, (state) => state.prefs.oneTap)
  const specs = useLedgerRead(readSpecs)
  const places = useInstrumentPlaces()
  const [side, setSide] = useState<Side>('buy')
  const [prices, setPrices] = useState<Prices>(BLANK)
  const [exits, setExits] = useState({ takeProfit: false, stopLoss: false })
  // 哪几个价格框按跳数填（框里的字是跳数，价由参考价推出）
  const [byTicks, setByTicks] = useState<Partial<Record<keyof Prices, boolean>>>({})
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [levering, setLevering] = useState(false)
  const [pickedTif, setPickedTif] = useState<Tif>('GTC')
  // 命令发给服务、等回答：这期间提交钮置灰，免得连点下两张单
  const [busy, setBusy] = useState(false)
  const spec: TicketSpec | undefined = given ?? specs.get(instrument)
  const { price: pricePlaces, qty: qtyPlaces } = places(instrument)
  const code = instrumentCode(instrument)
  const currency = account.currency
  const type: OrderType = isOrderType(ctx.settings.type) ? ctx.settings.type : 'market'
  const typed = typeof ctx.settings.qty === 'string' ? ctx.settings.qty : ''
  // 默认数量：这个品种上次用的数量，没用过就是它的最小下单量（交易所账户），都没有才是应用的默认值（1 BTC 对模拟盘太大）
  const fallbackQty = given
    ? (rememberedQty(instrument) ?? given.minQty ?? appDefaultQty(instrument))
    : appDefaultQty(instrument)
  const tick = spec?.tickSize ?? '0'
  const lastText = last === null ? '—' : formatPrice(last, pricePlaces)
  const exitsOk = exitsAllowed(type)
  const margin = spec?.margin ?? MARGIN_KINDS.includes(specs.get(instrument)?.kind ?? 'spot')
  // 回放账户的请求数量就是张（台账规格的合约面值）；交易所账户的请求数量是基础币，一张折多少看品种目录
  const faceValue = given ? (given.faceValue ?? null) : (spec?.contractSize ?? null)
  const riskQty = ctx.settings.riskQty === true
  const unit = unitFor(ctx.settings.qtyUnit, margin, faceValue !== null, riskQty)
  const { setting, reload: reloadMargin } = useMarginSetting(host.execution, account.id, instrument)
  const ref = entryRef(side, book, last)
  const entryPrice = (key: 'price' | 'stopPrice') =>
    byTicks[key] ? (ref ? (priceAtTicks(ref.price, prices[key], tick) ?? '') : '') : prices[key]
  const entry = entryOf(type, { price: entryPrice('price'), stopPrice: entryPrice('stopPrice') }, last)
  const exitPrice = (key: 'takeProfit' | 'stopLoss') =>
    byTicks[key] ? (entry ? (exitPriceAt(side, key, entry.toFixed(), prices[key], tick) ?? '') : '') : prices[key]
  // 下单、计划、确认框都用这一份：按跳数填的框已经换成价
  const placedPrices: Prices = {
    price: entryPrice('price'),
    stopPrice: entryPrice('stopPrice'),
    takeProfit: exitPrice('takeProfit'),
    stopLoss: exitPrice('stopLoss'),
  }
  const qtyStep = parseDec(spec?.qtyStep ?? '0')?.gt(0) ? spec!.qtyStep : (appQtyStep(instrument) ?? '0')
  const basis: QtyBasis = {
    contractSize: spec?.contractSize ?? '1',
    faceValue,
    margin,
    price: entry?.toFixed() ?? last,
    leverage: setting?.leverage ?? null,
    stopLoss: exits.stopLoss ? placedPrices.stopLoss : null,
  }
  // 下单请求里的数量永远是「张」：空着用默认；张直接用（合不合法交给网关）；别的单位换算后向下取整到最小下单量
  // 「张」就是请求数量（回放账户）时原样用，合不合法交给网关；交易所账户的「张」要乘面值才是基础币（#1757 审查）
  const contractIsRequestUnit =
    faceValue !== null && parseDec(faceValue)?.eq(parseDec(basis.contractSize) ?? 0) === true
  const blankQty = typed.trim() === ''
  const placed = blankQty ? null : orderContracts(typed, unit, basis, qtyStep)
  const qty = blankQty ? fallbackQty : unit === 'contract' && contractIsRequestUnit ? typed : (placed?.toFixed() ?? '')
  // 有效期：选项来自网关报的场所能力；选过的值在换账户后不在选项里就退回 GTC
  const tifs = host.execution.tifsOf(account)
  const tif: Tif = tifs.includes(pickedTif) ? pickedTif : 'GTC'
  const draft: TicketDraft = {
    side,
    type,
    qty,
    tif,
    ...placedPrices,
    takeProfit: exits.takeProfit ? placedPrices.takeProfit : '',
    stopLoss: exits.stopLoss ? placedPrices.stopLoss : '',
  }
  const request = ticketRequest(account.id, instrument, draft)
  const quantity = parseDec(qty.trim())
  const contractSize = spec?.contractSize ?? '1'
  const notional = entry && quantity ? entry.times(quantity).times(dec(contractSize)) : null
  const replay = account.replay
  const fee =
    notional && quantity && replay
      ? feeOf(notional, quantity, replay.commissionRate, replay.commissionPerUnit)
      : notional && account.paper
        ? paperFeeTotal(account.paper, side, notional)
        : null
  const plan = planOf({
    side,
    entry,
    qty,
    contractSize,
    takeProfit: exitsOk && exits.takeProfit ? placedPrices.takeProfit : null,
    stopLoss: exitsOk && exits.stopLoss ? placedPrices.stopLoss : null,
  })
  // 保证金估算在服务里算：异步读，没读到之前先不显示（不猜）
  const { estimate: marginOk, availableBefore } = useMarginEstimate(
    host.execution,
    typeof request === 'string' ? null : request,
    last,
    setting,
    { account: account.id, instrument },
  )
  // 百分比滑块的底：永续是可用保证金（估算里的下单前可用额），现货是账户的可用余额
  const summaries = useLedgerRead(readSummaries)
  const available = margin ? availableBefore : spotAvailable(account, summaries.get(account.id))
  const pct = pctOfAvailable(quantity, available, basis)

  const money = (value: Dec | null) => (value === null ? null : formatMoneyAmount(value.toFixed(), currency))
  const signed = (value: Dec) =>
    `${value.gt(0) ? '+' : value.lt(0) ? '−' : ''}${formatMoneyAmount(value.abs().toFixed(), currency)} ${currency}`
  const rows: EstimateRow[] = [
    { label: t`名义价值`, value: money(notional), unit: currency },
    ...(setting
      ? [
          { label: t`所需保证金`, value: marginOk ? money(dec(marginOk.initialMargin)) : null, unit: currency },
          {
            label: t`可用保证金`,
            value: marginOk?.availableAfter ? money(dec(marginOk.availableAfter)) : null,
            unit: currency,
          },
          {
            label: t`预估强平价`,
            value: marginOk?.liquidationPrice ? formatPrice(marginOk.liquidationPrice, pricePlaces) : null,
          },
        ]
      : []),
    { label: t`手续费`, value: money(fee), unit: currency },
  ]

  const baseName = specs.get(instrument)?.kind === 'stock' ? t`股` : t`币`
  const unitName = (id: (typeof UNIT_NAMES)[number][0]) =>
    id === 'base'
      ? baseName
      : isMoneyUnit(id)
        ? `${textOf(UNIT_NAMES.find(([key]) => key === id)![1])} ${currency}`
        : textOf(UNIT_NAMES.find(([key]) => key === id)![1])
  const setTyped = (value: string) => ctx.dispatch({ type: 'set', key: 'qty', value })
  // 切单位：已填的数按当前价格和杠杆换成新单位
  const changeUnit = (next: string) => {
    if (!isQtyUnit(next)) return
    setTyped(switchUnit(typed, unit, next, basis, qtyStep))
    ctx.dispatch({ type: 'set', key: 'qtyUnit', value: next })
  }
  // 拖滑块：百分比 → 张（向下取整）→ 当前单位的数。金额单位向上进位，换回张时才不会少一格
  const setPct = (value: number) => {
    const contracts = contractsForPct(value, available, basis, qtyStep)
    const shown = contracts ? fromContracts(contracts, unit, basis) : null
    if (contracts && shown) setTyped(unitText(shown, unit, basis, qtyStep, 'up'))
  }
  /** − / + 走一格：一格最小下单量折成当前单位（金额单位走 1）。 */
  const stepIn = (to: typeof unit) => {
    if (to !== 'base' && to !== 'contract') return '1'
    const one = parseDec(qtyStep)?.gt(0) ? qtyStep : '1'
    return fromContracts(dec(one), to, basis)?.toFixed() ?? '0'
  }
  const placeholderQty = requestText(fallbackQty, unit, basis, qtyStep)
  const coins = placed ? placed.times(dec(basis.contractSize)) : null
  // 永续把实际会下的张数也写出来；「张」就是请求数量时输入框里已经是它，不重复
  const contractsPlaced = margin && placed && faceValue !== null ? fromContracts(placed, 'contract', basis) : null
  const qtyHint =
    (unit === 'contract' && contractIsRequestUnit) || blankQty
      ? null
      : placed && coins
        ? contractsPlaced
          ? t`实际下单 ${formatQty(contractsPlaced.toFixed(), qtyPlaces)} 张 · ${coins.toFixed()} ${baseName}`
          : t`实际下单 ${coins.toFixed()} ${baseName}`
        : unit === 'risk' && !exits.stopLoss
          ? t`开止损、填止损价才能按风险金额算数量`
          : t`换算不出数量：缺价格，或不足一个最小下单量`

  const setPrice = (key: keyof Prices) => (value: string) => setPrices((current) => ({ ...current, [key]: value }))
  const setType = (value: string) => ctx.dispatch({ type: 'set', key: 'type', value })
  /** 框里的价离参考价几跳：入场价从卖一 / 买一量，止盈止损从入场价量；算不出是 null。 */
  const offsetOf = (key: keyof Prices, text: string): number | null =>
    key === 'price' || key === 'stopPrice'
      ? ref
        ? ticksFrom(text, ref.price, tick)
        : null
      : entry
        ? exitTicks(side, key, text, entry.toFixed(), tick)
        : null
  /** 框里右边的另一种读数：按价填写跳数（入场价带参考价的名字），按跳数填写换算出来的价。空框不写。 */
  const readout = (key: keyof Prices): string | null => {
    const text = prices[key].trim()
    if (text === '') return null
    if (byTicks[key]) return placedPrices[key] === '' ? '—' : formatPrice(placedPrices[key], pricePlaces)
    const ticks = offsetOf(key, text)
    if (ticks === null) return null
    return key === 'price' || key === 'stopPrice'
      ? `${textOf(REF_NAMES[ref!.kind])} ${signedTicks(ticks)}`
      : t`${ticks} 跳`
  }
  /** ⇄：换主输入，已填的数换成另一种写法。 */
  const flip = (key: keyof Prices) => () => {
    const text = prices[key].trim()
    const ticks = text === '' || byTicks[key] ? null : offsetOf(key, text)
    const next = text === '' ? '' : byTicks[key] ? placedPrices[key] : ticks === null ? '' : String(ticks)
    setPrices((current) => ({ ...current, [key]: next }))
    setByTicks((current) => ({ ...current, [key]: !current[key] }))
  }
  /** 价格框的步长与空框起点：按跳数填时一格是 1 跳、从 0 起。 */
  const stepOf = (key: keyof Prices) => (byTicks[key] ? '1' : tick)
  const priceText = (value: string) => (parseDec(value.trim()) ? formatPrice(value.trim(), pricePlaces) : value)
  const filled = (value: string) => (value.trim() === '' ? '—' : priceText(value))
  const at =
    type === 'market'
      ? t`市价`
      : type === 'stop'
        ? t`触发 ${filled(placedPrices.stopPrice)}`
        : type === 'stop_limit'
          ? t`触发 ${filled(placedPrices.stopPrice)} 限价 ${filled(placedPrices.price)}`
          : filled(placedPrices.price)
  const qtyText = quantity ? formatQty(quantity.toFixed(), qtyPlaces) : qty
  const planText =
    plan.risk === null
      ? !exitsOk
        ? null
        : !exits.stopLoss
          ? t`计划：开止损才算得出风险和 R`
          : entry === null
            ? t`计划：还没有入场价，算不出风险`
            : t`计划：填止损价才算得出风险和 R`
      : plan.risk.lte(0)
        ? t`计划：止损在入场价错的一边`
        : plan.r
          ? t`计划：风险 ${signed(plan.risk.negated())} · 盈亏比 ${plan.r.toFixed(2)}R`
          : t`计划：风险 ${signed(plan.risk.negated())}`

  const send = async () => {
    if (typeof request === 'string') return
    setBusy(true)
    try {
      const result = await host.execution.place(request)
      if (result.ok && given) rememberQty(instrument, qty)
      setMessage(
        result.ok ? { text: t`已提交：${describeRequest(request)}`, bad: false } : { text: result.message, bad: true },
      )
    } finally {
      setBusy(false)
    }
  }
  const submit = async () => {
    if (typeof request === 'string') return setMessage({ text: request, bad: true })
    // 开着的止盈止损必须有价：空着照样下就成了一张没有保护的单，用户以为带着止损
    if (exitsOk && exits.takeProfit && placedPrices.takeProfit.trim() === '')
      return setMessage({ text: t`填止盈价，或者关掉止盈`, bad: true })
    if (exitsOk && exits.stopLoss && placedPrices.stopLoss.trim() === '')
      return setMessage({ text: t`填止损价，或者关掉止损`, bad: true })
    // 先预检：被拒（锁、风控、保证金、价位）就把原因写在提交钮上方，不弹确认框
    setBusy(true)
    let checked
    try {
      checked = await host.execution.check(request)
    } finally {
      setBusy(false)
    }
    if (!checked.ok) return setMessage({ text: checked.message, bad: true })
    setMessage(null)
    if (oneTap) return send()
    setConfirming(true)
  }
  const confirmLines = [
    `${sideName(side)} ${code} · ${typeName(type)} ${qtyText} @ ${at}`,
    account.name,
    ...(exitsOk && (exits.takeProfit || exits.stopLoss)
      ? [
          [
            exits.takeProfit && placedPrices.takeProfit.trim() !== ''
              ? t`止盈 ${priceText(placedPrices.takeProfit)}`
              : '',
            exits.stopLoss && placedPrices.stopLoss.trim() !== '' ? t`止损 ${priceText(placedPrices.stopLoss)}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        ]
      : []),
    ...(planText && plan.risk !== null ? [planText] : []),
    ...(notional ? [t`名义价值约 ${money(notional)} ${currency}（估算）`] : []),
  ].filter((line) => line !== '')

  const position =
    host.execution.positions(account.id).find((row) => row.instrument === instrument && !dec(row.qty).isZero()) ?? null
  const held = position ? dec(position.qty) : null
  const pnl = position?.unrealized ? dec(position.unrealized.amount) : null

  return (
    <div className="kc-ot">
      <header className="kc-ot-top">
        <div className="kc-ot-id">
          <span className="kc-ot-symbol">{code}</span>
          <span className="kc-ot-account">
            {account.name}
            {account.replay?.fidelity === 'bar' && (
              <>
                {' '}
                <EstimateBadge />
              </>
            )}
          </span>
        </div>
        <AccountModeTag source={account.source} />
        {setting && (
          <span className="kc-ot-leverage">
            <button type="button" title={t`改保证金模式`} onClick={() => setLevering(true)}>
              {setting.mode === 'cross' ? t`全仓` : t`逐仓`}
            </button>
            <button type="button" title={t`改杠杆`} onClick={() => setLevering(true)}>
              {setting.leverage}x
            </button>
          </span>
        )}
      </header>
      {choices.length > 1 && (
        <div className="kc-ot-block">
          <span className="kc-ot-label">{t`账户`}</span>
          <Select
            label={t`下单账户`}
            value={account.id}
            options={choices.map((item) => [item.id, item.name] as const)}
            onValue={host.setTradeAccount}
          />
        </div>
      )}
      <DirectionPicker
        side={side}
        onSide={setSide}
        sell={book?.bid ? formatPrice(String(book.bid), pricePlaces) : lastText}
        buy={book?.ask ? formatPrice(String(book.ask), pricePlaces) : lastText}
        spread={
          book?.bid && book.ask
            ? formatPrice(
                dec(String(book.ask))
                  .minus(dec(String(book.bid)))
                  .toFixed(),
                pricePlaces,
              )
            : null
        }
      />
      <div className="kc-ot-type">
        <Segmented
          label={t`订单类型`}
          value={tabOf(type)}
          options={textOptions(ENTRY_TABS)}
          onValue={(tab) => setType(tab === 'conditional' ? 'stop' : tab)}
        />
        {tabOf(type) === 'conditional' && (
          <Select label={t`条件单类型`} value={type} options={textOptions(CONDITIONAL_TYPES)} onValue={setType} />
        )}
      </div>
      {needsStop(type) && (
        <div className="kc-ot-block">
          <span className="kc-ot-label">{t`触发价`}</span>
          <StepField
            label={t`触发价`}
            value={prices.stopPrice}
            onValue={setPrice('stopPrice')}
            step={stepOf('stopPrice')}
            base={byTicks.stopPrice ? '0' : last}
            placeholder={byTicks.stopPrice ? t`跳数` : (last ?? '')}
            readout={readout('stopPrice')}
            onFlip={flip('stopPrice')}
          />
        </div>
      )}
      {needsPrice(type) && (
        <div className="kc-ot-block">
          <span className="kc-ot-label">{t`限价`}</span>
          <StepField
            label={t`限价`}
            value={prices.price}
            onValue={setPrice('price')}
            step={stepOf('price')}
            base={byTicks.price ? '0' : (ref?.price ?? last)}
            placeholder={byTicks.price ? t`跳数` : (ref?.price ?? last ?? '')}
            readout={readout('price')}
            onFlip={flip('price')}
          />
        </div>
      )}
      <QtyBlock
        unit={unit}
        units={unitsOf(margin, faceValue !== null, riskQty).map((id) => [id, unitName(id)] as const)}
        onUnit={changeUnit}
        typed={typed}
        onTyped={setTyped}
        step={stepIn(unit)}
        base={placeholderQty || null}
        placeholder={placeholderQty}
        hint={qtyHint}
        pct={pct}
        onPct={setPct}
      />
      <TicketEstimate rows={rows} />
      <section className="kc-ot-exits" aria-label={t`出场`}>
        <h4 className="kc-ot-section">{t`出场`}</h4>
        {!exitsOk && (
          <p className="kc-ot-hint">{t`条件单不带止盈止损（照 TradingView）；成交后从图上仓位线拖出来。`}</p>
        )}
        <ExitRow
          kind="takeProfit"
          on={exits.takeProfit}
          onToggle={(on) => setExits((current) => ({ ...current, takeProfit: on }))}
          value={prices.takeProfit}
          onValue={setPrice('takeProfit')}
          step={stepOf('takeProfit')}
          base={byTicks.takeProfit ? '0' : (entry?.toFixed() ?? last)}
          ticks={byTicks.takeProfit === true}
          readout={readout('takeProfit')}
          onFlip={flip('takeProfit')}
          amount={plan.reward ? { text: signed(plan.reward), up: plan.reward.gte(0) } : null}
          disabled={!exitsOk}
        />
        <ExitRow
          kind="stopLoss"
          on={exits.stopLoss}
          onToggle={(on) => setExits((current) => ({ ...current, stopLoss: on }))}
          value={prices.stopLoss}
          onValue={setPrice('stopLoss')}
          step={stepOf('stopLoss')}
          base={byTicks.stopLoss ? '0' : (entry?.toFixed() ?? last)}
          ticks={byTicks.stopLoss === true}
          readout={readout('stopLoss')}
          onFlip={flip('stopLoss')}
          amount={plan.risk ? { text: signed(plan.risk.negated()), up: plan.risk.lte(0) } : null}
          disabled={!exitsOk}
        />
        {planText && (
          <p className="kc-ot-plan" role="status">
            {planText}
          </p>
        )}
      </section>
      {hasTif(type) && <TifRow options={tifs} value={tif} onValue={setPickedTif} />}
      {!trading.connected && <p className="kc-ot-locked">{t`未连接本机服务，不能下单。`}</p>}
      {trading.connected && trading.locked && (
        <p className="kc-ot-locked">{t`交易已锁定：开仓、加仓、反手会被拒，只能减仓；先在顶栏解锁。`}</p>
      )}
      {blocked !== null && <p className="kc-ot-locked">{blocked}</p>}
      <FormMessage text={message?.text ?? null} bad={message?.bad} />
      <Button
        className={`kc-ot-submit is-${side}`}
        disabled={busy || !trading.connected || blocked !== null}
        onClick={submit}
      >
        <span className="kc-ot-submit-main">
          {sideName(side)} {code}
        </span>
        <span className="kc-ot-submit-sub">
          {qtyText} @ {at}
          {type === 'market' ? '' : ` · ${typeName(type)}`}
        </span>
      </Button>
      {position && held && (
        <p className="kc-ot-position">
          <span className="kc-ot-label">{t`仓位`}</span> {held.gt(0) ? t`多` : t`空`}{' '}
          {formatQty(held.abs().toFixed(), qtyPlaces)}
          {position.avgPrice ? ` @ ${formatPrice(position.avgPrice, pricePlaces)}` : ''}
          {pnl && <span className={pnl.gte(0) ? 'is-up' : 'is-down'}> {signed(pnl)}</span>}
        </p>
      )}
      {levering && setting && (
        <LeverageDialog
          account={account.id}
          instrument={instrument}
          setting={setting}
          locked={trading.connected && trading.locked}
          onChanged={reloadMargin}
          onClose={() => setLevering(false)}
        />
      )}
      {confirming && (
        <ConfirmOrder
          side={side}
          title={t`确认${sideName(side)} ${code}`}
          lines={confirmLines}
          onClose={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            void send()
          }}
        />
      )}
    </div>
  )
}
