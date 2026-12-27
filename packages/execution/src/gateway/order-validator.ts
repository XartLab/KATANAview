// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Pure order price, trigger, and full pre-submission validation.
 */
import {
  type Ledger,
  canon,
  dec,
  isMultiple,
  normalize,
  parseDec,
  ZERO,
  type Account,
  type InstrumentSpec,
  type Order,
  type OrderType,
  type TriggerPxType,
  TRIGGER_PX_TYPES,
} from '@katanaview/ledger'
import { checkAshareOrder } from '../ashare-rules.ts'
import { isAuctionTif } from '../paper-orders.ts'
import { reject, TIFS, type GatewayResult, type Tif, type Venue } from '../types.ts'
import {
  MAX_COMMENT,
  DIR_ABOVE,
  DIR_BELOW,
  type GatewayDeps,
  isRecord,
  type Prepared,
  isLiveOrder,
} from './types.ts'

/** Dependency contract for createOrderValidator. */
export interface OrderValidatorDeps {
  readonly deps: GatewayDeps
  readonly ledger: Ledger
  readonly venue: Venue
  readonly accountOf: (id: unknown) => Account | undefined
  readonly ordersOf: (accountId?: string) => Order[]
  readonly venueFor: (account: Account) => Venue | undefined
  readonly ensureSpec: (instrument: string) => InstrumentSpec | null
  readonly netQty: (accountId: string, instrument: string) => string
  readonly guardsOf: (accountId: string, instrument: string) => Order[]
  readonly stopsFreezeBalance: (account: Account, spec: InstrumentSpec) => boolean
  readonly restingOn: (account: Account, instrument: string) => Set<string>
}

/**
 * Pure order price, trigger, and full pre-submission validation.
 */
