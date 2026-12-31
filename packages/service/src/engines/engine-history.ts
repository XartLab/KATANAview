// SPDX-License-Identifier: AGPL-3.0-only
// 引擎运行记录：引擎只给最新一帧，这里把状态变化记到数据目录的 engine-history/，给运行中心的时间带。规则见 wire/engine-history.ts 与它指的合约。
// 每个服务进程写自己的文件（序号-进程号-随机串.jsonl），两个服务同时开着也不抢同一个文件；读的时候按序号合起来，后写的为准。
// 只听不说：听的时候只动内存，落盘排队异步做；出什么错都只记日志、停一会儿再记，不抛给引擎桥，不影响引擎和下单。

import { appendFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  shownInstanceState,
  engineQuantityUnit,
  type EngineSnapshot,
  type EngineView,
} from '@katanaview/market/wire/engine'
import {
  conditionKey,
  frameForecasts,
  type HistoryForecast,
  isEvidence,
  joins,
  keepFiles,
  type EngineHistory,
  type HistoryCondition,
  type HistoryFrame,
  type HistoryInstance,
  type HistoryLeg,
  type HistorySpan,
} from '@katanaview/market/wire/engine-history'

/** 状态没变时隔多久落一次盘：服务被强行关掉最多少记这么久。 */
const CHECKPOINT_MS = 10_000
/** 权益和盈亏多久记一个数。按 5 个实例估，一天连同上面的约 0.7 MB，30 天约 20 MB，落在 32 MB 以内。 */
const SAMPLE_MS = 60_000
/** 一份写到多大换下一份；删旧的按整份删。 */
const FILE_BYTES = 1024 * 1024
/** 写失败后隔多久再试。 */
const RETRY_MS = 60_000
/** 一次最多给界面多少个权益点。 */
const MAX_POINTS = 1440
/** 一页最多多少字符：全是中文也就 1.5 MB，远小于连接的拥塞线 4 MB（outbound.ts）。 */
const PAGE_CHARS = 512 * 1024
/** 一条报错给界面多少字符：同一毫秒的不能再分页，所以单条也要有上限。 */
const ERROR_CHARS = 500
/** 磁盘卡住时最多攒多少行，超了当写失败。平常一秒一两行。 */
const MAX_PENDING = 5000

type Decision = HistoryInstance['decisions'][number]['decision']

/** 文件里的一行。编号 n 在一次服务运行里不重复，换文件时原样带过去，读的时候认得出是同一段。 */
type Line =
  | { h: 1; run: string; at: number }
  /** 开一段：层 s 服务、e 引擎、i 实例。 */
  | { o: number; l: 's'; a: number; u: number }
  | { o: number; l: 'e'; a: number; u: number; engine: string }
  | { o: number; l: 'i'; a: number; u: number; engine: string; id: string; symbols: string[]; c: HistoryCondition }
  /** 关一段。 */
  | { x: number }
  /** 开着的引擎段、实例段都看到了这一刻；t 同理是服务段。 */
  | { f: number }
  | { t: number }
  | { p: number; engine: string; id: string; legs: HistoryLeg[] }
  | { d: number; engine: string; id: string; decision: Decision }
  | { g: number; engine: string; id: string; forecast: HistoryForecast }
  | { r: number; engine: string; id: string; text: string }
  | {
      q: number
      engine: string
      equity: string | null
      currency: string | null
      pnl: [string, string | null, string | null][]
    }

type Open = { n: number; line: Extract<Line, { o: number }>; source: string; until: number; key: string }

export type EngineHistoryRecorder = {
  read(from: number, to: number): Promise<EngineHistory>
  close(): Promise<void>
}

