// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/store'
import { silentLogger, type Logger } from './logger.ts'
import { parseBackup, serializeBackup } from './backup.ts'
import { applyLedgerAction, type LedgerAction, type LedgerResult } from './actions.ts'
import { applyChanges, applyLoaded, dedupeIndexKey, isEffective, loadData, type LedgerData, emptyData } from './data.ts'
import { StrategyIndex } from './strategy-index.ts'
import { createDerivation } from './derive.ts'
import { buildJournalRows, type JournalRow } from './journal.ts'
import { createMemoryPort, type LedgerPort } from './port.ts'
import { orderProvenance } from './provenance.ts'
import {
  LEDGER_FORMAT,
  RECORD_KINDS,
  emptyRecords,
  type Account,
  type Changes,
  type LedgerRecords,
  type Message,
  type Order,
  type OrderState,
  type Origin,
  type RecordKind,
  type Trade,
} from './types.ts'

// 台账的运行时（决策记录 0014）：内存快照 + 存储。写入先校验、在内存里提交，再排队异步落盘；落盘状态像存档一样有
// loading / ready / unsaved / unavailable / locked。别的标签页写了东西（BroadcastChannel 通知），按 rev 从存储读增量并进来。
// 改它的唯一入口是 action()，由 controller.ledgerAction 调；读走 query()，界面和 Agent 读到的是同一份。

export type LedgerStatus = 'loading' | 'ready' | 'unsaved' | 'unavailable' | 'locked'
export type LedgerState = {
  status: LedgerStatus
  /** 每次内存快照变了加一；界面订阅它再调 query / derive 读。 */
  version: number
  /** locked 时库里的格式版本。 */
  formatFound: number | null
  /** 当前这份数据导出过了（之后再有改动就变回 false）：重置丢数据前要求导出过，或明确放弃。 */
  exported: boolean
}

export type ChannelLike = {
  postMessage: (message: unknown) => void
  onmessage: ((event: { data: unknown }) => void) | null
  close: () => void
}

export type LedgerDeps = {
  open: () => Promise<LedgerPort>
  /** 多标签页通知；不给就没有（测试、没有 BroadcastChannel 的环境）。 */
  channel?: (() => ChannelLike) | null
  now?: () => number
  newId?: () => string
  /** 日志的写入口（台账不认识应用的日志模块）；不给就不记。 */
  log?: Logger
  /** 剧本不在这本台账里（服务里的台账）：成交备注上的剧本 id 不查存不存在。 */
  externalPlaybooks?: boolean
}

export type LedgerQuery = {
  kind:
    | 'accounts'
    | 'instruments'
    | 'trades'
    | 'orders'
    | 'cashflows'
    | 'batches'
    | 'playbooks'
    | 'tags'
    | 'tripReviews'
    | 'intents'
    | 'strategyVersions'
    | 'accountSnapshots'
    | 'reconcileRuns'
    | 'orderProvenance'
    | 'positions'
    | 'matches'
    | 'trips'
    | 'summary'
  account?: string
  instrument?: string
  /** 起止 UTC 毫秒，含头不含尾。 */
  from?: number
  to?: number
  /** trades / orders / cashflows：true 只看待确认批次里的，默认只看已生效的。 */
  pending?: boolean
  /**
   * orders：只要这几种状态的（如 working、partial 是还挂着的，#1275）；不给是全部。跟账户、品种一样逐条筛，
   * 不用 limit 截：只看最近几千条的话，更早下的、还挂着的单子会被截掉。
   */
  states?: readonly OrderState[]
  limit?: number
  /** trades / orders / cashflows：默认最旧的在前；desc 是最新的在前（行数超过 limit 时留下最新的）。 */
  order?: 'asc' | 'desc'
}

/**
 * 镜像里的记录类（决策记录 0029 第 2 节）：服务里的网关拥有的记录——账户、品种规格、委托、成交、资金流水、批次、对账记录。
 * 剧本、标签、交易复盘是用户自己敲的，永远在这本台账里，不进镜像。
 */
