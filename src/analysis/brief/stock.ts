// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import type { Problem } from '../../i18n/problem'
import type { BriefDoc } from './doc'
import { beijingDate, settledAt } from './judge'
import type { FrozenCite, StoredSection } from './resolve'

// 个股分析稿（#2770，TSP K14）：品种详情里人点「让 Agent 写」，Agent 交 ```katana-brief（module 写 stock），分四节：技术面、基本面、财务、消息面。
// 四节的框架照 TSP（shy3130/tick-stock-panel@ef7a9c9c，MIT）backend/app/services/stock_analyzer.py 的系统提示：技术面为主、基本面与财务作对照、
// 消息面；「没有财务数据时明说、不编」也照它（2026-12-07 读）。只取思路，按我们的稿件格式重写：TSP 让模型自己写数、写结尾的免责声明，
// 我们的数由平台按引用取（resolve.ts），没数据的节与固定结尾由界面写，不靠模型。纯函数。

/** 四节，界面上按这个次序画；节名由界面按它写，模型写的 title 不显示。 */
export const STOCK_PARTS = ['technical', 'fundamental', 'financial', 'news'] as const
export type StockPart = (typeof STOCK_PARTS)[number]

/** 品种编号：600519.XSHG 这种写法（市场包 wire/cn 的约定）。 */
const SYMBOL = /^\d{6}\.(XSHG|XSHE|BJSE)$/

type DatasetUse = {
  dataset: string
  params: (symbol: string, date: string) => Record<string, unknown>
  key: 'symbol' | 'id'
}

/**
 * 每节能引哪些数据集（A 股的标准数据集，编号见市场包的 wire/cn）。key 是引某一行时写什么：symbol 是这只票那一行，id 是公告、快讯的编号。
 * - 技术面：此刻的快照（价、涨跌、换手、量比）、RPS 与 150 日价格位置、当天的涨停池与梯队（A 股特有：几天几板、首封）。
 * - 基本面（估值、行业、题材）：快照里的市值；涨停原因（题材，按日存档）。市盈率、行业这一版没有数据集（快照没有，#462）。
 * - 财务：cn.financials（#2759，按公告日对齐的报表）；没合进来、没有连接提供时这一节由平台写「缺 cn.financials」。
 * - 消息面：上市公司公告（上一个交易日收盘以来）、财经快讯（关联了这只票的）。
 */
export const STOCK_DATASETS: Readonly<Record<StockPart, readonly DatasetUse[]>> = {
  technical: [
    { dataset: 'cn.snapshot', params: () => ({}), key: 'symbol' },
    { dataset: 'cn.rps', params: (_, date) => ({ date }), key: 'symbol' },
    { dataset: 'cn.limitUp', params: (_, date) => ({ date }), key: 'symbol' },
    { dataset: 'cn.ladder', params: (_, date) => ({ date }), key: 'symbol' },
  ],
  fundamental: [
    { dataset: 'cn.snapshot', params: () => ({}), key: 'symbol' },
    { dataset: 'cn.limitUpReasons', params: (_, date) => ({ date }), key: 'symbol' },
  ],
  financial: [{ dataset: 'cn.financials', params: (symbol) => ({ symbol }), key: 'symbol' }],
  news: [
    { dataset: 'cn.announcements', params: () => ({}), key: 'id' },
    { dataset: 'cn.news', params: () => ({}), key: 'id' },
  ],
}

/**
 * 个股分析稿归到哪个交易日、带日期的数据集用哪一天：A 股交易日当天算当天，休市日算上一个交易日；
 * 带日期的数据集（RPS、涨停池、涨停原因）在那天收盘定稿（北京 15:05，judge.ts）之前还在变，用上一个交易日的定稿数。
 */
