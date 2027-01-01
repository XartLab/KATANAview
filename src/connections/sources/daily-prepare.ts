// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { sharedEndpoint } from '../agent/builtin-chat'
import type { ServiceEndpoint } from '../service/local-service'
import { now as clockNow } from '../clock'

// 自选的缺日 K 按需补齐（TSP W19）：问本机服务近一年的日线齐不齐（/data-status/daily/check），缺的自动提交一次补齐（/data-status/daily/prepare），
// 失败的等用户点重试（同 TSP 的 useWatchlistPrepare：缺数时提交一次、retry: false）。接口与状态的含义见服务的 data-status/daily-prepare.ts。
// 状态是整个页面一份（tracker）：几个自选面板看同一只品种，只问一次、只补一次；服务那边也按品种合并在途的补。
// 服务的包不进前端依赖图，响应的形状在这里自己校验，不认的当没有。

export type DailyState = 'ready' | 'missing' | 'no_data' | 'unsupported' | 'failed'
/**
 * checking：在问齐不齐；preparing：在补（界面写「补齐中」），since 是这一页提交补齐的时刻（毫秒）。
 * 补齐是一个请求、服务不中途报进度（取几段要等它回来才知道），所以界面上能说的真实进度只有「什么时候开始的」。
 */
export type DailyEntry = {
  state: DailyState | 'checking' | 'preparing'
  days?: number
  reason?: string
  since?: number
}
/** 一只品种与它的来源：本机服务里的来源 id，浏览器直连的数据源是 null（服务补不了）。 */
export type DailyItem = { instrument: string; source: string | null }
export type DailyStatus = { instrument: string; state: DailyState; days?: number; reason?: string }
/** none：服务没有本地仓库（没给数据目录），没处可存，也就不显示补齐状态；unknown：还没问到或没连上服务。 */
export type DailyWarehouse = 'ready' | 'read-only' | 'none' | 'unknown'
export type DailyReply = { warehouse: DailyWarehouse; results: DailyStatus[] } | null

/** 一次最多几只：同服务的 DAILY_BATCH_MAX（依据 TSP `api/watchlist.py:156` 的 50）。 */
export const DAILY_BATCH = 50

const STATES: ReadonlySet<string> = new Set<DailyState>(['ready', 'missing', 'no_data', 'unsupported', 'failed'])
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function parseDailyReply(value: unknown): DailyReply {
  if (!isRecord(value) || !Array.isArray(value.results)) return null
  const { warehouse } = value
  if (warehouse !== 'ready' && warehouse !== 'read-only' && warehouse !== 'none') return null
  return {
    warehouse,
    results: value.results.flatMap((item): DailyStatus[] => {
      if (!isRecord(item) || typeof item.instrument !== 'string' || typeof item.state !== 'string') return []
      if (!STATES.has(item.state)) return []
      return [
        {
          instrument: item.instrument,
          state: item.state as DailyState,
          ...(typeof item.days === 'number' ? { days: item.days } : {}),
          ...(typeof item.reason === 'string' ? { reason: item.reason } : {}),
        },
      ]
    }),
  }
}

