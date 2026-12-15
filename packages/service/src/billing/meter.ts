// SPDX-License-Identifier: AGPL-3.0-only
// 本机服务发起的大模型调用的计量与预算（#2820，决策记录 0062）：账与判门都在内核 @katanaview/billing（katana-billing，MIT，WebAssembly），
// 这里只做宿主的事：存事件、启动时重放、每分钟对一次账、读写设置（预算、改过的价、输出上限）、把内核的结果整理成界面要的样子。
// 规矩照内核（packages/billing/upstream/README.md）：先占后结；没定价的模型只在有预算管到时才拒，否则放行、记 token、费用标「未定价」；
// 流中断按 metered-adapter.ts 的规矩释放、结算或当场记 unknown；超时没结算的按占用记成已花费、标 unknown。
// 存储（有数据目录时，billing/ 下）：events.jsonl 只追加（第一行是账本版本头，之后一次一行；启动时最后一行写了一半的丢掉，同 inbox/store.ts）；
// settings.json 原子替换（写临时文件再改名）；.lock 是进程锁（同 warehouse/lock.ts：一个数据目录只有一个进程在计量）。
// 账本读不回来（文件坏了、版本不认）、settings.json 读不出、或拿不到进程锁时，不从空账开始（那样预算就被清零了）：计量记成不可用，
// 所有会花钱的调用都拒（失败即关），设置页写原因与文件路径。账本与设置坏了的出路是 recover()：只有 ui 能调，把坏的文件改名保留（不删）后从头记。
// 价目表里记 0 的模型（本机模型默认如此）预算守不住也没损失，不可用时照放；其余一律拒。

import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  BillingError,
  createBilling,
  type BillingKernel,
  type Budget,
  type Catalog,
  type Denial,
  type KernelEvent,
  type ModelEntry,
  type Outcome,
  type StatementRow,
} from '@katanaview/billing'
import { TOKEN_NAME } from '../mcp/tokens.ts'
import { acquireLockSync } from '../warehouse/lock.ts'
import { BUILTIN_PRICES, LOCAL_PRICE, LOCAL_PROVIDERS, modelKey, type PriceSetting } from './prices.ts'

/** 对账的超时：开始 30 分钟还没结算的记成 unknown（#2820 定的数）。流中断的调用已经当场记账，这里只兜住进程被杀、用量认不出这类漏网的。 */
export const RECONCILE_TTL_MS = 30 * 60_000
/** 对账间隔：每分钟一次（#2820 定的数）。 */
export const RECONCILE_EVERY_MS = 60_000
/** 账单表回看多久：本月与上个月都能看全（62 天 ≥ 任意两个相邻月的天数）。 */
const STATEMENT_DAYS = 62
const DAY_MS = 86_400_000
/** 预算个数与金额的上限：挡明显写错的数（起步值，待测量，#2821）。一亿美元。 */
export const MAX_BUDGETS = 32
export const MAX_LIMIT = 100_000_000 * 1_000_000
/** 单价上限：每百万 token 一百万美元，挡明显写错的数（起步值，待测量，#2821）。 */
const MAX_PRICE = 1_000_000 * 1_000_000
/** 对话每次调用的输出上限（token）的起步值，待测量（#2821）：账本里每次调用的输出 token 取 p99 再定（决策记录 0062）。任务取它与本次运行剩余额度的较小者；没价的模型也按它截。 */
export const DEFAULT_CHAT_MAX_OUTPUT = 16_384
/** 输出上限能设到多大（起步值，待测量，#2821）：挡明显写错的数；实际还要被价目表里这个模型的最大输出截。 */
export const MAX_OUTPUT_CAP = 1_000_000

export type Period = 'day' | 'month'
/** 调用方：界面对话是 ui，任务的运行是 task，MCP 令牌是 cli:<令牌名>；预算另可写 * 表示所有人合计。 */
export type Caller = string
export type BudgetSetting = { caller: Caller; period: Period; limit: number }

export type Settings = {
  budgets: BudgetSetting[]
  prices: Record<string, PriceSetting>
  /** 对话每次调用最多输出多少 token：请求里发这个数，占用也按这个数。 */
  chatMaxOutput: number
}

/** 一次调用结算后的回执：token 分桶与花费（微美元）；cost 是 null 表示没有价（未定价），不是 0 元。 */
export type Receipt = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cost: number | null
}

