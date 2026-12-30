// SPDX-License-Identifier: AGPL-3.0-only
import { type LedgerData } from '../data.ts'
import { isMessage } from '../message.ts'
import { normalize, parseDec } from '../num.ts'
import { at } from '../at.ts'
import {
  isConditionalOrder,
  TERMINAL_ORDER_STATES,
  TRIGGER_PX_TYPES,
  type Cashflow,
  type Changes,
  type Order,
  isSliceRun,
  type OrderEvent,
  type OrderState,
  type TriggerPxType,
  type Trade,
} from '../types.ts'
import { MAX_ROWS, MAX_NOTE, MAX_ID, type LedgerResult, type ActionContext } from './types.ts'
import {
  pendingPrefix,
  fail,
  done,
  isTime,
  isRecord,
  text,
  optText,
  isAdapter,
  writeDenied,
  emptyBatchIds,
  newBatch,
  dead,
} from './helpers.ts'
import { exitOf, freedOf, parseOrder } from './order-parse.ts'
import { parseCashflow } from './cashflows.ts'

/** 新挂、改条件和终态都不沿用旧触发。场所重复回报相同数量时保留触发。 */
function resetTrigger(
  next: Pick<
    Order,
    'type' | 'exit' | 'state' | 'qty' | 'price' | 'stopPrice' | 'triggerPxType' | 'triggered' | 'triggeredDay'
  >,
  previous?: Order,
) {
  if (!isConditionalOrder(next) && previous?.triggered === undefined) return
  if (
    !previous ||
    TERMINAL_ORDER_STATES.includes(next.state) ||
    next.qty !== previous.qty ||
    next.price !== previous.price ||
    next.stopPrice !== previous.stopPrice ||
    next.triggerPxType !== previous.triggerPxType
  )
    next.triggered = false
  if (!next.triggered) delete next.triggeredDay
}

export function addSimple<K extends 'orders' | 'cashflows'>(
  data: LedgerData,
  kind: K,
  accountId: string,
  list: unknown,
  ctx: ActionContext,
  actionType: string,
): { changes: Changes; result: LedgerResult } {
  const account = data.accounts.get(accountId)
  if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
  const denied = writeDenied(account, ctx.origin)
  if (denied) return fail(denied)
  if (!Array.isArray(list) || list.length === 0)
    return fail(/*i18n*/ { id: 'ledger.fail.noRecords', message: '没有记录' })
  if (list.length > MAX_ROWS)
    return fail(/*i18n*/ { id: 'ledger.cashflow.tooMany', message: '一次最多 {MAX_ROWS} 条', values: { MAX_ROWS } })
  const batch = `b-${ctx.newId()}`
  const records: (Order | Cashflow)[] = []
  for (let index = 0; index < list.length; index += 1) {
    const where = /*i18n*/ { id: 'ledger.where.recordNo', message: '第 {n} 条', values: { n: index + 1 } }
    const base = { accountId, batchId: batch, origin: ctx.origin, rev: 0, deletedAt: null }
    if (kind === 'orders') {
      const parsed = parseOrder(list[index], where, data, ctx)
      if (isMessage(parsed)) return fail(parsed)
      resetTrigger(parsed)
      // 适配器写的挂单从「发出」记起（#1992）；补录与导入的已结束的单没有过程可记。
      const events: OrderEvent[] = TERMINAL_ORDER_STATES.includes(parsed.state)
        ? []
        : [{ time: parsed.createdAt, kind: 'sent', note: '' }]
      records.push({ ...parsed, ...(events.length > 0 ? { events } : {}), ...base, id: `o-${ctx.newId()}` })
    } else {
      const parsed = parseCashflow(list[index], where, data, ctx.now)
      if (isMessage(parsed)) return fail(parsed)
      records.push({ ...parsed, ...base, id: `c-${ctx.newId()}` })
    }
  }
  const ids = emptyBatchIds()
  ids[kind].push(...records.map((record) => record.id))
  const batchRecord = newBatch(ctx, actionType, accountId, ids, records.length, 0, null)
  batchRecord.id = batch
  return done({ [kind]: records, batches: [batchRecord] } as Changes, {
    batchId: batch,
    ids: records.map((record) => record.id),
    ...(records.length === 1 ? { id: at(records, 0).id } : {}),
    added: records.length,
    message: /*i18n*/ {
      id: 'ledger.cashflow.added',
      message: '{pending}新增 {length} 条',
      values: { pending: pendingPrefix(batchRecord.state === 'pending'), length: records.length },
    },
  })
}

