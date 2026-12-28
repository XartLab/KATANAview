// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  canon,
  dec,
  normalize,
  parseDec,
  ZERO,
  type Fee,
  FEE_KINDS,
  type FeeKind,
  type FileMeta,
  type InstrumentInput,
  type InstrumentSpec,
  type Money,
  type Trade,
  type TradeInput,
} from '@katanaview/ledger'

// CSV 导入与导出（决策记录 0014）。解析用 papaparse（懒加载，点「导入」才加载；dynamicTyping 关掉，所有格子都是字符串，
// 币安的订单号超过 2^53，让库转成数字会悄悄变错）；写出自己写（引号、换行、公式注入）。
// 外部格式用「列映射」：一个 profile 声明认哪些列名、时区、品种怎么命名。第一版：自家格式 + 币安 U 本位永续成交。
// 币安的列名凭官方文档与导出文件的记忆写成，**待用真实导出文件核对**（2026-10-11 本会话读不到币安的文档页）。

export type CsvProfile = 'katana' | 'binance-um'
export const CSV_PROFILES: readonly { id: CsvProfile; name: string; defaultTimeZone: string }[] = [
  {
    id: 'katana',
    get name() {
      return t`KATANA 台账（自家格式）`
    },
    defaultTimeZone: 'UTC',
  },
  {
    id: 'binance-um',
    get name() {
      return t`币安 U 本位永续成交`
    },
    defaultTimeZone: 'UTC',
  },
]

export const KATANA_CSV_VERSION = 1
const KATANA_MARK = `# katana-ledger v${KATANA_CSV_VERSION} trades`

export type ParsedImport = {
  rows: TradeInput[]
  instruments: InstrumentInput[]
  file: FileMeta
  /** 有任何一条错误就不要提交：import.commit 是整批要么全进要么全不进。 */
  errors: string[]
  warnings: string[]
  /** 文件里交易所自己报的已实现盈亏合计（币安的 Realized Profit），只给人对照，不采用。 */
  reportedPnl: Money[]
}

// ---- 时区 ----

const FIXED = /^(?:UTC|Z|([+-])(\d{2}):?(\d{2}))$/

function localParts(utc: number, zone: string): number[] {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utc))
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  return [get('year'), get('month'), get('day'), get('hour'), get('minute'), get('second')]
}

const offsetAt = (utc: number, zone: string): number => {
  const p = localParts(utc, zone)
  return Date.UTC(p[0], p[1] - 1, p[2], p[3], p[4], p[5]) - Math.floor(utc / 1000) * 1000
}

/**
 * 「年-月-日 时:分:秒」按给定时区读成 UTC 毫秒。时区可以是 UTC、+08:00 这样的固定偏移，或 Asia/Shanghai 这样的 IANA 名字。
 * 夏令时切换那一小时里本地时间不存在或出现两次，返回错误让用户确认，不猜。
 */
export function parseLocalTime(textValue: string, zone: string): number | string {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(textValue.trim())
  if (!match) return t`时间「${textValue}」不是 年-月-日 时:分:秒`
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number)
  const ms = match[7] ? Number(match[7].padEnd(3, '0')) : 0
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms)
  const fixed = FIXED.exec(zone)
  if (fixed) {
    const offset = fixed[1] ? (fixed[1] === '+' ? 1 : -1) * (Number(fixed[2]) * 60 + Number(fixed[3])) * 60_000 : 0
    return asUtc - offset
  }
  try {
    const candidates = new Set([offsetAt(asUtc - 86_400_000, zone), offsetAt(asUtc + 86_400_000, zone)])
    const valid: number[] = []
    for (const offset of candidates) {
      const utc = asUtc - offset
      const p = localParts(utc, zone)
      if (p[0] === year && p[1] === month && p[2] === day && p[3] === hour && p[4] === minute && p[5] === second)
        valid.push(utc)
    }
    if (valid.length === 1) return valid[0]
    return valid.length === 0
      ? t`时间「${textValue}」在 ${zone} 的夏令时切换里不存在，请改用固定偏移（如 +08:00）`
      : t`时间「${textValue}」在 ${zone} 出现两次（夏令时切回），请改用固定偏移（如 +08:00）`
  } catch {
    return t`不认识的时区「${zone}」（写 UTC、+08:00 或 Asia/Shanghai 这样的名字）`
  }
}

