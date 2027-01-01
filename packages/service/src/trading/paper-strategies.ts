// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import type { ExecutionGateway } from '@katanaview/execution'
import { dec, type Account, type InstrumentInput } from '@katanaview/ledger'
import { frameMs, parseFrame } from '@katanaview/market/frames'
import { localClock } from '@katanaview/market/rules'
import type { PaperInstance, PaperStrategy, TradingResult } from '@katanaview/market/wire/trading'
import { loadPine, type PineBar, type PineEngine } from '@katanaview/pine-wasm'
import { actions, exposure, type Action } from './paper-strategy-orders.ts'
import type { TradingStore } from './store.ts'
import { sourceOf, type ReplayScope } from './venues.ts'

const KEY = 'katana.paper.strategies'
const locked = /*i18n*/ { id: 'service.paper.lock', message: '交易已锁定' }
type Run = {
  id: string
  input: PaperStrategy
  state: PaperInstance['state']
  lastAction: PaperInstance['lastAction']
  missed: number
  cursor: number
  day: string
  baseline: string
  queue: Action[]
}
type Session = {
  abort: AbortController
  detach: () => void
  bars: Map<number, PineBar>
  loading: boolean
  down: boolean
  busy: boolean
  nextClose: number
}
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
  lock(): void
  tick(): void
  close(): void
}

function endOf(input: PaperStrategy, time: number) {
  const duration = frameMs(input.interval)
  if (duration) return time + duration
  const date = new Date(time + 86_400_000)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + parseFrame(input.interval)!.n, 1)
}

let engine: Promise<PineEngine> | undefined
export function preparePine() {
  engine ??= readFile(new URL(import.meta.resolve('@katanaview/pine-wasm/pine.wasm'))).then((bytes) => loadPine(bytes))
  return engine
}

