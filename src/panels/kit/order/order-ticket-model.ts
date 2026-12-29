// SPDX-License-Identifier: AGPL-3.0-only
import { textOf, type Text } from '../../../i18n/text'
import { msg, t } from '@lingui/core/macro'
import type { OrderRequest, Tif } from '../../../execution/client'
import { formatQty, parseDec, type Dec, type OrderType, type Side, type TriggerPxType } from '@katanaview/ledger'

// 下单面板的纯函数（#253）：表单 → 下单请求。字段和订单类型照 TradingView 的下单面板（Order Ticket，2026-10-11 读自帮助中心
// support/solutions/43000691889：市价、限价、止损、止损限价，数量默认 1，外汇 1000；止盈止损可以跟着入场单一起设）。
// 这里只把空格子变成「没有」、给必填项写人话的提示；价格是不是最小价位的整数倍、止盈止损在不在对的一边，由 Gateway 校验（唯一的校验处）。

export const ORDER_TYPES: readonly (readonly [OrderType, Text])[] = [
  ['market', msg`市价`],
  ['limit', msg`限价`],
  ['stop', msg`止损`],
  ['stop_limit', msg`止损限价`],
]
/**
 * 面板上的三个类型页签：限价、市价、计划委托（照 OKX 网页下单区的顺序与叫法，用户 2026-12-18；早先照 TradingView 是市价 / 限价 / 条件）。
 * 计划委托 = 触发价到了再下单：委托价勾「市价」是止损单（stop），填价是止损限价单（stop_limit）。
 * OKX 的追踪委托、冰山、时间加权网关没有，不给页签。
 */
export type EntryTab = 'market' | 'limit' | 'conditional'
export const ENTRY_TABS: readonly (readonly [EntryTab, Text])[] = [
  ['limit', msg`限价`],
  ['market', msg`市价`],
  ['conditional', msg`计划委托`],
]
export const tabOf = (type: OrderType): EntryTab => (type === 'market' || type === 'limit' ? type : 'conditional')
export const isOrderType = (value: unknown): value is OrderType => ORDER_TYPES.some(([id]) => id === value)
export const typeName = (type: OrderType): string => textOf(ORDER_TYPES.find(([id]) => id === type)?.[1] ?? type)

export type TicketDraft = {
  side: Side
  type: OrderType
  qty: string
  price: string
  stopPrice: string
  takeProfit: string
  stopLoss: string
  autoStop?: import('@katanaview/ledger').AutoStop
  /** 止盈、止损的触发价看哪种价；不给是最新价（请求里不带）。 */
  takeProfitTrigger?: TriggerPxType
  stopLossTrigger?: TriggerPxType
  /** 有效期；不给是 GTC。限价支持全部场所 TIF；计划委托在支持 DAY 的场所可带 DAY（ATAS #843）。 */
  tif?: Tif
  /** 可选 OCO 联动组编号（ATAS #843）：同组任一订单成交后自动撤销其余未成交挂单。 */
  ocoGroupId?: string | null
  /** 触发平仓标记（ATAS #843）：成交时自动撤销同账户同品种的其余竞争挂单。 */
  closeOnTrigger?: boolean
}

export const needsPrice = (type: OrderType): boolean => type === 'limit' || type === 'stop_limit'
export const needsStop = (type: OrderType): boolean => type === 'stop' || type === 'stop_limit'
/** 这种单有有效期可选（#1046）：限价单支持全部 TIF；市价单无有效期。 */
export const hasTif = (type: OrderType): boolean => type === 'limit'
/** 检查当前订单类型是否允许携带指定 TIF（条件单额外允许当日有效 DAY，其余 TIF 仅限价单携带）。 */
export const allowsTif = (type: OrderType, tif: Tif): boolean => hasTif(type) || (tif === 'DAY' && type !== 'market')

/** 能不能随入场单带止盈止损：条件单（止损、止损限价）不带，照 TradingView（用户 2026-10-18 定，#387）。 */
export const exitsAllowed = (type: OrderType) => type === 'market' || type === 'limit'

const blank = (text: string) => text.trim() === ''