// ---- 读 ----

/** 文件字节 → 文字：先按 UTF-8 严格读，不是 UTF-8 就报错，让用户选 GBK（A 股对账单常见）。 */
export function decodeCsvBytes(bytes: ArrayBuffer, encoding: 'utf-8' | 'gbk' = 'utf-8'): string | { error: string } {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    const name = encoding.toUpperCase()
    return { error: t`文件不是 ${name} 编码，换一种编码试试` }
  }
}

const unguard = (value: string): string => (/^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value)

async function readTable(source: string): Promise<{ headers: string[]; records: string[][]; mark: string | null }> {
  const stripped = source.replace(/^﻿/, '')
  const firstBreak = stripped.indexOf('\n')
  const first = (firstBreak < 0 ? stripped : stripped.slice(0, firstBreak)).trim()
  const mark = first.startsWith('#') ? first : null
  const body = mark ? (firstBreak < 0 ? '' : stripped.slice(firstBreak + 1)) : stripped
  const { default: Papa } = await import('papaparse')
  const parsed = Papa.parse<string[]>(body, { header: false, dynamicTyping: false, skipEmptyLines: 'greedy' })
  const rows = parsed.data
  return { headers: (rows[0] ?? []).map((cell) => cell.trim()), records: rows.slice(1), mark }
}

export function detectProfile(headers: readonly string[], mark: string | null = null): CsvProfile | null {
  if (mark?.startsWith('# katana-ledger')) return 'katana'
  const lower = headers.map((header) => header.toLowerCase())
  return lower.includes('symbol') && (lower.includes('date(utc)') || lower.includes('time')) && lower.includes('side')
    ? 'binance-um'
    : null
}

const BINANCE_QUOTES = ['USDT', 'USDC', 'FDUSD', 'BUSD']

function binanceInstrument(symbol: string): { ref: string; base: string; quote: string } | null {
  const upper = symbol.trim().toUpperCase()
  const quote = BINANCE_QUOTES.find((candidate) => upper.endsWith(candidate) && upper.length > candidate.length)
  return quote ? { ref: `${upper}-PERP.BINANCE`, base: upper.slice(0, -quote.length), quote } : null
}

function pick(headers: string[], names: string[]): number {
  const lower = headers.map((header) => header.toLowerCase())
  for (const name of names) {
    const index = lower.indexOf(name)
    if (index >= 0) return index
  }
  return -1
}

const MAX_ERRORS = 20

function finish(entries: { trade: TradeInput; index: number }[], base: Omit<ParsedImport, 'rows'>): ParsedImport {
  // 文件是新→旧排的就倒过来：同一毫秒内的先后保持交易所的次序
  const desc = entries.length > 1 && entries[0].trade.time > entries[entries.length - 1].trade.time
  const order = entries.map((entry) => ({ ...entry, index: desc ? -entry.index : entry.index }))
  order.sort((a, b) => a.trade.time - b.trade.time || a.index - b.index)
  return { ...base, rows: order.map((entry) => entry.trade) }
}