export type DailyClient = {
  check(items: readonly DailyItem[]): Promise<DailyReply>
  /** retry：人点了重试，服务连源回过空的段也重取；自动补齐不带。 */
  prepare(items: readonly DailyItem[], retry?: boolean): Promise<DailyReply>
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export function createDailyClient(
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
): DailyClient {
  const post = async (path: string, items: readonly DailyItem[], retry = false): Promise<DailyReply> => {
    const at = await endpoint()
    if (!at) return null
    try {
      const res = await fetchImpl(`${at.url}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(retry ? { items, retry } : { items }),
      })
      return res.ok ? parseDailyReply(await res.json().catch(() => null)) : null
    } catch {
      return null
    }
  }
  return {
    check: (items) => post('/data-status/daily/check', items),
    prepare: (items, retry) => post('/data-status/daily/prepare', items, retry),
  }
}

export type DailyTracker = {
  /** 这只品种现在的状态；还没问过是 undefined。 */
  get(ref: string): DailyEntry | undefined
  warehouse(): DailyWarehouse
  /** 没问过的问一遍，缺的（这一页里第一次）自动提交补齐。 */
  ensure(items: readonly DailyItem[]): void
  /** 点了重试：不管上次是什么，提交补齐（可一次传多只，按每批 DAILY_BATCH 切）。 */
  retry(items: DailyItem | readonly DailyItem[]): void
  subscribe(listener: () => void): () => void
  /** 变一次加一（useSyncExternalStore 的快照）。 */
  version(): number
}

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = []
  for (let at = 0; at < items.length; at += DAILY_BATCH) out.push(items.slice(at, at + DAILY_BATCH))
  return out
}

function asList<T>(value: T | readonly T[]): readonly T[] {
  return Array.isArray(value) ? (value as readonly T[]) : [value as T]
}

export function createDailyTracker(client: DailyClient, now: () => number = clockNow): DailyTracker {
  const entries = new Map<string, DailyEntry>()
  /** 这一页里自动补过的：失败了不再自动补，等用户点。 */
  const attempted = new Set<string>()
  /** 每只上次是按哪个来源问的：换了来源（连上了能补的数据源）要重新问。 */
  const askedWith = new Map<string, string | null>()
  let store: DailyWarehouse = 'unknown'
  let version = 0
  const listeners = new Set<() => void>()
  const changed = () => {
    version++
    for (const listener of listeners) listener()
  }
  const apply = (reply: DailyReply, items: readonly DailyItem[]) => {
    if (!reply) {
      // 服务没回应时留成 failed 并带原因，行上标记、表下汇总和「重试」按钮都在（#2807）
      const reason = t`本机服务没有回应`
      for (const item of items) {
        entries.set(item.instrument, { state: 'failed', reason })
        askedWith.set(item.instrument, item.source)
      }
      return
    }
    store = reply.warehouse
    if (reply.warehouse === 'none') {
      // 没有本地仓库时不返回逐只结果，清掉 checking/preparing 免得一直卡住
      for (const item of items) {
        entries.delete(item.instrument)
        askedWith.delete(item.instrument)
      }
      return
    }
    const seen = new Set<string>()
    for (const status of reply.results) {
      const { instrument, ...entry } = status
      seen.add(instrument)
      entries.set(instrument, entry)
    }
    for (const item of items) {
      if (seen.has(item.instrument)) continue
      const cur = entries.get(item.instrument)
      if (cur?.state === 'checking' || cur?.state === 'preparing') {
        entries.set(item.instrument, { state: 'failed', reason: t`本机服务没有回应` })
      }
    }
  }
  const prepare = async (items: readonly DailyItem[], retry = false) => {
    for (const item of items) {
      attempted.add(item.instrument)
      askedWith.set(item.instrument, item.source)
      entries.set(item.instrument, { ...entries.get(item.instrument), state: 'preparing', since: now() })
    }
    changed()
    for (const part of chunks(items)) apply(await client.prepare(part, retry), part)
    changed()
  }
  const check = async (items: readonly DailyItem[]) => {
    for (const item of items) {
      entries.set(item.instrument, { state: 'checking' })
      askedWith.set(item.instrument, item.source)
    }
    for (const part of chunks(items)) apply(await client.check(part), part)
    changed()
    const missing = items.filter(
      (item) => entries.get(item.instrument)?.state === 'missing' && !attempted.has(item.instrument),
    )
    if (missing.length) await prepare(missing)
  }
  return {
    get: (ref) => entries.get(ref),
    warehouse: () => store,
    ensure(items) {
      const fresh = items.filter(
        (item) =>
          !entries.has(item.instrument) ||
          (askedWith.get(item.instrument) !== item.source && entries.get(item.instrument)?.state !== 'preparing'),
      )
      if (fresh.length) void check(fresh)
    },
    retry(items) {
      const batch = asList(items).filter((item) => entries.get(item.instrument)?.state !== 'preparing')
      if (batch.length) void prepare(batch, true)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
  }
}

/** 整个页面一份。 */
export const dailyTracker = createDailyTracker(createDailyClient())