export function createEngineHistory(options: {
  dir: string
  watch: (push: (view: EngineView) => void) => () => void
  now?: () => number
  log?: ((message: string, error?: unknown) => void) | undefined
  /** 测试里换小。 */
  fileBytes?: number
  pageChars?: number
}): EngineHistoryRecorder {
  const { dir, log } = options
  const now = options.now ?? Date.now
  const fileBytes = options.fileBytes ?? FILE_BYTES
  const tag = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  const run = `${now()}-${tag}`
  let count = 0
  let file: { path: string; bytes: number } | null = null
  let broken: { at: number; message: string } | null = null
  let pruned = 0

  let service: Open | null = null
  let engine: Open | null = null
  const instances = new Map<string, Open>()
  let connection = 0
  let linked = false
  let prior: HistoryFrame | null = null
  /** 已经落盘到哪一刻。 */
  let engineSaved = 0
  /** 眼下（或刚断开）的是哪台、哪个账户；这次还没连上过是 null，照盘上最后那台。 */
  let current: string | null = null
  let serviceSaved = 0
  let sampledAt = 0
  const legsSeen = new Map<string, string>()
  /** 记下的原行：换文件时带着原来的时刻过去。 */
  const forecastSeen = new Map<string, Map<string, number>>()
  const decisionSeen = new Map<string, Extract<Line, { d: number }>>()
  /** 实例 → 品种 → 报错。 */
  const errorsSeen = new Map<string, Map<string, readonly string[]>>()

  /** 还没落盘的行，按先后。 */
  let pending: Line[] = []
  let pumping: Promise<void> | null = null
  const write = (lines: Line[]) => {
    if (lines.length === 0) return
    if (pending.length + lines.length > MAX_PENDING) throw new Error('磁盘太慢，运行记录攒得太多')
    pending.push(...lines)
    pumping ??= pump()
  }
  const drained = async () => {
    while (pumping) await pumping
  }
  /** 一批一批写：同时只有一批在写，先后不乱。 */
  async function pump() {
    while (pending.length > 0) {
      const batch = pending
      pending = []
      // 换文件时把这一批之后还开着的段、各实例最近的决定带过去。
      const spans = [service, engine, ...instances.values()].flatMap((item): Line[] =>
        item ? [{ ...item.line, u: item.until }] : [],
      )
      const carry = [...spans, ...decisionSeen.values()]
      try {
        // 被人删了的当没有。
        if (file && !(await stat(file.path).catch(() => null))) file = null
        if (file) {
          const text = textOf(batch)
          await appendFile(file.path, text)
          file.bytes += Buffer.byteLength(text)
        }
        if (!file) await openFile([...batch, ...carry])
        else if (file.bytes >= fileBytes) await openFile(carry)
        if (broken) log?.('引擎运行记录恢复了')
        broken = null
      } catch (error) {
        fail(error)
      }
    }
    pumping = null
  }
  async function openFile(lines: Line[]) {
    await mkdir(dir, { recursive: true })
    const last = (await listFiles(dir)).at(-1)?.seq ?? 0
    const path = join(dir, `${String(last + 1).padStart(6, '0')}-${tag}.jsonl`)
    const text = textOf([{ h: 1, run, at: now() }, ...lines])
    await appendFile(path, text, { flag: 'ax' })
    file = { path, bytes: Buffer.byteLength(text) }
    // 仓位只在变了时记：新的一份里要有起点。
    legsSeen.clear()
    await prune()
  }
  const prune = async () => {
    pruned = now()
    const files = await listFiles(dir)
    const kept = new Set(keepFiles(files, now()))
    for (const item of files) if (!kept.has(item) && item.path !== file?.path) await rm(item.path, { force: true })
  }

  /** 记录这边出错只停记录：开着的段都不要了，过一会儿当新的一段接着记，中间是「没有记录」。 */
  const fail = (error: unknown) => {
    if (!broken) log?.('引擎运行记录写不进去，先停记录；引擎和下单不受影响', error)
    broken = { at: now(), message: error instanceof Error ? error.message : String(error) }
    pending = []
    file = null
    service = null
    engine = null
    prior = null
    instances.clear()
    forget()
  }
  const guard = (work: () => void) => {
    if (broken && Math.abs(now() - broken.at) < RETRY_MS) return
    try {
      work()
    } catch (error) {
      fail(error)
    }
  }
  const forget = () => {
    legsSeen.clear()
    decisionSeen.clear()
    forecastSeen.clear()
    errorsSeen.clear()
    sampledAt = 0
  }

  const beat = () => {
    const at = now()
    const last = service
    if (last && joins(last, { source: run, at })) {
      last.until = Math.max(last.until, at)
      if (last.until - serviceSaved >= CHECKPOINT_MS) saveService()
      if (Math.abs(at - pruned) >= 3_600_000) prune().catch(fail)
      return
    }
    // 第一次，或者电脑睡过、时钟被拨过：另起一段。
    const lines: Line[] = last ? [{ t: last.until }, { x: last.n }] : []
    count += 1
    const line: Line = { o: count, l: 's', a: at, u: at }
    service = null
    write([...lines, line])
    service = { n: count, line, source: run, until: at, key: '' }
    serviceSaved = at
  }
  const saveService = () => {
    if (!service || service.until === serviceSaved) return
    write([{ t: service.until }])
    serviceSaved = service.until
  }
  const saveEngine = () => {
    if (!engine || engine.until === engineSaved) return
    write([{ f: engine.until }])
    engineSaved = engine.until
  }
  /** 引擎这边断了：开着的段都停在最后一次看到的那一刻。 */
  const closeEngine = () => {
    if (!engine) return
    saveEngine()
    const open = [engine, ...instances.values()]
    engine = null
    instances.clear()
    write(open.map((item) => ({ x: item.n })))
    forget()
  }

  const onFrame = (view: EngineView, snapshot: EngineSnapshot, at: number) => {
    const source = `${run}:${connection}`
    const name = nameOf(view, snapshot)
    const frame: HistoryFrame = { source, beat: snapshot.engine.ts, at }
    const evidence = isEvidence(prior, frame)
    prior = frame
    if (!evidence) return
    if (engine && (!joins(engine, frame) || engine.key !== name)) closeEngine()

    const rows = new Map(
      snapshot.instances.map((row) => [row.id, { row, condition: conditionOf(view, snapshot, row) }]),
    )
    const gone = [...instances].filter(([id]) => !rows.has(id))
    if (gone.length > 0) {
      // 这一帧里没有它了：它停在上一帧，别跟着这一帧延长。
      saveEngine()
      for (const [id] of gone) {
        instances.delete(id)
        // 它再回来时仓位、决定都要重新记一条，不然那一段没有起点。
        legsSeen.delete(id)
        decisionSeen.delete(id)
        forecastSeen.delete(id)
        errorsSeen.delete(id)
      }
      write(gone.map(([, item]) => ({ x: item.n })))
    }
    const edge = engine ? Math.max(engine.until, at) : at
    if (!engine) {
      count += 1
      const line: Line = { o: count, l: 'e', a: at, u: at, engine: name }
      write([line])
      engine = { n: count, line, source, until: at, key: name }
      engineSaved = at
    }
    engine.until = edge
    for (const item of instances.values()) item.until = edge
    const changed = [...rows].filter(([id, { condition }]) => instances.get(id)?.key !== conditionKey(condition))
    if (changed.length > 0) {
      saveEngine()
      for (const [id, { row, condition }] of changed) {
        const old = instances.get(id)
        count += 1
        const line: Line = { o: count, l: 'i', a: edge, u: edge, engine: name, id, symbols: row.symbols, c: condition }
        write([...(old ? [{ x: old.n }] : []), line])
        instances.set(id, { n: count, line, source, until: edge, key: conditionKey(condition) })
      }
    } else if (edge - engineSaved >= CHECKPOINT_MS) saveEngine()
    values(snapshot, name, edge)
  }

  /** 仓位、决定、报错变了才记；权益和盈亏一分钟一个数。 */
  const values = (snapshot: EngineSnapshot, name: string, at: number) => {
    const lines: Line[] = []
    const unit = engineQuantityUnit(snapshot.engine)
    for (const { id } of snapshot.instances) {
      const legs = snapshot.positions
        .filter((row) => row.strategyId === id && Number(row.quantity) !== 0)
        .map(({ instrumentId, positionSide, quantity }): HistoryLeg => ({
          instrumentId,
          side: positionSide,
          quantity,
          unit:
            unit !== 'native'
              ? unit
              : {
                  multiplier:
                    snapshot.instruments.find((spec) => spec.instrumentId === instrumentId)?.multiplier ?? null,
                },
        }))
      const key = JSON.stringify(legs)
      if (legsSeen.get(id) !== key) {
        legsSeen.set(id, key)
        lines.push({ p: at, engine: name, id, legs })
      }
      const rows = snapshot.strategies.filter((row) => row.strategyId === id)
      // 决策日志只记状态变化。验证信号需要逐 K 线，用每个品种和来源第一次收到的方向，回答滚动窗口不能重复写。
      const recent = forecastSeen.get(id) ?? new Map<string, number>()
      for (const strategy of rows)
        for (const forecast of frameForecasts(strategy, at)) {
          const key = forecast.source + '/' + forecast.instrument
          if (forecast.bar <= (recent.get(key) ?? 0)) continue
          recent.set(key, forecast.bar)
          lines.push({ g: forecast.at, engine: name, id, forecast })
        }
      forecastSeen.set(id, recent)
      const decision = rows[0]?.decision
      const seen = decisionSeen.get(id)
      if (decision && (!seen || decisionKey(seen.decision) !== decisionKey(decision))) {
        const line = { d: at, engine: name, id, decision }
        decisionSeen.set(id, line)
        lines.push(line)
      }
      const before = errorsSeen.get(id)
      // 只做一个品种时不按品种分：等信号时和有计划时报的品种可以不一样。
      const errors = new Map(rows.map((row) => [rows.length > 1 ? row.instrumentId : '', row.errors]))
      const fresh = [...errors].flatMap(([symbol, after]) => {
        const old = before?.get(symbol)
        return old ? newErrors(old, after).map((text) => ({ symbol, text })) : []
      })
      for (const text of new Set(fresh.map((item) => item.text))) {
        const symbols = fresh.filter((item) => item.text === text).map((item) => item.symbol)
        const whole = rows.length < 2 || new Set(symbols).size === rows.length
        lines.push({ r: at, engine: name, id, text: whole ? text : `${symbols.join(', ')}: ${text}` })
      }
      errorsSeen.set(id, errors)
    }
    if (Math.abs(at - sampledAt) >= SAMPLE_MS) {
      sampledAt = at
      const gate = snapshot.engine.drawdownGate
      lines.push({
        q: at,
        engine: name,
        equity: gate?.equity ?? null,
        currency: gate?.currency ?? null,
        pnl: snapshot.instances.map((row) => [row.id, row.unrealized ?? null, row.pnlToday]),
      })
    }
    write(lines)
  }

  const stopWatching = options.watch((view) => {
    // 头一帧不算状态的依据、停记录时也不记，但眼下是哪台、哪个账户已经知道了：别把上一台的记录当成它的。
    if (view.link === 'connected' && view.snapshot) current = nameOf(view, view.snapshot)
    guard(() => {
      const connected = view.link === 'connected'
      if (connected && !linked) connection += 1
      linked = connected
      if (!connected) {
        prior = null
        closeEngine()
      } else if (view.snapshot && view.receivedAt !== null) onFrame(view, view.snapshot, view.receivedAt)
    })
  })
  guard(beat)
  const timer = setInterval(() => guard(beat), 1000)
  timer.unref?.()

  const cache = new Map<string, { size: number; parsed: Parsed }>()
  const flush = () =>
    guard(() => {
      saveService()
      saveEngine()
    })

  return {
    async read(from, to) {
      flush()
      await drained()
      const files = (await listFiles(dir)).filter((item) => item.lastAt >= from)
      for (const path of cache.keys()) if (!files.some((item) => item.path === path)) cache.delete(path)
      const parsed: Parsed[] = []
      for (const { path, bytes } of files) {
        let entry = cache.get(path)
        if (entry?.size !== bytes) {
          // 刚好被另一个服务清掉的当作没有。
          const text = await readFile(path, 'utf8').catch(() => '')
          entry = { size: bytes, parsed: parseHistoryFile(text) }
          cache.set(path, entry)
        }
        parsed.push(entry.parsed)
      }
      return {
        ...newestPage(parsed, current, from, to, options.pageChars ?? PAGE_CHARS),
        at: now(),
        broken: broken?.message ?? null,
      }
    },
    async close() {
      stopWatching()
      clearInterval(timer)
      guard(() => {
        if (service) service.until = Math.max(service.until, now())
        saveService()
        saveEngine()
      })
      await drained()
    },
  }
}

