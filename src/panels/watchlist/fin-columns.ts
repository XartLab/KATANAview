// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import {
  finReading,
  type FinCell,
  type FinReading,
  type FinReadingKey,
  type FinSource,
} from '@katanaview/market/cn-fin-reading'
import type { CnFinancials } from '../kit/use-cn-financials'
import type { CnReportType } from '@katanaview/market/wire/cn/financials'
import type { Instrument } from '@katanaview/market/instruments'
import { METRIC_CARDS, reportTypeName, toneOfShown } from '../../analysis/financials-model'
import { withColumnGroup } from '../kit/column-groups'
import type { ColumnSpec } from '../kit/types'

// 自选「财务」一组列（#2851，TSP C07 / W06 的财务组）：列的定义、格里写什么、悬停卡写什么。数从市场包 cn-fin-reading.ts 来，这里只管字。
// 十列照 TSP frontend/src/lib/watchlist-columns.ts 的财务组（ee36b0f，MIT，2026-12-15 读）：默认都不显示，列设置里成一组「财务」。
// 位数按列固定（同一列的小数点对齐、跳价时位数不跳）：EPS 三位小数（小盘股的 EPS 常在 0.0x 元，两位会抹成 0.01），其余两位；
// 负数用真正的减号 −（同财务分析表，analysis/financials-model.ts 的 numberText）。同比两列跟涨跌配色上色，其余不上色。

/** A 股股票的交易所：只有它们有上市公司财报。 */
const ASHARE_VENUES: readonly string[] = ['XSHG', 'XSHE', 'BJSE']

/**
 * 这只品种为什么没有财务列（null 是有：A 股股票）。venue 是品种的交易所，instrument 是品种目录里的它（没取到目录是 undefined）。
 * 板块只有股票有（服务端 symbols.ts 的 toInstrument，ETF、指数不给），所以没有板块的 A 股品种不是股票。
 */
export function finIneligible(
  venue: string | null,
  instrument: Pick<Instrument, 'kind' | 'board'> | undefined,
): string | null {
  if (venue === null || !ASHARE_VENUES.includes(venue)) return t`只有 A 股股票有上市公司财报，这只不是 A 股`
  if (!instrument) return t`品种目录里还没有这只（数据源没连，或目录还没取到），认不出是不是股票`
  if (instrument.kind === 'fund') return t`ETF 与基金没有上市公司财报`
  if (instrument.kind === 'convertible') return t`可转债没有上市公司财报`
  if (!instrument.board) return t`只有股票有财报：指数、基金没有`
  return null
}

/**
 * 一行的财务读数，或为什么没有（悬停卡写它）。shown 是财务列有没有显示着；why 是 finIneligible 的结果。
 * 先判资格再看取数状态：列表里一只 A 股股票都没有时取数是 off，但 ETF、非 A 股、目录没到的格照样要写各自的原因，
 * 同一只品种的说明不随列表里有没有别的 A 股而变（#2854 Codex 评审）。
 */
export function finRowState(
  shown: boolean,
  why: string | null,
  fin: Pick<CnFinancials, 'status' | 'reason' | 'date' | 'tables'>,
  ref: string,
  price: number | null,
): { fin?: FinReading; finWhy?: string } {
  if (!shown) return {}
  if (why) return { finWhy: why }
  if (fin.status === 'off') return {}
  if (fin.status === 'unavailable') return fin.reason ? { finWhy: fin.reason } : {}
  const table = fin.tables.get(ref)
  if (!table) return { finWhy: t`正在取财务报表…` }
  if ('reason' in table) return { finWhy: table.reason }
  return { fin: finReading(table.reports, price, fin.date) }
}

/** 列的编号就是读数的编号（cn-fin-reading.ts 的 FIN_READING_KEYS）。 */
const GROUP = msg({ message: '财务', context: '自选列分组' })

/** 自选「列」设置里的财务组：默认不显示，宽度够写「−1,234.56%」。 */
export const FIN_COLUMN_SPECS: ColumnSpec[] = withColumnGroup(GROUP, [
  { id: 'eps', label: msg`EPS`, width: 72, align: 'right', visible: false },
  { id: 'bps', label: msg`BPS`, width: 72, align: 'right', visible: false },
  { id: 'roe', label: msg`ROE`, width: 72, align: 'right', visible: false },
  { id: 'peTtm', label: msg`PE(TTM)`, width: 80, align: 'right', visible: false },
  { id: 'pb', label: msg`PB`, width: 64, align: 'right', visible: false },
  { id: 'grossMargin', label: msg`毛利率`, width: 76, align: 'right', visible: false },
  { id: 'netMargin', label: msg`净利率`, width: 76, align: 'right', visible: false },
  { id: 'revenueYoy', label: msg`营收同比`, width: 84, align: 'right', visible: false },
  { id: 'netIncomeParentYoy', label: msg`净利同比`, width: 84, align: 'right', visible: false },
  { id: 'debtRatio', label: msg`负债率`, width: 76, align: 'right', visible: false },
])

