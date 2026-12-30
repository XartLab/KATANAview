// SPDX-License-Identifier: AGPL-3.0-only
import type { EstopOrder, EstopPosition, EstopResult } from '@katanaview/market/wire/trading'
import type { EngineLockStop } from '@katanaview/market/wire/engine'
import { dec, reverseQty, stopGuards, type Order, type OrderState } from '@katanaview/ledger'
import { textOf } from '../i18n/text'
import type { ExecutionClient, ExecutionResult } from './client'

// 最近一次急停的记录：顶栏和监控面板读同一份，切工作区、关面板、刷新页面都找得回（写在本机存储里，同一浏览器的几个标签页也同步）。
// 底线：没拿到服务的清单就不是「停好了」。发出去的那一刻起就是未确认，只有收到带清单的回答才改成已执行；读回来的「等待中」没有人在等了，也是未确认。

export type EstopDone = Extract<EstopResult, { ok: true }>
export type EstopReceipt = EngineLockStop
export type EstopRecord = {
  /** 最近一次按下的编号：清单和引擎回执带着同一个编号才算这一次的。 */
  id: string
  /** 最近一次按下的时刻（本机时钟）。 */
  askedAt: number
  /** waiting 发出去了在等；unconfirmed 没收到回复、或服务执行到一半出错，结果未知；refused 确知没有执行；done 收到了清单。 */
  outcome: 'waiting' | 'unconfirmed' | 'refused' | 'done'
  /** refused、unconfirmed 时服务或客户端给的代码与原话。 */
  code: string | null
  reason: string | null
  /** 最近一份收到的清单。outcome 不是 done 时它是更早那一次的（编号对不上），界面要写明。 */
  result: EstopDone | null
  /** 这一次的引擎停止结果；还没到是 null。 */
  receipt: EstopReceipt | null
}
type Answer = EstopResult | ExecutionResult

/** 确知没有执行的代码：没发出去、没权限、参数不对。其余（没收到回答、写台账出错）执行到哪一步不知道。 */
const REFUSED: readonly string[] = ['venue', 'actor', 'invalid']

const LISTS = ['canceled', 'closed', 'requested', 'kept', 'failed', 'positions'] as const
const isDone = (value: unknown): value is EstopDone => {
  const result = value as Partial<EstopDone> | null
  return (
    typeof result === 'object' &&
    result !== null &&
    result.ok === true &&
    typeof result.id === 'string' &&
    typeof result.at === 'number' &&
    LISTS.every((list) => Array.isArray(result[list]))
  )
}

/** 服务的回答算哪一种。只有带着这一次清单的 ok 才是 done。 */
export function readAnswer(answer: Answer, id: string): Pick<EstopRecord, 'outcome' | 'code' | 'reason'> {
  if (answer.ok)
    return isDone(answer) && answer.id === id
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
    if (!value || typeof value.askedAt !== 'number' || typeof value.id !== 'string') return null
    const result = isDone(value.result) ? value.result : null
    const settled = (value.outcome === 'done' && result?.id === value.id) || value.outcome === 'refused'
    return {
      id: value.id,
      askedAt: value.askedAt,
      outcome: settled ? value.outcome : 'unconfirmed',
      code: value.code ?? null,
      reason: value.reason ?? null,
      result,
      receipt: value.receipt?.estopId === value.id ? value.receipt : null,
    }
  } catch {
    return null
  }
}

