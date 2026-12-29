// SPDX-License-Identifier: AGPL-3.0-only
// 打板（#2453）在服务一侧：存规则与草稿、按规则选票、写草稿、核对、到期作废、算次日溢价。设计见 docs/architecture/trading/limit-up-orders.md。
// 这里碰不到网关：下单、撤单、读台账由 ops.ts 交进来的几个函数做（依赖规则 service-trading-only-via-ops）。
// 只有 confirm() 会下单，它只由 limitup.confirm 这一个 op 调；选票、定时、核对、重启都不下单。

import { buyCashNeed, canon, D, dec, type Account, type Order } from '@katanaview/ledger'
import {
  limitUpChanges,
  limitUpPickAt,
  limitUpPrice,
  limitUpReasonsAt,
  limitUpTables,
  pickLimitUps,
  type LimitUpPick,
  type LimitUpTables,
} from '@katanaview/market/cn-limit-up-orders'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import {
  isTradingDay,
  limitPrices,
  localClock,
  previousTradingDay,
  rulesFor,
  sessionOf,
} from '@katanaview/market/rules'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import {
  limitUpRuleSchema,
  limitUpSettingsSchema,
  type LimitUpChange,
  type LimitUpConfirmItem,
  type LimitUpConfirmResult,
  type LimitUpDraft,
  type LimitUpFill,
  type LimitUpQuote,
  type LimitUpReviewResult,
  type LimitUpRule,
  type LimitUpScan,
  type LimitUpSettings,
  type LimitUpSkip,
  type LimitUpState,
  type LimitUpTicket,
} from '@katanaview/market/wire/limit-up'
import type { Message } from '@katanaview/market/wire/message'
import type { OrderRequestInput, TradingResult } from '@katanaview/market/wire/trading'
import { parseRef, toInstrument } from '../exchanges/ashare/symbols.ts'
import { sourceOf, type ReplayScope } from './venues.ts'
import { parseJsonUnknown } from '../safe-json.ts'

export const LIMIT_UP_CONFIG_KEY = 'katana.limitup.config'
export const LIMIT_UP_DRAFTS_KEY = 'katana.limitup.drafts'

/** 多久选一遍：跟涨停池的刷新间隔一样，取得更勤也只是命中缓存。 */
export const LIMIT_UP_SCAN_MS = 30_000
/** 选票结果放多久就要重取才能用来核对：三轮，容得下一轮没取到加一轮在路上。三这个倍数待定，测量票 #3218。 */
const SCAN_FRESH_MS = 3 * LIMIT_UP_SCAN_MS
/** 盘中表的数据时刻落后这么多就当作过期，不据此写单、不据此下单。待定，测量票 #3218：最慢的表 60 秒刷新一次，先给五倍。 */
const TABLE_STALE_MS = 300_000
/** 等行情最多多久：行情一轮 5 秒，多留 1 秒。 */
const QUOTE_WAIT_MS = 6_000
/** 日线没取到，隔多久再试。待定，测量票 #3218：先取收盘后行情的一轮（ashare/quotes.ts 的 idleMs）。 */
const RESULT_RETRY_MS = 300_000
/** 没成交的草稿留几天。待定，测量票 #3218：只管列表多长，不影响下单。 */
const KEEP_DAYS = 30
/** 一次订阅问几只票的行情，跟行情接口一批的数一样；多的分批问完。 */
const QUOTE_BATCH = 50
/** 行情的时刻落后这么多就不能当委托依据。待定，测量票 #3218：行情一轮 5 秒，先给十二轮；封死的冷门票隔多久才更新一次没有测过。 */
const QUOTE_STALE_MS = 60_000
/** 收盘撤单没撤成，隔多久再撤。待定，测量票 #3218：先跟选票一轮一样。 */
const CANCEL_RETRY_MS = 30_000
/** 最多存几条规则，防止轮询无限变长。待定，测量票 #3218。 */
const MAX_RULES = 20
/** 核对给的一次性号放多久。待定，测量票 #3218：够看完几张草稿，再久价多半也变了。 */
const PASS_MS = 60_000
const TIME_ZONE = 'Asia/Shanghai'
const CALENDAR = 'cn'
const DAY = 86_400_000

/** 交给网关的确认凭据（同 @katanaview/execution 的 LimitUpApproval；这个文件不引那个包）。 */
type Approval = { draft: string; version: number; confirmedAt: number }

export type LimitUpDeps = {
  scope: ReplayScope
  /** 模拟盘认的数据源，顺序有用（同 createPaper）。 */
  venues: readonly string[]
  epoch: string
  kv: { getItem(key: string): string | null; setItem(key: string, value: string): void }
  transaction<T>(run: () => T): T
  account(id: string): Account | undefined
  orders(account: string): Order[]
  /** 预检：顺带让模拟盘订上这只票的行情。 */
  check(request: OrderRequestInput): TradingResult
  /** 网关的 placeLimitUp。 */
  place(request: OrderRequestInput, approval: Approval): TradingResult
  cancel(order: string): TradingResult
  /** 这张委托发出去以后没收到场所回话（重启后不接回场所）。 */
  unverified(order: string): boolean
  /** 这个品种的撮合行情断着。 */
  feedDown(instrument: string): boolean
  changed(): void
  log(message: string, error?: unknown): void
}

