// SPDX-License-Identifier: AGPL-3.0-only
import { type LedgerData } from '../data.ts'
import { normalize, parseDec } from '../num.ts'
import { validAutoStop, PROTECTION_WATCH_MODES, type ExitMark, type ProtectionWatchMode } from '../legs.ts'
import {
  INTENT_BYS,
  TERMINAL_ORDER_STATES,
  TRIGGER_PX_TYPES,
  type Message,
  type IntentBy,
  type Order,
  isSliceRun,
  type OrderState,
  type LiquidationMark,
  type TriggerPxType,
  type OrderType,
} from '../types.ts'
import { MAX_NOTE, MAX_ID, type ActionContext } from './types.ts'
import { isRecord, text, optText, isAdapter } from './helpers.ts'

export function exitOf(value: unknown): ExitMark | undefined {
  const mark = value as ExitMark | null
  if (!((mark?.leg === 'takeProfit' || mark?.leg === 'stopLoss') && typeof mark.protection === 'boolean')) {
    return undefined
  }
  if (mark.watchMode !== undefined && !PROTECTION_WATCH_MODES.includes(mark.watchMode as ProtectionWatchMode)) {
    return undefined
  }
  if (mark.auto !== undefined && (mark.leg !== 'stopLoss' || !validAutoStop(mark.auto))) return undefined
  const origin = mark.trailFrom
  if (origin !== undefined && (!parseDec(origin?.price)?.gt(0) || !parseDec(origin?.stop)?.gt(0))) return undefined
  return {
    ...(origin ? { trailFrom: { price: origin.price, stop: origin.stop } } : {}),
    ...(mark.watching === true ? { watching: true } : {}),
    ...(typeof mark.fault === 'string' ? { fault: mark.fault } : {}),
    leg: mark.leg,
    protection: mark.protection,
    ...(mark.watchMode ? { watchMode: mark.watchMode } : {}),
    ...(mark.auto ? { auto: mark.auto } : {}),
    ...(mark.breakevenDone === true ? { breakevenDone: true } : {}),
  }
}

/** 不是强平单的标记是 undefined。 */
function liquidationOf(value: unknown): LiquidationMark | undefined {
  if (!isRecord(value) || (value.source !== 'mark' && value.source !== 'last')) return undefined
  const mark = normalize(value.mark)
  const shortfall = value.shortfall === undefined ? null : (normalize(value.shortfall) ?? undefined)
  if (mark === null || shortfall === undefined) return undefined
  return {
    mark,
    source: value.source,
    ...(value.partial === true ? { partial: true as const } : {}),
    ...(value.gap === true ? { gap: true as const } : {}),
    ...(shortfall === null ? {} : { shortfall }),
  }
}

/** 不是委托号的列表就是 null。 */
export function freedOf(value: unknown): NonNullable<Order['freed']> | null {
  if (!Array.isArray(value)) return null
  const items = (value as ({ id?: unknown; gone?: unknown } | null)[]).map((item) => {
    const id = text(item?.id, MAX_ID)
    return id === null ? null : { id, ...(item?.gone === true ? { gone: true as const } : {}) }
  })
  return items.every((item) => item !== null) ? items : null
}