/** 被拒的原因（内核给的，加上 unavailable：计量停用了）；model 是价目表的键 <供应商>/<模型>，提示里写是哪个模型。 */
export type BillingDenial = (Denial | { reason: 'unavailable' }) & { model: string }

/** key 为 null：计量不可用时放行的记 0 的模型，不记账。maxOutput：请求里要发的输出上限，占用也是这个数。 */
export type Admission = { ok: true; key: string | null; maxOutput: number } | { ok: false; denial: BillingDenial }

/**
 * 计量停用的原因：ledger 账本读不回来（kind 是内核的错误类型），settings 设置读不出，locked 另一个服务进程占着这个数据目录，write 往账本写失败。
 * files 是相关文件的路径（ledger 与 settings 能用 recover() 挪开）。
 */
export type Unavailable = {
  reason: 'ledger' | 'settings' | 'locked' | 'write' | 'kernel'
  kind?: 'corrupt' | 'unsupported_version'
  detail: string
  files: string[]
  recoverable: boolean
}

export type BudgetView = BudgetSetting & { settled: number; inFlight: number }
export type ModelView = {
  key: string
  source: 'builtin' | 'custom' | 'local' | 'none'
  price: PriceSetting | null
  /** 输入、输出单价都有：算得出费用。没有时调用照常放行，只是费用记「未定价」；有预算管到时才拒。 */
  priced: boolean
  /** 现在配着的模型（环境变量或凭据里的）。 */
  inUse: boolean
}
export type StatementView = {
  day: string
  caller: string
  model: string
  calls: number
  unknown: number
  unpriced: number
  rejected: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cost: number
}
export type BillingView = {
  available: boolean
  persistent: boolean
  unavailable: Unavailable | null
  /** 账本与设置所在的目录；没有数据目录是 null。 */
  dir: string | null
  budgets: BudgetView[]
  inFlight: number
  models: ModelView[]
  statement: StatementView[]
  chatMaxOutput: number
}

export type Meter = {
  /** maxOutput 是想要的输出上限；放行时回的 maxOutput 是真正要发的（被价目表的最大输出截过）。 */
  begin(request: { caller: Caller; provider: string; model: string; inputBound: number; maxOutput: number }): Admission
  /** 用量认不出（内核报错）回 null：这次调用留在途，调用方接着 abandon。key 为 null（不记账的调用）回 null。 */
  settle(key: string | null, rawUsage: unknown): Receipt | null
  /** 上游一点内容都没产生就报错：释放占用，不算一次调用。 */
  release(key: string | null): void
  /** 调用结束了却没有最终用量（流中断、用户点停止）：当场按占用全额记成 unknown。 */
  abandon(key: string | null): void
  reconcile(): void
  view(inUse: readonly { provider: string; model: string }[]): BillingView
  settings(): Settings
  setBudgets(budgets: readonly BudgetSetting[]): void
  setPrice(key: string, price: PriceSetting | null): void
  setChatMaxOutput(value: number): void
  /** 把读不回来的账本（和读不出的设置）改名保留后从头记；挪走了哪些文件。没有可挪的（可用、被别的进程锁着、没有数据目录）回 null。 */
  recover(): string[] | null
  close(): void
}

export const isCaller = (value: unknown, allowAll = false): value is Caller =>
  typeof value === 'string' &&
  ((allowAll && value === '*') ||
    value === 'ui' ||
    value === 'task' ||
    (value.startsWith('cli:') && TOKEN_NAME.test(value.slice(4))))

const isPeriod = (value: unknown): value is Period => value === 'day' || value === 'month'
const amount = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max

/** 这个价每次调用都记 0：输入、输出单价是 0，缓存单价没填或是 0。 */
const isFree = (price: PriceSetting) =>
  price.input === 0 && price.output === 0 && !price.cacheRead && !price.cacheWrite && !price.cacheWrite1h

export const isOutputCap = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_OUTPUT_CAP

export function parseBudgets(value: unknown): BudgetSetting[] | null {
  if (!Array.isArray(value) || value.length > MAX_BUDGETS) return null
  const out: BudgetSetting[] = []
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) return null
    const { caller, period, limit } = item as Record<string, unknown>
    if (!isCaller(caller, true) || !isPeriod(period) || !amount(limit, MAX_LIMIT)) return null
    out.push({ caller, period, limit })
  }
  return out
}

