import type { Bar } from '@katanaview/chart'
import type { InstrumentInput, LedgerAction, LedgerResult, TradeInput } from '../../ledger/actions'
import type { JournalRow } from '../../ledger/journal'
import { isPeriod, type JournalFilter } from '../../ledger/journal-filter'
import type { CurvePoint, JournalStats } from '../../ledger/journal-stats'
import { D, normalize, parseDec, type Dec } from '../../ledger/num'
import { INSTRUMENT_KINDS, type InstrumentKind, type InstrumentSpec, type Order } from '../../ledger/types'
import type { Settings } from '../kit/types'

// 交易日志面板的纯函数：设置 → 过滤、数字与时间的写法、日志表的排序、补录表单 → 台账动作。
// 参照 ATAS X Trading Journal（2026-10-11 实测，#232）：Journal 页的列与默认排序、New execution 的字段；
// 数字的写法照别的面板（本地时间、等宽数字）。

export const PAGES = [
  ['stats', '统计'],
  ['journal', '日志'],
  ['playbooks', '剧本'],
  ['orders', '委托'],
  ['executions', '成交'],
] as const
export type JournalPage = (typeof PAGES)[number][0]
export const isPage = (value: unknown): value is JournalPage => PAGES.some(([id]) => id === value)

export function filterOf(settings: Settings): JournalFilter {
  const text = (key: string) => (typeof settings[key] === 'string' ? (settings[key] as string) : '')
  const period = settings.period
  return {
    period: isPeriod(period) ? period : 'all',
    from: text('from'),
    to: text('to'),
    account: text('account'),
    instrument: text('instrument'),
    playbook: text('playbook'),
  }
}

export const annualDaysOf = (settings: Settings): number => {
  const value = Number(settings.annualDays)
  return Number.isFinite(value) && value >= 1 ? Math.min(366, Math.floor(value)) : 252
}

// ---- 数字与时间 ----

/** 导出成交的文件名：katana-trades-20261011.csv（本地日期）。 */
export function exportFileName(time: number): string {
  const date = new Date(time)
  return `katana-trades-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}.csv`
}

const MINUS = '−'
const pad = (value: number) => String(value).padStart(2, '0')

/** 十进制字符串 → 带千分位的显示，最多 maxDp 位小数，末尾的零去掉；负号用真正的减号。 */
export function formatAmount(value: string | Dec | null, maxDp = 8): string {
  if (value === null) return '—'
  const number = typeof value === 'string' ? parseDec(value) : value
  if (!number) return '—'
  const text = number.decimalPlaces(maxDp, D.ROUND_HALF_EVEN).toFormat()
  return text.startsWith('-') ? `${MINUS}${text.slice(1)}` : text
}

/** 带正负号的盈亏：+12.5 / −3；零不带号。 */
export function formatPnl(value: string | Dec | null, maxDp = 8): string {
  const text = formatAmount(value, maxDp)
  if (value === null || text === '—') return text
  const number = typeof value === 'string' ? parseDec(value) : value
  return number && number.gt(0) ? `+${text}` : text
}

/** 盈亏的颜色类：涨绿跌红，零不着色。 */
export function pnlClass(value: string | Dec | null): string {
  const number = value === null ? null : typeof value === 'string' ? parseDec(value) : value
  return !number || number.isZero() ? '' : number.gt(0) ? 'is-up' : 'is-down'
}

export const formatPercent = (ratio: number | null, digits = 1): string =>
  ratio === null ? '—' : `${(ratio * 100).toFixed(digits)}%`

/** 比率：保留两位；无穷大写 ∞；没有写 —。 */
export function formatRatio(value: number | null, digits = 2): string {
  if (value === null || Number.isNaN(value)) return '—'
  if (value === Number.POSITIVE_INFINITY) return '∞'
  return value.toFixed(digits)
}

/** 毫秒 → 「1 天 2 小时」「3 小时 5 分」「45 分」「30 秒」，最多两级。 */
export function formatDuration(ms: number | null): string {
  if (ms === null) return '—'
  const total = Math.max(0, Math.round(ms / 1000))
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (days) return hours ? `${days} 天 ${hours} 小时` : `${days} 天`
  if (hours) return minutes ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`
  if (minutes) return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`
  return `${seconds} 秒`
}

