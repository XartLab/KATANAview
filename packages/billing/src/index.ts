// SPDX-License-Identifier: MIT
// katana-billing（upstream/，来历见 README.md）编成的 WebAssembly 的加载器：JSON 进、JSON 出，出口见 upstream/src/wasm.rs。
// 内核只算账与判门：不碰网络、文件、时钟；每次状态变化交回事件，宿主存下来，重启时 replay 重放。钱是整数微美元（µUSD）。
// 宿主把 .wasm 的字节交进来（不给就用内嵌的那份，见 wasm-inline.ts）；这里不碰 DOM 与 Node 内置，服务与浏览器加载同一份。
// 用法与规矩照 upstream/README.md；下面的类型照 upstream/src 里 serde 的形状写（字段名是蛇形，照内核原样，不改名）。
import { WASM_BASE64 } from './wasm-inline.ts'

export type Period = 'Day' | 'Month'

/** principal 为 '*' 是所有调用方合计。limit 是微美元。 */
export type Budget = { principal: string; period: Period; limit: number }

/** 每百万 token 多少微美元。输入、输出缺一个（null）就是没定价：有预算管到这次调用时 begin 拒绝，没有预算管到就放行、不计费；缓存单价缺了内核按各家的上界补。 */
export type ModelEntry = {
  input: number | null
  output: number | null
  cache_read?: number | null
  cache_write?: number | null
  cache_write_1h?: number | null
  /** 这个模型一次最多输出多少 token：占用按 min(调用给的 max_output, 它) 算。必须是正数。 */
  max_output: number
}

export type Catalog = { revision: number; models: Record<string, ModelEntry> }

/** 互斥的五桶：input 不含任何缓存；cache_write 是 5 分钟写，cache_write_1h 是 1 小时写。 */
export type Usage = { input: number; output: number; cache_read: number; cache_write: number; cache_write_1h: number }

export type Price = Usage

export type CallState =
  | { status: 'in_flight' }
  | { status: 'settled'; usage: Usage; cost: number; at: number }
  /** 没有价的调用：记了用量，费用没算（不是 0 元）。 */
  | { status: 'settled_unpriced'; usage: Usage; at: number }
  | { status: 'released'; at: number }
  /** 超时没结算，按占用记成已花费。 */
  | { status: 'unknown'; at: number }

export type Call = {
  key: string
  principal: string
  model: string
  catalog_revision: number
  /** 没定价（且没有预算管到它）的调用没有价，占用为 0。 */
  price: Price | null
  input_bound: number
  max_output: number
  reserved: number
  started_at: number
  state: CallState
}

export type Denial =
  | { reason: 'unknown_model' }
  | { reason: 'unpriced' }
  | {
      reason: 'budget_exceeded'
      /** 第几个预算（setBudgets 交的顺序）。 */
      budget: number
      principal: string
      period: Period
      limit: number
      settled: number
      in_flight: number
      requested: number
      short_by: number
    }

export type Admission = ({ status: 'granted' } & Call) | ({ status: 'denied' } & Denial)

/** 内核交回的事件：宿主原样存、原样重放，不解读（type 字段区分种类）。 */
export type KernelEvent = { type: string } & Record<string, unknown>

/** 每个预算在当前窗口里的已结算与在途（微美元）。 */
export type BudgetStatus = {
  index: number
  principal: string
  period: Period
  limit: number
  settled: number
  in_flight: number
}

export type Outcome<T> = { value: T; events: KernelEvent[] }

/** 一个调用方、一个模型、一个本地日的汇总；在途与已释放的不计入 calls。 */
export type StatementRow = {
  principal: string
  model: string
  day: string
  calls: number
  unknown: number
  rejected: number
  /** 没有价的已结算调用数：token 计入，费用不计。 */
  unpriced: number
  input: number
  output: number
  cache_read: number
  cache_write: number
  cache_write_1h: number
  cost: number
}

export type BeginRequest = {
  key: string
  principal: string
  model: string
  /** 输入侧 token 数的上界。 */
  input_bound: number
  max_output: number
  now: number
}

/** usage 是归一好的五桶，raw_usage 是各家回包里的 usage 原样（TanStack AI 的 TokenUsage、Anthropic、OpenAI、Ollama 都认）；二选一。 */
export type SettleRequest = { key: string; now: number } & ({ usage: Usage } | { raw_usage: unknown })

