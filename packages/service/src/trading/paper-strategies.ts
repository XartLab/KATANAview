// SPDX-License-Identifier: AGPL-3.0-only
import type { ExecutionGateway } from '@katanaview/execution'
import { dec, strategyLeg, ZERO, type Account, type InstrumentInput } from '@katanaview/ledger'
import { parseFrame } from '@katanaview/market/frames'
import { localClock } from '@katanaview/market/rules'
import { follow, startTrack } from './paper-track.ts'
import type { PaperInstance, PaperStrategy, TradingResult } from '@katanaview/market/wire/trading'
import { parseJsonUnknown } from '../safe-json.ts'
import { endOf, paperBars, type PaperBars } from './paper-bars.ts'
import { followStopped, matchingDown, paperInstance } from './paper-instance.ts'
import { paperPnl } from './paper-pnl.ts'
import {
  cancel,
  desiredOrders,
  diffOrders,
  MissingStop,
  verifyOrders,
  type Desired,
  type Entry,
  type Holding,
  type Run,
} from './paper-strategy-orders.ts'
import { targets } from './paper-targets.ts'
import type { TradingStore } from './store.ts'
import { sourceOf, type ReplayScope } from './venues.ts'
export { preparePine } from './paper-targets.ts'

/** 单子备注是「策略 · 收盘时刻 · 原因」；列表里前两样另有列，只留原因。 */
const reasonOf = (comment = '') => comment.split(/ · \d{4}-\S+Z · /)[1] ?? comment
const KEY = 'katana.paper.strategies'
const locked = /*i18n*/ { id: 'service.paper.lock', message: '交易已锁定' }
type Session = { stream: PaperBars; tick: () => void; busy: boolean; pending: boolean }
type Dependencies = {
  scope: ReplayScope
  venues: readonly string[]
  gateway: ExecutionGateway
  store: TradingStore
  account: (id: string) => Account | null | undefined
  spec: (ref: string) => InstrumentInput | undefined | null
  write: (cid: string, run: () => unknown) => TradingResult
  log: (message: string, error?: unknown) => void
  changed: () => void
}
export interface PaperStrategies {
  list(): PaperInstance[]
  start(input: PaperStrategy): TradingResult
  stop(id: string): TradingResult
  lock(estop: boolean): void
  matchingStopped(): void
  print(instrument: string, price: string): void
  tick(): void
  close(): void
}

