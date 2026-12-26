// SPDX-License-Identifier: AGPL-3.0-only
// 给界面的消息写英文（决策记录 0034：服务的消息是稳定的英文，界面按需翻）。
// 外部引擎（Nautilus）的桥的客户端（#409，docs/architecture/trading/engines.md「桥 v2」）：
// 引擎进程（k-atana 的 engine_node）自己在本机开 WebSocket，服务去连它；连不上就按退避一直试，引擎什么时候起来都能接上。
// 服务不拉起引擎：引擎闭源、面板开源，两边只认线上的帧（形状与校验在 @katanaview/market/wire 的 engine.ts）。
// 只读：桥推来的快照原样（校验、换成驼峰后）转给界面；能发的是整台 stop（可带人填的原因，#708）和实例的暂停、只停开仓、恢复、停止、改参数（#1475，ADR 0042）；回执带回界面，桥不在或超时就是失败、写明原因。

import { join } from 'node:path'
import {
  checkCreate,
  checkSetParams,
  engineCatalogFrameSchema,
  engineFillsFrameSchema,
  ENGINE_FILLS_PAGE,
  ENGINE_BRIDGE_URL,
  ENGINE_BRIDGE_VERSION,
  engineAckSchema,
  engineSnapshotSchema,
  engineTrading,
  stopReason,
  type EngineAttachCatalog,
  type EngineCatalogResult,
  type EngineCreateResult,
  type EngineFill,
  type EngineFillsPage,
  type EngineHost,
  type EngineSetParamsResult,
  type EngineStopResult,
  type EngineSnapshot,
  type EngineView,
} from '@katanaview/market/wire/engine'
import {
  ENGINE_ORDER_FRAMES,
  engineOrderAmendSchema,
  engineOrderCancelSchema,
  engineOrderResumeSchema,
  engineOrderSubmitSchema,
  type EngineOrderFeedItem,
  type EngineOrderGateway,
  type EngineOrderInstance,
  type EngineOrderIntent,
  type EngineOrderRejectRecord,
} from '@katanaview/market/wire/engine-orders'
import { type RelaxRules } from '@katanaview/market/wire/engine-budget'
import { createReconnectingSocket, type ReconnectingSocket } from '../exchanges/reconnecting-socket.ts'
import type { Trading } from '../trading/ops.ts'
import { engineIdentity, engineReport, reportKey } from './engine-ledger.ts'
import { createBudgetFileStorage, createInstanceBudgets, type BudgetStorage } from './instance-budgets.ts'