export const MIRROR_KINDS = [
  'accounts',
  'instruments',
  'trades',
  'orders',
  'cashflows',
  'batches',
  'intents',
  'reconcileRuns',
] as const
export type MirrorKind = (typeof MIRROR_KINDS)[number]
type Mirrored = { [K in MirrorKind]: Map<string, LedgerRecords[K][number]> }

/** 镜像的写入口（claimMirror 拿到）：只有一个人（服务的 ledger.watch 客户端）拿得到。 */
export type MirrorWriter = {
  /** 服务发来的一批记录（全是 put，删除是带 deletedAt 的墓碑）并进镜像；只进内存，不落盘，不动本地台账的 rev。 */
  apply(changes: Changes): void
  /** 清空镜像（首次订阅从头来、服务换了一份库）。 */
  reset(): void
}

/** 前端台账里指向镜像记录的写动作一律拒绝的原因。 */
export const MIRROR_OWNED_MESSAGE: Message = /*i18n*/ {
  id: 'ledger.store.gatewayOwned',
  message: '这条记录归本机服务里的交易网关所有，界面不能改',
}

const DEFAULT_LIMIT = 1000
const MAX_LIMIT = 10_000

export function createLedger(deps: LedgerDeps) {
  const now = deps.now ?? (() => Date.now())
  const newId = deps.newId ?? (() => crypto.randomUUID())
  const log = deps.log ?? silentLogger
  const store = createStore<LedgerState>({ status: 'loading', version: 0, formatFound: null, exported: false })
  type Withdrawal = (accountId: string, save: () => LedgerResult) => LedgerResult
  let withdrawal: Withdrawal | undefined
  let data: LedgerData = emptyData()
  let derivation = createDerivation(data)
  let port: LedgerPort | null = null
  let channel: ChannelLike | null = null
  let queue: Promise<unknown> = Promise.resolve()

  const touch = () => store.setState((current) => ({ ...current, version: current.version + 1, exported: false }))
  /** 镜像变了：界面据此重读，但不算「本地数据有了新改动」（导出标记不清）。 */
  const mirrorTouch = () => store.setState((current) => ({ ...current, version: current.version + 1 }))
  const setStatus = (status: LedgerStatus, formatFound: number | null = null) =>
    store.setState((current) => ({ ...current, status, formatFound }))

  // 镜像（0029 第 2 节）：服务拥有的记录。登记在 mirror 里，并进 data 让 query / derive 一视同仁；不落盘，不动 data.rev。
  // 本地台账整份换掉（加载、重读、重置）时，镜像再并一遍。
  const mirror: Mirrored = {
    accounts: new Map(),
    instruments: new Map(),
    trades: new Map(),
    orders: new Map(),
    cashflows: new Map(),
    batches: new Map(),
    intents: new Map(),
    reconcileRuns: new Map(),
  }
  let mirrorClaimed = false
  /** data.instruments 里现在是镜像那份的品种。品种规格是共用的：本地已经有同一个 ref 的，本地那份优先，镜像的不覆盖。 */
  const mirroredSpecs = new Set<string>()

  const install = (next: LedgerData) => {
    data = next
    derivation = createDerivation(data)
    mirroredSpecs.clear()
    putMirror({
      accounts: [...mirror.accounts.values()],
      instruments: [...mirror.instruments.values()],
      trades: [...mirror.trades.values()],
      orders: [...mirror.orders.values()],
      cashflows: [...mirror.cashflows.values()],
      batches: [...mirror.batches.values()],
      intents: [...mirror.intents.values()],
      reconcileRuns: [...mirror.reconcileRuns.values()],
    })
  }

  /** 把镜像的记录并进 data（不动 rev）：品种规格本地优先，其余的按 id 放进去。 */
  function putMirror(changes: Changes) {
    const rev = data.rev
    const into: Changes = { ...changes }
    if (changes.instruments) {
      into.instruments = changes.instruments.filter((spec) => {
        const local = data.instruments.has(spec.ref) && !mirroredSpecs.has(spec.ref)
        if (spec.deletedAt !== null) {
          mirroredSpecs.delete(spec.ref)
          return !local
        }
        if (!local) mirroredSpecs.add(spec.ref)
        return !local
      })
    }
    applyChanges(data, into)
    data.rev = rev
  }

  /** 本地写了某个品种规格：data 里那份从此是本地的。 */
  const claimSpecs = (changes: Changes) => {
    for (const spec of changes.instruments ?? []) mirroredSpecs.delete(spec.ref)
  }

  /** 这批要落的记录有没有碰到镜像里的：账户、成交、委托、资金流水、批次，按记录自己的 id 或所属账户判断。 */
  function touchesMirror(changes: Changes): boolean {
    const ownedAccount = (id: string) => mirror.accounts.has(id)
    return (
      (changes.accounts ?? []).some((record) => mirror.accounts.has(record.id)) ||
      (changes.trades ?? []).some((record) => mirror.trades.has(record.id) || ownedAccount(record.accountId)) ||
      (changes.orders ?? []).some((record) => mirror.orders.has(record.id) || ownedAccount(record.accountId)) ||
      (changes.cashflows ?? []).some((record) => mirror.cashflows.has(record.id) || ownedAccount(record.accountId)) ||
      (changes.batches ?? []).some((record) => mirror.batches.has(record.id) || ownedAccount(record.accountId))
    )
  }

  /** 这条记录是不是镜像来的（归服务所有）。品种规格按 ref，其余按 id。 */
  const isMirrored = (kind: RecordKind, key: string): boolean =>
    kind === 'instruments'
      ? mirroredSpecs.has(key)
      : (MIRROR_KINDS as readonly string[]).includes(kind) &&
        (mirror as Record<string, Map<string, unknown> | undefined>)[kind]?.has(key) === true

  /** 镜像的写入口，每本台账只能占一次。 */
  function claimMirror(): MirrorWriter {
    if (mirrorClaimed) throw new Error('台账镜像的写入口已经被占用')
    mirrorClaimed = true
    return {
      apply(changes) {
        for (const kind of MIRROR_KINDS) {
          const map = mirror[kind] as Map<string, unknown>
          for (const record of (changes[kind] ?? []) as (Record<string, unknown> & { deletedAt: number | null })[]) {
            const key = String(kind === 'instruments' ? record.ref : record.id)
            if (record.deletedAt === null || record.deletedAt === undefined) map.set(key, record)
            else map.delete(key)
          }
        }
        putMirror(changes)
        mirrorTouch()
      },
      reset() {
        // 镜像里的记录从 data 里去掉（按墓碑并一遍，派生的分组戳也跟着变）；本地的记录不动
        const gone: Changes = {}
        let had = false
        for (const kind of MIRROR_KINDS) {
          const list = [...mirror[kind].values()].filter(
            (record) => kind !== 'instruments' || mirroredSpecs.has((record as { ref: string }).ref),
          )
          if (mirror[kind].size > 0) had = true
          ;(gone as Record<string, unknown[]>)[kind] = list.map((record) => ({ ...record, deletedAt: 0 }))
          mirror[kind].clear()
        }
        mirroredSpecs.clear()
        if (!had) return
        const rev = data.rev
        applyChanges(data, gone)
        data.rev = rev
        mirrorTouch()
      },
    }
  }

  async function sync(): Promise<void> {
    if (!port) return
    const { changes } = await port.since(data.rev)
    applyLoaded(data, changes, log)
    claimSpecs(changes)
    touch()
  }

  async function reload(): Promise<void> {
    if (!port) return
    const loaded = await port.load()
    install(loadData(loaded.records, loaded.rev, log))
    touch()
  }

  const ready = (async () => {
    try {
      port = await deps.open()
    } catch (error) {
      log.warn('ledger', `存储打不开，只在本次会话里记（${String(error)}）`)
      port = createMemoryPort()
      await port.load()
      setStatus('unavailable')
      touch()
      return
    }
    const loaded = await port.load()
    if (loaded.format !== null && loaded.format !== LEDGER_FORMAT) {
      log.warn('ledger', `库的格式版本是 ${loaded.format}，这份代码认 ${LEDGER_FORMAT}；台账只读，先导出再导入`)
      setStatus('locked', loaded.format)
      return
    }
    install(loadData(loaded.records, loaded.rev, log))
    setStatus('ready')
    touch()
    port.onRollback?.((reloaded) => {
      install(loadData(reloaded.records, reloaded.rev, log))
      touch()
    })
    if (deps.channel) {
      channel = deps.channel()
      channel.onmessage = (event) => {
        const reset = typeof event.data === 'object' && event.data !== null && 'reset' in event.data
        // 别的标签页清了库：这边整份重读；否则按 rev 读增量
        const next = reset ? reload() : sync()
        next.catch((error: unknown) => log.warn('ledger', `读别的标签页的改动失败（${String(error)}）`))
      }
    }
  })()

  function persist(changes: Changes) {
    queue = queue
      .then(async () => {
        if (!port) return
        const { firstRev, lastRev } = await port.commit(changes)
        // 中间没有别的标签页插进来写，直接前进；否则读一遍增量（也会把自己写的再并一次，幂等）
        if (firstRev === data.rev + 1) data.rev = lastRev
        else await sync()
        channel?.postMessage({ rev: lastRev })
        if (store.state.status === 'unsaved') setStatus('ready')
      })
      .catch((error: unknown) => {
        log.error('ledger', `落盘失败，改动只在本次会话里有（${String(error)}）`)
        if (store.state.status === 'ready') setStatus('unsaved')
      })
  }

  /** 适配器（回放场所、将来的实盘）写台账的入口，每个名字只能占一次：占下的人才写得了 adapter:名字 的记录（决策记录 0016）。 */
  const claimed = new Set<string>()
  function claimAdapter(name: string): (request: LedgerAction) => LedgerResult {
    if (claimed.has(name)) throw new Error(`适配器「${name}」的台账写入口已经被占用`)
    claimed.add(name)
    return (request) => commit(request, `adapter:${name}`)
  }

  function action(request: LedgerAction, origin: Origin, agent?: string): LedgerResult {
    if (origin.startsWith('adapter:'))
      return {
        ok: false,
        message: /*i18n*/ {
          id: 'ledger.store.adapterWriteOnly',
          message: '适配器的记录只能经 claimAdapter 拿到的写入口写（决策记录 0016）',
        },
      }
    return commit(request, origin, agent)
  }

  function commit(request: LedgerAction, origin: Origin, agent?: string): LedgerResult {
    const status = store.state.status
    if (status === 'loading')
      return { ok: false, message: /*i18n*/ { id: 'ledger.store.loading', message: '台账还在加载，稍后再试' } }
    if (status === 'locked')
      return {
        ok: false,
        message: /*i18n*/ {
          id: 'ledger.store.oldFormatReadOnly',
          message: '台账是旧格式（{found}），只读；请先用旧版导出，再重置后导入',
          values: { found: store.state.formatFound ?? '?' },
        },
      }
    const { changes, result } = applyLedgerAction(data, request, {
      origin,
      now: now(),
      newId,
      agent,
      externalPlaybooks: deps.externalPlaybooks,
    })
    const empty = !Object.values(changes).some((list) => list && list.length > 0)
    if (!result.ok || empty) return result
    // 服务拥有的记录（镜像）这边一律不改：下单、成交、委托只有服务里的网关写（0029 第 2 节）
    if (touchesMirror(changes)) return { ok: false, message: MIRROR_OWNED_MESSAGE }
    if (
      withdrawal &&
      request.type === 'cashflow.add' &&
      changes.cashflows?.some(
        (flow) =>
          flow.kind === 'withdraw' &&
          flow.amount.startsWith('-') &&
          flow.currency === data.accounts.get(flow.accountId)?.currency &&
          changes.batches?.some((batch) => batch.id === flow.batchId && batch.state === 'applied'),
      )
    )
      return withdrawal(request.account, () => save(changes, result))
    return save(changes, result)
  }

  function save(changes: Changes, result: LedgerResult): LedgerResult {
    if (port?.commitSync) {
      // 同步落盘：先写库（盖 rev），成功了才并进内存；写不进去这次改动整个不生效
      try {
        port.commitSync(changes)
      } catch (error) {
        log.error('ledger', `落盘失败，这次改动没有生效（${String(error)}）`)
        return {
          ok: false,
          message: /*i18n*/ {
            id: 'ledger.store.saveFailed',
            message: '落盘失败，这次改动没有生效（{error}）',
            values: { error: String(error) },
          },
        }
      }
    }
    applyChanges(data, changes)
    claimSpecs(changes)
    touch()
    if (port?.commitSync) channel?.postMessage({ rev: data.rev })
    else persist(changes)
    return result
  }

  /**
   * 试算一个动作：跑同一套校验与去重，但不提交、不落盘、不改快照。导入对话框用它在写入前给出「新增 / 重复 / 冲突」。
   * 读不区分发起者，所以不进 Agent 接口。
   */
  function preview(request: LedgerAction, origin: Origin): LedgerResult {
    if (store.state.status === 'loading')
      return { ok: false, message: /*i18n*/ { id: 'ledger.store.loading', message: '台账还在加载，稍后再试' } }
    if (store.state.status === 'locked')
      return { ok: false, message: /*i18n*/ { id: 'ledger.store.oldFormatShort', message: '台账是旧格式，只读' } }
    const { changes, result } = applyLedgerAction(data, request, {
      origin,
      now: now(),
      newId,
      externalPlaybooks: deps.externalPlaybooks,
    })
    return result.ok && touchesMirror(changes) ? { ok: false, message: MIRROR_OWNED_MESSAGE } : result
  }

  /** 本地拥有的活记录个数（镜像的不算：整库导入只进「本地是空的」台账）。 */
  const liveCount = () =>
    data.accounts.size -
    mirror.accounts.size +
    (data.instruments.size - mirroredSpecs.size) +
    (data.trades.size - mirror.trades.size) +
    (data.orders.size - mirror.orders.size) +
    (data.cashflows.size - mirror.cashflows.size) +
    (data.batches.size - mirror.batches.size) +
    data.playbooks.size +
    data.tags.size +
    data.tripReviews.size +
    (data.intents.size - mirror.intents.size) +
    data.strategyVersions.size +
    data.accountSnapshots.size +
    data.reconcileRuns.size

  /**
   * 整库导出成一个带版本的 JSON（backup.ts）。台账锁住（库是别的格式）时也能导：从库里原样读出，版本写库里的那个。
   * 读不用发起者区分：Agent 也能导出（读），导入与重置只给人：它们在 controller.ledger 上，不进 window.katana。
   */
  async function exportAll(): Promise<
    { ok: true; json: string; version: number; counts: Record<string, number> } | { ok: false; message: Message }
  > {
    await ready
    if (!port) return { ok: false, message: /*i18n*/ { id: 'ledger.store.notReady', message: '台账还没准备好' } }
    let records: LedgerRecords
    let version = LEDGER_FORMAT
    if (store.state.status === 'locked') {
      const raw = await port.dump()
      records = raw.records
      version = raw.format ?? store.state.formatFound ?? 0
    } else {
      // 只导本地拥有的：镜像（服务里的网关账户的记录）不在文件里，它们的备份是服务那边的事（0029 第 2 节）
      records = emptyRecords()
      for (const kind of RECORD_KINDS) {
        const own = [...data[kind].entries()].filter(([key]) => !isMirrored(kind, key)).map(([, record]) => record)
        ;(records[kind] as unknown[]).push(...structuredClone(own))
      }
    }
    const counts: Record<string, number> = {}
    for (const kind of RECORD_KINDS) counts[kind] = records[kind].length
    store.setState((current) => ({ ...current, exported: true }))
    return { ok: true, json: serializeBackup(records, version, now()), version, counts }
  }

  /** 从备份恢复：只收当前版本、结构对得上的，只进空台账（要覆盖先重置）。记录的 rev 在落盘时重新盖。 */
  async function importAll(text: string): Promise<{ ok: boolean; message: Message }> {
    await ready
    if (store.state.status === 'locked')
      return {
        ok: false,
        message: /*i18n*/ {
          id: 'ledger.store.oldFormatReset',
          message: '台账是旧格式，只读；先重置（需要先导出过）再导入',
        },
      }
    if (store.state.status === 'loading' || !port)
      return { ok: false, message: /*i18n*/ { id: 'ledger.store.loading', message: '台账还在加载，稍后再试' } }
    if (liveCount() > 0)
      return {
        ok: false,
        message: /*i18n*/ {
          id: 'ledger.store.notEmpty',
          message: '台账里已经有记录；整库导入只进空台账，要覆盖先导出再重置',
        },
      }
    const parsed = parseBackup(text)
    if (!parsed.ok) return parsed
    const changes: Changes = parsed.records
    applyLoaded(data, changes, log)
    claimSpecs(changes)
    touch()
    persist(changes)
    await queue
    channel?.postMessage({ reset: true })
    const total = RECORD_KINDS.reduce((sum, kind) => sum + parsed.records[kind].length, 0)
    return {
      ok: true,
      message: /*i18n*/ { id: 'ledger.store.imported', message: '已导入 {total} 条记录', values: { total } },
    }
  }

  /**
   * 清库，台账回到空白。只由人主动做：有数据而这份数据没导出过时，要明确放弃（discard: true）才清；
   * 旧格式锁住的库同理——这是 #236 决定 1 的底线，不静默清库。
   */
  async function reset(options: { discard?: boolean } = {}): Promise<{ ok: boolean; message: Message }> {
    await ready
    if (!port) return { ok: false, message: /*i18n*/ { id: 'ledger.store.notReady', message: '台账还没准备好' } }
    const hasData = store.state.status === 'locked' || liveCount() > 0
    if (hasData && !store.state.exported && !options.discard)
      return {
        ok: false,
        message: /*i18n*/ {
          id: 'ledger.store.notExported',
          message: '这份台账还没导出过；先导出，或明确确认放弃（discard: true）',
        },
      }
    queue = queue.then(() => port?.reset())
    await queue
    install(emptyData())
    setStatus(port ? 'ready' : 'unavailable')
    touch()
    channel?.postMessage({ reset: true })
    return { ok: true, message: /*i18n*/ { id: 'ledger.store.cleared', message: '台账已清空' } }
  }

  function run(request: LedgerQuery, limit: number, copy = true): unknown[] {
    const inRange = (time: number) =>
      (request.from === undefined || time >= request.from) && (request.to === undefined || time < request.to)
    const pending = (batchId: string) => data.batches.get(batchId)?.state === 'pending'
    const wanted = (batchId: string) =>
      request.pending ? pending(batchId) : data.batches.get(batchId)?.state === 'applied'
    const take = <T>(list: T[]): unknown[] => (copy ? structuredClone(list.slice(0, limit)) : list)
    const newest = request.order === 'desc'
    const ordered = <T>(list: T[]): T[] => (newest ? list.reverse() : list)
    const byAccount = (accountId: string) => !request.account || accountId === request.account
    switch (request.kind) {
      case 'accounts':
        return take([...data.accounts.values()].sort((a, b) => a.createdAt - b.createdAt))
      case 'instruments':
        return take([...data.instruments.values()].sort((a, b) => (a.ref < b.ref ? -1 : 1)))
      case 'trades':
        return take(
          ordered(
            [...data.trades.values()]
              .filter(
                (t) =>
                  byAccount(t.accountId) &&
                  (!request.instrument || t.instrument === request.instrument) &&
                  inRange(t.time) &&
                  wanted(t.batchId),
              )
              .sort((a, b) => a.time - b.time || a.seq - b.seq || (a.id < b.id ? -1 : 1)),
          ),
        )
      case 'orders':
        return take(
          ordered(
            [...data.orders.values()]
              .filter(
                (o) =>
                  byAccount(o.accountId) &&
                  (!request.instrument || o.instrument === request.instrument) &&
                  (!request.states || request.states.includes(o.state)) &&
                  inRange(o.createdAt) &&
                  wanted(o.batchId),
              )
              .sort((a, b) => a.createdAt - b.createdAt),
          ),
        )
      case 'cashflows':
        return take(
          ordered(
            [...data.cashflows.values()]
              .filter((c) => byAccount(c.accountId) && inRange(c.time) && wanted(c.batchId))
              .sort((a, b) => a.time - b.time),
          ),
        )
      case 'batches':
        return take([...data.batches.values()].filter((b) => byAccount(b.accountId)).sort((a, b) => b.time - a.time))
      case 'playbooks':
        return take([...data.playbooks.values()].sort((a, b) => a.createdAt - b.createdAt))
      case 'tags':
        return take([...data.tags.values()].sort((a, b) => a.createdAt - b.createdAt))
      case 'tripReviews':
        return take(
          [...data.tripReviews.values()]
            .filter((r) => byAccount(r.accountId))
            .sort((a, b) => a.createdAt - b.createdAt),
        )
      case 'intents':
        return take(
          ordered(
            [...data.intents.values()]
              .filter(
                (i) =>
                  byAccount(i.accountId) &&
                  (!request.instrument || i.instrument === request.instrument) &&
                  inRange(i.time) &&
                  wanted(i.batchId),
              )
              .sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : 1)),
          ),
        )
      case 'strategyVersions':
        return take(
          [...data.strategyVersions.values()]
            .filter((v) => byAccount(v.accountId) && wanted(v.batchId))
            .sort((a, b) => a.firstSeenAt - b.firstSeenAt || (a.id < b.id ? -1 : 1)),
        )
      case 'accountSnapshots':
        return take(
          ordered(
            [...data.accountSnapshots.values()]
              .filter((s) => byAccount(s.accountId) && inRange(s.time) && wanted(s.batchId))
              .sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : 1)),
          ),
        )
      case 'reconcileRuns':
        return take(
          ordered(
            [...data.reconcileRuns.values()]
              .filter((r) => byAccount(r.accountId) && inRange(r.at) && wanted(r.batchId))
              // 同一毫秒写了两条的按写的先后：「最近一次」不能认错
              .sort((a, b) => a.at - b.at || a.rev - b.rev || (a.id < b.id ? -1 : 1)),
          ),
        )
      case 'orderProvenance':
        return take(
          ordered(
            [...data.orders.values()]
              .filter(
                (o) =>
                  byAccount(o.accountId) &&
                  (!request.instrument || o.instrument === request.instrument) &&
                  inRange(o.createdAt) &&
                  wanted(o.batchId),
              )
              .sort((a, b) => a.createdAt - b.createdAt)
              .map((o) =>
                orderProvenance(
                  o,
                  (id) => data.intents.get(id),
                  (id) => data.strategyVersions.get(id),
                ),
              ),
          ),
        )
      case 'trips':
        return take(derivation.trips(request.account, request.instrument).filter((t) => inRange(t.openTime)))
      case 'positions':
        return take(
          derivation
            .positions(request.account)
            .filter((p) => !request.instrument || p.instrument === request.instrument),
        )
      case 'matches':
        return take(derivation.matches(request.account, request.instrument).filter((m) => inRange(m.closeTime)))
      case 'summary':
        return request.account
          ? take([derivation.summary(request.account)].filter((s) => s !== null))
          : take([...data.accounts.keys()].flatMap((id) => derivation.summary(id) ?? []))
    }
  }

  /** Agent 与外部读：条数有上限（默认 1000，最多 10000）。 */
  const query = (request: LedgerQuery): unknown[] =>
    run(request, Math.min(Math.max(request.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT))

  /** 界面读：不设上限（日志、成交页要看全部）；返回的是内存里的副本。 */
  const queryAll = (request: LedgerQuery): unknown[] => run(request, Infinity)
  /** 按交易所成交号找一笔成交（走去重索引，不扫全部成交）；没有是 null。返回的是台账里的那一条，只读。 */
  function tradeByExec(accountId: string, instrument: string, execId: string): Readonly<Trade> | null {
    const id = data.dedupe.get(dedupeIndexKey(accountId, `exec:${instrument}:${execId}`))
    return (id === undefined ? undefined : data.trades.get(id)) ?? null
  }

  let orderMemo: { version: number; account: string; rows: readonly Readonly<Order>[] } | null = null
  /**
   * 一个账户的委托，跟 queryAll 一样的次序，但不复制：给逐条处理回报的地方读，几千张委托每条回报都复制一遍太慢。
   * 拿到的是台账里的那一份，只许读；台账改委托是换一条新记录，手里这份不会跟着变。
   */
  function ordersView(account: string): readonly Readonly<Order>[] {
    const version = store.state.version
    if (orderMemo?.version === version && orderMemo.account === account) return orderMemo.rows
    const rows = run({ kind: 'orders', account }, Infinity, false) as Order[]
    orderMemo = { version, account, rows }
    return rows
  }

  let journalMemo: { version: number; rows: JournalRow[] } | null = null
  /**
   * 交易日志的行（每笔开平仓一行，见 journal.ts），按平仓时间排；归档账户的不算。同一份快照只算一次。
   * 界面订阅 store 的 version 再调它。
   */
  function journalRows(): JournalRow[] {
    const version = store.state.version
    if (journalMemo?.version === version) return journalMemo.rows
    const rows = buildJournalRows({
      matches: derivation.matches(),
      tradeOf: (id) => data.trades.get(id),
      specOf: (instrument) => data.instruments.get(instrument),
      sourceOf: (id) => data.accounts.get(id)?.source ?? 'manual',
      estimatedOf: (id) => data.accounts.get(id)?.replay?.fidelity === 'bar',
      skipAccount: (id) => (data.accounts.get(id)?.archivedAt ?? null) !== null,
    })
    journalMemo = { version, rows }
    return rows
  }

  return {
    store,
    ready,
    action,
    claimAdapter,
    /** 网关把已生效的本币出金和随后的强平放进同一事务。 */
    onWithdrawal(handle: Withdrawal) {
      withdrawal = handle
      return () => {
        if (withdrawal === handle) withdrawal = undefined
      }
    },
    /**
     * 台账镜像的写入口（决策记录 0029 第 2 节）：服务里的网关拥有的记录（回放 / 模拟 / 实盘账户的账户、品种规格、委托、成交、资金流水、批次）
     * 由前端的 ledger.watch 客户端收进来，放在内存里，只读、不落盘；query / derive 对本地记录和镜像一视同仁。每本台账只能占一次。
     */
    claimMirror,
    /** 这个账户是不是镜像来的（归服务所有，界面不能改）。 */
    isMirroredAccount: (accountId: string) => mirror.accounts.has(accountId),
    /** 这笔成交是不是镜像来的。 */
    isMirroredTrade: (tradeId: string) => mirror.trades.has(tradeId),
    preview,
    query,
    queryAll,
    ordersView,
    strategies: () => (data.strategies ??= new StrategyIndex(data)),
    /** 撮合逐张核对委托，不必为每张单筛选并排序整个账户。 */
    orderById: (id: string): Readonly<Order> | undefined => data.orders.get(id),
    accountById: (id: string): Readonly<Account> | undefined => data.accounts.get(id),
    tradeByExec,
    journalRows,
    reset,
    exportAll,
    importAll,
    sync,
    /** 等排着的落盘都做完（测试、关页面前用）。 */
    flush: async () => {
      await ready
      await queue
    },
    /** 派生（持仓、配对、汇总、浮动盈亏）：读内存快照，按（账户，品种）缓存。 */
    derive: () => derivation,
    /** 只给测试：看快照。 */
    snapshot: () => data,
    isEffective: (id: string) => {
      const trade = data.trades.get(id)
      return trade ? isEffective(data, trade) : false
    },
    close: () => {
      channel?.close()
      port?.close()
    },
  }
}

export type Ledger = ReturnType<typeof createLedger>