export function stockDates(now: number): { tradeDate: string; dataDate: string } {
  const today = beijingDate(now)
  const tradeDate = isTradingDay(today, 'cn') ? today : previousTradingDay(today, 'cn')
  return { tradeDate, dataDate: now >= settledAt(tradeDate) ? tradeDate : previousTradingDay(tradeDate, 'cn') }
}

/** 人写的「特别关注的方向」：一行（换行并成空格）、去掉首尾空白；空的是 null。不截断：多长都照存（不变量「不悄悄截断」）。 */
export const normalizeFocus = (text: string | null | undefined): string | null => {
  const line = (text ?? '').replace(/\s+/g, ' ').trim()
  return line === '' ? null : line
}

/** 发给 Agent 的那句话里的机器行：模拟 Agent 按它认（connections/alice-sim.ts）。关注方向另起一行写，不进机器行。 */
export const stockRequestLine = (symbol: string, tradeDate: string): string =>
  `katana-brief module=stock tradeDate=${tradeDate} symbol=${symbol}`

/**
 * 「让 Agent 写」发出去的话：哪只票、哪一天、四节各能引哪些数据集（只列现在有连接提供的；一节一个都没有的写明不用写，平台会写缺什么）、
 * 关注方向、只写状态与条件不给买卖指令（TSP H08；系统提示里同一条，packages/service/src/chat/guardrails.ts）。
 */
export function stockRequest({
  symbol,
  name,
  now,
  focus,
  provided,
}: {
  symbol: string
  name: string
  now: number
  focus: string | null
  provided: (dataset: string) => boolean
}): string {
  const { tradeDate, dataDate } = stockDates(now)
  const titles = partTitles()
  const lines = [
    t`请写 ${name}（${symbol}）${tradeDate} 的个股分析稿，放进 KATANA 的报告库。`,
    t`用 katana-brief 代码块交稿（module 写 stock，symbol 写 ${symbol}），格式见 llms.txt 的「Write briefs」一节：分技术面、基本面、财务、消息面四节，每节的 part 分别写 technical、fundamental、financial、news；句式里不写数字，数都用槽位引数据集里这只票的那一行，由 KATANA 填；每句至少引一处数据，引不上的句子不会显示。`,
    t`只写状态、关键价位、风险与条件情景（「如果……则……」），不写买入、卖出、持有、加减仓这类指令，也不给目标价。`,
    stockRequestLine(symbol, tradeDate),
  ]
  if (focus) lines.push(t`特别关注的方向：${focus}`, `focus=${JSON.stringify(focus)}`)
  for (const part of STOCK_PARTS) {
    const uses = STOCK_DATASETS[part].filter((use) => provided(use.dataset))
    if (uses.length === 0) {
      const missing = STOCK_DATASETS[part].map((use) => use.dataset).join(', ')
      lines.push(
        t`${titles[part]}（${part}）：现在没有可引的数据集（缺 ${missing}），这一节不用写，KATANA 会写明缺什么。`,
      )
      continue
    }
    lines.push(t`${titles[part]}（${part}）可以引：`)
    for (const use of uses)
      lines.push(
        `- ${use.dataset} ${JSON.stringify(use.params(symbol, dataDate))} key=${use.key === 'symbol' ? symbol : 'id'}`,
      )
  }
  return lines.join('\n')
}

/** 四节的名字（界面与 Markdown 共用）。 */
export const partTitles = (): Record<StockPart, string> => ({
  technical: t`技术面`,
  fundamental: t`基本面（估值、行业、题材）`,
  financial: t`财务`,
  news: t`消息面（公告与资讯）`,
})

const symbolLike = (value: unknown): value is string => typeof value === 'string' && SYMBOL.test(value)

/**
 * 稿的结构对不对（parseBrief 认完形状后调）：
 * - 个股分析稿要有 symbol；每节写 part，part 不重复；不带明日验证的条件；引用里出现的品种（键或参数里的 symbol）都是这只票。
 * - 别的模块不许带 symbol、focus、part（写错了模块的稿不能悄悄当成别的用）。
 */
