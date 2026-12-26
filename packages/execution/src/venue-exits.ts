// SPDX-License-Identifier: AGPL-3.0-only
// 交易所账户的平仓、反手里要等回报的那几步（只有 gateway.ts 引它）。交易所的「已发出」不是「已成交」，所以：
// - 反手分两张单：先用只减仓的市价单平掉，成交了、旧的止盈止损也撤干净了，再开反向仓。任何一步没成都停在原地，不会多开。
// - 现货平仓：止损冻结着币，只能先撤止损，等撤成、余额解冻再卖；没卖掉就按原价把止损挂回。
// 要发的单先在台账里记成挂着（staged），所以重启后找得到：没发出去的按「待核实」核实成未送达，撤掉的止损从平仓单的 freed 挂回。
/* oxlint-disable katana-i18n/no-cjk-literal -- 这个文件里的中文字面量写进订单备注与日志，是存档文字，不随界面语言变；给用户看的话都是带 i18n 注释的 Message */
import {
  canon,
  D,
  dec,
  guardedQty,
  legComment,
  messageText,
  PROTECTION_TAG,
  type Account,
  type Dec,
  type InstrumentSpec,
  type Ledger,
  type LedgerAction,
  type LedgerResult,
  type Logger,
  type Order,
  type Side,
  type Trade,
} from '@katanaview/ledger'
import { reject, type GatewayResult, type Venue, type VenueUpdate } from './types.ts'

/** 撤单确认、余额解冻最多各等这么久：等不到就不往下做，写明原因。 */
const STEP_WAIT_MS = 10_000
/** 平仓结束这么久以后止损才没的，跟这次平仓无关（用户自己撤的），不挂回。 */
const RESTORE_WINDOW_MS = 60_000

export type VenueExitsDeps = {
  ledger: Ledger
  write: (request: LedgerAction) => LedgerResult
  transaction: <T>(run: () => T) => T
  inflight?: {
    before: (orders: { id: string; accountId: string; venue: string }[]) => void
    after: (ids: string[]) => void
  }
  now: () => number
  log: Logger
  accountOf: (id: string) => Account | undefined
  venueFor: (account: Account) => Venue | undefined
  ordersOf: (accountId?: string) => Order[]
  isLive: (order: Order) => boolean
  /** 按数量步长取整后的净持仓。 */
  heldOf: (accountId: string, instrument: string) => Dec
  cancel: (order: Order) => GatewayResult
  /** 只会减仓的单（止盈止损、只减仓的单）：平仓时留着也开不出反向仓。 */
  exitsOf: (accountId: string, instrument: string) => ReadonlySet<string>
  /** 发平仓单之前再校验一遍；own 是这次自己先记下的单，不算进占用。null 是可以发。 */
  closeBlock: (account: Account, order: Order, qty: string, own: ReadonlySet<string>) => GatewayResult | null
  /** 开反向仓之前再过一遍锁、风控、保证金。null 是可以发。 */
  openBlock: (account: Account, order: Order, qty: string) => GatewayResult | null
  changed: () => void
}

type Task = {
  accountId: string
  instrument: string
  closeId: string
  openId: string | null
  spot: boolean
  /** clear 等挂单撤干净，thaw 等余额解冻，closing 等平仓单的结果，flat 等旧的止盈止损撤干净。 */
  phase: 'clear' | 'thaw' | 'closing' | 'flat'
  waiting: string[]
  /** 开始时就在的单，和这次自己的两张。等撤单时冒出来的别的单要另外看。 */
  known: ReadonlySet<string>
  timer: ReturnType<typeof setTimeout> | null
  expired: boolean
}

const isStop = (order: Pick<Order, 'type'>) => order.type === 'stop' || order.type === 'stop_limit'