export function createOrderValidator(ctx: OrderValidatorDeps) {
  const {
    deps,
    ledger,
    venue,
    accountOf,
    ordersOf,
    venueFor,
    ensureSpec,
    netQty,
    guardsOf,
    stopsFreezeBalance,
    restingOn,
  } = ctx

  // ---- 校验 ----

  function priceOf(value: unknown, field: string, spec: InstrumentSpec): string | GatewayResult {
    const price = normalize(value)
    if (price === null || !parseDec(price)!.gt(0))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.badDecimal',
          message: '{field} 要是大于 0 的十进制字符串',
          values: { field },
        },
      )
    if (!isMultiple(parseDec(price)!, parseDec(spec.tickSize)!))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.badTick',
          message: '{field} {price} 不是最小价位 {tickSize} 的整数倍',
          values: { field, price, tickSize: spec.tickSize },
        },
      )
    return price
  }

  /** 止盈止损的触发价类型：不给或 last 是默认（null，不落字段）；场所没有的类型拒。 */
  function triggerOf(target: Venue, value: unknown, field: string): TriggerPxType | null | GatewayResult {
    if (value === undefined || value === null || value === 'last') return null
    if (
      !TRIGGER_PX_TYPES.includes(value as TriggerPxType) ||
      !(target.triggerPxTypes ?? ['last']).includes(value as TriggerPxType)
    )
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.triggerPxType',
          message: '这个账户的场所的 {field} 触发价不能选 {type}',
          values: { field, type: String(value as TriggerPxType) },
        },
      )
    return value as TriggerPxType
  }

  /** 把请求校验成可以下的单；不写任何东西。 */
  /** clearing：平仓单，这个品种挂着的单检查通过以后都会先撤掉，不占额度。 */
  function prepare(request: unknown, clearing = false): Prepared | GatewayResult {
    if (!isRecord(request))
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.orderRequestNotObject', message: '下单请求不是对象' })
    const account = accountOf(request.account)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    if (account.archivedAt !== null)
      return reject(
        'account',
        /*i18n*/ { id: 'execution.account.archived', message: '账户「{name}」已归档', values: { name: account.name } },
      )
    const target = venueFor(account)
    if (!target)
      return reject(
        'venue',
        account.source === 'manual'
          ? /*i18n*/ {
              id: 'execution.venue.manualCannotTrade',
              message: '账户「{name}」是手工账户，只记已经发生的事，不能下单',
              values: { name: account.name },
            }
          : account.source === 'import'
            ? /*i18n*/ {
                id: 'execution.venue.importCannotTrade',
                message: '账户「{name}」是导入账户，只记已经发生的事，不能下单',
                values: { name: account.name },
              }
            : /*i18n*/ {
                id: 'execution.venue.sourceNoVenue',
                message: '{source} 账户还没有接场所',
                values: { source: account.source },
              },
      )
    if (request.venue !== undefined && request.venue !== target.id)
      return reject(
        'venue',
        /*i18n*/ {
          id: 'execution.venue.wrongVenue',
          message: '账户「{name}」（{source}）只能用 {id} 场所，不能用 {venue}',
          values: {
            name: account.name,
            source: account.source,
            id: target.id,
            venue: typeof request.venue === 'string' ? request.venue : '?',
          },
        },
      )
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)

    if (typeof request.instrument !== 'string' || request.instrument.length === 0 || request.instrument.length > 64)
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.noInstrument', message: '缺品种' })
    const spec = ensureSpec(request.instrument)
    if (!spec)
      return reject(
        'unknown',
        /*i18n*/ {
          id: 'execution.unknown.instrument',
          message: '不认得品种 {instrument}',
          values: { instrument: request.instrument },
        },
      )
    // 交易所账户的标记价要先订上才有（风控、市价单的敞口估算用）：问到哪个品种就让场所去订（回放账户有自己的行情，不用）
    if (target.source !== 'replay') target.watch(account, spec.ref)
    if (request.side !== 'buy' && request.side !== 'sell')
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.badSide', message: 'side 是 buy 或 sell' })
    const type = request.type as OrderType
    if (!['market', 'limit', 'stop', 'stop_limit'].includes(type))
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.badType', message: 'type 不合法' })

    const qty = normalize(request.qty)
    if (qty === null || !parseDec(qty)!.gt(0))
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.badQty', message: 'qty 要是大于 0 的十进制字符串' })
    if (!isMultiple(parseDec(qty)!, parseDec(spec.qtyStep)!))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.qtyStep',
          message: 'qty {qty} 不是数量步长 {qtyStep} 的整数倍',
          values: { qty, qtyStep: spec.qtyStep },
        },
      )

    const blank = (value: unknown) => value === undefined || value === null
    let price: string | null = null
    let stopPrice: string | null = null
    if (type === 'limit' || type === 'stop_limit') {
      const checked = priceOf(request.price, 'price', spec)
      if (typeof checked !== 'string') return checked
      price = checked
    } else if (!blank(request.price))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.noLimitPrice', message: '{type} 单没有限价', values: { type } },
      )
    if (type === 'stop' || type === 'stop_limit') {
      const checked = priceOf(request.stopPrice, 'stopPrice', spec)
      if (typeof checked !== 'string') return checked
      stopPrice = checked
    } else if (!blank(request.stopPrice))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.noTriggerPrice', message: '{type} 单没有触发价', values: { type } },
      )

    let takeProfit: string | null = null
    let stopLoss: string | null = null
    let takeProfitTrigger: TriggerPxType | null = null
    let stopLossTrigger: TriggerPxType | null = null
    if (!blank(request.takeProfit) || !blank(request.stopLoss)) {
      const tpType = triggerOf(target, request.takeProfitTrigger, 'takeProfit')
      if (typeof tpType === 'object' && tpType !== null) return tpType
      const slType = triggerOf(target, request.stopLossTrigger, 'stopLoss')
      if (typeof slType === 'object' && slType !== null) return slType
      takeProfitTrigger = blank(request.takeProfit) ? null : (tpType as TriggerPxType | null)
      stopLossTrigger = blank(request.stopLoss) ? null : (slType as TriggerPxType | null)
      if (!blank(request.takeProfit)) {
        const checked = priceOf(request.takeProfit, 'takeProfit', spec)
        if (typeof checked !== 'string') return checked
        takeProfit = checked
      }
      if (!blank(request.stopLoss)) {
        const checked = priceOf(request.stopLoss, 'stopLoss', spec)
        if (typeof checked !== 'string') return checked
        stopLoss = checked
      }
      // 参照价：限价单用限价，止损单用触发价，市价单用最新价（还没有就只检查大于 0）。
      const reference = price ?? stopPrice ?? target.lastPrice(account, request.instrument)
      if (reference !== null) {
        const ref = dec(reference)
        const buy = request.side === 'buy'
        if (takeProfit !== null && (buy ? !dec(takeProfit).gt(ref) : !dec(takeProfit).lt(ref)))
          return reject(
            'invalid',
            /*i18n*/ {
              id: 'execution.invalid.takeProfitSide',
              message: '止盈价要{direction}入场价 {reference}',
              values: { direction: buy ? DIR_ABOVE : DIR_BELOW, reference },
            },
          )
        if (stopLoss !== null && (buy ? !dec(stopLoss).lt(ref) : !dec(stopLoss).gt(ref)))
          return reject(
            'invalid',
            /*i18n*/ {
              id: 'execution.invalid.stopLossSide',
              message: '止损价要{direction}入场价 {reference}',
              values: { direction: buy ? DIR_BELOW : DIR_ABOVE, reference },
            },
          )
      }
    }

    // 有效期（#407 第 7 条）：不给是 GTC；只认账户绑的场所支持的几种；市价单没有有效期（交易所按立即成交处理）
    const tifRaw = request.tif
    if (tifRaw !== undefined && !TIFS.includes(tifRaw as Tif))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.badTif',
          message: 'tif 是 GTC、DAY、IOC、FOK、post_only、at_open（次日开盘）或 at_close（今日收盘）',
        },
      )
    const tif: Tif = (tifRaw as Tif | undefined) ?? 'GTC'
    if (tif !== 'GTC') {
      const supported = target.tifs ?? ['GTC']
      if (!supported.includes(tif))
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.invalid.tifUnsupported',
            message: '账户「{name}」的场所不支持有效期 {tif}，只支持 {supported}',
            values: { name: account.name, tif, supported: supported.join(' / ') },
          },
        )
      // DAY（ATAS #843）允许挂单类订单（limit / stop / stop_limit），仅拒绝市价单；
      // IOC / FOK / post_only 仍仅限限价单（#1757 独立审 B1）；次日开盘、今日收盘（#3044）仅限市价单由场所 validate 判
      if (tif === 'DAY') {
        if (type === 'market')
          return reject(
            'invalid',
            /*i18n*/ {
              id: 'execution.invalid.dayNeedsResting',
              message: '市价单不能选 DAY 有效期',
            },
          )
      } else if (!isAuctionTif(tif) && (type === 'market' || type === 'stop' || type === 'stop_limit'))
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.invalid.tifNeedsLimit',
            message: '{type} 单没有有效期，只有限价单可以选',
            values: { type },
          },
        )
    }
    // 场所自己的数量与价格规则（OKX 永续的张数要是 lotSz 的整数倍）：在写台账、发请求之前拒，并说明
    const own = target.validate?.({ instrument: spec.ref, side: request.side, type, qty, price, tif }, account)
    if (own && !own.ok) return reject(own.code, own.message)
    if (isAuctionTif(tif) && (takeProfit || stopLoss))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.paper.auctionNoBrackets',
          message: '次日开盘单、今日收盘单不带止盈止损：成交以后在持仓上加',
        },
      )
    // 只减仓的单不跟仓位自己的止盈止损抢额度：平掉以后止盈止损才撤，成交时场所按剩下的仓位分
    const exempt = clearing
      ? restingOn(account, spec.ref)
      : request.reduceOnly === true && !stopsFreezeBalance(account, spec)
        ? new Set(guardsOf(account.id, spec.ref).map((order) => order.id))
        : undefined
    // A 股规则（#1697）：收单时段、申报数量、价格（涨跌停与价位）、T+1 可用数量。场所给情形、规则在 ashare-rules.ts
    if (target.ashare) {
      const situation = target.ashare(account, spec.ref, tif, exempt)
      if (!situation.ok) return reject(situation.code, situation.message)
      const verdict = situation.context
        ? checkAshareOrder({ side: request.side, type, qty, price }, situation.context)
        : { ok: true as const }
      if (!verdict.ok)
        return reject(
          verdict.rule === 'ashare.t1' ? 'position' : verdict.rule === 'ashare.session' ? 'venue' : 'invalid',
          verdict.message,
          verdict.rule,
        )
    }

    let ocoGroupId: string | null = null
    if (!blank(request.ocoGroupId)) {
      if (typeof request.ocoGroupId !== 'string' || request.ocoGroupId.trim().length === 0 || request.ocoGroupId.length > 64)
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.invalid.badOcoGroupId',
            message: 'ocoGroupId 要是不超过 64 字的非空字符串',
          },
        )
      ocoGroupId = request.ocoGroupId.trim()
    }
    if (request.closeOnTrigger !== undefined && typeof request.closeOnTrigger !== 'boolean')
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.badCloseOnTrigger',
          message: 'closeOnTrigger 是 true 或 false',
        },
      )
    const closeOnTrigger = request.closeOnTrigger === true
    if (closeOnTrigger && type === 'market')
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.closeOnTriggerNeedsResting',
          message: '触发即平仓（closeOnTrigger）只能用于限价单或条件单，不能用于市价单',
        },
      )

    if (request.comment !== undefined && (typeof request.comment !== 'string' || request.comment.length > MAX_COMMENT))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.commentTooLong',
          message: 'comment 不超过 {MAX_COMMENT} 字',
          values: { MAX_COMMENT },
        },
      )

    // 不能做空的品种（现货、股票）：卖出不能超过持仓扣掉已挂的卖单。
    if (request.side === 'sell' && !spec.allowShort) {
      // 交易所账户的现货：能卖多少看交易所报的该币种可用余额（台账不做现货的期初对账，账户里本来就有的币台账没有，#1702）；
      // 可用余额已经扣掉了挂着的限价卖单（冻结），所以只再扣还没冻结的条件单。合约、回放、没报过余额的账户照旧按台账持仓
      const balance =
        spec.kind === 'spot' && account.external
          ? account.venue?.balances?.items.find((i) => i.ccy === spec.base)
          : undefined
      const reported = account.external && spec.kind === 'spot' && account.venue?.balances
      const held = reported ? dec(balance?.available ?? '0') : dec(netQty(account.id, request.instrument))
      const resting = ordersOf(account.id)
        .filter(
          (order) =>
            isLiveOrder(order) &&
            order.side === 'sell' &&
            order.instrument === request.instrument &&
            !exempt?.has(order.id) &&
            (!reported || order.type === 'stop' || order.type === 'stop_limit'),
        )
        .reduce((sum, order) => sum.plus(dec(order.qty)).minus(dec(order.filledQty)), ZERO)
      if (dec(qty).gt(held.minus(resting)))
        return reject(
          'position',
          /*i18n*/ {
            id: 'execution.position.noShort',
            message: '{instrument} 不能做空：仓位 {held}，已挂卖单 {resting}',
            values: { instrument: request.instrument, held: canon(held), resting: canon(resting) },
          },
        )
    }
    return {
      account,
      venue: target,
      spec,
      tif,
      qty,
      price,
      stopPrice,
      takeProfit,
      stopLoss,
      takeProfitTrigger,
      stopLossTrigger,
      ocoGroupId,
      closeOnTrigger,
      comment: typeof request.comment === 'string' ? request.comment : '',
    }
  }


  return { priceOf, triggerOf, prepare }
}

/** Public contract returned by createOrderValidator. */
export type OrderValidator = ReturnType<typeof createOrderValidator>

