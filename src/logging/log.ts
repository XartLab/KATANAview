// SPDX-License-Identifier: AGPL-3.0-only
// 日志的写入接口与存放处（#235）。最下层：不依赖应用里的任何目录，连接、工作区、Agent、面板、外壳都往这里写，日志面板只读。
// 照 ATAS X 8.0.15 Menu › Help › Logs，2026-10-11 实测（#232）：每条记时间、来源、消息；级别分错误、警告、信息、调试；
// 按来源设级别（来源是一棵树，子来源默认继承上一级）；保留行数默认 1000。
// 日志只存在内存里，超过保留行数丢最旧的；关掉页面就没了，要留就导出（ATAS 的 Keep days 是写文件，浏览器里不做）。
// 级别和保留行数这两项设置跟账户走，存在本机存储里，读写失败就只在内存里。

import { t } from '@lingui/core/macro'

export type LogLevel = 'error' | 'warn' | 'info' | 'debug'

/** 由严重到不严重；下标越小越严重。 */
export const LOG_LEVELS: readonly LogLevel[] = ['error', 'warn', 'info', 'debug']
/** 级别的名字（日志面板显示用）：getter 现读，切语言跟着变。 */
export const LEVEL_NAMES: Record<LogLevel, string> = {
  get error() {
    return t`错误`
  },
  get warn() {
    return t`警告`
  },
  get info() {
    return t`信息`
  },
  get debug() {
    return t`调试`
  },
}

export type LogEntry = {
  /** 递增编号，同一页面里不重复。 */
  id: number
  /** 毫秒时间戳。 */
  at: number
  level: LogLevel
  /** 来源的 id（见 LOG_SOURCES）。 */
  source: string
  message: string
  /** 带结构的细节（例：Agent 动作的原始参数与结果），界面不展示。 */
  data?: unknown
}

export type LogSource = { id: string; readonly label: string; parent: string | null }

/** 来源树（前序）：根是「应用」，下面一层按软件里的功能分。写日志时 source 填这里的 id。 */
export const LOG_SOURCES: readonly LogSource[] = [
  {
    id: 'app',
    get label() {
      return t`应用`
    },
    parent: null,
  },
  {
    id: 'connections',
    get label() {
      return t`连接`
    },
    parent: 'app',
  },
  {
    id: 'connections.data',
    get label() {
      return t`数据源`
    },
    parent: 'connections',
  },
  {
    id: 'connections.agent',
    get label() {
      return t`Agent 连接`
    },
    parent: 'connections',
  },
  {
    id: 'connections.service',
    get label() {
      return t`本机服务`
    },
    parent: 'connections',
  },
  {
    id: 'alerts',
    get label() {
      return t`提醒`
    },
    parent: 'app',
  },
  {
    id: 'workspace',
    get label() {
      return t`工作区`
    },
    parent: 'app',
  },
  {
    id: 'agent',
    get label() {
      return t`Agent 动作`
    },
    parent: 'app',
  },
  {
    // A 股看板的早报、复盘总结、明日验证（#1802）：收稿、接受、改、退回、判定。
    id: 'agent.briefs',
    get label() {
      return t`Agent 稿件`
    },
    parent: 'agent',
  },
  {
    id: 'ledger',
    get label() {
      return t`台账`
    },
    parent: 'app',
  },
  {
    id: 'execution',
    get label() {
      return t`交易`
    },
    parent: 'app',
  },
  {
    id: 'panel',
    get label() {
      return t`面板`
    },
    parent: 'app',
  },
  {
    id: 'global',
    get label() {
      return t`全局`
    },
    parent: 'app',
  },
  {
    id: 'worker',
    get label() {
      return t`Worker`
    },
    parent: 'app',
  },
  {
    id: 'worker.paint',
    get label() {
      return t`画图 Worker`
    },
    parent: 'worker',
  },
  {
    id: 'worker.flow',
    get label() {
      return t`订单流 Worker`
    },
    parent: 'worker',
  },
  {
    id: 'worker.script',
    get label() {
      return t`脚本 Worker`
    },
    parent: 'worker',
  },
]
const SOURCE_BY_ID = new Map(LOG_SOURCES.map((source) => [source.id, source]))

// 行情源（#1666）：每个数据源在「数据源」下面有自己的一支，id 是 FEED_PREFIX 加数据源在服务里的 id。数据源清单是服务运行时报的，
// 不在上面的静态表里：父级按前缀认，名字由写日志的一方登记（registerFeedLabel），所以日志面板能按单个行情源筛、设级别。
const FEED_PARENT = 'connections.data'
export const FEED_PREFIX = `${FEED_PARENT}.`
/** 行情源的日志来源 id；rawId 是数据源在服务里的 id（不带 service: 前缀）。 */
export const feedSourceId = (rawId: string): string => `${FEED_PREFIX}${rawId}`
export const isFeedSource = (id: string): boolean => id.startsWith(FEED_PREFIX) && id.length > FEED_PREFIX.length
const feedLabels = new Map<string, string>()
/** 登记（或更新）一个行情源的名字，来源列、来源筛选和设置里显示它；名字随界面语言变，每次写日志前可以再登记。 */
export function registerFeedLabel(rawId: string, label: string): void {
  feedLabels.set(feedSourceId(rawId), label)
}

const parentOf = (id: string): string | null => SOURCE_BY_ID.get(id)?.parent ?? (isFeedSource(id) ? FEED_PARENT : null)
const isKnownSource = (id: string): boolean => SOURCE_BY_ID.has(id) || isFeedSource(id)