export function createVenueExits(deps: VenueExitsDeps) {
  const { ledger, write, log, ordersOf, isLive } = deps
  const tasks = new Map<string, Task>()
  /** 记进台账、还没发给场所的单。 */
  const staged = new Set<string>()
  const failedCancels = new Map<string, string>()
  /** 用户自己撤的单：不替他挂回。 */
  const letGo = new Set<string>()

  const orderOf = (id: string) => ordersOf().find((order) => order.id === id)
  const tradesOf = (accountId: string, instrument: string) =>
    ledger.queryAll({ kind: 'trades', account: accountId, instrument }) as Trade[]
  /** 委托报的成交量是不是都已经记成成交：没记全时台账的仓位还不是真的。 */
  const booked = (order: Order): boolean =>
    dec(order.filledQty).isZero() ||
    tradesOf(order.accountId, order.instrument)
      .filter((trade) => trade.orderId === order.id)
      .reduce((sum, trade) => sum.plus(dec(trade.qty)), dec('0'))
      .gte(dec(order.filledQty))

  /** 止损该挂回的都处理过的平仓单。重启后只看没卖掉、之后也没再下过单的：服务可能正好停在撤了止损、还没挂回的那一步。 */
  const finishing = new Set(
    ordersOf()
      .filter(
        (order, _, all) =>
          order.freed &&
          order.endedAt !== null &&
          (order.state === 'filled' ||
            all.some(
              (later) =>
                later.accountId === order.accountId &&
                later.instrument === order.instrument &&
                later.id !== order.id &&
                later.createdAt >= order.endedAt!,
            )),
      )
      .map((order) => order.id),
  )

  // ---- 记下、发出、作废 ----

  function stage(
    account: Account,
    target: Venue,
    input: { instrument: string; side: Side; qty: string } & Record<string, unknown>,
  ) {
    const added = write({
      type: 'order.add',
      account: account.id,
      orders: [
        {
          type: 'market' as const,
          tif: 'GTC',
          state: 'working' as const,
          createdAt: target.now(account) ?? deps.now(),
          ...input,
        },
      ],
    } as LedgerAction)
    if (!added.ok || !added.ids?.[0]) {
      log.error('execution', `平仓的单没记进台账：${added.ok ? '没有返回订单号' : messageText(added.message)}`)
      return null
    }
    staged.add(added.ids[0])
    deps.inflight?.before([{ id: added.ids[0], accountId: account.id, venue: target.id }])
    return added.ids[0]
  }

  /** 没发出去就结束：state 是 canceled（用户不要了、已经没必要）或 rejected（做不成，界面会弹原因）。 */
  function drop(id: string | null, why: string, state: 'canceled' | 'rejected' = 'rejected') {
    if (id === null) return
    staged.delete(id)
    const order = orderOf(id)
    if (order && isLive(order)) {
      write({ type: 'order.update', updates: [{ id, patch: { state, endedAt: deps.now(), comment: why } }] })
      log.warn('execution', `${id} ${why}`)
    }
    deps.inflight?.after([id])
  }

  function send(id: string, qty: string): boolean {
    const order = orderOf(id)
    const account = order ? deps.accountOf(order.accountId) : undefined
    const target = account ? deps.venueFor(account) : undefined
    if (!order || !account || !target) return false
    if (order.qty !== qty) write({ type: 'order.update', updates: [{ id, patch: { qty } }] })
    staged.delete(id)
    const sent = target.submit(
      {
        id,
        accountId: account.id,
        instrument: order.instrument,
        side: order.side,
        type: order.type,
        qty,
        price: order.price,
        stopPrice: order.stopPrice,
        ...(order.triggerPxType ? { triggerPxType: order.triggerPxType } : {}),
        parentId: null,
        link: null,
        tif: 'GTC',
        ...(order.reduceOnly ? { reduceOnly: true } : {}),
      },
      account,
    )
    if (!sent.ok) {
      drop(id, `场所拒绝：${messageText(sent.message)}`)
      return false
    }
    if (!sent.pending) deps.inflight?.after([id])
    return true
  }

  // ---- 一次平仓或反手 ----

  /**
   * 这个品种还有没有最终结果的市价单：有的话仓位马上要变，再反手会按旧仓位算。平仓只减仓，不会开反，
   * 只等前一次平仓、反手，不让一张没回话的开仓单挡住离场。
   */
  function busy(accountId: string, instrument: string, reverse: boolean): GatewayResult | null {
    const waits = (order: Order) =>
      isLive(order) &&
      order.instrument === instrument &&
      order.type === 'market' &&
      (reverse || order.reduceOnly === true || staged.has(order.id))
    if (!ordersOf(accountId).some(waits)) return null
    return reject(
      'position',
      /*i18n*/ {
        id: 'execution.position.resultPending',
        message: '{instrument} 还有一张市价单没有最终结果，等它成交、被拒或撤掉以后再操作',
        values: { instrument },
      },
    )
  }

  /**
   * 开始一次要分步的平仓（现货）或反手。keep 是先不动的止盈止损（反手：平掉以后才撤）；freed 是现货为了解冻先撤的止损。
   */
  function begin(input: {
    account: Account
    target: Venue
    instrument: string
    held: Dec
    spot: boolean
    reverse: boolean
    keep: ReadonlySet<string>
    freed: readonly Order[]
    comments: { close: string; open: string }
  }): GatewayResult {
    const { account, target, instrument, held } = input
    const side: Side = held.gt(0) ? 'sell' : 'buy'
    const base = { instrument, side, qty: canon(held.abs()) }
    const resting = ordersOf(account.id).filter(
      (order) => isLive(order) && order.instrument === instrument && !input.keep.has(order.id),
    )
    // 入场单带的止盈止损不单独撤：入场单撤了它们跟着没；入场单抢先成交了，它们要留着护住新成交的
    const ids = new Set(resting.map((order) => order.id))
    const canceling = resting.filter((order) => !(order.parentId && ids.has(order.parentId)))
    for (const order of input.freed) letGo.delete(order.id)
    const closeId = stage(account, target, {
      ...base,
      reduceOnly: true,
      comment: input.comments.close,
      ...(input.freed.length > 0 ? { freed: input.freed.map((order) => order.id) } : {}),
    })
    if (!closeId) return reject('ledger', /*i18n*/ { id: 'execution.ledger.noOrderId', message: '台账没有返回订单号' })
    const openId = input.reverse ? stage(account, target, { ...base, comment: input.comments.open }) : null
    const task: Task = {
      accountId: account.id,
      instrument,
      closeId,
      openId,
      spot: input.spot,
      phase: 'clear',
      // 别的程序下的单也要等它撤掉：留着的话，平掉以后它再成交就是反向仓
      waiting: canceling.map((order) => order.id),
      known: new Set([...ids, ...input.keep, closeId, ...(openId ? [openId] : [])]),
      timer: null,
      expired: false,
    }
    tasks.set(`${account.id}|${instrument}`, task)
    for (const order of canceling) {
      failedCancels.delete(order.id)
      const result = deps.cancel(order)
      if (!result.ok && isLive(orderOf(order.id) ?? order)) failedCancels.set(order.id, messageText(result.message))
    }
    for (const id of input.keep) failedCancels.delete(id)
    arm(task)
    step()
    deps.changed()
    const close = orderOf(closeId)
    if (close?.state === 'rejected')
      return reject(
        'venue',
        /*i18n*/ { id: 'execution.position.notSent', message: '没有平仓：{why}', values: { why: close.comment } },
      )
    return { ok: true, id: closeId, ids: openId ? [closeId, openId] : [closeId] }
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
    const key = `${task.accountId}|${task.instrument}`
    if (tasks.get(key) === task) tasks.delete(key)
  }

  /** 还没撤干净的里面，撤单已经明确失败的那一张的原因；等超时也算。 */
  function stuckOf(task: Task, waiting: readonly Order[]): string | null {
    for (const order of waiting) {
      const why = failedCancels.get(order.id)
      if (why !== undefined) return why
    }
    return task.expired ? '交易所一直没有确认' : null
  }

  function advance(task: Task) {
    const close = orderOf(task.closeId)
    if (!close) return finish(task)
    const give = (why: string, state?: 'canceled') => {
      drop(task.closeId, why, state)
      drop(task.openId, why, 'canceled')
      finish(task)
    }
    if (task.phase === 'clear' || task.phase === 'thaw') {
      if (!isLive(close)) return give('平仓已撤销，没有反手', 'canceled')
      const waiting = task.waiting
        .map(orderOf)
        .filter((order): order is Order => order !== undefined && (isLive(order) || !booked(order)))
      if (waiting.length > 0) {
        const stuck = stuckOf(task, waiting)
        if (stuck !== null) give(`原来的挂单没撤掉（${stuck}），没有平仓`)
        return
      }
      // 等的时候又挂上来的单（现货卖不出反向仓，不用管）：平掉以后它成交就是反向仓
      const exits = task.spot ? null : deps.exitsOf(task.accountId, task.instrument)
      const added = ordersOf(task.accountId).some(
        (order) =>
          exits !== null &&
          isLive(order) &&
          order.instrument === task.instrument &&
          !task.known.has(order.id) &&
          !exits.has(order.id),
      )
      if (added) return give('撤单的时候又挂了新的单，没有平仓')
      const account = deps.accountOf(task.accountId)
      const held = deps.heldOf(task.accountId, task.instrument)
      if (!account || held.isZero()) return give('撤单的时候仓位已经没有了，不用再平', 'canceled')
      if (held.gt(0) !== (close.side === 'sell')) return give('撤单的时候仓位已经反向，没有平仓')
      let qty = held.abs()
      const available = task.spot ? availableOf(account, task.instrument) : null
      if (available !== null && available.lt(qty)) {
        if (task.phase === 'clear') {
          task.phase = 'thaw'
          arm(task)
          return
        }
        if (!task.expired) return
        qty = available
        if (!qty.gt(0)) return give('止损撤掉以后余额一直没有解冻，没有平仓')
      }
      const blocked = deps.closeBlock(account, close, canon(qty), new Set([task.closeId, task.openId ?? '']))
      if (blocked && !blocked.ok) return give(messageText(blocked.message))
      if (task.timer) clearTimeout(task.timer)
      task.phase = 'closing'
      if (!send(task.closeId, canon(qty))) return give('平仓没成，没有反手', 'canceled')
      return
    }
    if (task.phase === 'closing') {
      if (isLive(close) || !booked(close)) return
      if (task.openId === null) return finish(task)
      if (close.state !== 'filled') {
        drop(task.openId, '平仓没成，没有反手', 'canceled')
        return finish(task)
      }
      task.phase = 'flat'
      arm(task)
    }
    const open = task.openId === null ? undefined : orderOf(task.openId)
    const account = deps.accountOf(task.accountId)
    if (!open || !account || !isLive(open)) return finish(task)
    const old = ordersOf(task.accountId).filter(
      (order) =>
        order.instrument === task.instrument &&
        order.id !== open.id &&
        (isLive(order) || (order.createdAt >= close.createdAt && !booked(order))),
    )
    const halt = (why: string) => {
      drop(open.id, `仓位已平，没有反向开仓：${why}`)
      finish(task)
    }
    if (old.length > 0) {
      const stuck = stuckOf(task, old)
      if (stuck !== null) halt(`原来的挂单没撤掉（${stuck}）`)
      return
    }
    if (!deps.heldOf(task.accountId, task.instrument).isZero()) return halt('平掉以后仓位又变了')
    const blocked = deps.openBlock(account, open, close.filledQty)
    if (blocked && !blocked.ok) return halt(messageText(blocked.message))
    finish(task)
    if (isLive(orderOf(open.id) ?? open)) send(open.id, close.filledQty)
  }

  /** 交易所报的该币可用余额；没报过余额是 null（按台账持仓来）。 */
  function availableOf(account: Account, instrument: string): Dec | null {
    const spec = (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === instrument)
    const balances = account.venue?.balances
    if (!balances || !spec) return null
    return dec(balances.items.find((item) => item.ccy === spec.base)?.available ?? '0')
  }

  // ---- 没卖掉的，把止损挂回 ----

  function restoreStops(close: Order) {
    if (isLive(close) || !booked(close)) return
    const account = deps.accountOf(close.accountId)
    const target = account ? deps.venueFor(account) : undefined
    // 没连上时发不出去：等连上、对过账再挂
    if (!account || !target || !target.check(account).ok) return
    const mine = ordersOf(close.accountId).filter((order) => order.instrument === close.instrument)
    // 一份币只冻结得住一张单：先挂止损，还有剩的才轮到止盈
    const stops = close
      .freed!.map((id) => mine.find((order) => order.id === id))
      .filter((order) => order !== undefined)
      .sort((a, b) => Number(isStop(b)) - Number(isStop(a)))
    // 后来又平过一次、撤的是同一张止损：归后面那次管
    const takenOver = (id: string) =>
      mine.some(
        (order) =>
          order.id !== close.id &&
          order.type === 'market' &&
          order.createdAt >= close.createdAt &&
          order.freed?.includes(id),
      )
    const held = deps.heldOf(close.accountId, close.instrument)
    const exposed = held.gt(0) === (close.side === 'sell') ? held.abs() : dec('0')
    let left = mine
      .filter((order) => isLive(order) && order.side === close.side && isStop(order))
      .reduce(
        (sum, order) =>
          sum.minus(guardedQty(order, order.parentId ? mine.find((item) => item.id === order.parentId) : undefined)),
        exposed,
      )
    for (const stop of stops) {
      if (stop.state !== 'canceled' || letGo.has(stop.id) || takenOver(stop.id)) continue
      if ((stop.endedAt ?? 0) > (close.endedAt ?? 0) + RESTORE_WINDOW_MS) continue
      if (mine.some((order) => order.parentId === close.id && order.freed?.includes(stop.id))) continue
      const rest = dec(stop.qty).minus(dec(stop.filledQty))
      const displaced = !left.gt(0)
      if (displaced && (isStop(stop) || !exposed.gt(0))) continue
      const qty = canon(D.min(displaced ? exposed : left, rest))
      // 卖剩的零头低于最小下单量：挂不了止损，也不用提醒
      const small = target.validate?.({ ...stop, qty, tif: 'GTC' }, account)
      if (small && !small.ok && small.code === 'invalid' && close.state === 'filled') continue
      const id = stage(account, target, {
        instrument: stop.instrument,
        side: stop.side,
        type: stop.type,
        qty,
        price: stop.price,
        stopPrice: stop.stopPrice,
        ...(stop.triggerPxType ? { triggerPxType: stop.triggerPxType } : {}),
        reduceOnly: true,
        parentId: close.id,
        freed: [stop.id],
        comment: legComment(PROTECTION_TAG, isStop(stop) ? 'stopLoss' : 'takeProfit'),
      })
      if (!id) continue
      if (displaced) {
        drop(id, '平仓没成，币已经用来挂回止损，止盈没能挂回')
        continue
      }
      left = left.minus(dec(qty))
      if (send(id, qty))
        log.warn(
          'execution',
          `${close.id} 没有平掉，${isStop(stop) ? '止损' : '止盈'} ${stop.stopPrice ?? stop.price} 挂回：${id}`,
        )
    }
    if (!stops.some(isLive)) finishing.add(close.id)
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
        for (const task of tasks.values()) advance(task)
        for (const order of ordersOf())
          if (order.type === 'market' && order.freed && !finishing.has(order.id)) restoreStops(order)
      } while (again)
    } finally {
      running = false
    }
  }

  return {
    busy,
    begin,
    step,
    booked,
    isStaged: (id: string) => staged.has(id),
    /** 还没发出去的单直接在台账里撤掉。 */
    dropStaged(id: string, why: string): GatewayResult {
      drop(id, why, 'canceled')
      step()
      return { ok: true, id }
    },
    letGo: (id: string) => void letGo.add(id),
    note(failed: NonNullable<VenueUpdate['cancelFailed']>) {
      for (const item of failed) {
        failedCancels.set(item.orderId, item.why)
        // 交易所说它还好好挂着：以后再没了就不是这次平仓撤的，不替人挂回
        if (item.live) letGo.add(item.orderId)
      }
    },
    dispose() {
      for (const task of tasks.values()) if (task.timer) clearTimeout(task.timer)
      tasks.clear()
    },
  }
}