// 币安列名待用真实导出文件核对：下面的列名（date(utc)、symbol 等）来自公开文档与社区样例，没有拿到真实文件验证过。
// 解析和导入预览里的「列映射」读同一张表，两边不会各认各的。
const BINANCE_COLUMNS = [
  {
    key: 'time',
    get label() {
      return t`时间`
    },
    names: ['date(utc)', 'time', 'date'],
    required: true,
  },
  {
    key: 'symbol',
    get label() {
      return t`品种`
    },
    names: ['symbol'],
    required: true,
  },
  {
    key: 'side',
    get label() {
      return t`方向`
    },
    names: ['side'],
    required: true,
  },
  {
    key: 'price',
    get label() {
      return t`价格`
    },
    names: ['price'],
    required: true,
  },
  {
    key: 'qty',
    get label() {
      return t`数量`
    },
    names: ['quantity', 'qty'],
    required: true,
  },
  {
    key: 'fee',
    get label() {
      return t`手续费`
    },
    names: ['fee', 'commission'],
    required: false,
  },
  {
    key: 'feeCoin',
    get label() {
      return t`手续费币种`
    },
    names: ['fee coin', 'commissionasset', 'fee currency'],
    required: false,
  },
  {
    key: 'pnl',
    get label() {
      return t`交易所算的已实现盈亏（只对照，不采用）`
    },
    names: ['realized profit', 'realizedpnl'],
    required: false,
  },
  {
    key: 'execId',
    get label() {
      return t`成交号`
    },
    names: ['id', 'trade id', 'tradeid'],
    required: false,
  },
  {
    key: 'orderId',
    get label() {
      return t`订单号`
    },
    names: ['orderid', 'order id'],
    required: false,
  },
  {
    key: 'maker',
    get label() {
      return t`做市 / 吃单`
    },
    names: ['maker'],
    required: false,
  },
  {
    key: 'positionSide',
    get label() {
      return t`仓位方向`
    },
    names: ['positionside'],
    required: false,
  },
] as const

const KATANA_COLUMNS = [
  {
    key: 'instrument',
    get label() {
      return t`品种`
    },
    required: true,
  },
  {
    key: 'kind',
    get label() {
      return t`类别`
    },
    required: true,
  },
  {
    key: 'side',
    get label() {
      return t`方向`
    },
    required: true,
  },
  {
    key: 'qty',
    get label() {
      return t`数量`
    },
    required: true,
  },
  {
    key: 'price',
    get label() {
      return t`价格`
    },
    required: true,
  },
  {
    key: 'time_utc',
    get label() {
      return t`时间（UTC）`
    },
    required: true,
  },
  {
    key: 'fees',
    get label() {
      return t`手续费`
    },
    required: true,
  },
  {
    key: 'exec_id',
    get label() {
      return t`成交号`
    },
    required: false,
  },
  {
    key: 'order_id',
    get label() {
      return t`订单号`
    },
    required: false,
  },
  {
    key: 'note',
    get label() {
      return t`备注`
    },
    required: false,
  },
] as const

/** 一个字段在文件里对上了哪一列（column 为 null：文件里没有这一列）。 */
export type ColumnMapping = { field: string; column: string | null; required: boolean }

/** 导入预览：表头、认出的格式、字段 → 文件列的对应、前几行原样。不解析成交，不碰台账。 */
export type CsvPreview = {
  headers: string[]
  profile: CsvProfile | null
  mapping: ColumnMapping[]
  sample: string[][]
  rows: number
}

export function describeMapping(profile: CsvProfile, headers: readonly string[]): ColumnMapping[] {
  if (profile === 'katana')
    return KATANA_COLUMNS.map((entry) => ({
      field: entry.label,
      column: headers.includes(entry.key) ? entry.key : null,
      required: entry.required,
    }))
  return BINANCE_COLUMNS.map((entry) => {
    const index = pick([...headers], [...entry.names])
    return { field: entry.label, column: index >= 0 ? headers[index] : null, required: entry.required }
  })
}

export async function previewCsv(source: string, profile?: CsvProfile, sampleRows = 5): Promise<CsvPreview> {
  const { headers, records, mark } = await readTable(source)
  const chosen = profile ?? detectProfile(headers, mark)
  return {
    headers,
    profile: chosen,
    mapping: chosen ? describeMapping(chosen, headers) : [],
    sample: records.slice(0, sampleRows),
    rows: records.length,
  }
}

