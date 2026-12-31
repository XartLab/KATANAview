// SPDX-License-Identifier: AGPL-3.0-only
// 给界面的消息写英文（决策记录 0034：服务的消息是稳定的英文，界面按需翻）。
// 外部引擎（Nautilus）的桥的客户端（#409，docs/architecture/trading/engines.md「桥 v2」）：
// 引擎进程（k-atana 的 engine_node）自己在本机开 WebSocket，服务去连它；连不上就按退避一直试，引擎什么时候起来都能接上。
// 服务不拉起引擎：引擎闭源、面板开源，两边只认线上的帧（形状与校验在 @katanaview/market/wire 的 engine.ts）。
// 只读：桥推来的快照原样（校验、换成驼峰后）转给界面；能发的是整台 stop（可带人填的原因，#708）、解锁（k-atana#3831）和实例的暂停、只停开仓、恢复、停止、改参数（#1475，ADR 0042）、改实例上限（instance.limits）和启动预估（preview）；回执带回界面，桥不在或超时就是失败、写明原因。

import { join } from 'node:path'
import {
  AI_KEY_ENV_REFUSED,
  aiKeyEnvRefused,
  checkCreate,
  checkSetParams,
  engineCatalogFrameSchema,
  engineFillsFrameSchema,
  enginePreviewFrameSchema,
  ENGINE_CAP_FIELDS,
  ENGINE_EXIT_FIELDS,
  ENGINE_EXIT_WIRE,
  ENGINE_LIMIT_FIELDS,
  ENGINE_LIMIT_WIRE,
  ENGINE_CAP_WIRE,
  ENGINE_FILLS_PAGE,
  ENGINE_BRIDGE_URL,
  ENGINE_STALE_MS,
  ENGINE_BRIDGE_VERSION,
  engineAckSchema,
  engineSnapshotSchema,
  engineTrading,
  stopReason,
  type EngineAttachCatalog,
  type EngineCapField,
  type EngineExitField,
  type EngineLimitField,
  type EngineLimitValues,
  type EngineCatalogResult,
  type EngineLimitGap,
  type EngineLimitsResult,
  type EnginePreviewResult,
  engineVolumesFrameSchema,
  type EngineVolumesResult,
  type EngineCreateInput,
  type EngineCreateResult,
  type EngineFill,
  type EngineFillsPage,
  type EngineHost,
  type EngineSetParamsResult,
  type EngineStopResult,
  type EngineSnapshot,
  engineFresh,
  type EngineView,
  shownInstanceState,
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
import { createReconnectingSocket, type ReconnectingSocket } from '../exchanges/reconnecting-socket.ts'
import type { Trading } from '../trading/ops.ts'
import { createEngineHistory } from './engine-history.ts'
import {
  engineFillKey,
  engineIdentity,
  engineInstrument,
  engineReport,
  reportKey,
  reportScope,
} from './engine-ledger.ts'
import { parseJson } from './parse-json.ts'
import { createInstanceRecords, createRecordFileStorage, type RecordStorage } from './instance-records.ts'
import { isLooser, type CapChange, type StartRow } from './instance-demands.ts'

export type EngineBridgeOptions = {
  /** 桥的地址；只认本机（127.0.0.1 / localhost / [::1]）。 */
  url?: string
  /** 等停止回执最多多久，毫秒。 */
  stopTimeoutMs?: number
  /** 等挂策略回执与 catalog 回答最多多久，毫秒（引擎在节点线程里建策略、读品种主表，比别的指令慢）。 */
  attachTimeoutMs?: number
  /** 启动时要求的限额的存档；不给就只在内存里（测试）。 */
  recordStorage?: RecordStorage
  /** 重新接上引擎后等多久再对齐台账仓位，毫秒（测试改短）。 */
  realignSettleMs?: number
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

/** 锁定同一交易范围的品种目录、规格登记和回报入口。 */
export type EngineLedgerTarget = Pick<Trading, 'reports' | 'addSpecs' | 'directorySpec' | 'retryDirectory' | 'ready'>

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

type Caps = Partial<Record<EngineCapField, string | null | undefined>>
/**
 * 金额去掉小数末尾的 0 再发：引擎确认放宽时按字符串比现值（k-atana live_limits `_unconfirmed`），
 * 现值在快照里是去过 0 的写法，存进去的也要是同一种写法。
 */
const wireAmount = (text: string) => (text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text)
const wireCaps = (caps: Caps): Record<string, string | null> =>
  Object.fromEntries(
    ENGINE_CAP_FIELDS.flatMap((field) => {
      const value = caps[field]
      return value === undefined ? [] : [[ENGINE_CAP_WIRE[field], value === null ? null : wireAmount(value)]]
    }),
  )
/** 出场设置原样发（null 是撤掉）。 */
const wireExits = (values: Partial<Record<EngineExitField, string | null | undefined>>) =>
  Object.fromEntries(
    ENGINE_EXIT_FIELDS.flatMap((field) => {
      const value = values[field]
      return value === undefined ? [] : [[ENGINE_EXIT_WIRE[field], value]]
    }),
  )
const wireLimits = (values: EngineLimitValues) => ({ ...wireCaps(values), ...wireExits(values) })
const wireFields = (fields: readonly EngineLimitField[]) => fields.map((field) => ENGINE_LIMIT_WIRE[field])

/** unanswered：指令发出去了，没等到回执（超时或断线），引擎可能已经照做。 */
type CommandResult = EngineStopResult & {
  instance?: string
  message?: string
  loosens?: string[]
  outcome?: string
  unanswered?: true
  /** 前一条同类指令还在等回执，这一条没有发出去：一定没做。 */
  busy?: true
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** 测试运行器在环境里留的记号（vitest、playwright、node:test），拉起的子进程跟着继承。 */
const TEST_RUNNER_MARKS = ['VITEST', 'TEST_WORKER_INDEX', 'NODE_TEST_CONTEXT']

/**
 * 环境变量 KATANA_ENGINE_URL 给桥的地址；off 关掉（这个服务不连引擎）。
 * 测试里没给地址也算关掉：默认端口上可能是用户正在跑的引擎，锁交易、急停的用例会把它停掉。
 */
export function engineUrlFromEnv(env: Record<string, string | undefined>): string | null {
  const raw = env.KATANA_ENGINE_URL?.trim()
  if (raw === 'off') return null
  if (raw) return raw
  return testRunnerMark(env) ? null : ENGINE_BRIDGE_URL
}

function testRunnerMark(env: Record<string, string | undefined>): string | undefined {
  return TEST_RUNNER_MARKS.find((mark) => env[mark] !== undefined)
}

/** 按环境变量造桥的客户端（正式与开发入口共用）；关掉时返回空对象。 */
export function engineFromEnv(
  env: Record<string, string | undefined>,
  log: EngineBridgeOptions['log'],
  /** 启动时要求的限额存在数据目录下的 engine-budgets.json，运行记录在 engine-history/；没有数据目录，要求只在内存里、运行记录不记。 */
  dataDir: string | undefined,
): { engine?: MovableEngineBridge; engineOff?: string } {
  const url = engineUrlFromEnv(env)
  if (!url) {
    const mark = testRunnerMark(env)
    if (!mark || env.KATANA_ENGINE_URL?.trim()) return {}
    // 正式运行时环境里碰巧带了这个变量，也得说得出为什么没有引擎。
    log?.(`strategy engine off: ${mark} marks a test run; set KATANA_ENGINE_URL or unset ${mark}`)
    return { engineOff: mark }
  }
  const recordStorage = dataDir ? createRecordFileStorage(join(dataDir, 'engine-budgets.json')) : undefined
  const bridge = createEngineBridge({ url, log, recordStorage })
  if (!dataDir) return { engine: bridge }
  const history = createEngineHistory({ dir: join(dataDir, 'engine-history'), watch: bridge.watch, log })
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
const BREACH_REASON = '回撤到线'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 引擎干预日志里的原因原文（限额比启动时要求的松，服务替人暂停），不是界面文案
const LIMITS_REASON = '限额没生效'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 引擎干预日志里的原因原文（额度档案读不出来，不知道要求过什么，服务替人暂停），不是界面文案
const UNREADABLE_REASON = '额度档案读不出来'
/** k-atana preview.py 说这个策略没有预估的原话；引擎有限额，只是算不出下单量。 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 对引擎的原话
const NO_ESTIMATE = '暂不支持预估'
/** 重新接上引擎以后等这么久再拿它的仓位改台账：刚起来的引擎前几帧仓位可能还没读全。起步值。 */
const REALIGN_SETTLE_MS = 5_000
/** 引擎说停了以后，这么久之内还报在跑不算数（可能是排在回执前的旧帧），过了再叫一次。依据同 ENGINE_STALE_MS：桥每 0.5 秒推一帧，回执前排着的旧帧到这时早该过完。 */
const PAUSE_SETTLE_MS = ENGINE_STALE_MS
/** 记录按账户分开存，账户还没报就不知道该看哪份。 */
const NO_ACCOUNT = 'the engine has not reported its account yet; try again in a moment'
/** 引擎没答应暂停：这么久以后的下一帧再叫。引擎每 0.5 秒一帧，隔一帧；不设间隔，每条拒绝都会马上换来下一条指令。 */
const PAUSE_RETRY_MS = 500

/** 桥能换地址：本机模拟撮合挑了别的端口时跟过去（#3324）。 */
export type MovableEngineBridge = EngineBridge & {
  /** 配的地址。 */
  readonly baseUrl: string
  /** null 回到配的地址；只认本机地址。 */
  moveTo(url: string | null): void
  processExited(): void
  /** 眼下是不是连着配的地址上的引擎：连着就不能挪走，急停和交易锁只到桥连着的那一台。 */
  attached(): boolean
  fresh(): boolean
}

const checkLocal = (url: string) => {
  const parsed = new URL(url)
  if (parsed.protocol !== 'ws:' || !LOCAL_HOSTS.has(parsed.hostname))
    throw new Error(`引擎桥只连本机的 ws:// 地址：${url}`)
}

export function createEngineBridge(options: EngineBridgeOptions): MovableEngineBridge {
  const baseUrl = options.url ?? ENGINE_BRIDGE_URL
  checkLocal(baseUrl)
  let url = baseUrl
  const now = options.now ?? Date.now
  const stopTimeoutMs = options.stopTimeoutMs ?? 5000
  // 依据：k-atana 办一次挂策略最长 10 秒校验 + 8 秒等品种行情 + 10 秒登记启动（snapshot.create_command，本机实测 2~3 秒），这里留 30 秒。
  const realignSettleMs = options.realignSettleMs ?? REALIGN_SETTLE_MS
  const attachTimeoutMs = options.attachTimeoutMs ?? 30_000
  const listeners = new Set<(view: EngineView) => void>()
  const records = createInstanceRecords({ storage: options.recordStorage, now, log: options.log })
  let view: EngineView = { link: 'connecting', url, snapshot: null, receivedAt: null, records: records.states(null) }
  // 等回执的：键是 `指令` 或 `指令|实例 id`（回执带同样的 cmd 和 id）。
  let waiting: { key: string; body: string; resolve: (result: CommandResult) => void }[] = []
  // 等 preview 回答的：按发出去的 id 对。
  let previewWaiting: { id: string; resolve: (result: EnginePreviewResult) => void }[] = []
  let previewCount = 0
  // market.volumes 不带请求号：一份回答给所有在等的。
  let volumesWaiting: ((result: EngineVolumesResult) => void)[] = []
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
  let directoryReady = false
  let ledgerKey = ''
  let ledgerAt = 0
  let ledgerIdentity: ReturnType<typeof engineIdentity> = null
  // 快照只带最近的成交（fills_truncated）时，新台账要先取全历史再算持仓与方向；取全以后才写，没取到下一帧再试
  const pendingSpecs = new Set<string>()
  let historyScope = ''
  let historyGeneration = 0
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
  const resetHistory = (scope: string) => {
    historyGeneration++
    historyScope = scope
    pendingSpecs.clear()
    historyRetryAt = 0
    historyReady = false
    history = null
    ledgerKey = ''
  }
  const ledgerGap = () => {
    realignAt = null
    gap = true
    resetHistory('')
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
      for (const fill of result.page.fills) all.set(engineFillKey(fill), fill)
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
    const generation = historyGeneration
    const loaded = await loadHistory()
    historyBusy = false
    if (closed || ledger !== target) return
    if (generation !== historyGeneration) {
      if (view.snapshot) toLedger(view.snapshot)
      return
    }
    if (!loaded) {
      historyRetryAt = now() + 5000
      return
    }
    history = loaded
    historyReady = true
    if (view.snapshot) toLedger(view.snapshot)
  }
  const toLedger = (snapshot: EngineSnapshot) => {
    // 断线后界面保留末帧，只等新连接的有效帧，不让延迟完成的目录或分页触发重记。
    if (!ledger || !directoryReady || closed || view.link !== 'connected' || view.snapshot !== snapshot || view.message)
      return
    const scope = reportScope(snapshot)
    if (scope !== historyScope) resetHistory(scope)
    const key = reportKey(snapshot, scope)
    if (gap) {
      gap = false
      realignAt = now() + realignSettleMs
      // 只重试上次失败或缺品种的行情源。其它市场先记账，目录恢复后再补历史。
      const target = ledger
      const refs = snapshot.instruments.flatMap(({ instrumentId }) =>
        engineInstrument(instrumentId, null, target.directorySpec) ? [] : [instrumentId],
      )
      void target.retryDirectory(refs)?.then(
        (changed) => {
          if (!changed || closed || ledger !== target) return
          resetHistory('')
          if (view.snapshot) toLedger(view.snapshot)
        },
        (error) => options.log?.('could not refresh the trading directory', error),
      )
    }
    const realign = realignAt !== null && now() >= realignAt
    if (!realign && key === ledgerKey && now() - ledgerAt < LEDGER_REFRESH_MS) return
    if (snapshot.fillsTruncated && !historyReady) {
      if (!historyBusy && now() >= historyRetryAt) void backfill(ledger)
      return
    }
    const known = new Set(history?.map(engineFillKey))
    const full = history
      ? { ...snapshot, fills: [...history, ...snapshot.fills.filter((fill) => !known.has(engineFillKey(fill)))] }
      : snapshot
    const report = engineReport(full, now(), ledger.directorySpec)
    if (!report) return
    // 首页以后只收到末尾窗口。缺规格的历史成交仍须保护到目录刷新并重新分页为止。
    if (snapshot.fillsTruncated && history) {
      const sized = new Set(report.specs.map((spec) => spec.ref))
      for (const ref of report.data.unsized ?? []) if (!sized.has(ref)) pendingSpecs.add(ref)
    }
    if (pendingSpecs.size) report.data.unsized = [...new Set([...pendingSpecs, ...(report.data.unsized ?? [])])]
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
  /** 断线以后留着的是末帧，记录也留末帧那份：断着时说不清下一台是哪个账户。 */
  const recordsOf = ({ link, snapshot }: Pick<EngineView, 'link' | 'snapshot'>) => {
    if (link !== 'connected') return view.records
    const states = records.states(snapshot)
    // 人刚收紧过的，引擎这几帧报的可能还是旧数，不说没落实
    for (const id of tightened.keys()) delete states[id]?.limitsMissing
    return states
  }
  const publish = (next: Omit<EngineView, 'records' | 'lockStop' | 'orderRejects' | 'accountGuards'>) => {
    const accountGuards = guards(next)
    view = {
      ...next,
      records: recordsOf(next),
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
  const settleVolumes = (result: EngineVolumesResult) => {
    const pending = volumesWaiting
    volumesWaiting = []
    for (const resolve of pending) resolve(result)
  }
  const settlePreview = (result: EnginePreviewResult, id?: string) => {
    const pending = previewWaiting.filter((item) => id === undefined || item.id === id)
    previewWaiting = previewWaiting.filter((item) => !pending.includes(item))
    for (const item of pending) item.resolve(result)
  }
  /** 还没有结果的启动（等回执、核对限额）：同名的再来一次会共用回执、改到同一个实例，先不许发。 */
  const openCreates = new Set<string>()
  /** 这条连接上头一帧快照的时刻。 */
  let framesSince: number | null = null
  const settle = (result: CommandResult, key?: string) => {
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
  ): Promise<CommandResult> => {
    // 解锁和例外单回执不带 id。实例回执只有指令名和实例号，同键不能同时在途。
    const key =
      command.id === undefined || command.type === 'lock.release' || command.type === 'exception.resolve'
        ? command.type
        : `${command.type}|${command.id}`
    const body = JSON.stringify({ ...command, reason: undefined })
    const ahead = key === 'stop' ? undefined : waiting.find((item) => item.key === key)
    if (ahead)
      return Promise.resolve({
        ok: false,
        // 在等的就是同一个动作：可能已经做成。内容不同：这一条肯定没做
        ...(ahead.body === body ? { unanswered: true as const } : { busy: true as const }),
        message: `another ${label} is still waiting for the engine; this request was not sent`,
      })
    if (!socket.isOpen() || !socket.send(JSON.stringify(command))) {
      // 没发出去：手里的快照都是之前的，不能拿来证明这一次停了
      if (command.type === 'stop') settledAtFrame = frames
      return Promise.resolve({ ok: false, message: `not connected to the engine; the ${label} was not sent` })
    }
    return new Promise<CommandResult>((resolve) => {
      const item = {
        key,
        body,
        resolve: (result: CommandResult) => {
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
          unanswered: true,
        })
        // 等的时候来过一份、分不清是哪一条的：不当成这一条的结果，但引擎还活着，那之后的快照算数
        if (held) settledAtFrame = held.frame
        // 回执没有请求编号。切断旧连接，重试只会收到新连接的回执。整机停止另有串行队列。
        if (key !== 'stop' && socket.isOpen()) socket.restart()
      }, timeoutMs)
      if (key === 'stop') heldStop = null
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

  /** 实例眼下的限额比启动时要求的松在哪几项。 */
  const gapsOf = (id: string): EngineLimitGap[] => records.gaps(id, instanceNow(id))

  /** 替人暂停的进度：pending 是还在等的那一条，按 id 合用；有结果以后到 at + wait 才再叫。 */
  type Hold = {
    pending: Promise<CommandResult> | null
    at: number
    wait: number
    /** 回执还没到，引擎的帧已经报停住了：成功的回执到了就了结，不再等。 */
    stopped?: true
  }
  const holds = new Map<string, Hold>()
  /** 限额比要求的松：叫引擎暂停。 */
  const hold = (id: string, reason: string): Promise<CommandResult> => {
    const before = holds.get(id)
    if (before?.pending) return before.pending
    const pending = send({ type: 'instance.pause', id, reason }, 'pause')
    const mine: Hold = { pending, at: 0, wait: 0 }
    holds.set(id, mine)
    void pending.then((result) => {
      Object.assign(mine, { pending: null, at: now(), wait: result.ok ? PAUSE_SETTLE_MS : PAUSE_RETRY_MS })
      if (result.ok && mine.stopped && holds.get(id) === mine) holds.delete(id)
      if (!result.ok) options.log?.(`could not pause instance ${id} without its limits: ${result.message}`)
    })
    return pending
  }
  /** 刚收紧过限额的实例：引擎报的还可能是改之前的帧，等一会儿再比。 */
  const tightened = new Map<string, ReturnType<typeof setTimeout>>()
  /**
   * 引擎报回撤到线、已经叫停过一次的实例。引擎到线自己只许减仓、撤加仓单（撤、挡、重启有引擎测试，k-atana#4075）；
   * 服务照旧叫一次暂停，是因为解开引擎的锁会让实例立刻恢复加仓，暂停着就还要人按「恢复」（k-atana#4095）。解锁后清掉。
   */
  const breached = new Map<string, number | string | null>()
  /**
   * 这一轮到线是哪把锁：重连会错过「没到线」的那些帧，只看实例号会把新锁当成停过的旧锁。
   * 先认上锁时刻：token 是「人看到的那一版」，同一把锁也可能变，变了不该再停一次。没报锁是 null。
   */
  const breachLock = (snapshot: EngineSnapshot, id: string) => {
    const lock = snapshot.engine.locks?.find((row) => row.lock === 'drawdown' && row.id === id)
    return lock ? (lock.since ?? (lock.token || null)) : null
  }
  let engineScope: string | undefined
  let closed = false
  /** 每一帧都拿实报的限额跟要求的比，松了又在跑的叫停；回撤到线的叫停一次；没停住的下一帧再叫。 */
  const holdLoose = (snapshot: EngineSnapshot) => {
    if (snapshot.account.accountId) {
      const scope = `${snapshot.engine.node}|${snapshot.account.accountId}`
      if (scope !== engineScope) {
        breached.clear()
        holds.clear()
        engineScope = scope
      }
    }
    for (const instance of snapshot.instances) {
      const { id, state } = instance
      const before = holds.get(id)
      const tripped = instance.drawdown?.tripped === true
      if (!tripped && instance.drawdown !== undefined) breached.delete(id)
      const lock = tripped ? breachLock(snapshot, id) : null
      const paused = breached.get(id)
      if (lock !== null && paused === null) breached.set(id, lock) // 锁比到线晚一帧报上来，还是这一轮
      else if (lock !== null && paused !== undefined && paused !== lock) breached.delete(id)
      if (state !== 'running' && state !== 'entries_stopped' && state !== 'unknown') {
        if (tripped) breached.set(id, lock ?? breached.get(id) ?? null) // 已经停着
        // 停住了就算了结，之后再跑起来马上再叫
        if (before?.pending) before.stopped = true
        else holds.delete(id)
        continue
      }
      const unreadable = records.unreadable() !== null
      const breach = tripped && !breached.has(id)
      if (!unreadable && !breach && tightened.has(id)) continue
      const gaps = records.gaps(id, instance)
      if (!unreadable && !breach && gaps.length === 0) continue
      const waited = before ? now() - before.at : 0
      // 时钟往回拨过（差值是负的）算等够了。
      if (before && (before.pending || (waited >= 0 && waited < before.wait))) continue
      options.log?.(
        breach
          ? `instance ${id} hit its drawdown line; pausing it`
          : `instance ${id} runs without the limits it was started with; pausing it`,
      )
      // 发出去就记，没成再去掉：等回执到了才记，会盖掉等的时候已经解锁的那一次（#3504）。
      // 没成但帧里报过停住了的不去掉：这一次已经停到了，人恢复以后不再叫
      if (breach) breached.set(id, lock)
      const answered = hold(id, breach ? BREACH_REASON : unreadable ? UNREADABLE_REASON : LIMITS_REASON)
      const sent = holds.get(id)
      void answered.then((result) => {
        if (breach && !result.ok && !sent?.stopped) breached.delete(id)
      })
    }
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

  /** 改单的帧没有品种：按实例和单号查原单；没有、或对应好几个品种就是不知道。 */
  const instrumentOf = ({ instance_id, client_order_id }: EngineOrderIntent): string | undefined => {
    const found = new Set(
      (view.snapshot?.orders ?? [])
        .filter((row) => row.strategyId === instance_id && row.clientOrderId === client_order_id)
        .map((row) => row.instrumentId),
    )
    return found.size === 1 ? [...found][0] : undefined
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
    const instance: EngineOrderInstance | null = found
      ? {
          id: found.id,
          account: found.account,
          // 回撤到线的对网关说 risk_paused
          // 账户还没报：不知道它有没有被叫停过，网关只放行减仓和撤单
          state: !records.known() ? 'no_account' : shownInstanceState(found),
          // 单笔与持仓名义上限和回撤线由引擎自己查（instance.limits）。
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
      const quoted = intent.type === 'order.cancel' ? undefined : (intent.price ?? intent.stop_price)
      // 只有品种没有价位的读作市价单，只有价位没有品种的对不上图：改单两样齐了才记，撤单都不记
      const instrumentId = intent.type === 'order.submit' ? intent.instrument : quoted && instrumentOf(intent)
      rejects = [
        {
          at: now(),
          instance: intent.instance_id,
          clientOrderId: reply.client_order_id,
          check: reply.check,
          reason: reply.reason,
          ...(instrumentId ? { instrumentId } : {}),
          ...(instrumentId && quoted ? { price: quoted } : {}),
        },
        ...rejects,
      ].slice(0, 50)
      publish(view)
    }
  }

  /** 发启动指令，等引擎说好了，再看这个实例要求的限额到位没有。 */
  const attach = async (start: StartRow, input: EngineCreateInput): Promise<EngineCreateResult> => {
    const result = await send(
      {
        type: 'instance.create',
        id: input.name,
        catalog_id: input.catalogId,
        ...(input.instrument ? { instrument: input.instrument } : {}),
        ...(input.account ? { account: input.account } : {}),
        params: input.params,
        ...wireCaps(input),
        ...wireExits(input),
      },
      'create',
      attachTimeoutMs,
    )
    if (!result.ok) {
      // 没等到回执的，引擎可能已经挂上了：要求留着，快照里出现了照样管（recognize）；如实说没等到，请人去核对。
      if (result.unanswered) return { ok: false, message: result.message, error: 'unanswered' }
      records.abandon(start)
      return { ok: false, message: result.message }
    }
    // 新实例还没出现在帧里（下一帧才带），要求直接记到它名下。
    if (result.instance) {
      records.bind(start, result.instance)
      publish(view)
    } else await seen(() => records.bound(start) !== undefined)
    const id = records.bound(start) ?? input.name
    // 回执说好不算数，看快照里引擎真记下的限额。
    if (ENGINE_LIMIT_FIELDS.some((field) => input[field] !== undefined)) {
      // 已停止的那行是同名的旧实例，等新的报上来
      await seen(() => (instanceNow(id)?.state ?? 'stopped') !== 'stopped')
      // 出场设置引擎照原样记字符串；旧引擎会悄悄丢掉。
      const own = instanceNow(id)?.ownLimits
      const missing = ENGINE_EXIT_FIELDS.filter((field) => input[field] !== undefined && own?.[field] !== input[field])
      if (gapsOf(id).length > 0 || missing.length > 0) {
        const applied = instanceNow(id)?.ownLimits ?? null
        const paused = await holdNew(id)
        return {
          ok: false,
          error: 'limits_not_applied',
          id,
          applied,
          ...(missing.length > 0 ? { missing } : {}),
          paused: paused.ok,
          message: paused.ok
            ? 'the engine did not apply the requested limits; the instance was paused'
            : paused.message,
        }
      }
    }
    return { ok: true, id }
  }
  /** 停住刚挂上的实例。引擎可能还没把它跑起来、头一次停不了，之后每一帧会再叫（holdLoose）：等到它停住或等够了。 */
  const holdNew = async (id: string): Promise<CommandResult> => {
    const first = await hold(id, LIMITS_REASON)
    if (first.ok) return first
    return (await seen(() => instanceNow(id)?.state === 'paused')) ? { ok: true } : first
  }

  /** 实例的限额指令一次只办一条：要求跟着哪一条改，两条交错就说不清。 */
  const changingLimits = new Set<string>()
  /**
   * 人改限额，要求跟着改。确认过的放宽先记成「在等」再发，引擎报出那个数才换掉要求：没等到回执、还在冷却，都按原来的核对。
   * 没确认就想比要求的松（引擎丢了原来的数时，它自己不会拦），先回去让人确认。fields 是这条指令管的项，撤销放宽的没有 values。
   */
  const changeDemand = async (
    id: string,
    fields: readonly EngineLimitField[],
    values: CapChange,
    confirmed: boolean,
    issue: () => Promise<CommandResult>,
  ): Promise<EngineLimitsResult> => {
    if (!records.ready()) return { ok: false, message: NO_ACCOUNT }
    if (changingLimits.has(id))
      return { ok: false, message: 'another change of these limits is still waiting for the engine' }
    const demand = records.demandOf(id)
    const pick = (keep: (field: EngineLimitField) => boolean): CapChange =>
      Object.fromEntries(
        fields.filter((field) => values[field] !== undefined && keep(field)).map((field) => [field, values[field]]),
      )
    const looser = (field: EngineLimitField) => isLooser(field, values[field] ?? null, demand?.[field] ?? null)
    const loosens = fields.filter((field) => values[field] !== undefined && looser(field))
    if (loosens.length > 0 && !confirmed)
      return { ok: false, loosens, message: 'looser than the limits this instance was started with; confirm it' }
    const own = instanceNow(id)?.ownLimits
    const born = records.birthOf(id)
    const unsaved = records.propose(id, pick(looser))
    if (unsaved !== null) return { ok: false, message: unsaved }
    changingLimits.add(id)
    const result = await issue()
    changingLimits.delete(id)
    if (!result.ok && result.unanswered) {
      // 只在新快照报出目标值后更新要求，未生效前仍按原要求核对。
      if (records.birthOf(id) === born) records.propose(id, values)
      return { ok: false, message: result.message }
    }
    // 成功还带话：放宽的几项要等冷却、再确认一次，现在还是原来的数。
    const applied = (field: EngineLimitField) =>
      result.ok && (result.message === undefined || !isLooser(field, values[field] ?? null, own?.[field] ?? null))
    const lost = records.birthOf(id) !== born ? null : records.settleCaps(id, fields, pick(applied))
    if (!result.ok) {
      const rejected = ENGINE_LIMIT_FIELDS.filter((field) => result.loosens?.includes(ENGINE_LIMIT_WIRE[field]))
      return { ok: false, message: result.message, ...(rejected.length ? { loosens: rejected } : {}) }
    }
    clearTimeout(tightened.get(id))
    tightened.set(
      id,
      setTimeout(() => {
        tightened.delete(id)
        if (view.link === 'connected' && view.snapshot) holdLoose(view.snapshot)
      }, PAUSE_SETTLE_MS),
    )
    return lost === null ? result : { ok: false, message: `the engine applied the limits; saving them failed: ${lost}` }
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
        if (!socket.isOpen()) return
        const frame = parseJson(text)
        if (frame === undefined) return publish({ ...view, message: 'engine bridge sent a frame that is not JSON' })
        const type = (frame as { type?: unknown } | null)?.type
        if (type === 'ack') {
          const ack = engineAckSchema.safeParse(frame)
          if (ack.success) {
            // 改上限、计划价的回执带回引擎的话（待生效、放宽要确认），处理例外单的带回放开了什么；别的指令成功时不带。
            const limits = ack.data.cmd.startsWith('instance.limits') || ack.data.cmd === 'account.set_drawdown_gate'
            const levels = ack.data.cmd === 'instance.set_plan_levels'
            const spoken = limits || levels || ack.data.cmd === 'exception.resolve'
            settle(
              ack.data.ok
                ? {
                    ok: true,
                    ...(ack.data.instance ? { instance: ack.data.instance } : {}),
                    ...(spoken && ack.data.message ? { message: ack.data.message } : {}),
                  }
                : {
                    ok: false,
                    message: ack.data.message ?? 'the engine gave no reason',
                    ...((limits || levels) && ack.data.loosens ? { loosens: ack.data.loosens } : {}),
                    ...(levels && ack.data.outcome ? { outcome: ack.data.outcome } : {}),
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
        if (type === 'market.volumes') {
          const parsed = engineVolumesFrameSchema.safeParse(frame)
          if (!parsed.success) {
            options.log?.('engine volumes have the wrong shape', parsed.error)
            return settleVolumes({ ok: false, message: `engine volumes have the wrong shape: ${detail(parsed.error)}` })
          }
          const { ok, message, instruments } = parsed.data
          return settleVolumes(
            ok && instruments
              ? { ok: true, instruments }
              : { ok: false, message: message ?? 'the engine gave no reason' },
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
          // 不认识 market.volumes 的旧引擎回 error
          if (volumesWaiting.length > 0 && typeof reason === 'string' && reason.includes('market.volumes'))
            return settleVolumes({ ok: false, message: reason, kind: 'too_old' })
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
        const comparable = records.recognize(snapshot.data)
        frames += 1
        checkStopped(snapshot.data)
        // 先叫停，再告诉别人：听的人（界面、台账、运行记录）慢了也挡不住这条指令。
        if (comparable) holdLoose(snapshot.data)
        framesSince ??= now()
        publish({ link: 'connected', url, snapshot: snapshot.data, receivedAt: now() })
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
        records.disconnected()
        // 断线打断的请求可以再发。已超时的自动暂停仍要等重试间隔，已暂停的到线记录跟实例走。
        for (const [id, hold] of holds) if (hold.pending) holds.delete(id)
        framesSince = null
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
    baseUrl,
    attached: () => url === baseUrl && view.link === 'connected',
    // 桥关了就不再听引擎：末帧再新也不能证明它还活着（退出应用时先关桥，引擎随后才退）
    fresh: () => !closed && engineFresh(view, now()),
    processExited() {
      engineScope = undefined
    },
    moveTo(next) {
      const target = next ?? baseUrl
      if (target === url) return
      checkLocal(target)
      url = target
      // 换了一台引擎：上一台的末帧不留。
      view = { ...view, url, snapshot: null, receivedAt: null }
      engineScope = undefined
      socket.restart()
    },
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
      // 停止照常转发；恢复和删除要动这个账户的记录
      if ((command === 'resume' || command === 'remove') && !records.ready())
        return Promise.resolve({ ok: false as const, message: NO_ACCOUNT })
      const unreadable = command === 'resume' ? records.unreadable() : null
      if (unreadable !== null)
        return Promise.resolve({
          ok: false as const,
          error: 'limits_unreadable' as const,
          message: `the limits this instance was started with are unknown: ${unreadable}`,
        })
      const missing = command === 'resume' ? gapsOf(id) : []
      if (missing.length > 0)
        return Promise.resolve({
          ok: false as const,
          error: 'limits_missing' as const,
          missing,
          message: `the limits this instance was started with are not in force: ${missing
            .map(({ field, required, actual }) => `${field} should be ${required}, is ${actual ?? 'not set'}`)
            .join('; ')}`,
        })
      const trimmed = stopReason(reason)
      return send({ type: `instance.${command}`, id, ...(trimmed ? { reason: trimmed } : {}) }, command).then(
        (result) => {
          // 删了：要求的记录一起删，同名的新实例不继承。
          if (result.ok && command === 'remove') {
            records.forget(id)
            breached.delete(id)
            holds.delete(id)
            // 最新一帧还列着它：先拿掉，不然马上同名重建会拿旧的那行去核对
            const { snapshot } = view
            publish({
              ...view,
              snapshot: snapshot && { ...snapshot, instances: snapshot.instances.filter((item) => item.id !== id) },
            })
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
      const trimmed = stopReason(reason)
      return send(
        { type: 'lock.release', lock, ...(id === null ? {} : { id }), token, ...(trimmed ? { reason: trimmed } : {}) },
        'lock release',
      )
    },
    resolve({ id, token, reason }) {
      // 关掉例外单放开加仓，同解锁一样：交易锁锁着时在服务里拒。
      if (orders?.locked())
        return Promise.resolve({
          ok: false as const,
          error: 'trading_locked' as const,
          message: 'trading is locked; unlock before resolving an exception ticket',
        })
      const trimmed = stopReason(reason)
      return send(
        { type: 'exception.resolve', id, token, ...(trimmed ? { reason: trimmed } : {}) },
        'exception resolve',
      )
    },
    setDrawdownGate({ enabled, warnPct, stopPct, confirmed, reason }) {
      const type = 'account.set_drawdown_gate'
      const trimmed = stopReason(reason)
      // 交易锁锁着只许收紧和开启。哪项算放宽由引擎按它眼下的配置判：不带 confirmed 发过去，放宽的它一个字不写。
      const locked = orders?.locked() === true
      return send(
        {
          type,
          enabled,
          ...(enabled ? { warn_pct: warnPct, stop_pct: stopPct } : {}),
          confirmed: confirmed && !locked,
          ...(trimmed ? { reason: trimmed } : {}),
        },
        'drawdown gate change',
      ).then(({ unanswered, busy, instance: _instance, ...result }) =>
        locked && !result.ok && result.loosens
          ? {
              ok: false,
              error: 'trading_locked' as const,
              message: 'trading is locked; unlock before loosening or turning off the account drawdown gate',
            }
          : { ...result, ...(unanswered ? { error: 'unanswered' as const } : busy ? { error: 'busy' as const } : {}) },
      )
    },
    claim(command, id, positions) {
      const sent = positions.map(({ instrumentId, quantity }) => ({ instrument_id: instrumentId, quantity }))
      return send({ type: `instance.${command}`, id, positions: sent }, command).then((result) =>
        result.ok ? { ok: true } : result,
      )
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
      directoryReady = false
      // 首帧可能早于行情目录。目录就绪后重读最新快照，截断的成交仍走历史分页。
      void target.ready.then(
        () => {
          if (closed || ledger !== target) return
          directoryReady = true
          if (view.snapshot) toLedger(view.snapshot)
        },
        (error) => options.log?.('could not initialize the trading directory', error),
      )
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
      // 引擎刚说过同名的没挂上，但它可能其实跑起来了：等看清楚（几秒）再发，免得把那次的要求换掉
      if (records.awaiting(input.name) === 'refused') await seen(() => records.awaiting(input.name) === null)
      // 目录可能异步返回，在发出创建命令前复核交易锁（与恢复实例相同）。
      if (orders?.locked()) return { ok: false, message: 'trading is locked; unlock before creating an instance' }
      const capped = ENGINE_CAP_FIELDS.some((field) => input[field] !== undefined)
      // 不认识限额的旧引擎会照样启动、把限额悄悄丢掉：它的实例都不带 own_limits。
      const running = view.snapshot?.instances ?? []
      // 不认识回撤线的旧引擎快照里没有 engine.locks（回撤线和解锁是同一版进的引擎）。
      const noLine = input.drawdownStop !== undefined && view.snapshot?.engine.locks === undefined
      if (noLine)
        return {
          ok: false,
          error: 'limits_unsupported',
          message: 'this engine does not support a drawdown line; nothing was started, upgrade it first',
        }
      if (capped && running.length > 0 && running.every((item) => item.ownLimits === undefined))
        return {
          ok: false,
          error: 'limits_unsupported',
          message: 'this engine does not support instance limits; upgrade it first',
        }
      // 出场设置：看场上实例的 own_limits 带不带这个键；场上没实例时，没有 engine.locks 的一定是旧引擎，别的挂上再核对。
      const known = running.flatMap((item) => (item.ownLimits ? [item.ownLimits] : []))
      const missing = ENGINE_EXIT_FIELDS.filter(
        (field) =>
          input[field] !== undefined &&
          (running.length > 0
            ? known.every((own) => own[field] === undefined)
            : view.snapshot?.engine.locks === undefined),
      )
      if (missing.length > 0)
        return {
          ok: false,
          error: 'limits_unsupported',
          missing,
          message: `this engine does not support ${missing.map((field) => ENGINE_EXIT_WIRE[field]).join(', ')}; nothing was started, upgrade it first`,
        }
      const stillOpen = {
        ok: false as const,
        error: 'unanswered' as const,
        message: 'an earlier request to create this instance is still unanswered; check the run center first',
      }
      if (openCreates.has(input.name)) return stillOpen
      const { snapshot } = view
      // 记录按账户分开存，账户还没报就不知道记到哪份
      if (!snapshot?.account.accountId)
        return { ok: false, message: 'the engine has not reported its account yet; nothing was started' }
      // 要求的限额先写进存档再发指令：之后断线、超时、服务重启，都照它核对。写不进就不启动。
      const start: StartRow = {
        name: input.name,
        catalogId: input.catalogId,
        instrument: input.instrument ?? null,
        known: snapshot.instances.map((item) => item.id),
        demand: {
          maxNotional: input.maxNotional ?? null,
          maxPositionNotional: input.maxPositionNotional ?? null,
          drawdownStop: input.drawdownStop ?? null,
          // 出场设置只记要了的
          ...Object.fromEntries(
            ENGINE_EXIT_FIELDS.flatMap((field) => (input[field] === undefined ? [] : [[field, input[field]]])),
          ),
        },
        launch: input.launch ?? null,
      }
      // 上一次同名的断线前没等到结果：引擎挂一个最长要 attachTimeoutMs，连着看够这么久还没有它，才算没挂上。
      const watched = framesSince === null ? 0 : now() - framesSince
      if (watched >= 0 && watched <= attachTimeoutMs && records.awaiting(input.name)) return stillOpen
      const unsaved = records.begin(start)
      if (unsaved !== null) return { ok: false, error: 'limits_unsaved', message: unsaved }
      openCreates.add(input.name)
      try {
        return await attach(start, input)
      } finally {
        openCreates.delete(input.name)
      }
    },
    volumes() {
      if (!socket.isOpen() || !socket.send(JSON.stringify({ type: 'market.volumes' })))
        return Promise.resolve({ ok: false, message: 'not connected to the engine; cannot read trading volumes' })
      return new Promise<EngineVolumesResult>((resolve) => {
        const done = (result: EngineVolumesResult) => {
          clearTimeout(timer)
          resolve(result)
        }
        const timer = setTimeout(() => {
          volumesWaiting = volumesWaiting.filter((other) => other !== done)
          resolve({
            ok: false,
            message: `no trading volumes from the engine within ${Math.round(attachTimeoutMs / 1000)} s`,
          })
        }, attachTimeoutMs)
        volumesWaiting.push(done)
      })
    },
    preview(input) {
      if (aiKeyEnvRefused(input.params))
        return Promise.resolve({ ok: false, message: `model_key_env: ${AI_KEY_ENV_REFUSED}` })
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
    setPlanLevels(id, { stop, takeProfit, confirmed }) {
      const type = 'instance.set_plan_levels'
      // 交易锁锁着只许收紧。哪样算放宽由引擎判：不带 confirmed 发过去，放宽的它一个字不改。
      const locked = orders?.locked() === true
      return send(
        {
          type,
          id,
          ...(stop === undefined ? {} : { stop }),
          ...(takeProfit === undefined ? {} : { take_profit: takeProfit }),
          ...(confirmed && !locked ? { confirmed: true } : {}),
        },
        'price change',
        // 引擎要等场所回报才回执（节点线程 3 秒加场所 5 秒，k-atana#4132），比别的指令等得久。
        options.stopTimeoutMs ?? 10_000,
      ).then(({ instance: _instance, ...result }) =>
        locked && !result.ok && result.loosens
          ? {
              ok: false as const,
              error: 'trading_locked' as const,
              message: 'trading is locked; unlock before loosening the stop or take-profit',
              // 引擎说没说「什么都没改」照带。
              ...(result.outcome ? { outcome: result.outcome } : {}),
            }
          : result,
      )
    },
    setLimits(id, { values, confirmed, expected, reason }) {
      const trimmed = stopReason(reason)
      // 只结算这次改的几项：别的项可能还有一笔没等到回执，待核对的值要留着
      const changed = ENGINE_LIMIT_FIELDS.filter((field) => field in values)
      return changeDemand(id, changed, values, confirmed, () =>
        send(
          {
            id,
            type: 'instance.limits',
            values: wireLimits(values),
            confirmed,
            ...(expected ? { expected: wireLimits(expected) } : {}),
            ...(trimmed ? { reason: trimmed } : {}),
          },
          'set_limits',
        ),
      )
    },
    confirmLimits(id, fields, expected) {
      const waiting = instanceNow(id)?.limitsPending?.filter((item) => fields.includes(item.field)) ?? []
      const values = Object.fromEntries(waiting.map(({ field, value }) => [field, value]))
      return changeDemand(id, fields, values, true, () =>
        send(
          { type: 'instance.limits.confirm', id, fields: wireFields(fields), expected: wireLimits(expected) },
          'confirm_limits',
        ),
      )
    },
    cancelLimits(id, fields) {
      return changeDemand(id, fields ?? ENGINE_LIMIT_FIELDS, {}, true, () =>
        send(
          { type: 'instance.limits.cancel', id, ...(fields ? { fields: wireFields(fields) } : {}) },
          'cancel_limits',
        ),
      )
    },
    close() {
      closed = true
      for (const timer of tightened.values()) clearTimeout(timer)
      unwatchFeed?.()
      socket.stop()
      // 发出去的启动照样算没等到回执：要求留在存档里，重启后接着认
      settle({ ok: false, message: 'the local service is shutting down', unanswered: true })
      settleCatalog({ ok: false, message: 'the local service is shutting down' })
      settlePreview({ ok: false, message: 'the local service is shutting down' })
      fillsWaiting?.({ ok: false, message: 'the local service is shutting down' })
      listeners.clear()
    },
  }
}
