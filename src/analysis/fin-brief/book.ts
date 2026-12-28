// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { createStore, type Store } from '@tanstack/react-store'
import { log } from '../../logging/log'
import type { Problem } from '../../i18n/problem'
import type { BriefLookup } from '../brief/resolve'
import { parseFinBrief } from './doc'
import { fetchAndResolve, type FinResolved } from './resolve'

// AI 财务分析的稿件库（#3009，TSP C06）：一只票各报告期的分析稿，照早报稿件库（brief/book.ts）的规矩：
// - Agent 交的稿先是草稿，人接受了才算数（产品底线「Agent 输出是带来源的建议」，决策记录 0018 的同一道人工确认）；可以退回并写理由。
// - 按（代码，最新报告期）归档：同一档里新收的草稿替下旧草稿，接受了的替下旧的已接受（旧的留着，标「已被替换」，可以拿来对比）。
//   TSP 是按时间留最近 20 条（frontend/src/lib/aiReportStore.ts 的 MAX_REPORTS，2fcd397）；我们不按条数丢，一只票一个报告期一档。
// - 存进浏览器 IndexedDB（同早报的库，idb-port.ts），测试与没给存储时只在内存里。
// - 「已请 Agent 写」只在内存里：登记这只票的简称（判 ST），回复来了按它收；刷新就没了，回复照样能在对话里点「收进财务分析」。

export type FinEntryState = 'draft' | 'accepted' | 'superseded' | 'rejected'

export type FinEntry = FinResolved & {
  id: string
  /** 归档的键：代码|最新报告期（平台取数时看到的）。 */
  key: string
  /** 从哪来：Agent 键 + 回复编号 + 第几个代码块；同一个来源只收一次。 */
  origin: string
  agent: string
  receivedAt: number
  state: FinEntryState
  acceptedAt: number | null
  closedAt: number | null
  /** 退回的理由。 */
  reason: string | null
}

export type FinPort = {
  load(): Promise<FinEntry[]>
  put(entry: FinEntry): Promise<void>
}

export const memoryFinPort = (): FinPort => {
  const entries = new Map<string, FinEntry>()
  return {
    load: () => Promise.resolve([...entries.values()]),
    put: (entry) => {
      entries.set(entry.id, structuredClone(entry))
      return Promise.resolve()
    },
  }
}

/** 归档的键。 */
export const finKey = (symbol: string, latestPeriod: string | null): string => `${symbol}|${latestPeriod ?? '-'}`

export type FinState = {
  entries: FinEntry[]
  ready: boolean
  /** 「已请 Agent 写」：代码 → 发出的时刻与简称。 */
  waiting: Record<string, { at: number; name: string | null }>
  /** 「AI 财务分析」那一块开着的品种（只在内存里）：面板换页签再回来还开着；请 Agent 写时自动打开。 */
  open: Record<string, true>
}

export type FinAction =
  | { type: 'accept'; entry: string }
  | { type: 'reject'; entry: string; reason?: string }
  | { type: 'wait'; symbol: string; name: string | null }
  | { type: 'unwait'; symbol: string }
  | { type: 'open'; symbol: string; open: boolean }

export type FinActResult = { ok: true; id?: string } | { ok: false; problems: Problem[] }

export type FinReceived =
  | { ok: true; duplicate: boolean; id: string | null; symbol: string; shown: number; gaps: number; hidden: number }
  | { ok: false; problems: Problem[] }

export type FinBook = {
  store: Store<FinState>
  ready: Promise<void>
  /** 收一份稿：origin 是来源（同一个只收一次）。 */
  receive(input: { origin: string; agent: string; source: string }): Promise<FinReceived>
  act(action: FinAction): FinActResult
}

/** 这只票的稿，新的在前（按最新报告期、再按收到的时刻）。 */
export const entriesOf = (state: Pick<FinState, 'entries'>, symbol: string): FinEntry[] =>
  state.entries
    .filter((entry) => entry.symbol === symbol)
    .sort((a, b) =>
      (a.latestPeriod ?? '') === (b.latestPeriod ?? '')
        ? b.receivedAt - a.receivedAt
        : (a.latestPeriod ?? '') < (b.latestPeriod ?? '')
          ? 1
          : -1,
    )

