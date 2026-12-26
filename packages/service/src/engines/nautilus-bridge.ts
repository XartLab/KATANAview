// SPDX-License-Identifier: AGPL-3.0-only
// 给界面的消息写英文（决策记录 0034：服务的消息是稳定的英文，界面按需翻）。
// 外部引擎（Nautilus）的桥的客户端（#409，docs/architecture/trading/engines.md「桥 v2」）：
// 引擎进程（k-atana 的 engine_node）自己在本机开 WebSocket，服务去连它；连不上就按退避一直试，引擎什么时候起来都能接上。
// 服务不拉起引擎：引擎闭源、面板开源，两边只认线上的帧（形状与校验在 @katanaview/market/wire 的 engine.ts）。
// 只读：桥推来的快照原样（校验、换成驼峰后）转给界面；能发的是整台 stop（可带人填的原因，#708）、解锁（k-atana#3831）和实例的暂停、只停开仓、恢复、停止、改参数（#1475，ADR 0042）、改实例上限（instance.limits）和启动预估（preview）；回执带回界面，桥不在或超时就是失败、写明原因。

import { join } from 'node:path'
import {
  checkCreate,
  checkSetParams,
  engineCatalogFrameSchema,
  engineFillsFrameSchema,
  enginePreviewFrameSchema,
  ENGINE_CAP_FIELDS,
  ENGINE_CAP_WIRE,
  ENGINE_FILLS_PAGE,
  ENGINE_BRIDGE_URL,
  ENGINE_BRIDGE_VERSION,
  engineAckSchema,
  engineSnapshotSchema,
  stopReason,
  type EngineAttachCatalog,
  type EngineCapField,
  type EngineCatalogResult,
  type EngineLimitsResult,
  type EnginePreviewResult,
  type EngineCreateInput,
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
import { compareDecimal, type RelaxRules } from '@katanaview/market/wire/engine-budget'
import { createReconnectingSocket, type ReconnectingSocket } from '../exchanges/reconnecting-socket.ts'
import type { Trading } from '../trading/ops.ts'
import { createEngineHistory } from './engine-history.ts'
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
  /** 重新接上引擎后等多久再对齐台账仓位，毫秒（测试改短）。 */
  realignSettleMs?: number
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

type Caps = Partial<Record<EngineCapField, string | undefined>>
/**
 * 金额去掉小数末尾的 0 再发：引擎确认放宽时按字符串比现值（k-atana live_limits `_unconfirmed`），
 * 现值在快照里是去过 0 的写法，存进去的也要是同一种写法。
 */
const wireAmount = (text: string) => (text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text)
const wireCaps = (caps: Caps): Record<string, string> =>
  Object.fromEntries(
    ENGINE_CAP_FIELDS.flatMap((field) => {
      const value = caps[field]
      return value === undefined ? [] : [[ENGINE_CAP_WIRE[field], wireAmount(value)]]
    }),
  )
/** 引擎报的实例限额跟要的一不一样：只看要了的项，按数值比。 */
const capsApplied = (own: Record<EngineCapField, string | null> | undefined, asked: Caps): boolean =>
  ENGINE_CAP_FIELDS.every((field) => {
    const value = asked[field]
    if (value === undefined) return true
    const actual = own?.[field]
    return actual != null && compareDecimal(actual, value) === 0
  })
/** 引擎报的限额有没有比要的更松：缺着或更大都算。 */
const looser = (own: Record<EngineCapField, string | null> | undefined, asked: Caps): boolean =>
  ENGINE_CAP_FIELDS.some((field) => {
    const value = asked[field]
    const actual = own?.[field]
    return value !== undefined && (actual == null || compareDecimal(actual, value) > 0)
  })
const wireFields = (fields: readonly EngineCapField[]) => fields.map((field) => ENGINE_CAP_WIRE[field])

/** unanswered：指令发出去了，没等到回执（超时或断线），引擎可能已经照做。 */
type CommandResult = EngineStopResult & {
  instance?: string
  message?: string
  loosens?: string[]
  unanswered?: true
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
  /** 额度存在数据目录下的 engine-budgets.json，运行记录在 engine-history/；没有数据目录，额度只在内存里、运行记录不记。 */
  budgets: { dataDir: string | undefined; relax: RelaxRules },
): { engine?: EngineBridge } {
  const url = engineUrlFromEnv(env)
  if (!url) return {}
  const budgetStorage = budgets.dataDir
    ? createBudgetFileStorage(join(budgets.dataDir, 'engine-budgets.json'))
    : undefined
  const bridge = createEngineBridge({ url, log, relax: budgets.relax, budgetStorage })
  if (!budgets.dataDir) return { engine: bridge }
  const history = createEngineHistory({ dir: join(budgets.dataDir, 'engine-history'), watch: bridge.watch, log })
  return {
    engine: {
      ...bridge,
      history: history.read,
      close() {
        void history.close()
        bridge.close()
      },
    },
  }
}

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 引擎干预日志里的原因原文（同界面一侧的 TRADE_LOCK_STOP_REASON），不是界面文案
const TRADE_LOCK_REASON = '交易锁'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 引擎干预日志里的原因原文（#1479：回撤碰线服务替人暂停），不是界面文案
const DRAWDOWN_REASON = '回撤到线'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 引擎干预日志里的原因原文（挂上后限额对不上，服务替人暂停），不是界面文案
const LIMITS_REASON = '限额没生效'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 引擎干预日志里的原因原文（挂上后回撤线没存上，服务替人暂停），不是界面文案
const BUDGET_REASON = '回撤线没存上'
/** k-atana preview.py 说这个策略没有预估的原话；引擎有限额，只是算不出下单量。 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 对引擎的原话
const NO_ESTIMATE = '暂不支持预估'
/** 重新接上引擎以后等这么久再拿它的仓位改台账：刚起来的引擎前几帧仓位可能还没读全。起步值。 */
const REALIGN_SETTLE_MS = 5_000

export function createEngineBridge(options: EngineBridgeOptions): EngineBridge {
  const url = options.url ?? ENGINE_BRIDGE_URL
  const parsed = new URL(url)
  if (parsed.protocol !== 'ws:' || !LOCAL_HOSTS.has(parsed.hostname))
    throw new Error(`引擎桥只连本机的 ws:// 地址：${url}`)
  const now = options.now ?? Date.now
  const stopTimeoutMs = options.stopTimeoutMs ?? 5000
  // 依据：k-atana 办一次挂策略最长 10 秒校验 + 8 秒等品种行情 + 10 秒登记启动（snapshot.create_command，本机实测 2~3 秒），这里留 30 秒。
  const realignSettleMs = options.realignSettleMs ?? REALIGN_SETTLE_MS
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
  let waiting: { key: string; resolve: (result: CommandResult) => void }[] = []
  // 等 preview 回答的：按发出去的 id 对。
  let previewWaiting: { id: string; resolve: (result: EnginePreviewResult) => void }[] = []
  let previewCount = 0
  // 等 catalog 回答的（引擎一次只答一份，先到先得）；最近一份留着给 create 先查。
  let catalogWaiting: ((result: EngineCatalogResult) => void)[] = []
  let lastCatalog: EngineAttachCatalog | null = null
  // 等 fills 分页回答的（一次只问一页）
  let fillsWaiting: ((result: { ok: true; page: EngineFillsPage } | { ok: false; message: string }) => void) | null =
    null

  let lockStop: EngineView['lockStop']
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
  /** 中间漏过帧（断线、引擎重启、有帧没读成）：漏掉的成交先从引擎的全历史补，还差的再以它的仓位为准对齐台账。 */
  let realignAt: number | null = null
  const ledgerGap = () => {
    realignAt = null
    gap = true
    ledgerKey = ''
    historyReady = false
    history = null
  }
  let gap = true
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
    if (gap) {
      gap = false
      realignAt = now() + realignSettleMs
    }
    const realign = realignAt !== null && now() >= realignAt
    if (!realign && key === ledgerKey && now() - ledgerAt < LEDGER_REFRESH_MS) return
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
    ledger.reports.snapshot(report.identity, realign ? { ...report.data, realign: true } : report.data)
    if (realign) realignAt = null
  }
  const ledgerGone = () => {
    if (ledger && ledgerIdentity) ledger.reports.link(ledgerIdentity, 'disconnected', false)
    ledgerGap()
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
  const settlePreview = (result: EnginePreviewResult, id?: string) => {
    const pending = previewWaiting.filter((item) => id === undefined || item.id === id)
    previewWaiting = previewWaiting.filter((item) => !pending.includes(item))
    for (const item of pending) item.resolve(result)
  }
  /** 超时没等到回执的启动指令（回执只按名字对）：回执还可能晚到，同名的先不许再发；到了交给存着的函数接着办。断线后旧回执不会再来，也告诉它。 */
  const lateCreates = new Map<string, (result: CommandResult) => void>()
  /** 还没有结果的启动（等回执、核对限额）：同名的再来一次会共用回执、改到同一个实例，先不许发。 */
  const openCreates = new Set<string>()
  /** 因为回撤线或限额没生效被服务暂停的实例，和启动时要的数：补上之前不恢复。 */
  const unguarded = new Map<string, EngineCreateInput>()
  /** 回执没到就断了线的启动：重连后的快照里认出新实例，照样把回撤线和限额管起来。known 是发指令时已有的实例。 */
  let lostCreates: { key: string; input: EngineCreateInput; known: ReadonlySet<string>; since: number | null }[] = []
  const settle = (result: CommandResult, key?: string) => {
    const late = [...lateCreates].filter(([name]) => key === undefined || name === key)
    for (const [name, answer] of late) {
      lateCreates.delete(name)
      answer(result)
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
    /** 超时以后回执才到时办什么（只有启动用）。 */
    onLate?: (result: CommandResult) => void,
  ): Promise<CommandResult> => {
    if (!socket.isOpen() || !socket.send(JSON.stringify(command)))
      return Promise.resolve({ ok: false, message: `not connected to the engine; the ${label} was not sent` })
    // 解锁的回执不带 id（回撤锁也是），只能按指令名对。
    const key =
      command.id === undefined || command.type === 'lock.release' ? command.type : `${command.type}|${command.id}`
    return new Promise<CommandResult>((resolve) => {
      const item = {
        key,
        resolve: (result: CommandResult) => {
          clearTimeout(timer)
          resolve(result)
        },
      }
      const timer = setTimeout(() => {
        waiting = waiting.filter((other) => other !== item)
        if (onLate) lateCreates.set(key, onLate)
        resolve({
          ok: false,
          message: `no ${label} acknowledgement from the engine within ${Math.round(timeoutMs / 1000)} s`,
          unanswered: true,
        })
      }, timeoutMs)
      waiting.push(item)
    })
  }

  const instanceNow = (id: string) => view.snapshot?.instances.find((item) => item.id === id)
  /** 等快照变成要的样子；到点还不是就 false。 */
  const seen = (wanted: () => boolean): Promise<boolean> => {
    if (wanted()) return Promise.resolve(true)
    return new Promise((resolve) => {
      const done = (result: boolean) => {
        clearTimeout(timer)
        listeners.delete(check)
        resolve(result)
      }
      const check = () => {
        if (wanted()) done(true)
      }
      const timer = setTimeout(() => done(false), stopTimeoutMs)
      listeners.add(check)
    })
  }

  /** 暂停刚建好的实例。引擎可能还没把它跑起来、头一次停不了：等它出现在快照里再停一次。 */
  const pauseNew = async (id: string, reason: string): Promise<CommandResult> => {
    const first = await send({ type: 'instance.pause', id, reason }, 'pause')
    if (first.ok || !(await seen(() => instanceNow(id) !== undefined))) return first
    if (instanceNow(id)?.state === 'paused') return { ok: true }
    return send({ type: 'instance.pause', id, reason }, 'pause')
  }

  const limitsCommand = async (
    command: { type: string; id: string; [field: string]: unknown },
    label: string,
  ): Promise<EngineLimitsResult> => {
    const result = await send(command, label)
    if (result.ok) return result.message ? { ok: true, message: result.message } : { ok: true }
    const loosens = ENGINE_CAP_FIELDS.filter((field) => result.loosens?.includes(ENGINE_CAP_WIRE[field]))
    return { ok: false, message: result.message, ...(loosens.length > 0 ? { loosens } : {}) }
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
          // 单笔与持仓名义上限由引擎自己查（instance.limits），服务不再存。
          limits: null,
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

  /** 不能恢复：启动时要的回撤线还没有，或者限额比要的松（人后来改过的按改的算）。 */
  const missesLimits = (id: string): boolean => {
    const own = instanceNow(id)?.ownLimits
    const bare = !budgets.states()[id]?.budget
    const asked = unguarded.get(id)
    if (asked) return (asked.budget !== undefined && bare) || looser(own, asked)
    // 服务重启过就不记得要的是多少，只看引擎的干预记录里有没有这次暂停、缺的补上没有。
    const paused = view.snapshot?.interventions?.some(
      (item) => item.instance === id && (item.reason === BUDGET_REASON || item.reason === LIMITS_REASON),
    )
    return paused === true && (bare || ENGINE_CAP_FIELDS.some((field) => own?.[field] == null))
  }

  /** 没等到回执、后来才知道挂上了的实例：人已经被告知没等到，回撤线和限额照样要管起来。 */
  const guardLate = (key: string, id: string, input: EngineCreateInput) => {
    openCreates.add(key)
    void guard(id, input, true).then((done) => {
      openCreates.delete(key)
      if (!done.ok) options.log?.(`the late start of ${input.name} has no working limits: ${done.message}`)
    })
  }
  const findLost = () => {
    for (const lost of lostCreates) {
      // 同名的又发了一次：等它有了结果再认，免得把新的当成旧的
      if (openCreates.has(lost.key) || lateCreates.has(lost.key)) continue
      const { name, catalogId, instrument } = lost.input
      const found = view.snapshot?.instances.find(
        (item) =>
          !lost.known.has(item.id) &&
          (item.id === name || item.id.endsWith(`-${name}`)) &&
          item.catalogId === catalogId &&
          (instrument === undefined || item.symbols.includes(instrument)),
      )
      lost.since ??= now()
      // 重连后过了启动最长要的时间还没有，就是没挂上
      if (found || now() - lost.since > attachTimeoutMs) lostCreates = lostCreates.filter((item) => item !== lost)
      if (found) guardLate(lost.key, found.id, lost.input)
    }
  }

  /** 发启动指令，等引擎说好了再接着办。 */
  const attach = async (key: string, input: EngineCreateInput): Promise<EngineCreateResult> => {
    const known = new Set(view.snapshot?.instances.map((item) => item.id))
    const lose = () => lostCreates.push({ key, input, known, since: null })
    const result = await send(
      {
        type: 'instance.create',
        id: input.name,
        catalog_id: input.catalogId,
        ...(input.instrument ? { instrument: input.instrument } : {}),
        ...(input.account ? { account: input.account } : {}),
        params: input.params,
        ...wireCaps(input),
      },
      'create',
      attachTimeoutMs,
      (late) => {
        if (late.ok) guardLate(key, late.instance ?? input.name, input)
        else if (late.unanswered) lose()
      },
    )
    if (!result.ok) {
      // 引擎可能已经挂上了：如实说没等到，请人去核对
      if (result.unanswered && !lateCreates.has(key)) lose()
      return { ok: false, message: result.message, ...(result.unanswered ? { error: 'unanswered' as const } : {}) }
    }
    lostCreates = lostCreates.filter((item) => item.key !== key)
    return guard(result.instance ?? input.name, input, false)
  }

  /** 实例挂上了：记回撤线、核对限额；哪一样没成都替人暂停。late 是回执超时以后才到的，人这中间改过的数不动。 */
  const guard = async (id: string, input: EngineCreateInput, late: boolean): Promise<EngineCreateResult> => {
    unguarded.delete(id)
    // 新实例还没出现在帧里（下一帧才带），额度直接记下，立刻生效。
    const kept = late && budgets.states()[id]?.budget
    const budget = input.budget && !kept ? budgets.start(id, input.budget) : undefined
    if (budget) publish(view)
    if (budget && !budget.ok) {
      unguarded.set(id, input)
      const paused = await pauseNew(id, BUDGET_REASON)
      return {
        ok: false,
        error: 'budget_not_saved',
        id,
        message: budget.message,
        paused: paused.ok,
        ...(paused.ok ? {} : { pauseMessage: paused.message }),
      }
    }
    if (ENGINE_CAP_FIELDS.some((field) => input[field] !== undefined)) {
      // 回执说好不算数，看快照里引擎真记下的限额；对不上就替人暂停。
      const own = () => instanceNow(id)?.ownLimits
      if (!(await seen(() => (late ? own() !== undefined && !looser(own(), input) : capsApplied(own(), input))))) {
        unguarded.set(id, input)
        const applied = own() ?? null
        const paused = await pauseNew(id, LIMITS_REASON)
        return {
          ok: false,
          error: 'limits_not_applied',
          id,
          applied,
          paused: paused.ok,
          message: paused.ok
            ? 'the engine did not apply the requested limits; the instance was paused'
            : paused.message,
        }
      }
    }
    return budget ? { ok: true, id, budget } : { ok: true, id }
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
          if (ack.success) {
            // 改上限的回执带回引擎的话（待生效、放宽要确认）；别的指令成功时不带。
            const limits = ack.data.cmd.startsWith('instance.limits')
            settle(
              ack.data.ok
                ? {
                    ok: true,
                    ...(ack.data.instance ? { instance: ack.data.instance } : {}),
                    ...(limits && ack.data.message ? { message: ack.data.message } : {}),
                  }
                : {
                    ok: false,
                    message: ack.data.message ?? 'the engine gave no reason',
                    ...(limits && ack.data.loosens ? { loosens: ack.data.loosens } : {}),
                  },
              ack.data.id == null ? ack.data.cmd : `${ack.data.cmd}|${ack.data.id}`,
            )
          }
          return
        }
        if (type === 'preview') {
          const parsed = enginePreviewFrameSchema.safeParse(frame)
          if (!parsed.success) {
            options.log?.('engine preview has the wrong shape', parsed.error)
            return settlePreview({ ok: false, message: `engine preview has the wrong shape: ${detail(parsed.error)}` })
          }
          const { id, ok, message, preview } = parsed.data
          // 没写是哪一次的，认不出算的是哪份上限
          if (id == null)
            return settlePreview({ ok: false, message: message ?? 'the engine preview carries no request id' })
          return settlePreview(
            ok
              ? { ok: true, preview }
              : {
                  ok: false,
                  message: message ?? 'the engine gave no reason',
                  ...(message?.includes(NO_ESTIMATE) ? { kind: 'no_estimate' as const } : {}),
                },
            id,
          )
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
          // 不认识 preview 的旧引擎回 error
          if (previewWaiting.length > 0 && typeof reason === 'string')
            return settlePreview({
              ok: false,
              message: reason,
              // 「不认识的指令: 'preview'」：引擎没有这条指令，也就没有限额
              ...(reason.includes('preview') ? { kind: 'too_old' as const } : {}),
            })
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
          ledgerGap()
          return publish({
            ...view,
            message: `engine bridge snapshot has the wrong shape (protocol version mismatch?): ${detail(snapshot.error)}`,
          })
        }
        // 事后守：算每个实例的回撤，碰线的记风控暂停并叫引擎暂停；记着风控暂停却又跑起来的（引擎重启过）再叫一次。
        const { pauses } = budgets.observe(snapshot.data)
        // 先叫停，再告诉别人：听的人（界面、台账、运行记录）慢了也挡不住这条指令。
        for (const { id, drawdown, line } of pauses) {
          options.log?.(`instance ${id} hit its drawdown line (${drawdown} >= ${line}); pausing it`)
          void send({ type: 'instance.pause', id, reason: DRAWDOWN_REASON }, 'pause').then((result) => {
            if (result.ok) return budgets.pauseAcked(id)
            options.log?.(`could not pause instance ${id} at its drawdown line: ${result.message}`)
            budgets.pauseFailed(id)
            publish(view)
          })
        }
        publish({ link: 'connected', url, snapshot: snapshot.data, receivedAt: now() })
        findLost()
        toLedger(snapshot.data)
      },
      close: (info) => {
        settle({
          ok: false,
          message: 'lost the connection to the engine before the command was acknowledged',
          unanswered: true,
        })
        settleCatalog({ ok: false, message: 'lost the connection to the engine before it answered' })
        settlePreview({ ok: false, message: 'lost the connection to the engine before it answered' })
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
      return send(trimmed ? { type: 'stop', reason: trimmed } : { type: 'stop' }, 'stop')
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
      if (command === 'resume' && missesLimits(id))
        return Promise.resolve({
          ok: false as const,
          error: 'limits_missing' as const,
          message: 'set the drawdown line and both limits of this instance before resuming it',
        })
      const trimmed = stopReason(reason)
      return send({ type: `instance.${command}`, id, ...(trimmed ? { reason: trimmed } : {}) }, command).then(
        (result) => {
          // 恢复了或停了：风控暂停的记录清掉，回撤从这一刻重新量。删了：额度一起删，同名的新实例不继承。
          if (result.ok && (command === 'resume' || command === 'stop')) {
            if (command === 'resume') unguarded.delete(id)
            budgets.released(id)
            publish(view)
          }
          if (result.ok && command === 'remove') {
            budgets.forget(id)
            unguarded.delete(id)
            publish(view)
          }
          return result.ok ? { ok: true } : result
        },
      )
    },
    release({ lock, id, token, reason }) {
      // 解锁放开加仓，同恢复一样：交易锁锁着时在服务里拒（#1494）。
      if (orders?.locked())
        return Promise.resolve({
          ok: false as const,
          error: 'trading_locked' as const,
          message: 'trading is locked; unlock before releasing an engine lock',
        })
      // 回执认不出是哪把锁，一次只能有一条在等。
      if (waiting.some((item) => item.key === 'lock.release'))
        return Promise.resolve({ ok: false, message: 'another lock release is still waiting for the engine' })
      const trimmed = stopReason(reason)
      return send(
        { type: 'lock.release', lock, ...(id === null ? {} : { id }), token, ...(trimmed ? { reason: trimmed } : {}) },
        'lock release',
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
      ledgerGap()
      if (view.snapshot) toLedger(view.snapshot)
    },
    async confirmBudget(id) {
      const result = budgets.confirm(id)
      publish(view)
      return result
    },
    async tradeLocked() {
      const trading = (view.snapshot?.instances ?? []).filter(
        (item) => item.state === 'running' || item.state === 'entries_stopped' || item.state === 'unknown',
      )
      lockStop = undefined
      publish(view)
      const [, stopped] = await Promise.all([
        Promise.allSettled(
          trading.map((item) => send({ type: 'instance.pause', id: item.id, reason: TRADE_LOCK_REASON }, 'pause')),
        ),
        send({ type: 'stop', reason: TRADE_LOCK_REASON }, 'stop'),
      ])
      lockStop = stopped.ok ? { at: now(), ok: true } : { at: now(), ok: false, message: stopped.message }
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
      const capped = input.maxNotional !== undefined || input.maxPositionNotional !== undefined
      // 不认识限额的旧引擎会照样启动、把限额悄悄丢掉：它的实例都不带 own_limits。
      const running = view.snapshot?.instances ?? []
      if (capped && running.length > 0 && running.every((item) => item.ownLimits === undefined))
        return {
          ok: false,
          error: 'limits_unsupported',
          message: 'this engine does not support instance limits; upgrade it first',
        }
      const key = `instance.create|${input.name}`
      if (openCreates.has(key) || lateCreates.has(key))
        return {
          ok: false,
          error: 'unanswered',
          message: 'an earlier request to create this instance is still unanswered; check the run center first',
        }
      // 回撤线只有服务在看，存不下就等于没有：先试写，不行就不启动。
      const unwritable = input.budget ? budgets.unwritable() : null
      if (unwritable !== null) return { ok: false, error: 'budget_unavailable', message: unwritable }
      openCreates.add(key)
      try {
        return await attach(key, input)
      } finally {
        openCreates.delete(key)
      }
    },
    preview(input) {
      const id = `preview-${++previewCount}`
      const frame = {
        type: 'preview',
        id,
        catalog_id: input.catalogId,
        ...(input.instrument ? { instrument: input.instrument } : {}),
        params: input.params,
        ...wireCaps(input),
      }
      if (!socket.isOpen() || !socket.send(JSON.stringify(frame)))
        return Promise.resolve({ ok: false, message: 'not connected to the engine; the preview was not sent' })
      return new Promise<EnginePreviewResult>((resolve) => {
        const item = {
          id,
          resolve: (result: EnginePreviewResult) => {
            clearTimeout(timer)
            resolve(result)
          },
        }
        // 引擎要现拉 K 线，和挂策略用同一个时限。
        const timer = setTimeout(() => {
          previewWaiting = previewWaiting.filter((other) => other !== item)
          resolve({
            ok: false,
            message: `no preview from the engine within ${Math.round(attachTimeoutMs / 1000)} s`,
          })
        }, attachTimeoutMs)
        previewWaiting.push(item)
      })
    },
    setLimits(id, { values, confirmed, expected, reason }) {
      const trimmed = stopReason(reason)
      return limitsCommand(
        {
          type: 'instance.limits',
          id,
          values: wireCaps(values),
          confirmed,
          ...(expected ? { expected: wireCaps(expected) } : {}),
          ...(trimmed ? { reason: trimmed } : {}),
        },
        'set_limits',
      ).then((result) => {
        // 人自己改的数，核对按改过的算
        const asked = unguarded.get(id)
        if (result.ok && asked) unguarded.set(id, { ...asked, ...values })
        return result
      })
    },
    confirmLimits(id, fields, expected) {
      return limitsCommand(
        { type: 'instance.limits.confirm', id, fields: wireFields(fields), expected: wireCaps(expected) },
        'confirm_limits',
      )
    },
    cancelLimits(id, fields) {
      return limitsCommand(
        { type: 'instance.limits.cancel', id, ...(fields ? { fields: wireFields(fields) } : {}) },
        'cancel_limits',
      )
    },
    close() {
      unwatchFeed?.()
      socket.stop()
      settle({ ok: false, message: 'the local service is shutting down' })
      settleCatalog({ ok: false, message: 'the local service is shutting down' })
      settlePreview({ ok: false, message: 'the local service is shutting down' })
      fillsWaiting?.({ ok: false, message: 'the local service is shutting down' })
      listeners.clear()
    },
  }
}