export function parsePrice(value: unknown): PriceSetting | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const one = (key: string): number | null | undefined => {
    const field = record[key]
    if (field === null || field === undefined) return null
    return amount(field, MAX_PRICE) ? field : undefined
  }
  const [input, output, cacheRead, cacheWrite, cacheWrite1h] = [
    one('input'),
    one('output'),
    one('cacheRead'),
    one('cacheWrite'),
    one('cacheWrite1h'),
  ]
  const { maxOutput } = record
  if ([input, output, cacheRead, cacheWrite, cacheWrite1h].includes(undefined)) return null
  if (typeof maxOutput !== 'number' || !Number.isSafeInteger(maxOutput) || maxOutput <= 0) return null
  return {
    input: input ?? null,
    output: output ?? null,
    cacheRead: cacheRead ?? null,
    cacheWrite: cacheWrite ?? null,
    cacheWrite1h: cacheWrite1h ?? null,
    maxOutput,
  }
}

/** settings.json 的内容：读不懂（不是对象、预算或价有一条不合法、上限不对）就是 null，调用方当设置读不出，不悄悄丢掉其中的预算。 */
function parseSettings(text: string): Settings | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  const record = parsed as Record<string, unknown>
  const budgets = record.budgets === undefined ? [] : parseBudgets(record.budgets)
  if (!budgets) return null
  const prices: Record<string, PriceSetting> = {}
  if (record.prices !== undefined) {
    if (typeof record.prices !== 'object' || record.prices === null || Array.isArray(record.prices)) return null
    for (const [key, value] of Object.entries(record.prices)) {
      const price = parsePrice(value)
      if (!price) return null
      prices[key] = price
    }
  }
  const chatMaxOutput = record.chatMaxOutput === undefined ? DEFAULT_CHAT_MAX_OUTPUT : record.chatMaxOutput
  if (!isOutputCap(chatMaxOutput)) return null
  return { budgets, prices, chatMaxOutput }
}

const entryOf = (price: PriceSetting): ModelEntry => ({
  input: price.input,
  output: price.output,
  cache_read: price.cacheRead,
  cache_write: price.cacheWrite,
  cache_write_1h: price.cacheWrite1h,
  max_output: price.maxOutput,
})

