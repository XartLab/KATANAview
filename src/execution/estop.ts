// SPDX-License-Identifier: AGPL-3.0-only
import type { EstopOrder, EstopPosition, EstopResult } from '@katanaview/market/wire/trading'
import type { EngineView } from '@katanaview/market/wire/engine'
import type { Order, OrderState } from '@katanaview/ledger'
import { textOf } from '../i18n/text'
import type { ExecutionClient, ExecutionResult } from './client'

// 最近一次急停的记录：顶栏和监控面板读同一份，切工作区、关面板、刷新页面都找得回（写在本机存储里，同一浏览器的几个标签页也同步）。
// 底线：没拿到服务的清单就不是「停好了」。发出去的那一刻起就是未确认，只有收到带清单的回答才改成已执行；读回来的「等待中」没有人在等了，也是未确认。

export type EstopDone = Extract<EstopResult, { ok: true }>
export type EstopReceipt = NonNullable<EngineView['lockStop']>
export type EstopRecord = {
  /** 最近一次按下的时刻（本机时钟）。 */
  askedAt: number
  /** waiting 发出去了在等；unconfirmed 没收到回复、或服务执行到一半出错，结果未知；refused 确知没有执行；done 收到了清单。 */
  outcome: 'waiting' | 'unconfirmed' | 'refused' | 'done'
  /** refused、unconfirmed 时服务或客户端给的代码与原话。 */
  code: string | null
  reason: string | null
  /** 最近一份收到的清单。outcome 不是 done 时它是更早那一次的，界面要写明。 */
  result: EstopDone | null
  /** result 那一次的引擎停止回执；还没到是 null。 */
  receipt: EstopReceipt | null
}
type Answer = EstopResult | ExecutionResult

/** 确知没有执行的代码：没发出去、没权限、参数不对。其余（没收到回答、写台账出错）执行到哪一步不知道。 */
const REFUSED: readonly string[] = ['venue', 'actor', 'invalid']

const LISTS = ['canceled', 'requested', 'kept', 'failed', 'positions'] as const
const isDone = (value: unknown): value is EstopDone => {
  const result = value as Partial<EstopDone> | null
  return (
    typeof result === 'object' &&
    result !== null &&
    result.ok === true &&
    typeof result.at === 'number' &&
    LISTS.every((list) => Array.isArray(result[list]))
  )
}

/** 服务的回答算哪一种。只有带着清单的 ok 才是 done。 */
export function readAnswer(answer: Answer): Pick<EstopRecord, 'outcome' | 'code' | 'reason'> {
  if (answer.ok)
    return isDone(answer)
      ? { outcome: 'done', code: null, reason: null }
      : { outcome: 'unconfirmed', code: null, reason: null }
  return {
    outcome: REFUSED.includes(answer.code) ? 'refused' : 'unconfirmed',
    code: answer.code,
    reason: textOf(answer.message),
  }
}

export const ESTOP_KEY = 'katana.console.last-estop.v1'

/** 从存储里读回来；读不懂的当没有。存的时候还在等的，等它的那个页面已经不在了：未确认。 */
export function parseEstop(raw: string | null): EstopRecord | null {
  if (raw === null) return null
  try {
    const value = JSON.parse(raw) as EstopRecord | null
    if (!value || typeof value.askedAt !== 'number') return null
    const result = isDone(value.result) ? value.result : null
    const settled = (value.outcome === 'done' && result !== null) || value.outcome === 'refused'
    return {
      askedAt: value.askedAt,
      outcome: settled ? value.outcome : 'unconfirmed',
      code: value.code ?? null,
      reason: value.reason ?? null,
      result,
      receipt: result ? (value.receipt ?? null) : null,
    }
  } catch {
    return null
  }
}

export function createEstopStore(
  storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => localStorage,
  now: () => number = Date.now,
) {
  const listeners = new Set<() => void>()
  let latest = 0
  const load = () => {
    try {
      return parseEstop(storage().getItem(ESTOP_KEY))
    } catch {
      return null
    }
  }
  let record = load()
  const show = (next: EstopRecord | null) => {
    record = next
    for (const listener of listeners) listener()
  }
  const put = (next: EstopRecord) => {
    try {
      storage().setItem(ESTOP_KEY, JSON.stringify(next))
    } catch {
      /* 存储不可用：这一页里还看得到，刷新后找不回 */
    }
    show(next)
  }
  return {
    get: () => record,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** 别的标签页写了新的一份。 */
    receive: () => show(load()),
    async run(ask: ExecutionClient['risk']['estop']): Promise<void> {
      const mine = ++latest
      put({
        askedAt: now(),
        outcome: 'waiting',
        code: null,
        reason: null,
        result: record?.result ?? null,
        receipt: record?.receipt ?? null,
      })
      const answer: Answer = await ask().catch((error: unknown) => ({
        ok: false as const,
        code: 'unknown' as const,
        message: String(error),
      }))
      if (!record) return
      const read = readAnswer(answer)
      // 等着的时候又按了一次：旧的那次没有结果就不盖新的；有清单的照收。
      if (read.outcome !== 'done') {
        if (mine === latest) put({ ...record, ...read })
      } else if (!record.result || (answer as EstopDone).at >= record.result.at)
        put({ ...record, ...read, result: answer as EstopDone, receipt: null })
    },
    /** 引擎的停止回执另走 engine.watch：只收这次急停之后的第一份，之后再锁一次的回执不算到这次头上。 */
    receipt(next: EstopReceipt | undefined) {
      if (next && record?.result && !record.receipt && next.at >= record.result.at) put({ ...record, receipt: next })
    },
  }
}