/** 表单 → 请求；缺必填项返回提示。 */
export function ticketRequest(account: string, instrument: string, draft: TicketDraft): OrderRequest | string {
  if (blank(draft.qty)) return t`填数量`
  if (needsPrice(draft.type) && blank(draft.price)) return t`填限价`
  if (needsStop(draft.type) && blank(draft.stopPrice)) return t`填触发价`
  return {
    account,
    instrument,
    side: draft.side,
    type: draft.type,
    qty: draft.qty.trim(),
    ...(needsPrice(draft.type) ? { price: draft.price.trim() } : {}),
    ...(needsStop(draft.type) ? { stopPrice: draft.stopPrice.trim() } : {}),
    ...(blank(draft.takeProfit) || !exitsAllowed(draft.type) ? {} : { takeProfit: draft.takeProfit.trim() }),
    ...(blank(draft.stopLoss) || !exitsAllowed(draft.type) ? {} : { stopLoss: draft.stopLoss.trim() }),
    ...(draft.autoStop && exitsAllowed(draft.type) ? { autoStop: draft.autoStop } : {}),
    ...(blank(draft.takeProfit) ||
    !exitsAllowed(draft.type) ||
    !draft.takeProfitTrigger ||
    draft.takeProfitTrigger === 'last'
      ? {}
      : { takeProfitTrigger: draft.takeProfitTrigger }),
    ...(blank(draft.stopLoss) || !exitsAllowed(draft.type) || !draft.stopLossTrigger || draft.stopLossTrigger === 'last'
      ? {}
      : { stopLossTrigger: draft.stopLossTrigger }),
    ...(draft.tif === undefined || draft.tif === 'GTC' || !allowsTif(draft.type, draft.tif) ? {} : { tif: draft.tif }),
    ...(draft.ocoGroupId !== undefined && draft.ocoGroupId !== null && draft.ocoGroupId.trim() !== ''
      ? { ocoGroupId: draft.ocoGroupId.trim() }
      : {}),
    ...(draft.closeOnTrigger === true && draft.type !== 'market' ? { closeOnTrigger: true } : {}),
  }
}

/** 一句话描述一张请求（提交后的回显）：「买 1 · 限价 @60000」；止损、止损限价在下单面板上叫计划委托，回显也叫它。 */
export function describeRequest(request: OrderRequest): string {
  const side = request.side === 'buy' ? t`买` : t`卖`
  const price =
    request.type === 'limit'
      ? t` @${String(request.price)}`
      : request.type === 'stop'
        ? t` 触发 ${String(request.stopPrice)}`
        : request.type === 'stop_limit'
          ? t` 触发 ${String(request.stopPrice)} 限价 ${String(request.price)}`
          : ''
  const bracket = [
    request.takeProfit ? t`止盈 ${request.takeProfit}` : '',
    request.stopLoss ? t`止损 ${request.stopLoss}` : '',
  ]
    .filter(Boolean)
    .join(t`，`)
  // 次日开盘、今日收盘（#3044）：市价单，按集合竞价价成交
  const name =
    request.tif === 'at_open'
      ? t`次日开盘`
      : request.tif === 'at_close'
        ? t`今日收盘`
        : request.type === 'stop' || request.type === 'stop_limit'
          ? t`计划委托`
          : typeName(request.type)
  // 数量带千分位（同表里的写法，#3044 评审：「买 12800」与别处的 12,800 不一致）
  const qty = formatQty(request.qty, null)
  return t`${side} ${qty} · ${name}${price}${bracket ? t`（${bracket}）` : ''}`
}

/** 这张单按什么价估：限价单与止损限价单用限价，止损单用触发价，市价单用最新价。 */
export function entryOf(type: OrderType, draft: Pick<TicketDraft, 'price' | 'stopPrice'>, last: string | null) {
  const text = type === 'market' ? last : type === 'stop' ? draft.stopPrice : draft.price
  return text === null ? null : parseDec(text.trim())
}

/**
 * 计划（J06「面板算出风险 R」）：按入场价估，止盈到了赚多少、止损到了亏多少、盈亏比几 R。
 * 金额 = 价差 × 数量 × 合约面值；止盈止损在错的一边时金额是负的（照样显示，Gateway 下单时会拒）。
 * R = 止盈金额 ÷ 止损金额，只在两边都在对的一边时算（风险不是正数就没有 R）。缺价是 null，不猜。
 */
export type TicketPlan = { reward: Dec | null; risk: Dec | null; r: Dec | null }

export function planOf(input: {
  side: Side
  entry: Dec | null
  qty: string
  contractSize: string
  takeProfit: string | null
  stopLoss: string | null
}): TicketPlan {
  const qty = parseDec(input.qty.trim())
  const size = parseDec(input.contractSize) ?? parseDec('1')!
  const sign = input.side === 'buy' ? 1 : -1
  const leg = (price: string | null, toward: 1 | -1) => {
    const target = price === null ? null : parseDec(price.trim())
    if (!target || !input.entry || !qty) return null
    return target
      .minus(input.entry)
      .times(qty)
      .times(size)
      .times(sign * toward)
  }
  const reward = leg(input.takeProfit, 1)
  const risk = leg(input.stopLoss, -1)
  const r = reward && risk && risk.gt(0) && reward.gt(0) ? reward.div(risk) : null
  return { reward, risk, r }
}

/** 手续费估算：成交额 × 按比例的佣金 + 数量 × 每单位的固定额（回放账户开户时设的两项，同 Gateway 的回放撮合）。 */
export function feeOf(notional: Dec, qty: Dec, rate: string, perUnit: string): Dec {
  return notional.times(parseDec(rate) ?? 0).plus(qty.times(parseDec(perUnit) ?? 0))
}
