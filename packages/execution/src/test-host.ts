// SPDX-License-Identifier: AGPL-3.0-only
import { createLedger, createMemoryPort, type InstrumentInput, type Ledger } from '@katanaview/ledger'
import { createGateway, type ExecutionGateway, type MarginChange } from './gateway.ts'
import type { RiskAction } from './risk/actions.ts'
import type { ReplayPort } from './types.ts'

// 内存里的交易主机（只给测试用：产品代码不许引入，依赖规则 no-test-data-in-product）：前端的单测用它代替本机服务里的交易模块。
// 形状同 packages/service/src/trading/ops.ts 的 TradingHost（op 名、参数、结果、三条订阅推的元素都按线路约定，见 @katanaview/market/wire 的 trading.ts），
// 但没有 SQLite、cid 去重、崩溃恢复、角色（这些在服务里，由 packages/service 的协议测试守着）；执行包不依赖市场包，所以类型在这里写成结构兼容的，
// 服务包的 trading/host-parity.test.ts 把同一串 op 分别发给这里和服务里的真模块，比结果，防两份实现分叉。
// 用法：把 host 交给 src/connections/service/test-service.ts 的 tradingWire，前端的执行客户端经内存里的链路（真帧、真校验）跟它说话。

type Call = { role: string; signal: AbortSignal }
type StreamCall = Call & { data(body: unknown): void; fail(error: unknown): void }

export type TestHost = {
  request(op: string, params: unknown, call: Call): Promise<unknown>
  stream(op: string, params: unknown, call: StreamCall): () => void
}

export type TestTradingOptions = {
  paper?: Parameters<typeof createGateway>[0]['paper']
  /** 回放的来源（测试自己决定回放到哪一刻、放哪几笔逐笔）：createFakeReplayPort().port。 */
  replay: ReplayPort
  /** 品种规格；认不得返回 null。 */
  specFor: (instrument: string) => InstrumentInput | null
  now?: () => number
  /** 网关的日界线时钟（测试传 UTC 的）。 */
  clock?: Parameters<typeof createGateway>[0]['clock']
}

export type TestTrading = {
  host: TestHost
  /** 服务一侧的台账与网关：测试断言服务里到底有什么。 */
  ledger: Ledger
  gateway: ExecutionGateway
  /** 每秒一次的定时（风控评估、待确认过期）；测试需要时手动调。 */
  tick(): void
  /** 所有挂着的订阅退订，网关和台账关掉。 */
  close(): void
}

const LEDGER_CHUNK = 500
const reject = (code: string, message: string) => ({ ok: false as const, code, message })

type P = Record<string, unknown>