/** 应用里共用的那一份。 */
export const estop = createEstopStore()

// ---- 归类 ----

export type OrderFate = 'failed' | 'pending' | 'filled' | 'canceled' | 'kept'
export type EstopRow = {
  fate: OrderFate
  order: EstopOrder
  reason: string | null
  exchangeOrderId: string | null
  /** 急停那一刻，或之后台账收到结果的时刻。 */
  at: number
  /** 留着的止损现在的状态；台账里没有、没同步是 null。 */
  now: OrderState | null
}
export type EstopHolding = { position: EstopPosition; /** 台账现在的数量；没同步是 null。 */ now: string | null }
export type EstopAccount = { account: string; rows: EstopRow[]; positions: EstopHolding[]; unsettled: number }
/** 台账现在的样子；和服务没连着、镜像没同步完给 null，不拿旧数当现在。 */
export type EstopLive = {
  orders: ReadonlyMap<string, Pick<Order, 'state' | 'endedAt' | 'exchangeOrderId'>>
  positions: readonly { accountId: string; instrument: string; leg: string; qty: string }[]
}

/** 排法：撤失败、待确认在最前，然后撤单前成交的、已撤的、留着的止损。 */
const FATES: readonly OrderFate[] = ['failed', 'pending', 'filled', 'canceled', 'kept']
const isLive = (state: OrderState) => state === 'working' || state === 'partial'

/** 清单按账户分好。撤失败、待确认的单后来在台账里有了结局，就按结局归类，不一直挂着「待确认」。 */
export function estopAccounts(result: EstopDone, live: EstopLive | null): EstopAccount[] {
  const accounts = new Map<string, EstopAccount>()
  const of = (account: string) => {
    let found = accounts.get(account)
    if (!found) accounts.set(account, (found = { account, rows: [], positions: [], unsettled: 0 }))
    return found
  }
  const add = (listed: OrderFate, order: EstopOrder, reason: string | null) => {
    const now = live?.orders.get(order.id)
    const open = listed === 'failed' || listed === 'pending'
    const settled = open && now !== undefined && !isLive(now.state)
    const fate = settled ? (now.state === 'filled' ? 'filled' : 'canceled') : listed
    const group = of(order.account)
    if (open && !settled) group.unsettled += 1
    group.rows.push({
      fate,
      order,
      reason: settled ? null : reason,
      exchangeOrderId: now?.exchangeOrderId ?? null,
      at: (settled ? now.endedAt : null) ?? result.at,
      now: now?.state ?? null,
    })
  }
  for (const order of result.failed) add('failed', order, textOf(order.reason))
  for (const order of result.requested) add('pending', order, null)
  for (const order of result.canceled) add('canceled', order, null)
  for (const order of result.kept) add('kept', order, null)
  for (const position of result.positions)
    of(position.account).positions.push({
      position,
      now: live
        ? (live.positions.find(
            (row) =>
              row.accountId === position.account && row.instrument === position.instrument && row.leg === position.leg,
          )?.qty ?? '0')
        : null,
    })
  for (const group of accounts.values()) group.rows.sort((a, b) => FATES.indexOf(a.fate) - FATES.indexOf(b.fate))
  return [...accounts.values()].sort((a, b) => b.unsettled - a.unsettled || a.account.localeCompare(b.account))
}

export type EnginePhase = 'unconfirmed' | 'none' | 'waiting' | 'failed' | 'stopped'
export const enginePhase = (record: EstopRecord): EnginePhase =>
  record.outcome !== 'done' || !record.result
    ? 'unconfirmed'
    : !record.result.engineRequested
      ? 'none'
      : !record.receipt
        ? 'waiting'
        : record.receipt.ok
          ? 'stopped'
          : 'failed'

/** 还有几件事没确认：没撤掉的单，加上引擎没确认停。没收到清单时说不出几件，是 null。 */
export function openItems(record: EstopRecord, accounts: readonly EstopAccount[]): number | null {
  if (record.outcome !== 'done') return null
  const engine = enginePhase(record)
  return accounts.reduce((sum, item) => sum + item.unsettled, 0) + (engine === 'waiting' || engine === 'failed' ? 1 : 0)
}