/** 键排好序（内核的价目表是 BTreeMap，序列化出来按键排序）：比内容时两边一样。 */
const sorted = <T>(record: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

/** 这台机器现在的时区偏移（分钟，东正西负，内核的口径）。夏令时切换时跟着变，变了就是一条 budgets_set 事件。 */
export const localOffset = (at: number) => -new Date(at).getTimezoneOffset()

export type MeterOptions = {
  /** 存账的目录；不给只在内存里（服务停了账就没了）。 */
  dir?: string
  now?: () => number
  tzOffset?: (at: number) => number
  /** 开发与测试入口加的价（夹具模型），盖在内置表上、设置里的改价之下；产品入口不给。 */
  prices?: Readonly<Record<string, PriceSetting>>
  /** 不给就是内嵌的 .wasm；测试用它模拟内核加载失败。 */
  kernel?: () => BillingKernel
  /** 定时对账；测试里关掉，手动调 reconcile。 */
  timer?: boolean
  log?: (message: string, error?: unknown) => void
  newKey?: () => string
}

const stamp = (at: number) => new Date(at).toISOString().replace(/[:.]/g, '-')

export function createMeter(options: MeterOptions = {}): Meter {
  const { dir, now = Date.now, tzOffset = localOffset, timer = true, log = () => {}, newKey = randomUUID } = options
  const builtin = { ...BUILTIN_PRICES, ...options.prices }
  const eventsFile = dir ? join(dir, 'events.jsonl') : undefined
  const settingsFile = dir ? join(dir, 'settings.json') : undefined
  const lockFile = dir ? join(dir, '.lock') : undefined

  let settings: Settings = { budgets: [], prices: {}, chatMaxOutput: DEFAULT_CHAT_MAX_OUTPUT }
  let kernel: BillingKernel | null = null
  let unavailable: Unavailable | null = null
  let lock: { release(): void } | null = null
  let settingsKnown = true

  /** 价目表：内置 → 设置里改过的 → 用到的本机模型补 0。版本号只在内容变了时加（重放时接着上一次的版本号）。 */
  const localKeys = new Set<string>()
  let revision = 0
  let lastCatalog = ''

  const fail = (next: Unavailable, error?: unknown) => {
    unavailable = next
    log(`AI 用量：计量停用（${next.detail}），会花钱的模型调用一律拒绝，直到修好`, error)
  }

  // 先落盘、再换内存里的设置：写失败时抛出去，内存与磁盘都还是旧的，下一次 begin() 不会按没存上的预算放行（Codex 审 #2824）。
  const commitSettings = (next: Settings) => {
    if (settingsFile) {
      const tmp = `${settingsFile}.tmp`
      writeFileSync(tmp, JSON.stringify({ version: 1, ...next }, null, 2), 'utf8')
      renameSync(tmp, settingsFile)
    }
    settings = next
  }

  const append = (events: readonly KernelEvent[]) => {
    if (!eventsFile || events.length === 0) return
    try {
      appendFileSync(eventsFile, events.map((event) => `${JSON.stringify(event)}\n`).join(''), 'utf8')
    } catch (error) {
      // 内核已经记了、文件没写进去：内存里的账与文件里的不一样了，不再往下算，重启后从文件重放。
      fail(
        {
          reason: 'write',
          detail: 'cannot append to the ledger',
          files: eventsFile ? [eventsFile] : [],
          recoverable: false,
        },
        error,
      )
    }
  }
  const commit = <T>(outcome: Outcome<T>): T => {
    append(outcome.events)
    return outcome.value
  }

  const catalogOf = (): Catalog => {
    const models: Record<string, ModelEntry> = {}
    for (const key of localKeys) models[key] = entryOf(LOCAL_PRICE)
    for (const [key, price] of Object.entries({ ...builtin, ...settings.prices })) models[key] = entryOf(price)
    return { revision, models: sorted(models) }
  }
  const syncCatalog = () => {
    if (!kernel || unavailable) return
    const next = JSON.stringify(catalogOf().models)
    if (next === lastCatalog) return
    revision += 1
    lastCatalog = next
    commit(kernel.loadCatalog(catalogOf()))
  }
  const syncBudgets = (at: number) => {
    if (!kernel || unavailable) return
    const budgets: Budget[] = settings.budgets.map(({ caller, period, limit }) => ({
      principal: caller,
      period: period === 'day' ? 'Day' : 'Month',
      limit,
    }))
    commit(kernel.setBudgets(budgets, tzOffset(at)))
  }

  /** 读设置、拿锁、读账本。每一步失败都记成不可用，不继续。 */
  const start = () => {
    unavailable = null
    kernel?.dispose()
    kernel = null
    settings = { budgets: [], prices: {}, chatMaxOutput: DEFAULT_CHAT_MAX_OUTPUT }
    settingsKnown = true
    localKeys.clear()
    revision = 0
    lastCatalog = ''

    /** 读 settings.json（不需要锁）：读得出才算知道价目表里谁记 0；读不出时 settings 留默认。 */
    const loadSettings = (): boolean => {
      if (!settingsFile || !existsSync(settingsFile)) return true
      try {
        const parsed = parseSettings(readFileSync(settingsFile, 'utf8'))
        if (parsed) settings = parsed
        return parsed !== null
      } catch {
        return false
      }
    }

    if (dir && !lock) {
      mkdirSync(dir, { recursive: true })
      lock = acquireLockSync(lockFile!, log)
      if (!lock) {
        settingsKnown = loadSettings()
        fail({
          reason: 'locked',
          detail: `another service process holds the data directory (${lockFile})`,
          files: [lockFile!],
          recoverable: false,
        })
        return
      }
    }

    settingsKnown = loadSettings()
    if (!settingsKnown)
      fail({
        reason: 'settings',
        detail: `settings file cannot be read (${settingsFile})`,
        files: [settingsFile!],
        recoverable: true,
      })

    try {
      kernel = (options.kernel ?? createBilling)()
    } catch (error) {
      fail({ reason: 'kernel', detail: 'metering kernel failed to load', files: [], recoverable: false }, error)
      return
    }
    if (unavailable) return

    if (eventsFile && existsSync(eventsFile)) {
      try {
        const lines = readFileSync(eventsFile, 'utf8').split('\n')
        const events: KernelEvent[] = []
        lines.forEach((line, index) => {
          if (!line) return
          try {
            events.push(JSON.parse(line) as KernelEvent)
          } catch (error) {
            // 只有最后一行（后面没有换行）可能是写了一半（进程在 append 中途被杀）：丢掉它；中间坏了就是账本坏了。
            if (index !== lines.length - 1) throw new BillingError(`ledger line ${index + 1} is not JSON`, 'corrupt')
            log('AI 用量的账本最后一行写了一半，丢掉它', error)
          }
        })
        kernel.replay(events)
        // 写了一半的那行要从文件里去掉，不然下一次追加会接在它后面，变成中间坏掉的一行。
        if (lines.at(-1) !== '') {
          const tmp = `${eventsFile}.tmp`
          writeFileSync(tmp, events.map((event) => `${JSON.stringify(event)}\n`).join(''), 'utf8')
          renameSync(tmp, eventsFile)
        }
        const loaded = events.findLast((event) => event.type === 'catalog_loaded')?.catalog as Catalog | undefined
        if (loaded) {
          revision = loaded.revision
          lastCatalog = JSON.stringify(sorted(loaded.models))
        }
        if (events.length === 0) append([{ type: 'ledger', version: kernel.replay([]).version }])
      } catch (error) {
        fail(
          {
            reason: 'ledger',
            kind:
              error instanceof BillingError && error.kind === 'unsupported_version' ? 'unsupported_version' : 'corrupt',
            detail:
              error instanceof BillingError && error.kind === 'unsupported_version'
                ? `ledger version not recognized (${eventsFile})`
                : `ledger cannot be read back (${eventsFile})`,
            files: [eventsFile],
            recoverable: true,
          },
          error,
        )
        kernel.dispose()
        kernel = null
        return
      }
    } else if (eventsFile) {
      append([{ type: 'ledger', version: kernel.replay([]).version }])
    }
    if (unavailable) return
    syncCatalog()
    syncBudgets(now())
  }

  start()

  const reconcile = () => {
    if (!kernel || unavailable) return
    const at = now()
    syncBudgets(at)
    const closed = commit(kernel.reconcile(at, RECONCILE_TTL_MS))
    if (closed.length > 0) log(`AI 用量对账：${closed.length} 个调用超过 30 分钟没结算，按占用记成已花费（unknown）`)
  }
  const interval = timer ? setInterval(reconcile, RECONCILE_EVERY_MS) : null
  interval?.unref?.()

  const receiptOf = (call: { state: { status: string } }): Receipt | null => {
    const { state } = call
    if (state.status === 'settled') {
      const { usage, cost } = state as unknown as { usage: UsageBuckets; cost: number }
      return receiptFrom(usage, cost)
    }
    if (state.status === 'settled_unpriced')
      return receiptFrom((state as unknown as { usage: UsageBuckets }).usage, null)
    return null
  }

  return {
    begin({ caller, provider, model, inputBound, maxOutput }) {
      const key = modelKey(provider, model)
      const local = LOCAL_PROVIDERS.has(provider) && !settings.prices[key]
      const deny = (): Admission => ({ ok: false, denial: { reason: 'unavailable', model: key } })
      if (!kernel || unavailable) {
        // 停用时只放价目表里记 0 的模型（花不了钱，预算守不住也没损失），不记账；价目表读不出时一个也不放。
        const price = settings.prices[key] ?? builtin[key] ?? (local ? LOCAL_PRICE : undefined)
        return settingsKnown && price && isFree(price)
          ? { ok: true, key: null, maxOutput: Math.min(maxOutput, price.maxOutput) }
          : deny()
      }
      if (local && !localKeys.has(key)) {
        localKeys.add(key)
        syncCatalog()
      }
      const at = now()
      syncBudgets(at)
      const callKey = newKey()
      const admission = commit(
        kernel.begin({
          key: callKey,
          principal: caller,
          model: key,
          input_bound: Math.max(0, Math.ceil(inputBound)),
          max_output: Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(maxOutput))),
          now: at,
        }),
      )
      if (unavailable) return deny()
      if (admission.status === 'denied') {
        const { status: _status, ...denial } = admission
        return { ok: false, denial: { ...denial, model: key } }
      }
      // 没价的模型内核不知道它的最大输出，按用户设的对话上限截。
      return {
        ok: true,
        key: callKey,
        maxOutput: admission.price ? admission.max_output : Math.min(admission.max_output, settings.chatMaxOutput),
      }
    },
    settle(key, rawUsage) {
      if (!kernel || key === null) return null
      try {
        return receiptOf(commit(kernel.settle({ key, raw_usage: rawUsage, now: now() })))
      } catch (error) {
        log('AI 用量：这次调用的用量认不出', error)
        return null
      }
    },
    release(key) {
      if (kernel && key !== null) commit(kernel.release(key, now()))
    },
    abandon(key) {
      if (kernel && key !== null) commit(kernel.abandon(key, now()))
    },
    reconcile,
    view(inUse) {
      const at = now()
      const used = new Set(inUse.map(({ provider, model }) => modelKey(provider, model)))
      const keys = new Set([...Object.keys(builtin), ...Object.keys(settings.prices), ...localKeys, ...used])
      const rows: StatementRow[] = kernel ? kernel.statement({ from: at - STATEMENT_DAYS * DAY_MS }) : []
      const status = kernel && !unavailable ? kernel.budgetStatus(at) : null
      return {
        available: kernel !== null && unavailable === null,
        persistent: dir !== undefined,
        unavailable,
        dir: dir ?? null,
        budgets: settings.budgets.map((budget, index) => ({
          ...budget,
          settled: status?.budgets[index]?.settled ?? 0,
          inFlight: status?.budgets[index]?.in_flight ?? 0,
        })),
        inFlight: status?.inFlightTotal ?? 0,
        models: [...keys].sort().map((key): ModelView => {
          const custom = settings.prices[key]
          const shipped = builtin[key]
          const local = LOCAL_PROVIDERS.has(key.slice(0, key.indexOf('/')))
          const price = custom ?? shipped ?? (local ? LOCAL_PRICE : null)
          return {
            key,
            source: custom ? 'custom' : shipped ? 'builtin' : local ? 'local' : 'none',
            price,
            priced: price !== null && price.input !== null && price.output !== null,
            inUse: used.has(key),
          }
        }),
        statement: rows
          .map((row) => ({
            day: row.day,
            caller: row.principal,
            model: row.model,
            calls: row.calls,
            unknown: row.unknown,
            unpriced: row.unpriced,
            rejected: row.rejected,
            input: row.input,
            output: row.output,
            cacheRead: row.cache_read,
            cacheWrite: row.cache_write + row.cache_write_1h,
            cost: row.cost,
          }))
          .sort((a, b) => b.day.localeCompare(a.day) || a.caller.localeCompare(b.caller)),
        chatMaxOutput: settings.chatMaxOutput,
      }
    },
    settings: () => settings,
    setBudgets(budgets) {
      commitSettings({ ...settings, budgets: [...budgets] })
      syncBudgets(now())
    },
    setPrice(key, price) {
      const prices = { ...settings.prices }
      if (price) prices[key] = price
      else delete prices[key]
      commitSettings({ ...settings, prices })
      syncCatalog()
    },
    setChatMaxOutput(value) {
      commitSettings({ ...settings, chatMaxOutput: value })
    },
    recover() {
      const broken = unavailable
      if (!broken?.recoverable || !dir) return null
      const at = stamp(now())
      const moved: string[] = []
      for (const file of broken.files) {
        const target = file.replace(/(\.[^.]+)$/, `.broken-${at}$1`)
        renameSync(file, target)
        moved.push(target)
      }
      log(`AI 用量：坏的文件改名保留了：${moved.join('、')}；从头记`)
      start()
      return moved
    },
    close() {
      if (interval) clearInterval(interval)
      kernel?.dispose()
      kernel = null
      lock?.release()
      lock = null
    },
  }
}

type UsageBuckets = { input: number; output: number; cache_read: number; cache_write: number; cache_write_1h: number }

const receiptFrom = (usage: UsageBuckets, cost: number | null): Receipt => ({
  input: usage.input,
  output: usage.output,
  cacheRead: usage.cache_read,
  cacheWrite: usage.cache_write + usage.cache_write_1h,
  cost,
})