export async function createTestTrading(options: TestTradingOptions): Promise<TestTrading> {
  const now = options.now ?? (() => Date.now())
  const port = createMemoryPort()
  const ledger = createLedger({ now, externalPlaybooks: true, open: () => Promise.resolve(port) })
  await ledger.ready
  const kv = new Map<string, string>()
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => kv.get(key) ?? null, setItem: (key, value) => void kv.set(key, value) },
    replay: options.replay,
    ...(options.paper ? { paper: options.paper } : {}),
    specFor: options.specFor,
    wallNow: now,
    riskPollMs: 0,
    ...(options.clock ? { clock: options.clock } : {}),
  })
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const subscription = gateway.store.subscribe(notify)
  const ledgerSubscription = ledger.store.subscribe(notify)
  let lockMeta: { at: number | null; by: 'ui' | null } = { at: null, by: null }
  let closed = false
  const epoch = crypto.randomUUID()

  const state = () => ({
    epoch,
    locked: { locked: gateway.isLocked(), ...lockMeta },
    pending: structuredClone(gateway.store.state.pending),
    ended: gateway.store.state.ended,
    replay: { account: gateway.replayAccount()?.id ?? null, paused: gateway.pausedReplayAccounts().map((a) => a.id) },
    risk: gateway.risk.status(),
    unverified: [],
    unsentStops: gateway.unsentStops(),
    stalled: [],
    venues: gateway.venues().map((item) => ({ ...item, state: 'ready' as const })),
    storage: { state: 'ok' as const, reasons: [] },
    version: gateway.store.state.version,
  })

  const writes: Record<string, (p: P) => unknown> = {
    'order.place': (p) => gateway.place(p.request as never, 'ui'),
    'order.amend': (p) => gateway.amend(p.order as string, p.patch as never, 'ui'),
    'order.cancel': (p) => gateway.cancel(p.order as string, 'ui'),
    'order.cancelAll': (p) =>
      gateway.cancelAll(p.account as string, p.instrument as string | undefined, 'ui', {
        ...(p.side ? { side: p.side as 'buy' | 'sell' } : {}),
        ...(p.kind ? { kind: p.kind as 'limit' | 'stop' } : {}),
        ...(p.orders ? { orders: p.orders as string[] } : {}),
      }),
    'position.close': (p) => gateway.close(p.account as string, p.instrument as string, 'ui'),
    'position.reverse': (p) => gateway.reverse(p.account as string, p.instrument as string, 'ui'),
    'position.flatten': (p) => gateway.flatten(p.targets as never, 'ui'),
    'protection.set': ({ account, instrument, cid: _cid, ...protection }) =>
      gateway.setProtection(
        account as string,
        instrument as string,
        protection as Parameters<typeof gateway.setProtection>[2],
        'ui',
      ),
    'order.brackets': (p) =>
      gateway.setBrackets(
        p.order as string,
        {
          ...(p.takeProfit !== undefined ? { takeProfit: p.takeProfit as string | null } : {}),
          ...(p.stopLoss !== undefined ? { stopLoss: p.stopLoss as string | null } : {}),
        },
        'ui',
      ),
    'margin.set': (p) => {
      const change = p.change as MarginChange
      return change.kind === 'leverage'
        ? gateway.setLeverage(change.account, change.instrument, change.leverage, 'ui')
        : gateway.setMarginMode(change.account, change.instrument, change.mode, 'ui')
    },
    'account.paper.open': (p) => gateway.openPaperAccount(p.input as Parameters<typeof gateway.openPaperAccount>[0]),
    'account.replay.open': (p) => gateway.openReplayAccount(p.input as never),
    'account.replay.resume': (p) => gateway.resumeReplayAccount(p.account as string),
    'account.replay.finish': (p) => gateway.finishReplayAccount(p.account as string),
    'account.replay.delete': (p) => gateway.deleteReplayRecord(p.account as string),
    'account.replay.dismiss': () => {
      gateway.dismissEnded()
      return { ok: true }
    },
    'pending.submit': (p) =>
      p.request
        ? gateway.submitPending(p.request as never, p.note as string, p.agent as string)
        : gateway.submitPendingMargin(p.margin as MarginChange, p.note as string, p.agent as string),
    'pending.accept': (p) => gateway.acceptPending(p.id as string),
    'pending.reject': (p) => gateway.rejectPending(p.id as string, p.reason as string | undefined),
    'lock.set': (p) => {
      gateway.setLocked(p.locked as boolean)
      lockMeta = { at: now(), by: 'ui' }
      notify()
      return { ok: true }
    },
    'risk.action': (p) => {
      const result = gateway.risk.action(p.action as RiskAction)
      return result.ok
        ? {
            ok: true,
            effect: result.effect,
            message: result.message,
            ...(result.pending ? { pending: result.pending } : {}),
          }
        : { ok: false, code: result.code, message: result.message }
    },
    'risk.reset': () => {
      gateway.risk.reset()
      return { ok: true }
    },
    'ledger.annotate': (p) => {
      const written = ledger.action(
        {
          type: 'trade.annotate',
          id: p.trade as string,
          ...(p.note !== undefined ? { note: p.note as string } : {}),
          ...(p.playbookId !== undefined ? { playbookId: p.playbookId as string | null } : {}),
        },
        'ui',
      )
      return written.ok ? { ok: true } : { ok: false, code: 'ledger', message: written.message }
    },
  }

  const reads: Record<string, (p: P) => unknown> = {
    'order.check': (p) => gateway.check(p.request as never),
    'risk.probe': (p) => {
      const limit = p.limit as { lossThreshold?: string | null }
      const status = gateway.risk.probe(
        p.account as string,
        { ...limit, lossThreshold: limit.lossThreshold ?? null } as never,
      )
      return status === null ? reject('account', '没有这个账户') : { ok: true, status }
    },
    'margin.setting': (p) => ({
      ok: true,
      setting: gateway.margin.setting(p.account as string, p.instrument as string),
    }),
    'margin.estimate': async (p) => {
      const estimate = await gateway.margin.estimate(p.request as never, p.margin as never)
      return 'ok' in estimate ? estimate : { ok: true, estimate }
    },
  }

  function watchLedger(since: number | undefined, call: StreamCall): () => void {
    let rev = since ?? 0
    const full = since === undefined
    let sent = false
    let running = false
    let again = false
    let stopped = false
    const push = async () => {
      if (running) {
        again = true
        return
      }
      running = true
      try {
        do {
          again = false
          await ledger.flush()
          const found = await port.since(rev)
          if (stopped) return
          const initial = !sent
          const items: unknown[] = []
          if (full && initial) items.push({ type: 'reset' })
          for (const [kind, list] of Object.entries(found.changes))
            for (const record of list as { deletedAt?: number | null }[]) {
              if (full && initial && record.deletedAt !== null && record.deletedAt !== undefined) continue
              items.push({ type: 'record', kind, record })
            }
          if (!initial && items.length === 0) continue
          rev = found.rev
          items.push({ type: 'synced', rev })
          sent = true
          for (let index = 0; index < items.length; index += LEDGER_CHUNK)
            call.data(items.slice(index, index + LEDGER_CHUNK))
        } while (again)
      } finally {
        running = false
      }
    }
    void push()
    listeners.add(push)
    return () => {
      stopped = true
      listeners.delete(push)
    }
  }

  function watchTrading(call: StreamCall): () => void {
    let last = ''
    const push = () => {
      const current = state()
      const text = JSON.stringify(current)
      if (text === last) return
      last = text
      call.data([{ kind: 'state', state: current }])
    }
    push()
    listeners.add(push)
    return () => void listeners.delete(push)
  }

  function watchRisk(call: StreamCall): () => void {
    const sent = new Map<string, string>()
    const push = () => {
      const items: unknown[] = []
      for (const account of ledger.queryAll({ kind: 'accounts' }) as { id: string; archivedAt: number | null }[]) {
        if (account.archivedAt !== null) continue
        const full = gateway.risk.view(account.id)
        if (full === null) continue
        const view = {
          accountId: full.accountId,
          enforced: full.enforced,
          limits: full.limits,
          evaluation: {
            statuses: full.evaluation.statuses,
            incomplete: full.evaluation.incomplete,
            today: {
              pnl: full.evaluation.pnl.total.toFixed(),
              currency: full.evaluation.pnl.currency,
              basis: full.evaluation.pnl.basis,
              baselineTime: full.evaluation.pnl.baselineTime,
              baselineFromMidnight: full.evaluation.pnl.baselineFromMidnight,
              realized: full.evaluation.pnl.realized.toFixed(),
              floating: full.evaluation.pnl.floating.toFixed(),
              fees: full.evaluation.pnl.fees.toFixed(),
              funding: full.evaluation.pnl.funding.toFixed(),
              fundingReceived: full.evaluation.pnl.fundingReceived.toFixed(),
              fundingPaid: full.evaluation.pnl.fundingPaid.toFixed(),
              other: full.evaluation.pnl.other.toFixed(),
              missing: [...full.evaluation.pnl.missing],
              tradeCount: full.evaluation.tradeCount,
              missingPrices: full.evaluation.pnl.missingPrices,
              otherCurrency: full.evaluation.pnl.otherCurrency,
            },
          },
          lock: full.lock,
          pending: full.pending,
          history: full.history,
          status: full.status,
        }
        const text = JSON.stringify(view)
        if (sent.get(account.id) === text) continue
        sent.set(account.id, text)
        items.push({ account: account.id, view })
      }
      if (items.length > 0) call.data(items)
    }
    push()
    listeners.add(push)
    return () => void listeners.delete(push)
  }

  /** 价格总线（同服务里的 watchPrices）：回放换了一段或逐笔来了就通知，通知发在微任务里，让别的订阅者先收完。 */
  function watchQuotes(account: string, instruments: string[], call: StreamCall): () => void {
    const sent = new Map<string, string | null>()
    const push = () => {
      const items: [string, string | null][] = []
      for (const instrument of instruments) {
        const price = gateway.ownQuote(account, instrument) ?? null
        if (sent.has(instrument) && sent.get(instrument) === price) continue
        sent.set(instrument, price)
        items.push([instrument, price])
      }
      if (items.length > 0) call.data(items)
    }
    push()
    let queued = false
    const poke = () => {
      if (queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        if (!closed) push()
      })
    }
    let session: number | null = null
    let stops: (() => void)[] = []
    const attach = () => {
      const current = options.replay.current()?.session ?? null
      if (current === session) return
      for (const stop of stops.splice(0)) stop()
      session = current
      if (current !== null)
        for (const instrument of instruments) {
          const { time } = options.replay.current()!
          stops.push(
            options.replay.tape(current, instrument, poke, () => {}, time),
            options.replay.bars(current, instrument, poke, () => {}, time),
          )
        }
    }
    attach()
    const stopPort = options.replay.subscribe(() => {
      attach()
      poke()
    })
    listeners.add(push)
    return () => {
      stopPort()
      for (const stop of stops.splice(0)) stop()
      listeners.delete(push)
    }
  }

  const host: TestHost = {
    request(op, params): Promise<unknown> {
      const run = writes[op] ?? reads[op]
      if (!run) return Promise.reject(new Error(`测试主机不认得 ${op}`))
      const { cid: _cid, ...rest } = (params ?? {}) as P
      try {
        return Promise.resolve(run(rest))
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
      } finally {
        notify()
      }
    },
    stream(op, params, call) {
      const p = (params ?? {}) as P
      switch (op) {
        case 'ledger.watch':
          return watchLedger(p.since as number | undefined, call)
        case 'trading.watch':
          return watchTrading(call)
        case 'risk.watch':
          return watchRisk(call)
        case 'margin.watch':
          return gateway.margin.watch(p.account as string, (view) => call.data([{ account: p.account, view }]))
        case 'account.quote.watch':
          return watchQuotes(p.account as string, p.instruments as string[], call)
        default:
          throw new Error(`测试主机不认得 ${op}`)
      }
    },
  }

  return {
    host,
    ledger,
    gateway,
    tick() {
      gateway.tick()
      notify()
    },
    close() {
      if (closed) return
      closed = true
      listeners.clear()
      subscription.unsubscribe()
      ledgerSubscription.unsubscribe()
      gateway.dispose()
      ledger.close()
    },
  }
}
