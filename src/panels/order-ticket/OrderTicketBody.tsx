// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { now as clockNow } from '../../connections/clock'
import { useNow } from '../../ui/use-now'
import { paperMarketFor, ticketReadOnly } from './paper-instrument'
import { nextAuction, sessionOf } from '@katanaview/market/rules'
import { useTradeQuote } from '../../connections/sources/trade-quote'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import type { OrderRequest, Tif } from '../../execution/client'
import { appQtyStep } from '../../execution/replay-hints'
import { bookTag, heldBooks, otherBooks } from '../kit/order/held-books'
import { rememberQty } from '../kit/order/last-qty'
import { defaultQty } from '../kit/order/order-qty'
import { catalogTicketSpec, type TicketSpec } from './ticket-spec'
import {
  dec,
  formatMoneyAmount,
  formatPrice,
  formatQty,
  paperFeeTotal,
  paperRatesFor,
  parseDec,
  type Account,
  type Dec,
  type OrderType,
  type Side,
  type TriggerPxType,
} from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { startReplayFromPanel } from '../kit/replay/start-replay'
import type { PanelContext } from '../kit/types'
import { PaperOrderTicket } from './PaperOrderTicket'
import { AccountModeTag } from './AccountModeTag'
import { pickTradeAccount, tradableAccounts } from '../kit/order/trade-accounts'
import { useTrading, type TradingState } from '../kit/order/use-trading'
import { FormMessage } from '../ledger-tables/FormMessage'
import { formatDateTimeOrDash } from '../ledger-tables/journal-view'
import { useMarginAccount } from '../ledger-tables/use-margin-account'
import { instrumentCode, readAccounts, readSpecs, readSummaries } from '../ledger-tables/ledger-view'
import { estimateLiquidation, liquidationText } from '../ledger-tables/position-risk'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import {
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
} from '../kit/order/order-ticket-model'
import { textOf, textOptions } from '../../i18n/text'
import {
  contractsForPct,
  floorToStep,
  fromContracts,
  requestText,
  isMoneyUnit,
  isQtyUnit,
  orderContracts,
  pctOfAvailable,
  switchUnit,
  toContracts,
  unitFor,
  unitsOf,
  unitText,
  UNIT_NAMES,
  type QtyBasis,
  type QtyUnit,
} from '../kit/order/order-ticket-qty'
import '../../styles/replay-trading.css'
import { currentReplay, subscribeReplay, type Replay } from '../../connections/sources/replay'
import { FillBasisBadge, ReplayFeedNote } from '../kit/EstimateBadge'
import { ConfirmOrder } from '../kit/order/ConfirmOrder'
import { needsConfirm } from '../kit/order/confirm-rule'
import { Checkbox } from '../../ui/Checkbox'
import { ExitFields } from './ExitFields'
import { LeverageDialog } from './LeverageDialog'
import { coinAvailable } from './coin-available'
import { PricePicks } from './PricePicks'
import { SideButton } from './SideButton'
import { useChartDraft, type DraftField } from './use-chart-draft'
import { OrderEditCard } from './OrderEditCard'
import { StepField } from './StepField'
import { TifRow } from './TifRow'
import {
  ACTIONS,
  actionName,
  bboPrice,
  midpointPrice,
  paperMarginAvailable,
  demoMarginAvailable,
  ticketKey,
  closable,
  isAction,
  layoutOf,
  reduceBlock,
  PRICE_PICKS,
  type BboMode,
  type PricePick,
  type TicketAction,
} from './ticket-actions'
import {
  exitPriceAt,
  priceAtTicks,
  REF_NAMES,
  signedTicks,
  ticksFrom,
  type TopOfBook,
} from '../kit/order/order-ticket-offset'
import { useTopOfBook } from '../kit/symbol/use-top-of-book'
import { tradeEntry } from './no-account'
import { QtyBlock } from './QtyBlock'
import { useMarginEstimate, useMarginSetting } from './use-margin-read'

// 下单面板（#387 起；2026-12-18 照 OKX 网页交易页右侧下单区重排，用户：「TradingView 容易下错单」「下单面板只是提供交易手段和工具，核心是挂策略」）。
// 从上到下：品种与账户、模式牌、全仓 / 逐仓与杠杆；开仓 | 平仓；限价 / 市价 / 计划委托；价格框与「最新 / 对手价 / 排队价」快选；
// 数量（单位下拉：张、币、名义价值、保证金即 OKX 的按成本、风险金额）与 0–100% 滑块；可用、可开多 / 可开空（平仓页是可平多 / 可平空）；
// 开仓页的「止盈止损」勾选；只减仓（平仓页固定）与有效期；底部开多 / 开空两颗按钮并排，各写方向、数量、价与这一边的估算（保证金 · 可开 · 强平）。
// 不先选方向再提交：按钮本身就是方向，写的是白话（「开多 0.01 BTC」），点错边的概率比「先点买入块、再点提交」小。
// 平仓页的单带 reduceOnly，网关会拒加仓或开反向的单（平仓不会开出反方向）。
// 保留 TradingView 那一套里我们有的：价 ⇄ 跳数（入场、触发价从最新价量，止盈止损从入场价量）、按风险金额算数量、计划（风险、几 R）。
// 提交：先预检（order.check），被拒把原因写在按钮上方；再按面板设置「超过这个名义价值要确认」决定弹不弹确认框，默认不弹（用户要直接下单）。
// 下单经执行客户端发给服务里的网关（host.execution.place，唯一入口，决策记录 0016、0029），面板不写台账。
// 订单类型、数量、单位存成面板设置；开仓 / 平仓、价格、止盈止损只在这次表单里。

const MARGIN_KINDS: readonly string[] = ['linear', 'inverse', 'future']

/** 现货 / 股票可用于买入的余额：交易所账户取交易所报的账户币种的可用额，回放与本机账户取台账算的现金；读不到是 null。 */
function spotAvailable(account: Account, summary: { balance: string } | undefined): string | null {
  if (account.venue)
    return account.venue.balances?.items.find((item) => item.ccy === account.currency)?.available ?? null
  return summary?.balance ?? null
}

type Prices = Pick<TicketDraft, 'price' | 'stopPrice' | 'takeProfit' | 'stopLoss'>
const BLANK: Prices = { price: '', stopPrice: '', takeProfit: '', stopLoss: '' }

export function OrderTicketBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const trading = useTrading(host)
  const accounts = useLedgerRead(readAccounts)
  const tradeAccount = useSelector(host.store, (state) => state.prefs.tradeAccount)
  // 能下单的账户（网关报了场所、账户通道连着；回放账户是这一段回放里没结束的那个），回放账户排前面
  const choices = tradableAccounts(host, accounts)
  const account = pickTradeAccount(choices, tradeAccount)
  const asharePaper = account?.source === 'paper' && account.paper?.market === 'ashare'
  if (ticketReadOnly(ctx.instance.symbol, account?.replay?.instrument, asharePaper))
    return (
      <PanelState
        title={t`A 股暂不支持手动交易`}
        actions={
          <>
            <Button onClick={() => ctx.openDialog({ type: 'instruments' })}>{t`选择品种`}</Button>
            {!trading.replaying && (
              <Button onClick={() => startReplayFromPanel(host, ctx.workspaceId)}>{t`开始回放`}</Button>
            )}
          </>
        }
      />
    )
  if (!account) return <NoAccount ctx={ctx} trading={trading} />
  if (account.source === 'replay') {
    const instrument = account.replay?.instrument ?? null
    if (!instrument) return null
    return (
      <ReplayTicket
        key={ticketKey(account.id, instrument)}
        ctx={ctx}
        trading={trading}
        account={account}
        choices={choices}
        instrument={instrument}
      />
    )
  }
  return <ExchangeTicket ctx={ctx} trading={trading} account={account} choices={choices} />
}

