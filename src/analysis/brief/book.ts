// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { createStore, type Store } from '@tanstack/react-store'
import { isTradingDay } from '@katanaview/market/rules'
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { log } from '../../logging/log'
import type { Problem } from '../../i18n/problem'
import { parseBrief, placeholdersOf, type BriefDoc, type BriefModule, type Compare } from './doc'
import { JUDGEABLE, judgeCheck, settledAt, type CheckResult } from './judge'
import { archiveKey, citedColumns, citeDrift, type CiteDrift } from './library'
import { normalizeFocus, stockGaps, stockName, type StockPart } from './stock'
import {
  pickCites,
  resolveBrief,
  type ResolvedBrief,
  sentenceProblems,
  sentenceId,
  type BriefLookup,
  type FrozenCite,
  type HiddenSentence,
  type StoredCheck,
  type StoredSection,
} from './resolve'

// 稿件库（规格 #1802）：三个模块各交易日的稿（各个版本）与明日验证的条件、判定结果。
// 只经这里改：收稿（人在对话里点「放进看板」的 Agent 代码块）、接受、改、退回、手写明日验证、判定；每一下记一条日志（谁、什么时候、哪一篇），给 #267 的采纳统计留底。
// 存放（已定第 4 条）：浏览器 IndexedDB（idb-port.ts），测试与没给存储时只在内存里。草稿不生效：看板只把「已接受」当这一天的稿。
// 「已请 Agent 写」只在内存里（刷新就没了：回复来了，人照样在对话里点「放进看板」）。
// 明日验证的条件有两个来源（用户 2026-11-12 定第 5 条）：Agent 交的（草稿，人逐条接受）与人手写的（写下即生效）；
// 两种同样过「事后」判定、同样计战绩，战绩按来源分开写。

export type EntryState = 'draft' | 'accepted' | 'superseded' | 'rejected'

/** 一篇稿的一个版本。明日验证的条件另存（CheckEntry），这里记那一次收稿没收的条件（hidden）。 */
export type BriefEntry = {
  id: string
  module: BriefModule
  tradeDate: string
  /** 从哪来：对话回复（Agent 键 + 回复编号 + 第几个代码块），或人点「改」复制的（revise:…）。同一个来源只收一次。 */
  origin: string
  agent: string
  receivedAt: number
  state: EntryState
  acceptedAt: number | null
  closedAt: number | null
  /** 退回的理由。 */
  reason: string | null
  /** 接受时是这一天这一模块的第几版。 */
  version: number | null
  sections: StoredSection[]
  hidden: HiddenSentence[]
  cites: Record<string, FrozenCite>
  /** 个股分析稿（#2770）说的是哪只票；别的模块没有。 */
  symbol?: string
  /** 这只票的名字（请求时界面给的，没有就从冻结的引用里找）。 */
  symbolName?: string
  /** 人写的「特别关注的方向」（R03）：随稿存档、显示。 */
  focus?: string
  /** 个股分析稿收稿时每节缺的数据集（那一节能引的一个都没有连接提供）。 */
  gaps?: Partial<Record<StockPart, string[]>>
}

export type CheckState = 'draft' | 'accepted' | 'rejected'

export type CheckEntry = {
  id: string
  /** 哪一次收稿（BriefEntry 的 id）；手写的没有。 */
  entry: string | null
  /** Agent 交的还是人手写的。 */
  source: 'agent' | 'manual'
  /** Agent 的名字；手写的是空串。 */
  agent: string
  /** 写条件的那一天；target 是它的下一个交易日，那天收盘后判。 */
  writtenOn: string
  target: string
  receivedAt: number
  /**
   * 收进库的次序（库里已有几条起算，同一份稿里照稿里的次序往后排）：同一时刻收的、写的条件按它排
   * （时钟分辨率不够或测试里钉住时钟时，receivedAt 会一样）。
   */
  order: number
  state: CheckState
  acceptedAt: number | null
  rejectedAt: number | null
  /** 人改过阈值。 */
  edited: boolean
  check: StoredCheck
  cites: Record<string, FrozenCite>
  result: CheckResult | null
}

export type BriefData = { entries: BriefEntry[]; checks: CheckEntry[] }

/** 条件的显示次序：先收的在前，同一时刻的照收进库的次序（存储里是按 id 存的，改一条也会挪到数组末尾）。 */
export const byOrder = (a: CheckEntry, b: CheckEntry): number => a.receivedAt - b.receivedAt || a.order - b.order

