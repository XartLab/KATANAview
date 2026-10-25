// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/store'
import { silentLogger, type Logger } from './logger.ts'
import { parseBackup, serializeBackup } from './backup.ts'
import { applyLedgerAction, type LedgerAction, type LedgerResult } from './actions.ts'
import { applyChanges, isEffective, loadData, type LedgerData, emptyData } from './data.ts'
import { createDerivation } from './derive.ts'
import { buildJournalRows, type JournalRow } from './journal.ts'
import { createMemoryPort, type LedgerPort } from './port.ts'
import { orderProvenance } from './provenance.ts'
import { LEDGER_FORMAT, RECORD_KINDS, emptyRecords, type Changes, type LedgerRecords, type Origin } from './types.ts'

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
  limit?: number
  /** trades / orders / cashflows：默认最旧的在前；desc 是最新的在前（行数超过 limit 时留下最新的）。 */
  order?: 'asc' | 'desc'
}

const DEFAULT_LIMIT = 1000
const MAX_LIMIT = 10_000

export function createLedger(deps: LedgerDeps) {
  const now = deps.now ?? (() => Date.now())
  const newId = deps.newId ?? (() => crypto.randomUUID())
  const log = deps.log ?? silentLogger
  const store = createStore<LedgerState>({ status: 'loading', version: 0, formatFound: null, exported: false })
  let data: LedgerData = emptyData()
  let derivation = createDerivation(data)
  let port: LedgerPort | null = null
  let channel: ChannelLike | null = null
  let queue: Promise<unknown> = Promise.resolve()

  const touch = () => store.setState((current) => ({ ...current, version: current.version + 1, exported: false }))
  const setStatus = (status: LedgerStatus, formatFound: number | null = null) =>
    store.setState((current) => ({ ...current, status, formatFound }))

  const install = (next: LedgerData) => {
    data = next
    derivation = createDerivation(data)
  }

  async function sync(): Promise<void> {
    if (!port) return
    const { changes } = await port.since(data.rev)
    applyChanges(data, changes)
    touch()
  }

  async function reload(): Promise<void> {
    if (!port) return
    const loaded = await port.load()
    install(loadData(loaded.records, loaded.rev))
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
    install(loadData(loaded.records, loaded.rev))
    setStatus('ready')
    touch()
    port.onRollback?.((reloaded) => {
      install(loadData(reloaded.records, reloaded.rev))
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
      return { ok: false, message: '适配器的记录只能经 claimAdapter 拿到的写入口写（决策记录 0016）' }
    return commit(request, origin, agent)
  }

  function commit(request: LedgerAction, origin: Origin, agent?: string): LedgerResult {
    const status = store.state.status
    if (status === 'loading') return { ok: false, message: '台账还在加载，稍后再试' }
    if (status === 'locked')
      return {
        ok: false,
        message: `台账是旧格式（${store.state.formatFound ?? '?'}），只读；请先用旧版导出，再重置后导入`,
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
    if (port?.commitSync) {
      // 同步落盘：先写库（盖 rev），成功了才并进内存；写不进去这次改动整个不生效
      try {
        port.commitSync(changes)
      } catch (error) {
        log.error('ledger', `落盘失败，这次改动没有生效（${String(error)}）`)
        return { ok: false, message: `落盘失败，这次改动没有生效（${String(error)}）` }
      }
      applyChanges(data, changes)
      touch()
      channel?.postMessage({ rev: data.rev })
      return result
    }
    applyChanges(data, changes)
    touch()
    persist(changes)
    return result
  }

  /**
   * 试算一个动作：跑同一套校验与去重，但不提交、不落盘、不改快照。导入对话框用它在写入前给出「新增 / 重复 / 冲突」。
   * 读不区分发起者，所以不进 Agent 接口。
   */
  function preview(request: LedgerAction, origin: Origin): LedgerResult {
    if (store.state.status === 'loading') return { ok: false, message: '台账还在加载，稍后再试' }
    if (store.state.status === 'locked') return { ok: false, message: '台账是旧格式，只读' }
    return applyLedgerAction(data, request, { origin, now: now(), newId, externalPlaybooks: deps.externalPlaybooks })
      .result
  }

  const liveCount = () =>
    data.accounts.size +
    data.instruments.size +
    data.trades.size +
    data.orders.size +
    data.cashflows.size +
    data.batches.size +
    data.playbooks.size +
    data.tags.size +
    data.tripReviews.size +
    data.intents.size +
    data.strategyVersions.size +
    data.accountSnapshots.size +
    data.reconcileRuns.size

  /**
   * 整库导出成一个带版本的 JSON（backup.ts）。台账锁住（库是别的格式）时也能导：从库里原样读出，版本写库里的那个。
   * 读不用发起者区分：Agent 也能导出（读），导入与重置只给人：它们在 controller.ledger 上，不进 window.katana。
   */
  async function exportAll(): Promise<
    { ok: true; json: string; version: number; counts: Record<string, number> } | { ok: false; message: string }
  > {
    await ready
    if (!port) return { ok: false, message: '台账还没准备好' }
    let records: LedgerRecords
    let version = LEDGER_FORMAT
    if (store.state.status === 'locked') {
      const raw = await port.dump()
      records = raw.records
      version = raw.format ?? store.state.formatFound ?? 0
    } else {
      records = emptyRecords()
      for (const kind of RECORD_KINDS) (records[kind] as unknown[]).push(...structuredClone([...data[kind].values()]))
    }
    const counts: Record<string, number> = {}
    for (const kind of RECORD_KINDS) counts[kind] = records[kind].length
    store.setState((current) => ({ ...current, exported: true }))
    return { ok: true, json: serializeBackup(records, version, now()), version, counts }
  }

  /** 从备份恢复：只收当前版本、结构对得上的，只进空台账（要覆盖先重置）。记录的 rev 在落盘时重新盖。 */
  async function importAll(text: string): Promise<{ ok: boolean; message: string }> {
    await ready
    if (store.state.status === 'locked')
      return { ok: false, message: '台账是旧格式，只读；先重置（需要先导出过）再导入' }
    if (store.state.status === 'loading' || !port) return { ok: false, message: '台账还在加载，稍后再试' }
    if (liveCount() > 0) return { ok: false, message: '台账里已经有记录；整库导入只进空台账，要覆盖先导出再重置' }
    const parsed = parseBackup(text)
    if (!parsed.ok) return parsed
    const changes: Changes = parsed.records
    applyChanges(data, changes)
    touch()
    persist(changes)
    await queue
    channel?.postMessage({ reset: true })
    const total = RECORD_KINDS.reduce((sum, kind) => sum + parsed.records[kind].length, 0)
    return { ok: true, message: `已导入 ${total} 条记录` }
  }

  /**
   * 清库，台账回到空白。只由人主动做：有数据而这份数据没导出过时，要明确放弃（discard: true）才清；
   * 旧格式锁住的库同理——这是 #236 决定 1 的底线，不静默清库。
   */
  async function reset(options: { discard?: boolean } = {}): Promise<{ ok: boolean; message: string }> {
    await ready
    if (!port) return { ok: false, message: '台账还没准备好' }
    const hasData = store.state.status === 'locked' || liveCount() > 0
    if (hasData && !store.state.exported && !options.discard)
      return { ok: false, message: '这份台账还没导出过；先导出，或明确确认放弃（discard: true）' }
    queue = queue.then(() => port?.reset())
    await queue
    install(emptyData())
    setStatus(port ? 'ready' : 'unavailable')
    touch()
    channel?.postMessage({ reset: true })
    return { ok: true, message: '台账已清空' }
  }

  function run(request: LedgerQuery, limit: number): unknown[] {
    const inRange = (time: number) =>
      (request.from === undefined || time >= request.from) && (request.to === undefined || time < request.to)
    const pending = (batchId: string) => data.batches.get(batchId)?.state === 'pending'
    const wanted = (batchId: string) =>
      request.pending ? pending(batchId) : data.batches.get(batchId)?.state === 'applied'
    const take = <T>(list: T[]): unknown[] => structuredClone(list.slice(0, limit))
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
              .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)),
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
    preview,
    query,
    queryAll,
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