export type BillingKernel = {
  loadCatalog(catalog: Catalog): Outcome<null>
  setBudgets(budgets: readonly Budget[], tzOffsetMin: number): Outcome<null>
  /** 用全部事件重建内核（之前的状态丢掉）。回重建出几个调用，和内核现行的账本版本（新账本第一条写 `{type:'ledger',version}`）。账本版本不认识或内容坏了抛 BillingError，kind 区分。 */
  replay(events: readonly KernelEvent[]): { calls: number; version: number }
  begin(request: BeginRequest): Outcome<Admission>
  settle(request: SettleRequest): Outcome<Call>
  release(key: string, now: number): Outcome<Call>
  /** 知道调用已经结束却拿不到最终用量：立刻按占用全额记成 unknown。 */
  abandon(key: string, now: number): Outcome<Call>
  /** 每个预算（setBudgets 交的顺序）本期的已用与在途，和所有在途占用的合计。 */
  budgetStatus(now: number): { budgets: BudgetStatus[]; inFlightTotal: number }
  /** 开始超过 ttlMs 还在途的调用记成 unknown（按占用记花费）。 */
  reconcile(now: number, ttlMs: number): Outcome<Call[]>
  /** from、to 按调用开始时间过滤，左闭右开（毫秒）。 */
  statement(query?: { from?: number; to?: number }): StatementRow[]
  dispose(): void
}

/** invalid：这次调用的参数不对（JSON 不对、未知的调用键、用量认不出……）；corrupt：账本内容坏了；unsupported_version：账本版本这个内核不认识。message 是内核的原话。 */
export type BillingErrorKind = 'invalid' | 'corrupt' | 'unsupported_version'

export class BillingError extends Error {
  override name = 'BillingError'
  readonly kind: BillingErrorKind
  constructor(message: string, kind: BillingErrorKind = 'invalid') {
    super(message)
    this.kind = kind
  }
}

// 服务的类型环境（lib ES2023 + @types/node）里没有 WebAssembly 的命名空间：只写这里用到的形状，从 globalThis 取（同 packages/service/src/research/script-thread.ts 的做法）。
type Exports = {
  memory: { buffer: ArrayBuffer }
  kb_alloc(len: number): number
  kb_free(pointer: number, len: number): void
  kb_engine_new(): number
  kb_engine_drop(handle: number): void
  kb_out_ptr(handle: number): number
  kb_out_len(handle: number): number
} & Record<Op, (handle: number, pointer: number, len: number) => number>
type Wasm = {
  Module: new (bytes: Uint8Array) => object
  Instance: new (module: object, imports: object) => { exports: unknown }
}

type Op =
  | 'kb_load_catalog'
  | 'kb_set_budgets'
  | 'kb_replay'
  | 'kb_begin'
  | 'kb_settle'
  | 'kb_release'
  | 'kb_abandon'
  | 'kb_budget_status'
  | 'kb_reconcile'
  | 'kb_statement'

/** 内嵌的那份 .wasm（wasm/katana_billing.wasm 的 base64）。 */
export function inlineWasm(): Uint8Array {
  const text = atob(WASM_BASE64)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i)
  return bytes
}

/** 同步建一个内核（.wasm 约 320 KB，同步编译够快）。内核不要任何宿主导入。 */
export function createBilling(bytes: Uint8Array = inlineWasm()): BillingKernel {
  const wasm = (globalThis as unknown as { WebAssembly: Wasm }).WebAssembly
  const w = new wasm.Instance(new wasm.Module(bytes), {}).exports as Exports
  const handle = w.kb_engine_new()
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  let live = true

  const call = <T>(op: Op, input: unknown): T => {
    if (!live) throw new BillingError('billing kernel disposed')
    const data = input === undefined ? new Uint8Array(0) : encoder.encode(JSON.stringify(input))
    const pointer = data.length > 0 ? w.kb_alloc(data.length) : 0
    if (data.length > 0) new Uint8Array(w.memory.buffer, pointer, data.length).set(data)
    const status = w[op](handle, pointer, data.length)
    if (data.length > 0) w.kb_free(pointer, data.length)
    const out = new Uint8Array(w.memory.buffer, w.kb_out_ptr(handle), w.kb_out_len(handle))
    const result = JSON.parse(decoder.decode(out)) as T & { error?: string; kind?: BillingErrorKind }
    if (status !== 0) throw new BillingError(String(result.error), result.kind)
    return result
  }

  return {
    loadCatalog: (catalog) => call('kb_load_catalog', catalog),
    setBudgets: (budgets, tzOffsetMin) => call('kb_set_budgets', { budgets, tz_offset_min: tzOffsetMin }),
    replay: (events) => call('kb_replay', events),
    begin: (request) => call('kb_begin', request),
    settle: (request) => call('kb_settle', request),
    release: (key, now) => call('kb_release', { key, now }),
    abandon: (key, now) => call('kb_abandon', { key, now }),
    budgetStatus(now) {
      const { budgets, in_flight_total } = call<{ budgets: BudgetStatus[]; in_flight_total: number }>(
        'kb_budget_status',
        { now },
      )
      return { budgets, inFlightTotal: in_flight_total }
    },
    reconcile: (now, ttlMs) => call('kb_reconcile', { now, ttl: ttlMs }),
    statement: (query = {}) => call<{ rows: StatementRow[] }>('kb_statement', query).rows,
    dispose() {
      if (!live) return
      live = false
      w.kb_engine_drop(handle)
    },
  }
}