export function stockDocProblems(doc: BriefDoc): Problem[] {
  if (doc.module !== 'stock') {
    if (doc.symbol !== undefined || doc.sections.some((section) => section.part !== undefined))
      return [msg`只有个股分析稿（module 写 stock）才写 symbol 与 part`]
    return []
  }
  const problems: Problem[] = []
  const symbol = doc.symbol
  if (!symbol) problems.push(msg`个股分析稿要写 symbol（哪只票）`)
  if (doc.checks.length > 0) problems.push(msg`个股分析稿不带明日验证的条件`)
  const seen = new Set<string>()
  for (const [index, section] of doc.sections.entries()) {
    const at = index + 1
    if (!section.part) problems.push(msg`第 ${at} 节没写 part（technical、fundamental、financial、news 之一）`)
    else if (seen.has(section.part)) {
      const part = section.part
      problems.push(msg`${part} 这一节写了两次`)
    } else seen.add(section.part)
  }
  if (symbol)
    for (const [name, cite] of Object.entries(doc.cites)) {
      const found = [cite.key, cite.params.symbol].find(
        (value): value is string => symbolLike(value) && value !== symbol,
      )
      if (found !== undefined) {
        problems.push(msg`引用 ${name} 引的是 ${found}，不是这只票`)
      }
    }
  return problems
}

/** 一节在界面上画什么：有句子画句子；没有的说为什么（缺数据集、句子都没显示、Agent 没写）。 */
export type StockPartView =
  | { part: StockPart; kind: 'sentences'; section: StoredSection }
  | { part: StockPart; kind: 'missing'; datasets: readonly string[] }
  | { part: StockPart; kind: 'empty' }

/**
 * 一份个股分析稿的四节，按固定次序：存下来的节名就是 part（book.ts 收稿时写的）。
 * gaps 是收稿时每节缺的数据集（那一节能引的数据集一个都没有连接提供时才有）。
 */
export function stockParts(
  sections: readonly StoredSection[],
  gaps: Readonly<Partial<Record<StockPart, readonly string[]>>>,
): StockPartView[] {
  return STOCK_PARTS.map((part): StockPartView => {
    const section = sections.find((item) => item.title === part)
    if (section && section.sentences.length > 0) return { part, kind: 'sentences', section }
    const missing = gaps[part]
    if (missing && missing.length > 0) return { part, kind: 'missing', datasets: missing }
    return { part, kind: 'empty' }
  })
}

/** 收稿时每节缺的数据集：那一节能引的一个都没有连接提供，就记下那一节的全部（「这节没有数据：缺 X」）。 */
export function stockGaps(provided: (dataset: string) => boolean): Partial<Record<StockPart, string[]>> {
  const gaps: Partial<Record<StockPart, string[]>> = {}
  for (const part of STOCK_PARTS) {
    const uses = STOCK_DATASETS[part]
    if (!uses.some((use) => provided(use.dataset))) gaps[part] = [...new Set(uses.map((use) => use.dataset))]
  }
  return gaps
}

/** 这只票的名字：从冻结的引用里找这只票那一行的名字（快照、RPS、涨停池都有 name）；找不到是 null。 */
export function stockName(symbol: string, cites: Readonly<Record<string, FrozenCite>>): string | null {
  for (const cite of Object.values(cites)) {
    const row = cite.row
    if (row && row.symbol === symbol && typeof row.name === 'string' && row.name !== '') return row.name
  }
  return null
}

/** 稿写于哪个数据时刻：被引的各张表里最早与最晚的 asOf（同一刻就一样）；没有引用是 null。 */
export function dataTimeRange(cites: Readonly<Record<string, FrozenCite>>): { from: number; to: number } | null {
  const times = Object.values(cites).map((cite) => cite.asOf)
  if (times.length === 0) return null
  return { from: Math.min(...times), to: Math.max(...times) }
}