type Evaluated = { quote: LimitUpQuote; ticket: LimitUpTicket }
type Scanned = { scan: LimitUpScan; tables: LimitUpTables; rule: LimitUpRule }
/** 一份行情能不能当委托依据；不能的带候选行上的原因与确认时的话。 */
type Judged = { ok: true; quote: LimitUpQuote } | { ok: false; skip: LimitUpSkip; message: Message }
/** 确认之前按此刻的行情与表重算好的；没取到的写原因。picked 是整条规则按刚取的价再判一遍还符不符合。 */
type Checked =
  | { ok: true; value: Evaluated & Pick<LimitUpDraft, 'reasons' | 'asOf' | 'picked'> }
  | { ok: false; message: Message }
export type LimitUpFresh = ReadonlyMap<string, Checked>
/** 一个一次性号管的草稿 → 核对时的版本。 */
type Seen = ReadonlyMap<string, number>

const refuse = (code: Extract<TradingResult, { ok: false }>['code'], message: Message): TradingResult => ({
  ok: false,
  code,
  message,
})

const UNREADABLE: Message = /*i18n*/ {
  id: 'service.limitUp.unreadable',
  message: '存下的打板规则或草稿读不出来：不选票、不下单，也没有覆盖原来的内容',
}

const TABLE_STALE: Message = /*i18n*/ {
  id: 'service.limitUp.tableStale',
  message: '选票的表还是旧的，这一遍不用它',
}

const stockOf = (ref: string): Instrument | null => {
  const symbol = parseRef(ref)
  return symbol ? toInstrument(symbol, '') : null
}
const moment = (day: string, clock: string) => Date.parse(`${day}T${clock}:00+08:00`)
const text = (value: number) => canon(new D(value))

