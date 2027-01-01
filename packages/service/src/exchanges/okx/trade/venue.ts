// SPDX-License-Identifier: AGPL-3.0-only
import type { RetryClock } from '../../retry-clock.ts'
import { OKX_RULES } from '../rules.ts'
import { canon, D, dec, exitLegOf, isMultiple, parseDec, type Account, type Order } from '@katanaview/ledger'
import type {
  Venue,
  VenueLookup,
  VenueOrderChange,
  VenueOrderIn,
  VenueResult,
  VenueUpdate,
} from '@katanaview/execution/venues'
import type { MarkPrices } from './mark-price.ts'
import type { TickerQuotes } from './ticker-quotes.ts'
import { refFromInstId } from '../account/mapping.ts'
import { algoRef } from './rest.ts'
import type { ConnectionEnv } from '../account/credentials.ts'
import { KATANA_ORDER_TAG } from '@katanaview/market/wire/account'
import { type Message } from '@katanaview/market/wire/message'
import type { OkxMeta } from '../mapping.ts'
import type { OkxOrderRaw } from '../account/types.ts'
import type {
  OkxAck,
  OkxAlgoAck,
  OkxAlgoParams,
  OkxAlgoRaw,
  OkxAmendAttachAlgo,
  OkxAttachAlgo,
  OkxPlaceParams,
  OkxSliceParams,
  OkxTpSlParams,
  OkxTradeRest,
} from './rest.ts'
import type { TradeOutcome } from '../../direct.ts'
import { createUnanswered, wasThere, type Answer } from '../../unanswered.ts'

export type EnvPrices = { mark: Omit<MarkPrices, 'close'>; quotes: Omit<TickerQuotes, 'close'> }

/* oxlint-disable katana-i18n/no-cjk-literal -- 这个文件里的中文字面量是写进订单备注与日志的存档文字，不随界面语言变；给用户看的话都是带 i18n 注释的 Message */
// OKX 场所（#407，ADR 0029 与 docs/architecture/trading/gateway.md「订单是异步的」）：实现网关的 Venue 接口，只有网关调它。
// 同步返回的 { ok: true, pending: true } 只表示「已发出、已记进台账」；真实结果经 onUpdate 回来：
//   - 被交易所拒绝（REST 回了错误码）：委托标 rejected，理由写进备注；
//   - 没有回话（超时、断线）：标「待核实」（VenueUpdate.unverified），不自动重发；重连后按 clOrdId 查（GET /trade/order），
//     查到按交易所的状态改回真实状态，查不到标「未送达」并告警；
//   - 成交与委托状态的变化走已有的 orders 私有频道和场所回报写入口（venue-reports.ts，按 clOrdId 认领），这里不重复写。
// clOrdId 由网关从台账委托号算出（clientOrderIdOf），同一张委托重试用同一个号，交易所拒重复。
// 做法照 NautilusTrader 的 OKX 适配器（订单参数的组织、posSide、reduceOnly、attachAlgoOrds、按 clOrdId 对账），
// 2026-11-07 读自 https://nautilustrader.io/docs/latest/integrations/okx/ ；Hummingbot 的 okx_exchange 同思路
// （github.com/hummingbot/hummingbot 的 hummingbot/connector/exchange/okx，没读到的细节标待核对）。
// OKX 官方文档页在云端读不到：下面凡是「待核对」的字段含义来自 okx-api 的类型定义与记忆。

/** OKX 的单位：永续数量是张，台账存基础币；发出去按 ctVal 换回张数，必须是 lotSz 的整数倍（#1659 的约定）。 */
export type OkxTradeSession = {
  uid: string
  env: 'demo' | 'live'
  /** 账户配置里的权限（read_only、trade、withdraw）。 */
  permissions: readonly string[]
  rest: OkxTradeRest
}

export type OkxVenueOptions = {
  lookup: VenueLookup
  /** 账户通道现在的交易会话；账户没连上是 null。 */
  /** 这个账户的交易会话；没有是 null（不许退到别的账户的会话）。不给 identity 只问「有没有连着的」。 */
  session: (identity?: { uid: string; env: string }) => OkxTradeSession | null
  /** 能力或状态变了通知（账户管理器的 watch）：重连以后据此核实待核实的单。 */
  watch: (listener: () => void) => () => void
  /** 品种目录（ref → 面值、步长）；读到之前是 null，下单被拒并说明。 */
  metas: (env: ConnectionEnv) => ReadonlyMap<string, OkxMeta> | null
  /**
   * 两个环境各自的标记价与最新价（公开通道，mark-price.ts、ticker-quotes.ts）。模拟盘和实盘是两个市场，价不一样
   * （2026-12-29 实测 AAVE 永续差 0.8%）：每个账户只用自己那个环境的，两边可以同时连着。
   */
  prices?: Record<OkxTradeSession['env'], EnvPrices>
  now?: () => number
  retryClock?: RetryClock
  log?: (message: string) => void
}

export const OKX_VENUE_ID = 'okx'

type Fail = { ok: false; code: 'venue' | 'invalid' | 'unknown'; message: Message }
const no = (code: Fail['code'], message: Message): Fail => ({ ok: false, code, message })

const NOT_OKX: Message = /*i18n*/ { id: 'service.okx.trade.notOkx', message: '这不是 OKX 账户，OKX 场所不能用它下单' }
const OFFLINE: Message = /*i18n*/ { id: 'service.okx.trade.offline', message: 'OKX 账户没连上，不能下单' }
const NO_PERMISSION: Message = /*i18n*/ {
  id: 'service.okx.trade.noPermission',
  message: '这把密钥没有交易权限：到 OKX 的 API 管理里给它「交易」权限',
}
const NO_METAS: Message = /*i18n*/ {
  id: 'service.okx.trade.noMetas',
  message: 'OKX 的品种目录还没读到，换算不了张数，稍后再试',
}

const NO_OCO_LINK: Message = /*i18n*/ {
  id: 'service.okx.trade.noProtection',
  message: 'OKX 的两条保护腿要作为同一张算法单提交，不能把新腿接到已有委托上',
}
const SPOT_LAST_ONLY: Message = /*i18n*/ {
  id: 'service.okx.trade.spotTriggerLast',
  message: 'OKX 现货的止盈止损只能按最新价触发；标记价、指数价只有永续可选',
}
const NO_STOP_BRACKET: Message = /*i18n*/ {
  id: 'service.okx.trade.stopNoBracket',
  message: 'OKX 的条件单（止损、止损限价）不能同时带止盈止损：先下条件单，再单独设',
}

const INVALID_AMEND: Message = /*i18n*/ {
  id: 'service.okx.trade.noAmendExit',
  message: '这张 OKX 委托不支持修改这些字段',
}
const AMENDING: Message = /*i18n*/ {
  id: 'service.okx.trade.amending',
  message: '这张条件单的上一次修改还没核实，请稍后再改',
}

const NO_ATTACHED: Message = /*i18n*/ {
  id: 'service.okx.trade.noAttached',
  message: '这张单下单时没带止盈止损，OKX 不让后加（51538）：由网关代管',
}

const NO_AMEND_SLICE: Message = /*i18n*/ {
  id: 'service.okx.trade.noAmendSlice',
  message: 'OKX 原生算法委托不能改单，请先撤单',
}

/** 确定到过 OKX：有过委托号、成交，或 OKX 说过受理。 */
const reachedOkx = (order: Order) => wasThere(order) || order.slice?.accepted === true

function nativeMethod(order: Pick<VenueOrderIn, 'slice'>) {
  const method = order.slice?.method
  return method && (method.kind === 'twap' || method.kind === 'smart_iceberg' || method.kind === 'chase')
    ? method
    : null
}

const ORD_TYPE: Record<string, OkxPlaceParams['ordType']> = {
  GTC: 'limit',
  IOC: 'ioc',
  FOK: 'fok',
  post_only: 'post_only',
}

const STATE: Record<string, 'working' | 'partial' | 'filled' | 'canceled'> = {
  live: 'working',
  partially_filled: 'partial',
  filled: 'filled',
  canceled: 'canceled',
  mmp_canceled: 'canceled',
}

/** 账户的 external.ref（okx:<uid>:<demo|live>）拆开；不是 OKX 账户是 null。 */
function identityOf(account: Account): { uid: string; env: string } | null {
  if (account.external?.provider !== 'okx') return null
  const [head, uid, env] = account.external.ref.split(':')
  return head === 'okx' && uid && env ? { uid, env } : null
}

/**
 * 交易所错误码的处理办法（委托备注是存档文字，不随界面语言变）。码表只收实测过的：
 * 51010 来自用户的 OKX 模拟盘（现货模式）下合约限价单被拒（2026-11-07 主会话实测）；菜单名「交易设置 › 账户模式」读不到官方文档，待核对。
 */