/** 一台引擎只有一个账户；换了账户就是另一台，同名实例和权益都不接在一起。 */
function nameOf(view: EngineView, snapshot: EngineSnapshot): string {
  const { node, exec, venue } = snapshot.engine
  const account = snapshot.instances.find((row) => row.account !== '')?.account ?? snapshot.account.accountId
  return JSON.stringify([view.url, node, exec, venue, account])
}

function conditionOf(
  view: EngineView,
  snapshot: EngineSnapshot,
  row: EngineSnapshot['instances'][number],
): HistoryCondition {
  const { account } = row
  if (snapshot.engine.state !== 'running' || snapshot.engine.halted)
    return { state: 'engine_stopped', account, canOpen: false, reason: snapshot.engine.halted }
  // 一个实例可以做几个品种，一个品种一行：有一个被拦就不算能开仓。
  const rows = snapshot.strategies.filter((item) => item.strategyId === row.id)
  const blocked = rows.filter((item) => item.canOpen === false)
  return {
    // 回撤线锁着的记成风控暂停（引擎里实例状态不变）；停了、出错的照实记。
    state: shownInstanceState(row),
    account,
    canOpen: blocked.length > 0 ? false : rows.length > 0 && rows.every((item) => item.canOpen) ? true : null,
    reason: blockedReason(blocked, rows.length),
  }
}

