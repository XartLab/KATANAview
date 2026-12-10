// SPDX-License-Identifier: AGPL-3.0-only
// 本机服务发起的大模型调用的计量与预算（#2820，决策记录 0062）：账与判门都在内核 @katanaview/billing（katana-billing，MIT，WebAssembly），
// 这里只做宿主的事：存事件、启动时重放、每分钟对一次账、读写设置（预算与改过的价）、把内核的结果整理成界面要的样子。
// 规矩照内核（packages/billing/upstream/README.md）：先占后结；没定价的模型拒绝；超时没结算的按占用记成已花费、标 unknown。
// 存储（有数据目录时，billing/ 下）：events.jsonl 只追加（一次一行，启动时最后一行写了一半的丢掉，同 inbox/store.ts）；settings.json 原子替换（写临时文件再改名）。
// 事件读不回来（文件坏了、内核不认）时不从空账开始：那样预算就被清零了。计量记成不可用，所有调用都拒（失败即关），设置页写原因。

import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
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
import { BUILTIN_PRICES, LOCAL_PRICE, LOCAL_PROVIDERS, modelKey, type PriceSetting } from './prices.ts'

/** 对账的超时：开始 30 分钟还没结算的记成 unknown（#2820 定的数）。自带对话与任务一次模型调用的流不会开这么久：任务的时长上限是整次运行的，单次调用由供应商的 SDK 超时先断。 */
export const RECONCILE_TTL_MS = 30 * 60_000
/** 对账间隔：每分钟一次（#2820 定的数）。 */
export const RECONCILE_EVERY_MS = 60_000
/** 账单表回看多久：本月与上个月都能看全（62 天 ≥ 任意两个相邻月的天数）。 */
const STATEMENT_DAYS = 62
const DAY_MS = 86_400_000
/** 预算个数与金额的上限：挡明显写错的数（起步值，待定）。一亿美元。 */
export const MAX_BUDGETS = 32
export const MAX_LIMIT = 100_000_000 * 1_000_000
const MAX_PRICE = 1_000_000 * 1_000_000

export type Period = 'day' | 'month'
/** 调用方：界面是 ui，MCP 令牌是 cli:<令牌名>；预算另可写 * 表示所有人合计。 */
export type Caller = string
export type BudgetSetting = { caller: Caller; period: Period; limit: number }

export type Settings = { budgets: BudgetSetting[]; prices: Record<string, PriceSetting> }

/** 一次调用结算后的回执：token 分桶与花费（微美元）。 */
export type Receipt = { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number }

/** 被拒的原因（内核给的，加上 unavailable：账本读不回来）；model 是价目表的键 <供应商>/<模型>，提示里写是哪个模型。 */
export type BillingDenial = (Denial | { reason: 'unavailable' }) & { model: string }

export type Admission = { ok: true; key: string } | { ok: false; denial: BillingDenial }

export type BudgetView = BudgetSetting & { settled: number; inFlight: number }
export type ModelView = {
  key: string
  source: 'builtin' | 'custom' | 'local' | 'none'
  price: PriceSetting | null
  /** 输入、输出单价都有：能调。 */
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
  budgets: BudgetView[]
  inFlight: number
  models: ModelView[]
  statement: StatementView[]
}

export type Meter = {
  begin(request: { caller: Caller; provider: string; model: string; inputBound: number; maxOutput: number }): Admission
  /** 用量认不出（内核报错）回 null：这次调用留在途，到点对账记成 unknown。 */
  settle(key: string, rawUsage: unknown): Receipt | null
  release(key: string): void
  reconcile(): void
  view(inUse: readonly { provider: string; model: string }[]): BillingView
  settings(): Settings
  setBudgets(budgets: readonly BudgetSetting[]): void
  setPrice(key: string, price: PriceSetting | null): void
  close(): void
}

export const isCaller = (value: unknown, allowAll = false): value is Caller =>
  typeof value === 'string' &&
  ((allowAll && value === '*') || value === 'ui' || (value.startsWith('cli:') && TOKEN_NAME.test(value.slice(4))))

const isPeriod = (value: unknown): value is Period => value === 'day' || value === 'month'
const amount = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max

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