const HINTS: Record<string, string> = {
  '51010': '账户模式不支持合约：到 OKX「交易设置 › 账户模式」改成合约模式（单币种保证金）（菜单名待核对）',
}

/** 改止盈止损没有回话时，隔这么久核实一次；数字的依据同 unanswered.ts 的 ASK_MS。 */
const VERIFY_SOON_MS = 3_000

/** 撤单收下了、查回来却还挂着：隔这么久再查。 */
const LOOK_AGAIN_MS = 300

const failureText = (
  outcome: { kind: 'rejected'; code: string; message: string } | { kind: 'unknown'; message: string },
) => (outcome.kind === 'rejected' ? `${outcome.code} ${outcome.message}` : `没有回话：${outcome.message}`)

export function createOkxVenue(options: OkxVenueOptions): Venue {
  const { lookup } = options
  const now = options.now ?? (() => Date.now())
  const log = options.log ?? (() => {})
  const listeners = new Set<(update: VenueUpdate) => void>()
  const emit = (update: Partial<VenueUpdate>) => {
    const full: VenueUpdate = { fills: [], orders: [], ...update }
    for (const listener of listeners) listener(full)
  }

  /** 账户现在能不能下单：OKX 账户、账户通道连着同一个 uid 和环境、密钥有交易权限。 */
  function usable(account: Account): { ok: true; session: OkxTradeSession } | Fail {
    const identity = identityOf(account)
    if (!identity) return no('venue', NOT_OKX)
    const session = options.session(identity)
    if (!session || session.uid !== identity.uid || session.env !== identity.env) return no('venue', OFFLINE)
    if (!session.permissions.includes('trade')) return no('venue', NO_PERMISSION)
    return { ok: true, session }
  }

  /** 按账户所在的环境取规格：模拟盘与实盘的面值、步长不同（#3546）。 */
  const metaOf = (account: Account, ref: string): OkxMeta | null | 'loading' => {
    const metas = options.metas(identityOf(account)?.env === 'live' ? 'live' : 'demo')
    return metas === null ? 'loading' : (metas.get(ref) ?? null)
  }

  /** 台账的基础币数量 → OKX 的下单数量（永续是张，现货是基础币）；不是 lotSz 的整数倍、小于最小量、算不了就是错误说明。 */
  function sizeOf(
    account: Account,
    ref: string,
    qty: string,
  ): { ok: true; sz: string; meta: OkxMeta } | { ok: false; code: 'invalid' | 'unknown' | 'venue'; message: Message } {
    const meta = metaOf(account, ref)
    if (meta === 'loading') return no('venue', NO_METAS)
    if (meta === null)
      return no(
        'unknown',
        /*i18n*/ { id: 'service.okx.trade.noInstrument', message: 'OKX 的品种目录里没有 {ref}', values: { ref } },
      )
    if (meta.inverse)
      return no(
        'invalid',
        /*i18n*/ {
          id: 'service.okx.trade.inverse',
          message: '{ref} 是币本位（反向）合约：张数跟价格有关，现在只支持 U 本位永续与现货',
          values: { ref },
        },
      )
    const size = meta.product === 'spot' ? dec(qty) : dec(qty).div(dec(String(meta.ctVal)))
    const step = meta.lotSz === undefined ? null : dec(String(meta.lotSz))
    if (!meta.product || (meta.product !== 'spot' && !size.isInteger() && step === null))
      return no(
        'invalid',
        /*i18n*/ { id: 'service.okx.trade.notWhole', message: '{ref} 的数量换成张数不是整数', values: { ref } },
      )
    if (step !== null && !isMultiple(size, step)) {
      const base = meta.product === 'spot' ? step : step.times(dec(String(meta.ctVal)))
      return no(
        'invalid',
        /*i18n*/ {
          id: 'service.okx.trade.lotSize',
          message:
            '{ref} 的数量 {qty} 不是 OKX 下单步长的整数倍：步长 {base}（{lot} 张 × 面值 {ctVal}），张数要是 {lot} 的整数倍',
          values: { ref, qty, base: canon(base), lot: canon(step), ctVal: meta.ctVal },
        },
      )
    }
    if (meta.minSz !== undefined && size.lt(dec(String(meta.minSz))))
      return no(
        'invalid',
        /*i18n*/ {
          id: 'service.okx.trade.minSize',
          message: '{ref} 的数量 {qty} 低于 OKX 的最小下单量 {min}（单位 {unit}）',
          values: { ref, qty, min: meta.minSz, unit: meta.product === 'spot' ? meta.base : '张' },
        },
      )
    return { ok: true, sz: canon(size), meta }
  }

  const isAlgoChild = (order: Order): boolean =>
    exitLegOf(order) !== null && (order.exchangeOrderId ?? '').startsWith('bracket:')
  /** 单独下的条件单（止损、止损限价，#1702）：OKX 里是条件单（order-algo），不是普通委托；括号单的出场单另算（isAlgoChild）。 */
  const isStandaloneStop = (order: Pick<Order, 'type'>): boolean => order.type === 'stop' || order.type === 'stop_limit'
  /**
   * 永续净持仓上只减仓的止损：计划单不收只减仓（51205，2026-12-29 模拟盘实测），发成止盈止损单。
   * 网关代管的腿（emul:）发单时带了只减仓，台账那一行没有这个标记，改价时也要认出来，不然会按计划单改错字段。
   */
  const isReducingStop = (
    order: Pick<Order, 'type' | 'accountId'> & {
      reduceOnly?: boolean | undefined
      posSide?: unknown
      exchangeOrderId?: string | null
    },
    meta: OkxMeta,
  ): boolean => {
    if (!isStandaloneStop(order) || meta.product !== 'perp' || order.posSide) return false
    if (order.reduceOnly === true) return true
    // 双向持仓的代管腿按方向腿发，是计划单
    const account = lookup.account(order.accountId)
    return (
      !!order.exchangeOrderId?.startsWith('emul:') &&
      account?.positionMode !== 'hedge' &&
      account?.venue?.hedge !== true
    )
  }
  /** 同一张入场单挂出来的另一张止盈或止损（还没结束的）。 */
  const siblingsOf = (order: Order): Order[] =>
    lookup
      .liveOrders(order.accountId)
      .filter((item) => item.id !== order.id && item.exchangeOrderId === order.exchangeOrderId)
  /**
   * 括号单的止盈止损共用一个 attachAlgoClOrdId（paramsOf）：止盈那张的客户端号，没有止盈就是止损的。
   * 在全部子单里找（含已结束的）：止盈那张已经结束、只剩止损还挂着时，号还是止盈的。
   */
  const pairClientId = (order: Order): string => {
    // 下单时写进台账的第一条腿就是当时的领头（有止盈是止盈）；后来用 amendBracket 加的那一边排在后面，号不变
    const group = order.exchangeOrderId
    if (group?.startsWith('bracket:') && group.endsWith(':oco')) return lookup.clientId(group.slice(8, -4))
    const legs = lookup.legsOf(order.id)
    return lookup.clientId((legs[0] ?? order).id)
  }
  const childrenOf = (order: Order): Order[] =>
    lookup.liveOrders(order.accountId).filter((item) => item.exchangeOrderId === `bracket:${order.id}`)

  const rejection = (order: Order, why: string, at: number): VenueOrderChange => ({
    orderId: order.id,
    state: 'rejected',
    filledQty: '0',
    avgPrice: null,
    endedAt: at,
    comment: why,
  })

  // ---- 下单 ----

  function paramsOf(order: VenueOrderIn, account: Account, sz: string, meta: OkxMeta): OkxPlaceParams {
    const perp = meta.product === 'perp'
    const saved = (account.margin ?? []).find((item) => item.instrument === order.instrument)
    // 止盈止损放进同一项 attachAlgoOrds（tp+sl 一起），不带 sz：OKX 把它挂成一对 OCO、按实际成交量保护。
    // 单带 sz 会进「分批止盈」，数量被钉死在原委托量，部分成交后保护单比持仓大（#2332）。
    // 这一项只有一个 attachAlgoClOrdId，台账里止盈、止损两张子单共用它：取止盈那张的客户端号，没有止盈就取止损的（pairClientId）。

    const takeProfit = order.bracket?.takeProfit
    const stopLoss = order.bracket?.stopLoss
    const leader = takeProfit ?? stopLoss
    const algos: OkxAttachAlgo[] = leader
      ? [
          {
            attachAlgoClOrdId: lookup.clientId(leader.id),
            ...(takeProfit
              ? {
                  tpTriggerPx: takeProfit.price,
                  tpOrdPx: '-1' as const,
                  ...(takeProfit.triggerPxType ? { tpTriggerPxType: takeProfit.triggerPxType } : {}),
                }
              : {}),
            ...(stopLoss
              ? {
                  slTriggerPx: stopLoss.stopPrice,
                  slOrdPx: '-1' as const,
                  ...(stopLoss.triggerPxType ? { slTriggerPxType: stopLoss.triggerPxType } : {}),
                }
              : {}),
          },
        ]
      : []
    return {
      instId: meta.instId,
      // 平仓、反手带着那份仓位的保证金模式；别的取账户记着的（台账里的设置，没记过按全仓）；改保证金模式、杠杆本票不做
      tdMode: perp ? (order.marginMode ?? saved?.mode ?? 'cross') : 'cash',
      clOrdId: lookup.clientId(order.id),
      tag: KATANA_ORDER_TAG,
      side: order.side,
      // reduceOnly「Only applicable to MARGIN orders, and FUTURES/SWAP orders in net mode」（www.okx.com/docs-v5/en 的
      // Place order / Place algo order）：双向持仓只带 posSide，现货现金单不带
      ...(order.posSide ? { posSide: order.posSide } : {}),
      ordType: order.type === 'market' ? 'market' : (ORD_TYPE[order.tif ?? 'GTC'] ?? 'limit'),
      sz,
      ...(order.type === 'limit' && order.price !== null ? { px: order.price } : {}),
      ...(perp && order.reduceOnly && !order.posSide ? { reduceOnly: true } : {}),
      ...(!perp && order.type === 'market' ? { tgtCcy: 'base_ccy' as const } : {}),
      ...(algos.length > 0 ? { attachAlgoOrds: algos } : {}),
    }
  }

  /** 单独挂的保护单，两边都有就是 OCO。客户端号用领头单的。 */
  const tpSlParamsOf = (
    order: VenueOrderIn,
    account: Account,
    { takeProfit, stopLoss }: NonNullable<VenueOrderIn['oco']>,
    sz: string,
    meta: OkxMeta,
  ): OkxTpSlParams => {
    const perp = meta.product === 'perp'
    const mode =
      order.marginMode ?? account.margin?.find((item) => item.instrument === order.instrument)?.mode ?? 'cross'
    return {
      instId: meta.instId,
      ...(perp
        ? { tdMode: mode, reduceOnly: true as const }
        : { tdMode: 'cash' as const, tgtCcy: 'base_ccy' as const }),
      algoClOrdId: lookup.clientId(order.id),
      tag: KATANA_ORDER_TAG,
      side: order.side,
      ordType: takeProfit && stopLoss ? 'oco' : 'conditional',
      sz,
      ...(takeProfit
        ? {
            tpTriggerPx: takeProfit.price,
            tpOrdPx: '-1' as const,
            ...(perp ? { tpTriggerPxType: takeProfit.triggerPxType ?? 'last' } : {}),
          }
        : {}),
      ...(stopLoss
        ? {
            slTriggerPx: stopLoss.stopPrice,
            slOrdPx: '-1' as const,
            ...(perp ? { slTriggerPxType: stopLoss.triggerPxType ?? 'last' } : {}),
          }
        : {}),
    }
  }

  /**
   * 现货市价触发的买单：OKX 只认按计价币（USDT）的数量，界面的基础币数量换成金额 sz = 数量 × 触发价（向下取到分，保守；
   * 计价币精度读不到，待实测），带 tgtCcy: 'quote_ccy'；金额要不小于 minSz × 触发价。成交回来按实际成交的基础币数量记台账（orders 频道）。
   */
  const quoteBuyOf = (
    order: Pick<Order, 'type' | 'side' | 'stopPrice' | 'qty'>,
    meta: OkxMeta,
  ): { sz: string } | { tooSmall: Message } | null => {
    if (meta.product !== 'spot' || order.type !== 'stop' || order.side !== 'buy' || order.stopPrice === null)
      return null
    const amount = dec(order.qty).times(dec(order.stopPrice)).decimalPlaces(2, D.ROUND_DOWN)
    const least = dec(String(meta.minSz ?? 0)).times(dec(order.stopPrice))
    if (!amount.gt(0) || amount.lt(least))
      return {
        tooSmall: /*i18n*/ {
          id: 'service.okx.trade.stopBuyTooSmall',
          message: '现货止损买单要按金额下（数量 × 触发价）：{amount} {quote} 低于 OKX 的最小下单额 {least} {quote}',
          values: { amount: canon(amount), least: canon(least), quote: meta.quote },
        },
      }
    return { sz: canon(amount) }
  }

  /**
   * 条件单的参数：止损是触发后市价（orderPx -1），止损限价触发后按限价（#1702）。双向持仓带 posSide，净持仓下的只减仓照普通单。
   * 数量单位（用户模拟盘实测 order-algo，2026-11-08，BTC-USDT：minSz 0.00002、lotSz 0.00000001）：
   *   - 现货 trigger 市价买：只认计价币数量，sz 0.0001 / 0.001 / 0.01 带 tgtCcy base_ccy 全被拒 51020，sz 100 带 quote_ccy 通过（见 quoteBuyOf）；
   *   - 现货 trigger 市价卖：基础币数量，带不带 tgtCcy base_ccy 都通过；
   *   - 触发带限价（orderPx 是价格）：买卖都按基础币数量。
   */
  function algoBase(order: VenueOrderIn, account: Account, sz: string, meta: OkxMeta) {
    const perp = meta.product === 'perp'
    const saved = (account.margin ?? []).find((item) => item.instrument === order.instrument)
    return {
      instId: meta.instId,
      tdMode: perp ? (order.marginMode ?? saved?.mode ?? 'cross') : 'cash',
      algoClOrdId: lookup.clientId(order.id),
      tag: KATANA_ORDER_TAG,
      side: order.side,
      sz,
      ...(order.posSide ? { posSide: order.posSide } : {}),
      ...(perp && order.reduceOnly && !order.posSide ? { reduceOnly: true } : {}),
    } as const
  }

  function algoParamsOf(
    order: VenueOrderIn,
    account: Account,
    sz: string,
    meta: OkxMeta,
  ): OkxAlgoParams | OkxTpSlParams {
    const perp = meta.product === 'perp'
    const market = order.type === 'stop'
    if (isReducingStop(order, meta))
      return {
        ...tpSlParamsOf(order, account, {}, sz, meta),
        slTriggerPx: order.stopPrice ?? '',
        slTriggerPxType: order.triggerPxType ?? 'last',
        slOrdPx: market ? '-1' : (order.price ?? ''),
      }
    const quoteBuy = quoteBuyOf(order, meta)
    return {
      ...algoBase(order, account, sz, meta),
      ordType: 'trigger',
      sz: quoteBuy && 'sz' in quoteBuy ? quoteBuy.sz : sz,
      triggerPx: order.stopPrice ?? '',
      triggerPxType: order.triggerPxType ?? 'last',
      orderPx: market ? '-1' : (order.price ?? ''),
      ...(quoteBuy && 'sz' in quoteBuy ? { tgtCcy: 'quote_ccy' as const } : {}),
      ...(!perp && market && order.side === 'sell' ? { tgtCcy: 'base_ccy' as const } : {}),
    }
  }

  async function send(
    order: VenueOrderIn,
    session: OkxTradeSession,
    params: OkxPlaceParams | OkxAlgoParams | OkxTpSlParams | OkxSliceParams,
  ) {
    const legs = order.bracket ?? order.oco
    const ids = [...new Set([order.id, legs?.takeProfit?.id, legs?.stopLoss?.id])].filter((id) => id !== undefined)
    const outcome = await unanswered.sending<TradeOutcome<OkxAck | OkxAlgoAck>>(order.id, () =>
      'algoClOrdId' in params ? session.rest.submitAlgo(params) : session.rest.submit(params),
    )
    const at = now()
    if (outcome.kind === 'ok' && nativeMethod(order)) {
      const current = lookup.order(order.id)
      if (!current || current.endedAt != null) return
      if (!('algoId' in outcome.data) || !outcome.data.algoId) {
        emit({
          orders: [
            {
              orderId: current.id,
              state: current.state,
              filledQty: current.filledQty,
              avgPrice: current.avgPrice,
              endedAt: null,
              ...(current.slice ? { slice: { ...current.slice, accepted: true } } : {}),
            },
          ],
          unverified: ids,
        })
        return unanswered.lost(order.id)
      }
      return emit({ orders: [parentChange(current, outcome.data.algoId)], settled: ids })
    }
    if (outcome.kind === 'ok') return emit({ settled: ids })
    if (outcome.kind === 'unknown') {
      log(`OKX 下单没有回话（${outcome.message}），${order.id} 标待核实，重连后按 clOrdId 核实`)
      emit({ unverified: [order.id] })
      unanswered.lost(order.id)
      return
    }
    const why = `OKX 拒绝：${outcome.message}（${outcome.code}）${HINTS[outcome.code] ? `。${HINTS[outcome.code]}` : ''}`
    const orders = ids
      .map((id) => lookup.order(id))
      .filter((item): item is Order => item !== undefined)
      .map((item) => rejection(item, why, at))
    emit({ orders, settled: ids })
  }

  // ---- 对账：核实待核实的单 ----

  const unanswered = createUnanswered({
    clock: options.retryClock,
    // 几个账户可能环境不同，取长的
    landsMs: Math.max(OKX_RULES.demo.landsMs, OKX_RULES.live.landsMs),
    pending: () => {
      const all = lookup.unverified()
      const ids = new Set(all.map((order) => order.id))
      const seenGroups = new Set<string>()
      return all.filter((order) => {
        const account = lookup.account(order.accountId)
        if (!account || identityOf(account) === null) return false
        if (!isAlgoChild(order)) return true
        // 入场父单本身也在待核实时由父单统一核实；父单已结束（附属止盈止损）或独立 OCO 组按分组号去重核实
        if (order.parentId && ids.has(order.parentId)) return false
        const groupKey = order.exchangeOrderId!
        if (seenGroups.has(groupKey)) return false
        seenGroups.add(groupKey)
        return true
      })
    },
    async ask(order) {
      const account = lookup.account(order.accountId)
      const checked = account ? usable(account) : null
      if (!account || !checked?.ok) return 'offline'
      const meta = metaOf(account, order.instrument)
      if (meta === 'loading' || meta === null) return 'unknown'
      if (nativeMethod(order)) return reconcileParent(checked.session.rest, order, meta, false)
      // 条件单和括号/OCO 止盈止损在 OKX 里都是算法单，按 algoClOrdId 查（GET /trade/order-algo），不在普通委托里（#1702）
      const found =
        isStandaloneStop(order) || isAlgoChild(order)
          ? await checked.session.rest.algoOrder({
              algoClOrdId: isAlgoChild(order) ? pairClientId(order) : lookup.clientId(order.id),
            })
          : await checked.session.rest.order({ instId: meta.instId, clOrdId: lookup.clientId(order.id) })
      if (found.kind !== 'ok') return 'unknown'
      const booked = lookup.order(order.id) ?? order
      // 算法单有过委托号或成交的，查不到也不结清：结清就会接着改价
      if (found.data === null) return order.slice && reachedOkx(booked) ? 'unknown' : 'missing'
      if ('algoId' in found.data) {
        const { state } = found.data
        const group = groupOf(booked)
        const active = group.filter((item) => item.state === 'working' || item.state === 'partial')
        emit({ orders: active.map((item) => algoState(item, state, now())), settled: group.map((item) => item.id) })
      } else {
        if (order.slice) {
          if (!Object.hasOwn(STATE, found.data.state)) return 'unknown'
          watchPrice(account, order.instrument)
        }
        const settled = groupOf(booked).map((item) => item.id)
        emit({ orders: [realState(booked, found.data, meta)], settled })
      }
      return 'settled'
    },
    undelivered(order) {
      const booked = lookup.order(order.id) ?? order
      const group = groupOf(booked)
      const settled = group.map((item) => item.id)
      if (wasThere(booked)) return emit({ settled })
      log(`OKX 里没有 ${order.id}（clOrdId ${lookup.clientId(order.id)}）：这张单没有送达，已标未送达，不会自动重发`)
      const at = now()
      emit({
        orders: group.map((item) =>
          rejection(item, '未送达：OKX 里没有这张单（发出后没有回话，核实时交易所说没有）', at),
        ),
        settled,
      })
    },
  })
  /** 跟着这张一起有结果的：括号单的子单、一对里的另一张。 */
  const groupOf = (order: Order) => [order, ...(isAlgoChild(order) ? siblingsOf(order) : childrenOf(order))]

  /**
   * 核实出来的条件单状态：等触发（live、pause）与已触发（effective，触发后的那张单的成交与状态走 orders 频道、按 algoClOrdId 认领，这里不重复写）
   * 都保持台账里现在的状态；撤销记撤销；触发后下单失败记被拒（state 取值来自 okx-api 的 AlgoOrderState，含义待核对）。
   */
  function algoState(order: Order, state: string, at: number): VenueOrderChange {
    const ended = state === 'canceled' || state === 'order_failed' || state === 'partially_failed'
    return {
      orderId: order.id,
      state: state === 'canceled' ? 'canceled' : ended ? 'rejected' : order.state,
      filledQty: order.filledQty,
      avgPrice: order.avgPrice,
      endedAt: ended ? at : null,
      ...(ended && state !== 'canceled' ? { comment: `OKX 条件单触发后没有下成单（${state}）` } : {}),
    }
  }

  /** 交易所给的单换成台账里的状态（数量换回基础币）。 */
  function realState(order: Order, raw: OkxOrderRaw, meta: OkxMeta): VenueOrderChange {
    const state = STATE[raw.state] ?? 'canceled'
    const filled = dec(raw.accFillSz || '0').times(meta.product === 'spot' ? dec('1') : dec(String(meta.ctVal)))
    return {
      orderId: order.id,
      state,
      filledQty: canon(filled),
      avgPrice: raw.avgPx ? raw.avgPx : null,
      endedAt: state === 'working' || state === 'partial' ? null : Number(raw.uTime) || now(),
      exchangeOrderId: raw.ordId,
      ...(order.slice && raw.px ? { price: raw.px } : {}),
    }
  }

  /** 撤单以后查它现在怎样。撤单收下了、状态却还没变过来的，隔一会儿再查两次。 */
  async function lookAfter<T>(ask: () => Promise<TradeOutcome<T | null>>, open: (found: T) => boolean, sent: boolean) {
    for (let tries = 1; ; tries += 1) {
      const found = await ask()
      if (!sent || tries === 3 || (found.kind === 'ok' && found.data !== null && !open(found.data))) return found
      await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))
    }
  }

  /**
   * 撤算法单，再去查它现在怎样，以查回来的为准：已经撤了、不存在的把 gone 里的单记撤销；触发了的去撤触发出来的那张普通委托（止损限价触发以后还会挂着）；
   * 还挂着或查不到的报撤单失败，网关据此停下或提醒。同一项正在撤的不重复发。
   */
  const cancellingAlgos = new Set<string>()
  function parentChange(order: Order, algoId: string): VenueOrderChange {
    return {
      orderId: order.id,
      state: order.state,
      filledQty: order.filledQty,
      avgPrice: order.avgPrice,
      endedAt: null,
      exchangeOrderId: algoId,
    }
  }

  // 拆单的 ordIdList 是多张子单，不能按条件单那样取第一张代替父单。
  async function reconcileParent(rest: OkxTradeRest, order: Order, meta: OkxMeta, cancel: boolean): Promise<Answer> {
    const client = lookup.clientId(order.id)
    if (cancellingAlgos.has(client)) return 'unknown'
    if (cancel) cancellingAlgos.add(client)
    try {
      const ref = algoRef(order.exchangeOrderId, client)
      const sent = cancel ? await rest.cancelAlgo({ instId: meta.instId, ...ref }) : null
      const ended = (state: string) => ['canceled', 'order_failed', 'effective'].includes(state)
      const found = await lookAfter(
        () => rest.algoOrder(ref),
        (row) => !ended(row.state),
        sent?.kind === 'ok',
      )
      const current = lookup.order(order.id)
      if (!current || current.endedAt != null) return 'settled'
      if (!cancel && cancellingAlgos.has(client)) return 'unknown'
      const ids = [order.id]
      const uncertain = (live = false, change?: VenueOrderChange): Answer => {
        const why = sent && sent.kind !== 'ok' ? failureText(sent) : '尚未核实算法委托的撤单结果'
        emit({
          orders: change ? [change] : [],
          unverified: ids,
          ...(cancel ? { cancelFailed: [{ orderId: order.id, why, live }] } : {}),
        })
        // 到过 OKX 的，查不到也不算没送达
        return found.kind === 'ok' && found.data === null && !reachedOkx(current) ? 'missing' : 'unknown'
      }
      const row = found.kind === 'ok' ? found.data : null
      if (
        !row?.algoId ||
        row.instId !== meta.instId ||
        (row.algoClOrdId && row.algoClOrdId !== client) ||
        (current.exchangeOrderId && row.algoId !== current.exchangeOrderId)
      )
        return uncertain()
      const open = ['live', 'pause', 'partially_effective'].includes(row.state)
      if (!open && !ended(row.state)) return uncertain()
      const change = parentChange(current, row.algoId)
      // actualSz 是下单量。成交只认 orders 频道和历史子单的 accFillSz，不能据此平账。
      if (open) {
        if (cancel) return uncertain(true, change)
        change.state = dec(change.filledQty).gt(0) ? 'partial' : 'working'
      } else {
        if (row.state === 'effective' && !dec(change.filledQty).eq(current.qty)) return uncertain(false, change)
        change.state = row.state === 'canceled' ? 'canceled' : row.state === 'order_failed' ? 'rejected' : 'filled'
        change.endedAt = now()
      }
      emit({
        orders: [change],
        settled: ids,
        ...(cancel && change.state === 'canceled' ? { cancelConfirmed: ids } : {}),
      })
      return 'settled'
    } finally {
      if (cancel) cancellingAlgos.delete(client)
    }
  }

  async function cancelAlgo(rest: OkxTradeRest, meta: OkxMeta, algoClOrdId: string, gone: () => VenueOrderChange[]) {
    const { instId } = meta
    if (cancellingAlgos.has(algoClOrdId)) return
    cancellingAlgos.add(algoClOrdId)
    try {
      const outcome = await rest.cancelAlgo({ instId, algoClOrdId })
      const isOpen = (found: OkxAlgoRaw) => found.state === 'live' || found.state === 'pause'
      const found = await lookAfter(() => rest.algoOrder({ algoClOrdId }), isOpen, outcome.kind === 'ok')
      const why = outcome.kind === 'ok' ? '撤单收下了，没查到结果' : failureText(outcome)
      if (outcome.kind !== 'ok') log(`OKX 撤条件单没成功（${why}）：${algoClOrdId}`)
      const orders = gone()
      const ids = orders.map((item) => item.orderId)
      const failed = (live: boolean) => ids.map((orderId) => ({ orderId, why, ...(live ? { live } : {}) }))
      if (found.kind !== 'ok')
        return emit(outcome.kind === 'ok' ? { orders, cancelFailed: failed(false) } : { cancelFailed: failed(false) })
      if (found.data?.state === 'canceled' && outcome.kind !== 'rejected') return emit({ orders, cancelConfirmed: ids })
      // 下单还没有结果的，查不到不等于没有：它可能随后才到，等核实的结论
      if (found.data === null && ids.some(unanswered.mayStillLand)) return emit({ cancelFailed: failed(false) })
      if (found.data === null || found.data.state === 'canceled') return emit({ orders, cancelFailed: failed(false) })
      if (isOpen(found.data)) return emit({ cancelFailed: failed(true) })
      const [ordId] = found.data.ordIdList ?? []
      if (!ordId) return
      // 一对里触发的是哪一张：交易所说的那一边；另一张跟着作废
      const side = found.data.actualSide
      const fired = ids.find((id) => (lookup.order(id)?.type === 'limit' ? 'tp' : 'sl') === side) ?? ids[0]
      await cancelPlain(
        rest,
        fired,
        { instId, ordId },
        meta,
        orders.filter((item) => item.orderId !== fired),
      )
    } finally {
      cancellingAlgos.delete(algoClOrdId)
    }
  }

  /**
   * 撤普通委托，再查一次，以查回来的为准：撤单请求到之前它可能已经成交了一部分，这时随它挂的止盈止损还护着成交的那部分，不能跟着记撤销。
   * 一手没成交就撤了的，止盈止损才一起作废。
   */
  async function cancelPlain(
    rest: OkxTradeRest,
    orderId: string,
    ref: { instId: string } & ({ clOrdId: string } | { ordId: string }),
    meta: OkxMeta,
    /** 条件单触发出来的委托：同一对里没触发的那张。这种单撤掉以后不算「没触发过」，不会按原样挂回。 */
    voided?: VenueOrderChange[],
  ) {
    const outcome = await rest.cancel(ref)
    const isOpen = (found: OkxOrderRaw) => ['working', 'partial'].includes(STATE[found.state] ?? 'canceled')
    const found = await lookAfter(() => rest.order(ref), isOpen, outcome.kind === 'ok')
    const why = outcome.kind === 'ok' ? '撤单收下了，没查到结果' : failureText(outcome)
    if (outcome.kind !== 'ok') log(`OKX 撤单没成功（${why}）：${orderId}`)
    const order = lookup.order(orderId)
    if (!order) return
    if (
      order.slice &&
      (found.kind !== 'ok' || !found.data || !Object.hasOwn(STATE, found.data.state) || isOpen(found.data))
    )
      return emit({ unverified: [orderId], cancelFailed: [{ orderId, why }] })
    if (found.kind !== 'ok' || found.data === null) return emit({ cancelFailed: [{ orderId, why }] })
    if (isOpen(found.data)) return emit({ cancelFailed: [{ orderId, why, live: true }] })
    const state = realState(order, found.data, meta)
    const children = childrenOf(order)
    if (!dec(state.filledQty).isZero()) {
      const kids = children.map(({ id, filledQty, avgPrice, ...item }) => ({
        orderId: id,
        state: item.state,
        filledQty,
        avgPrice,
        endedAt: null,
        qty: state.filledQty,
      }))
      return emit({ orders: [state, ...kids, ...(voided ?? [])] })
    }
    const kids = children.map((item) => ({
      orderId: item.id,
      state: 'canceled' as const,
      filledQty: item.filledQty,
      avgPrice: item.avgPrice,
      endedAt: state.endedAt,
      comment: '随入场单撤销',
    }))
    if (voided)
      return emit({
        orders: [state, ...voided],
        cancelFailed: [state, ...voided].map((item) => ({ orderId: item.orderId, why: '触发以后才撤掉的' })),
      })
    emit({
      orders: [state, ...kids],
      ...(outcome.kind === 'rejected' ? { cancelFailed: [{ orderId, why }] } : { cancelConfirmed: [orderId] }),
    })
  }

  let disposed = false
  const live = (order: Order) => order.state === 'working' || order.state === 'partial'
  // 一对止盈止损在 OKX 只有一张算法单。核实期间也占用它，不能让手动与自动改单交叠。
  const amending = new Set<string>()
  const checks = new Map<string, ReturnType<typeof setTimeout>>()
  async function amendAlgo(
    order: Order,
    rest: OkxTradeRest,
    request: Parameters<OkxTradeRest['amendAlgo']>[0],
    patch: Parameters<Venue['amend']>[1],
  ) {
    const key = request.algoClOrdId
    const finish = (why?: string, state = 'live', actual?: string, passing = false) => {
      if (!amending.delete(key)) return
      const current = lookup.order(order.id)
      const orders: VenueOrderChange[] = []
      if (current && live(current)) {
        const change = algoState(current, state, now())
        if (actual !== undefined) {
          change.stopPrice = actual
          if (current.exit)
            change.exit = { ...current.exit, ...(patch.exit?.trailFrom ? { trailFrom: patch.exit.trailFrom } : {}) }
        } else if (why) {
          change.comment = why
          // 限频是一时的，不停规则：下一笔价会再试
          if (patch.automatic === true && current.exit && !passing) change.exit = { ...current.exit, fault: why }
        } else {
          if (patch.stopPrice !== undefined) change.stopPrice = patch.stopPrice
          if (patch.price !== undefined) change.price = patch.price
          if (patch.triggerPxType) change.triggerPxType = patch.triggerPxType
          if (patch.exit) change.exit = patch.exit
          if (patch.qty) change.qty = patch.qty
        }
        orders.push(change)
        if (isAlgoChild(current) && (change.endedAt !== null || (!why && (patch.qty || patch.pairedProfit)))) {
          for (const sibling of siblingsOf(current)) {
            const other = algoState(sibling, state, change.endedAt ?? now())
            if (!why && patch.qty) other.qty = patch.qty
            if (!why && patch.pairedProfit?.id === sibling.id) {
              other.price = patch.pairedProfit.price
              other.triggerPxType = patch.pairedProfit.triggerPxType
            }
            orders.push(other)
          }
        }
      }
      emit({
        orders,
        ...(patch.automatic === true ? { amended: [order.id] } : {}),
        // 没改成也是有了结论：网关那边的在途标记要放开，不然这张单再也改不了
        ...(why || actual !== undefined ? { amendRejected: order.id } : {}),
      })
    }
    const outcome = await rest.amendAlgo(request)
    if (outcome.kind === 'ok') return finish()
    if (outcome.kind === 'rejected')
      return finish(
        `OKX 拒绝改单：${outcome.message}（${outcome.code}）`,
        'live',
        undefined,
        String(outcome.code) === '50011',
      )

    // 无回话不是拒单。只重查，不重发。缺字段时不能把旧的保护状态当成修改成功。
    const check = async () => {
      checks.delete(key)
      if (!amending.has(key)) return
      const current = lookup.order(order.id)
      if (!current || !live(current)) return finish()
      const account = lookup.account(order.accountId)
      const checked = account && usable(account)
      const found = checked?.ok ? await checked.session.rest.algoOrder({ algoClOrdId: key }) : null
      if (!amending.has(key)) return
      const raw = found?.kind === 'ok' ? found.data : null
      if (found?.kind === 'ok' && found.data === null) return finish('OKX 里没有这张算法单，已标未送达', 'order_failed')
      if (
        raw &&
        ['canceled', 'order_failed', 'partially_failed', 'effective', 'partially_effective'].includes(raw.state)
      )
        return finish(`OKX 条件单已经结束或触发（${raw.state}）`, raw.state)
      if (raw && (raw.state === 'live' || raw.state === 'pause')) {
        if (patch.automatic && patch.stopPrice) {
          const actual = parseDec(request.newSlTriggerPx ? raw.slTriggerPx : raw.triggerPx)
          if (actual?.gt(0) && !actual.eq(patch.stopPrice)) return finish(undefined, raw.state, canon(actual))
        }
        const fields = [
          [request.newSlTriggerPx, raw.slTriggerPx],
          [request.newTpTriggerPx, raw.tpTriggerPx],
          [request.newTriggerPx, raw.triggerPx],
          [request.newOrdPx, raw.orderPx],
          // '-1' 是触发后市价，没有委托价可核实
          [request.newSlOrdPx === '-1' ? undefined : request.newSlOrdPx, raw.slOrdPx],
          [request.newSz, raw.sz],
        ] as const
        let missing = false
        for (const [wanted, actual] of fields) {
          if (wanted === undefined) continue
          const value = parseDec(actual)
          if (!value?.gt(0)) missing = true
          else if (!value.eq(wanted)) return finish(`OKX 核实改单未生效：实际值 ${actual}，申请值 ${wanted}`)
        }
        if (patch.triggerPxType) {
          const type = request.newSlTriggerPx ? raw.slTriggerPxType : raw.tpTriggerPxType
          if (!type) missing = true
          else if (type !== patch.triggerPxType) return finish(`OKX 核实触发价类型未生效：${type}`)
        }
        if (!missing) return finish()
      }
      const timer = setTimeout(() => void check(), VERIFY_SOON_MS)
      timer.unref?.()
      checks.set(key, timer)
    }
    await check()
  }

  /**
   * 普通委托改单没有回话：不当成改好，也不重发，查它在 OKX 上的实际价格和数量写回台账，网关才放开这张单（#3563）。
   * 请求可能晚到，还是旧值就隔一会儿再查两次；查不到就接着查，直到有结论。
   */
  async function settleAmend(orderId: string, patch: Parameters<Venue['amend']>[1], why: string): Promise<void> {
    const order = lookup.order(orderId)
    const account = order && lookup.account(order.accountId)
    if (!order || !account || !live(order)) return void amending.delete(orderId)
    const key = lookup.clientId(orderId)
    const checked = usable(account)
    const meta = metaOf(account, order.instrument)
    if (checked.ok && meta !== 'loading' && meta !== null) {
      const qtyOf = (raw: OkxOrderRaw) =>
        canon(dec(raw.sz).times(meta.product === 'spot' ? dec('1') : dec(String(meta.ctVal))))
      const isOpen = (raw: OkxOrderRaw) => ['working', 'partial'].includes(STATE[raw.state] ?? 'canceled')
      const unchanged = (raw: OkxOrderRaw) =>
        isOpen(raw) &&
        ((patch.price !== undefined && !dec(raw.px || '0').eq(patch.price)) ||
          (patch.qty !== undefined && !dec(qtyOf(raw)).eq(patch.qty)))
      const found = await lookAfter(
        () => checked.session.rest.order({ instId: meta.instId, clOrdId: key }),
        unchanged,
        true,
      )
      const current = lookup.order(orderId)
      if (!current || !live(current)) return void amending.delete(orderId)
      if (found.kind === 'ok' && found.data !== null) {
        const raw = found.data
        amending.delete(orderId)
        return emit({
          amendRejected: orderId,
          orders: [
            {
              ...realState(current, raw, meta),
              ...(isOpen(raw) ? { qty: qtyOf(raw), ...(raw.px ? { price: canon(dec(raw.px)) } : {}) } : {}),
              comment: `改单没有回话：${why}，已按 OKX 上的实际委托更新`,
            },
          ],
        })
      }
    }
    clearTimeout(checks.get(key))
    const timer = setTimeout(() => {
      checks.delete(key)
      void settleAmend(orderId, patch, why)
    }, VERIFY_SOON_MS)
    timer.unref?.()
    checks.set(key, timer)
  }

  // 行情按交易所代码推送，网关认品种 ref。只给这个场所订过的品种转发。
  const instruments = new Map<string, string>()
  const priceListeners = new Set<Parameters<NonNullable<Venue['onPrice']>>[0]>()
  /** 账户自己那个环境的价；账户通道没连着就没有价，不拿另一个市场的顶替。 */
  const pricesOf = (account: Account): EnvPrices | null => {
    const identity = identityOf(account)
    const session = identity && options.session(identity)
    return session ? (options.prices?.[session.env] ?? null) : null
  }
  const unlinkPrices = [...new Set(Object.values(options.prices ?? {}))].flatMap((source) => {
    const changed = (instId: string) => {
      const instrument = instruments.get(instId) ?? refFromInstId(instId)
      if (!instrument || !priceListeners.size) return
      const prices = { last: source.quotes.get(instId)?.last ?? null, mark: source.mark.price(instId) }
      for (const listener of priceListeners) listener(instrument, prices, (account) => pricesOf(account) === source)
    }
    return [source.quotes.onPrice(changed), source.mark.onPrice(changed)]
  })
  // 目录没读到、账户没连着时先记下，等通知来了再订
  const awaiting = new Map<string, { account: Account; instrument: string }>()
  function watchPrice(account: Account, instrument: string) {
    const key = `${account.id} ${instrument}`
    const meta = metaOf(account, instrument)
    const prices = pricesOf(account)
    if (meta === 'loading' || (meta && !prices)) {
      awaiting.set(key, { account, instrument })
      return
    }
    awaiting.delete(key)
    if (!meta) return
    instruments.set(meta.instId, instrument)
    prices?.mark.watch(meta.instId)
    prices?.quotes.watch(meta.instId)
  }
  const stopWatching = options.watch(() => {
    for (const { account, instrument } of awaiting.values()) watchPrice(account, instrument)
    unanswered.verify()
  })

  // ---- Venue ----

  return {
    id: OKX_VENUE_ID,
    // 模拟盘账户的来源是 sim（venue-reports 的 sourceOf）；实盘账户来源是 live，没有场所，下单被拒 sourceNoVenue
    source: 'sim',
    tifs: ['GTC', 'IOC', 'FOK', 'post_only'],
    triggerPxTypes: ['last', 'mark', 'index'],
    nativeBracket: true,
    // 净持仓带 reduceOnly，双向持仓的平仓单由 posSide 指明平哪条腿（paramsOf、algoParamsOf）
    reduceOnly: true,
    check: (account) => {
      const result = usable(account)
      return result.ok ? { ok: true } : result
    },
    validate: (order, account, amendment) => {
      const result = usable(account)
      if (!result.ok) return result
      if (amendment && !amendment.quantityChanged) return { ok: true }
      const sized = sizeOf(account, order.instrument, order.qty)
      if (!sized.ok) return sized
      // 市价单没有自己的价，风险要按标记价算：还没收到就拒并说明（已经开始订了，稍后再试），不拿别的价顶
      const marks = pricesOf(account)?.mark
      if (!amendment && order.type === 'market' && marks) {
        marks.watch(sized.meta.instId)
        if (marks.price(sized.meta.instId) === null)
          return no(
            'venue',
            /*i18n*/ {
              id: 'service.okx.trade.noMarkPrice',
              message: '拿不到 {ref} 的标记价，算不出风险：已经开始订阅，稍等一下再下',
              values: { ref: order.instrument },
            },
          )
      }
      return { ok: true }
    },
    lot: (account, instrument) => {
      const meta = metaOf(account, instrument)
      if (meta === 'loading' || meta === null || meta.inverse || meta.lotSz === undefined) return null
      const base = (size: number) =>
        canon(meta.product === 'spot' ? dec(String(size)) : dec(String(size)).times(dec(String(meta.ctVal))))
      return { qtyStep: base(meta.lotSz), minQty: base(meta.minSz ?? meta.lotSz) }
    },
    now: () => now(),
    configure: () => {},
    unsupportedOcoLink: NO_OCO_LINK,
    submit: (order, account): VenueResult => {
      const checked = usable(account)
      if (!checked.ok) return checked
      if (order.link === 'oco' && !order.oco) return no('invalid', NO_OCO_LINK)
      const sized = sizeOf(account, order.instrument, order.qty)
      if (!sized.ok) return sized
      const method = nativeMethod(order)
      if (method) {
        if (order.bracket || order.oco) return no('invalid', NO_STOP_BRACKET)
        const base = algoBase(order, account, sized.sz, sized.meta)
        // OKX v5 Place algo order（2026-12-29）：chase 只适用 SWAP/FUTURES，当前目录只接 SWAP 和 SPOT。
        if (method.kind === 'chase') {
          if (sized.meta.product !== 'perp')
            return no(
              'invalid',
              /*i18n*/ { id: 'service.okx.trade.chaseProduct', message: 'OKX 追单只支持永续和交割合约' },
            )
          const { kind, ...fields } = method
          void send(order, checked.session, { ...fields, ...base, ordType: kind })
        } else {
          const limit = sizeOf(account, order.instrument, method.szLimit)
          if (!limit.ok) return limit
          if (dec(limit.sz).gt(sized.sz))
            return no('invalid', /*i18n*/ { id: 'service.okx.trade.sliceLimit', message: '子单数量不能超过委托总量' })
          const { kind, ...fields } = method
          void send(order, checked.session, { ...fields, ...base, ordType: kind, szLimit: limit.sz } as OkxSliceParams)
        }
        return { ok: true, pending: true }
      }
      const picked = [
        order.oco?.takeProfit?.triggerPxType,
        order.oco?.stopLoss?.triggerPxType,
        order.bracket?.takeProfit?.triggerPxType,
        order.bracket?.stopLoss?.triggerPxType,
        order.triggerPxType,
      ]
      if (sized.meta.product !== 'perp' && picked.some((type) => type && type !== 'last'))
        return no('invalid', SPOT_LAST_ONLY)
      if (order.oco) {
        if (order.posSide || (order.oco.takeProfit ?? order.oco.stopLoss)?.id !== order.id)
          return no('invalid', NO_OCO_LINK)
        void send(order, checked.session, tpSlParamsOf(order, account, order.oco, sized.sz, sized.meta))
        return { ok: true, pending: true }
      }
      if (isStandaloneStop(order)) {
        // 条件单走 order-algo；OKX 的条件单不能再带 attachAlgoOrds
        if (order.bracket) return no('invalid', NO_STOP_BRACKET)
        const quoteBuy = quoteBuyOf(order, sized.meta)
        if (quoteBuy && 'tooSmall' in quoteBuy) return no('invalid', quoteBuy.tooSmall)
        void send(order, checked.session, algoParamsOf(order, account, sized.sz, sized.meta))
        return { ok: true, pending: true }
      }
      const params = paramsOf(order, account, sized.sz, sized.meta)
      // 发出去不等回话：同步返回「已发出」，结果经 onUpdate 回来
      void send(order, checked.session, params)
      return { ok: true, pending: true }
    },
    amending: (orderId) => {
      const order = lookup.order(orderId)
      const key = order && isAlgoChild(order) ? pairClientId(order) : lookup.clientId(orderId)
      return amending.has(key) || cancellingAlgos.has(key)
    },
    amend: (orderId, patch) => {
      const order = lookup.order(orderId)
      const account = order ? lookup.account(order.accountId) : undefined
      if (!order || !account)
        return no('unknown', /*i18n*/ { id: 'service.okx.trade.noOrder', message: '没有这张订单' })
      const checked = usable(account)
      if (!checked.ok) return checked
      if (nativeMethod(order)) return no('invalid', NO_AMEND_SLICE)
      if (amending.has(orderId) || lookup.unverified().some((item) => item.id === orderId)) return no('venue', AMENDING)
      const sized = patch.qty === undefined ? null : sizeOf(account, order.instrument, patch.qty)
      if (sized && !sized.ok) return sized
      const meta = metaOf(account, order.instrument)
      if (meta === 'loading' || meta === null) return no('venue', NO_METAS)
      // 按金额下的单，改数量或触发价都要重算金额（跟首单同一个换算）
      const quoteBuy = isStandaloneStop(order)
        ? quoteBuyOf({ ...order, qty: patch.qty ?? order.qty, stopPrice: patch.stopPrice ?? order.stopPrice }, meta)
        : null
      if (quoteBuy && 'tooSmall' in quoteBuy) return no('invalid', quoteBuy.tooSmall)
      const leg = isAlgoChild(order) ? exitLegOf(order)?.leg : undefined
      if (leg && !order.exchangeOrderId?.endsWith(':oco')) {
        const entry = lookup.order(order.parentId ?? order.exchangeOrderId!.slice(8))
        if (!entry || live(entry))
          return no(
            'invalid',
            /*i18n*/ {
              id: 'service.okx.trade.entryPending',
              message: '入场单还没结束，请通过入场单修改止盈止损',
            },
          )
      }
      if (leg || isStandaloneStop(order)) {
        if (meta.product !== 'perp' && patch.triggerPxType && patch.triggerPxType !== 'last')
          return no('invalid', SPOT_LAST_ONLY)
        const key = leg ? pairClientId(order) : lookup.clientId(order.id)
        if (amending.has(key)) return no('venue', AMENDING)
        const trigger = patch.triggerPxType ?? order.triggerPxType ?? 'last'
        const price = patch.price ?? order.price
        const stopPrice = patch.stopPrice ?? order.stopPrice
        const changePrice =
          patch.price !== undefined || patch.stopPrice !== undefined || !!patch.triggerPxType || !!patch.exit
        const request: Parameters<OkxTradeRest['amendAlgo']>[0] = {
          instId: meta.instId,
          algoClOrdId: key,
          ...(quoteBuy ? { newSz: quoteBuy.sz } : sized ? { newSz: sized.sz } : {}),
        }
        if (changePrice && leg === 'stopLoss' && stopPrice && patch.price === undefined) {
          request.newSlTriggerPx = stopPrice
          request.newSlOrdPx = '-1'
          if (meta.product === 'perp') request.newSlTriggerPxType = trigger
          if (patch.pairedProfit) {
            request.newTpTriggerPx = patch.pairedProfit.price
            request.newTpOrdPx = '-1'
            if (meta.product === 'perp') request.newTpTriggerPxType = patch.pairedProfit.triggerPxType
          }
        } else if (changePrice && leg === 'takeProfit' && price && patch.stopPrice === undefined) {
          request.newTpTriggerPx = price
          request.newTpOrdPx = '-1'
          if (meta.product === 'perp') request.newTpTriggerPxType = trigger
        } else if (!leg && isReducingStop(order, meta)) {
          if (changePrice && stopPrice) {
            request.newSlTriggerPx = stopPrice
            request.newSlOrdPx = order.type === 'stop' ? '-1' : (price ?? '')
            request.newSlTriggerPxType = trigger
          }
        } else if (!leg && !patch.triggerPxType) {
          if ((patch.stopPrice || patch.exit) && stopPrice) request.newTriggerPx = stopPrice
          if (patch.price) request.newOrdPx = patch.price
        } else if (changePrice) return no('invalid', INVALID_AMEND)
        amending.add(key)
        void amendAlgo(order, checked.session.rest, request, patch)
        return { ok: true, pending: true }
      }
      if (patch.stopPrice !== undefined || patch.exit || patch.triggerPxType) return no('invalid', INVALID_AMEND)
      amending.add(orderId)
      void checked.session.rest
        .amend({
          instId: meta.instId,
          clOrdId: lookup.clientId(order.id),
          ...(sized ? { newSz: sized.sz } : {}),
          ...(patch.price === undefined ? {} : { newPx: patch.price }),
        })
        .then((outcome) => {
          if (outcome.kind === 'unknown') return settleAmend(order.id, patch, outcome.message)
          amending.delete(orderId)
          if (outcome.kind === 'ok') return
          const current = lookup.order(order.id)
          if (!current || !live(current)) return
          const comment = `OKX 拒绝改单：${outcome.message}（${outcome.code}）`
          emit({ amendRejected: order.id, orders: [{ ...algoState(current, 'live', now()), comment }] })
        })
      return { ok: true, pending: true }
    },
    amendBracket: (entryId, legs) => {
      const entry = lookup.order(entryId)
      const account = entry ? lookup.account(entry.accountId) : undefined
      if (!entry || !account)
        return no('unknown', /*i18n*/ { id: 'service.okx.trade.noOrder', message: '没有这张订单' })
      // 网关只在入场单还活着时走这里。市价单没有可原样带回的限价，收到终态前也不能假定保护已独立。
      if (nativeMethod(entry)) return no('invalid', NO_AMEND_SLICE)
      if (entry.type === 'market')
        return no(
          'venue',
          /*i18n*/ {
            id: 'service.okx.trade.waitMarketFill',
            message: '市价入场单还没收到最终回报，本次未改动止盈止损。请先核对成交和保护单状态。',
          },
        )
      const checked = usable(account)
      if (!checked.ok) return checked
      const meta = metaOf(account, entry.instrument)
      if (meta === 'loading' || meta === null) return no('venue', NO_METAS)
      const leader = childrenOf(entry)[0] ?? lookup.legsOf(legs.takeProfit?.id ?? legs.stopLoss?.id ?? '')[0]
      if (!leader) return no('invalid', NO_ATTACHED)
      const perp = meta.product === 'perp'
      const tp = legs.takeProfit
      const sl = legs.stopLoss
      if (!perp && [tp?.triggerPxType, sl?.triggerPxType].some((type) => type && type !== 'last'))
        return no('invalid', SPOT_LAST_ONLY)
      const key = pairClientId(leader)
      if (amending.has(key)) return no('venue', AMENDING)
      const attach: OkxAmendAttachAlgo = {
        attachAlgoClOrdId: key,
        ...(tp === undefined
          ? {}
          : tp === null
            ? { newTpTriggerPx: '0' }
            : {
                newTpTriggerPx: tp.price,
                newTpOrdPx: '-1',
                ...(perp ? { newTpTriggerPxType: tp.triggerPxType ?? ('last' as const) } : {}),
              }),
        ...(sl === undefined
          ? {}
          : sl === null
            ? { newSlTriggerPx: '0' }
            : {
                newSlTriggerPx: sl.stopPrice,
                newSlOrdPx: '-1',
                ...(perp ? { newSlTriggerPxType: sl.triggerPxType ?? ('last' as const) } : {}),
              }),
      }
      // 文档写 newSz、newPx 至少给一个：原样带上入场单现在的限价（不改价）。只改 attachAlgoOrds 时能不能不带，待模拟盘核对
      const request = {
        instId: meta.instId,
        clOrdId: lookup.clientId(entry.id),
        ...(entry.price !== null ? { newPx: entry.price } : {}),
        attachAlgoOrds: [attach],
      }
      const removed = [
        ...(tp === null ? childrenOf(entry).filter((item) => exitLegOf(item)?.leg === 'takeProfit') : []),
        ...(sl === null ? childrenOf(entry).filter((item) => exitLegOf(item)?.leg === 'stopLoss') : []),
      ]
      amending.add(key)
      void checked.session.rest.amend(request).then((outcome) => {
        amending.delete(key)
        const at = now()
        const changed = (id: string, patch: Partial<VenueOrderChange>): VenueOrderChange | null => {
          const current = lookup.order(id)
          return current
            ? {
                orderId: id,
                state: current.state,
                filledQty: current.filledQty,
                avgPrice: current.avgPrice,
                endedAt: null,
                ...patch,
              }
            : null
        }
        if (outcome.kind === 'ok') {
          const orders = [
            tp
              ? changed(tp.id, { price: tp.price, ...(perp ? { triggerPxType: tp.triggerPxType ?? 'last' } : {}) })
              : null,
            sl
              ? changed(sl.id, {
                  stopPrice: sl.stopPrice,
                  ...(perp ? { triggerPxType: sl.triggerPxType ?? 'last' } : {}),
                  ...(sl.exit ? { exit: sl.exit } : {}),
                })
              : null,
            ...removed.map((item) => changed(item.id, { state: 'canceled', endedAt: at })),
          ].filter((item): item is VenueOrderChange => item !== null)
          return emit({ orders, bracketSettled: entry.id })
        }
        const why =
          outcome.kind === 'rejected'
            ? `OKX 拒绝改止盈止损：${outcome.message}（${outcome.code}）`
            : `改止盈止损没有回话：${outcome.message}，以 OKX 的实际委托为准`
        log(`${entry.id} ${why}`)
        // 新加的那一边记被拒；原来就有的留着，以交易所为准
        const fresh = [tp?.fresh ? tp.id : null, sl?.fresh ? sl.id : null].filter((id): id is string => id !== null)
        emit({
          orders: fresh.map((id) => rejection(lookup.order(id)!, why, at)),
          ...(outcome.kind === 'rejected' ? { bracketSettled: entry.id } : {}),
        })
      })
      return { ok: true, pending: true }
    },
    cancel: (orderId) => {
      const order = lookup.order(orderId)
      const account = order ? lookup.account(order.accountId) : undefined
      if (!order || !account) return null
      const checked = usable(account)
      if (!checked.ok) return checked
      const meta = metaOf(account, order.instrument)
      if (meta === 'loading' || meta === null) return no('venue', NO_METAS)
      const { rest } = checked.session
      if (nativeMethod(order)) {
        void reconcileParent(rest, order, meta, true)
        return { ok: true, pending: true }
      }
      if (isStandaloneStop(order) && !isAlgoChild(order)) {
        // 单独下的条件单：按我们给的 algoClOrdId 撤（POST /trade/cancel-algos，#1702）；撤成功台账里这张就标撤销
        void cancelAlgo(rest, meta, lookup.clientId(order.id), () => [
          {
            orderId: order.id,
            state: 'canceled',
            filledQty: order.filledQty,
            avgPrice: order.avgPrice,
            endedAt: now(),
            comment: '已撤销',
          },
        ])
        return { ok: true, pending: true }
      }
      if (isAlgoChild(order)) {
        // 随单挂的止盈止损是同一项算法单（OKX 的 OCO，#2332）：撤其中一张就是撤整项，一个请求，两张子单一起撤掉、一起变灰。
        // 对侧已经成交时台账先把这张收掉了，再来撤就是多余的（交易所那边那项触发后自己结束了），不发请求
        if (order.state === 'canceled' || order.state === 'filled' || order.state === 'rejected')
          return { ok: true, pending: true }
        const pair = [order, ...siblingsOf(order)]
        void cancelAlgo(rest, meta, pairClientId(order), () =>
          pair.map((item) => ({
            orderId: item.id,
            state: 'canceled' as const,
            filledQty: item.filledQty,
            avgPrice: item.avgPrice,
            endedAt: now(),
            comment: item.id === order.id ? '已撤销' : '成对撤销',
          })),
        )
        return { ok: true, pending: true }
      }
      // 别的程序下的单没有我们的 clOrdId，按交易所的委托号撤
      const ref =
        order.by === 'external' && order.exchangeOrderId
          ? { ordId: order.exchangeOrderId }
          : { clOrdId: lookup.clientId(order.id) }
      void cancelPlain(rest, order.id, { instId: meta.instId, ...ref }, meta)
      return { ok: true, pending: true }
    },
    watch: watchPrice,
    knows: (orderId) => lookup.order(orderId) !== undefined,
    // 交易所场所不接回放：没有「接回」这回事，台账里的挂单就是交易所的挂单（对账由场所回报写入口做）
    restore: () => ({ ok: true }),
    lastTime: () => null,
    // 到达价的快照（#1992）：最新成交价与买一卖一来自 tickers，标记价来自 mark-price，各带自己的收到时刻；谁也不冒充谁
    quote: (account, instrument) => {
      const meta = metaOf(account, instrument)
      if (meta === 'loading' || meta === null) return null
      instruments.set(meta.instId, instrument)
      watchPrice(account, instrument)
      const prices = pricesOf(account)
      const ticker = prices?.quotes.get(meta.instId) ?? null
      const mark = prices?.mark.price(meta.instId) ?? null
      const markAt = prices?.mark.at(meta.instId) ?? null
      return {
        book: ticker?.bid && ticker.ask ? { bid: ticker.bid, ask: ticker.ask, time: ticker.time } : null,
        last: ticker?.last ? { price: ticker.last, time: ticker.time } : null,
        mark: mark !== null && markAt !== null ? { price: mark, time: markAt } : null,
      }
    },
    lastPrice: (account, instrument) => {
      const meta = metaOf(account, instrument)
      if (meta === 'loading' || meta === null) return null
      watchPrice(account, instrument)
      const prices = pricesOf(account)
      // 止盈止损默认按最新价触发，方向也按它判；标记价只在还没有最新价时顶上
      return prices?.quotes.get(meta.instId)?.last ?? prices?.mark.price(meta.instId) ?? null
    },
    onPrice: (listener) => {
      priceListeners.add(listener)
      return () => void priceListeners.delete(listener)
    },
    verify: () => {
      if (!disposed) unanswered.verify()
    },
    onUpdate: (listener) => {
      listeners.add(listener)
      if (listeners.size === 1)
        queueMicrotask(() => {
          if (!disposed) unanswered.verify()
        })
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      disposed = true
      stopWatching()
      for (const unlink of unlinkPrices) unlink()
      priceListeners.clear()
      amending.clear()
      for (const timer of checks.values()) clearTimeout(timer)
      checks.clear()
      unanswered.dispose()
      listeners.clear()
    },
  }
}