// 币安 U 本位永续成交
function parseBinance(headers: string[], records: string[][], zone: string, fileName: string): ParsedImport {
  const column = Object.fromEntries(
    BINANCE_COLUMNS.map((entry) => [entry.key, pick(headers, [...entry.names])]),
  ) as Record<(typeof BINANCE_COLUMNS)[number]['key'], number>
  const errors: string[] = []
  const warnings: string[] = []
  const missing = (['time', 'symbol', 'side', 'price', 'qty'] as const).filter((key) => column[key] < 0)
  if (missing.length) {
    const list = missing.join(t`、`)
    return {
      rows: [],
      instruments: [],
      file: { name: fileName, rows: 0, profile: 'binance-um', timeZone: zone },
      errors: [t`缺列：${list}（认的列名：Date(UTC)、Symbol、Side、Price、Quantity、Fee、Fee Coin）`],
      warnings,
      reportedPnl: [],
    }
  }
  const specs = new Map<string, InstrumentInput>()
  const entries: { trade: TradeInput; index: number }[] = []
  let reported = ZERO
  let reportedCurrency = ''
  records.forEach((record, index) => {
    const row = index + 2
    const where = t`第 ${row} 行`
    const fail = (message: string) => {
      if (errors.length < MAX_ERRORS) errors.push(t`${where}：${message}`)
    }
    const cell = (i: number) => (i >= 0 ? (record[i] ?? '').trim() : '')
    const instrument = binanceInstrument(cell(column.symbol))
    if (!instrument) {
      const raw = cell(column.symbol)
      return fail(t`「${raw}」不是 U 本位永续的代码（币安 USDT / USDC 计价）`)
    }
    const rawTime = cell(column.time)
    const time = /^\d{12,}$/.test(rawTime) ? Number(rawTime) : parseLocalTime(rawTime, zone)
    if (typeof time === 'string') return fail(time)
    const side = cell(column.side).toLowerCase()
    if (side !== 'buy' && side !== 'sell') {
      const rawSide = cell(column.side)
      return fail(t`Side「${rawSide}」不是 BUY 或 SELL`)
    }
    const price = normalize(cell(column.price).replace(/,/g, ''))
    const qty = normalize(cell(column.qty).replace(/,/g, ''))
    if (price === null || qty === null) return fail(t`Price 或 Quantity 不是数字`)
    const fees: Fee[] = []
    const feeText = cell(column.fee).replace(/,/g, '')
    if (feeText !== '') {
      const [amountText, unit] = feeText.split(/\s+/)
      const amount = normalize(amountText)
      const currency = cell(column.feeCoin) || unit || instrument.quote
      if (amount === null) return fail(t`手续费「${feeText}」不是数字`)
      if (!parseDec(amount)!.isZero()) fees.push({ kind: 'commission', amount, currency })
    }
    const pnlText = normalize(cell(column.pnl).replace(/,/g, ''))
    if (pnlText !== null) {
      reported = reported.plus(dec(pnlText))
      reportedCurrency = instrument.quote
    }
    if (!specs.has(instrument.ref))
      specs.set(instrument.ref, { ref: instrument.ref, kind: 'linear', base: instrument.base, quote: instrument.quote })
    const maker = cell(column.maker).toLowerCase()
    const positionSide = cell(column.positionSide).toLowerCase()
    entries.push({
      index,
      trade: {
        instrument: instrument.ref,
        side,
        qty,
        price,
        time,
        execId: cell(column.execId) || null,
        orderId: cell(column.orderId) || null,
        fees,
        liquidity: maker === 'true' ? 'maker' : maker === 'false' ? 'taker' : null,
        positionSide: positionSide === 'long' || positionSide === 'short' ? positionSide : null,
      },
    })
  })
  if (column.execId < 0)
    warnings.push(t`这份文件没有成交号，去重靠「品种、时间、方向、价格、数量」；重复导入同一份文件仍会被认出来`)
  warnings.push(t`文件里没有最小价位，跳数暂时算不出；在台账里补上品种规格后才有`)
  return finish(entries, {
    instruments: [...specs.values()],
    file: { name: fileName, rows: records.length, profile: 'binance-um', timeZone: zone },
    errors,
    warnings,
    reportedPnl: reportedCurrency ? [{ currency: reportedCurrency, amount: canon(reported) }] : [],
  })
}

