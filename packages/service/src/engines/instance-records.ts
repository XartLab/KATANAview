// SPDX-License-Identifier: AGPL-3.0-only
// 启动实例时要求的限额（单笔名义、持仓名义、回撤线）和回测凭据的存档：引擎报的上限比要求的松时，服务叫它暂停、拦下恢复。
// 上限本身由引擎存、守、判放宽（instance.limits），这里不算盈亏和回撤。
// 存档是数据目录下的一个 JSON 文件（原子写：先写临时文件再改名）；读不出来不覆盖原文件，直到人处理。

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  ENGINE_STALE_MS,
  type EngineLimitField,
  type EngineInstance,
  type EngineInstanceRecord,
  type EngineLimitGap,
  type EngineSnapshot,
} from '@katanaview/market/wire/engine'
import {
  acceptProposed,
  demandGaps,
  demandRowsOf,
  isLaunchOf,
  isStartOf,
  startRowsOf,
  type CapChange,
  type DemandRow,
  type LimitDemand,
  type StartRow,
} from './instance-demands.ts'
import { parseJson } from './parse-json.ts'

const FORMAT = 1
/** 引擎说没挂上以后再看这么久的快照：它每 0.5 秒一帧，真跑起来的早该出现了。依据：这么久没有新帧就算引擎没回音。 */
const REFUSED_WATCH_MS = ENGINE_STALE_MS

/** 一台引擎的一个账户名下的记录。 */
type Section = {
  /** 发出去的启动指令要求的限额，还没认出是哪个实例；早先的存档没有。 */
  starts?: StartRow[]
  /** 认出来的实例要求的限额；早先挂上的实例没有。 */
  demands?: DemandRow[]
}
/** 顶层那份是 scope 的（引擎加账户；早先的存档没写，算头一个连上的）；换到别的账户，先前的收进 parked，换回来再拿出来。 */
export type RecordData = Section & { format: typeof FORMAT; scope?: string | null; parked?: Record<string, Section> }