const newId = () => `fa${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

export function createFinBook({
  port = memoryFinPort(),
  lookup,
  now = Date.now,
}: {
  port?: FinPort
  lookup: BriefLookup
  now?: () => number
}): FinBook {
  const store = createStore<FinState>({ entries: [], ready: false, waiting: {}, open: {} })
  const put = (entry: FinEntry) => {
    store.setState((state) => ({ ...state, entries: [...state.entries.filter((item) => item.id !== entry.id), entry] }))
    void port.put(entry).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      log.warn('agent.briefs', t`财务分析稿没存上：${reason}`)
    })
  }
  const ready = port.load().then(
    (entries) => store.setState((state) => ({ ...state, entries, ready: true })),
    (error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      log.warn('agent.briefs', t`财务分析稿读不出来，这次只在内存里：${reason}`)
      store.setState((state) => ({ ...state, ready: true }))
    },
  )
  const entryOf = (id: string) => store.state.entries.find((entry) => entry.id === id)
  const fail = (problem: Problem): FinActResult => ({ ok: false, problems: [problem] })

  async function receive({ origin, agent, source }: { origin: string; agent: string; source: string }) {
    await ready
    const parsed = parseFinBrief(source)
    if (!parsed.ok) {
      log.warn('agent.briefs', t`Agent ${agent} 交的财务分析稿认不出`)
      return parsed
    }
    const { doc } = parsed
    const existing = store.state.entries.find((entry) => entry.origin === origin)
    const duplicate = (id: string | null): FinReceived => ({
      ok: true,
      duplicate: true,
      id,
      symbol: doc.symbol,
      shown: 0,
      gaps: 0,
      hidden: 0,
    })
    if (existing) return duplicate(existing.id)
    const name = store.state.waiting[doc.symbol]?.name ?? null
    const result = await fetchAndResolve(doc, lookup, name)
    if (!result.ok) return result
    // 取数是异步的：等的时候同一份回复可能又交了一次（对话面板重画），再查一遍。
    const again = store.state.entries.find((entry) => entry.origin === origin)
    if (again) return duplicate(again.id)
    const { resolved } = result
    const at = now()
    const key = finKey(resolved.symbol, resolved.latestPeriod)
    for (const old of store.state.entries)
      if (old.key === key && old.state === 'draft') put({ ...old, state: 'superseded', closedAt: at })
    const entry: FinEntry = {
      ...resolved,
      id: newId(),
      key,
      origin,
      agent,
      receivedAt: at,
      state: 'draft',
      acceptedAt: null,
      closedAt: null,
      reason: null,
    }
    put(entry)
    store.setState((state) => {
      const waiting = { ...state.waiting }
      delete waiting[resolved.symbol]
      return { ...state, waiting }
    })
    const shown = Object.values(resolved.blocks).reduce((sum, list) => sum + list.length, 0)
    const symbol = resolved.symbol
    log.info(
      'agent.briefs',
      t`收到 Agent ${agent} 的财务分析稿（${symbol}）：显示 ${shown} 句，${resolved.gaps.length} 句缺数，${resolved.hidden.length} 句没显示`,
    )
    return {
      ok: true as const,
      duplicate: false,
      id: entry.id,
      symbol,
      shown,
      gaps: resolved.gaps.length,
      hidden: resolved.hidden.length,
    }
  }

  function act(action: FinAction): FinActResult {
    const at = now()
    switch (action.type) {
      case 'accept': {
        const entry = entryOf(action.entry)
        if (!entry || entry.state !== 'draft') return fail(msg`这份草稿已经处理过了`)
        for (const old of store.state.entries)
          if (old.key === entry.key && old.state === 'accepted') put({ ...old, state: 'superseded', closedAt: at })
        put({ ...entry, state: 'accepted', acceptedAt: at })
        const symbol = entry.symbol
        log.info('agent.briefs', t`接受了 Agent ${entry.agent} 的财务分析稿（${symbol}）`)
        return { ok: true, id: entry.id }
      }
      case 'reject': {
        const entry = entryOf(action.entry)
        if (!entry || entry.state !== 'draft') return fail(msg`这份草稿已经处理过了`)
        put({ ...entry, state: 'rejected', closedAt: at, reason: action.reason?.trim() || null })
        const symbol = entry.symbol
        log.info('agent.briefs', t`退回了 Agent ${entry.agent} 的财务分析稿（${symbol}）`)
        return { ok: true, id: entry.id }
      }
      case 'wait':
      case 'unwait':
        store.setState((state) => {
          const waiting = { ...state.waiting }
          if (action.type === 'wait') waiting[action.symbol] = { at, name: action.name }
          else delete waiting[action.symbol]
          return {
            ...state,
            waiting,
            open: action.type === 'wait' ? { ...state.open, [action.symbol]: true } : state.open,
          }
        })
        return { ok: true }
      case 'open':
        store.setState((state) => {
          const open = { ...state.open }
          if (action.open) open[action.symbol] = true
          else delete open[action.symbol]
          return { ...state, open }
        })
        return { ok: true }
    }
  }

  return { store, ready, receive, act }
}