function parseFees(value: string): Fee[] | null {
  if (value === '') return []
  const out: Fee[] = []
  for (const part of value.split(';')) {
    const [kind, amount, currency] = part.split(':')
    const normalized = normalize(amount)
    if (!(FEE_KINDS as readonly string[]).includes(kind) || normalized === null || !currency) return null
    out.push({ kind: kind as FeeKind, amount: normalized, currency })
  }
  return out
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/

function parseKatana(headers: string[], records: string[][], mark: string | null, fileName: string): ParsedImport {
  const base = {
    instruments: [],
    file: { name: fileName, rows: 0, profile: 'katana', timeZone: 'UTC' },
    warnings: [],
    reportedPnl: [],
  }
  const version = /^# katana-ledger v(\d+) trades$/.exec(mark ?? '')
  if (!version || Number(version[1]) !== KATANA_CSV_VERSION) {
    const shown = mark ?? t`没有版本行`
    return {
      ...base,
      rows: [],
      errors: [t`不认识的格式版本「${shown}」，这份代码读 v${KATANA_CSV_VERSION}；请用写出它的那一版重新导出`],
    }
  }
  const col = (name: string) => headers.indexOf(name)
  const need = ['instrument', 'kind', 'side', 'qty', 'price', 'time_utc', 'fees']
  const lack = need.filter((name) => col(name) < 0)
  if (lack.length) {
    const list = lack.join(t`、`)
    return { ...base, rows: [], errors: [t`缺列：${list}`] }
  }
  const errors: string[] = []
  const specs = new Map<string, InstrumentInput>()
  const entries: { trade: TradeInput; index: number }[] = []
  records.forEach((record, index) => {
    const cell = (name: string) => unguard((record[col(name)] ?? '').trim())
    const row = index + 3
    const where = t`第 ${row} 行`
    const fail = (message: string) => {
      if (errors.length < MAX_ERRORS) errors.push(t`${where}：${message}`)
    }
    const timeText = cell('time_utc')
    if (!ISO.test(timeText)) return fail(t`time_utc「${timeText}」不是 ISO 8601（以 Z 结尾的 UTC）`)
    const fees = parseFees(cell('fees'))
    if (fees === null) return fail(t`fees 的写法是 类别:金额:币种，多项用分号隔开`)
    const instrument = cell('instrument')
    if (!specs.has(instrument) && col('inst_kind') >= 0)
      specs.set(instrument, {
        ref: instrument,
        kind: cell('inst_kind') as InstrumentSpec['kind'],
        base: cell('inst_base'),
        quote: cell('inst_quote'),
        tickSize: cell('tick_size') || '0',
        contractSize: cell('contract_size') || '1',
        qtyStep: cell('qty_step') || '0',
      })
    entries.push({
      index,
      trade: {
        instrument,
        kind: cell('kind') === 'opening' ? 'opening' : 'fill',
        side: cell('side') as 'buy' | 'sell',
        qty: cell('qty'),
        price: cell('price'),
        time: Date.parse(timeText),
        execId: cell('exec_id') || null,
        orderId: cell('order_id') || null,
        fees,
        liquidity: (cell('liquidity') || null) as 'maker' | 'taker' | null,
        positionSide: (cell('position_side') || null) as TradeInput['positionSide'],
        effectHint: (cell('effect_hint') || null) as 'open' | 'close' | null,
        note: cell('note'),
        playbookId: cell('playbook') || null,
      },
    })
  })
  return finish(entries, {
    instruments: [...specs.values()],
    file: { name: fileName, rows: records.length, profile: 'katana', timeZone: 'UTC' },
    errors,
    warnings: [],
    reportedPnl: [],
  })
}

/** 解析一份 CSV 文本。profile 不给就按表头 / 版本行认；认不出来是错误。 */
export async function parseCsv(
  source: string,
  options: { fileName: string; profile?: CsvProfile; timeZone?: string },
): Promise<ParsedImport> {
  const { headers, records, mark } = await readTable(source)
  const profile = options.profile ?? detectProfile(headers, mark)
  const zone = options.timeZone ?? 'UTC'
  const empty = (error: string): ParsedImport => ({
    rows: [],
    instruments: [],
    file: { name: options.fileName, rows: 0, profile: profile ?? '?', timeZone: zone },
    errors: [error],
    warnings: [],
    reportedPnl: [],
  })
  if (!profile) return empty(t`认不出这份文件的格式（支持：KATANA 台账、币安 U 本位永续成交）`)
  if (headers.length === 0) return empty(t`文件是空的`)
  return profile === 'katana'
    ? parseKatana(headers, records, mark, options.fileName)
    : parseBinance(headers, records, zone, options.fileName)
}

// ---- 写 ----

export const EXPORT_COLUMNS = [
  'id',
  'account',
  'instrument',
  'kind',
  'side',
  'qty',
  'price',
  'time_utc',
  'seq',
  'exec_id',
  'order_id',
  'fees',
  'liquidity',
  'position_side',
  'effect_hint',
  'note',
  'playbook',
  'inst_kind',
  'inst_base',
  'inst_quote',
  'tick_size',
  'contract_size',
  'qty_step',
] as const

/** 用户可控的文字格子：以 = + - @ 开头会被表格软件当公式，前面补一个单引号（读回来时去掉）。 */
const guard = (value: string): string => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value)