export function parseOrder(
  input: unknown,
  where: Message,
  data: LedgerData,
  ctx: ActionContext,
): Omit<Order, 'id' | 'accountId' | 'batchId' | 'origin' | 'rev' | 'deletedAt'> | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  const instrument = text(input.instrument, MAX_ID)
  if (!instrument || !data.instruments.has(instrument))
    return /*i18n*/ {
      id: 'ledger.order.unknownSpec',
      message: '{where}：台账里没有这个品种的规格，先 instrument.upsert',
      values: { where },
    }
  if (input.side !== 'buy' && input.side !== 'sell')
    return /*i18n*/ { id: 'ledger.parse.badSide', message: '{where}：side 是 buy 或 sell', values: { where } }
  if (!['market', 'limit', 'stop', 'stop_limit'].includes(input.type as string))
    return /*i18n*/ { id: 'ledger.order.badType', message: '{where}：type 不合法', values: { where } }
  if (
    (input.slice !== undefined && !isSliceRun(input.slice)) ||
    !['working', 'partial', 'filled', 'canceled', 'rejected', 'expired'].includes(input.state as string)
  )
    return /*i18n*/ { id: 'ledger.order.badState', message: '{where}：state 不合法', values: { where } }
  const state = input.state as OrderState
  if (!TERMINAL_ORDER_STATES.includes(state) && !isAdapter(ctx.origin))
    return /*i18n*/ {
      id: 'ledger.order.workingByAdapter',
      message: '{where}：挂单（working、partial）只由适配器写，台账只记已经发生的事',
      values: { where },
    }
  const qty = normalize(input.qty)
  if (qty === null || !parseDec(qty)?.gt(0))
    return /*i18n*/ { id: 'ledger.order.badQty', message: '{where}：qty 要大于 0', values: { where } }
  const optional = (value: unknown): string | null | undefined =>
    value === undefined || value === null ? null : (normalize(value) ?? undefined)
  const price = optional(input.price)
  const stopPrice = optional(input.stopPrice)
  const avgPrice = optional(input.avgPrice)
  const filledQty = input.filledQty === undefined ? '0' : normalize(input.filledQty)
  if (price === undefined || stopPrice === undefined || avgPrice === undefined || filledQty === null)
    return /*i18n*/ {
      id: 'ledger.order.badPrices',
      message: '{where}：price、stopPrice、avgPrice、filledQty 是十进制字符串',
      values: { where },
    }
  if (typeof input.createdAt !== 'number' || !Number.isSafeInteger(input.createdAt))
    return /*i18n*/ { id: 'ledger.order.badCreatedAt', message: '{where}：createdAt 是 UTC 毫秒', values: { where } }
  const endedAt = typeof input.endedAt === 'number' ? input.endedAt : null
  const comment = optText(input.comment, MAX_NOTE)
  const tif = optText(input.tif, 16)
  const exchangeOrderId = optText(input.exchangeOrderId, MAX_ID)
  const algoId = optText(input.algoId, MAX_ID)
  if (comment === undefined || tif === undefined || exchangeOrderId === undefined || algoId === undefined)
    return /*i18n*/ {
      id: 'ledger.order.badTextFields',
      message: '{where}：comment、tif、exchangeOrderId、algoId 要是字符串',
      values: { where },
    }
  const by = input.by === undefined || input.by === null ? null : (input.by as IntentBy)
  if (by !== null && !INTENT_BYS.includes(by))
    return /*i18n*/ {
      id: 'ledger.order.badBy',
      message: '{where}：by 是 {list}',
      values: { where, list: INTENT_BYS.join(', ') },
    }
  const intentId = input.intentId === undefined || input.intentId === null ? null : text(input.intentId, MAX_ID)
  const clientId = input.clientId === undefined || input.clientId === null ? null : text(input.clientId, MAX_ID)
  if (intentId === null && input.intentId !== undefined && input.intentId !== null)
    return /*i18n*/ {
      id: 'ledger.order.badIntentId',
      message: '{where}：intentId 要是不超过 {MAX_ID} 字的字符串',
      values: { where, MAX_ID },
    }
  if (clientId === null && input.clientId !== undefined && input.clientId !== null)
    return /*i18n*/ {
      id: 'ledger.order.badClientId',
      message: '{where}：clientId 要是不超过 {MAX_ID} 字的字符串',
      values: { where, MAX_ID },
    }
  const parentId = input.parentId === undefined || input.parentId === null ? null : text(input.parentId, MAX_ID)
  if (parentId === null && input.parentId !== undefined && input.parentId !== null)
    return /*i18n*/ {
      id: 'ledger.order.badParentId',
      message: '{where}：parentId 要是不超过 {MAX_ID} 字的字符串',
      values: { where, MAX_ID },
    }
  const triggerPxType =
    input.triggerPxType === undefined || input.triggerPxType === null ? null : (input.triggerPxType as TriggerPxType)
  if (triggerPxType !== null && !TRIGGER_PX_TYPES.includes(triggerPxType))
    return /*i18n*/ {
      id: 'ledger.order.badTriggerPxType',
      message: '{where}：triggerPxType 是 {list}',
      values: { where, list: TRIGGER_PX_TYPES.join(', ') },
    }
  if (input.reduceOnly !== undefined && typeof input.reduceOnly !== 'boolean')
    return /*i18n*/ {
      id: 'ledger.order.badReduceOnly',
      message: '{where}：reduceOnly 是 true 或 false',
      values: { where },
    }
  const exit = input.exit === undefined ? null : exitOf(input.exit)
  if (exit === undefined)
    return /*i18n*/ {
      id: 'ledger.order.badExit',
      message: '{where}：exit 要写明是止盈还是止损、是不是保护单',
      values: { where },
    }
  const liquidation = input.liquidation === undefined ? null : liquidationOf(input.liquidation)
  if (liquidation === undefined)
    return /*i18n*/ {
      id: 'ledger.order.badLiquidation',
      message: '{where}：liquidation 要写明触发价和它是标记价还是最新价',
      values: { where },
    }
  const ocoGroupId = input.ocoGroupId === undefined || input.ocoGroupId === null ? null : text(input.ocoGroupId, MAX_ID)
  if (ocoGroupId === null && input.ocoGroupId !== undefined && input.ocoGroupId !== null)
    return /*i18n*/ {
      id: 'ledger.order.badOcoGroupId',
      message: '{where}：ocoGroupId 要是不超过 {MAX_ID} 字的字符串',
      values: { where, MAX_ID },
    }
  if (input.closeOnTrigger !== undefined && typeof input.closeOnTrigger !== 'boolean')
    return /*i18n*/ {
      id: 'ledger.order.badCloseOnTrigger',
      message: '{where}：closeOnTrigger 是 true 或 false',
      values: { where },
    }
  const freed = input.freed === undefined ? [] : freedOf(input.freed)
  if (freed === null)
    return /*i18n*/ {
      id: 'ledger.order.badFreed',
      message: '{where}：freed 是委托号的列表',
      values: { where },
    }
  if (intentId !== null && !data.intents.has(intentId))
    return /*i18n*/ {
      id: 'ledger.order.unknownIntent',
      message: '{where}：没有这条意图（{intentId}），先 intent.add',
      values: { where, intentId },
    }
  return {
    ...(isSliceRun(input.slice) ? { slice: input.slice } : {}),
    ...(by !== null ? { by } : {}),
    ...(intentId !== null ? { intentId } : {}),
    ...(clientId !== null ? { clientId } : {}),
    ...(algoId ? { algoId } : {}),
    ...(parentId !== null ? { parentId } : {}),
    ...(triggerPxType !== null && triggerPxType !== 'last' ? { triggerPxType } : {}),
    ...(input.reduceOnly === true ? { reduceOnly: true as const } : {}),
    ...(input.marginDeferred ? { marginDeferred: true as const } : {}),
    ...(exit ? { exit } : {}),
    ...(liquidation ? { liquidation } : {}),
    ...(ocoGroupId !== null ? { ocoGroupId } : {}),
    ...(input.closeOnTrigger === true ? { closeOnTrigger: true as const } : {}),
    ...(freed.length > 0 ? { freed } : {}),
    instrument,
    side: input.side,
    type: input.type as OrderType,
    tif,
    qty,
    price,
    stopPrice,
    state,
    filledQty,
    avgPrice,
    createdAt: input.createdAt,
    endedAt,
    exchangeOrderId,
    comment: comment ?? '',
  }
}