const MINUS = '−'
const grouped = (text: string) => text.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** 固定位数：千分位、负数用 −，signed 的正数带 +；写出来是零的不带符号。 */
function fixed(value: number, digits: number, signed = false): string {
  const [int, frac] = Math.abs(value).toFixed(digits).split('.')
  const body = frac === undefined ? grouped(int) : `${grouped(int)}.${frac}`
  if (!/[1-9]/.test(body)) return body
  return value < 0 ? `${MINUS}${body}` : signed ? `+${body}` : body
}

type Kind = 'perShare3' | 'perShare' | 'times' | 'ratio' | 'change'
const KIND: Record<FinReadingKey, Kind> = {
  eps: 'perShare3',
  bps: 'perShare',
  roe: 'ratio',
  peTtm: 'times',
  pb: 'times',
  grossMargin: 'ratio',
  netMargin: 'ratio',
  revenueYoy: 'change',
  netIncomeParentYoy: 'change',
  debtRatio: 'ratio',
}

/** 一个数怎么写（不带单位，单位在卡上写）。 */
export function finValueText(key: FinReadingKey, value: number): string {
  switch (KIND[key]) {
    case 'perShare3':
      return fixed(value, 3)
    case 'perShare':
    case 'times':
      return fixed(value, 2)
    case 'ratio':
      return `${fixed(value * 100, 2)}%`
    case 'change':
      return `${fixed(value * 100, 2, true)}%`
  }
}

/** 一格的字与颜色：亏损的 PE 写「亏损」，别的空格写「—」；同比按写出来的正负上色（0.00% 不上色）。 */
export function finCellText(key: FinReadingKey, cell: FinCell): { text: string; tone?: 'up' | 'down'; muted?: true } {
  if (cell.value === null) return cell.reason === 'loss' ? { text: t`亏损`, muted: true } : { text: '—' }
  const text = finValueText(key, cell.value)
  if (KIND[key] !== 'change') return { text }
  const tone = toneOfShown(cell.value, text)
  return tone ? { text, tone } : { text }
}

/** 卡上的全名与口径（EPS 等九项同「财务分析」的指标卡，PE(TTM)、PB 是这里加的）。 */
function titleOf(key: FinReadingKey): { name: string; basis: string } {
  if (key === 'peTtm')
    return {
      name: t`市盈率 PE(TTM)`,
      basis: t`价 ÷ 近四个季度归母净利每股；近四季 = 最新一期累计 + 去年年报 − 去年同期累计，每股按最新一期总股本`,
    }
  if (key === 'pb') return { name: t`市净率 PB`, basis: t`价 ÷ 最新一期每股净资产` }
  const card = METRIC_CARDS.find((item) => item.id === key)
  return { name: `${card?.label() ?? key}`, basis: card?.title() ?? '' }
}

function unitOf(key: FinReadingKey): string {
  switch (KIND[key]) {
    case 'perShare3':
    case 'perShare':
      return t`元 / 股`
    case 'times':
      return t`倍`
    case 'ratio':
    case 'change':
      return '%'
  }
}

const periodText = (source: FinSource, type?: CnReportType): string => {
  const kind = type ?? typeOf(source.periodEnd)
  const name = `${source.periodEnd.slice(0, 4)} ${kind ? reportTypeName(kind) : ''}`.trim()
  return source.revised ? t`${name}（${source.periodEnd}，更正版）` : t`${name}（${source.periodEnd}）`
}
const typeOf = (periodEnd: string): CnReportType | null => {
  const monthDay = periodEnd.slice(5)
  return monthDay === '03-31'
    ? 'q1'
    : monthDay === '06-30'
      ? 'h1'
      : monthDay === '09-30'
        ? 'q3'
        : monthDay === '12-31'
          ? 'annual'
          : null
}
const periodShort = (periodEnd: string): string => {
  const type = typeOf(periodEnd)
  return `${periodEnd.slice(0, 4)} ${type ? reportTypeName(type) : periodEnd}`
}

const yoyKey = (key: FinReadingKey) => KIND[key] === 'change'

