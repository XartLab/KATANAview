// SPDX-License-Identifier: AGPL-3.0-only
// 重点资讯件的界面整形：cn.keyNews 的行（归并与来源、关键字分层在 data-engine）加上自选与持仓的判定，再做筛选与首屏 Top6 的切分。

import { plainText } from './format'
import type { TableRow } from './table-rows'

/** 判为重点的理由：来源标红、监管关键字、政策关键字（服务给），涉及自选、涉及持仓（这里判）。 */
export type KeyReason = 'flagged' | 'regulation' | 'policy' | 'watchlist' | 'holding'

export type NewsEvent = {
  id: string
  time: number
  firstTime: number
  title: string
  summary: string
  symbols: string[]
  /** 与 symbols 一一对应的公司名（公告带的），不知道的是空。 */
  names: string[]
  sources: string[]
  count: number
  keywords: string[]
  reasons: KeyReason[]
  key: boolean
}

export type MineSymbols = { watchlist: readonly string[]; holdings: readonly string[] }

/** 面板给的 /mine（AnalysisBody）→ 自选与持仓的品种；没给是两张空的。 */
export function mineOf(value: unknown): MineSymbols {
  const mine = value as { watchlist?: unknown; holdings?: unknown } | null | undefined
  const strings = (list: unknown) =>
    Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string' && item !== '') : []
  return { watchlist: strings(mine?.watchlist), holdings: strings(mine?.holdings) }
}

/** 首屏几张卡：复盘吧 Z33「Top6 加更多」。 */
export const KEY_NEWS_TOP = 6

const SERVED: readonly KeyReason[] = ['flagged', 'regulation', 'policy']
const list = (value: unknown, separator: string) => plainText(value).split(separator).filter(Boolean)
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 行 → 事件，加上自选与持仓；顺序照服务给的（新的在前）。 */
export function eventsOf(rows: readonly TableRow[], mine: MineSymbols): NewsEvent[] {
  const watch = new Set(mine.watchlist)
  const hold = new Set(mine.holdings)
  return rows.flatMap((row) => {
    const time = num(row.time)
    const id = plainText(row.id)
    if (time === null || !id) return []
    const symbols = list(row.symbols, ',')
    const names = plainText(row.names).split(',')
    const reasons = list(row.reasons, ',').filter((reason): reason is KeyReason => SERVED.includes(reason as KeyReason))
    if (symbols.some((symbol) => watch.has(symbol))) reasons.push('watchlist')
    if (symbols.some((symbol) => hold.has(symbol))) reasons.push('holding')
    return [
      {
        id,
        time,
        firstTime: num(row.firstTime) ?? time,
        title: plainText(row.title),
        summary: plainText(row.summary),
        symbols,
        names: symbols.map((_, index) => names[index] ?? ''),
        sources: list(row.sources, ','),
        count: num(row.count) ?? 1,
        keywords: list(row.keywords, ','),
        reasons,
        key: reasons.length > 0,
      },
    ]
  })
}

export type KeyNewsFilter = {
  sources?: readonly string[] | null
  keyOnly?: boolean
  mineOnly?: boolean
  text?: string
}

/** 全角半角统一、数字里的千分位逗号去掉、小写：搜索不分这些。 */
const fold = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/(?<=\d),(?=\d)/g, '')
    .toLowerCase()

/** 筛选：来源空是全部；text 在标题、正文、品种代码与名字里找。nameOf 给品种的名字（目录取到的）。 */
export function filterNews(
  events: readonly NewsEvent[],
  filter: KeyNewsFilter,
  nameOf: (symbol: string) => string | undefined = () => undefined,
): NewsEvent[] {
  const sources = filter.sources && filter.sources.length > 0 ? new Set(filter.sources) : null
  const needle = fold(filter.text?.trim() ?? '')
  return events.filter((event) => {
    if (sources && !event.sources.some((source) => sources.has(source))) return false
    if (filter.keyOnly && !event.key) return false
    if (filter.mineOnly && !event.reasons.includes('watchlist') && !event.reasons.includes('holding')) return false
    if (!needle) return true
    const haystack = [
      event.title,
      event.summary,
      ...event.symbols,
      ...event.names,
      ...event.symbols.map((symbol) => nameOf(symbol) ?? ''),
    ]
    return haystack.some((text) => fold(text).includes(needle))
  })
}

/** 首屏与「更多」：重点的前 KEY_NEWS_TOP 条做卡片，其余按时间倒序进更多。 */
export function splitTop(events: readonly NewsEvent[]): { top: NewsEvent[]; more: NewsEvent[] } {
  const sorted = [...events].sort((a, b) => b.time - a.time)
  const top = sorted.filter((event) => event.key).slice(0, KEY_NEWS_TOP)
  const picked = new Set(top)
  return { top, more: sorted.filter((event) => !picked.has(event)) }
}

/** 表上写的来源（news:eastmoney 这样的编号），快讯在前。 */
export function sourcesOf(events: readonly NewsEvent[]): string[] {
  const all = [...new Set(events.flatMap((event) => event.sources))]
  return all.sort((a, b) => Number(b.startsWith('news:')) - Number(a.startsWith('news:')) || a.localeCompare(b))
}