/** 品种写在原话后面：界面按原话的开头归类。全被同一条拦着就不列品种。 */
function blockedReason(blocked: EngineSnapshot['strategies'], total: number): string | null {
  if (blocked.length === 0) return null
  const [first] = blocked
  if (blocked.length === total && blocked.every((item) => item.blockedReason === first.blockedReason))
    return first.blockedReason ?? null
  return blocked.map((item) => `${item.blockedReason ?? ''} (${item.instrumentId})`).join('; ')
}

/** 原因或目标、现有仓位变了，或又下了一次单，才算新的决定；收盘价这类每根都变的不算。 */
const decisionKey = ({ reason, target_qty, position_qty, bar_ts }: Decision): string =>
  JSON.stringify([reason, target_qty, position_qty, /^(ordered|entry_submitted)$/.test(reason) ? bar_ts : null])

/** 引擎只给最近 100 条报错：找出旧的结尾接在哪，后面的是新的。 */
function newErrors(before: readonly string[], after: readonly string[]): string[] {
  for (let keep = Math.min(before.length, after.length); keep > 0; keep -= 1)
    if (before.slice(-keep).every((text, i) => text === after[i])) return after.slice(keep)
  return [...after]
}

const textOf = (lines: readonly Line[]) => `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`

type HistoryFile = { path: string; seq: number; lastAt: number; bytes: number }
/** 按写入先后；删到一半没了的跳过。 */
async function listFiles(dir: string): Promise<HistoryFile[]> {
  const names = await readdir(dir).catch(() => [])
  const files = await Promise.all(
    names.map(async (name) => {
      const match = /^(\d+)-[\w-]+\.jsonl$/.exec(name)
      const path = join(dir, name)
      const info = match && (await stat(path).catch(() => null))
      return info ? [{ path, seq: Number(match[1]), lastAt: info.mtimeMs, bytes: info.size }] : []
    }),
  )
  return files.flat().sort((a, b) => a.seq - b.seq || (a.path < b.path ? -1 : 1))
}