export function createLimitUp(deps: LimitUpDeps) {
  const { scope } = deps
  const now = () => scope.clock.now()
  const abort = new AbortController()
  let closed = false
  let settings: LimitUpSettings = { account: null, dayCash: null }
  let rules: LimitUpRule[] = []
  let drafts: LimitUpDraft[] = []
  let broken = false
  const scans = new Map<string, Scanned>()
  let lastScan = -Infinity
  let scanning: Promise<void> | null = null
  let again = false
  /** 核对发出去、还没用掉的一次性号。只在内存里：重启就全废。 */
  const passes = new Map<string, { seen: Seen; connection: object; at: number }>()
  const resultTried = new Map<string, number>()
  /** 过了收盘没撤成的草稿 → 上次撤的时刻。 */
  const cancelTried = new Map<string, number>()

  // ---- 存取 ----

  function load() {
    try {
      const config = deps.kv.getItem(LIMIT_UP_CONFIG_KEY)
      if (config !== null) {
        const parsed = parseJsonUnknown(config) as { settings: unknown; rules: unknown[] }
        settings = limitUpSettingsSchema.parse(parsed.settings)
        rules = parsed.rules.map((rule) => limitUpRuleSchema.parse(rule))
      }
      const stored = deps.kv.getItem(LIMIT_UP_DRAFTS_KEY)
      if (stored !== null) {
        const parsed = parseJsonUnknown(stored) as LimitUpDraft[]
        if (!Array.isArray(parsed)) throw new Error('drafts is not a list')
        drafts = parsed
      }
      broken = false
    } catch (error) {
      broken = true
      deps.log('limit-up rules or drafts could not be read', error)
    }
  }
  const saveConfig = () => deps.kv.setItem(LIMIT_UP_CONFIG_KEY, JSON.stringify({ settings, rules }))
  const saveDrafts = () => deps.kv.setItem(LIMIT_UP_DRAFTS_KEY, JSON.stringify(drafts))
  const update = (id: string, patch: Partial<LimitUpDraft>) => {
    drafts = drafts.map((draft) => (draft.id === id ? { ...draft, ...patch } : draft))
  }
  const draftOf = (id: string) => drafts.find((draft) => draft.id === id)
  const orderOf = (draft: LimitUpDraft): Order | undefined =>
    deps
      .orders(draft.account)
      .find((order) => (draft.order === null ? order.comment === commentOf(draft.id) : order.id === draft.order))

  /** 上次停在「下单中」的：委托在台账里就接上，不在就留着，界面写「结果未知」。绝不重下。 */
  function recover() {
    let changed = false
    for (const draft of drafts) {
      if (draft.state !== 'placing') continue
      const order = orderOf(draft)
      if (!order) continue
      update(draft.id, { state: 'placed', order: order.id })
      changed = true
    }
    if (changed) deps.transaction(saveDrafts)
  }

  // ---- 时段 ----

  const PROBE = stockOf('600000.XSHG')!
  const dayOf = (at: number) => localClock(at, TIME_ZONE).date
  const isOpen = (at: number) => sessionOf(PROBE, at)?.phase === 'continuous'
  /** 开盘到收盘，含午休与 14:57 起的收盘集合竞价：这段时间里数据旧不旧都要查。 */
  const inDay = (at: number) => {
    const day = dayOf(at)
    return isTradingDay(day, CALENDAR) && at >= moment(day, '09:30') && at < moment(day, '15:00')
  }
  /** 同一天里 at 比 time 晚多少，午休不算。 */
  const ageOf = (time: number, at: number) => {
    const [noon, afternoon] = [moment(dayOf(at), '11:30'), moment(dayOf(at), '13:00')]
    const worked = (value: number) => (value >= afternoon ? value - (afternoon - noon) : Math.min(value, noon))
    return worked(at) - worked(time)
  }
  const tableStale = (asOf: number, at: number) => dayOf(asOf) !== dayOf(at) || ageOf(asOf, at) > TABLE_STALE_MS

  // ---- 取数 ----

  function datasetSource(dataset: string) {
    const info = scope.sources
      .list()
      .find((item) => item.state === 'ready' && item.datasets?.some((entry) => entry.id === dataset))
    return info ? (scope.resolve(info.id, scope.clock)?.query ?? null) : null
  }
  async function query(dataset: string, params: Record<string, unknown>): Promise<DatasetTable> {
    const run = datasetSource(dataset)
    if (!run) throw new Error(`no source serves ${dataset}`)
    return run(dataset, params, abort.signal)
  }

  /** 这些票此刻的行情，分批问完；有一批一只都没回就不再问（数据源不通），没问到的跟没取到一样不写单。 */
  async function readQuotes(refs: readonly string[]): Promise<Map<string, Quote24h>> {
    const found = new Map<string, Quote24h>()
    for (let from = 0; from < refs.length && !closed; from += QUOTE_BATCH) {
      const batch = await readBatch(new Set(refs.slice(from, from + QUOTE_BATCH)))
      if (batch.size === 0) break
      for (const [ref, quote] of batch) found.set(ref, quote)
    }
    return found
  }

  /** 开一次新订阅，等第一次推送；等不到的不在返回里。 */
  function readBatch(wanted: ReadonlySet<string>): Promise<Map<string, Quote24h>> {
    const found = new Map<string, Quote24h>()
    return new Promise((resolve) => {
      const stops: (() => void)[] = []
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        // 有的数据源在 subscribe 里就推：等它们都返回了再退订
        queueMicrotask(() => {
          for (const stop of stops) stop()
        })
        resolve(found)
      }
      const timer = setTimeout(finish, QUOTE_WAIT_MS)
      const bySource = new Map<string, string[]>()
      for (const ref of wanted) {
        const id = sourceOf(scope, deps.venues, ref)
        if (id) bySource.set(id, [...(bySource.get(id) ?? []), ref])
      }
      if (bySource.size === 0) return finish()
      for (const [id, list] of bySource) {
        const source = scope.resolve(id, scope.clock)
        const stop = (source?.orderQuotes ?? source?.subscribeQuotes)?.(list, (batch) => {
          for (const [ref, quote] of batch) if (wanted.has(ref) && quote.last > 0) found.set(ref, quote)
          if (found.size >= wanted.size) finish()
        })
        if (stop) stops.push(stop)
      }
    })
  }

  // ---- 算单 ----

  /**
   * 这份行情能不能当委托依据：要有数据源自己的时刻，是当天的、没过旧，没停牌，涨停价跟交易所的对得上。
   * 涨跌停价照规则表用昨收算，跟模拟盘判封板同一个算法。
   */
  function judge(symbol: string, name: string, quote: Quote24h | undefined): Judged {
    const no = (skip: LimitUpSkip, message: Message): Judged => ({ ok: false, skip, message })
    const info = stockOf(symbol)
    if (!quote || !info)
      return no(
        'quote',
        /*i18n*/ {
          id: 'service.limitUp.noQuote',
          message: '没有取到 {name} 的最新价和涨跌停价，核对不了',
          values: { name },
        },
      )
    // 先查停牌：停牌票的行情时刻往往也停着，写「停牌」比写「行情旧」说得准
    if (quote.halted)
      return no('halted', /*i18n*/ { id: 'service.limitUp.halted', message: '{name} 停牌，不下单', values: { name } })
    const at = now()
    const time = quote.quoteTime
    if (time === undefined)
      return no(
        'untimed',
        /*i18n*/ {
          id: 'service.limitUp.quoteUntimed',
          message: '{name} 的行情没带数据源的时刻，不知道是不是旧价，不下单',
          values: { name },
        },
      )
    if (dayOf(time) !== dayOf(at))
      return no(
        'stale',
        /*i18n*/ {
          id: 'service.limitUp.quoteDay',
          message: '{name} 的行情是 {day} 的，不是今天的，不下单',
          values: { name, day: dayOf(time) },
        },
      )
    // 比本机时钟还晚这么多，说明两边的钟对不上，一样不能用
    if (Math.abs(ageOf(time, at)) > QUOTE_STALE_MS)
      return no(
        'stale',
        /*i18n*/ {
          id: 'service.limitUp.quoteStale',
          message: '{name} 的行情停在 {clock}，跟现在差了 {seconds} 秒以上，不下单',
          values: { name, clock: localClock(time, TIME_ZONE).clock, seconds: QUOTE_STALE_MS / 1000 },
        },
      )
    if (quote.limitUp == null)
      return no(
        'noLimit',
        /*i18n*/ {
          id: 'service.limitUp.noLimit',
          message: '数据源没有给 {name} 的涨停价（可能不设涨跌幅），不下单',
          values: { name },
        },
      )
    const table = rulesFor(info, at)
    const limits = table && quote.prevClose != null ? limitPrices(table, quote.prevClose, info.tickSize) : null
    if (!limits || Math.abs(quote.limitUp - limits.up) > 1e-6)
      return no(
        'limitOff',
        /*i18n*/ {
          id: 'service.limitUp.limitOff',
          message: '{name} 的涨停价跟交易所规则算的对不上，不下单',
          values: { name },
        },
      )
    return {
      ok: true,
      quote: {
        last: text(quote.last),
        limitUp: text(limits.up),
        limitDown: text(limits.down),
        sealed: quote.last >= limits.up,
        at: time,
      },
    }
  }

  /** 单票金额（含费用）最多买几手；不够一手是 null。 */
  function ticketOf(rule: LimitUpRule, symbol: string, quote: LimitUpQuote, account: Account): LimitUpTicket | null {
    const info = stockOf(symbol)
    const table = info ? rulesFor(info, quote.at) : null
    if (!info || !table || !account.paper) return null
    const { min, step } = table.lot
    const price = limitUpPrice(rule, Number(quote.last), Number(quote.limitUp), table.tickSize ?? info.tickSize)
    const budget = dec(rule.ticketCash)
    // 限价单按限价成交，不加滑点（同网关的资金预检）
    const need = (qty: number) => buyCashNeed(new D(qty), new D(price), { ...account.paper!, slippageBps: '0' })
    let qty = budget.div(price).decimalPlaces(0, D.ROUND_FLOOR).toNumber()
    qty = qty < min ? 0 : min + Math.floor((qty - min) / step) * step
    while (qty >= min && need(qty).need.gt(budget)) qty -= step
    if (qty < min) return null
    const cost = need(qty)
    return {
      price: text(price),
      qty: String(qty),
      cash: canon(cost.need.decimalPlaces(2, D.ROUND_UP)),
      fees: canon(cost.fees.decimalPlaces(2, D.ROUND_UP)),
      lotMin: min,
      lotStep: step,
      settlement: table.settlement,
    }
  }

  const paperAccount = (): Account | null => {
    const account = settings.account === null ? undefined : deps.account(settings.account)
    return account && account.source === 'paper' && account.paper?.market === 'ashare' && account.archivedAt === null
      ? account
      : null
  }

  // ---- 选票 ----

  /** 按一条规则选一遍：更新候选；开着、盘中、设好了账户与总额的才写草稿。 */
  async function scan(id: string): Promise<void> {
    const rule = rules.find((item) => item.id === id)
    if (!rule || broken) return
    const at = now()
    const day = dayOf(at)
    let picks: LimitUpPick[] = []
    let tables: LimitUpTables = { main: [], today: [], previous: [] }
    let missing = 0
    let asOf = at
    let error: Message | null = null
    try {
      const need = limitUpTables(rule)
      const main = await query(need.main, {})
      asOf = main.asOf
      const mainDay = dayOf(asOf)
      const [today, previous] = need.reasons
        ? await Promise.all([
            query('cn.limitUpReasons', { date: mainDay }),
            query('cn.limitUpReasons', { date: previousTradingDay(mainDay, CALENDAR) }),
          ])
        : [null, null]
      // 用到的盘中表里最旧的那张说了算；前一天的原因不会再变，不算
      if (today) asOf = Math.min(asOf, today.asOf)
      tables = { main: main.rows, today: today?.rows ?? [], previous: previous?.rows ?? [] }
      ;({ picks, missing } = pickLimitUps(rule, tables))
    } catch (cause) {
      if (abort.signal.aborted) return
      deps.log(`limit-up rule ${id}: the tables could not be read`, cause)
      error = /*i18n*/ {
        id: 'service.limitUp.tables',
        message: '选票要的表没取到：{detail}',
        values: { detail: cause instanceof Error ? cause.message : String(cause) },
      }
    }
    if (error === null && inDay(at) && tableStale(asOf, at)) {
      error = TABLE_STALE
      picks = []
    }
    const known = (symbol: string) =>
      drafts.some((draft) => draft.day === day && draft.account === settings.account && draft.symbol === symbol)
    const writing = rule.enabled && isOpen(at) && settings.dayCash !== null && paperAccount() !== null
    const quotes = writing
      ? await readQuotes(picks.filter((pick) => !known(pick.symbol)).map((pick) => pick.symbol))
      : new Map<string, Quote24h>()
    // 取数的工夫里规则改了、关了、删了：这一遍作废
    if (closed || rules.find((item) => item.id === id) !== rule) return
    const account = paperAccount()
    const added: LimitUpDraft[] = []
    let written = drafts.filter((draft) => draft.day === day && draft.rule === id).length
    const skipOf = (pick: LimitUpPick): LimitUpSkip | null => {
      if (known(pick.symbol)) return 'exists'
      if (!isOpen(at)) return 'closed'
      if (!rule.enabled) return 'disabled'
      if (account === null || settings.dayCash === null) return 'setup'
      if (written >= rule.maxDrafts) return 'full'
      const judged = judge(pick.symbol, pick.name, quotes.get(pick.symbol))
      if (!judged.ok) return judged.skip
      const { quote } = judged
      const current = limitUpPickAt(rule, tables, pick.symbol, quote)
      if (!current) return 'moved'
      const ticket = ticketOf(rule, pick.symbol, quote, account)
      if (!ticket) return 'lot'
      written += 1
      added.push({
        id: crypto.randomUUID(),
        rule: rule.id,
        ruleName: rule.name,
        mode: rule.mode,
        account: account.id,
        symbol: pick.symbol,
        name: pick.name,
        day,
        reasons: current.reasons,
        asOf,
        createdAt: now(),
        validUntil: moment(day, '15:00'),
        state: 'draft',
        version: 1,
        epoch: deps.epoch,
        quote,
        ticket,
        picked: true,
        changes: [],
        confirmedAt: null,
        order: null,
        message: null,
        next: null,
      })
      return null
    }
    const candidates = picks.map((pick) => ({ ...pick, skip: skipOf(pick) }))
    if (added.length > 0) {
      drafts = [...drafts, ...added]
      deps.transaction(saveDrafts)
    }
    scans.set(id, {
      scan: { rule: id, at, asOf, candidates, missing, error },
      tables,
      rule,
    })
    deps.changed()
  }

  async function scanAll() {
    for (const rule of rules) if (rule.enabled && !closed) await scan(rule.id)
  }

  // ---- 核对 ----

  /** 这几张草稿按此刻的行情与表重算一遍，不改任何东西。 */
  async function refresh(ids: readonly string[]): Promise<LimitUpFresh> {
    const wanted = ids.flatMap((id) => draftOf(id) ?? []).filter((draft) => draft.state === 'draft')
    const at = now()
    for (const id of new Set(wanted.map((draft) => draft.rule))) {
      const last = scans.get(id)
      const rule = rules.find((item) => item.id === id)
      if (
        rule &&
        (!last ||
          last.rule !== rule ||
          at - last.scan.at > SCAN_FRESH_MS ||
          (inDay(at) && tableStale(last.scan.asOf, at)))
      )
        await scan(id)
    }
    const quotes = await readQuotes(wanted.map((draft) => draft.symbol))
    const out = new Map<string, Checked>()
    for (const draft of wanted) {
      const fail = (message: Message) => void out.set(draft.id, { ok: false, message })
      const rule = rules.find((item) => item.id === draft.rule)
      const scanned = scans.get(draft.rule)
      if (!rule || !scanned) {
        fail(/*i18n*/ { id: 'service.limitUp.ruleGone', message: '写它的规则已经改了或删了' })
        continue
      }
      if (scanned.scan.error) {
        fail(scanned.scan.error)
        continue
      }
      // 表龄按表自己的时刻、按此刻再查一次：刚选过一遍不等于表是新的
      if (inDay(now()) && tableStale(scanned.scan.asOf, now())) {
        fail(TABLE_STALE)
        continue
      }
      const judged = judge(draft.symbol, draft.name, quotes.get(draft.symbol))
      if (!judged.ok) {
        fail(judged.message)
        continue
      }
      const { quote } = judged
      const account = deps.account(draft.account)
      const ticket = account ? ticketOf(rule, draft.symbol, quote, account) : null
      if (!ticket) {
        fail(/*i18n*/ { id: 'service.limitUp.lot', message: '单票金额不够买一手了' })
        continue
      }
      const pick = limitUpPickAt(rule, scanned.tables, draft.symbol, quote)
      const reasons = pick?.reasons ?? limitUpReasonsAt(draft.reasons, quote)
      const { asOf } = scanned.scan
      out.set(draft.id, { ok: true, value: { quote, ticket, reasons, asOf, picked: pick !== null } })
    }
    return out
  }

  /** 把核对结果写进草稿；返回变了什么。没变也换上新的行情、理由与表的时刻，版本不动。 */
  function applyFresh(draft: LimitUpDraft, fresh: Extract<Checked, { ok: true }>): LimitUpChange[] {
    const changes = limitUpChanges(draft, fresh.value)
    if (draft.epoch !== deps.epoch) changes.push('restarted')
    update(draft.id, {
      ...fresh.value,
      epoch: deps.epoch,
      message: null,
      ...(changes.length > 0 ? { changes, version: draft.version + 1 } : {}),
    })
    return changes
  }

  function issue(seen: Seen, connection: object | undefined): string {
    const pass = crypto.randomUUID()
    const at = performance.now()
    for (const [key, item] of passes) if (at - item.at > PASS_MS) passes.delete(key)
    if (connection) passes.set(pass, { seen, connection, at })
    return pass
  }

  /** 用掉一个号；不认得、用过、过了时、不是这条连接要的都是 null。按进程自己的计时算，改系统时间不影响。 */
  function redeem(pass: string, connection: object | undefined): Seen | null {
    const found = passes.get(pass)
    if (!found || found.connection !== connection) return null
    passes.delete(pass)
    return performance.now() - found.at > PASS_MS ? null : found.seen
  }

  async function review(ids: readonly string[], connection: object | undefined): Promise<LimitUpReviewResult> {
    const fresh = await refresh(ids)
    const seen = new Map<string, number>()
    const failed: LimitUpReviewResult['failed'] = []
    deps.transaction(() => {
      for (const [id, result] of fresh) {
        const draft = draftOf(id)
        if (!draft || draft.state !== 'draft') continue
        if (result.ok) {
          applyFresh(draft, result)
          seen.set(id, draftOf(id)!.version)
        } else failed.push({ draft: id, message: result.message })
      }
      saveDrafts()
    })
    deps.changed()
    const asked = new Set(ids)
    return {
      ok: true,
      pass: issue(seen, connection),
      drafts: drafts.filter((draft) => asked.has(draft.id)),
      failed,
    }
  }

  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 委托备注是存档文字；重启后也靠它把草稿和委托对上
  const commentOf = (id: string) => `打板草稿 ${id.slice(0, 8)}`
  const requestOf = (draft: LimitUpDraft, ticket = draft.ticket): OrderRequestInput => ({
    account: draft.account,
    venue: 'paper',
    instrument: draft.symbol,
    side: 'buy',
    type: 'limit',
    qty: ticket.qty,
    price: ticket.price,
    comment: commentOf(draft.id),
  })

  /** 确认的第一段（可以等）：重取行情与表，让模拟盘订上这几只票。不下单。 */
  async function prepare(ids: readonly string[], signal: AbortSignal): Promise<LimitUpFresh> {
    if (broken) return new Map()
    const waiting = () =>
      ids
        .flatMap((id) => draftOf(id) ?? [])
        .some((draft) => {
          if (draft.state !== 'draft') return false
          const checked = deps.check(requestOf(draft))
          return !checked.ok && checked.message.id === 'service.paper.quoteLoading'
        })
    const until = Date.now() + QUOTE_WAIT_MS
    while (!closed && !signal.aborted && waiting() && Date.now() < until)
      await new Promise((resolve) => setTimeout(resolve, 50))
    return signal.aborted ? new Map() : refresh(ids)
  }

  const usedOn = (day: string) =>
    drafts
      .filter((draft) => draft.day === day && (draft.state === 'placed' || draft.state === 'placing'))
      .reduce((sum, draft) => sum.plus(draft.ticket.cash), new D(0))

  /**
   * 确认的第二段（同步，在一个写命令里）：逐张核对，没有变化的才下。先记「下单中」再进网关：
   * 网关在发给场所之前提交事务，所以崩在中途时草稿停在「下单中」，不会再下一次。
   */
  function confirm(
    items: readonly { draft: string; version: number }[],
    fresh: LimitUpFresh,
    seen: Seen | null,
  ): LimitUpConfirmResult {
    const at = now()
    const out: LimitUpConfirmItem[] = []
    for (const item of items) {
      const refused = (message: Message) => void out.push({ draft: item.draft, result: 'refused', message })
      if (broken) {
        refused(UNREADABLE)
        continue
      }
      const draft = draftOf(item.draft)
      if (!draft || draft.state !== 'draft') {
        refused(/*i18n*/ { id: 'service.limitUp.notOpen', message: '这张草稿已经下过、丢掉了或过期了' })
        continue
      }
      if (at >= draft.validUntil || dayOf(at) !== draft.day) {
        refused(/*i18n*/ { id: 'service.limitUp.expired', message: '这张草稿过了收盘，已经作废' })
        continue
      }
      if (draft.account !== settings.account || paperAccount() === null) {
        refused(/*i18n*/ { id: 'service.limitUp.account', message: '草稿的账户不是现在选的本机 A 股模拟账户' })
        continue
      }
      const reviewed = seen?.get(draft.id)
      if (reviewed === undefined) {
        refused(
          /*i18n*/ {
            id: 'service.limitUp.noPass',
            message: '这次确认没有对应的核对，或者核对完过了 {seconds} 秒：重新核对过再确认',
            values: { seconds: PASS_MS / 1000 },
          },
        )
        continue
      }
      if (reviewed !== item.version) {
        out.push({ draft: draft.id, result: 'changed' })
        continue
      }
      const checked = fresh.get(draft.id)
      if (!checked) {
        refused(/*i18n*/ { id: 'service.limitUp.unchecked', message: '这张草稿没有核对到，没有下单' })
        continue
      }
      if (!checked.ok) {
        refused(checked.message)
        continue
      }
      const changes = applyFresh(draft, checked)
      if (changes.length > 0 || draft.version !== item.version) {
        out.push({ draft: draft.id, result: 'changed' })
        continue
      }
      if (!checked.value.picked) {
        refused(/*i18n*/ { id: 'service.limitUp.unpicked', message: '这只票现在不符合写它的规则，不下单' })
        continue
      }
      const current = draftOf(draft.id)!
      const cap = settings.dayCash
      if (cap === null || usedOn(current.day).plus(current.ticket.cash).gt(cap)) {
        refused(
          cap === null
            ? /*i18n*/ { id: 'service.limitUp.noDayCash', message: '没有设打板当天总额，不下单' }
            : /*i18n*/ {
                id: 'service.limitUp.dayCash',
                message: '超过打板当天总额 {cap} 元：今天已经下了 {used} 元，这张要 {cash} 元',
                values: { cap, used: canon(usedOn(current.day)), cash: current.ticket.cash },
              },
        )
        continue
      }
      update(current.id, { state: 'placing', confirmedAt: at })
      saveDrafts()
      const placed = deps.place(requestOf(current), { draft: current.id, version: current.version, confirmedAt: at })
      if (placed.ok) {
        update(current.id, { state: 'placed', order: placed.id ?? null })
        out.push({ draft: current.id, result: 'placed' })
      } else if (placed.code === 'unknown') {
        out.push({ draft: current.id, result: 'refused', message: placed.message })
      } else {
        update(current.id, { state: 'draft', confirmedAt: null, message: placed.message })
        refused(placed.message)
      }
    }
    if (!broken) saveDrafts()
    return { ok: true, items: out }
  }

  // ---- 改规则、设置、丢草稿 ----

  const dropOpen = (test: (draft: LimitUpDraft) => boolean) => {
    drafts = drafts.filter((draft) => draft.state !== 'draft' || !test(draft))
    saveDrafts()
  }

  function saveRule(rule: LimitUpRule): TradingResult {
    if (broken) return refuse('ledger', UNREADABLE)
    const index = rules.findIndex((item) => item.id === rule.id)
    if (index < 0 && rules.length >= MAX_RULES)
      return refuse(
        'invalid',
        /*i18n*/ { id: 'service.limitUp.tooMany', message: '打板规则最多 {max} 条', values: { max: MAX_RULES } },
      )
    rules = index < 0 ? [...rules, rule] : rules.map((item) => (item.id === rule.id ? rule : item))
    scans.delete(rule.id)
    dropOpen((draft) => draft.rule === rule.id)
    saveConfig()
    if (rule.enabled) lastScan = -Infinity
    return { ok: true, id: rule.id }
  }

  function removeRule(id: string): TradingResult {
    if (broken) return refuse('ledger', UNREADABLE)
    rules = rules.filter((item) => item.id !== id)
    scans.delete(id)
    dropOpen((draft) => draft.rule === id)
    saveConfig()
    return { ok: true }
  }

  function saveSettings(next: LimitUpSettings): TradingResult {
    if (broken) return refuse('ledger', UNREADABLE)
    if (next.account !== null) {
      const account = deps.account(next.account)
      if (account?.source !== 'paper' || account.paper?.market !== 'ashare' || account.archivedAt !== null)
        return refuse('account', /*i18n*/ { id: 'service.limitUp.paperOnly', message: '打板只能选本机的 A 股模拟账户' })
    }
    if (next.account !== settings.account) dropOpen(() => true)
    settings = next
    saveConfig()
    lastScan = -Infinity
    return { ok: true }
  }

  function discard(ids: readonly string[]): TradingResult {
    if (broken) return refuse('ledger', UNREADABLE)
    for (const id of ids) if (draftOf(id)?.state === 'draft') update(id, { state: 'discarded' })
    saveDrafts()
    return { ok: true }
  }

  // ---- 定时 ----

  const live = (order: Order | undefined) => order?.state === 'working' || order?.state === 'partial'

  /** 过了收盘：没确认的作废，已经下了还挂着的撤掉；没撤成的隔一会儿再撤，直到撤掉。 */
  function expire() {
    const at = now()
    let changed = false
    const oldest = dayOf(at - KEEP_DAYS * DAY)
    const kept = drafts.filter((draft) => draft.day >= oldest || draft.order !== null || draft.state === 'placing')
    if (kept.length !== drafts.length) {
      drafts = kept
      changed = true
    }
    for (const draft of drafts) {
      if (at < draft.validUntil) continue
      if (draft.state === 'draft') {
        update(draft.id, { state: 'expired' })
        changed = true
      } else if (draft.state === 'placed') {
        const order = orderOf(draft)
        if (!live(order)) continue
        const last = cancelTried.get(draft.id)
        if (last !== undefined && at >= last && at - last < CANCEL_RETRY_MS) continue
        cancelTried.set(draft.id, at)
        if (deps.cancel(order!.id).ok) continue
        if (last === undefined) deps.log(`limit-up draft ${draft.id}: its order could not be canceled after the close`)
      }
    }
    if (changed) saveDrafts()
  }

  /** 成交的票：之后第一个有成交的交易日的开盘与收盘。 */
  async function results() {
    const at = now()
    for (const draft of drafts) {
      if (draft.state !== 'placed' || (draft.next !== null && draft.next.close !== null)) continue
      let next = dayOf(Date.parse(`${draft.day}T12:00:00Z`) + DAY)
      while (!isTradingDay(next, CALENDAR)) next = dayOf(Date.parse(`${next}T12:00:00Z`) + DAY)
      const ready = draft.next === null ? moment(next, '09:31') : moment(draft.next.day, '15:05')
      if (at < ready || at - (resultTried.get(draft.id) ?? -Infinity) < RESULT_RETRY_MS) continue
      if (!(Number(orderOf(draft)?.filledQty ?? 0) > 0)) continue
      resultTried.set(draft.id, at)
      const id = sourceOf(scope, deps.venues, draft.symbol)
      const feed = id ? scope.resolve(id, scope.clock)?.feed : undefined
      if (!feed) continue
      try {
        const bars = await feed.getBars({
          symbol: draft.symbol,
          interval: 'D',
          start: Date.parse(`${draft.day}T00:00:00Z`),
          end: at,
          limit: 60,
          signal: abort.signal,
        })
        const bar = bars.find((item) => new Date(item.time).toISOString().slice(0, 10) > draft.day)
        if (closed || !bar) continue
        const day = new Date(bar.time).toISOString().slice(0, 10)
        const done = now() >= moment(day, '15:05')
        update(draft.id, { next: { day, open: text(bar.open), close: done ? text(bar.close) : null } })
        deps.transaction(saveDrafts)
        deps.changed()
      } catch (error) {
        deps.log(`limit-up draft ${draft.id}: the next day's bar could not be read`, error)
      }
    }
  }

  function tick() {
    if (closed || broken) return
    deps.transaction(expire)
    const at = now()
    // 时钟往回拨（测试车道）也重新数
    if (at >= lastScan && at - lastScan < LIMIT_UP_SCAN_MS) return
    if (scanning) {
      again = true
      return
    }
    lastScan = at
    scanning = (async () => {
      if (isOpen(at)) await scanAll()
      await results()
    })()
      .catch((error: unknown) => deps.log('a limit-up round failed', error))
      .finally(() => {
        scanning = null
        // 这一轮没跑完时又到点了：跑完接着跑一轮
        if (again) {
          again = false
          tick()
        }
      })
  }

  load()
  if (!broken) recover()

  return {
    state(): LimitUpState {
      const at = now()
      const fills = drafts.flatMap((draft): LimitUpFill[] => {
        const order = draft.state === 'placed' ? orderOf(draft) : undefined
        if (!order) return []
        const trouble = !live(order)
          ? null
          : deps.unverified(order.id)
            ? 'unverified'
            : cancelTried.has(draft.id)
              ? 'overdue'
              : deps.feedDown(order.instrument)
                ? 'feed'
                : null
        return [{ order: order.id, state: order.state, filled: order.filledQty, avgPrice: order.avgPrice, trouble }]
      })
      return {
        epoch: deps.epoch,
        day: dayOf(at),
        open: isOpen(at),
        settings,
        rules,
        scans: [...scans.values()].map((item) => item.scan),
        drafts,
        fills,
        usedToday: canon(usedOn(dayOf(at))),
        error: broken ? UNREADABLE : null,
      }
    },
    scan,
    review,
    redeem,
    prepare,
    confirm,
    saveRule,
    removeRule,
    saveSettings,
    discard,
    tick,
    /** 写命令回滚之后：内存里的跟着库走。 */
    reload() {
      load()
      if (!broken) recover()
    },
    close() {
      closed = true
      abort.abort()
    },
  }
}

export type LimitUp = ReturnType<typeof createLimitUp>