/** 来源树（前序）：静态的加上登记过名字的行情源（挂在「数据源」下面，按 id 排）。 */
export function logSources(): readonly LogSource[] {
  if (feedLabels.size === 0) return LOG_SOURCES
  const feeds = [...feedLabels]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, label]): LogSource => ({ id, label, parent: FEED_PARENT }))
  return LOG_SOURCES.flatMap((source) => (source.id === FEED_PARENT ? [source, ...feeds] : [source]))
}

export const sourceLabel = (id: string): string => SOURCE_BY_ID.get(id)?.label ?? feedLabels.get(id) ?? id
export const sourceDepth = (id: string): number => {
  let depth = 0
  for (let parent = parentOf(id); parent; parent = parentOf(parent)) depth++
  return depth
}

/** source 是不是 ancestor 本身或它下面的子来源。 */
export function sourceWithin(source: string, ancestor: string): boolean {
  const seen = new Set<string>()
  for (let id: string | null | undefined = source; id && !seen.has(id); id = parentOf(id)) {
    if (id === ancestor) return true
    seen.add(id)
  }
  return false
}

export const DEFAULT_ROWS = 1000
export const MIN_ROWS = 10
export const MAX_ROWS = 50_000
const ROOT_LEVEL: LogLevel = 'info'

export type LogSettings = {
  /** 只存设过的来源（没设的继承上一级）。根「应用」没设时是信息。 */
  levels: Record<string, LogLevel>
  maxRows: number
}

const isLevel = (value: unknown): value is LogLevel => LOG_LEVELS.includes(value as LogLevel)

export function decodeLogSettings(value: unknown): LogSettings {
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const levels: Record<string, LogLevel> = {}
  if (typeof raw.levels === 'object' && raw.levels !== null)
    for (const [id, level] of Object.entries(raw.levels)) if (isKnownSource(id) && isLevel(level)) levels[id] = level
  const rows = typeof raw.maxRows === 'number' && Number.isFinite(raw.maxRows) ? Math.round(raw.maxRows) : DEFAULT_ROWS
  return { levels, maxRows: Math.min(MAX_ROWS, Math.max(MIN_ROWS, rows)) }
}

/** 这个来源实际生效的级别：自己设了用自己的，没设往上找，一直没有就是根的默认（信息）。 */
export function effectiveLevel(levels: Readonly<Record<string, LogLevel>>, source: string): LogLevel {
  const seen = new Set<string>()
  for (let id: string | null | undefined = source; id && !seen.has(id); id = parentOf(id)) {
    seen.add(id)
    if (levels[id]) return levels[id]
  }
  return levels.app ?? ROOT_LEVEL
}

export type LogStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void }
export const LOG_SETTINGS_KEY = 'katana.console.log-settings'

export type LogStore = ReturnType<typeof createLog>

export function createLog({ now = Date.now, storage }: { now?: () => number; storage?: LogStorage | null } = {}) {
  const listeners = new Set<() => void>()
  let entries: readonly LogEntry[] = []
  let nextId = 1
  let settings: LogSettings = decodeLogSettings(null)
  try {
    const saved = storage?.getItem(LOG_SETTINGS_KEY)
    if (saved) settings = decodeLogSettings(JSON.parse(saved))
  } catch {
    // 存的不是合法 JSON 或存储读不了：用默认。
  }

  const emit = () => {
    for (const listener of listeners) listener()
  }
  const setSettings = (next: LogSettings) => {
    settings = next
    try {
      storage?.setItem(LOG_SETTINGS_KEY, JSON.stringify(next))
    } catch {
      // 存储写不了（隐私模式、满了）：这次页面里照样生效。
    }
    if (entries.length > next.maxRows) entries = entries.slice(entries.length - next.maxRows)
    emit()
  }

  const write = (level: LogLevel, source: string, message: string, data?: unknown) => {
    // 来源的级别比这一条严重的才记：来源设成「警告」，信息和调试就不记。
    if (LOG_LEVELS.indexOf(level) > LOG_LEVELS.indexOf(effectiveLevel(settings.levels, source))) return
    const entry: LogEntry = { id: nextId++, at: now(), level, source, message, ...(data === undefined ? {} : { data }) }
    const kept = entries.length >= settings.maxRows ? entries.slice(entries.length - settings.maxRows + 1) : entries
    entries = [...kept, entry]
    emit()
  }

  return {
    write,
    error: (source: string, message: string, data?: unknown) => write('error', source, message, data),
    warn: (source: string, message: string, data?: unknown) => write('warn', source, message, data),
    info: (source: string, message: string, data?: unknown) => write('info', source, message, data),
    debug: (source: string, message: string, data?: unknown) => write('debug', source, message, data),
    /** 当前全部日志，最旧的在前；没有新日志时是同一个数组（给 useSyncExternalStore 用）。 */
    entries: (): readonly LogEntry[] => entries,
    /** 最近一条的编号（还没有是 0）。 */
    lastId: () => nextId - 1,
    clear: () => {
      entries = []
      emit()
    },
    settings: (): LogSettings => settings,
    /** 设某个来源的级别；null 是改回「继承」。根不能继承，改回就是默认的信息。 */
    setLevel: (source: string, level: LogLevel | null) => {
      if (!isKnownSource(source)) return
      const levels = { ...settings.levels }
      if (level === null) delete levels[source]
      else levels[source] = level
      setSettings({ ...settings, levels })
    },
    setMaxRows: (rows: number) => setSettings({ ...settings, maxRows: decodeLogSettings({ maxRows: rows }).maxRows }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

function pageStorage(): LogStorage | null {
  try {
    const storage = globalThis.localStorage as Storage | undefined
    storage?.getItem(LOG_SETTINGS_KEY)
    return storage ?? null
  } catch {
    return null
  }
}

/** 整个页面共用的这一份日志。 */
export const log = createLog({ storage: pageStorage() })