// ---- 读 ----

type ParsedSpan = HistorySpan & { key: string; line: Extract<Line, { o: number }> }
export type Parsed = {
  spans: ParsedSpan[]
  rows: Extract<Line, { p: number } | { d: number } | { g: number } | { r: number } | { q: number }>[]
}

/** 读一份。读不出的一行可能正是「关一段」，所以遇到坏行就把开着的段停在那里，不让后面的延长它。 */
export function parseHistoryFile(text: string): Parsed {
  const out: Parsed = { spans: [], rows: [] }
  const open = new Map<number, ParsedSpan>()
  let run = ''
  for (const raw of text.split('\n')) {
    if (raw === '') continue
    let line: Line
    try {
      line = JSON.parse(raw) as Line
    } catch {
      open.clear()
      continue
    }
    if (typeof line !== 'object' || line === null) open.clear()
    else if ('h' in line) run = line.run
    else if ('o' in line) {
      const span = { key: `${run}:${line.o}`, line, since: line.a, until: line.u }
      open.set(line.o, span)
      out.spans.push(span)
    } else if ('x' in line) open.delete(line.x)
    else if ('f' in line || 't' in line) {
      const at = 'f' in line ? line.f : line.t
      for (const span of open.values()) if ((span.line.l === 's') === 't' in line) span.until = Math.max(span.until, at)
    } else out.rows.push(line)
  }
  return out
}

type Page = Omit<EngineHistory, 'at' | 'broken'>

