// SPDX-License-Identifier: AGPL-3.0-only
// 交易所账户的平仓、反手里要等回报的那几步（只有 gateway.ts 引它）。交易所的「已发出」不是「已成交」，所以：
// - 合约平仓不在这里：直接发只减仓的市价单，原来的单一张不动，仓位没了才由 gateway.ts 收掉。
// - 反手：先照平仓平掉；仓位确认归零、没有残留的单了，才开反向仓。有残留就停在「已平、没反手」。
// - 现货平仓：挂着的卖单占着币，只能先撤、等交易所确认撤掉再卖；没卖掉就按原样挂回一次，拿不准的不挂，记下来提醒。
// 反向开仓单、现货的卖单先在台账里记成挂着（staged），所以重启后找得到：没发出去的按「待核实」核实成未送达。
/* oxlint-disable katana-i18n/no-cjk-literal -- 这个文件里的中文字面量写进订单备注与日志，是存档文字，不随界面语言变；给用户看的话都是带 i18n 注释的 Message */
import { parseJsonUnknown } from './safe-json.ts'
import {
  canon,
  D,
  dec,
  exitLegOf,
  sellGroup,
  sellReservation,
  messageText,
  type Account,
  type Dec,
  type InstrumentSpec,
  type Ledger,
  type LedgerAction,
  type LedgerResult,
  type Logger,
  type MarginMode,
  type Message,
  type Order,
  type Side,
  type Trade,
  ZERO,
} from '@katanaview/ledger'
import { reject, TIFS, type GatewayResult, type Venue, type VenueOrderIn, type VenueUpdate } from './types.ts'
import type { OrderRules } from './order-rules.ts'

/** 现货等撤单和解冻、反手等旧单撤干净，最多各等这么久：等不到就不往下做，写明原因。 */
const STEP_WAIT_MS = 10_000
/** 重启后清理半途换档的退避起点与上限。 */
const RECOVER_BACKOFF_MIN_MS = 1_000
const RECOVER_BACKOFF_MAX_MS = 30_000

/** 换止盈止损中途持久化键：重启后认出未撤干净的旧止损或残缺新档（#3651）。 */
export const EXIT_REPLACEMENTS_KEY = 'katana.execution.exitReplacements.v1'

export type ExitStorage = {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
}

type ReplacementDirection = 'placing' | 'commit' | 'rollback'

type PersistedReplacement = {
  accountId: string
  instrument: string
  /** 换档前原有的全部保护单分组（不可变，恢复时据此判断旧组是否仍完整）。 */
  old: string[][]
  total: number
  /** 已登记的新保护单分组（只追加，恢复时据此判断新组是否完整）。 */
  added: string[][]
  /** 换档方向：placing 未提交、commit 换过去（只撤旧）、rollback 退回（只撤新，绝不撤旧）。 */
  direction: ReplacementDirection
  /** 新旧任意一边含止损：两组均不在交易所且仍有仓位时标出无止损告警。 */
  hadStop: boolean
}

const isStringUnits = (value: unknown): value is string[][] =>
  Array.isArray(value) &&
  value.every((unit) => Array.isArray(unit) && unit.every((id) => typeof id === 'string' && id.length > 0))

const isDirection = (value: unknown): value is ReplacementDirection =>
  value === 'placing' || value === 'commit' || value === 'rollback'

function parseReplacements(raw: string | null): PersistedReplacement[] {
  if (!raw) return []
  try {
    const parsed = parseJsonUnknown(raw)
    if (!Array.isArray(parsed)) return []
    const plans: PersistedReplacement[] = []
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) continue
      const row = item as Record<string, unknown>
      const direction: ReplacementDirection | null = isDirection(row.direction)
        ? row.direction
        : typeof row.dropping === 'boolean'
          ? row.dropping
            ? 'commit'
            : 'placing'
          : null
      if (
        typeof row.accountId !== 'string' ||
        typeof row.instrument !== 'string' ||
        typeof row.total !== 'number' ||
        !Number.isInteger(row.total) ||
        row.total < 1 ||
        direction === null ||
        !isStringUnits(row.old) ||
        !isStringUnits(row.added)
      )
        continue
      plans.push({
        accountId: row.accountId,
        instrument: row.instrument,
        old: row.old.map((u) => [...u]),
        total: row.total,
        added: row.added.map((u) => [...u]),
        direction,
        hadStop: typeof row.hadStop === 'boolean' ? row.hadStop : true,
      })
    }
    return plans
  } catch {
    return []
  }
}

/** 启动崩溃恢复用：读取尚未收尾的换档计划里的新旧全部保护单号，重连时先向交易所核实它们是否还挂着。 */
export function pendingReplacementOrderIds(storage: Pick<ExitStorage, 'getItem'>): string[] {
  let raw: string | null
  try {
    raw = storage.getItem(EXIT_REPLACEMENTS_KEY)
  } catch {
    return []
  }
  return [...new Set(parseReplacements(raw).flatMap((plan) => [...plan.old.flat(), ...plan.added.flat()]))]
}

export type VenueExitsDeps = {
  storage?: ExitStorage
  isUnverified?: (id: string) => boolean
  rules: OrderRules
  specOn: (account: Account, instrument: string) => InstrumentSpec | null
  ledger: Ledger
  write: (request: LedgerAction) => LedgerResult
  transaction: <T>(run: () => T) => T
  inflight?: {
    before: (orders: { id: string; accountId: string; venue: string }[]) => void
    after: (ids: string[]) => void
    unverified?: (ids: string[]) => void
  }
  now: () => number
  log: Logger
  accountOf: (id: string) => Account | undefined
  venueFor: (account: Account) => Venue | undefined
  ordersOf: (accountId?: string) => Order[]
  isLive: (order: Order) => boolean
  canRebuild: (order: Order) => boolean
  /** 按数量步长向下取整。 */
  floor: (qty: Dec, instrument: string, accountId: string) => Dec
  /** 按数量步长取整后的净持仓。 */
  heldOf: (accountId: string, instrument: string) => Dec
  /** 换档期间不收残单；换完补收一次（旧止损可能正好在路上触发，仓位已经没了）。 */
  sweep: () => void
  /** 台账说没有仓位了，交易所那边也对得上。 */
  isFlat: (accountId: string, instrument: string, since: number) => boolean
  release: (
    target: Venue,
    orders: readonly Order[],
    notify: (order: Order, result: GatewayResult) => void,
    resume: () => GatewayResult,
  ) => GatewayResult
  /** 开反向仓之前再过一遍锁、风控、保证金。null 是可以发。 */
  openBlock: (account: Account, order: Order, qty: string) => GatewayResult | null
  changed: () => void
}