/** 本地时间 YYYY-MM-DD HH:MM:SS。 */
export function formatDateTime(time: number | null): string {
  if (time === null) return '—'
  const date = new Date(time)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** 补录表单里 datetime-local 的值（本地时间，到秒）。 */
export function toDateTimeInput(time: number): string {
  return formatDateTime(time).replace(' ', 'T')
}

/** datetime-local 的值 → 毫秒（按本地时区）；不合法 null。 */
export function fromDateTimeInput(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text)
  if (!match) return null
  const [, y, mo, d, h, mi, s] = match
  const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0))
  const same = date.getFullYear() === Number(y) && date.getMonth() === Number(mo) - 1 && date.getDate() === Number(d)
  return same ? date.getTime() : null
}

/** 品种 ref `BTCUSDT.P@binance` 的数据源部分（ATAS 的 Exchange 列）；没有 @ 的是空。 */
export const exchangeOf = (ref: string): string => (ref.includes('@') ? ref.slice(ref.lastIndexOf('@') + 1) : '')

/** 品种 ref 的代码部分。 */
export const codeOf = (ref: string): string => (ref.includes('@') ? ref.slice(0, ref.lastIndexOf('@')) : ref)

export const SIDE_NAMES = { buy: '买入', sell: '卖出' } as const
export const ORDER_TYPE_NAMES = { market: '市价', limit: '限价', stop: '止损', stop_limit: '止损限价' } as const
export const ORDER_STATE_NAMES = {
  working: '挂单中',
  partial: '部分成交',
  filled: '已成交',
  canceled: '已撤销',
  rejected: '已拒绝',
  expired: '已过期',
} as const

export const orderDirection = (order: Pick<Order, 'side' | 'type'>): string =>
  `${SIDE_NAMES[order.side]}${ORDER_TYPE_NAMES[order.type]}`

/** ATAS 的 Price 列写「限价 / 触发价」：没有的那个写 0。 */
export const orderPrice = (order: Pick<Order, 'price' | 'stopPrice'>): string =>
  `${formatAmount(order.price ?? '0')} / ${formatAmount(order.stopPrice ?? '0')}`

// ---- 日志表 ----

export type SortKey = 'open' | 'close' | 'pnl'
export type SortState = { key: SortKey; dir: 'asc' | 'desc' }
/** ATAS 的 Journal 默认按 Open time 排；跟成交表一样新的在前。 */
export const DEFAULT_SORT: SortState = { key: 'open', dir: 'desc' }

/** 缺开仓时间的行（缺数据、均价法之外）按平仓时间排在一起。 */
const sortValue = (row: JournalRow, key: SortKey): number => {
  if (key === 'close') return row.closeTime
  if (key === 'pnl') return row.pnl === null ? Number.NEGATIVE_INFINITY : Number(row.pnl)
  return row.openTime ?? row.closeTime
}

export function sortRows(rows: readonly JournalRow[], sort: SortState): JournalRow[] {
  const sign = sort.dir === 'asc' ? 1 : -1
  return [...rows].sort(
    (a, b) =>
      sign * (sortValue(a, sort.key) - sortValue(b, sort.key)) ||
      sign * (a.closeTime - b.closeTime) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  )
}

/** 统计页显示哪一种币种：设置里选的（还在）优先，否则行数最多的那组（statsByCurrency 已按行数排）。 */
export function pickStats(groups: readonly JournalStats[], currency: string): JournalStats | null {
  return groups.find((g) => g.currency === currency) ?? groups[0] ?? null
}

// ---- 补录（New execution，字段照 ATAS：Account、Instrument、Time、Direction、Price、Volume） ----

export type ExecutionForm = {
  /** 账户 id，或 NEW_ACCOUNT。 */
  account: string
  newAccountName: string
  newAccountCurrency: string
  /** 品种 ref。 */
  instrument: string
  /** 品种不在台账里时要填的规格。 */
  kind: InstrumentKind
  base: string
  quote: string
  tickSize: string
  contractSize: string
  qtyStep: string
  /** datetime-local 的值（本地时间）。 */
  time: string
  side: 'buy' | 'sell'
  price: string
  qty: string
  fee: string
  feeCurrency: string
  note: string
}
export const NEW_ACCOUNT = '__new'

export type ExecutionPlan = {
  newAccount: { name: string; currency: string } | null
  accountId: string
  instrument: InstrumentInput | null
  trade: TradeInput
}

export type KnownLedger = {
  accountIds: ReadonlySet<string>
  instruments: ReadonlyMap<string, Pick<InstrumentSpec, 'ref'>>
}