/** 存储：整条记录写进去（同 id 覆盖）。 */
export type BriefPort = {
  load(): Promise<BriefData>
  putEntry(entry: BriefEntry): Promise<void>
  putCheck(check: CheckEntry): Promise<void>
  /** 删一份稿（报告库里人点「删除」，#2770）。 */
  deleteEntry(id: string): Promise<void>
}

export const memoryBriefPort = (): BriefPort => {
  const entries = new Map<string, BriefEntry>()
  const checks = new Map<string, CheckEntry>()
  return {
    load: () => Promise.resolve({ entries: [...entries.values()], checks: [...checks.values()] }),
    putEntry: (entry) => {
      entries.set(entry.id, structuredClone(entry))
      return Promise.resolve()
    },
    putCheck: (check) => {
      checks.set(check.id, structuredClone(check))
      return Promise.resolve()
    },
    deleteEntry: (id) => {
      entries.delete(id)
      return Promise.resolve()
    },
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

const waitKey = (module: BriefModule, date: string, symbol?: string) =>
  archiveKey({ module, tradeDate: date, symbol: symbol ?? null })

export type BriefState = BriefData & {
  ready: boolean
  /** 「已请 Agent 写」：模块:交易日 → 发出的时刻。 */
  waiting: Record<string, number>
  /** 判不了、下次再试的原因：条件 id → 原因（只在内存里）。 */
  pending: Record<string, Problem>
  /** 「让 Agent 写」时人写的关注方向与品种名：归档键 → 那一次的（只在内存里，收稿时随稿存下，#2770）。 */
  asked: Record<string, { focus: string | null; name: string | null }>
  /** 刚删掉、还能撤销的稿（只在内存里）。 */
  removed: BriefEntry[]
}

export type BriefAction =
  | { type: 'accept'; entry: string }
  | { type: 'reject'; entry: string; reason?: string }
  | { type: 'editSentence'; entry: string; sentence: string; text: string }
  | { type: 'removeSentence'; entry: string; sentence: string }
  /** 已接受的稿复制成新草稿再改。 */
  | { type: 'revise'; entry: string }
  | { type: 'acceptChecks'; ids: string[] }
  | { type: 'rejectChecks'; ids: string[] }
  | { type: 'setThreshold'; id: string; value: number }
  /**
   * 人手写一条明日验证（写下即生效）。字段跟 Agent 交的结构化条件一样：数据集、行（键，那天只有一行时不写）、列、比较、阈值、
   * 目标交易日；text 是界面拼好的那句话，阈值的位置写 {n}。
   */
  | {
      type: 'writeCheck'
      writtenOn: string
      target: string
      dataset: string
      key: string | null
      column: string
      op: Compare
      value: number
      text: string
    }
  | { type: 'wait'; module: BriefModule; date: string; symbol?: string }
  | { type: 'unwait'; module: BriefModule; date: string; symbol?: string }
  /** 记下这一次请求的关注方向（与品种名）：收稿时随稿存下。Agent 回写的 focus 只在没有记下的时候用（刷新后）。 */
  | { type: 'ask'; module: BriefModule; date: string; symbol?: string; focus: string | null; name?: string | null }
  /** 删一份稿（可撤销：restore 放回去）。 */
  | { type: 'remove'; entry: string }
  | { type: 'restore'; entry: string }

export type BriefResult = { ok: true; id?: string } | { ok: false; problems: Problem[] }

export type ReceiveResult =
  | { ok: true; duplicate: boolean; module: BriefModule; tradeDate: string; shown: number; hidden: number }
  | { ok: false; problems: Problem[] }

export type BriefBook = {
  store: Store<BriefState>
  ready: Promise<void>
  /** 收一份稿：origin 是来源（同一个只收一次），agent 是 Agent 的名字，source 是代码块里的原文。 */
  receive(input: { origin: string; agent: string; source: string }): Promise<ReceiveResult>
  act(action: BriefAction): BriefResult
  /** 认稿并按引用取数，但不收进稿件库：收件箱里的报告先给人看，点「放进看板」才收（#2165）。 */
  preview(
    source: string,
  ): Promise<{ ok: true; doc: BriefDoc; resolved: ResolvedBrief } | { ok: false; problems: Problem[] }>
  /** 现在有连接提供的那个数据集的描述（手写条件的表单按它列可选的列）；没有连接提供时是 null。 */
  specOf(dataset: string): DatasetSpec | null
  /** 判到点了的条件（目标日 15:05 以后、接受了、还没判的）。 */
  judge(): Promise<void>
  /** 按一份稿冻结的引用重取一次，逐处跟写稿时比（「数据已更新」，#2770）。引用名 → 比的结果。 */
  drift(entry: string): Promise<Record<string, CiteDrift>>
}

const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

export function createBriefBook({
  port = memoryBriefPort(),
  lookup,
  now = Date.now,
}: {
  port?: BriefPort
  /** 按数据集编号找现在提供它的连接（控制器按个人偏好里的连接与数据集来源给）。 */
  lookup: BriefLookup
  now?: () => number
}): BriefBook {
  const store = createStore<BriefState>({
    entries: [],
    checks: [],
    ready: false,
    waiting: {},
    pending: {},
    asked: {},
    removed: [],
  })
  const save = (task: Promise<void>) =>
    task.catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      log.warn('agent.briefs', t`稿件没存上：${reason}`)
    })
  const putEntry = (entry: BriefEntry) => {
    store.setState((state) => ({
      ...state,
      entries: [...state.entries.filter((item) => item.id !== entry.id), entry],
    }))
    void save(port.putEntry(entry))
  }
  const putCheck = (check: CheckEntry) => {
    store.setState((state) => ({ ...state, checks: [...state.checks.filter((item) => item.id !== check.id), check] }))
    void save(port.putCheck(check))
  }
  const ready = port.load().then(
    (data) => store.setState((state) => ({ ...state, ...data, ready: true })),
    (error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      log.warn('agent.briefs', t`稿件读不出来，这次只在内存里：${reason}`)
      store.setState((state) => ({ ...state, ready: true }))
    },
  )
  const entryOf = (id: string) => store.state.entries.find((entry) => entry.id === id)
  const fail = (problem: Problem): BriefResult => ({ ok: false, problems: [problem] })

  async function receive({ origin, agent, source }: { origin: string; agent: string; source: string }) {
    await ready
    const parsed = parseBrief(source)
    if (!parsed.ok) {
      log.warn('agent.briefs', t`Agent ${agent} 交的稿认不出`)
      return parsed
    }
    // 个股分析稿的节名存 part（界面按它写节名，模型写的 title 不显示）。
    const doc =
      parsed.doc.module === 'stock'
        ? {
            ...parsed.doc,
            sections: parsed.doc.sections.map((section) => ({ ...section, title: section.part ?? section.title })),
          }
        : parsed.doc
    const existing = store.state.entries.find((entry) => entry.origin === origin)
    if (existing)
      return { ok: true as const, duplicate: true, module: doc.module, tradeDate: doc.tradeDate, shown: 0, hidden: 0 }
    const resolved = await resolveBrief(doc, lookup)
    // 取数是异步的：等的时候同一份回复可能又交了一次（对话面板重画），再查一遍。
    if (store.state.entries.some((entry) => entry.origin === origin))
      return { ok: true as const, duplicate: true, module: doc.module, tradeDate: doc.tradeDate, shown: 0, hidden: 0 }
    const at = now()
    const key = archiveKey(doc)
    // 同一归档键（模块、交易日，个股再加品种）还没处理的草稿被新的这份替下（它带的还没接受的条件一起作废）。
    for (const old of store.state.entries)
      if (archiveKey(old) === key && old.state === 'draft') {
        putEntry({ ...old, state: 'superseded', closedAt: at })
        for (const check of store.state.checks)
          if (check.entry === old.id && check.state === 'draft')
            putCheck({ ...check, state: 'rejected', rejectedAt: at })
      }
    const entry: BriefEntry = {
      id: newId('b'),
      module: doc.module,
      tradeDate: doc.tradeDate,
      origin,
      agent,
      receivedAt: at,
      state: 'draft',
      acceptedAt: null,
      closedAt: null,
      reason: null,
      version: null,
      sections: resolved.sections,
      hidden: resolved.hidden,
      cites: resolved.cites,
    }
    // 关注方向：界面发请求时记下的优先（人写的原话）；刷新过、没记着的，用 Agent 照抄回来的。
    const asked = store.state.asked[key]
    const focus = asked ? asked.focus : normalizeFocus(doc.focus)
    if (focus) entry.focus = focus
    if (doc.module === 'stock' && doc.symbol) {
      const name = asked?.name ?? stockName(doc.symbol, resolved.cites)
      entry.symbol = doc.symbol
      entry.gaps = stockGaps((dataset) => lookup(dataset) !== null)
      if (name) entry.symbolName = name
    }
    putEntry(entry)
    const base = store.state.checks.length
    for (const [index, check] of resolved.checks.entries())
      putCheck({
        id: newId('c'),
        entry: entry.id,
        source: 'agent',
        agent,
        writtenOn: doc.tradeDate,
        target: resolved.target!,
        receivedAt: at,
        order: base + index,
        state: 'draft',
        acceptedAt: null,
        rejectedAt: null,
        edited: false,
        check,
        cites: pickCites(resolved.cites, [...check.cites, ...(check.thresholdFrom ? [check.thresholdFrom] : [])]),
        result: null,
      })
    store.setState((state) => {
      const waiting = { ...state.waiting }
      const asked = { ...state.asked }
      delete waiting[key]
      delete asked[key]
      return { ...state, waiting, asked }
    })
    const shown = resolved.sections.reduce((sum, section) => sum + section.sentences.length, 0) + resolved.checks.length
    log.info(
      'agent.briefs',
      t`收到 Agent ${agent} 的稿（${doc.tradeDate}）：显示 ${shown} 句，${resolved.hidden.length} 句没显示`,
    )
    return {
      ok: true as const,
      duplicate: false,
      module: doc.module,
      tradeDate: doc.tradeDate,
      shown,
      hidden: resolved.hidden.length,
    }
  }

  function act(action: BriefAction): BriefResult {
    const at = now()
    switch (action.type) {
      case 'accept': {
        const entry = entryOf(action.entry)
        if (!entry || entry.state !== 'draft') return fail(msg`这份草稿已经处理过了`)
        let versions = 0
        for (const old of store.state.entries) {
          if (archiveKey(old) !== archiveKey(entry) || old.version === null) continue
          versions = Math.max(versions, old.version)
          if (old.state === 'accepted') putEntry({ ...old, state: 'superseded', closedAt: at })
        }
        putEntry({ ...entry, state: 'accepted', acceptedAt: at, version: versions + 1 })
        log.info('agent.briefs', t`接受了 Agent ${entry.agent} 的稿（${entry.tradeDate}，第 ${versions + 1} 版）`)
        return { ok: true, id: entry.id }
      }
      case 'reject': {
        const entry = entryOf(action.entry)
        if (!entry || entry.state !== 'draft') return fail(msg`这份草稿已经处理过了`)
        const reason = action.reason?.trim() || null
        putEntry({ ...entry, state: 'rejected', closedAt: at, reason })
        for (const check of store.state.checks)
          if (check.entry === entry.id && check.state === 'draft')
            putCheck({ ...check, state: 'rejected', rejectedAt: at })
        log.info('agent.briefs', t`退回了 Agent ${entry.agent} 的稿（${entry.tradeDate}）`)
        return { ok: true, id: entry.id }
      }
      case 'editSentence':
      case 'removeSentence': {
        const entry = entryOf(action.entry)
        if (!entry || entry.state !== 'draft') return fail(msg`只能改草稿`)
        const sentence = entry.sections
          .flatMap((section) => section.sentences)
          .find((item) => item.id === action.sentence)
        if (!sentence) return fail(msg`这一句已经不在了`)
        if (action.type === 'editSentence') {
          const problems = sentenceProblems(action.text, sentence.slots, sentence.cites, entry.cites)
          if (problems.length > 0) return { ok: false, problems }
        }
        const sections = entry.sections
          .map((section) => ({
            ...section,
            sentences: section.sentences.flatMap((item) =>
              item.id !== action.sentence
                ? [item]
                : action.type === 'removeSentence'
                  ? []
                  : [{ ...item, text: action.text, edited: true as const }],
            ),
          }))
          .filter((section) => section.sentences.length > 0)
        putEntry({ ...entry, sections })
        return { ok: true, id: entry.id }
      }
      case 'revise': {
        const entry = entryOf(action.entry)
        if (!entry || entry.state !== 'accepted') return fail(msg`只有已接受的稿能改`)
        for (const old of store.state.entries)
          if (archiveKey(old) === archiveKey(entry) && old.state === 'draft')
            putEntry({ ...old, state: 'superseded', closedAt: at })
        const copy: BriefEntry = {
          ...structuredClone(entry),
          id: newId('b'),
          origin: `revise:${entry.id}:${at}`,
          receivedAt: at,
          state: 'draft',
          acceptedAt: null,
          closedAt: null,
          version: null,
          hidden: [],
          sections: entry.sections.map((section) => ({
            ...section,
            sentences: section.sentences.map((sentence) => ({ ...sentence, id: sentenceId() })),
          })),
        }
        putEntry(copy)
        return { ok: true, id: copy.id }
      }
      case 'acceptChecks':
      case 'rejectChecks': {
        const accept = action.type === 'acceptChecks'
        let changed = 0
        for (const check of store.state.checks) {
          if (!action.ids.includes(check.id) || check.state !== 'draft') continue
          putCheck(
            accept ? { ...check, state: 'accepted', acceptedAt: at } : { ...check, state: 'rejected', rejectedAt: at },
          )
          changed++
        }
        if (changed === 0) return fail(msg`这些条件已经处理过了`)
        log.info('agent.briefs', accept ? t`接受了 ${changed} 条明日验证` : t`退回了 ${changed} 条明日验证`)
        return { ok: true }
      }
      case 'setThreshold': {
        const check = store.state.checks.find((item) => item.id === action.id)
        if (!check || check.state !== 'draft') return fail(msg`只能改还没接受的条件`)
        if (!Number.isFinite(action.value)) return fail(msg`阈值要是一个数`)
        if (check.check.op === null) return fail(msg`这一条看的是在不在，没有阈值`)
        putCheck({ ...check, edited: true, check: { ...check.check, threshold: action.value, thresholdFrom: null } })
        return { ok: true, id: check.id }
      }
      case 'writeCheck':
        return writeCheck(action, at)
      case 'ask': {
        const key = waitKey(action.module, action.date, action.symbol)
        store.setState((state) => ({
          ...state,
          asked: { ...state.asked, [key]: { focus: action.focus, name: action.name ?? null } },
        }))
        return { ok: true }
      }
      case 'remove': {
        const entry = entryOf(action.entry)
        if (!entry) return fail(msg`这份稿已经不在了`)
        store.setState((state) => ({
          ...state,
          entries: state.entries.filter((item) => item.id !== entry.id),
          removed: [...state.removed.filter((item) => item.id !== entry.id), entry],
        }))
        void save(port.deleteEntry(entry.id))
        log.info('agent.briefs', t`删了一份稿（${entry.tradeDate}）`)
        return { ok: true, id: entry.id }
      }
      case 'restore': {
        const entry = store.state.removed.find((item) => item.id === action.entry)
        if (!entry) return fail(msg`这份稿撤销不了了`)
        store.setState((state) => ({ ...state, removed: state.removed.filter((item) => item.id !== entry.id) }))
        // 删掉以后同一归档键下可能又收了稿、接受了新的一版：原样放回会有两份同时生效（或两份草稿）。
        // 同一状态已经有人占着时，放回来的这份记成「被替下」，跟收稿替下旧草稿、接受替下旧版同一个规矩。
        const taken = store.state.entries.some(
          (other) =>
            other.id !== entry.id &&
            archiveKey(other) === archiveKey(entry) &&
            (entry.state === 'draft' || entry.state === 'accepted') &&
            other.state === entry.state,
        )
        putEntry(taken ? { ...entry, state: 'superseded', closedAt: at } : entry)
        return { ok: true, id: entry.id }
      }
      case 'wait':
      case 'unwait': {
        const key = waitKey(action.module, action.date, action.symbol)
        store.setState((state) => {
          const waiting = { ...state.waiting }
          if (action.type === 'wait') waiting[key] = at
          else delete waiting[key]
          return { ...state, waiting }
        })
        return { ok: true }
      }
    }
  }

  function writeCheck(action: Extract<BriefAction, { type: 'writeCheck' }>, at: number): BriefResult {
    const { dataset, target, writtenOn } = action
    const column = action.column
    const problems: Problem[] = []
    const provider = lookup(dataset)
    const field = provider?.spec.fields.find((item) => item.name === column)
    if (!JUDGEABLE.has(dataset))
      problems.push(msg`数据集 ${dataset} 不能事后核：它没有按交易日存档，第二天取不回那天的数`)
    else if (!provider) problems.push(msg`没有连接提供数据集 ${dataset}`)
    else if (!field) problems.push(msg`数据集 ${dataset} 没有字段 ${column}`)
    else if (field.type !== 'number') problems.push(msg`那一列不是数，比不了`)
    if (!DATE.test(target) || !isTradingDay(target, 'cn')) problems.push(msg`${target} 不是交易日`)
    else if (target <= writtenOn) problems.push(msg`目标交易日要在 ${writtenOn} 之后`)
    if (!Number.isFinite(action.value)) problems.push(msg`阈值要是一个数`)
    const placeholders = placeholdersOf(action.text)
    if (placeholders.length !== 1 || placeholders[0] !== 'n') problems.push(msg`条件那句话里要有、且只有阈值一个位置`)
    if (problems.length > 0 || !field) return { ok: false, problems }
    const key = action.key?.trim()
    const check: CheckEntry = {
      id: newId('c'),
      entry: null,
      source: 'manual',
      agent: '',
      writtenOn,
      target,
      receivedAt: at,
      order: store.state.checks.length,
      state: 'accepted',
      acceptedAt: at,
      rejectedAt: null,
      edited: false,
      check: {
        text: action.text,
        slots: { n: { threshold: true } },
        cites: [],
        subject: { dataset, column, ...(key ? { key } : {}) },
        op: action.op,
        threshold: action.value,
        thresholdFrom: null,
        percent: field.unit === '%',
      },
      cites: {},
      result: null,
    }
    putCheck(check)
    log.info('agent.briefs', t`手写了一条明日验证（判 ${target}）`)
    return { ok: true, id: check.id }
  }

  let judging: Promise<void> | null = null
  async function judgeDue() {
    await ready
    const at = now()
    const due = store.state.checks.filter(
      (check) => check.state === 'accepted' && check.result === null && at >= settledAt(check.target),
    )
    const pending: Record<string, Problem> = {}
    for (const check of due) {
      const provider = lookup(check.check.subject.dataset)
      if (!provider) {
        pending[check.id] = msg`没有连接提供数据集 ${check.check.subject.dataset}，连上后再判`
        continue
      }
      try {
        const table = await provider.query({ date: check.target }, new AbortController().signal)
        const result = judgeCheck(check.check, check.target, table, provider.spec, now())
        putCheck({ ...check, result })
      } catch (error) {
        if (error instanceof WireError && error.reason?.code === 'non_trading_day')
          putCheck({
            ...check,
            result: { verdict: 'void', actual: null, at: now(), reason: msg`那天不是交易日`, cite: null },
          })
        else {
          const reason = error instanceof Error ? error.message : String(error)
          pending[check.id] = msg`取数失败，下次再判：${reason}`
        }
      }
    }
    store.setState((state) => ({ ...state, pending }))
  }

  return {
    store,
    ready,
    receive,
    act,
    specOf: (dataset) => lookup(dataset)?.spec ?? null,
    drift: async (id) => {
      const entry = entryOf(id)
      if (!entry) return {}
      const tables = new Map<string, Promise<DatasetTable>>()
      const used = citedColumns(entry)
      const pairs = await Promise.all(
        Object.entries(entry.cites).map(async ([name, cite]): Promise<[string, CiteDrift]> => {
          const provider = lookup(cite.dataset)
          if (!provider) return [name, { state: 'unknown' }]
          const id = `${cite.dataset}:${JSON.stringify(cite.params)}`
          let pending = tables.get(id)
          if (!pending) {
            pending = provider.query(cite.params, new AbortController().signal)
            tables.set(id, pending)
          }
          try {
            return [name, citeDrift(cite, await pending, provider.spec, used[name])]
          } catch {
            return [name, { state: 'unknown' }]
          }
        }),
      )
      return Object.fromEntries(pairs)
    },
    preview: async (source) => {
      const parsed = parseBrief(source)
      if (!parsed.ok) return parsed
      return { ok: true, doc: parsed.doc, resolved: await resolveBrief(parsed.doc, lookup) }
    },
    // 同一时间只判一轮：格子重画、定时器同时到时不重复取数。
    judge: () => {
      judging ??= judgeDue().finally(() => {
        judging = null
      })
      return judging
    },
  }
}