/**
 * 没有能下单的账户（#1667）：本机模拟盘可用时可直接开模拟账户，能走通就直接放它，走不通（服务没连上、服务没装配账户场所）就禁用并写原因；
 * 「开始回放」是次按钮。回放已经开着但还没建账户时，次按钮是「打开回放交易」。
 */
function NoAccount({ ctx, trading }: { ctx: PanelContext; trading: TradingState }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const venues = useSelector(host.execution.store, (state) => state.venues)
  const storage = useSelector(host.execution.store, (state) => state.storage.state)
  const entry = tradeEntry(trading.connected, venues, storage)
  const resolved = useResolvedSymbol(ctx.instance.symbol ?? null)
  const market =
    resolved.state === 'ready' ? paperMarketFor(resolved.instrument) : ctx.instance.symbol ? null : 'crypto'
  // 这里只开加密模拟盘：A 股品种在上一层就拦下了（没有 A 股模拟盘账户时不出入口，#2396）
  const paperMarket = market === 'crypto' ? market : null
  return (
    <PanelState
      title={trading.replaying ? t`还没有回放账户` : t`没有能下单的账户`}
      actions={
        <>
          {!trading.replaying && entry.open && entry.paper && paperMarket && (
            <Button
              variant="primary"
              disabled={!trading.connected || storage !== 'ok'}
              onClick={() =>
                ctx.openDialog({
                  type: 'connections',
                  page: 'connections',
                  add: { paperMarket },
                })
              }
            >
              {t`开模拟盘账户`}
            </Button>
          )}
          <Button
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

/** 没有现价时写什么：断了的写从什么时候断的，刚打开的是在等第一笔。 */
const noPriceText = (lostAt: number | null): string =>
  lostAt === null ? t`等待最新价` : t`行情从 ${formatDateTimeOrDash(lostAt)} 起断开，现在没有最新价。恢复后才能下单。`

type TicketProps = { ctx: PanelContext; trading: TradingState; account: Account; choices: Account[] }

/** 回放账户的单：品种是账户的品种，规格跟交易所账户一样来自品种目录；目录还没到时不给「张」。 */
function ReplayTicket({ instrument, ...rest }: TicketProps & { instrument: string }) {
  const now = useNow(60_000, clockNow)
  const resolved = useResolvedSymbol(instrument)
  return (
    <OrderTicketForm
      {...rest}
      instrument={instrument}
      last={rest.trading.last}
      spec={resolved.state === 'ready' ? catalogTicketSpec(resolved.instrument, now) : undefined}
    />
  )
}

/** 交易所账户的单：品种是面板自己的品种（联动组里换），规格与最新价来自它的数据源（品种目录、实时行情）。 */
function ExchangeTicket({ ctx, trading, account, choices }: TicketProps) {
  const { t } = useLingui()
  const symbol = ctx.instance.symbol
  // 交易规则按当地交易日切换，按分钟刷新以跨日更新申报单位。
  const now = useNow(60_000, clockNow)
  const resolved = useResolvedSymbol(symbol)
  const traded = useTradeQuote(symbol, resolved.state === 'ready' ? resolved.source : null)
  const book = useTopOfBook(resolved.state === 'ready' ? resolved.feed : null, symbol)
  if (!symbol || resolved.state !== 'ready')
    return (
      <PanelState
        title={symbol ? t`品种还没就绪` : t`还没选品种`}
        actions={
          <Button variant="primary" onClick={() => ctx.openDialog({ type: 'instruments' })}>{t`选择品种`}</Button>
        }
      >
        {symbol && <p>{t`${symbol} 的品种目录还没取到，或它的数据源没连接。`}</p>}
      </PanelState>
    )
  const instrument = resolved.instrument
  const spec: TicketSpec = {
    ...catalogTicketSpec(instrument, now),
    demoAvailable: demoMarginAvailable(account, instrument),
  }
  // 现货模式的账户（OKX acctLv 1）下不了合约单：先说明原因与怎么改，不等交易所拒（51010）
  const paperMarket = paperMarketFor(instrument)
  const wrongMarket = account.source === 'paper' && account.paper?.market !== paperMarket
  const blocked = wrongMarket
    ? paperMarket === null
      ? t`当前品种不支持本机模拟下单，仍可查看行情。`
      : paperMarket === 'ashare'
        ? t`请切换到 A 股模拟盘账户。`
        : t`请切换到加密模拟盘账户。`
    : instrument.product !== 'spot' && account.venue?.level === '1'
      ? t`这个账户是现货模式，不能下合约单：到 OKX「交易设置 › 账户模式」改成合约模式（单币种保证金）。`
      : null
  // 现价只认实时推来的：断流后不回头用品种目录里那份旧价
  const live = traded.quote
  const last = live ? String(live.last) : null
  const noPrice = last === null ? noPriceText(traded.lostAt) : null
  // A 股模拟盘（#3044）：次日开盘、今日收盘要的下一次集合竞价与现在的时段（规则表算，跟服务撮合用的同一个函数）
  const ashare =
    account.source === 'paper' && account.paper?.market === 'ashare' && paperMarket === 'ashare'
      ? {
          auction: (kind: 'open' | 'close', at: number) => nextAuction(instrument, kind, at),
          phase: (at: number) => sessionOf(instrument, at)?.phase ?? null,
        }
      : null
  if (account.source === 'paper')
    return (
      <PaperOrderTicket
        key={ticketKey(account.id, symbol)}
        ctx={ctx}
        trading={trading}
        account={account}
        choices={choices}
        instrument={symbol}
        last={last}
        noPrice={noPrice}
        spec={spec}
        blocked={blocked}
        openMarket={
          wrongMarket && paperMarket === 'crypto' && !choices.some((choice) => choice.paper?.market === paperMarket)
            ? paperMarket
            : null
        }
        book={book}
        ashare={ashare}
      />
    )
  const Ticket = OrderTicketForm
  return (
    <Ticket
      key={ticketKey(account.id, symbol)}
      ctx={ctx}
      trading={trading}
      account={account}
      choices={choices}
      instrument={symbol}
      last={last}
      noPrice={noPrice}
      spec={spec}
      blocked={blocked}
      openMarket={
        wrongMarket &&
        paperMarket === 'crypto' &&
        !choices.some((choice) => choice.source === 'paper' && choice.paper?.market === paperMarket)
          ? paperMarket
          : null
      }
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
  noPrice = null,
  spec: given,
  openMarket = null,
  blocked = null,
  book = null,
}: {
  ctx: PanelContext
  trading: TradingState
  account: Account
  choices: Account[]
  instrument: string
  last: string | null
  /** 没有现价的原因（交易所账户）；有它就不能下单，只减仓的市价单除外。 */
  noPrice?: string | null
  spec?: TicketSpec
  /** 不能下单的原因（交易所账户的账户模式不对）；有它提交钮置灰并把原因写出来。 */
  openMarket?: 'crypto' | null
  blocked?: string | null
  /** 买一卖一（数据源给盘口时）；回放账户没有。 */
  book?: TopOfBook | null
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const specs = useLedgerRead(readSpecs)
  const places = useInstrumentPlaces()
  // 按账户、品种重建表单，面板设置仍在 ctx。预检在途时切走，旧表单不得再弹确认或发单。
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const noPriceNow = useRef(noPrice)
  useLayoutEffect(() => {
    noPriceNow.current = noPrice
  }, [noPrice])
  const [action, setAction] = useState<TicketAction>('open')
  const [prices, setPrices] = useState<Prices>(BLANK)
  const [exitsOn, setExitsOn] = useState(false)
  const [previewSide, setPreviewSide] = useState<Side>('buy')
  // 止盈、止损各自的触发价类型（场所只有最新价时不画下拉，也不带进请求）
  const [triggers, setTriggers] = useState<Record<'takeProfit' | 'stopLoss', TriggerPxType>>({
    takeProfit: 'last',
    stopLoss: 'last',
  })
  // 哪几个价格框按跳数填（框里的字是跳数，价由参考价推出）
  const [byTicks, setByTicks] = useState<Partial<Record<keyof Prices, boolean>>>({})
  // 限价框按了对手价 / 排队价：两颗按钮各取自己那一边的盘口价
  const [bbo, setBbo] = useState<BboMode | null>(null)
  // 平仓页的数量另记（空着 = 这一边全部可平），不跟开仓页的数量串
  const [closeTyped, setCloseTyped] = useState('')
  // 净持仓账户的「只减仓」勾选（双向持仓账户用平仓页）
  const [reduceChecked, setReduceChecked] = useState(false)
  const confirmAbove = useSelector(host.store, (state) => state.prefs.confirmAbove)
  const nativeBracketAttach = useSelector(host.store, (state) => state.prefs.nativeBracketAttach)
  const [message, setMessage] = useState<{ text: string; bad: boolean; paused?: Replay | null } | null>(null)
  const replayNow = useSyncExternalStore(subscribeReplay, currentReplay)
  // 确认框里写的就是要发的那一张：点下单那一刻把请求定住（对手价模式的价跟着盘口走，不能确认时再重算）
  const [confirming, setConfirming] = useState<{ side: Side; request: OrderRequest; lines: string[] } | null>(null)
  const [levering, setLevering] = useState(false)
  const [pickedTif, setPickedTif] = useState<Tif>('GTC')
  // 命令发给服务、等回答：这期间两颗按钮置灰，免得连点下两张单
  const [busy, setBusy] = useState(false)
  // 照 OKX：开面板、换品种时价格框先填上最新价（看得见的真值，不是占位字），可用、可开、保证金当场就算得出；上一个品种的价、止盈止损清掉
  // price 是自动填进去的那个价，null 是断流时撤掉了、等恢复再填
  const [seeded, setSeeded] = useState<{ instrument: string; price: string | null } | null>(null)
  // 刚下出去的那张：图上它已经是一颗挂单药丸，草稿先收起，改了价、量或类型再出来
  const [placedDraft, setPlacedDraft] = useState<string | null>(null)
  if (last !== null && seeded?.instrument !== instrument) {
    setSeeded({ instrument, price: last })
    setPrices({ ...BLANK, price: last })
    setByTicks({})
    setBbo(null)
  } else if (seeded?.instrument === instrument && (last === null) !== (seeded.price === null)) {
    // 断流：自动填的那个价跟着撤掉（人改过的留着）；恢复后框还空着就填新的最新价
    const mine = prices.price === (seeded.price ?? '')
    setSeeded({ instrument, price: last })
    if (mine && !byTicks.price && !bbo) setPrices((current) => ({ ...current, price: last ?? '' }))
  }
  const spec: TicketSpec | undefined = given ?? specs.get(instrument)
  const { price: pricePlaces, qty: qtyPlaces } = places(instrument)
  const code = instrumentCode(instrument)
  const currency = account.currency
  const type: OrderType = isOrderType(ctx.settings.type) ? ctx.settings.type : 'limit'
  const typed = typeof ctx.settings.qty === 'string' ? ctx.settings.qty : ''
  const fallbackQty = defaultQty(instrument, given?.minQty)
  const tick = spec?.tickSize ?? '0'
  const exitsOk = exitsAllowed(type)
  const margin = spec?.margin ?? MARGIN_KINDS.includes(specs.get(instrument)?.kind ?? 'spot')
  // 开仓 | 平仓页签只在双向持仓的合约账户上有；净持仓是买入 / 卖出 + 只减仓勾选；现货两样都没有
  const layout = layoutOf(margin, account.positionMode)
  const mode: TicketAction = layout === 'tabs' ? action : 'open'
  const closing = mode === 'close'
  const reducing = closing || (layout === 'reduce' && reduceChecked)
  // 请求数量是基础币（回放、交易所账户都是），一张折多少只看品种目录；台账规格的 contractSize 不是一张的面值
  const faceValue = given?.faceValue ?? null
  const riskQty = ctx.settings.riskQty === true
  const unit = unitFor(ctx.settings.qtyUnit, margin, faceValue !== null, riskQty)
  // 平仓按仓位的量填：金额单位换成币
  const closeUnit: QtyUnit = isMoneyUnit(unit) ? 'base' : unit
  const { setting, reload: reloadMargin } = useMarginSetting(host.execution, account.id, instrument, trading.connected)
  const qtyStep = parseDec(spec?.qtyStep ?? '0')?.gt(0) ? spec!.qtyStep : (appQtyStep(instrument) ?? '0')
  const contractSize = spec?.contractSize ?? '1'
  const contractIsRequestUnit = faceValue !== null && parseDec(faceValue)?.eq(parseDec(contractSize) ?? 0) === true
  const tifs = host.execution.tifsOf(account)
  const triggerTypes = host.execution.triggerTypesOf(account)
  const triggerOf = (key: 'takeProfit' | 'stopLoss'): TriggerPxType =>
    triggerTypes.includes(triggers[key]) ? triggers[key] : 'last'
  const tif: Tif = tifs.includes(pickedTif) ? pickedTif : 'GTC'
  const baseName = spec?.base ?? (specs.get(instrument)?.kind === 'stock' ? t`股` : t`币`)

  const [position = null, ...others] = heldBooks(host.execution, account.id, instrument)
  const held = position ? dec(position.qty) : null
  const pnl = position?.unrealized ? dec(position.unrealized.amount) : null

  /** 入场价、触发价按跳数填时从最新价量（两颗按钮共用一个框，不按买一 / 卖一分）。 */
  const fromLast = (key: 'price' | 'stopPrice') =>
    byTicks[key] ? (last ? (priceAtTicks(last, prices[key], tick) ?? '') : '') : prices[key]
  const neutralPrice = fromLast('price')
  const stopPrice = fromLast('stopPrice')
  const entryPriceOf = (side: Side) => (bbo && type === 'limit' ? (bboPrice(bbo, side, book) ?? '') : neutralPrice)

  const money = (value: Dec | null) => (value === null ? null : formatMoneyAmount(value.toFixed(), currency))
  const signed = (value: Dec) =>
    `${value.gt(0) ? '+' : value.lt(0) ? '−' : ''}${formatMoneyAmount(value.abs().toFixed(), currency)} ${currency}`
  const priceText = (value: string) => (parseDec(value.trim()) ? formatPrice(value.trim(), pricePlaces) : value)
  const filled = (value: string) => (value.trim() === '' ? '—' : priceText(value))

  /** 限价没碰到现价：挂在盘口上，按挂单收费。 */
  const rests = (side: Side, entry: Dec | null) =>
    type === 'limit' && entry !== null && last !== null && (side === 'buy' ? entry.lt(last) : entry.gt(last))

  /** 一颗按钮那一边的整张单：请求、数量、估算、计划、下不了的原因。 */
  const legOf = (side: Side) => {
    const price = entryPriceOf(side)
    const entry = entryOf(type, { price, stopPrice }, last)
    const exitPrice = (key: 'takeProfit' | 'stopLoss') =>
      byTicks[key] ? (entry ? (exitPriceAt(side, key, entry.toFixed(), prices[key], tick) ?? '') : '') : prices[key]
    const withExits = !reducing && exitsOk && exitsOn
    const takeProfit = withExits ? exitPrice('takeProfit') : ''
    const stopLoss = withExits ? exitPrice('stopLoss') : ''
    const basis: QtyBasis = {
      contractSize,
      faceValue,
      margin,
      price: entry?.toFixed() ?? last,
      leverage: setting?.leverage ?? null,
      stopLoss: withExits && stopLoss.trim() !== '' ? stopLoss : null,
    }
    const canClose = closable(side, held)
    let qty: string
    if (closing) {
      const placed = closeTyped.trim() === '' ? canClose : orderContracts(closeTyped, closeUnit, basis, qtyStep)
      qty = placed && placed.gt(0) ? placed.toFixed() : ''
    } else {
      const placed = typed.trim() === '' ? null : orderContracts(typed, unit, basis, qtyStep)
      qty =
        typed.trim() === ''
          ? fallbackQty
          : unit === 'contract' && contractIsRequestUnit
            ? typed
            : (placed?.toFixed() ?? '')
    }
    const draft: TicketDraft = {
      side,
      type,
      qty,
      tif,
      price,
      stopPrice,
      takeProfit,
      stopLoss,
      takeProfitTrigger: triggerOf('takeProfit'),
      stopLossTrigger: triggerOf('stopLoss'),
    }
    const made = ticketRequest(account.id, instrument, draft)
    const request = typeof made === 'string' || !reducing ? made : { ...made, reduceOnly: true }
    const quantity = parseDec(qty.trim())
    const notional = entry && quantity ? entry.times(quantity).times(dec(contractSize)) : null
    const replay = account.replay
    const fee =
      notional && quantity && replay
        ? feeOf(notional, quantity, replay.commissionRate, replay.commissionPerUnit)
        : notional && account.paper
          ? paperFeeTotal(
              paperRatesFor(account.paper, margin ? 'linear' : 'spot', rests(side, entry) ? 'maker' : 'taker'),
              side,
              notional,
            )
          : null
    const plan = planOf({
      side,
      entry,
      qty,
      contractSize,
      takeProfit: takeProfit.trim() === '' ? null : takeProfit,
      stopLoss: stopLoss.trim() === '' ? null : stopLoss,
    })
    // 勾选了保护就不能悄悄发成裸单，尤其是跳数转价格失败时。
    const missingExit = withExits && !prices.takeProfit.trim() && !prices.stopLoss.trim()
    const invalidExit =
      withExits &&
      ((prices.takeProfit.trim() && !parseDec(takeProfit.trim())?.gt(0)) ||
        (prices.stopLoss.trim() && !parseDec(stopLoss.trim())?.gt(0)))
    const wrong = missingExit
      ? t`填写止盈或止损价`
      : invalidExit
        ? t`检查止盈止损价格或跳数`
        : plan.reward?.lte(0) === true
          ? side === 'buy'
            ? t`止盈要高于入场价`
            : t`止盈要低于入场价`
          : plan.risk?.lte(0) === true
            ? side === 'buy'
              ? t`止损要低于入场价`
              : t`止损要高于入场价`
            : null
    const short = reducing ? reduceBlock(canClose, quantity) : null
    const blockedBy = reducing
      ? others.length > 0
        ? t`有全仓、逐仓几份仓位，到仓位表里选一份平`
        : short === 'none'
          ? closing
            ? side === 'sell'
              ? t`没有多仓可平`
              : t`没有空仓可平`
            : side === 'sell'
              ? t`没有多仓可减`
              : t`没有空仓可减`
          : short === 'over'
            ? closing
              ? t`超过可平 ${formatQty(canClose.toFixed(), qtyPlaces)}`
              : t`超过可减 ${formatQty(canClose.toFixed(), qtyPlaces)}`
            : null
      : wrong
    const coins = quantity ? quantity.times(dec(contractSize)) : null
    return {
      side,
      price,
      entry,
      qty,
      takeProfit,
      stopLoss,
      request,
      quantity,
      notional,
      fee,
      plan,
      basis,
      canClose,
      blockedBy,
      coins,
    }
  }
  const buy = legOf('buy')
  const sell = legOf('sell')
  const legs = { buy, sell }

  // 保证金估算在服务里算：异步读，没读到之前先不显示（不猜）。两边各问一次（强平价方向不同）
  const scope = { account: account.id, instrument }
  const buyMargin = useMarginEstimate(
    host.execution,
    typeof buy.request === 'string' || reducing ? null : buy.request,
    last,
    setting,
    scope,
  )
  const sellMargin = useMarginEstimate(
    host.execution,
    typeof sell.request === 'string' || reducing ? null : sell.request,
    last,
    setting,
    scope,
  )
  const summaries = useLedgerRead(readSummaries)
  // 本机加密模拟盘按账户直接读可用保证金。数量为零或持续跳价时，按单估算可能根本没有回包。
  const paperMargin = margin && account.source === 'paper' && account.paper?.market === 'crypto'
  const version = useSelector(host.execution.store, (state) => state.version)
  const quoteVersion = useSelector(host.execution.store, (state) => state.quoteVersion)
  const trigger = useMemo(
    () => ({ version, quoteVersion, summaries, setting }),
    [version, quoteVersion, summaries, setting],
  )
  const snapshot = useMarginAccount(host.execution, paperMargin && trading.connected ? account.id : null, trigger)
  const available = paperMargin
    ? paperMarginAvailable(account, snapshot)
    : margin
      ? (given?.demoAvailable ?? buyMargin.availableBefore ?? sellMargin.availableBefore)
      : spotAvailable(account, summaries.get(account.id))
  /** 交易所账户的现货：这个币在交易所可用多少，不看台账记了多少仓位。 */
  const coins = !margin && account.venue && spec?.base ? coinAvailable(account, spec.base) : null
  // 滑块与「可开」按一个中性价算（限价框的价，对手价模式与市价用最新价）
  const neutral: QtyBasis = {
    ...buy.basis,
    price: entryOf(type, { price: neutralPrice, stopPrice }, last)?.toFixed() ?? last,
  }
  const maxOpen = (leg: typeof buy) => contractsForPct(100, available, leg.basis, qtyStep)

  const unitName = (id: QtyUnit) =>
    id === 'base'
      ? baseName
      : isMoneyUnit(id)
        ? `${textOf(UNIT_NAMES.find(([key]) => key === id)![1])} ${currency}`
        : textOf(UNIT_NAMES.find(([key]) => key === id)![1])
  // 改了框里的值，上一次提交的错误就过时了：清掉（成功的回显留着）
  const clearError = () => setMessage(null)
  const setTyped = (value: string) => {
    clearError()
    ctx.dispatch({ type: 'set', key: 'qty', value })
  }
  const changeUnit = (next: string) => {
    if (!isQtyUnit(next)) return
    if (closing) {
      setCloseTyped(switchUnit(closeTyped, closeUnit, next, neutral, qtyStep))
    } else setTyped(switchUnit(typed, unit, next, neutral, qtyStep))
    ctx.dispatch({ type: 'set', key: 'qtyUnit', value: next })
  }
  // 平仓页的滑块是仓位的百分比（照 OKX 平仓），开仓页是可用保证金的百分比
  const closeBase = held ? held.abs() : null
  const closeQty = parseDec(closeTyped.trim())
  const closeContracts = closeQty ? toContracts(closeQty, closeUnit, neutral) : closeBase
  const pct = closing
    ? closeBase && closeBase.gt(0)
      ? (closeContracts ?? closeBase).div(closeBase).times(100).toNumber()
      : null
    : pctOfAvailable(parseDec(buy.qty.trim()), available, neutral)
  const setPct = (value: number) => {
    if (closing) {
      if (!closeBase) return
      const contracts = floorToStep(closeBase.times(value).div(100), qtyStep)
      const shown = fromContracts(contracts, closeUnit, neutral)
      if (shown) setCloseTyped(unitText(shown, closeUnit, neutral, qtyStep, 'nearest'))
      return
    }
    const contracts = contractsForPct(value, available, neutral, qtyStep)
    const shown = contracts ? fromContracts(contracts, unit, neutral) : null
    if (contracts && shown) setTyped(unitText(shown, unit, neutral, qtyStep, 'up'))
  }
  /** − / + 走一格：一格最小下单量折成当前单位（金额单位走 1）。 */
  const stepIn = (to: QtyUnit) => {
    if (to !== 'base' && to !== 'contract') return '1'
    const one = parseDec(qtyStep)?.gt(0) ? qtyStep : '1'
    return fromContracts(dec(one), to, neutral)?.toFixed() ?? '0'
  }
  const placeholderQty = closing
    ? closeBase
      ? t`全部 ${requestText(closeBase.toFixed(), closeUnit, neutral, qtyStep)}`
      : ''
    : requestText(fallbackQty, unit, neutral, qtyStep)
  const shownUnit = closing ? closeUnit : unit
  const qtyHint = closing
    ? null
    : typed.trim() === '' || unit === 'base' || (unit === 'contract' && contractIsRequestUnit)
      ? null
      : buy.coins && buy.quantity
        ? t`实际下单 ${formatQty(buy.coins.toFixed(), qtyPlaces)} ${baseName}`
        : unit === 'risk' && !exitsOn
          ? t`开止盈止损、填止损才能按风险金额算数量`
          : unit === 'risk'
            ? t`按风险金额：开多、开空各按自己的止损算`
            : t`换算不出数量：缺价格，或不足一个最小下单量`

  const setPrice = (key: keyof Prices) => (value: string) => {
    clearError()
    if (key === 'price') setBbo(null)
    setPrices((current) => ({ ...current, [key]: value }))
  }
  const setType = (value: string) => ctx.dispatch({ type: 'set', key: 'type', value })
  /** 框里右边的另一种读数：入场、触发按价填写离最新价几跳，按跳数填写换算出来的价；止盈止损写离入场价几跳（两边一样）。 */
  const readout = (key: keyof Prices): string | null => {
    const text = prices[key].trim()
    if (text === '') return null
    if (key === 'price' || key === 'stopPrice') {
      const value = fromLast(key)
      if (byTicks[key]) return value === '' ? '—' : formatPrice(value, pricePlaces)
      const ticks = last ? ticksFrom(text, last, tick) : null
      return ticks === null ? null : `${textOf(REF_NAMES.last)} ${signedTicks(ticks)}`
    }
    if (byTicks[key]) return null
    const entry = buy.entry ?? sell.entry
    const ticks = entry ? ticksFrom(text, entry.toFixed(), tick) : null
    return ticks === null ? null : t`${Math.abs(ticks)} 跳`
  }
  /** ⇄：换主输入，已填的数换成另一种写法。 */
  const flip = (key: keyof Prices) => () => {
    const text = prices[key].trim()
    let next = ''
    if (text !== '') {
      if (byTicks[key]) next = key === 'price' || key === 'stopPrice' ? fromLast(key) : ''
      else if (key === 'price' || key === 'stopPrice') next = last ? String(ticksFrom(text, last, tick) ?? '') : ''
      else {
        const entry = buy.entry ?? sell.entry
        const ticks = entry ? ticksFrom(text, entry.toFixed(), tick) : null
        next = ticks === null ? '' : String(Math.abs(ticks))
      }
    }
    if (key === 'price') setBbo(null)
    setPrices((current) => ({ ...current, [key]: next }))
    setByTicks((current) => ({ ...current, [key]: !current[key] }))
  }
  const stepOf = (key: keyof Prices) => (byTicks[key] ? '1' : tick)
  const midpoint = type === 'limit' ? midpointPrice(book, tick) : null
  const pick = (choice: PricePick) => {
    if (choice === 'last' || choice === 'mid') {
      if (choice === 'mid' && midpoint === null) return
      setBbo(null)
      setByTicks((current) => ({ ...current, price: false }))
      setPrices((current) => ({ ...current, price: (choice === 'mid' ? midpoint : last) ?? '' }))
      return
    }
    setBbo((current) => (current === choice ? null : choice))
    setPrices((current) => ({ ...current, price: '' }))
  }

  const sideName = (side: Side) => textOf(actionName(mode, side, layout === 'tabs'))
  const atOf = (leg: typeof buy) =>
    type === 'market'
      ? book && (leg.side === 'buy' ? book.ask : book.bid)
        ? t`市价 ≈ ${formatPrice(String(leg.side === 'buy' ? book.ask : book.bid), pricePlaces)}`
        : t`市价`
      : type === 'stop'
        ? t`触发 ${filled(stopPrice)} 后市价`
        : type === 'stop_limit'
          ? t`触发 ${filled(stopPrice)} 限价 ${filled(leg.price)}`
          : bbo
            ? t`${textOf(PRICE_PICKS.find(([id]) => id === bbo)![1])} ${filled(leg.price)}`
            : t`限价 ${filled(leg.price)}`
  const qtyLine = (leg: typeof buy) =>
    leg.coins ? `${formatQty(leg.coins.toFixed(), qtyPlaces)} ${baseName}` : t`— ${baseName}`
  const summaryOf = (leg: typeof buy, read: typeof buyMargin) => {
    if (reducing)
      return closing
        ? t`可平 ${formatQty(leg.canClose.times(dec(contractSize)).toFixed(), qtyPlaces)} ${baseName}`
        : t`可减 ${formatQty(leg.canClose.times(dec(contractSize)).toFixed(), qtyPlaces)} ${baseName}`
    const most = maxOpen(leg)
    const parts = [
      ...(setting
        ? [t`保证金 ${read.estimate ? money(dec(read.estimate.initialMargin)) : '—'}`]
        : [t`金额 ${money(leg.notional) ?? '—'}`]),
      t`可开 ${most ? formatQty(most.times(dec(contractSize)).toFixed(), qtyPlaces) : '—'}`,
      ...(setting
        ? [
            t`强平 ${read.estimate ? liquidationText(estimateLiquidation(read.estimate, setting.mode, pricePlaces)) : '—'}`,
          ]
        : []),
    ]
    return parts.join(' · ')
  }

  /** 计划一行：两边一样（按跳数填）只写一行；只有一边对写那一边；都算不出写缺什么。 */
  const planLines = (): string[] => {
    if (reducing || !exitsOk || !exitsOn) return []
    const valid = [buy, sell].filter((leg) => leg.blockedBy === null && leg.plan.risk?.gt(0))
    const text = (leg: typeof buy) =>
      leg.plan.r
        ? t`风险 ${signed(leg.plan.risk!.negated())} · 盈亏比 ${leg.plan.r.toFixed(2)}R`
        : t`风险 ${signed(leg.plan.risk!.negated())}`
    if (valid.length === 0)
      return prices.stopLoss.trim() === '' ? [t`计划：填止损才算得出风险和 R`] : [t`计划：止损在入场价错的一边`]
    if (valid.length === 2 && text(buy) === text(sell)) return [t`计划：${text(buy)}`]
    return valid.map((leg) => t`计划（${sideName(leg.side)}）：${text(leg)}`)
  }
  const amountOf = (key: 'takeProfit' | 'stopLoss') => {
    const value = (leg: typeof buy) => (key === 'takeProfit' ? leg.plan.reward : leg.plan.risk?.negated())
    const shown = [buy, sell].filter((leg) => {
      const amount = value(leg)
      return amount && (key === 'takeProfit' ? amount.gt(0) : amount.lt(0))
    })
    if (shown.length === 0) return null
    if (shown.length === 2 && value(buy)!.eq(value(sell)!)) return signed(value(buy)!)
    return shown.map((leg) => `${sideName(leg.side)} ${signed(value(leg)!)}`).join(' · ')
  }

  // 没有现价就不发单；只减仓的市价单不靠价，断流时也要能平。预检、确认框等着的时候断了，发之前再看一眼。
  const priceBlock = (request: Pick<OrderRequest, 'type' | 'reduceOnly'>): string | null =>
    request.reduceOnly && request.type === 'market' ? null : noPriceNow.current
  const send = async (side: Side, request: OrderRequest) => {
    if (!active.current) return
    const gone = priceBlock(request)
    if (gone) return setMessage({ text: gone, bad: true })
    setBusy(true)
    try {
      const result = await host.execution.place(request)
      // 回放里练的量不带到实盘的默认数量
      if (result.ok && account.source !== 'replay' && !closing) rememberQty(instrument, legs[side].qty)
      if (result.ok) setPlacedDraft(draftKey)
      // 回放暂停着没有新成交，单子等着是正常的：说清要等什么，回放一动就不再说（TradingView 的回放交易暂停时干脆不让下单）
      const replay = account?.source === 'replay' ? currentReplay() : null
      setMessage(
        result.ok
          ? {
              text: t`已提交：${sideName(side)} ${describeRequest(request)}`,
              bad: false,
              paused: replay?.playing === false ? replay : null,
            }
          : { text: result.message, bad: true },
      )
    } finally {
      setBusy(false)
    }
  }
  const submit = async (side: Side) => {
    const leg = legs[side]
    if (typeof leg.request === 'string') return setMessage({ text: leg.request, bad: true })
    if (leg.blockedBy) return setMessage({ text: leg.blockedBy, bad: true })
    const gone = priceBlock(leg.request)
    if (gone) return setMessage({ text: gone, bad: true })
    // 先预检：被拒（锁、风控、保证金、价位、只减仓）就把原因写在按钮上方，不弹确认框
    setBusy(true)
    let checked
    try {
      checked = await host.execution.check(leg.request)
    } finally {
      setBusy(false)
    }
    if (!active.current) return
    if (!checked.ok) return setMessage({ text: checked.message, bad: true })
    setMessage(null)
    if (needsConfirm(host, leg.notional)) return setConfirming({ side, request: leg.request, lines: confirmLines(leg) })
    return send(side, leg.request)
  }
  const confirmLines = (leg: typeof buy) =>
    [
      `${sideName(leg.side)} ${code} · ${qtyLine(leg)} · ${atOf(leg)}`,
      account.name,
      reducing ? t`只减仓：不会开出反向仓位` : '',
      leg.request !== null && typeof leg.request !== 'string'
        ? [
            leg.request.takeProfit ? t`止盈 ${priceText(leg.request.takeProfit)}` : '',
            leg.request.stopLoss ? t`止损 ${priceText(leg.request.stopLoss)}` : '',
          ]
            .filter(Boolean)
            .join(' · ')
        : '',
      leg.notional ? t`名义价值约 ${money(leg.notional)} ${currency}（估算）` : '',
    ].filter((line) => line !== '')

  const exitDisabled = exitsOk ? null : t`计划委托不带止盈止损；触发成交后从图上仓位线拖出来`
  const exitField = (key: 'takeProfit' | 'stopLoss') => ({
    value: prices[key],
    onValue: setPrice(key),
    step: stepOf(key),
    base: byTicks[key] ? '0' : ((buy.entry ?? sell.entry)?.toFixed() ?? last),
    ticks: byTicks[key] === true,
    readout: readout(key),
    onFlip: flip(key),
    amount: amountOf(key),
    trigger: {
      options: triggerTypes,
      value: triggerOf(key),
      onValue: (type: TriggerPxType) => setTriggers((current) => ({ ...current, [key]: type })),
    },
  })
  // 市价单没有委托价，以最新价为参考。跳数和对手价要按当前预览方向换算。
  const market = type === 'market'
  const preview = !buy.blockedBy && sell.blockedBy ? buy : !sell.blockedBy && buy.blockedBy ? sell : legs[previewSide]
  const draftField = needsStop(type) ? ('stopPrice' as const) : ('price' as const)
  const draftPrice = market ? (last ?? '') : draftField === 'stopPrice' ? stopPrice : preview.price
  const validPrice = (value: string) => (parseDec(value.trim())?.gt(0) ? value.trim() : null)
  const draftShape =
    !reducing && validPrice(draftPrice) && (!market || exitsOn)
      ? {
          field: draftField,
          accountId: account.id,
          market,
          price: draftPrice.trim(),
          qty: preview.coins ? formatQty(preview.coins.toFixed(), qtyPlaces) : preview.qty,
          title: market ? t`市价参考` : typeName(type),
          takeProfit: validPrice(preview.takeProfit),
          stopLoss: validPrice(preview.stopLoss),
        }
      : null
  // 成交后只在用户改动草稿时重画，实时行情跳动不能让已提交的草稿重现。
  const draftKey = draftShape ? JSON.stringify([type, prices, typed, unit, byTicks, exitsOn, bbo, previewSide]) : null
  const draftLook = blocked === null && draftKey !== null && draftKey !== placedDraft ? draftShape : null
  const fromChart = (field: DraftField, price: string) => {
    clearError()
    if (field === 'price') setBbo(null)
    if (field === 'takeProfit' || field === 'stopLoss') setExitsOn(true)
    setByTicks((current) => ({ ...current, [field]: false }))
    setPrices((current) => ({ ...current, [field]: price }))
  }
  const { edit, decide } = useChartDraft(ctx.instance, account.id, instrument, draftLook, fromChart)
  const showOrders = () => {
    const shown = host.showPanel('accounts')
    if (!shown.ok) return setMessage({ text: shown.message, bad: true })
    if (!shown.id) return
    for (const [key, value] of [
      ['account', account.id],
      ['accountList', false],
      ['orderHistory', true],
      ['accountTab', 'orders'],
    ] as const) {
      const changed = host.panelAction(shown.id, { type: 'set', key, value })
      if (!changed.ok) return setMessage({ text: changed.message, bad: true })
    }
  }
  const plans = planLines()
  // OpenMarket 的市价、限价、高级三项；高级仍只提供已有的计划委托，不改变请求类型。
  const [limitTab, marketTab] = textOptions(ENTRY_TABS)
  const disabled = !trading.connected || blocked !== null || (noPrice !== null && !(reducing && type === 'market'))
  const fee = buy.fee ?? sell.fee

  return (
    <div className="kc-ot" data-density={ctx.settings.density === 'comfortable' ? 'comfortable' : 'compact'}>
      <header className="kc-ot-top">
        <div className="kc-ot-id">
          <span className="kc-ot-symbol" data-distinct={instrument !== ctx.instance.symbol || undefined}>
            {code}
          </span>
          <span className="kc-ot-account">
            {account.name}
            {account.replay && (
              <>
                {' '}
                <FillBasisBadge estimated={account.replay.fidelity === 'bar'} />
              </>
            )}
          </span>
        </div>
        <AccountModeTag source={account.source} />
        {/* 交易所账户的杠杆只写本机台账、不发给交易所，先不露出来（接上后要改完从交易所读回一致才算成功）。保证金模式随每笔单带给交易所，照常能改。 */}
        {setting && (
          <span className="kc-ot-leverage">
            <button type="button" title={t`改保证金模式`} onClick={() => setLevering(true)}>
              {setting.mode === 'cross' ? t`全仓` : t`逐仓`}
            </button>
            {!account.external && (
              <button type="button" title={t`改杠杆`} onClick={() => setLevering(true)}>
                {setting.leverage}x
              </button>
            )}
          </span>
        )}
      </header>
      {edit && (
        <OrderEditCard
          edit={edit}
          code={code}
          format={(value) => formatPrice(value, pricePlaces)}
          onDecide={decide}
          onLegs={(order, change) =>
            void host.execution
              .setBrackets(order, { ...change, nativeAttach: nativeBracketAttach })
              .then((result) =>
                setMessage(result.ok ? { text: t`止盈止损已改`, bad: false } : { text: result.message, bad: true }),
              )
          }
        />
      )}
      {!edit && (
        <>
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
          {openMarket && (
            <Button
              onClick={() =>
                ctx.openDialog({ type: 'connections', page: 'connections', add: { paperMarket: openMarket } })
              }
            >
              {t`开加密模拟盘账户`}
            </Button>
          )}
          {layout === 'tabs' && (
            <div className="kc-ot-action">
              <Segmented
                label={t`开仓或平仓`}
                value={mode}
                options={textOptions(ACTIONS)}
                onValue={(next) => {
                  if (isAction(next)) setAction(next)
                  setMessage(null)
                }}
              />
            </div>
          )}
          <div className="kc-ot-type">
            <Segmented
              size="sm"
              label={t`订单类型`}
              value={tabOf(type)}
              options={[marketTab, limitTab, ['conditional', t`高级`]]}
              onValue={(tab) => setType(tab === 'conditional' ? 'stop' : tab)}
            />
          </div>
          {(closing || ctx.settings.showFunds !== false) && (
            <dl className="kc-ot-reads">
              {coins !== null && (
                <div>
                  <dt>{t`可卖`}</dt>
                  <dd>{`${formatQty(coins, qtyPlaces)} ${baseName}`}</dd>
                </div>
              )}
              <div>
                <dt>{t`可用`}</dt>
                <dd>{available ? `${formatMoneyAmount(available, currency)} ${currency}` : '—'}</dd>
              </div>
              {closing ? (
                <>
                  <div>
                    <dt>{t`可平多`}</dt>
                    <dd>{formatQty(sell.canClose.times(dec(contractSize)).toFixed(), qtyPlaces)}</dd>
                  </div>
                  <div>
                    <dt>{t`可平空`}</dt>
                    <dd>{formatQty(buy.canClose.times(dec(contractSize)).toFixed(), qtyPlaces)}</dd>
                  </div>
                </>
              ) : (
                margin && (
                  <>
                    <div>
                      <dt>{t`可开多`}</dt>
                      <dd>{formatMax(maxOpen(buy), contractSize, qtyPlaces)}</dd>
                    </div>
                    <div>
                      <dt>{t`可开空`}</dt>
                      <dd>{formatMax(maxOpen(sell), contractSize, qtyPlaces)}</dd>
                    </div>
                  </>
                )
              )}
            </dl>
          )}
          {needsStop(type) && (
            <div className="kc-ot-block">
              <span className="kc-ot-label">
                {t`计划委托`} · {t`触发价（按最新价）`}
              </span>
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
          {tabOf(type) === 'conditional' && (
            <Checkbox checked={type === 'stop'} onChange={(on) => setType(on ? 'stop' : 'stop_limit')}>
              {t`触发后按市价成交`}
            </Checkbox>
          )}
          {needsPrice(type) && (
            <div className="kc-ot-block">
              <div className="kc-ot-price-head">
                <span className="kc-ot-label">{type === 'stop_limit' ? t`委托价` : t`价格`}</span>
                {(ctx.settings.showPricePicks !== false || (type === 'limit' && bbo)) && (
                  <PricePicks
                    active={type === 'limit' ? bbo : null}
                    book={type === 'limit' && (book !== null || bbo !== null)}
                    midpoint={midpoint}
                    onPick={pick}
                  />
                )}
              </div>
              <StepField
                label={type === 'stop_limit' ? t`委托价` : t`价格`}
                value={prices.price}
                onValue={setPrice('price')}
                step={stepOf('price')}
                base={byTicks.price ? '0' : last}
                placeholder={
                  bbo && type === 'limit'
                    ? t`${textOf(PRICE_PICKS.find(([id]) => id === bbo)![1])}：${sideName('buy')} ${filled(buy.price)} · ${sideName('sell')} ${filled(sell.price)}`
                    : byTicks.price
                      ? t`跳数`
                      : (last ?? '')
                }
                readout={readout('price')}
                onFlip={flip('price')}
              />
            </div>
          )}
          <QtyBlock
            unit={shownUnit}
            units={unitsOf(margin, faceValue !== null, riskQty && !closing)
              .filter((id) => !closing || !isMoneyUnit(id))
              .map((id) => [id, unitName(id)] as const)}
            onUnit={changeUnit}
            typed={closing ? closeTyped : typed}
            onTyped={
              closing
                ? (value) => {
                    clearError()
                    setCloseTyped(value)
                  }
                : setTyped
            }
            step={stepIn(shownUnit)}
            base={closing ? null : placeholderQty || null}
            placeholder={placeholderQty}
            hint={qtyHint}
            pct={pct}
            onPct={setPct}
            pctLabel={closing ? t`占仓位的百分比` : t`占可用保证金的百分比`}
          />
          {!reducing && (
            <ExitFields
              on={exitsOn}
              onToggle={setExitsOn}
              disabled={exitDisabled}
              takeProfit={exitField('takeProfit')}
              stopLoss={exitField('stopLoss')}
            />
          )}
          {!reducing &&
            ((exitsOn && exitsOk && (byTicks.takeProfit || byTicks.stopLoss)) || (type === 'limit' && bbo)) && (
              <div className="kc-ot-preview">
                <span>{t`图上预览`}</span>
                <Segmented
                  label={t`图上预览方向`}
                  size="sm"
                  value={preview.side}
                  options={[
                    ['buy', sideName('buy')],
                    ['sell', sideName('sell')],
                  ]}
                  onValue={(value) => {
                    if (value === 'buy' || value === 'sell') setPreviewSide(value)
                  }}
                />
              </div>
            )}
          <div className="kc-ot-opts">
            {closing && (
              <Checkbox checked disabled onChange={() => {}}>
                {t`只减仓（平仓固定）`}
              </Checkbox>
            )}
            {layout === 'reduce' && (
              <Checkbox
                checked={reduceChecked}
                onChange={(on) => {
                  setReduceChecked(on)
                  setMessage(null)
                }}
              >
                {t`只减仓`}
              </Checkbox>
            )}
            {hasTif(type) && <TifRow options={tifs} value={tif} onValue={setPickedTif} />}
          </div>
          {plans.map((line) => (
            <p key={line} className="kc-ot-plan" role="status">
              {line}
            </p>
          ))}
          {!trading.connected && <p className="kc-ot-locked">{t`未连接本机服务，不能下单。`}</p>}
          {trading.connected && trading.locked && (
            <p className="kc-ot-locked">{t`交易已锁定：开仓、加仓、反手会被拒，只能减仓；先在顶栏解锁。`}</p>
          )}
          {blocked !== null && <p className="kc-ot-locked">{blocked}</p>}
          {blocked === null && noPrice !== null && (
            <p className="kc-ot-locked" role="status">
              {noPrice}
            </p>
          )}
          {account.replay && !message?.bad && <ReplayFeedNote />}
          {message && (
            <div className="kc-ot-feedback">
              <FormMessage
                text={
                  message.paused && message.paused === replayNow ? t`${message.text}。回放往前走才会成交` : message.text
                }
                bad={message.bad}
              />
              {!message.bad && <Button size="sm" onClick={showOrders}>{t`查看委托`}</Button>}
            </div>
          )}
          <div className="kc-ot-gos">
            {(['buy', 'sell'] as const).map((side) => (
              <SideButton
                key={side}
                side={side}
                main={`${sideName(side)} ${qtyLine(legs[side])}`}
                sub={atOf(legs[side])}
                summary={summaryOf(legs[side], side === 'buy' ? buyMargin : sellMargin)}
                blocked={disabled ? null : legs[side].blockedBy}
                busy={busy || disabled}
                onClick={() => void submit(side)}
              />
            ))}
          </div>
          <p className="kc-ot-fee">
            {t`手续费约 ${fee ? `${money(fee)} ${currency}` : '—'}`}
            {closing ? '' : ` · ${t`名义价值约 ${money(buy.notional) ?? '—'} ${currency}`}`}
          </p>
          {position && held && (
            <p className="kc-ot-position">
              <span className="kc-ot-label">{t`仓位`}</span> {bookTag(position, others.length > 0)}{' '}
              {held.gt(0) ? t`多` : t`空`} {formatQty(held.abs().times(dec(contractSize)).toFixed(), qtyPlaces)}{' '}
              {baseName}
              {position.avgPrice ? ` @ ${formatPrice(position.avgPrice, pricePlaces)}` : ''}
              {others.length > 0 &&
                ` · ${otherBooks(
                  others.map((row) => ({ ...row, qty: dec(row.qty).times(dec(contractSize)).toFixed() })),
                  qtyPlaces,
                )}`}
              {pnl && <span className={pnl.gte(0) ? 'is-up' : 'is-down'}> {signed(pnl)}</span>}
            </p>
          )}
          {ctx.settings.showStrategy !== false && (
            <button type="button" className="kc-ot-strategy" onClick={() => host.showPanel('runCenter')}>
              {t`挂策略：到运行中心`}
            </button>
          )}
        </>
      )}
      {levering && setting && (
        <LeverageDialog
          account={account.id}
          instrument={instrument}
          setting={setting}
          modeOnly={Boolean(account.external)}
          locked={trading.connected && trading.locked}
          onChanged={reloadMargin}
          onClose={() => setLevering(false)}
        />
      )}
      {confirming && (
        <ConfirmOrder
          side={confirming.side}
          title={t`确认${sideName(confirming.side)} ${code}`}
          lines={confirming.lines}
          description={t`名义价值超过设置里的确认门槛（${confirmAbove} ${currency}），确认后经执行网关下单。`}
          confirmLabel={sideName(confirming.side)}
          onClose={() => setConfirming(null)}
          onConfirm={() => {
            const { side, request } = confirming
            setConfirming(null)
            void send(side, request)
          }}
        />
      )}
    </div>
  )
}

function formatMax(contracts: Dec | null, contractSize: string, places: number | null) {
  return contracts ? formatQty(contracts.times(dec(contractSize)).toFixed(), places) : '—'
}