/** 表单 → 要做的几步。只检查表单本身填没填、写得对不对；价位、步长、未来时间这些台账规则由台账动作校验并返回原因。 */
export function planExecution(
  form: ExecutionForm,
  known: KnownLedger,
): { ok: true; plan: ExecutionPlan } | { ok: false; message: string } {
  const newAccount = form.account === NEW_ACCOUNT
  if (newAccount && (!form.newAccountName.trim() || !form.newAccountCurrency.trim()))
    return { ok: false, message: '新账户要有名字和币种' }
  if (!newAccount && !known.accountIds.has(form.account)) return { ok: false, message: '选一个账户' }
  const ref = form.instrument.trim()
  if (!ref) return { ok: false, message: '填品种' }
  const time = fromDateTimeInput(form.time)
  if (time === null) return { ok: false, message: '时间不是合法的日期时间' }
  const price = normalize(form.price.trim())
  const qty = normalize(form.qty.trim())
  if (price === null || !parseDec(price)?.gt(0)) return { ok: false, message: '价格要大于 0（写成普通小数，如 100.5）' }
  if (qty === null || !parseDec(qty)?.gt(0)) return { ok: false, message: '数量要大于 0（写成普通小数，如 0.01）' }
  const fee = form.fee.trim() === '' ? null : normalize(form.fee.trim())
  if (form.fee.trim() !== '' && (fee === null || parseDec(fee)!.lt(0)))
    return { ok: false, message: '手续费要是不小于 0 的数' }
  if (fee !== null && !parseDec(fee)!.isZero() && !form.feeCurrency.trim())
    return { ok: false, message: '手续费要写币种' }

  let instrument: InstrumentInput | null = null
  if (!known.instruments.has(ref)) {
    if (!INSTRUMENT_KINDS.includes(form.kind)) return { ok: false, message: '选品种的种类' }
    if (!form.base.trim() || !form.quote.trim()) return { ok: false, message: '台账里还没有这个品种：填基础币和计价币' }
    instrument = {
      ref,
      kind: form.kind,
      base: form.base.trim(),
      quote: form.quote.trim(),
      tickSize: form.tickSize.trim() || '0',
      contractSize: form.contractSize.trim() || '1',
      qtyStep: form.qtyStep.trim() || '0',
    }
  }
  return {
    ok: true,
    plan: {
      newAccount: newAccount ? { name: form.newAccountName.trim(), currency: form.newAccountCurrency.trim() } : null,
      accountId: newAccount ? '' : form.account,
      instrument,
      trade: {
        instrument: ref,
        side: form.side,
        qty,
        price,
        time,
        fees:
          fee !== null && !parseDec(fee)!.isZero()
            ? [{ kind: 'commission', amount: fee, currency: form.feeCurrency.trim() }]
            : [],
        note: form.note.trim(),
      },
    },
  }
}

/**
 * 按顺序做：新账户 → 新品种 → 成交。哪一步被台账拒了就停在那里，返回原因（已建的账户、品种留着，不回滚）。
 * created 是这一趟新建出来的账户 id，调用的一方把表单改成选它，重试才不会再建一个。
 */
export function runExecution(
  plan: ExecutionPlan,
  act: (action: LedgerAction) => LedgerResult,
): { result: LedgerResult; created: string | null } {
  let accountId = plan.accountId
  let created: string | null = null
  if (plan.newAccount) {
    const made = act({ type: 'account.create', name: plan.newAccount.name, currency: plan.newAccount.currency })
    if (!made.ok) return { result: made, created }
    if (!made.id) return { result: { ok: false, message: '没建出账户' }, created }
    accountId = made.id
    created = made.id
  }
  if (plan.instrument) {
    const spec = act({ type: 'instrument.upsert', spec: plan.instrument })
    if (!spec.ok) return { result: spec, created }
  }
  return { result: act({ type: 'trade.add', account: accountId, trades: [plan.trade] }), created }
}

// ---- 绩效曲线 ----

export type CurveMode = 'cumulative' | 'daily'
const DAY = 86_400_000

/** 累计：在第一个交易日前一天补一个 0 的起点，曲线从零起；每日：一天一根，起点 0、终点当天净盈亏。 */
export function performanceBars(points: readonly CurvePoint[], mode: CurveMode): Bar[] {
  const bar = (time: number, open: number, close: number): Bar => ({
    time,
    open,
    high: Math.max(open, close),
    low: Math.min(open, close),
    close,
    volume: 0,
  })
  if (points.length === 0) return []
  if (mode === 'cumulative') {
    return [
      bar(points[0].time - DAY, 0, 0),
      ...points.map((p) => bar(p.time, p.equity.toNumber(), p.equity.toNumber())),
    ]
  }
  let previous = 0
  return points.map((p) => {
    const value = p.equity.toNumber()
    const day = bar(p.time, 0, value - previous)
    previous = value
    return day
  })
}
