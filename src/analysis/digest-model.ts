// SPDX-License-Identifier: AGPL-3.0-only
import { themesOfReasons } from '@katanaview/market/cn-themes'
import { CN_DIGEST_THEMES } from '@katanaview/market/wire/cn/digest'
import { plainText } from './format'
import type { TableRow } from './table-rows'

// 「每日数据汇总」与「今昨对比」的界面模型（#2681，复盘吧 Z104 / Z41）：由 cn.dailyDigest 的一张表（query 已把 % 列换成小数）算表格的行、
// 今天对上一交易日的差值与好坏、复制导出的文字与通达信 .blk。纯函数，不碰 DOM 与数据源。

/** 最近几个交易日：20、60、120。依据：推导——约一个月、一个季度、半年的交易日数（A 股一年约 242 个交易日，÷ 12、÷ 4、÷ 2 取整到 20 的倍数）。 */
export const DIGEST_WINDOWS = ['20', '60', '120'] as const
export type DigestWindow = (typeof DIGEST_WINDOWS)[number]

export type DigestTheme = { name: string; count: number | null }

export type DigestRow = {
  date: string
  rising: number | null
  unchanged: number | null
  falling: number | null
  limitUp: number | null
  limitDown: number | null
  broken: number | null
  /** 小数（0.2 是 20%），下同。 */
  brokenRate: number | null
  sealRate: number | null
  maxStreak: number | null
  prevLimitUpChange: number | null
  amount: number | null
  amountChange: number | null
  newHigh100: number | null
  newLow100: number | null
  shChange: number | null
  szChange: number | null
  cybChange: number | null
  emotionScore: number | null
  themes: DigestTheme[]
  missing: string | null
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * 表的行 → 汇总行，按日期从早到晚；through 给了（复盘往日选的交易日）就只留那天及以前的（PIT：服务已经按终点截过，这里再守一道，
 * 定时重取回来的表万一带了更晚的日子也不画）。
 */
export function digestRows(rows: readonly TableRow[], through?: string | null): DigestRow[] {
  const out: DigestRow[] = []
  for (const row of rows) {
    const date = plainText(row.date)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (through && date > through)) continue
    const themes: DigestTheme[] = []
    for (let k = 1; k <= CN_DIGEST_THEMES; k++) {
      const name = typeof row[`theme${k}`] === 'string' ? (row[`theme${k}`] as string) : ''
      if (name) themes.push({ name, count: num(row[`theme${k}Count`]) })
    }
    out.push({
      date,
      rising: num(row.rising),
      unchanged: num(row.unchanged),
      falling: num(row.falling),
      limitUp: num(row.limitUp),
      limitDown: num(row.limitDown),
      broken: num(row.broken),
      brokenRate: num(row.brokenRate),
      sealRate: num(row.sealRate),
      maxStreak: num(row.maxStreak),
      prevLimitUpChange: num(row.prevLimitUpChange),
      amount: num(row.amount),
      amountChange: num(row.amountChange),
      newHigh100: num(row.newHigh100),
      newLow100: num(row.newLow100),
      shChange: num(row.shChange),
      szChange: num(row.szChange),
      cybChange: num(row.cybChange),
      emotionScore: num(row.emotionScore),
      themes,
      missing: typeof row.missing === 'string' && row.missing ? row.missing : null,
    })
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/** 一列的数在这几行里的范围（强度淡底用）；不到两个数是 null（只有一个数没有强弱可比）。 */
export function columnDomain(rows: readonly DigestRow[], key: keyof DigestRow): readonly [number, number] | null {
  let low = Infinity
  let high = -Infinity
  let count = 0
  for (const row of rows) {
    const value = num(row[key])
    if (value === null) continue
    count++
    low = Math.min(low, value)
    high = Math.max(high, value)
  }
  return count >= 2 && high > low ? [low, high] : null
}

/**
 * 今昨对比的一项：higher 是「数变大算变好还是变差」——better 变大是变好（涨停、上涨家数、连板高度、温度、赚钱效应、指数涨幅），
 * worse 变大是变差（跌停、下跌家数、炸板率），neutral 只给方向不判好坏（成交额：放量可能是普涨也可能是恐慌出逃，单看量判不了）。
 */
export type CompareHigher = 'better' | 'worse' | 'neutral'
export type CompareKind = 'count' | 'percent' | 'amount' | 'score'
export type CompareMetric = { key: keyof DigestRow; kind: CompareKind; higher: CompareHigher }

/** 今昨对比里比哪几项、按什么次序：先指数（大盘方向），再量能、宽度、涨跌停结构、高度与温度。 */
export const COMPARE_METRICS: readonly CompareMetric[] = [
  { key: 'shChange', kind: 'percent', higher: 'better' },
  { key: 'szChange', kind: 'percent', higher: 'better' },
  { key: 'cybChange', kind: 'percent', higher: 'better' },
  { key: 'amount', kind: 'amount', higher: 'neutral' },
  { key: 'rising', kind: 'count', higher: 'better' },
  { key: 'falling', kind: 'count', higher: 'worse' },
  { key: 'limitUp', kind: 'count', higher: 'better' },
  { key: 'limitDown', kind: 'count', higher: 'worse' },
  { key: 'brokenRate', kind: 'percent', higher: 'worse' },
  { key: 'maxStreak', kind: 'count', higher: 'better' },
  { key: 'prevLimitUpChange', kind: 'percent', higher: 'better' },
  { key: 'emotionScore', kind: 'score', higher: 'better' },
]

export type CompareVerdict = 'better' | 'worse' | 'flat' | 'neutral'
export type CompareItem = CompareMetric & {
  today: number | null
  before: number | null
  /** 今天 − 昨天；任一边缺是 null。百分比项是小数之差（0.005 是 0.5 个百分点）。 */
  delta: number | null
  /** 成交额的相对变化（今天 ÷ 昨天 − 1），别的项是 null。 */
  ratio: number | null
  /** 差值是 null 时也是 null（判不了）。 */
  verdict: CompareVerdict | null
}

/** 比较时差多少以内当没变：浮点误差。百分比是小数，十万分之一以下（0.001 个百分点）当相等；家数与分数是整数，不受影响。 */
const EPSILON = 1e-9

export function compareItems(today: DigestRow | null, before: DigestRow | null): CompareItem[] {
  return COMPARE_METRICS.map((metric) => {
    const a = today ? num(today[metric.key]) : null
    const b = before ? num(before[metric.key]) : null
    const delta = a !== null && b !== null ? a - b : null
    const ratio = metric.kind === 'amount' && a !== null && b !== null && b > 0 ? a / b - 1 : null
    let verdict: CompareVerdict | null = null
    if (delta !== null) {
      if (Math.abs(delta) <= EPSILON) verdict = 'flat'
      else if (metric.higher === 'neutral') verdict = 'neutral'
      else verdict = delta > 0 === (metric.higher === 'better') ? 'better' : 'worse'
    }
    return { ...metric, today: a, before: b, delta, ratio, verdict }
  })
}

/** 一句话的总评：几项变好、几项变差（判不了的、中性的不算）。 */
export function compareTally(items: readonly CompareItem[]): { better: number; worse: number; unknown: number } {
  return {
    better: items.filter((item) => item.verdict === 'better').length,
    worse: items.filter((item) => item.verdict === 'worse').length,
    unknown: items.filter((item) => item.verdict === null).length,
  }
}

/** 今天与上一交易日：表里最后两行（已按日期排好）。只有一行时昨天是 null。 */
export function lastTwo(rows: readonly DigestRow[]): { today: DigestRow | null; before: DigestRow | null } {
  return { today: rows.at(-1) ?? null, before: rows.length >= 2 ? rows.at(-2)! : null }
}

/**
 * 通达信自定义板块 .blk 的文字：一行一只，7 位 = 市场位 + 6 位代码，沪 1、深 0、北交所 2（2 待核对）。认法同自选导入（panels/watchlist/import-codes.ts）
 * 的「通达信 .blk」一条（出处：通达信 T0002/blocknew 下自定义板块文件的常见样式，没有拿到官方格式说明）。Windows 换行。认不出交易所的代码不写进去，
 * 返回里列出来（不悄悄丢）。
 */
export function blkText(symbols: readonly string[]): { text: string; skipped: string[] } {
  const lines: string[] = []
  const skipped: string[] = []
  const market: Record<string, string> = { XSHG: '1', XSHE: '0', BJSE: '2' }
  for (const symbol of symbols) {
    const match = /^(\d{6})\.(XSHG|XSHE|BJSE)$/.exec(symbol)
    if (!match) {
      skipped.push(symbol)
      continue
    }
    const line = `${market[match[2]!]}${match[1]}`
    if (!lines.includes(line)) lines.push(line)
  }
  return { text: lines.length > 0 ? `${lines.join('\r\n')}\r\n` : '', skipped }
}

/** 涨停原因表里带这个题材的票（原因按「+」拆、整名对上：用 cn.themes 归并题材的同一个拆法 themesOfReasons，标签上的只数与这里列出的票对得上）。 */
export function themeMembers(
  rows: readonly TableRow[],
  theme: string,
): { symbol: string; name: string; streak: string; firstSealedAt: number | null }[] {
  const out: { symbol: string; name: string; streak: string; firstSealedAt: number | null }[] = []
  for (const row of rows) {
    if (!themesOfReasons(plainText(row.reasons)).includes(theme)) continue
    const symbol = plainText(row.symbol)
    if (!symbol) continue
    out.push({
      symbol,
      name: plainText(row.name) || symbol,
      streak: plainText(row.streakLabel),
      firstSealedAt: num(row.firstSealedAt),
    })
  }
  return out.sort((a, b) => (a.firstSealedAt ?? Infinity) - (b.firstSealedAt ?? Infinity))
}