export function createEstopStore(
  storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => localStorage,
  now: () => number = Date.now,
  newId: () => string = () => crypto.randomUUID(),
) {
  const listeners = new Set<() => void>()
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
  let saved = true
  const put = (next: EstopRecord) => {
    try {
      storage().setItem(ESTOP_KEY, JSON.stringify(next))
      saved = true
    } catch {
      saved = false
      /* 存储不可用：这一页里还看得到，刷新后找不回 */
    }
    show(next)
  }
  /** 写之前以存储里的为准：别的标签页可能刚按过一次，它的通知还没到。同一次急停用这一页手里的（存储读回来会把等待中当成未确认）。 */
  const current = () => {
    const stored = saved ? load() : null
    return stored && stored.id !== record?.id ? stored : record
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
      const id = newId()
      put({
        id,
        askedAt: now(),
        outcome: 'waiting',
        code: null,
        reason: null,
        result: current()?.result ?? null,
        receipt: null,
      })
      const answer: Answer = await ask(id).catch((error: unknown) => ({
        ok: false as const,
        code: 'unknown' as const,
        message: String(error),
      }))
      const base = current()
      if (!base) return
      const read = readAnswer(answer, id)
      const list = read.outcome === 'done' ? (answer as EstopDone) : null
      if (base.id === id) put({ ...base, ...read, result: list ?? base.result })
      // 等着的时候又按了一次（这一页或别的标签页）：这份清单是上一次的，只当旧清单留着，不动新那一次的结论
      else if (list && base.outcome !== 'done') put({ ...base, result: list })
    },
    /** 引擎的停止结果另走 engine.watch：只收带着这一次编号的；停没停下会随后面的快照变，变了就跟着写。 */
    receipt(next: EstopReceipt | undefined) {
      const base = current()
      if (!next || !base || next.estopId !== base.id || base.outcome !== 'done') return
      if (JSON.stringify(next) !== JSON.stringify(base.receipt)) put({ ...base, receipt: next })
    },
  }
}

/** 应用里共用的那一份。 */
export const estop = createEstopStore()

// ---- 归类 ----

/** gone：急停时有意留着、后来自己结束了的。 */
export type OrderFate = 'failed' | 'pending' | 'rejected' | 'filled' | 'canceled' | 'gone' | 'kept'
export type EstopRow = {
  fate: OrderFate
  order: EstopOrder
  reason: string | null
  exchangeOrderId: string | null
  /** 急停那一刻，或之后台账收到结果的时刻。 */
  at: number
  /** 这张单现在的状态与数量；台账没同步时是急停撤完那一刻的。 */
  state: OrderState
  qty: string
  filledQty: string
  /** 留着的单确认只减仓吗；不是留着的是 null。 */
  reduceOnly: boolean | null
  /** 留着的、没确认只减仓的单，照现在的仓位成交后最多会反向（没有仓位时是新）开出多少；不会是 null。 */
  reverse: string | null
}
export type EstopHolding = {
  position: EstopPosition
  /** 台账现在的数量；没同步是 null。 */
  now: string | null
  /** 还有仓位，却没有一张挂着的止损护着它。 */
  naked: boolean
  /** 有止损，但只护住一部分：护住的量；全护住或一张没有是 null。 */
  covered: string | null
  /** 急停那一刻还没有这个仓位。 */
  late: boolean
}
export type EstopAccount = {
  account: string
  rows: EstopRow[]
  positions: EstopHolding[]
  unsettled: number
  reversible: number
}
/** 台账现在的样子；和服务没连着、镜像没同步完给 null，不拿旧数当现在。 */
export type EstopLive = {
  orders: readonly Pick<
    Order,
    | 'id'
    | 'accountId'
    | 'instrument'
    | 'side'
    | 'type'
    | 'qty'
    | 'filledQty'
    | 'state'
    | 'endedAt'
    | 'exchangeOrderId'
    | 'parentId'
  >[]
  positions: readonly { accountId: string; instrument: string; leg: string; qty: string; avgPrice?: string | null }[]
  /** 台账还没跟上交易所的账户（断着、成交没读全）：它们按急停时从交易所读到的写，不拿台账当现在。 */
  behind?: ReadonlySet<string>
}