type Task = {
  accountId: string
  instrument: string
  closeId: string
  /** 反手的那张反向开仓单；现货平仓是 null。 */
  openId: string | null
  /** free 等现货的卖单撤掉、余额解冻；closing 等平仓单的结果；flat 等旧单撤干净再反向开；settle 是现货没卖掉，把卖单挂回。 */
  phase: 'free' | 'closing' | 'flat' | 'settle'
  /** 反手的那份仓位押在哪种保证金下。 */
  marginMode?: MarginMode
  /** 同一个合约还有另一份仓位（全仓、逐仓各一份）：台账只有净数，归零、残留的单都没法按这一份看，平仓单全部成交就算平了。 */
  shared?: boolean
  /** 反向开之前要等它们没了的单；不给是这个品种挂着的全部。 */
  hanging?: string[]
  /** 现货：人要卖的数量，和下单那一刻台账的持仓；撤卖单的工夫里它们抢先卖掉的要扣掉。 */
  sale?: { qty: Dec; held: Dec; confirmed: boolean }
  timer: ReturnType<typeof setTimeout> | null
  expired: boolean
}

type Freed = NonNullable<Order['freed']>[number]

const isStop = (order: Pick<Order, 'type'>) => order.type === 'stop' || order.type === 'stop_limit'