/** [from, to] 里装得下的最新一段；没装下时返回的 from 靠后，界面拿它接着问更早的。 */
function newestPage(files: readonly Parsed[], current: string | null, from: number, to: number, room: number): Page {
  // 窗口短就全给：重新连上后的头一个数离断开前的不到一分钟，抽掉它那一段就没有数了。
  const step = (to - from) / MAX_POINTS
  const full = assemble(files, current, from, to, step)
  const items: { at: number; size: number }[] = []
  const add = (rows: readonly ({ until: number } | { at: number })[]) => {
    for (const row of rows) {
      const at = Math.min(to, Math.max(from, 'until' in row ? row.until : row.at))
      items.push({ at, size: JSON.stringify(row).length })
    }
  }
  add(full.service)
  add(full.engine)
  add(full.equity)
  for (const row of full.instances)
    for (const rows of [row.spans, row.positions, row.decisions, row.forecasts ?? [], row.pnl, row.errors]) add(rows)
  items.sort((a, b) => b.at - a.at)
  let used = 0
  for (const { at, size } of items) {
    used += size
    // 同一毫秒的不拆开：最新的那一毫秒总要给，不然界面问不下去。
    if (used > room && at < items[0].at) return assemble(files, current, at + 1, to, step)
  }
  return full
}

function assemble(files: readonly Parsed[], current: string | null, from: number, to: number, step: number): Page {
  // 换文件时带过去的段两份里都有：留后一份的（更长），位置也按后一份。
  const spans = new Map<string, ParsedSpan>()
  for (const { spans: list } of files)
    for (const span of list) {
      spans.delete(span.key)
      spans.set(span.key, span)
    }
  const ordered = [...spans.values()]
  const inRange = ordered.filter((span) => span.since <= to && span.until >= from)
  // 换过引擎（回放换成模拟、换了节点或账户）的旧实例跟眼下的同名也不是一回事，只给最近那台的。
  const last = ordered.findLast((span) => span.line.l === 'e')?.line
  const engine = current ?? (last?.l === 'e' ? last.engine : null)

  const layer = (l: 's' | 'e') =>
    inRange
      .filter(({ line }) => line.l === l && (line.l !== 'e' || line.engine === engine))
      .map(({ since, until }) => ({ since, until }))

  const instances = new Map<string, HistoryInstance>()
  const of = (id: string) => {
    let row = instances.get(id)
    if (!row) {
      row = { id, symbols: [], spans: [], positions: [], decisions: [], pnl: [], errors: [] }
      instances.set(id, row)
    }
    return row
  }
  for (const { line, since, until } of inRange)
    if (line.l === 'i' && line.engine === engine) {
      const row = of(line.id)
      row.symbols = line.symbols
      row.spans.push({ since, until, ...line.c })
    }
  const equity: EngineHistory['equity'] = []
  let sampled = -Infinity
  const rows = files.flatMap((item) => item.rows).filter((row) => row.engine === engine)
  const timeOf = (row: Parsed['rows'][number]) =>
    'p' in row ? row.p : 'd' in row ? row.d : 'g' in row ? row.g : 'r' in row ? row.r : row.q
  rows.sort((a, b) => timeOf(a) - timeOf(b))
  for (const row of rows) {
    const at = timeOf(row)
    if (at > to) break
    if ('q' in row) {
      if (at < from || (step > SAMPLE_MS && at - sampled < step * 0.9)) continue
      sampled = at
      equity.push({ at, equity: row.equity, currency: row.currency })
      for (const [id, unrealized, today] of row.pnl) instances.get(id)?.pnl.push({ at, unrealized, today })
      continue
    }
    const target = instances.get(row.id)
    if (!target) continue
    if ('p' in row) keepFrom(target.positions, { at, legs: row.legs }, from)
    else if ('d' in row) {
      // 换文件时带过去的那条两份里都有。
      const last = target.decisions.at(-1)
      if (last?.at !== at || decisionKey(last.decision) !== decisionKey(row.decision))
        keepFrom(target.decisions, { at, decision: row.decision }, from)
    } else if ('g' in row) {
      if (at >= from) (target.forecasts ??= []).push(row.forecast)
    } else if (at >= from) target.errors.push({ at, text: clipped(row.text) })
  }
  return { from, source: engine, service: layer('s'), engine: layer('e'), instances: [...instances.values()], equity }
}

const clipped = (text: string) => (text.length > ERROR_CHARS ? `${text.slice(0, ERROR_CHARS - 1)}…` : text)

/** from 之前的只留最后一条，当起点。 */
function keepFrom<Row extends { at: number }>(list: Row[], row: Row, from: number) {
  if (list.length === 1 && row.at <= from) list[0] = row
  else list.push(row)
}