/** 排法：撤失败、待确认在最前，然后被拒的、撤单前成交的、已撤的、留着的。 */
const FATES: readonly OrderFate[] = ['failed', 'pending', 'rejected', 'filled', 'canceled', 'gone', 'kept']
const isLive = (state: OrderState) => state === 'working' || state === 'partial'
const isOpen = (qty: string) => /[1-9]/.test(qty)

/** 清单按账户分好。每张单按现在的状态归类（台账没同步时按急停撤完那一刻的），不按它当时进了哪一列。 */
export function estopAccounts(result: EstopDone, now: EstopLive | null): EstopAccount[] {
  const caughtUp = (row: { accountId: string }) => !now?.behind?.has(row.accountId)
  const live = now && { orders: now.orders.filter(caughtUp), positions: now.positions.filter(caughtUp) }
  const accounts = new Map<string, EstopAccount>()
  const listed = [...result.failed, ...result.requested, ...result.canceled, ...result.closed, ...result.kept]
  // 同一个合约的全仓、逐仓是两份仓位，台账只有净数：这种合约按急停那一刻从交易所读到的写
  const modes = new Map(listed.map((order) => [order.id, order.marginMode]))
  const isSplit = (account: string, instrument: string) =>
    new Set(
      result.positions
        .filter((position) => position.account === account && position.instrument === instrument)
        .map((position) => position.marginMode),
    ).size > 1
  const of = (account: string) => {
    let found = accounts.get(account)
    if (!found) accounts.set(account, (found = { account, rows: [], positions: [], unsettled: 0, reversible: 0 }))
    return found
  }
  const known = new Map(live?.orders.map((order) => [order.id, order]))
  // 入场单一手没成交，随它挂的止损还没有护着任何仓位
  const waits = (order: EstopLive['orders'][number]) => {
    const entry = order.parentId ? known.get(order.parentId) : undefined
    return entry !== undefined && isLive(entry.state) && !isOpen(entry.filledQty)
  }
  const active = live?.orders.filter((order) => isLive(order.state) && !waits(order)) ?? []
  /** 台账同步着就按现在的仓位和挂单重算，不然用急停那一刻服务算的。 */
  const reverseOf = (order: EstopDone['kept'][number]): string | null => {
    if (order.reduceOnly) return null
    const now = known.get(order.id)
    if (!live || !now || isSplit(order.account, order.instrument)) return order.reverse ?? null
    if (waits(now)) return null
    const mine = (row: { accountId: string }) => row.accountId === order.account
    const qty = reverseQty(now, active.filter(mine), live.positions.filter(mine))
    return isOpen(qty) ? qty : null
  }
  const add = (listed: 'failed' | 'pending' | 'kept', order: EstopOrder, reason: string | null) => {
    const now = known.get(order.id)
    // 急停时交易所已经说结束了的，台账晚一步也按结束算
    const told = order.state as OrderState
    const state = now && (!isLive(now.state) || isLive(told)) ? now.state : told
    const group = of(order.account)
    const fate: OrderFate = isLive(state)
      ? listed
      : listed === 'kept'
        ? 'gone'
        : state === 'filled' || state === 'rejected'
          ? state
          : 'canceled'
    const kept = fate === 'kept' ? (order as EstopDone['kept'][number]) : null
    const reverse = kept && reverseOf(kept)
    if (fate === 'failed' || fate === 'pending') group.unsettled += 1
    if (reverse) group.reversible += 1
    group.rows.push({
      fate,
      order,
      reason: fate === 'failed' ? reason : null,
      exchangeOrderId: now?.exchangeOrderId ?? null,
      at: now?.endedAt ?? result.at,
      state,
      qty: now?.qty ?? order.qty,
      filledQty: now?.filledQty ?? order.filledQty,
      reduceOnly: kept && kept.reduceOnly,
      reverse,
    })
  }
  for (const order of result.failed) add('failed', order, textOf(order.reason))
  for (const order of [...result.requested, ...result.canceled, ...result.closed]) add('pending', order, null)
  for (const order of result.kept) add('kept', order, null)

  const stops = [
    ...active.map((order) => ({ ...order, account: order.accountId })),
    ...listed.filter(
      (order) =>
        (!live || !caughtUp({ accountId: order.account })) && isLive(order.state as OrderState) && !('idle' in order),
    ),
  ]
  const guarded = (position: EstopPosition) =>
    stops
      .filter(
        (order) =>
          order.account === position.account &&
          stopGuards(order, position) &&
          (!isSplit(position.account, position.instrument) || modes.get(order.id) === position.marginMode),
      )
      .reduce((sum, order) => sum.plus(dec(order.qty).minus(order.filledQty)), dec('0'))
  const same = (a: EstopPosition, b: { accountId: string; instrument: string; leg: string }) =>
    a.account === b.accountId && a.instrument === b.instrument && a.leg === b.leg
  // 撤单路上又成交的，会冒出急停那一刻还没有的仓位：清单里的单后来成交得更多了才算，解锁后另外开的仓不算
  const later = (live?.positions ?? [])
    .filter(
      (row) =>
        isOpen(row.qty) &&
        !result.positions.some((position) => same(position, row)) &&
        listed.some(
          (order) =>
            order.account === row.accountId &&
            order.instrument === row.instrument &&
            dec(known.get(order.id)?.filledQty ?? '0').gt(order.filledQty),
        ),
    )
    .map((row): EstopPosition => ({
      account: row.accountId,
      instrument: row.instrument,
      leg: row.leg,
      qty: row.qty,
      avgPrice: row.avgPrice ?? null,
    }))
  for (const position of [...result.positions, ...later]) {
    const now =
      live && caughtUp({ accountId: position.account }) && !isSplit(position.account, position.instrument)
        ? (live.positions.find((row) => same(position, row))?.qty ?? '0')
        : null
    const present = { ...position, qty: now ?? position.qty }
    const size = dec(present.qty).abs()
    const covered = guarded(present)
    of(position.account).positions.push({
      position,
      now,
      naked: size.gt(0) && covered.lte(0),
      covered: covered.gt(0) && covered.lt(size) ? covered.toFixed() : null,
      late: later.includes(position),
    })
  }
  const bare = (group: EstopAccount) => group.positions.filter((holding) => holding.naked).length
  for (const group of accounts.values()) {
    group.rows.sort((a, b) => FATES.indexOf(a.fate) - FATES.indexOf(b.fate))
    group.positions.sort((a, b) => Number(b.naked) - Number(a.naked))
  }
  return [...accounts.values()].sort(
    (a, b) =>
      bare(b) - bare(a) ||
      b.reversible - a.reversible ||
      b.unsettled - a.unsettled ||
      a.account.localeCompare(b.account),
  )
}

/** acked 是引擎说收到了、还没看到它停；stopped 是之后的快照里引擎停了、没有实例还在交易。 */
export type EnginePhase = 'unconfirmed' | 'none' | 'waiting' | 'failed' | 'acked' | 'stopped'
export const enginePhase = (record: EstopRecord): EnginePhase =>
  record.outcome !== 'done' || !record.result
    ? 'unconfirmed'
    : !record.result.engineRequested
      ? 'none'
      : !record.receipt
        ? 'waiting'
        : record.receipt.stoppedAt !== null
          ? 'stopped'
          : record.receipt.ok
            ? 'acked'
            : 'failed'

/** 还有几件事没确认：没撤掉的单，加上引擎没确认停、没能从 OKX 确认。没收到清单时说不出几件，是 null。 */
export function openItems(record: EstopRecord, accounts: readonly EstopAccount[]): number | null {
  if (record.outcome !== 'done') return null
  const engine = enginePhase(record)
  return (
    accounts.reduce((sum, item) => sum + item.unsettled, 0) +
    (engine === 'none' || engine === 'stopped' ? 0 : 1) +
    (record.result?.exchangeUnconfirmed ? 1 : 0)
  )
}