export function createPaperStrategies(deps: Dependencies): PaperStrategies {
  const { scope, venues, gateway, store, write, changed } = deps
  const sessions = new Map<string, Session>()
  const runs = JSON.parse(store.kv.getItem(KEY) ?? '[]') as Run[]
  const now = () => scope.clock.now()
  const day = () => localClock(now(), 'Asia/Shanghai').date
  const save = () => store.kv.setItem(KEY, JSON.stringify(runs))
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
    session?.abort.abort()
    session?.detach()
  }
  function halt(run: Run, reason: PaperInstance['lastAction']) {
    run.state = 'stopped'
    run.lastAction = reason
    run.queue = []
    save()
    detach(run.id)
    changed()
  }
  function facts(run: Run) {
    const { account, instrument } = run.input
    const spec = deps.spec(instrument)
    if (!spec) return null
    const book = gateway.engineBook().filter((row) => row.instance === run.id && row.order.accountId === account)
    const price = gateway.quote(account, instrument)
    const { position, pnl } = exposure(book, spec, price)
    return { book, position, pnl, today: pnl.minus(run.baseline) }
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
    if (run.day !== day()) {
      run.day = day()
      run.baseline = snapshot.pnl.toFixed()
      snapshot.today = dec('0')
      save()
    }
    if (snapshot.today.lte(-run.input.dailyLoss)) {
      halt(run, /*i18n*/ { id: 'service.paper.loss', message: '已到单日亏损上限' })
      // 停机后仍可能成交的入场挂单也要撤掉。保护腿和只减仓委托留在模拟场所。
      for (const { order } of snapshot.book) {
        if (order.reduceOnly || order.exit || (order.state !== 'working' && order.state !== 'partial')) continue
        const result = write(`paper-loss|${run.id}|${order.id}`, () =>
          gateway.cancel(order.id, 'engine', { instance: run.id, state: 'stopped' }),
        )
        if (!result.ok) deps.log('paper loss cancel', result.message)
      }
      return null
    }
    return snapshot
  }
  function drain(run: Run) {
    while (run.queue.length) {
      if (!check(run)) return
      const action = run.queue[0]!
      const { account } = run.input
      const call = { instance: run.id, state: run.state, clientOrderId: action.client }
      const known = gateway.engineOrderId(account, run.id, action.client)
      if (known)
        run.lastAction = /*i18n*/ { id: 'service.paper.known', message: '已核对 {order}', values: { order: known } }
      else if (now() > endOf(run.input, run.cursor)) {
        run.missed++
        run.lastAction = /*i18n*/ {
          id: 'service.paper.missed',
          message: '错过 {time}',
          values: { time: new Date(run.cursor).toISOString() },
        }
      } else {
        const reply = write(action.client, () =>
          'cancel' in action
            ? gateway.cancel(action.cancel, 'engine', call)
            : gateway.place(action.request, 'engine', { ...call, reduceOnly: action.reduce }),
        )
        if (!reply.ok && (reply.code === 'ledger' || reply.code === 'unknown')) return
        if (!reply.ok) run.lastAction = reply.message
        else if ('cancel' in action)
          run.lastAction = /*i18n*/ {
            id: 'service.paper.cancel',
            message: '撤单 {order}',
            values: { order: action.cancel },
          }
        else {
          const values = { qty: action.request.qty, reason: action.request.comment ?? '' }
          run.lastAction =
            action.request.side === 'buy'
              ? /*i18n*/ { id: 'service.paper.buy', message: '买入 {qty} · {reason}', values }
              : /*i18n*/ { id: 'service.paper.sell', message: '卖出 {qty} · {reason}', values }
        }
      }
      run.queue.shift()
      save()
      changed()
    }
    check(run)
  }
  async function advance(run: Run, session: Session) {
    if (session.loading || session.down || session.busy || session.abort.signal.aborted) return
    if (!run.queue.length && session.nextClose > now()) return
    session.busy = true
    try {
      const { input } = run
      drain(run)
      if (run.queue.length || !check(run)) return
      const at = now()
      session.nextClose = Infinity
      const bars = [...session.bars.values()]
        .filter((bar) => {
          const close = endOf(input, bar[0])
          if (close > at) session.nextClose = Math.min(session.nextClose, close)
          return close <= at
        })
        .sort((a, b) => a[0] - b[0])
      const first = bars.findIndex((bar) => endOf(input, bar[0]) > run.cursor)
      if (first < 0) return
      const pine = await preparePine()
      for (let i = first; i < bars.length; i++) {
        if (session.abort.signal.aborted || session.down) return
        const snapshot = check(run)
        if (!snapshot) return
        const close = endOf(input, bars[i]![0])
        const result = pine.run({
          source: input.source,
          inputs: input.inputs,
          ticker: '',
          tick: input.tick,
          intervalMs: input.intervalMs,
          bars: i === bars.length - 1 ? bars : bars.slice(0, i + 1),
        })
        if (!result.ok || !result.strategy || result.requests.length) {
          halt(
            run,
            !result.ok
              ? (result.error ??
                  result.diagnostics?.[0]?.message ?? /*i18n*/ { id: 'service.paper.script', message: '脚本运行出错' })
              : result.requests.length
                ? /*i18n*/ { id: 'service.paper.series', message: '缺少关联品种行情' }
                : /*i18n*/ { id: 'service.paper.empty', message: '脚本没有返回策略' },
          )
          return
        }
        run.cursor = close
        run.queue = actions(run.id, input, close, result.strategy, snapshot.book, snapshot.position)
        // 先提交整根意图和游标。网关的订单事务独立提交，回执丢失时从台账核对。
        save()
        drain(run)
        if (run.queue.length) return
      }
    } catch (error) {
      deps.log('paper strategy', error)
      if (!session.abort.signal.aborted) run.lastAction = String(error)
    } finally {
      session.busy = false
    }
  }
  function attach(run: Run) {
    const { input } = run
    const feed = feedFor(input)
    if (!feed) return
    const request = { symbol: input.instrument, interval: input.interval, adjust: input.adjust }
    const abort = new AbortController()
    const session: Session = {
      abort,
      detach: () => {},
      bars: new Map(),
      loading: false,
      down: false,
      busy: false,
      nextClose: Infinity,
    }
    sessions.set(run.id, session)
    const add = (bar: { time: number; open: number; high: number; low: number; close: number; volume: number }) => {
      if (bar.time < input.from) return
      const close = endOf(input, bar.time)
      if (close > run.cursor) session.nextClose = Math.min(session.nextClose, close)
      session.bars.set(bar.time, [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume])
    }
    async function sync() {
      if (session.loading || abort.signal.aborted) return
      session.loading = true
      try {
        const start = session.bars.size ? Math.max(run.cursor, input.from) : input.from
        let end = now()
        while (end >= start && !abort.signal.aborted) {
          const bars = await feed!.getBars({
            ...request,
            start,
            end,
            limit: Math.ceil((end - start) / input.intervalMs) + 1,
            signal: abort.signal,
          })
          if (!bars.length) break
          for (const bar of bars) if (!session.bars.has(bar.time) || endOf(input, bar.time) <= now()) add(bar)
          const next = bars[0]!.time - 1
          if (next >= end) break
          end = next
        }
        session.down = false
      } catch (error) {
        if (abort.signal.aborted) return
        session.down = true
        deps.log('paper strategy history', error)
      } finally {
        session.loading = false
      }
      await advance(run, session)
    }
    session.detach = feed.subscribeBars(
      request,
      (bar, backfill) => {
        if (endOf(input, bar.time) <= run.cursor) return
        add(bar)
        if (!backfill) void advance(run, session)
      },
      (live) => {
        if (!live) session.down = true
        else if (session.down) void sync()
      },
      () => void sync(),
    )
    void sync()
  }
  return {
    start(input): TradingResult {
      if (!active(input.account))
        return {
          ok: false,
          code: 'account',
          message: /*i18n*/ { id: 'service.paper.only', message: '请选择本机模拟账户' },
        }
      if (gateway.isLocked())
        return { ok: false, code: 'locked', message: /*i18n*/ { id: 'service.paper.lock', message: '交易已锁定' } }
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
      const run: Run = {
        id,
        input: structuredClone(input),
        state: 'running',
        lastAction: /*i18n*/ { id: 'service.paper.wait', message: '等待收盘' },
        missed: 0,
        cursor: now(),
        day: day(),
        baseline: '0',
        queue: [],
      }
      runs.push(run)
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
      if (run.state === 'running') halt(run, /*i18n*/ { id: 'service.paper.stopped', message: '已手动停止' })
      return { ok: true, id }
    },
    list: () =>
      runs.map((run) => {
        const {
          id,
          state,
          lastAction,
          missed,
          input: { account, instrument, name, interval },
        } = run
        return {
          id,
          state,
          lastAction,
          missed,
          account,
          instrument,
          name,
          interval,
          today: facts(run)?.today.toFixed() ?? null,
        }
      }),
    lock() {
      for (const run of runs) if (run.state === 'running') halt(run, locked)
    },
    tick() {
      for (const run of runs) {
        if (!check(run)) continue
        const session = sessions.get(run.id)
        if (session) void advance(run, session)
        else attach(run)
      }
    },
    close() {
      for (const id of sessions.keys()) detach(id)
    },
  }
}