export function createVenueExits(deps: VenueExitsDeps) {
  const { ledger, write, log, ordersOf, isLive } = deps
  /** 键是平仓单。 */
  const tasks = new Map<string, Task>()
  /** 记进台账、还没发给场所的单。 */
  const staged = new Set<string>()
  /** 没撤成的单和原因；live 是交易所说它还好好挂着，没有就是不知道还在不在。 */
  const failed = new Map<string, { why: string; live?: boolean }>()
  /** 落盘的换档计划：重启或断线后把半途留下的旧止损或残缺新档收干净（#3651）。 */
  const persisted = new Map<string, PersistedReplacement>()
  /** 撤任何一张单之前必须刚向交易所核实过新旧单状态；启动、断线、撤单失败或进入下一张撤单前均需重新核实。 */
  const needsVerify = new Set<string>()
  if (deps.storage) {
    try {
      for (const plan of parseReplacements(deps.storage.getItem(EXIT_REPLACEMENTS_KEY))) {
        const key = `${plan.accountId}|${plan.instrument}`
        persisted.set(key, plan)
        needsVerify.add(key)
      }
    } catch (error) {
      log.error('execution', `换档记录读不出来：${String(error)}`)
    }
  }
  /** 当前正在登记新单的换档计划：在 inflight.before 提交事务前随 order.add 一起落盘。 */
  let stagingReplacement: PersistedReplacement | null = null
  /** 正在发撤单等待回报的恢复单号（按领头单号去重）。 */
  const recovering = new Set<string>()
  /** 恢复撤单失败后的退避时间。 */
  const retryAfter = new Map<string, { at: number; wait: number }>()
  function savePlans() {
    if (!deps.storage) return
    try {
      deps.storage.setItem(EXIT_REPLACEMENTS_KEY, JSON.stringify([...persisted.values()]))
    } catch (error) {
      log.error('execution', `换档记录没存上：${String(error)}`)
    }
  }
  function scheduleRetry(orderId: string) {
    const prev = retryAfter.get(orderId)?.wait ?? 0
    const wait = Math.min(prev ? prev * 2 : RECOVER_BACKOFF_MIN_MS, RECOVER_BACKOFF_MAX_MS)
    retryAfter.set(orderId, { at: deps.now() + wait, wait })
  }

  const orderOf = (id: string) => ordersOf().find((order) => order.id === id)
  const isOrderLive = (id: string) => {
    const order = orderOf(id)
    return order !== undefined && isLive(order)
  }
  const patch = (id: string, change: Record<string, unknown>) =>
    write({ type: 'order.update', updates: [{ id, patch: change }] } as LedgerAction)
  /** 委托报的成交量是不是都已经记成成交：没记全时台账的仓位还不是真的。 */
  const booked = (order: Order): boolean =>
    dec(order.filledQty).isZero() ||
    (ledger.queryAll({ kind: 'trades', account: order.accountId, instrument: order.instrument }) as Trade[])
      .filter((trade) => trade.orderId === order.id)
      .reduce((sum, trade) => sum.plus(dec(trade.qty)), dec('0'))
      .gte(dec(order.filledQty))

  // ---- 记下、发出、作废 ----

  function stage(
    account: Account,
    target: Venue,
    rows: ({ instrument: string; side: Side; qty: string } & Record<string, unknown>)[],
  ): string[] | null {
    const added = write({
      type: 'order.add',
      account: account.id,
      orders: rows.map((row) => ({
        type: 'market' as const,
        tif: 'GTC',
        state: 'working' as const,
        createdAt: target.now(account) ?? deps.now(),
        ...row,
      })),
    } as LedgerAction)
    if (!added.ok || added.ids?.length !== rows.length) {
      log.error('execution', `平仓的单没记进台账：${added.ok ? '没有返回订单号' : messageText(added.message)}`)
      return null
    }
    for (const id of added.ids) staged.add(id)
    if (stagingReplacement) {
      stagingReplacement.added.push([...added.ids])
      if (
        added.ids.some((id) => {
          const placed = orderOf(id)
          return placed !== undefined && isStop(placed)
        })
      )
        stagingReplacement.hadStop = true
      persisted.set(`${stagingReplacement.accountId}|${stagingReplacement.instrument}`, stagingReplacement)
      savePlans()
    }
    deps.inflight?.before(added.ids.map((id) => ({ id, accountId: account.id, venue: target.id })))
    return added.ids
  }

  /** 没发出去就结束：state 是 canceled（用户不要了、已经没必要）或 rejected（做不成，界面会弹原因）。 */
  function drop(id: string | null, why: string, state: 'canceled' | 'rejected' = 'rejected') {
    if (id === null) return
    staged.delete(id)
    const order = orderOf(id)
    if (order && isLive(order)) {
      patch(id, { state, endedAt: deps.now(), comment: why.slice(0, 500) })
      log.warn('execution', `${id} ${why}`)
    }
    deps.inflight?.after([id])
  }

  /** ids 里第一张是发出去的那张；有第二张就是同一项里的另一边。 */
  function send(
    when: 'place' | 'protection' | 'released' | 'reverse' | { confirmedSale: Dec },
    ids: readonly string[],
    qty: string,
    { oco, marginMode }: Pick<VenueOrderIn, 'oco' | 'marginMode'> = {},
  ): GatewayResult {
    const order = orderOf(ids[0] ?? '')
    const account = order ? deps.accountOf(order.accountId) : undefined
    const target = account ? deps.venueFor(account) : undefined
    if (!order || !account || !target)
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.plan.sendFailed', message: '无法发送保护单或平仓单，请核对委托记录' },
      )
    const spec = deps.specOn(account, order.instrument)
    if (!spec) {
      for (const id of ids) drop(id, '不认得品种')
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.plan.sendFailed', message: '无法发送保护单或平仓单，请核对委托记录' },
      )
    }
    const tif = TIFS.find((value) => value === (order.tif ?? 'GTC'))
    if (!tif) {
      for (const id of ids) drop(id, '场所不支持原有效期，未恢复')
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.plan.sendFailed', message: '无法发送保护单或平仓单，请核对委托记录' },
      )
    }
    const checked = deps.rules.submit(
      when,
      { target, account, spec },
      {
        instrument: order.instrument,
        side: order.side,
        type: order.type,
        qty,
        price: order.price,
        stopPrice: order.stopPrice,
      },
      { tif, exempt: new Set(ids) },
    )
    if (!checked.ok) {
      for (const id of ids) drop(id, messageText(checked.message))
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.plan.sendFailed', message: '无法发送保护单或平仓单，请核对委托记录' },
      )
    }
    if (order.qty !== qty) patch(order.id, { qty })
    for (const id of ids) staged.delete(id)
    const sent = target.submit(
      {
        id: order.id,
        accountId: account.id,
        ...checked.value,
        ...(order.triggerPxType ? { triggerPxType: order.triggerPxType } : {}),
        parentId: null,
        link: null,
        tif,
        ...(order.ocoGroupId ? { ocoGroupId: order.ocoGroupId } : {}),
        ...(order.closeOnTrigger ? { closeOnTrigger: true } : {}),
        ...(order.reduceOnly ? { reduceOnly: true } : {}),
        ...(oco ? { oco } : {}),
        ...(marginMode ? { marginMode } : {}),
      },
      account,
    )
    if (!sent.ok) for (const id of ids) drop(id, `场所拒绝：${messageText(sent.message)}`)
    else if (!sent.pending) deps.inflight?.after([...ids])
    return sent.ok ? { ...sent, id: order.id, ids: [...ids] } : sent
  }

  // ---- 开始 ----

  /** 前一次的结果还没出来：反手看这个品种所有的市价单（仓位马上要变），现货平仓只看前一次平仓（会卖重）。 */
  function busy(accountId: string, instrument: string, reverse: boolean): GatewayResult | null {
    const same = (item: { accountId: string; instrument: string }) =>
      item.accountId === accountId && item.instrument === instrument
    if (
      ![...tasks.values()].some(same) &&
      !ordersOf(accountId).some(
        (order) => isLive(order) && same(order) && order.type === 'market' && (reverse || order.reduceOnly === true),
      )
    )
      return null
    return reject(
      'position',
      /*i18n*/ {
        id: 'execution.position.resultPending',
        message: '{instrument} 还有一张市价单没有最终结果，等它成交、被拒或撤掉以后再操作',
        values: { instrument },
      },
    )
  }

  function start(task: Omit<Task, 'timer' | 'expired'>) {
    const full: Task = { ...task, timer: null, expired: false }
    tasks.set(task.closeId, full)
    return full
  }

  /** 平仓单已经发出去了：记下成交以后要反向开的那张。 */
  function reverse(
    account: Account,
    target: Venue,
    closeId: string,
    comment: string,
    book: Pick<Task, 'marginMode' | 'shared' | 'hanging'> = {},
  ): string | null {
    const close = orderOf(closeId)!
    const { instrument, side, qty } = close
    for (const order of ordersOf(account.id)) if (order.instrument === instrument) failed.delete(order.id)
    const openId = stage(account, target, [{ instrument, side, qty, comment }])?.[0] ?? null
    if (openId !== null) start({ accountId: account.id, instrument, closeId, openId, phase: 'closing', ...book })
    step()
    return openId
  }

  /** 反手还没走完，用户又点了平仓：不再反向开。返回有没有拦下。 */
  function stay(accountId: string, instrument: string): boolean {
    let stopped = false
    for (const task of tasks.values())
      if (task.openId !== null && task.accountId === accountId && task.instrument === instrument) {
        drop(task.openId, '用户改成平仓，没有反向开仓', 'canceled')
        finish(task)
        stopped = true
      }
    return stopped
  }

  /** 现货平仓：occupying 是占着币的卖单，先撤它们。 */
  function sell(
    account: Account,
    target: Venue,
    instrument: string,
    occupying: readonly Order[],
    size: Dec,
    comment: string,
    confirmed: boolean,
  ): GatewayResult {
    const qty = canon(size)
    const freed = occupying.map(({ id }) => ({ id }))
    const closeId = stage(account, target, [
      { instrument, side: 'sell', qty, reduceOnly: true, comment, ...(freed.length > 0 ? { freed } : {}) },
    ])?.[0]
    if (!closeId) return reject('ledger', /*i18n*/ { id: 'execution.ledger.noOrderId', message: '台账没有返回订单号' })
    const task = start({
      accountId: account.id,
      instrument,
      closeId,
      openId: null,
      phase: 'free',
      sale: { qty: size, held: deps.heldOf(account.id, instrument), confirmed },
    })
    arm(task)
    for (const order of occupying) failed.delete(order.id)
    const requested = new Set<string>()
    const released = deps.release(
      target,
      occupying,
      (order, result) => {
        requested.add(order.id)
        if (!result.ok && isLive(orderOf(order.id) ?? order))
          failed.set(order.id, { why: messageText(result.message), live: true })
      },
      () => {
        step()
        return { ok: true }
      },
    )
    if (!released.ok) {
      for (const { id } of freed)
        if (!requested.has(id) && isLive(orderOf(id)!))
          failed.set(id, { why: messageText(released.message), live: true })
      step()
    }
    deps.changed()
    const close = orderOf(closeId)
    if (!released.ok) {
      const unknown = occupying
        .filter((o) => requested.has(o.id) && !failed.has(o.id) && isLive(orderOf(o.id)!))
        .map((o) => o.id)
      const live = occupying.filter((o) => isLive(orderOf(o.id)!) && !unknown.includes(o.id)).map((o) => o.id)
      const unrestored = occupying
        .filter((o) => !isLive(orderOf(o.id)!) && orderOf(o.id)?.state === 'canceled')
        .map((o) => o.id)
      if (!unknown.length && !unrestored.length) return released
      const message = /*i18n*/ {
        id: 'execution.plan.partial',
        message: '部分完成：{why}。仍在场：{live}。待核实：{unknown}。未恢复（含缺失保护或场所不支持还原）：{missing}',
        values: {
          why: released.message,
          live: live.join(', ') || '—',
          unknown: unknown.join(', ') || '—',
          missing: unrestored.join(', ') || '—',
        },
      }
      log.error('execution', messageText(message))
      return { ...released, message, partial: { unknown, live, unrestored } }
    }
    if (close?.state === 'rejected')
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.position.notSent', message: '没有平仓：{why}', values: { why: close.comment } },
      )
    return { ok: true, id: closeId, ids: [closeId] }
  }

  function arm(task: Task) {
    if (task.timer) clearTimeout(task.timer)
    task.expired = false
    task.timer = setTimeout(() => {
      task.expired = true
      deps.transaction(() => step())
      deps.changed()
    }, STEP_WAIT_MS)
    ;(task.timer as { unref?: () => void }).unref?.()
  }

  function finish(task: Task) {
    if (task.timer) clearTimeout(task.timer)
    tasks.delete(task.closeId)
  }

  // ---- 往下走 ----

  function advance(task: Task) {
    const close = orderOf(task.closeId)
    if (!close) return finish(task)
    if (task.phase === 'free') free(task, close)
    if (task.phase === 'closing') closing(task, close)
    if (task.phase === 'flat') openOpposite(task, close)
    if (task.phase === 'settle') settle(task, close)
  }

  /** 现货：占着币的卖单都撤掉、余额解冻了就卖。 */
  function free(task: Task, close: Order) {
    const give = (why: string, state?: 'canceled') => {
      drop(close.id, why, state)
      task.phase = 'settle'
    }
    // 等的时候用户把平仓单撤了
    if (!isLive(close)) return void (task.phase = 'settle')
    const waiting = (close.freed ?? []).flatMap(({ id }) => {
      const order = orderOf(id)
      return order && (isLive(order) || !booked(order)) ? [order] : []
    })
    if (waiting.length > 0) {
      const why = waiting.map((order) => failed.get(order.id)?.why).find((item) => item !== undefined)
      if (why !== undefined || task.expired) give(`挂着的卖单没撤掉（${why ?? '交易所一直没有确认'}），没有平仓`)
      return
    }
    const account = deps.accountOf(task.accountId)
    const target = account ? deps.venueFor(account) : undefined
    const now = deps.heldOf(task.accountId, task.instrument)
    const held = task.sale ? D.min(task.sale.qty, task.sale.qty.plus(now).minus(task.sale.held)) : now
    if (!account || !target || !held.gt(0)) return give('撤单的时候仓位已经没有了，不用再平', 'canceled')
    const available = availableOf(account, task.instrument)
    if (available?.lt(held) && !task.expired) return
    const qty = available === null ? held : deps.floor(D.min(held, available), task.instrument, task.accountId)
    if (!qty.gt(0)) return give('卖单撤掉以后余额一直没有解冻，没有平仓')
    if (qty.lt(held)) patch(close.id, { lostStop: `余额没有全部解冻，只卖了 ${canon(qty)}` })
    if (task.timer) clearTimeout(task.timer)
    task.timer = null
    task.expired = false
    task.phase = 'closing'
    // 服务用交易所即时余额核实过的数量可以包含期初币。等待时仍扣减仓位变化、按解冻余额封顶。
    send(task.sale?.confirmed ? { confirmedSale: held } : 'released', [close.id], canon(qty))
  }

  function closing(task: Task, before: Order) {
    const close = orderOf(before.id) ?? before
    if (isLive(close) || !booked(close)) return
    if (task.openId === null) {
      task.phase = 'settle'
      return
    }
    if (close.state !== 'filled') {
      drop(task.openId, '平仓没有全部成交，没有反手', 'canceled')
      return finish(task)
    }
    task.phase = 'flat'
    arm(task)
  }

  /** 反手的后一半：仓位确认归零、这个品种一张残留的单都没有，才开。 */
  function openOpposite(task: Task, close: Order) {
    const open = orderOf(task.openId!)
    const account = deps.accountOf(task.accountId)
    if (!open || !account || !isLive(open)) return finish(task)
    const halt = (why: string, was = '仓位已平') => {
      drop(open.id, `${was}，没有反向开仓：${why}`)
      finish(task)
    }
    const held = deps.heldOf(task.accountId, task.instrument)
    if (!task.shared && !held.isZero())
      return halt(`别的单也成交了，现在还有${held.gt(0) ? '多' : '空'} ${canon(held.abs())}`, '平仓单成交了')
    const old = ordersOf(task.accountId).filter(
      (order) =>
        isLive(order) &&
        order.id !== open.id &&
        (task.hanging ? task.hanging.includes(order.id) : !task.shared && order.instrument === task.instrument),
    )
    const stuck = old.find((order) => failed.has(order.id)) ?? (task.expired ? old[0] : undefined)
    if (stuck)
      return halt(
        `${stuck.side === 'buy' ? '买' : '卖'} ${stuck.qty} @ ${stuck.stopPrice ?? stuck.price ?? '市价'} 还挂着（${failed.get(stuck.id)?.why ?? '交易所没有确认撤掉'}）`,
      )
    if (old.length > 0) return
    if (!task.shared && !deps.isFlat(task.accountId, task.instrument, close.createdAt)) {
      if (task.expired) halt('交易所的仓位跟这里记的对不上，可能还有仓位，去看一眼', '平仓单成交了')
      return
    }
    const blocked = deps.openBlock(account, open, close.filledQty)
    if (blocked && !blocked.ok) return halt(messageText(blocked.message))
    finish(task)
    send('reverse', [open.id], close.filledQty, task.marginMode ? { marginMode: task.marginMode } : {})
  }

  /** 交易所报的该币可用余额；没报过余额是 null（按台账持仓来）。 */
  function availableOf(account: Account, instrument: string): Dec | null {
    const spec = (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === instrument)
    const balances = account.venue?.balances
    if (!balances || !spec) return null
    return dec(balances.items.find((item) => item.ccy === spec.base)?.available ?? '0')
  }

  // ---- 没卖掉的，把卖单挂回 ----

  /**
   * 每张撤过的卖单处理一次就从 freed 里拿掉：交易所确认为这次撤掉的按原样挂回；自己触发、成交了的不管；还好好挂着的不用管；
   * 剩下的（不是我们撤掉的、不知道还在不在的）不挂，记下来提醒。
   */
  function settle(task: Task, before: Order) {
    const close = orderOf(before.id) ?? before
    // 卖成了就不挂回：确认框里写的是撤掉，挂回去的以后还会卖，卖的可能是原来就有的币
    const sold = close.state === 'filled' && !close.lostStop
    if (!close.freed || sold) {
      if (close.freed) patch(close.id, { freed: [] })
      return finish(task)
    }
    const account = deps.accountOf(close.accountId)
    const target = account ? deps.venueFor(account) : undefined
    // 没连上时发不出去：等连上、对过账再挂
    if (!account || !target || !target.check(account).ok) return
    const mine = ordersOf(close.accountId)
    const groups = new Map<string, { order: Order; freed: Freed }[]>()
    for (const freed of close.freed) {
      const order = mine.find((item) => item.id === freed.id)
      if (!order) continue
      const key = sellGroup(order)
      groups.set(key, [...(groups.get(key) ?? []), { order, freed }])
    }
    const left: Freed[] = []
    const back: Order[][] = []
    let lost: string | null = null
    for (const group of groups.values()) {
      const live = group.filter(({ order }) => isLive(order))
      const unsure = live.find(({ order }) => failed.get(order.id)?.live !== true)
      if (unsure) {
        const why = failed.get(unsure.order.id)?.why
        // 撤单还没有结果：等；重启以后不知道当时撤成没有，等它自己有结果
        if (why === undefined && !task.expired) left.push(...group.map(({ freed }) => freed))
        else lost = `不知道原来的卖单 ${unsure.order.id} 还在不在（${why ?? '撤单没有回话'}）`
      } else if (live.length === 0 && group.every(({ order }) => dec(order.filledQty).isZero())) {
        const known = group.some(({ order }) => failed.has(order.id))
        if (group.every(({ freed }) => freed.gone)) back.push(group.map(({ order }) => order))
        // 撤销的推送比撤单的回话先到：等回话说清是不是我们撤的
        else if (!known && !task.expired) left.push(...group.map(({ freed }) => freed))
        else lost = '交易所没有确认原来的卖单是我们撤掉的'
      } else if (live.length === 0 && !group.some(({ order }) => order.state === 'filled'))
        lost = '原来的卖单已经触发、成交了一部分，剩下的撤掉了'
    }
    // 先记下处理过了再挂：同步回报会再进来
    patch(close.id, { freed: left, ...(lost === null ? {} : { lostStop: lost }) })
    const allocation = new Map(
      back.map((group) => [
        group,
        sellReservation(mine, close.accountId, close.instrument, (order) => group.includes(order)).qty,
      ]),
    )
    let room = deps
      .heldOf(close.accountId, close.instrument)
      .minus(sellReservation(mine, close.accountId, close.instrument, isLive).qty)
    // 余额可能还没扣掉刚卖出的。平仓量和撤单时释放的量都是原持仓的下界，不能只从保护量扣成交。
    const spec = deps.specOn(account, close.instrument)
    const coin = account.venue?.balances?.items.find((item) => item.ccy === spec?.base)
    if (spec && coin) {
      const freedQty = [...allocation.values()].reduce((sum, qty) => sum.plus(qty), ZERO)
      const reserved = deps.rules.spotReserved(account.id, spec.base, mine, true)
      room = D.min(
        dec(coin.available).minus(reserved.qty),
        dec(coin.cash ?? coin.equity).minus(reserved.total),
        D.max(room, D.max(freedQty, dec(close.qty)).minus(close.filledQty)),
      )
    }
    // 先给止损预留实际有效量，仍按撤单的逆序恢复。
    let available = room
    for (const group of [...back].sort((a, b) => Number(b.some(isStop)) - Number(a.some(isStop)))) {
      const wanted = allocation.get(group)!
      // 原量能全挂回就照原量；剩得不够时余额可能带零头，先取整，不然交易所不收
      const qty = available.gte(wanted) ? wanted : deps.floor(available, close.instrument, close.accountId)
      allocation.set(group, qty)
      available = available.minus(qty)
    }
    for (const group of back.reverse()) {
      const qty = allocation.get(group)!
      if (qty.lte(0) && dec(close.filledQty).gt(0) && !group.some(isStop)) continue
      if (!qty.gt(0) || !hangBack(account, target, group, canon(qty)).ok) {
        lost = [lost, '部分完成，未恢复原卖单 ' + group.map((o) => o.id).join('、')].filter(Boolean).join('。')
        patch(close.id, { lostStop: lost })
        log.error('execution', lost)
        continue
      }
    }
    if (left.length === 0) finish(task)
    else if (!task.timer) arm(task)
  }

  /** 按原样挂回：同一项里的止盈止损还是一项（二选一），单独的一张还是单独的一张。 */
  function hangBack(account: Account, target: Venue, group: readonly Order[], qty: string): GatewayResult {
    // 重启时可能接回旧版本已经撤掉的卖单。
    if (!group.every(deps.canRebuild))
      return {
        ok: false,
        code: 'venue',
        message: { id: 'execution.exits.noRebuild', message: '原来的保护单已经不能照原样挂回' },
      }
    // 交易所按第一张的客户端号认这一项，有止盈是止盈那张（跟随单挂的一样）
    const legs = [...group].sort((a, b) => Number(isStop(a)) - Number(isStop(b)))
    const native = legs.length > 1 || (legs[0]!.exchangeOrderId ?? '').startsWith('bracket:')
    const ids = stage(
      account,
      target,
      legs.map((old) => {
        const mark = exitLegOf(old)
        return {
          instrument: old.instrument,
          side: old.side,
          type: old.type,
          qty,
          price: old.price,
          stopPrice: old.stopPrice,
          ...(old.triggerPxType ? { triggerPxType: old.triggerPxType } : {}),
          reduceOnly: old.reduceOnly,
          freed: [{ id: old.id }],
          parentId: old.parentId,
          by: old.by,
          intentId: old.intentId,
          tif: old.tif ?? 'GTC',
          ocoGroupId: old.ocoGroupId,
          closeOnTrigger: old.closeOnTrigger,
          ...(mark ? { exit: mark } : {}),
          comment: old.comment,
        }
      }),
    )
    if (!ids) return reject('ledger', /*i18n*/ { id: 'execution.plan.restoreFailed', message: '原单未能重新登记' })
    const sent = sendGroup(ids, qty, native)
    if (sent.ok)
      log.warn('execution', `原来的委托 ${group.map((order) => order.id).join('、')} 挂回：${ids.join('、')}`)
    return sent
  }

  /** 两条腿共用领头单的客户端号，撤单和查单都按这组号找。 */
  function sendGroup(ids: string[], qty: string, native: boolean): GatewayResult {
    if (native) {
      const linked = write({
        type: 'order.update',
        updates: ids.map((id) => ({ id, patch: { exchangeOrderId: `bracket:${ids[0]}:oco` } })),
      })
      if (!linked.ok) {
        for (const id of ids) drop(id, messageText(linked.message))
        return reject('ledger', linked.message)
      }
    }
    const legs = ids.map((id) => orderOf(id)!)
    const oco: NonNullable<VenueOrderIn['oco']> = {}
    if (native)
      for (const leg of legs) {
        const trigger = leg.triggerPxType ? { triggerPxType: leg.triggerPxType } : {}
        if (isStop(leg)) oco.stopLoss = { id: leg.id, stopPrice: leg.stopPrice!, ...trigger }
        else oco.takeProfit = { id: leg.id, price: leg.price!, ...trigger }
      }
    return send(exitLegOf(legs[0]!) ? 'protection' : 'place', ids, qty, native ? { oco } : {})
  }

  /**
   * 换档先挂新的，场所确认挂上了才撤旧的：中途断线、重启、被拒，仓位上始终有止损。
   * 两套同时挂着时加起来比仓位大没关系，都是只减仓，触发时按仓位截断。每次只发一组，等回执再推进。
   */
  type Replacement = {
    plan: PersistedReplacement
    next?: (update: VenueUpdate) => void
    resolve: (result: GatewayResult) => void
    timer?: ReturnType<typeof setTimeout>
  }
  const replacements = new Map<string, Replacement>()
  const completions = new WeakMap<GatewayResult, Promise<GatewayResult>>()
  const NO_STOP_WARNING = '换止损期间新旧止损均已不在交易所，当前仓位没有止损，请立即核对并重设'
  const unitLive = (ids: readonly string[]) => ids.length > 0 && ids.every(isOrderLive)
  const oldComplete = (plan: PersistedReplacement) => plan.old.length > 0 && plan.old.every(unitLive)
  const newComplete = (plan: PersistedReplacement) =>
    plan.total > 0 && plan.added.length === plan.total && plan.added.every(unitLive)
  const liveUnitsOf = (units: readonly string[][]): Order[][] =>
    units
      .map((ids) => ids.map(orderOf).filter((o): o is Order => o !== undefined && isLive(o)))
      .filter((unit) => unit.length > 0)
  const planHasOrder = (plan: PersistedReplacement, orderId: string) =>
    plan.old.some((u) => u.includes(orderId)) || plan.added.some((u) => u.includes(orderId))
  function warnIfUnprotected(plan: PersistedReplacement) {
    if (!plan.hadStop) return
    if (deps.heldOf(plan.accountId, plan.instrument).isZero()) return
    const hasOtherStop = ordersOf(plan.accountId).some(
      (order) => order.instrument === plan.instrument && isLive(order) && isStop(order),
    )
    if (hasOtherStop) return
    const endedStops = [...new Set([...plan.added.flat(), ...plan.old.flat()])]
      .map(orderOf)
      .filter((order): order is Order => order !== undefined && !isLive(order) && isStop(order))
      .sort((a, b) => (b.endedAt ?? b.createdAt) - (a.endedAt ?? a.createdAt) || b.createdAt - a.createdAt)
    const ended = endedStops[0]
    if (ended && !ended.lostStop) patch(ended.id, { lostStop: NO_STOP_WARNING })
    log.error('execution', `${plan.instrument} ${NO_STOP_WARNING}`)
  }
  /** 场所上一起撤的是一项：同一张算法单的两条腿撤一次就都没了；网关代管的止盈、止损是两张独立的单，各撤各的。 */
  function venueUnits(orders: readonly Order[]): Order[][] {
    const units = new Map<string, Order[]>()
    for (const order of orders) {
      const key = order.exchangeOrderId?.startsWith('bracket:') ? order.exchangeOrderId : order.id
      units.set(key, [...(units.get(key) ?? []), order])
    }
    return [...units.values()]
  }
  function replace(
    account: Account,
    target: Venue,
    instrument: string,
    previous: readonly Order[],
    adds: (() => GatewayResult)[],
    /** 还能照原计划往下换。 */
    valid: () => boolean,
  ): GatewayResult {
    const key = `${account.id}|${instrument}`
    const oldUnits = venueUnits(previous)
    const plan: PersistedReplacement = {
      accountId: account.id,
      instrument,
      old: oldUnits.map((unit) => unit.map((order) => order.id)),
      total: adds.length,
      added: [],
      direction: 'placing',
      hadStop: previous.some(isStop),
    }
    let failure: Message | undefined
    let result: GatewayResult = { ok: true, pending: true }
    let resolve!: (result: GatewayResult) => void
    const promise = new Promise<GatewayResult>((done) => {
      resolve = done
    })
    const job: Replacement = { plan, resolve }
    completions.set(result, promise)
    replacements.set(key, job)
    function resolveResult(unknown: string[]) {
      if (!failure) {
        result = { ok: true }
        resolve(result)
        return
      }
      const live = [...new Set([...plan.old.flat(), ...plan.added.flat()])].filter(isOrderLive)
      const message = /*i18n*/ {
        id: 'execution.levels.partial',
        message: '没换完：{why}。现在挂着的保护单：{live}。待核实：{unknown}',
        values: { why: failure, live: live.join(', ') || '—', unknown: unknown.join(', ') || '—' },
      }
      result = { ...reject('venue', message), partial: { live, unknown, unrestored: [] } }
      resolve(result)
      log.error('execution', messageText(message))
    }
    function concludePlan(unknown: string[]) {
      if (job.timer) clearTimeout(job.timer)
      replacements.delete(key)
      const liveOld = liveUnitsOf(plan.old)
      const liveAdded = liveUnitsOf(plan.added)
      if (liveOld.length > 0 && liveAdded.length > 0) {
        persisted.set(key, plan)
        needsVerify.add(key)
        savePlans()
      } else {
        if (liveOld.length === 0 && liveAdded.length === 0) warnIfUnprotected(plan)
        needsVerify.delete(key)
        if (persisted.delete(key)) savePlans()
      }
      deps.sweep()
      resolveResult(unknown)
    }
    function finishPlan(unknown: string[] = []) {
      const liveOld = liveUnitsOf(plan.old)
      const liveAdded = liveUnitsOf(plan.added)
      const oneSide = (liveOld.length === 0) !== (liveAdded.length === 0)
      if (!oneSide || !plan.hadStop || plan.added.length === 0) return concludePlan(unknown)
      const surviving = [...liveOld.flat(), ...liveAdded.flat()].map((o) => o.id)
      if (!target.verify || !deps.inflight?.unverified || !deps.isUnverified) return concludePlan(unknown)
      if (job.timer) clearTimeout(job.timer)
      // 撤完一边、删计划前先向交易所核实留下的那组，防止用户手动撤单的推送晚到而漏报无止损
      persisted.set(key, plan)
      savePlans()
      if (!target.check(account).ok) {
        replacements.delete(key)
        needsVerify.add(key)
        deps.inflight.unverified(surviving)
        deps.sweep()
        resolveResult(unknown)
        return
      }
      const outstanding = new Set(surviving)
      const missing = surviving.filter((id) => deps.isUnverified?.(id) !== true)
      if (missing.length > 0) deps.inflight.unverified(missing)
      const finalizeIfReady = () => {
        if (!replacements.has(key)) return true
        for (const id of outstanding) if (!isOrderLive(id)) outstanding.delete(id)
        if (outstanding.size > 0) return false
        const stale = surviving.filter((id) => !isOrderLive(id) && deps.isUnverified?.(id) === true)
        if (stale.length > 0) deps.inflight?.after(stale)
        concludePlan(unknown)
        return true
      }
      const verifyTimedOut = () => {
        if (!replacements.has(key)) return
        replacements.delete(key)
        needsVerify.add(key)
        persisted.set(key, plan)
        savePlans()
        deps.sweep()
        if (!failure) failure = /*i18n*/ { id: 'execution.levels.unknown', message: '场所未确认，已停止换档' }
        resolveResult([...new Set([...unknown, ...outstanding])])
      }
      job.timer = setTimeout(() => deps.transaction(verifyTimedOut), STEP_WAIT_MS)
      ;(job.timer as { unref?: () => void }).unref?.()
      job.next = (update) => {
        for (const id of update.settled ?? []) outstanding.delete(id)
        finalizeIfReady()
      }
      target.verify()
      for (const id of outstanding) if (deps.isUnverified?.(id) !== true) outstanding.delete(id)
      finalizeIfReady()
    }
    function waitFor(ids: string[], cancel: boolean, done: () => void, refused: (why: Message) => void) {
      const outstanding = new Set(ids)
      const uncertain = () => {
        failure = /*i18n*/ { id: 'execution.levels.unknown', message: '场所未确认，已停止换档' }
        if (plan.direction === 'placing') plan.direction = 'rollback'
        if (cancel && ids[0]) scheduleRetry(ids[0])
        finishPlan([...outstanding])
      }
      job.timer = setTimeout(() => deps.transaction(uncertain), STEP_WAIT_MS)
      ;(job.timer as { unref?: () => void }).unref?.()
      job.next = (update) => {
        const failedCancel = cancel && update.cancelFailed?.find((item) => outstanding.has(item.orderId))
        if (failedCancel) {
          if (!failedCancel.live) return uncertain()
          clearTimeout(job.timer)
          return refused(
            /*i18n*/ {
              id: 'execution.levels.cancelFailed',
              message: '撤单失败：{why}',
              values: { why: failedCancel.why },
            },
          )
        }
        for (const id of (cancel ? update.cancelConfirmed : update.settled) ?? []) outstanding.delete(id)
        if (outstanding.size) return
        clearTimeout(job.timer)
        const rows = ids.map(orderOf)
        if (cancel && !rows.every((row) => row?.state === 'canceled' && dec(row.filledQty).isZero())) return uncertain()
        if (!cancel && !rows.every((row) => row && isLive(row))) {
          if (!rows.every((row) => row?.state === 'rejected')) return uncertain()
          return refused(/*i18n*/ { id: 'execution.levels.rejected', message: '场所拒绝了保护单' })
        }
        done()
      }
    }
    function advancePlan() {
      if (!failure && !valid()) {
        failure = /*i18n*/ { id: 'execution.levels.changed', message: '换档期间仓位或交易权限已变，请核对保护单' }
        if (plan.direction === 'placing') {
          plan.direction = 'rollback'
          if (persisted.has(key)) savePlans()
        }
      }
      const fail = (why: Message) => {
        const again = failure !== undefined
        failure = why
        if (plan.direction === 'placing') {
          plan.direction = 'rollback'
          if (persisted.has(key)) savePlans()
        }
        if (again) finishPlan()
        else advancePlan()
      }
      if (!failure && adds.length) {
        let sent: GatewayResult
        stagingReplacement = plan
        try {
          sent = adds.shift()!()
        } finally {
          stagingReplacement = null
        }
        if (!sent.ok) return fail(sent.message)
        const ids = sent.ids ?? [sent.id!]
        const done = () => advancePlan()
        if (sent.pending) waitFor(ids, false, done, fail)
        else done()
        return
      }
      if (!failure) {
        // 统一规则 1：撤旧止损之前，新的一整套必须完整在场；若中途已被撤残，切回退回方向
        if (!newComplete(plan)) {
          failure = /*i18n*/ { id: 'execution.levels.unknown', message: '场所未确认，已停止换档' }
          if (plan.direction === 'placing') {
            plan.direction = 'rollback'
            if (persisted.has(key)) savePlans()
          }
        } else {
          if (plan.direction !== 'commit') {
            plan.direction = 'commit'
            persisted.set(key, plan)
            savePlans()
          }
          const unit = liveUnitsOf(plan.old)[0]
          if (!unit) return finishPlan()
          const cancelLead = unit[0]!
          waitFor(
            unit.map((o) => o.id),
            true,
            advancePlan,
            (why) => {
              scheduleRetry(cancelLead.id)
              fail(why)
            },
          )
          const sent = deps.release(
            target,
            [cancelLead],
            () => {},
            () => ({ ok: true }),
          )
          if (!sent.ok) {
            clearTimeout(job.timer)
            scheduleRetry(cancelLead.id)
            fail(sent.message)
          }
          return
        }
      }
      // 已提交后遇错（如撤旧单失败）：交给持久化恢复先向交易所核实再决定，不盲撤新单
      if (plan.direction === 'commit') return finishPlan()
      if (plan.direction !== 'rollback') {
        plan.direction = 'rollback'
        if (persisted.has(key)) savePlans()
      }
      // 统一规则 1 & 2：退回只撤新单、绝不撤旧单；且撤新单前旧止损必须完整在场
      if (!oldComplete(plan)) return finishPlan()
      const unit = liveUnitsOf(plan.added).at(-1)
      if (!unit) return finishPlan()
      const cancelLead = unit[0]!
      waitFor(
        unit.map((o) => o.id),
        true,
        advancePlan,
        (why) => {
          scheduleRetry(cancelLead.id)
          fail(why)
        },
      )
      const sent = deps.release(
        target,
        [cancelLead],
        () => {},
        () => ({ ok: true }),
      )
      if (!sent.ok) {
        clearTimeout(job.timer)
        scheduleRetry(cancelLead.id)
        fail(sent.message)
      }
    }
    advancePlan()
    return result
  }

  /**
   * 断线处理：中止进行中的换档并落盘（未提交的切回退回方向），把新旧活跃保护单全部标待核实，
   * 重连后与重启走完全同一条核实与恢复路径。
   */
  function onDisconnect(accountId: string) {
    for (const [key, job] of replacements) {
      if (job.plan.accountId !== accountId) continue
      if (job.timer) clearTimeout(job.timer)
      replacements.delete(key)
      if (job.plan.direction === 'placing') job.plan.direction = 'rollback'
      if (job.plan.added.length > 0) {
        persisted.set(key, job.plan)
        savePlans()
      }
      job.resolve(reject('venue', /*i18n*/ { id: 'execution.levels.stopped', message: '换档中断，请核对保护单' }))
    }
    for (const [key, plan] of persisted) {
      if (plan.accountId !== accountId) continue
      const ids = [...new Set([...plan.old.flat(), ...plan.added.flat()])]
      for (const id of ids) {
        recovering.delete(id)
        retryAfter.delete(id)
      }
      needsVerify.add(key)
      const liveIds = ids.filter(isOrderLive)
      if (liveIds.length > 0) deps.inflight?.unverified?.(liveIds)
    }
  }

  /**
   * 重启或断线后按统一不变式收尾未完成的换档（#3651）：
   * 1. 撤任何一张单之前，新旧活跃保护单都必须刚向交易所核实过；确认不了就两张都留着。
   * 2. 只有方向是 commit 且新组完整在场时才撤旧单；退回方向（rollback / placing）或新组残缺时，
   *    只在旧组完整在场时撤新单，绝不撤旧单、绝不让止损更松。
   * 3. 两组都已不在交易所（用户手动撤光）且仍有仓位时，明确标出仓位没有止损（lostStop）。
   */
  function recoverReplacements() {
    for (const id of recovering) {
      const order = orderOf(id)
      if (!order || !isLive(order)) {
        recovering.delete(id)
        retryAfter.delete(id)
        for (const [key, plan] of persisted)
          if (planHasOrder(plan, id) && (liveUnitsOf(plan.old).length > 0 || liveUnitsOf(plan.added).length > 0))
            needsVerify.add(key)
      }
    }
    const clearPlan = (key: string, plan: PersistedReplacement) => {
      for (const id of [...plan.old.flat(), ...plan.added.flat()]) {
        recovering.delete(id)
        retryAfter.delete(id)
      }
      needsVerify.delete(key)
      persisted.delete(key)
      savePlans()
      deps.sweep()
    }
    for (const [key, plan] of persisted) {
      if (replacements.has(key)) continue
      const account = deps.accountOf(plan.accountId)
      if (!account) {
        clearPlan(key, plan)
        continue
      }
      const target = deps.venueFor(account)
      if (!target || !target.check(account).ok || (account.venue && !account.venue.baselined)) continue
      const planIds = [...new Set([...plan.old.flat(), ...plan.added.flat()])]
      const staleUnverified = planIds.filter((id) => !isOrderLive(id) && deps.isUnverified?.(id) === true)
      if (staleUnverified.length > 0) deps.inflight?.after(staleUnverified)
      const liveOld = liveUnitsOf(plan.old)
      const liveAdded = liveUnitsOf(plan.added)
      const liveIds = [...liveOld.flat(), ...liveAdded.flat()].map((o) => o.id)
      if (needsVerify.has(key)) {
        const waiting =
          liveOld.length > 0 &&
          liveAdded.length > 0 &&
          liveIds.some((id) => {
            const wait = retryAfter.get(id)
            return wait !== undefined && deps.now() < wait.at
          })
        if (waiting) continue
        needsVerify.delete(key)
        if (liveIds.length > 0 && target.verify && deps.inflight?.unverified && deps.isUnverified) {
          const missing = liveIds.filter((id) => deps.isUnverified?.(id) !== true)
          if (missing.length > 0) deps.inflight.unverified(missing)
          target.verify()
          if (liveIds.some((id) => deps.isUnverified?.(id) === true)) continue
        }
      }
      if (liveIds.some((id) => deps.isUnverified?.(id) === true)) continue
      const verifiedOld = liveUnitsOf(plan.old)
      const verifiedAdded = liveUnitsOf(plan.added)
      if (verifiedOld.length === 0 && verifiedAdded.length === 0) {
        warnIfUnprotected(plan)
        clearPlan(key, plan)
        continue
      }
      if (verifiedOld.length === 0 || verifiedAdded.length === 0) {
        // 另一边若仍有在途撤单，等撤单回执回来再收计划；若最后那组也随之撤掉，才能及时记下无止损告警
        if ([...verifiedOld.flat(), ...verifiedAdded.flat()].some((order) => recovering.has(order.id))) continue
        clearPlan(key, plan)
        continue
      }
      const oldOk = oldComplete(plan)
      const newOk = newComplete(plan)
      let toCancel: Order[] | undefined
      if (plan.direction === 'commit' && newOk) {
        toCancel = verifiedOld[0]
      } else if (oldOk && (plan.direction !== 'commit' || !newOk)) {
        if (plan.direction !== 'rollback') {
          plan.direction = 'rollback'
          savePlans()
        }
        toCancel = verifiedAdded[0]
      } else {
        const oldText = verifiedOld
          .flat()
          .map((o) => o.id)
          .join('、')
        const newText = verifiedAdded
          .flat()
          .map((o) => o.id)
          .join('、')
        log.error(
          'execution',
          `换档恢复中止（${plan.instrument}）：新旧保护单均不满足安全撤单条件，保留现有挂单（旧：${oldText}；新：${newText}）`,
        )
        clearPlan(key, plan)
        continue
      }
      if (!toCancel) continue
      const lead = toCancel[0]!
      if (recovering.has(lead.id)) continue
      const wait = retryAfter.get(lead.id)
      if (wait && deps.now() < wait.at) continue
      recovering.add(lead.id)
      const sent = deps.release(
        target,
        [lead],
        () => {},
        () => ({ ok: true }),
      )
      if (!sent.ok) {
        recovering.delete(lead.id)
        scheduleRetry(lead.id)
        needsVerify.add(key)
      } else {
        const after = orderOf(lead.id)
        if (!after || !isLive(after)) {
          recovering.delete(lead.id)
          retryAfter.delete(lead.id)
          if (liveUnitsOf(plan.old).length > 0 || liveUnitsOf(plan.added).length > 0) needsVerify.add(key)
          again = true
        }
      }
    }
  }

  // ---- 推进 ----

  let running = false
  let again = false
  /** 台账有了变化就调：等着的往下走一步。场所同步回报会再进来，不重入，跑完再看一遍。 */
  function step() {
    if (running) {
      again = true
      return
    }
    running = true
    try {
      do {
        again = false
        // 服务停在半路上的现货平仓：卖单有了结果就接着处理当时撤掉的卖单
        for (const order of ordersOf())
          if (order.type === 'market' && order.freed && !tasks.has(order.id))
            start({
              accountId: order.accountId,
              instrument: order.instrument,
              closeId: order.id,
              openId: null,
              phase: 'closing',
            })
        for (const task of tasks.values()) advance(task)
        recoverReplacements()
      } while (again)
    } finally {
      running = false
    }
  }

  return {
    replace,
    onDisconnect,
    completion: (result: GatewayResult) => completions.get(result),
    replacing: (accountId: string, instrument: string) =>
      replacements.has(`${accountId}|${instrument}`) || persisted.has(`${accountId}|${instrument}`),
    submitGroup(account: Account, target: Venue, rows: Parameters<typeof stage>[2]): GatewayResult {
      const ids = stage(account, target, rows)
      if (!ids) return reject('ledger', /*i18n*/ { id: 'execution.plan.stageFailed', message: '保护单未能登记' })
      // 只有一边也走止盈止损单：OKX 的计划单不收只减仓（51205，2026-12-29 模拟盘实测）
      return sendGroup(ids, rows[0]!.qty, true)
    },
    busy,
    reverse,
    stay,
    sell,
    step,
    /** 有平仓、反手或重启后的换档清理还没走完。 */
    active: () => tasks.size > 0 || persisted.size > 0,
    booked,
    isStaged: (id: string) => staged.has(id),
    /** 还没发出去的单直接在台账里撤掉。 */
    dropStaged(id: string, why: string): GatewayResult {
      drop(id, why, 'canceled')
      step()
      return { ok: true, id }
    },
    /** 撤单的结果：没撤成的记下原因；交易所确认撤掉的记到要它让出币的那张平仓单上。 */
    note(update: Partial<VenueUpdate>) {
      for (const job of replacements.values()) job.next?.({ fills: [], orders: [], ...update })
      for (const { orderId, ...why } of update.cancelFailed ?? []) {
        failed.set(orderId, why)
        if (recovering.delete(orderId)) {
          if (isOrderLive(orderId)) scheduleRetry(orderId)
          for (const [key, plan] of persisted) if (planHasOrder(plan, orderId)) needsVerify.add(key)
        }
      }
      const gone = new Set(update.cancelConfirmed)
      for (const id of gone) {
        const wasRecovering = recovering.delete(id)
        retryAfter.delete(id)
        if (wasRecovering)
          for (const [key, plan] of persisted)
            if (planHasOrder(plan, id) && (liveUnitsOf(plan.old).length > 0 || liveUnitsOf(plan.added).length > 0))
              needsVerify.add(key)
      }
      if (gone.size === 0) return
      for (const { closeId } of tasks.values()) {
        const freed = orderOf(closeId)?.freed
        if (freed?.some((item) => gone.has(item.id)))
          patch(closeId, { freed: freed.map((item) => (gone.has(item.id) ? { ...item, gone: true } : item)) })
      }
    },
    dispose() {
      for (const task of tasks.values()) if (task.timer) clearTimeout(task.timer)
      for (const job of replacements.values()) {
        if (job.timer) clearTimeout(job.timer)
        job.resolve(reject('unknown', /*i18n*/ { id: 'execution.levels.stopped', message: '换档中断，请核对保护单' }))
      }
      replacements.clear()
      recovering.clear()
      retryAfter.clear()
      needsVerify.clear()
      tasks.clear()
    },
  }
}