export function updateOrders(
  data: LedgerData,
  updates: unknown,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (!isAdapter(ctx.origin))
    return fail(
      /*i18n*/ { id: 'ledger.order.updateByAdapter', message: '改订单只由适配器做（挂单的状态是场所的状态）' },
    )
  if (!Array.isArray(updates) || updates.length === 0 || updates.length > MAX_ROWS)
    return fail(/*i18n*/ { id: 'ledger.order.noneToUpdate', message: '没有指定要改的订单' })
  const out: Order[] = []
  const touched = new Map<string, Order>()
  for (const entry of updates as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !isRecord(entry.patch))
      return fail(/*i18n*/ { id: 'ledger.update.needsIdAndPatch', message: '更新要有 id 与 patch' })
    const order = touched.get(entry.id) ?? data.orders.get(entry.id)
    if (!order)
      return fail(/*i18n*/ { id: 'ledger.order.notFound', message: '没有这张订单：{id}', values: { id: entry.id } })
    const account = data.accounts.get(order.accountId)
    if (!account) return fail(/*i18n*/ { id: 'ledger.order.accountMissing', message: '订单所属的账户不存在' })
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    // 现货平仓单结束以后才处理当时撤掉的止盈止损：只许记这两项
    const aftermath = Object.keys(entry.patch).every((key) => key === 'freed' || key === 'lostStop')
    // OKX 算法频道的撤销可能先于普通频道的最后一笔成交。只补累计值，不重新开单。
    const lateFill =
      order.slice &&
      account.external?.provider === 'okx' &&
      Object.keys(entry.patch).every((k) => ['slice', 'avgPrice', 'filledQty', 'state'].includes(k)) &&
      (entry.patch.state === undefined || entry.patch.state === order.state) &&
      (entry.patch.filledQty === undefined ||
        (typeof entry.patch.filledQty === 'string' && parseDec(entry.patch.filledQty)?.gte(order.filledQty)))
    // 交易所的子单可能先结束，父单号后到：只许补一次归属。
    const lateParent = order.algoId && !order.parentId && Object.keys(entry.patch).join() === 'parentId'
    if (TERMINAL_ORDER_STATES.includes(order.state) && !aftermath && !lateFill && !lateParent)
      return fail(
        /*i18n*/ {
          id: 'ledger.order.alreadyEnded',
          message: '订单 {id} 已结束（{state}），不能再改',
          values: { id: order.id, state: order.state },
        },
      )
    const patch = entry.patch
    const next: Order = { ...order }
    if (patch.slice !== undefined) {
      if (!order.slice || !isSliceRun(patch.slice))
        return fail(/*i18n*/ { id: 'ledger.slice.invalid', message: '拆单状态无效' })
      next.slice = patch.slice
    }
    if (patch.state !== undefined) {
      if (!['working', 'partial', 'filled', 'canceled', 'rejected', 'expired'].includes(patch.state as string))
        return fail(/*i18n*/ { id: 'ledger.update.badState', message: 'state 不合法' })
      next.state = patch.state as OrderState
    }
    for (const field of ['qty', 'filledQty'] as const) {
      if (patch[field] === undefined) continue
      const value = normalize(patch[field])
      if (value === null || parseDec(value)!.lt(0) || (field === 'qty' && !parseDec(value)!.gt(0)))
        return fail(
          /*i18n*/ {
            id: 'ledger.update.badDecimalQty',
            message: '{field} 是十进制字符串（qty 大于 0）',
            values: { field },
          },
        )
      next[field] = value
    }
    for (const field of ['price', 'stopPrice', 'avgPrice'] as const) {
      if (patch[field] === undefined) continue
      const value = patch[field] === null ? null : normalize(patch[field])
      if (patch[field] !== null && value === null)
        return fail(
          /*i18n*/ {
            id: 'ledger.update.badDecimalOrNull',
            message: '{field} 是十进制字符串或 null',
            values: { field },
          },
        )
      next[field] = value
    }
    if (patch.exit !== undefined) {
      const exit = exitOf(patch.exit)
      if (!exit || exit.leg !== 'stopLoss' || next.exit?.leg !== exit.leg || next.exit.protection !== exit.protection)
        return fail(/*i18n*/ { id: 'ledger.update.badExit', message: '止损规则无效' })
      next.exit = exit
    }
    if (patch.triggerPxType !== undefined) {
      if (patch.triggerPxType !== null && !TRIGGER_PX_TYPES.includes(patch.triggerPxType as TriggerPxType))
        return fail(
          /*i18n*/ {
            id: 'ledger.update.badTriggerPxType',
            message: 'triggerPxType 是 {list} 或 null',
            values: { list: TRIGGER_PX_TYPES.join(', ') },
          },
        )
      if (patch.triggerPxType === null || patch.triggerPxType === 'last') delete next.triggerPxType
      else next.triggerPxType = patch.triggerPxType as TriggerPxType
    }
    if (patch.endedAt !== undefined) {
      if (patch.endedAt !== null && (typeof patch.endedAt !== 'number' || !Number.isSafeInteger(patch.endedAt)))
        return fail(/*i18n*/ { id: 'ledger.update.badEndedAt', message: 'endedAt 是 UTC 毫秒或 null' })
      next.endedAt = patch.endedAt as number | null
    }
    if (patch.comment !== undefined) {
      const comment = optText(patch.comment, MAX_NOTE)
      if (comment === undefined)
        return fail(/*i18n*/ { id: 'ledger.update.commentTooLong', message: 'comment 不超过 500 字' })
      next.comment = comment ?? ''
    }
    if (patch.cancelFailed !== undefined) {
      const why = optText(patch.cancelFailed, MAX_NOTE)
      if (why == null)
        return fail(/*i18n*/ { id: 'ledger.update.badCancelFailed', message: 'cancelFailed 是不超过 500 字的原因' })
      next.cancelFailed = why
    }
    if (patch.activeFrom !== undefined) {
      if (!isTime(patch.activeFrom))
        return fail(/*i18n*/ { id: 'ledger.update.badActiveFrom', message: 'activeFrom 要是时间' })
      next.activeFrom = patch.activeFrom
    }
    if (patch.queue !== undefined) {
      if (!Number.isSafeInteger(patch.queue) || (patch.queue as number) < 1)
        return fail(/*i18n*/ { id: 'ledger.update.badQueue', message: 'queue 要是正整数' })
      next.queue = patch.queue as number
    }
    if (typeof patch.triggered === 'boolean') next.triggered = patch.triggered
    if (typeof patch.triggeredDay === 'string') next.triggeredDay = patch.triggeredDay
    resetTrigger(next, order)
    if (typeof patch.crossing === 'boolean') next.crossing = patch.crossing
    else if (patch.crossing === null) delete next.crossing
    if (patch.lostStop !== undefined) {
      const why = optText(patch.lostStop, MAX_NOTE)
      if (why == null)
        return fail(/*i18n*/ { id: 'ledger.update.badLostStop', message: 'lostStop 是不超过 500 字的原因' })
      next.lostStop = why
    }
    if (patch.freed !== undefined) {
      const freed = freedOf(patch.freed)
      if (freed === null) return fail(/*i18n*/ { id: 'ledger.update.badFreed', message: 'freed 是委托号的列表' })
      if (freed.length > 0) next.freed = freed
      else delete next.freed
    }
    if (patch.exchangeOrderId !== undefined) {
      const ref = patch.exchangeOrderId === null ? null : text(patch.exchangeOrderId, MAX_ID + 8)
      if (patch.exchangeOrderId !== null && ref === null)
        return fail(/*i18n*/ { id: 'ledger.update.badExchangeOrderId', message: 'exchangeOrderId 不合法' })
      next.exchangeOrderId = ref
    }
    if (patch.deferred !== undefined && optText(patch.deferred, MAX_NOTE) == null)
      return fail(/*i18n*/ { id: 'ledger.update.badDeferred', message: 'deferred 是不超过 500 字的原因' })
    if (patch.parentId !== undefined) {
      const parent = text(patch.parentId, MAX_ID)
      if (parent === null || (order.parentId != null && order.parentId !== parent) || parent === order.id)
        return fail(
          /*i18n*/ { id: 'ledger.order.badParentPatch', message: 'parentId 不合法，或这张订单已经有别的父单' },
        )
      next.parentId = parent
    }
    if (parseDec(next.filledQty)!.gt(parseDec(next.qty)!))
      return fail(/*i18n*/ { id: 'ledger.order.overfilled', message: '已成交量不能大于订单量' })
    const steps = orderSteps(order, next, entry.patch, ctx.now)
    if (steps.length > 0) next.events = [...(order.events ?? []), ...steps]
    touched.set(next.id, next)
    out.push(next)
  }
  return done(
    { orders: [...touched.values()] },
    { message: /*i18n*/ { id: 'ledger.order.updated', message: '更新 {size} 张订单', values: { size: touched.size } } },
  )
}