const quote = (cell: string): string => (/[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)

export function exportTradesCsv(
  trades: readonly Trade[],
  context: { accountName: (accountId: string) => string; spec: (instrument: string) => InstrumentSpec | undefined },
): string {
  const lines = [KATANA_MARK, EXPORT_COLUMNS.join(',')]
  for (const trade of trades) {
    const spec = context.spec(trade.instrument)
    const cells: Record<(typeof EXPORT_COLUMNS)[number], string> = {
      id: trade.id,
      account: guard(context.accountName(trade.accountId)),
      instrument: guard(trade.instrument),
      kind: trade.kind,
      side: trade.side,
      qty: trade.qty,
      price: trade.price,
      time_utc: new Date(trade.time).toISOString(),
      seq: String(trade.seq),
      exec_id: guard(trade.execId ?? ''),
      order_id: guard(trade.orderId ?? ''),
      fees: trade.fees.map((fee) => `${fee.kind}:${fee.amount}:${fee.currency}`).join(';'),
      liquidity: trade.liquidity ?? '',
      position_side: trade.positionSide ?? '',
      effect_hint: trade.effectHint ?? '',
      note: guard(trade.note),
      playbook: guard(trade.playbookId ?? ''),
      inst_kind: spec?.kind ?? '',
      inst_base: spec?.base ?? '',
      inst_quote: spec?.quote ?? '',
      tick_size: spec?.tickSize ?? '',
      contract_size: spec?.contractSize ?? '',
      qty_step: spec?.qtyStep ?? '',
    }
    lines.push(EXPORT_COLUMNS.map((name) => quote(cells[name])).join(','))
  }
  // 开头的 BOM 让 Excel 按 UTF-8 打开中文备注
  return `﻿${lines.join('\n')}\n`
}