/** 本地日的标签（同内核：按时区偏移把毫秒换成 YYYY-MM-DD）。 */
export const dayLabel = (at: number, tzOffsetMin: number) =>
  new Date(at + tzOffsetMin * 60_000).toISOString().slice(0, 10)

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

type Open = { principal: string; reserved: number; startedAt: number }

export function createMeter(options: MeterOptions = {}): Meter {
  const { dir, now = Date.now, tzOffset = localOffset, timer = true, log = () => {}, newKey = randomUUID } = options
  const builtin = { ...BUILTIN_PRICES, ...options.prices }
  const eventsFile = dir ? join(dir, 'events.jsonl') : undefined
  const settingsFile = dir ? join(dir, 'settings.json') : undefined
  let settings: Settings = { budgets: [], prices: {} }
  if (settingsFile && existsSync(settingsFile)) {
    try {
      const parsed = JSON.parse(readFileSync(settingsFile, 'utf8')) as { budgets?: unknown; prices?: unknown }
      const prices: Record<string, PriceSetting> = {}
      if (typeof parsed.prices === 'object' && parsed.prices !== null)
        for (const [key, value] of Object.entries(parsed.prices)) {
          const price = parsePrice(value)
          if (price) prices[key] = price
        }
      settings = { budgets: parseBudgets(parsed.budgets) ?? [], prices }
    } catch (error) {
      log('AI 用量的设置读不出来，按没有预算、没有改价开始', error)
    }
  }

  /** 在途的调用：内核没有出口给「每个预算本期的在途」，这里按事件自己记（Begun 加，结算、释放、对账减）。 */
  const open = new Map<string, Open>()
  const track = (events: readonly KernelEvent[]) => {
    for (const event of events) {
      const key = event.key as string
      if (event.type === 'begun')
        open.set(key, {
          principal: event.principal as string,
          reserved: event.reserved as number,
          startedAt: event.at as number,
        })
      else if (event.type === 'settled' || event.type === 'released' || event.type === 'reconciled') open.delete(key)
    }
  }

  /** 价目表：内置 → 设置里改过的 → 用到的本机模型补 0。版本号只在内容变了时加（重放时接着上一次的版本号）。 */
  const localKeys = new Set<string>()
  let revision = 0
  let lastCatalog = ''

  let kernel: BillingKernel | null = null
  try {
    kernel = (options.kernel ?? createBilling)()
    if (eventsFile && existsSync(eventsFile)) {
      const text = readFileSync(eventsFile, 'utf8')
      const lines = text.split('\n')
      const events: KernelEvent[] = []
      lines.forEach((line, index) => {
        if (!line) return
        try {
          events.push(JSON.parse(line) as KernelEvent)
        } catch (error) {
          // 只有最后一行（后面没有换行）可能是写了一半（进程在 append 中途被杀）：丢掉它；中间坏了就是账本坏了。
          if (index !== lines.length - 1) throw error
          log('AI 用量的账本最后一行写了一半，丢掉它')
        }
      })
      kernel.replay(events)
      track(events)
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
    }
  } catch (error) {
    log('AI 用量的账本读不回来：计量停用，模型调用一律拒绝，直到账本修好', error)
    kernel?.dispose()
    kernel = null
  }

  const append = (events: readonly KernelEvent[]) => {
    track(events)
    if (!eventsFile || events.length === 0) return
    appendFileSync(eventsFile, events.map((event) => `${JSON.stringify(event)}\n`).join(''), 'utf8')
  }
  const commit = <T>(outcome: Outcome<T>): T => {
    append(outcome.events)
    return outcome.value
  }

  const saveSettings = () => {
    if (!settingsFile) return
    const tmp = `${settingsFile}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, ...settings }, null, 2), 'utf8')
    renameSync(tmp, settingsFile)
  }

  const catalogOf = (): Catalog => {
    const models: Record<string, ModelEntry> = {}
    for (const key of localKeys) models[key] = entryOf(LOCAL_PRICE)
    for (const [key, price] of Object.entries({ ...builtin, ...settings.prices })) models[key] = entryOf(price)
    return { revision, models: sorted(models) }
  }
  const syncCatalog = () => {
    if (!kernel) return
    const next = JSON.stringify(catalogOf().models)
    if (next === lastCatalog) return
    revision += 1
    lastCatalog = next
    commit(kernel.loadCatalog(catalogOf()))
  }
  const syncBudgets = (at: number) => {
    if (!kernel) return
    const budgets: Budget[] = settings.budgets.map(({ caller, period, limit }) => ({
      principal: caller,
      period: period === 'day' ? 'Day' : 'Month',
      limit,
    }))
    commit(kernel.setBudgets(budgets, tzOffset(at)))
  }

  if (dir && kernel) mkdirSync(dir, { recursive: true })
  if (kernel) {
    syncCatalog()
    syncBudgets(now())
  }

  const reconcile = () => {
    if (!kernel) return
    const at = now()
    syncBudgets(at)
    const closed = commit(kernel.reconcile(at, RECONCILE_TTL_MS))
    if (closed.length > 0) log(`AI 用量对账：${closed.length} 个调用超过 30 分钟没结算，按占用记成已花费（unknown）`)
  }
  const interval = timer && kernel ? setInterval(reconcile, RECONCILE_EVERY_MS) : null
  interval?.unref?.()

  return {
    begin({ caller, provider, model, inputBound, maxOutput }) {
      const key = modelKey(provider, model)
      if (!kernel) return { ok: false, denial: { reason: 'unavailable', model: key } }
      if (LOCAL_PROVIDERS.has(provider) && !localKeys.has(key)) {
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
      if (admission.status === 'denied') {
        const { status: _status, ...denial } = admission
        return { ok: false, denial: { ...denial, model: key } }
      }
      return { ok: true, key: callKey }
    },
    settle(key, rawUsage) {
      if (!kernel) return null
      try {
        const call = commit(kernel.settle({ key, raw_usage: rawUsage, now: now() }))
        if (call.state.status !== 'settled') return null
        const { usage, cost } = call.state
        return {
          input: usage.input,
          output: usage.output,
          cacheRead: usage.cache_read,
          cacheWrite: usage.cache_write + usage.cache_write_1h,
          cost,
        }
      } catch (error) {
        log('AI 用量：这次调用的用量认不出，留到对账按占用记', error)
        return null
      }
    },
    release(key) {
      if (kernel) commit(kernel.release(key, now()))
    },
    reconcile,
    view(inUse) {
      const at = now()
      const offset = tzOffset(at)
      const today = dayLabel(at, offset)
      const month = today.slice(0, 7)
      const rows: StatementRow[] = kernel ? kernel.statement({ from: at - STATEMENT_DAYS * DAY_MS }) : []
      const used = new Set(inUse.map(({ provider, model }) => modelKey(provider, model)))
      const keys = new Set([...Object.keys(builtin), ...Object.keys(settings.prices), ...localKeys, ...used])
      const inWindow = (label: string, period: Period) => (period === 'day' ? label === today : label.startsWith(month))
      return {
        available: kernel !== null,
        persistent: dir !== undefined,
        budgets: settings.budgets.map((budget) => {
          const mine = (principal: string) => budget.caller === '*' || principal === budget.caller
          return {
            ...budget,
            settled: rows
              .filter((row) => mine(row.principal) && inWindow(row.day, budget.period))
              .reduce((sum, row) => sum + row.cost, 0),
            inFlight: [...open.values()]
              .filter((call) => mine(call.principal) && inWindow(dayLabel(call.startedAt, offset), budget.period))
              .reduce((sum, call) => sum + call.reserved, 0),
          }
        }),
        inFlight: [...open.values()].reduce((sum, call) => sum + call.reserved, 0),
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
            rejected: row.rejected,
            input: row.input,
            output: row.output,
            cacheRead: row.cache_read,
            cacheWrite: row.cache_write + row.cache_write_1h,
            cost: row.cost,
          }))
          .sort((a, b) => b.day.localeCompare(a.day) || a.caller.localeCompare(b.caller)),
      }
    },
    settings: () => settings,
    setBudgets(budgets) {
      settings = { ...settings, budgets: [...budgets] }
      saveSettings()
      syncBudgets(now())
    },
    setPrice(key, price) {
      const prices = { ...settings.prices }
      if (price) prices[key] = price
      else delete prices[key]
      settings = { ...settings, prices }
      saveSettings()
      syncCatalog()
    },
    close() {
      if (interval) clearInterval(interval)
      kernel?.dispose()
      kernel = null
    },
  }
}