/**
 * 一次改动记成过程里的哪几步（#1992）：拿到交易所委托号 = ack；价或量变了 = amended（写原值与新值）；状态变了按新状态记。
 * 时刻：结束的步用 endedAt（场所的时钟，回放里是回放的时刻），其余用动作的时刻。旧单没有 events 也照记，从这一步起。
 */
export function orderSteps(before: Order, after: Order, patch: Record<string, unknown>, now: number): OrderEvent[] {
  const steps: OrderEvent[] = []
  const at = typeof patch.endedAt === 'number' ? patch.endedAt : now
  if (before.exchangeOrderId == null && after.exchangeOrderId != null && !after.exchangeOrderId.includes(':'))
    steps.push({ time: at, kind: 'ack', note: after.exchangeOrderId })
  const changes: string[] = []
  for (const [field, name] of [
    ['qty', 'qty'],
    ['price', 'price'],
    ['stopPrice', 'stop'],
  ] as const)
    if (before[field] !== after[field]) changes.push(`${name} ${before[field] ?? '-'} → ${after[field] ?? '-'}`)
  if ((before.triggerPxType ?? 'last') !== (after.triggerPxType ?? 'last'))
    changes.push(`trigger ${before.triggerPxType ?? 'last'} → ${after.triggerPxType ?? 'last'}`)
  if (changes.length > 0) steps.push({ time: at, kind: 'amended', note: changes.join('; ') })
  if (typeof patch.deferred === 'string') steps.push({ time: at, kind: 'deferred', note: patch.deferred })
  if (before.state !== after.state && after.state !== 'working') {
    const note = after.state === 'rejected' || after.state === 'canceled' ? after.comment : ''
    steps.push({ time: at, kind: after.state, note })
  }
  return steps
}

export function deleteSimple(
  data: LedgerData,
  kind: 'trades' | 'orders' | 'cashflows',
  ids: unknown,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent')
    return fail(/*i18n*/ { id: 'ledger.delete.agentCannot', message: 'Agent 只能补录，不能删记录；请在界面上删' })
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string'))
    return fail(/*i18n*/ { id: 'ledger.delete.noneSpecified', message: '没有指定要删的记录' })
  const map = data[kind] as Map<string, Trade | Order | Cashflow>
  const removed: (Trade | Order | Cashflow)[] = []
  for (const id of ids as string[]) {
    const record = map.get(id)
    if (!record) return fail(/*i18n*/ { id: 'ledger.delete.notFound', message: '没有这条记录：{id}', values: { id } })
    const account = data.accounts.get(record.accountId)
    if (!account) return fail(/*i18n*/ { id: 'ledger.delete.accountMissing', message: '记录所属的账户不存在' })
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    removed.push(kind === 'trades' ? { ...dead(record as Trade, ctx.now), dedupeKey: null } : dead(record, ctx.now))
  }
  return done({ [kind]: removed } as Changes, {
    message: /*i18n*/ { id: 'ledger.delete.done', message: '删除 {length} 条', values: { length: removed.length } },
  })
}