export type RecordStorage = {
  load(): { ok: true; data: RecordData | null } | { ok: false; message: string }
  save(data: RecordData): void
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 读出来的内容对不上格式就是 null（整份当作损坏，不挑着留：要求缺一条比整份拒绝更危险）。 */
export function parseRecordData(text: string): RecordData | null {
  const raw = parseJson(text)
  if (!isRecord(raw) || raw.format !== FORMAT) return null
  const top = parseSection(raw)
  const scope = raw.scope ?? null
  if (!top || (scope !== null && typeof scope !== 'string')) return null
  const parked: Record<string, Section> = {}
  if (raw.parked !== undefined && !isRecord(raw.parked)) return null
  for (const [key, value] of Object.entries(raw.parked ?? {})) {
    const section = parseSection(value)
    if (!section) return null
    parked[key] = section
  }
  return { format: FORMAT, scope, ...top, parked }
}

function parseSection(raw: unknown): Section | null {
  if (!isRecord(raw)) return null
  const starts = startRowsOf(raw.starts)
  const demands = demandRowsOf(raw.demands)
  return starts && demands ? { starts, demands } : null
}

/** 数据目录下的 JSON 文件；没有文件是 null（还没设过）。 */
export function createRecordFileStorage(path: string): RecordStorage {
  return {
    load() {
      let text: string
      try {
        text = readFileSync(path, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, data: null }
        return { ok: false, message: `cannot read ${path}: ${String(error)}` }
      }
      const data = parseRecordData(text)
      return data
        ? { ok: true, data }
        : { ok: false, message: `${path} is not a valid instance limits file; it was left untouched` }
    },
    save(data) {
      mkdirSync(dirname(path), { recursive: true })
      const temp = `${path}.${process.pid}.tmp`
      writeFileSync(temp, JSON.stringify(data), 'utf8')
      renameSync(temp, path)
    },
  }
}

export type InstanceRecords = {
  /** 实例的回测凭据和要求的限额眼下没到位的项（界面用）。这条连接还没认过账户时不给存着的，快照里的实例都写明不知道。 */
  states(snapshot: EngineSnapshot | null): Record<string, EngineInstanceRecord>
  /** 这条连接上引擎报过账户没有；没报过就说不清实例是谁的，加仓单一律不放行。之后哪一帧漏报，沿用上次的。 */
  known(): boolean
  /** 发启动指令之前把要求的限额写进存档。写成是 null，写不成是原因（那就不能启动）。 */
  begin(start: StartRow): string | null
  /** 引擎说没挂上：它可能先跑起来、后面哪步才失败，所以再看几秒快照，还没有这个实例才删掉要求。 */
  abandon(start: StartRow): void
  /** 认出这次启动挂上的是哪个实例：要求记到它名下，同编号的旧记录直接换掉。已经认过的不再动（人可能改过）。 */
  bind(start: StartRow, id: string): void
  /** 这次启动认出来的实例；还没认出来是 undefined。 */
  bound(start: StartRow): string | undefined
  /**
   * 引擎来了一帧：换到它的账户的那份记录，认出还没结果的启动。
   * false：刚连上还没报账户，不知道这些实例该拿哪份记录比，这一帧先不比。
   */
  recognize(snapshot: EngineSnapshot): boolean
  /** 存档读不出来的原因：谁要求过什么都不知道，只能都不让跑。读得出来是 null；每一帧会再读一次。 */
  unreadable(): string | null
  /** 同名的上一次启动还没认出实例：unanswered 没等到回执，refused 引擎说没挂上、还在看快照里有没有它。没有是 null。 */
  awaiting(name: string): 'unanswered' | 'refused' | null
  /** 最近一帧报了账户，人才能改、删、恢复。false：账户不明，一律拒收，免得改到别的账户的记录上。 */
  ready(): boolean
  /** 实例眼下的限额比要求的松在哪几项；没有记录（老实例）或都对得上是空数组。instance 为空：引擎还没报它。 */
  gaps(id: string, instance: EngineInstance | undefined): EngineLimitGap[]
  /** 实例要求的限额；没有记录是 null。 */
  demandOf(id: string): LimitDemand | null
  /** 人确认了这些放宽，指令正要发：先记下，引擎报出这个数时才换掉要求。写不成返回原因，那就别发。 */
  propose(id: string, values: CapChange): string | null
  /** 这个编号现在这份要求的身份；删了重建后不同。 */
  birthOf(id: string): string | undefined
  /** 改限额的指令有了结果：fields 的放宽不再等；applied 是引擎说已经生效的数，要求换成它。写不成返回原因（内存里照新的算，之后再补写）。 */
  settleCaps(id: string, fields: readonly EngineLimitField[], applied: CapChange): string | null
  /** 与引擎的连接断了：再连上的可能是换了账户的引擎。 */
  disconnected(): void
  /** 实例删了：要求的记录删掉。 */
  forget(id: string): void
}

export function createInstanceRecords({
  storage,
  now,
  log,
}: {
  storage?: RecordStorage
  now: () => number
  log?: (message: string, error?: unknown) => void
}): InstanceRecords {
  const loaded = storage?.load() ?? { ok: true as const, data: null }
  let unreadable = loaded.ok ? null : loaded.message
  if (!loaded.ok) log?.(`instance limit records are unreadable: ${loaded.message}`)
  let starts: readonly StartRow[] = []
  let demands: readonly DemandRow[] = []
  const boundStarts = new WeakMap<StartRow, string>()
  /** 引擎说没挂上的启动：什么时候说的。 */
  const refused = new Map<StartRow, number>()
  let scope: string | null = null
  /** 存档里现在的内容。 */
  let saved = ''
  /** 这条连接上引擎报过账户没有。 */
  let scoped = false
  /** 最近一帧报没报账户：没报时说不清实例是哪个账户的，不删、不恢复、不改。 */
  let reported = false
  /** 每个编号现在这份要求是哪一次记下的：删了重建就换，旧实例晚到的回执据此认出来。 */
  const births = new Map<string, string>()
  /** 刚认出来、快照里还没见到在跑的编号：这时帧里没有它不算被删了。 */
  const arriving = new Set<string>()
  const parked = new Map<string, Section>()
  const section = () => ({ starts: [...starts], demands: [...demands] })
  const contents = (): RecordData => ({
    format: FORMAT,
    scope,
    ...section(),
    parked: Object.fromEntries(parked),
  })
  const load = (from: Section | null | undefined) => {
    starts = from?.starts ?? []
    demands = from?.demands ?? []
  }
  const adopt = (data: RecordData | null) => {
    load(data)
    scope = data?.scope ?? null
    for (const [key, value] of Object.entries(data?.parked ?? {})) parked.set(key, value)
  }
  /** 换到这台引擎的这个账户的那份记录。 */
  const enter = (next: string) => {
    if (scope !== null && scope !== next) {
      parked.set(scope, section())
      load(parked.get(next))
      parked.delete(next)
      arriving.clear()
    }
    const first = scope === null && starts.length === 0 && demands.length === 0
    scope = next
    if (first) saved = JSON.stringify(contents()) // 还什么都没记，不为账户名写一份存档
  }
  if (loaded.ok) adopt(loaded.data)
  saved = JSON.stringify(contents())
  /** 上次写不成的原因：同一个原因只记一次日志。 */
  let failing: string | null = null

  /** 写进存档；写成是 null，写不成是原因。 */
  const write = (): string | null => {
    if (unreadable !== null) return `the instance limit records are unreadable, nothing was changed: ${unreadable}`
    try {
      storage?.save(contents())
      saved = JSON.stringify(contents())
      failing = null
      return null
    } catch (error) {
      if (failing !== String(error)) log?.('could not save the instance limit records', error)
      failing = String(error)
      return `could not write the instance limit records, nothing was changed: ${String(error)}`
    }
  }
  /** 有没写进去的就写；写不成的下一帧再写。 */
  const save = (): boolean => {
    if (JSON.stringify(contents()) === saved) return false
    if (unreadable === null) write()
    return true
  }
  const bind = (start: StartRow, id: string) => {
    if (!starts.includes(start)) return
    const { name, demand, launch } = start
    starts = starts.filter((row) => row.name !== name)
    demands = [...demands.filter((row) => row.id !== id), { id, demand, proposed: {}, launch }]
    births.set(id, randomUUID())
    arriving.add(id)
    boundStarts.set(start, id)
    save()
  }
  /**
   * 编号会被复用：实例从清单里没了、停掉以后同名又跑起来，或者策略、品种对不上，就不再认那份回测凭据。
   * 要求的限额照旧留着，宁可多管。
   */
  const dropStaleLaunches = (snapshot: EngineSnapshot) => {
    demands = demands.map((row) => {
      const found = snapshot.instances.find((item) => item.id === row.id)
      const running = found !== undefined && found.state !== 'stopped'
      const fresh = arriving.has(row.id)
      // 已停止的那行可能是同名的旧实例，新的还没报上来
      if (running) arriving.delete(row.id)
      if (!row.launch || arriving.has(row.id)) return row
      if (!found || !isLaunchOf(row.launch, found) || (running && row.ended)) return { ...row, launch: null }
      // 服务亲眼看着它起来的才记版本；记过的不改，引擎换了版本界面拿它比得出来
      if (running && fresh && row.launch.version === undefined)
        return { ...row, launch: { ...row.launch, version: found.catalogVersion } }
      return running || row.ended ? row : { ...row, ended: true }
    })
  }
  const ready = () => scoped && reported
  const gaps = (id: string, instance: EngineInstance | undefined): EngineLimitGap[] => {
    const row = demands.find((item) => item.id === id)
    return row ? demandGaps(row.demand, instance?.ownLimits) : []
  }

  return {
    known: () => scoped,
    states(snapshot) {
      const out: Record<string, EngineInstanceRecord> = {}
      const why = unreadable !== null ? 'archive' : scoped ? null : 'account'
      if (why !== null) {
        for (const { id } of snapshot?.instances ?? []) out[id] = { unknown: why }
        return out
      }
      for (const id of new Set([
        ...demands.map((row) => row.id),
        ...(snapshot?.instances ?? []).map((item) => item.id),
      ])) {
        const seen = snapshot?.instances.find((item) => item.id === id)
        const short = seen ? gaps(id, seen) : []
        const launch = demands.find((row) => row.id === id)?.launch ?? null
        out[id] = { birth: births.get(id), launch, ...(short.length > 0 ? { limitsMissing: short } : {}) }
      }
      return out
    },
    begin(start) {
      const before = starts
      starts = [...starts, start]
      const message = write()
      if (message !== null) starts = before
      return message
    },
    abandon(start) {
      if (starts.includes(start)) refused.set(start, now())
    },
    bind,
    bound: (start) => boundStarts.get(start),
    unreadable: () => unreadable,
    awaiting(name) {
      const same = starts.filter((row) => row.name === name)
      if (same.length === 0) return null
      return same.some((row) => refused.has(row)) ? 'refused' : 'unanswered'
    },
    ready,
    birthOf: (id) => births.get(id),
    recognize(snapshot) {
      const { accountId } = snapshot.account
      reported = accountId !== null && accountId !== undefined && accountId !== ''
      if (unreadable !== null) {
        const again = storage?.load()
        if (!again?.ok) {
          scoped ||= reported
          return true
        }
        unreadable = null
        scoped = false // 刚读出来的可能是别的账户的，等这一帧认
        adopt(again.data)
        saved = JSON.stringify(contents())
      }
      if (accountId) {
        enter(`${snapshot.engine.node}|${accountId}`)
        scoped = true
      } else if (!scoped) return false
      for (const instance of snapshot.instances) {
        // 同名的发过几次：认最近一次
        const start = starts.findLast((row) => isStartOf(row, instance))
        if (start) bind(start, instance.id)
        demands = demands.map((row) => (row.id === instance.id ? acceptProposed(row, instance.ownLimits) : row))
      }
      // 引擎停着、在收尾时清单不全，不拿它判断谁没了
      if (reported && snapshot.engine.state === 'running' && !snapshot.engine.halted) dropStaleLaunches(snapshot)
      // 发指令时就在的实例后来没了：编号空出来，之后再出现的是新的
      for (const row of starts) row.known = row.known.filter((id) => snapshot.instances.some((item) => item.id === id))
      for (const [start, at] of refused)
        if (now() < at || now() - at >= REFUSED_WATCH_MS) {
          refused.delete(start)
          starts = starts.filter((row) => row !== start)
        }
      save()
      return true
    },
    gaps,
    demandOf: (id) => demands.find((row) => row.id === id)?.demand ?? null,
    propose(id, values) {
      if (Object.keys(values).length === 0 || !demands.some((row) => row.id === id)) return null
      const before = demands
      demands = demands.map((row) => (row.id === id ? { ...row, proposed: { ...row.proposed, ...values } } : row))
      const message = write()
      if (message !== null) demands = before
      return message
    },
    settleCaps(id, fields, applied) {
      const before = JSON.stringify(demands)
      demands = demands.map((row) => {
        if (row.id !== id) return row
        const proposed = { ...row.proposed }
        for (const field of fields) delete proposed[field]
        return { ...row, demand: { ...row.demand, ...applied }, proposed }
      })
      return JSON.stringify(demands) === before ? null : write()
    },
    disconnected() {
      scoped = false
    },
    forget(id) {
      demands = demands.filter((row) => row.id !== id)
      births.set(id, randomUUID())
      save()
    },
  }
}