export type EngineBridgeOptions = {
  /** 桥的地址；只认本机（127.0.0.1 / localhost / [::1]）。 */
  url?: string
  /** 等停止回执最多多久，毫秒。 */
  stopTimeoutMs?: number
  /** 等挂策略回执与 catalog 回答最多多久，毫秒（引擎在节点线程里建策略、读品种主表，比别的指令慢）。 */
  attachTimeoutMs?: number
  /**
   * 放宽额度的冷却与作废规则。不在这里写默认：0021 的那一份在 execution 里（relaxWindow、relaxPhase），而服务里只有 trading/ops.ts 能引入 execution，
   * 所以由入口从 ops.ts 的 RELAX_RULES 传进来，只有一个出处。
   */
  relax: RelaxRules
  /** 额度的存档；不给就只在内存里（测试）。 */
  budgetStorage?: BudgetStorage
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

/** 引擎的成交进台账要的两样（交易模块给）：回报入口与品种规格登记。 */
export type EngineLedgerTarget = Pick<Trading, 'reports' | 'addSpecs'>

export type EngineBridge = EngineHost & {
  /** 交易模块接上：每一帧里订单状态或成交变了，就把引擎账户的委托、成交、持仓、余额经回报入口写进台账。 */
  attachLedger(target: EngineLedgerTarget): void
  close(): void
}

// 余额也要跟着走：订单与成交都没变时，至少这么久写一次（台账账户表的余额、浮动盈亏）。起步值，待定。
const LEDGER_REFRESH_MS = 30_000

const detail = (error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }): string => {
  const first = error.issues[0]
  return first ? `${first.path.map(String).join('.')}: ${first.message}`.slice(0, 300) : 'unknown'
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** 环境变量 KATANA_ENGINE_URL 给桥的地址；off 关掉（这个服务不连引擎）。 */
export function engineUrlFromEnv(env: Record<string, string | undefined>): string | null {
  const raw = env.KATANA_ENGINE_URL?.trim()
  if (raw === 'off') return null
  return raw || ENGINE_BRIDGE_URL
}

/** 按环境变量造桥的客户端（正式与开发入口共用）；关掉时返回空对象。 */
export function engineFromEnv(
  env: Record<string, string | undefined>,
  log: EngineBridgeOptions['log'],
  /** 额度存在数据目录下的 engine-budgets.json；没有数据目录就只在内存里。 */
  budgets: { dataDir: string | undefined; relax: RelaxRules },
): { engine?: EngineBridge } {
  const url = engineUrlFromEnv(env)
  if (!url) return {}
  const budgetStorage = budgets.dataDir
    ? createBudgetFileStorage(join(budgets.dataDir, 'engine-budgets.json'))
    : undefined
  return { engine: createEngineBridge({ url, log, relax: budgets.relax, budgetStorage }) }
}

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 引擎干预日志里的原因原文（同界面一侧的 TRADE_LOCK_STOP_REASON），不是界面文案
const TRADE_LOCK_REASON = '交易锁'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 引擎干预日志里的原因原文（#1479：回撤碰线服务替人暂停），不是界面文案
const DRAWDOWN_REASON = '回撤到线'

export function createEngineBridge(options: EngineBridgeOptions): EngineBridge {
  const url = options.url ?? ENGINE_BRIDGE_URL
  const parsed = new URL(url)
  if (parsed.protocol !== 'ws:' || !LOCAL_HOSTS.has(parsed.hostname))
    throw new Error(`引擎桥只连本机的 ws:// 地址：${url}`)
  const now = options.now ?? Date.now
  const stopTimeoutMs = options.stopTimeoutMs ?? 5000
  // 依据：k-atana 办一次挂策略最长 10 秒校验 + 8 秒等品种行情 + 10 秒登记启动（snapshot.create_command，本机实测 2~3 秒），这里留 30 秒。
  const attachTimeoutMs = options.attachTimeoutMs ?? 30_000
  const listeners = new Set<(view: EngineView) => void>()
  const budgets = createInstanceBudgets({
    storage: options.budgetStorage,
    now,
    relax: options.relax,
    log: options.log,
  })
  let view: EngineView = { link: 'connecting', url, snapshot: null, receivedAt: null, budgets: budgets.states() }
  // 等回执的：键是 `指令` 或 `指令|实例 id`（回执带同样的 cmd 和 id）。
  let waiting: { key: string; resolve: (result: EngineStopResult & { instance?: string }) => void }[] = []
  // 等 catalog 回答的（引擎一次只答一份，先到先得）；最近一份留着给 create 先查。
  let catalogWaiting: ((result: EngineCatalogResult) => void)[] = []
  let lastCatalog: EngineAttachCatalog | null = null
  // 等 fills 分页回答的（一次只问一页）
  let fillsWaiting: ((result: { ok: true; page: EngineFillsPage } | { ok: false; message: string }) => void) | null =
    null

  let lockStop: EngineView['lockStop']
  // 整台停止的回执不带编号：同时发两条分不清回的是哪一条，所以一条有了结果才发下一条
  let stopQueue: Promise<unknown> = Promise.resolve()
  // 超时没等到、以后可能才来的停止回执有几份。回执按发出的次序来，所以下一条停止先把这些认给前面的；
  // 超时后才来的，按次序认到最后那条停止头上
  let lateStops = 0
  let heldStop: { result: EngineStopResult; frame: number } | null = null
  // 锁交易那条停止超时了、它自己的回执还没来：来了要改写 lockStop
  let lateLock = false
  // 收到过几帧快照、最近一条停止有结果时是第几帧：回执和之后的帧可能挤在同一刻到
  let frames = 0
  let settledAtFrame = 0
  const sendStop = (reason?: string) => {
    const sent = stopQueue.then(() => {
      lateLock = false
      return send(reason ? { type: 'stop', reason } : { type: 'stop' }, 'stop')
    })
    stopQueue = sent
    return sent
  }
  /** 收到停止请求不等于停好了：看之后的快照。锁着的时候一直看，解锁以后实例恢复了也不改这一次的结论。 */
  const checkStopped = (snapshot: EngineSnapshot) => {
    if (!lockStop || !(orders ? orders.locked() : lockStop.stoppedAt === null)) return
    const running = snapshot.instances.filter(engineTrading).map((item) => item.id)
    if (snapshot.engine.state !== 'stopped' || running.length > 0) {
      lockStop = { ...lockStop, running, stoppedAt: null }
      return
    }
    // 亲眼看到停了，有没有回执都算引擎停了
    const { message: _message, ...rest } = lockStop
    lockStop = { ...rest, ok: true, running, stoppedAt: lockStop.stoppedAt ?? now() }
  }
  // 引擎的下单意图交给网关（#1490）：入口接线时装上；被拒的留最近 50 条给运行中心看
  let orders: EngineOrderGateway | null = null
  let rejects: EngineOrderRejectRecord[] = []
  let unwatchFeed: (() => void) | undefined
  let ledger: EngineLedgerTarget | null = null
  let ledgerKey = ''
  let ledgerAt = 0
  let ledgerIdentity: ReturnType<typeof engineIdentity> = null
  // 快照只带最近的成交（fills_truncated）时，新台账要先取全历史再算持仓与方向；取全以后才写，没取到下一帧再试
  let historyReady = false
  let historyBusy = false
  let historyRetryAt = 0
  let history: EngineFill[] | null = null
  const askFills = (after: number) => {
    type Reply = { ok: true; page: EngineFillsPage } | { ok: false; message: string }
    if (!socket.isOpen() || !socket.send(JSON.stringify({ type: 'fills', after, limit: ENGINE_FILLS_PAGE })))
      return Promise.resolve<Reply>({ ok: false, message: 'not connected to the engine' })
    return new Promise<Reply>((resolve) => {
      const done = (result: Reply) => {
        clearTimeout(timer)
        fillsWaiting = null
        resolve(result)
      }
      const timer = setTimeout(
        () => done({ ok: false, message: 'no fills page from the engine in time' }),
        stopTimeoutMs,
      )
      fillsWaiting = done
    })
  }
  const loadHistory = async (): Promise<EngineFill[] | null> => {
    const all = new Map<string, EngineFill>()
    let after = 0
    for (;;) {
      const result = await askFills(after)
      if (!result.ok) {
        options.log?.(`could not page the engine fill history: ${result.message}`)
        return null
      }
      for (const fill of result.page.fills) all.set(fill.tradeId, fill)
      const next = result.page.next
      if (next === null) return [...all.values()]
      if (next <= after) {
        options.log?.('the engine fills page does not advance; giving up on the history')
        return null
      }
      after = next
    }
  }
  const backfill = async (target: EngineLedgerTarget) => {
    historyBusy = true
    const loaded = await loadHistory()
    historyBusy = false
    if (ledger !== target) return
    if (!loaded) {
      historyRetryAt = now() + 5000
      return
    }
    history = loaded
    historyReady = true
    if (view.snapshot) toLedger(view.snapshot)
  }
  const toLedger = (snapshot: EngineSnapshot) => {
    if (!ledger) return
    const key = reportKey(snapshot)
    if (key === ledgerKey && now() - ledgerAt < LEDGER_REFRESH_MS) return
    if (snapshot.fillsTruncated && !historyReady) {
      if (!historyBusy && now() >= historyRetryAt) void backfill(ledger)
      return
    }
    const known = new Set(history?.map((fill) => fill.tradeId))
    const full = history
      ? { ...snapshot, fills: [...history, ...snapshot.fills.filter((fill) => !known.has(fill.tradeId))] }
      : snapshot
    const report = engineReport(full, now())
    if (!report) return
    history = null
    ledgerKey = key
    ledgerAt = now()
    ledgerIdentity = report.identity
    ledger.addSpecs(report.specs)
    ledger.reports.snapshot(report.identity, report.data)
  }
  const ledgerGone = () => {
    if (ledger && ledgerIdentity) ledger.reports.link(ledgerIdentity, 'disconnected', false)
    ledgerKey = ''
  }
  const guards = (next: Pick<EngineView, 'snapshot'>): EngineView['accountGuards'] => {
    if (!orders || !next.snapshot) return undefined
    const out: Record<string, 'before' | 'after'> = {}
    for (const item of next.snapshot.instances) out[item.account] = orders.gated(item.account) ? 'before' : 'after'
    return out
  }
  const publish = (next: Omit<EngineView, 'budgets' | 'lockStop' | 'orderRejects' | 'accountGuards'>) => {
    const accountGuards = guards(next)
    view = {
      ...next,
      budgets: budgets.states(),
      ...(lockStop ? { lockStop } : {}),
      ...(rejects.length > 0 ? { orderRejects: rejects } : {}),
      ...(accountGuards ? { accountGuards } : {}),
    }
    for (const listener of listeners) listener(view)
  }
  const settleCatalog = (result: EngineCatalogResult) => {
    const pending = catalogWaiting
    catalogWaiting = []
    for (const resolve of pending) resolve(result)
  }
  const askCatalog = (): Promise<EngineCatalogResult> => {
    if (!socket.isOpen() || !socket.send(JSON.stringify({ type: 'catalog' })))
      return Promise.resolve({ ok: false, message: 'not connected to the engine; cannot read its strategy catalog' })
    return new Promise<EngineCatalogResult>((resolve) => {
      const done = (result: EngineCatalogResult) => {
        clearTimeout(timer)
        resolve(result)
      }
      const timer = setTimeout(() => {
        catalogWaiting = catalogWaiting.filter((other) => other !== done)
        resolve({
          ok: false,
          message: `no strategy catalog from the engine within ${Math.round(attachTimeoutMs / 1000)} s`,
        })
      }, attachTimeoutMs)
      catalogWaiting.push(done)
    })
  }
  const settle = (result: EngineStopResult & { instance?: string }, key?: string) => {
    if (key === undefined) {
      lateStops = 0
      heldStop = null
    } else if (key === 'stop' && lateStops > 0) {
      lateStops -= 1
      if (waiting.some((item) => item.key === 'stop')) heldStop = { result, frame: frames }
      else if (lateStops === 0 && lateLock && lockStop && lockStop.stoppedAt === null) {
        lateLock = false
        const { message: _message, ...rest } = lockStop
        lockStop = { ...rest, ok: result.ok, ...(result.ok ? {} : { message: result.message }) }
        publish(view)
      }
      return
    }
    const pending = waiting.filter((item) => key === undefined || item.key === key)
    waiting = waiting.filter((item) => !pending.includes(item))
    for (const item of pending) item.resolve(result)
  }

  /** 发一条指令，等同键的回执（5 秒）；桥不在就直接失败。 */
  const send = (
    command: { type: string; id?: string; [field: string]: unknown },
    label: string,
    timeoutMs = stopTimeoutMs,
  ): Promise<EngineStopResult & { instance?: string }> => {
    if (!socket.isOpen() || !socket.send(JSON.stringify(command))) {
      // 没发出去：手里的快照都是之前的，不能拿来证明这一次停了
      if (command.type === 'stop') settledAtFrame = frames
      return Promise.resolve({ ok: false, message: `not connected to the engine; the ${label} was not sent` })
    }
    const key = command.id === undefined ? command.type : `${command.type}|${command.id}`
    return new Promise<EngineStopResult & { instance?: string }>((resolve) => {
      const item = {
        key,
        resolve: (result: EngineStopResult & { instance?: string }) => {
          clearTimeout(timer)
          if (key === 'stop') {
            settledAtFrame = frames
            heldStop = null
          }
          resolve(result)
        },
      }
      const timer = setTimeout(() => {
        waiting = waiting.filter((other) => other !== item)
        const held = key === 'stop' ? heldStop : null
        if (key === 'stop') lateStops += 1
        item.resolve({
          ok: false,
          message: `no ${label} acknowledgement from the engine within ${Math.round(timeoutMs / 1000)} s`,
        })
        // 等的时候来过一份、分不清是哪一条的：不当成这一条的结果，但引擎还活着，那之后的快照算数
        if (held) settledAtFrame = held.frame
      }, timeoutMs)
      if (key === 'stop') heldStop = null
      waiting.push(item)
    })
  }

  /** 订单与成交的更新发给引擎（#1493）：连着就发；没连着的留在网关的 backlog 里，引擎重连后发 order.resume 再补。 */
  const sendFeed = (items: readonly EngineOrderFeedItem[]) => {
    for (const item of items) socket.send(JSON.stringify({ v: ENGINE_BRIDGE_VERSION, ...item }))
  }
  function handleResume(frame: unknown) {
    const parsed = engineOrderResumeSchema.safeParse(frame)
    if (!parsed.success) return options.log?.(`engine order.resume has the wrong shape: ${detail(parsed.error)}`)
    if (orders) sendFeed(orders.backlog(parsed.data.since))
  }

  /** 引擎发来的下单意图：校验形状 → 查实例（用服务自己的快照和额度，不信帧里自报的）→ 交给网关 → 回 ack 或 reject。 */
  function handleOrderFrame(frame: unknown) {
    const type = (frame as { type: string }).type
    const parsed =
      type === 'order.submit'
        ? engineOrderSubmitSchema.safeParse(frame)
        : type === 'order.amend'
          ? engineOrderAmendSchema.safeParse(frame)
          : engineOrderCancelSchema.safeParse(frame)
    const claimed = (frame as { client_order_id?: unknown } | null)?.client_order_id
    if (!parsed.success) {
      options.log?.(`engine order frame has the wrong shape: ${detail(parsed.error)}`)
      if (typeof claimed === 'string' && claimed.length > 0 && claimed.length <= 64)
        socket.send(
          JSON.stringify({
            v: ENGINE_BRIDGE_VERSION,
            type: 'order.reject',
            client_order_id: claimed,
            reason: `the order frame has the wrong shape: ${detail(parsed.error)}`,
            check: 'invalid',
          }),
        )
      return
    }
    const intent: EngineOrderIntent = parsed.data
    const found = view.snapshot?.instances.find((item) => item.id === intent.instance_id)
    const state = view.budgets[intent.instance_id]
    const instance: EngineOrderInstance | null = found
      ? {
          id: found.id,
          account: found.account,
          // 引擎只知道 paused；服务记了回撤暂停的，对网关说 risk_paused
          state: found.state === 'paused' && state?.riskPaused ? 'risk_paused' : found.state,
          limits: state?.budget
            ? { maxPosition: state.budget.maxPosition, maxOrderNotional: state.budget.maxOrderNotional }
            : null,
        }
      : null
    const reply = orders
      ? orders.handle(intent, instance)
      : ({
          v: intent.v,
          type: 'order.reject',
          client_order_id: intent.client_order_id,
          reason: 'the local service has no order gateway attached',
          check: 'unknown',
        } as const)
    socket.send(JSON.stringify(reply))
    if (reply.type === 'order.reject') {
      rejects = [
        {
          at: now(),
          instance: intent.instance_id,
          clientOrderId: reply.client_order_id,
          check: reply.check,
          reason: reply.reason,
        },
        ...rejects,
      ].slice(0, 50)
      publish(view)
    }
  }

  const socket: ReconnectingSocket = createReconnectingSocket(
    {
      url: () => url,
      // 本机进程：起来很快，退避上限短一些，引擎一启动面板就能看到。
      backoff: { baseMs: 500, maxMs: 5000 },
      // 桥每 0.5 秒推一帧；10 秒没动静就是半开的连接。
      idleMs: 10_000,
      stableMs: 5_000,
      now,
    },
    {
      // 断线时保留末帧供诊断。同址重连也要等这条连接自己的首帧（#3162）。
      open: () => publish({ link: 'connected', url, snapshot: null, receivedAt: null }),
      message: (text) => {
        let frame: unknown
        try {
          frame = JSON.parse(text)
        } catch {
          return publish({ ...view, message: 'engine bridge sent a frame that is not JSON' })
        }
        const type = (frame as { type?: unknown } | null)?.type
        if (type === 'ack') {
          const ack = engineAckSchema.safeParse(frame)
          if (ack.success)
            settle(
              ack.data.ok
                ? { ok: true, ...(ack.data.instance ? { instance: ack.data.instance } : {}) }
                : { ok: false, message: ack.data.message ?? 'the engine gave no reason' },
              ack.data.id === undefined ? ack.data.cmd : `${ack.data.cmd}|${ack.data.id}`,
            )
          return
        }
        if (type === 'catalog') {
          const parsed = engineCatalogFrameSchema.safeParse(frame)
          if (!parsed.success) {
            options.log?.('engine catalog has the wrong shape', parsed.error)
            return settleCatalog({
              ok: false,
              message: `engine catalog has the wrong shape: ${detail(parsed.error)}`,
            })
          }
          lastCatalog = parsed.data
          return settleCatalog({ ok: true, catalog: parsed.data })
        }
        if (type === 'fills') {
          const parsed = engineFillsFrameSchema.safeParse(frame)
          const waiter = fillsWaiting
          if (!parsed.success) {
            options.log?.('engine fills page has the wrong shape', parsed.error)
            return waiter?.({ ok: false, message: `engine fills page has the wrong shape: ${detail(parsed.error)}` })
          }
          return waiter?.({ ok: true, page: parsed.data })
        }
        if (type === 'order.resume') return handleResume(frame)
        if (typeof type === 'string' && (ENGINE_ORDER_FRAMES as readonly string[]).includes(type))
          return handleOrderFrame(frame)
        if (type === 'error') {
          // 引擎答不了 catalog（不接挂策略）也回 error：等着的 catalog 拿这条原因
          const reason = (frame as { message?: unknown }).message
          if (catalogWaiting.length > 0 && typeof reason === 'string')
            return settleCatalog({ ok: false, message: reason })
          if (fillsWaiting && typeof reason === 'string') return fillsWaiting({ ok: false, message: reason })
          return options.log?.(`engine bridge replied with an error: ${text.slice(0, 200)}`)
        }
        const version = (frame as { v?: unknown } | null)?.v
        if (typeof version === 'number' && version !== ENGINE_BRIDGE_VERSION) {
          // 版本不对不读帧（不做 v1 兼容）；但连接和停止照常，明确告诉界面要升级。
          // 上一份 v2 快照一起清掉（#1485）：会话中途引擎退回 v1 时，它的实例与持仓已经过时，界面按「协议不匹配」的空态显示，不再读它。
          return publish({
            ...view,
            snapshot: null,
            message: `the engine speaks bridge protocol v${version}; v${ENGINE_BRIDGE_VERSION} is required, upgrade the engine`,
            protocolMismatch: { engine: version, required: ENGINE_BRIDGE_VERSION },
          })
        }
        const snapshot = engineSnapshotSchema.safeParse(frame)
        if (!snapshot.success) {
          options.log?.('engine bridge snapshot has the wrong shape', snapshot.error)
          return publish({
            ...view,
            message: `engine bridge snapshot has the wrong shape (protocol version mismatch?): ${detail(snapshot.error)}`,
          })
        }
        // 事后守：算每个实例的回撤，碰线的记风控暂停并叫引擎暂停；记着风控暂停却又跑起来的（引擎重启过）再叫一次。
        const { pauses } = budgets.observe(snapshot.data)
        frames += 1
        checkStopped(snapshot.data)
        publish({ link: 'connected', url, snapshot: snapshot.data, receivedAt: now() })
        toLedger(snapshot.data)
        for (const { id, drawdown, line } of pauses) {
          options.log?.(`instance ${id} hit its drawdown line (${drawdown} >= ${line}); pausing it`)
          void send({ type: 'instance.pause', id, reason: DRAWDOWN_REASON }, 'pause').then((result) => {
            if (result.ok) return budgets.pauseAcked(id)
            options.log?.(`could not pause instance ${id} at its drawdown line: ${result.message}`)
            budgets.pauseFailed(id)
            publish(view)
          })
        }
      },
      close: (info) => {
        settle({ ok: false, message: 'lost the connection to the engine before the command was acknowledged' })
        settleCatalog({ ok: false, message: 'lost the connection to the engine before it answered' })
        fillsWaiting?.({ ok: false, message: 'lost the connection to the engine' })
        ledgerGone()
        budgets.disconnected()
        // 连接断了：引擎没在跑，之前的版本不匹配不再成立（重连后新来的帧会重新判断）。
        publish({
          ...view,
          protocolMismatch: undefined,
          link: 'connecting',
          message: info.error
            ? `cannot reach the engine: ${info.error}`
            : 'the engine is not running (or the bridge closed); reconnecting',
        })
      },
    },
  )
  socket.start()

  return {
    watch(push) {
      listeners.add(push)
      push(view)
      return () => listeners.delete(push)
    },
    stop(reason) {
      // 原因只在有字时带（k-atana #220 的桥收 {"type":"stop","reason":"…"}，不带的记「panel stop (未填)」）。
      const trimmed = stopReason(reason)
      return sendStop(trimmed)
    },
    instance(command, id, reason) {
      // 交易锁锁着时不恢复（ADR 0042 写指令那张表，#1494）：锁在服务里（0029），这道关也在服务里拦，不只靠界面把按钮灰掉。
      // 暂停、只停开仓、停止只会让实例少交易，照常转发；没接交易模块（没有网关）就没有交易锁可查。
      if (command === 'resume' && orders?.locked())
        return Promise.resolve({
          ok: false as const,
          error: 'trading_locked' as const,
          message: 'trading is locked; unlock before resuming an instance',
        })
      const trimmed = stopReason(reason)
      return send({ type: `instance.${command}`, id, ...(trimmed ? { reason: trimmed } : {}) }, command).then(
        (result) => {
          // 恢复了或停了：风控暂停的记录清掉，回撤从这一刻重新量。删了：额度一起删，同名的新实例不继承。
          if (result.ok && (command === 'resume' || command === 'stop')) {
            budgets.released(id)
            publish(view)
          }
          if (result.ok && command === 'remove') {
            budgets.forget(id)
            publish(view)
          }
          return result.ok ? { ok: true } : result
        },
      )
    },
    claim(command, id, positions) {
      const sent = positions.map(({ instrumentId, quantity }) => ({ instrument_id: instrumentId, quantity }))
      return send({ type: `instance.${command}`, id, positions: sent }, command).then((result) =>
        result.ok ? { ok: true } : result,
      )
    },
    async setBudget(id, budget) {
      if (!view.snapshot?.instances.some((item) => item.id === id))
        return { ok: false, message: `no instance "${id}" in the latest frame from the engine` }
      const result = budgets.set(id, budget)
      publish(view)
      return result
    },
    attachOrders(gateway) {
      unwatchFeed?.()
      orders = gateway
      unwatchFeed = gateway.watch((items) => {
        if (view.link === 'connected') sendFeed(items)
      })
      publish(view)
    },
    attachLedger(target) {
      ledger = target
      ledgerKey = ''
      historyReady = false
      history = null
      if (view.snapshot) toLedger(view.snapshot)
    },
    async confirmBudget(id) {
      const result = budgets.confirm(id)
      publish(view)
      return result
    },
    async tradeLocked(estopId) {
      const trading = (view.snapshot?.instances ?? []).filter(engineTrading)
      lockStop = undefined
      publish(view)
      const [, stopped] = await Promise.all([
        Promise.allSettled(
          trading.map((item) => send({ type: 'instance.pause', id: item.id, reason: TRADE_LOCK_REASON }, 'pause')),
        ),
        sendStop(TRADE_LOCK_REASON),
      ])
      lateLock = lateStops > 0
      lockStop = {
        at: now(),
        ok: stopped.ok,
        ...(stopped.ok ? {} : { message: stopped.message }),
        ...(estopId === undefined ? {} : { estopId }),
        stoppedAt: null,
        running: (view.snapshot?.instances ?? []).filter(engineTrading).map((item) => item.id),
      }
      if (view.snapshot && frames > settledAtFrame) checkStopped(view.snapshot)
      publish(view)
    },
    async setParams(id, params): Promise<EngineSetParamsResult> {
      // 两道检查都在转发之前，拿最后一帧：不在 paused、参数不合 schema 都不发给引擎。
      const refused = checkSetParams(view.snapshot, id, params)
      if (refused) return refused
      return send({ type: 'instance.set_params', id, params }, 'set_params')
    },
    catalog: askCatalog,
    async create(input): Promise<EngineCreateResult> {
      const catalog = lastCatalog ?? (await askCatalog().then((result) => (result.ok ? result.catalog : null)))
      if (!catalog) return { ok: false, message: 'cannot read the engine strategy catalog to check the request' }
      const fields = checkCreate(catalog, input)
      if (fields)
        return {
          ok: false,
          error: 'invalid',
          fields,
          message: Object.entries(fields)
            .map(([key, text]) => `${key}: ${text}`)
            .join('; '),
        }
      // 目录可能异步返回，在发出创建命令前复核交易锁（与恢复实例相同）。
      if (orders?.locked()) return { ok: false, message: 'trading is locked; unlock before creating an instance' }
      const result = await send(
        {
          type: 'instance.create',
          id: input.name,
          catalog_id: input.catalogId,
          ...(input.instrument ? { instrument: input.instrument } : {}),
          ...(input.account ? { account: input.account } : {}),
          params: input.params,
        },
        'create',
        attachTimeoutMs,
      )
      if (!result.ok) return result
      const id = result.instance ?? input.name
      if (!input.budget) return { ok: true, id }
      // 新实例还没出现在帧里（下一帧才带），额度直接记下：新增不是放宽，立刻生效。
      const budget = budgets.set(id, input.budget)
      publish(view)
      return { ok: true, id, budget }
    },
    close() {
      unwatchFeed?.()
      socket.stop()
      settle({ ok: false, message: 'the local service is shutting down' })
      settleCatalog({ ok: false, message: 'the local service is shutting down' })
      fillsWaiting?.({ ok: false, message: 'the local service is shutting down' })
      listeners.clear()
    },
  }
}