export function createPaperStrategies(deps: Dependencies): PaperStrategies {
  const { scope, venues, gateway, store, write, changed } = deps
  const sessions = new Map<string, Session>()
  const runs = parseJsonUnknown(store.kv.getItem(KEY) ?? '[]') as Run[]
  for (const run of runs)
    if (run.allocation) gateway.allocatePaperLots(run.input.account, run.input.instrument, run.id, run.allocation)
  const quotes = new Map<string, string>()
  const now = () => scope.clock.now()
  const day = () => localClock(now(), 'Asia/Shanghai').date
  // 撮合停机只影响本次服务，保留最后一次提交的实例和委托供重启恢复。
  let matchingStopped = false
  const save = () => {
    if (!matchingStopped) store.kv.setItem(KEY, JSON.stringify(runs))
  }
  const active = (id: string) => {
    const account = deps.account(id)
    return account?.source === 'paper' && account.archivedAt === null && !account.external
  }
  const feedFor = (input: PaperStrategy) => {
    const source = input.feed ?? sourceOf(scope, venues, input.instrument)
    if (!source || !venues.includes(source)) return undefined
    return scope.resolve(source, scope.clock)?.feed
  }
  function detach(id: string) {
    const session = sessions.get(id)
    sessions.delete(id)
    session?.stream.close()
  }
  function facts(run: Run): Holding | null {
    const { account, instrument } = run.input
    const spec = deps.spec(instrument)
    if (!spec || !active(account)) return null
    const { net, working, exposure } = gateway.paperPosition(account, instrument, run.id)
    const price = quotes.get(instrument) ?? run.closePrice ?? null
    const pnl = paperPnl(exposure, spec, price)
    return {
      net,
      working,
      spec,
      lots: exposure?.lots,
      last: exposure?.last,
      today: !net.isZero() && !price ? null : pnl.minus(run.baseline),
    }
  }
  function stopEntries(run: Run, outer = false) {
    for (const order of facts(run)?.working ?? []) {
      if (order.exit || (order.reduceOnly && strategyLeg(order.clientId)?.kind !== 'reverse')) continue
      const send = () => gateway.cancel(order.id, 'engine', { instance: run.id, state: 'stopped' })
      const reply = outer ? send() : write(cancel(run, order).client, send)
      if (!reply.ok) deps.log('paper strategy cancel', reply.message)
    }
  }
  function halt(run: Run, reason: PaperInstance['lastAction'], outer = false, estop = false) {
    run.state = 'stopped'
    run.lastAction = reason
    run.queue = []
    delete run.flips
    delete run.resume
    save()
    detach(run.id)
    if (!estop) stopEntries(run, outer)
    changed()
  }
  function protect(run: Run, held: Holding) {
    if (held.last) run.lastFill = held.last.id
    run.revision = (run.revision ?? 0) + 1
    if (!run.frame) return
    const desired = desiredOrders(run, held, 'protect')
    const reason = run.lastAction
    if (!reconcile(run, held, desired, true)) return
    run.lastAction = reason
    save()
  }
  function check(run: Run) {
    if (run.state !== 'running') return null
    if (!active(run.input.account) || gateway.isLocked()) {
      halt(
        run,
        !active(run.input.account) ? /*i18n*/ { id: 'service.paper.gone', message: '模拟账户已不可用' } : locked,
      )
      return null
    }
    const snapshot = facts(run)
    if (!snapshot) return null
    // 重启后允许用最近定稿收盘估值，但持仓在第一笔报价到达以前不触发停机。
    if (snapshot.today && (snapshot.net.isZero() || quotes.has(run.input.instrument))) {
      if (run.day !== day()) {
        run.day = day()
        run.baseline = snapshot.today.plus(run.baseline).toFixed()
        snapshot.today = ZERO
        save()
      }
      const grew = run.track && follow(run.track, now(), snapshot.today.plus(run.baseline).toNumber())
      if (snapshot.today.lte(-run.input.dailyLoss)) {
        // 当笔成交可能正好触线。只同步实仓保护，绝不执行队列里的入场或反手开仓腿。
        protect(run, snapshot)
        if (run.state === 'running') halt(run, /*i18n*/ { id: 'service.paper.loss', message: '已到单日亏损上限' })
        return null
      }
      // 先查上限再存走势：存盘出错不能挡住停机。
      if (grew) save()
    }
    return snapshot
  }
  function drain(run: Run, protecting = false) {
    while (run.queue.length) {
      const held = protecting ? facts(run) : check(run)
      if (!held) return
      const action = run.queue[0]!
      const missing =
        'replacements' in action &&
        action.replacements?.some(
          ({ client, qty }) =>
            !held.working.some((o) => o.clientId === client && dec(o.qty).minus(o.filledQty).gte(qty)),
        )
      if (missing || 'allocation' in action) {
        if (!missing && 'allocation' in action && held.last?.id === action.allocation.fill) {
          run.allocation = action.allocation
          gateway.allocatePaperLots(run.input.account, run.input.instrument, run.id, action.allocation)
        }
        run.queue.shift()
        save()
        continue
      }
      const call = { instance: run.id, state: run.state, clientOrderId: action.client, paperStrategy: true }
      const known = gateway.engineOrderId(run.input.account, run.id, action.client)
      if (known)
        run.lastAction = /*i18n*/ { id: 'service.paper.known', message: '已核对 {order}', values: { order: known } }
      else if ('request' in action && !action.reduce && now() > (run.expires ?? endOf(run.input, run.cursor))) {
        run.missed++
      } else {
        const reply = write(action.client, () =>
          'cancel' in action
            ? gateway.cancel(action.cancel, 'engine', call)
            : gateway.place(action.request, 'engine', {
                ...call,
                reduceOnly: action.reduce,
                ...(action.protection ? { protection: action.protection } : {}),
              }),
        )
        if (matchingStopped) return
        if (!reply.ok && (reply.code === 'ledger' || reply.code === 'unknown')) return
        if (!reply.ok) run.lastAction = reply.message
        else if ('request' in action) {
          const values = { qty: action.request.qty, reason: reasonOf(action.request.comment) }
          run.lastAction =
            action.request.side === 'buy'
              ? /*i18n*/ { id: 'service.paper.buy', message: '买入 {qty} · {reason}', values }
              : /*i18n*/ { id: 'service.paper.sell', message: '卖出 {qty} · {reason}', values }
        }
      }
      if ('request' in action && action.flip && gateway.engineOrderId(run.input.account, run.id, action.client))
        (run.flips ??= {})[action.client] = { ...action.flip, stop: action.request.stopPrice ?? null }
      run.queue.shift()
      save()
      changed()
    }
  }
  function reconcile(run: Run, held: Holding, desired: Desired, protecting = false) {
    // 同一笔行情只补一次。保留原目标，避免撤掉旧入场后丢失非本根新报的反手。
    let retry = false
    for (;;) {
      run.queue = diffOrders(run, held.working, desired, retry)
      save()
      drain(run, protecting)
      if (matchingStopped || (!protecting && run.state !== 'running')) return false
      const actual = facts(run)
      if (!actual || run.queue.length) return true
      try {
        verifyOrders(desired, actual)
        return true
      } catch (error) {
        deps.log('paper strategy reconciliation', error)
        if (!(error instanceof MissingStop)) {
          run.lastAction = String(error)
          save()
          return true
        }
        if (retry) {
          halt(
            run,
            /*i18n*/ {
              id: 'service.paper.missingStop',
              message: '止损补挂失败，请立即检查持仓和止损单',
            },
          )
          return false
        }
        retry = true
        held = actual
        run.revision = (run.revision ?? 0) + 1
      }
    }
  }
  function commit(run: Run, held: Holding, mode: 'close' | 'offline' | 'fill', flip?: Entry) {
    const desired = desiredOrders(run, held, mode, flip)
    if (desired.dust) run.lastAction = /*i18n*/ { id: 'service.paper.dust', message: '数量按步长取整后为零，未下单' }
    if (mode !== 'fill') delete run.resume
    if (!reconcile(run, held, desired)) return
    if (run.flips && !run.queue.length) {
      const working = facts(run)?.working ?? []
      for (const client of Object.keys(run.flips))
        if (!working.some((o) => o.clientId === client)) delete run.flips[client]
      if (!Object.keys(run.flips).length) delete run.flips
      save()
    }
    changed()
  }
  function filled(run: Run, held: Holding) {
    if (!run.frame || run.queue.length) return
    const { last } = held
    if (!last || last.id === run.lastFill) return
    const flip = run.flips?.[last.client]
    const leg = strategyLeg(last.client)
    if (leg?.kind === 'entry' && held.lots?.has(leg.key)) {
      const hit = run.frame.pending.find((e) => e.key === leg.key)
      if (hit?.cancel) run.frame.pending = run.frame.pending.filter((e) => e.key === leg.key || e.cancel !== hit.cancel)
    }
    run.lastFill = last.id
    run.revision = (run.revision ?? 0) + 1
    const fresh = now() <= (run.expires ?? run.cursor) && !sessions.get(run.id)?.stream.down()
    if (held.net.isZero()) {
      // 只延续真实在场的反手突破。手平没有策略委托号，止盈和反手成交也不产生续挂资格。
      delete run.resume
      const price = quotes.get(run.input.instrument)
      if (leg?.kind === 'guard' && last.client.includes('.stop.') && fresh && run.flips && price) {
        run.resume = Object.values(run.flips).flatMap(({ key, stop, target }) => {
          const long = target > 0
          if (!stop || (long ? dec(price).gte(stop) : dec(price).lte(stop))) return []
          return [{ key, long, stop }]
        })
      }
      delete run.flips
    }
    commit(run, held, 'fill', fresh ? flip : undefined)
  }
  async function advance(run: Run, session: Session) {
    if (session.stream.blocked()) return
    if (session.busy) {
      session.pending = true
      return
    }
    session.busy = true
    try {
      const { input } = run
      drain(run)
      if (run.queue.length || !check(run)) return
      const bars = session.stream.take()
      const first = bars.findIndex((b) => endOf(input, b[0]) > run.cursor)
      if (first < 0) return
      const result = await targets(
        {
          source: input.source,
          inputs: input.inputs,
          ticker: '',
          tick: input.tick,
          intervalMs: input.intervalMs,
          bars,
        },
        first,
      )
      if (session.stream.blocked()) return
      if (!result.ok) {
        halt(
          run,
          result.error ??
            (result.series
              ? /*i18n*/ { id: 'service.paper.series', message: '缺少关联品种行情' }
              : /*i18n*/ { id: 'service.paper.script', message: '脚本运行出错' }),
        )
        return
      }
      const held = check(run)
      if (!held) return
      const last = bars.at(-1)!
      const close = endOf(input, last[0])
      const offline = session.stream.offline(close) || now() > endOf(input, close)
      const frame = result.frame
      const missed = result.missed + (offline ? [...frame.lots, ...frame.pending].filter((e) => e.fresh).length : 0)
      run.cursor = close
      run.expires = offline ? close : endOf(input, now())
      run.closePrice = String(last[4])
      run.missed += missed
      if (missed)
        run.lastAction = /*i18n*/ {
          id: 'service.paper.missed',
          message: '停机时收了盘，这几根的信号不追',
        }
      if (offline) frame.target = Math.sign(frame.target) * result.floor
      run.frame = frame
      commit(run, held, offline ? 'offline' : 'close')
    } catch (error) {
      deps.log('paper strategy', error)
      if (!session.stream.blocked()) run.lastAction = String(error)
    } finally {
      session.busy = false
      if (session.pending) {
        session.pending = false
        void advance(run, session)
      }
    }
  }
  function attach(run: Run) {
    const { input } = run
    const feed = feedFor(input)
    if (!feed) return
    const stream = paperBars(
      feed,
      input,
      () => run.cursor,
      now,
      () => void advance(run, session),
      changed,
    )
    const session: Session = { stream, busy: false, pending: false, tick: () => {} }
    sessions.set(run.id, session)
    session.tick = stream.start(deps.log)
  }
  return {
    start(input): TradingResult {
      if (!active(input.account))
        return {
          ok: false,
          code: 'account',
          message: /*i18n*/ { id: 'service.paper.only', message: '请选择本机模拟账户' },
        }
      const stopped = gateway.stoppedFor(input.account)
      if (stopped) return stopped
      if (gateway.isLocked()) return { ok: false, code: 'locked', message: locked }
      if (!deps.spec(input.instrument))
        return {
          ok: false,
          code: 'invalid',
          message: /*i18n*/ {
            id: 'service.paper.instrument',
            message: '模拟账户未接入 {symbol}',
            values: { symbol: input.instrument },
          },
        }
      if (!parseFrame(input.interval) || !feedFor(input))
        return {
          ok: false,
          code: 'invalid',
          message: /*i18n*/ {
            id: 'service.paper.feed',
            message: '无法订阅 {feed} 的 {interval} 行情',
            values: { feed: input.feed ?? input.instrument, interval: input.interval },
          },
        }
      if (
        runs.some(
          (row) =>
            row.state === 'running' && row.input.account === input.account && row.input.instrument === input.instrument,
        )
      )
        return {
          ok: false,
          code: 'invalid',
          message: /*i18n*/ { id: 'service.paper.conflict', message: '这个模拟户已有策略在交易该品种' },
        }
      const id = crypto.randomUUID()
      runs.push({
        id,
        input: structuredClone(input),
        state: 'running',
        lastAction: /*i18n*/ { id: 'service.paper.wait', message: '等待收盘' },
        missed: 0,
        cursor: now(),
        started: now(),
        track: startTrack(now()),
        day: day(),
        baseline: '0',
        queue: [],
      })
      save()
      return { ok: true, id }
    },
    stop(id) {
      const run = runs.find((item) => item.id === id)
      if (!run)
        return {
          ok: false,
          code: 'invalid',
          message: /*i18n*/ { id: 'service.paper.missing', message: '找不到这条策略实例' },
        }
      if (matchingStopped) return { ok: false, code: 'venue', message: matchingDown }
      if (run.state === 'running') halt(run, /*i18n*/ { id: 'service.paper.stopped', message: '已手动停止' }, true)
      return { ok: true, id }
    },
    list: () => runs.map((run) => paperInstance(run, facts(run), sessions.get(run.id)?.stream.down(), gateway)),
    lock(estop) {
      for (const run of runs) if (run.state === 'running') halt(run, locked, true, estop)
    },
    matchingStopped() {
      matchingStopped = true
      for (const run of runs) {
        if (run.state !== 'running') continue
        run.state = 'stopped'
        run.lastAction = matchingDown
        detach(run.id)
      }
      // 网关在事务回滚后统一通知 trading.watch。
    },
    print(instrument, price) {
      if (matchingStopped) return
      quotes.set(instrument, price)
      for (const run of runs)
        if (run.input.instrument === instrument) {
          if (run.state === 'stopped') {
            const held = facts(run)
            if (held?.last && held.last.id !== run.lastFill && held.working.some((order) => order.exit))
              protect(run, held)
            continue
          }
          const held = check(run)
          if (held) filled(run, held)
          if (run.resume?.length) {
            const remaining = run.resume.filter(({ long, stop }) => (long ? dec(price).lt(stop) : dec(price).gt(stop)))
            if (remaining.length !== run.resume.length) {
              run.resume = remaining
              save()
            }
          }
        }
    },
    tick() {
      for (const run of runs) {
        const snapshot = check(run)
        if (!snapshot && quotes.has(run.input.instrument) && followStopped(run, facts(run), now())) save()
        if (!snapshot) continue
        const session = sessions.get(run.id)
        if (session) {
          session.tick()
          if (run.queue.length) void advance(run, session)
          else filled(run, snapshot)
        } else attach(run)
      }
    },
    close() {
      for (const id of sessions.keys()) detach(id)
    },
  }
}