/** 空着的原因（卡上的一句）。 */
export function finReasonText(key: FinReadingKey, cell: FinCell): string {
  const missing = (cell.missingPeriods ?? []).map(periodShort).join(t({ message: '、', context: '清单分隔符' }))
  switch (cell.reason) {
    case 'noReports':
      return t`这一天之前还没有公告过的报告（新股，或数据源里没有）`
    case 'loss':
      return t`近四个季度归母净利合计 ≤ 0，亏损时不写市盈率`
    case 'ttmIncomplete':
      return t`拼不齐近四个季度：缺 ${missing}（上市不足四个季度，或那一期没公告）`
    case 'noPrice':
      return t`还没有价格：数据源没连，或者还没推过来`
    case 'negativeBase':
      return key === 'pb'
        ? t`每股净资产为负（资不抵债），不算市净率`
        : yoyKey(key)
          ? t`去年同期为负，同比不算`
          : t`分母为负，不算`
    case 'zeroBase':
      return key === 'pb' ? t`每股净资产为零，不算市净率` : yoyKey(key) ? t`去年同期为零，同比不算` : t`分母为零，不算`
    case 'missing':
      if (missing) return t`去年同期没公告：${missing}`
      return yoyKey(key) ? t`本期或去年同期的报告里没有这个数` : t`这一期的报告里没有这个数`
    default:
      return ''
  }
}

/** 悬停卡：标题、值、几行「名：值」、补充的话。 */
export type FinTip = { name: string; value: string; rows: [string, string][]; notes: string[] }

/** 没有读数的格（不是 A 股股票、没连、取不到、还在取）的悬停卡：名字、口径与为什么空。 */
export function finTipMissing(key: FinReadingKey, why: string): FinTip {
  const { name, basis } = titleOf(key)
  return {
    name,
    value: '—',
    rows: [
      [t`单位`, unitOf(key)],
      [t`口径`, basis],
    ],
    notes: [why],
  }
}

/**
 * 一格的悬停卡。reading 是这只票这天的读数，price 是算 PE、PB 用的价（自选行的现价）。
 * 写：报告期、公告日（次一交易日起生效）、单位与口径、空的原因、比应披露期旧的提醒；PE 另写近四季怎么拼的、合计多少。
 */
export function finTip(key: FinReadingKey, reading: FinReading, price: number | null): FinTip {
  const cell = reading.cells[key]
  const { name, basis } = titleOf(key)
  const shown = finCellText(key, cell)
  const rows: [string, string][] = []
  const notes: string[] = []
  const latest = reading.latest
  if (latest) {
    rows.push([t`报告期`, periodText(latest, latest.reportType)])
    rows.push([t`公告日`, t`${latest.announceDate}（次一交易日起算进来）`])
  }
  if (cell.sources.length > 1) {
    // 一期一行，日子写在前（「公告 2026-03-30 · 2025 年报」）：窄卡与英文里折行只折在后面的空格处，不断在日期中间（第一到三轮看图）。
    const used = cell.sources
      .slice(1)
      .map((source) =>
        source.revised
          ? t`公告 ${source.announceDate} · ${periodShort(source.periodEnd)}（更正）`
          : t`公告 ${source.announceDate} · ${periodShort(source.periodEnd)}`,
      )
    rows.push([t`还用到`, used.join('\n')])
  }
  if (cell.ttm) {
    rows.push([t`近四季归母净利`, t`${fixed(cell.ttm.netIncomeParent / 1e8, 2)} 亿元`])
    if (cell.ttm.perShare !== null) rows.push([t`每股`, t`${fixed(cell.ttm.perShare, 3)} 元`])
  }
  if ((key === 'peTtm' || key === 'pb') && price !== null && cell.reason !== 'loss')
    rows.push([t`价`, reading.date ? t`${fixed(price, 2)}（自选行现价，${reading.date}）` : fixed(price, 2)])
  rows.push([t`单位`, unitOf(key)])
  rows.push([t`口径`, basis])
  if (cell.value === null) {
    const why = finReasonText(key, cell)
    if (why) notes.push(why)
  }
  if (cell.derived) notes.push(t`上游没给，按报表推算`)
  if (reading.stale && reading.due)
    notes.push(t`报告期比最新应披露的 ${periodShort(reading.due)} 旧：法定截止日已过，还没看到公告`)
  if (reading.date) notes.push(t`按 ${reading.date} 对齐：只算这天之前公告的报告，回放与拨时钟时不看后来的公告`)
  return { name, value: shown.text, rows, notes }
}
