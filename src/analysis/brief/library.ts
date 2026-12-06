// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import type { BriefEntry } from './book'
import { sentenceSegments } from './display'
import type { BriefModule } from './doc'
import type { FrozenCite } from './resolve'

// 报告库（#2770，TSP K15、R03）：稿件库里的稿按「模块 + 交易日（+ 品种）」归档，品种详情看一只票的历史，收件箱的「报告库」跨品种筛和搜。
// 归档、查重、筛选、「数据已更新」的判定都在这里，纯函数；存放沿用稿件库（book.ts、idb-port.ts），不另起一套。
// TSP 的报告库是一个 JSON 文件按 created_at 倒序、最多留 50 份（backend/app/services/stock_reports.py、json_report_store.py，
// shy3130/tick-stock-panel@ef7a9c9c，MIT，2026-12-07 读）；我们不设份数上限（IndexedDB 存得下，删由人做），同一天的稿按归档键归在一起。

/**
 * 归档键：同一个键的稿是「同一格、同一天」的几个版本（草稿被新稿替下、接受时数第几版都按它）。
 * 早报、复盘、明日验证是模块 + 交易日；个股分析稿再加品种（同一天不同的票互不相干）。
 */
export const archiveKey = (entry: { module: BriefModule; tradeDate: string; symbol?: string | null }): string =>
  entry.module === 'stock' ? `stock:${entry.tradeDate}:${entry.symbol ?? ''}` : `${entry.module}:${entry.tradeDate}`

/** 还算数的稿（草稿或已接受）：被替下的、退回的留在历史里，不算「已有一份」。 */
const live = (entry: BriefEntry) => entry.state === 'draft' || entry.state === 'accepted'

/**
 * 同一个归档键下最近收的那份还算数的稿：「让 Agent 写」前先问「今天已有一份（几点写的），看那份 / 再写一份」。没有是 null。
 * TSP 同日已有报告时也先问（操作说明书.md 602 行），但只说「已有」；我们写出是几点收的稿（receivedAt）。
 */
export function existingFor(
  entries: readonly BriefEntry[],
  key: { module: BriefModule; tradeDate: string; symbol?: string | null },
): BriefEntry | null {
  const want = archiveKey(key)
  let found: BriefEntry | null = null
  for (const entry of entries)
    if (live(entry) && archiveKey(entry) === want && (!found || entry.receivedAt > found.receivedAt)) found = entry
  return found
}

/** 报告库里排的次序：交易日新的在前，同一天后收的在前。 */
export const byNewest = (a: BriefEntry, b: BriefEntry): number =>
  b.tradeDate.localeCompare(a.tradeDate) || b.receivedAt - a.receivedAt

/** 一只票的历史稿（个股分析），新的在前；被替下、退回的也在（标状态），删掉的才没有。 */
export const historyOf = (entries: readonly BriefEntry[], symbol: string): BriefEntry[] =>
  entries.filter((entry) => entry.module === 'stock' && entry.symbol === symbol).sort(byNewest)

/** 报告库能筛的三类：个股、复盘、早报（明日验证是一条条的条件，在它那一格里看，不进库）。 */
export const LIBRARY_MODULES = ['stock', 'recap', 'morning'] as const satisfies readonly BriefModule[]
export type LibraryModule = (typeof LIBRARY_MODULES)[number]

export type LibraryFilter = {
  /** 交易日的范围（含两头）；null 是不限。 */
  from: string | null
  to: string | null
  /** 只看这几类；空是全部。 */
  modules: readonly LibraryModule[]
  /** 品种：编号的一段或名字的一段；空串是不限。 */
  symbol: string
  /** 搜：句子（填好数以后的）、关注方向、品种名里有这段字的；空串是不限。 */
  query: string
}

export const EMPTY_FILTER: LibraryFilter = { from: null, to: null, modules: [], symbol: '', query: '' }

/** 一份稿画出来的全部文字（填好数以后的句子），搜索按它找。 */
export const entryText = (entry: BriefEntry): string =>
  entry.sections
    .flatMap((section) =>
      section.sentences.map((sentence) =>
        sentenceSegments(sentence.text, sentence.slots, entry.cites)
          .map((segment) => segment.text)
          .join(''),
      ),
    )
    .join('\n')

const fold = (text: string) => text.toLocaleLowerCase('zh-CN')

/** 按条件筛，再按交易日新的在前排。 */
export function filterLibrary(entries: readonly BriefEntry[], filter: LibraryFilter): BriefEntry[] {
  const symbol = fold(filter.symbol.trim())
  const query = fold(filter.query.trim())
  return entries
    .filter((entry) => (LIBRARY_MODULES as readonly string[]).includes(entry.module))
    .filter((entry) => filter.modules.length === 0 || (filter.modules as readonly string[]).includes(entry.module))
    .filter(
      (entry) =>
        (filter.from === null || entry.tradeDate >= filter.from) &&
        (filter.to === null || entry.tradeDate <= filter.to),
    )
    .filter(
      (entry) =>
        symbol === '' || fold(entry.symbol ?? '').includes(symbol) || fold(entry.symbolName ?? '').includes(symbol),
    )
    .filter(
      (entry) =>
        query === '' ||
        [entryText(entry), entry.focus ?? '', entry.symbolName ?? '', entry.symbol ?? ''].some((text) =>
          fold(text).includes(query),
        ),
    )
    .sort(byNewest)
}

// ---- 数据已更新 ----

/** 一处引用现在跟写稿时比：一样、变了（被引的那一行或整表的行数）、那一行没了、取不到（连接没了、取数失败）。 */
export type CiteDrift =
  | { state: 'same'; asOf: number }
  | { state: 'changed'; asOf: number; columns: string[] }
  | { state: 'gone'; asOf: number }
  | { state: 'unknown' }

const keyFieldOf = (spec: DatasetSpec): string | null => spec.fields.find((field) => field.role === 'key')?.name ?? null

const sameCell = (a: unknown, b: unknown) => (a ?? null) === (b ?? null)

/**
 * 写稿时冻结的引用对着现在重取的表：引一行的比那一行里稿用到的列（columns：句子槽位引的那几列；没给就比冻结的那一份里的每一列），
 * 整张表的比行数。只比稿里写出来的数和字：没写出来的列（公告的披露时刻、快照里没引的成交额）变了不算，取表的 asOf 本身也不算。纯函数。
 */
export function citeDrift(
  cite: FrozenCite,
  table: DatasetTable,
  spec: DatasetSpec,
  columns?: readonly string[],
): CiteDrift {
  if (cite.key === null) {
    return table.rows.length === cite.count
      ? { state: 'same', asOf: table.asOf }
      : { state: 'changed', asOf: table.asOf, columns: [] }
  }
  const keyField = keyFieldOf(spec)
  const row = keyField === null ? undefined : table.rows.find((item) => String(item[keyField]) === cite.key)
  if (!row) return { state: 'gone', asOf: table.asOf }
  const compared = columns && columns.length > 0 ? columns : Object.keys(cite.row ?? {})
  const moved = compared.filter((column) => !sameCell(cite.row?.[column], row[column]))
  return moved.length === 0
    ? { state: 'same', asOf: table.asOf }
    : { state: 'changed', asOf: table.asOf, columns: moved }
}

/** 一份稿里每处引用被槽位引了哪几列（只作依据、没进槽位的引用没有列，比的时候比整行）。 */
export function citedColumns(entry: Pick<BriefEntry, 'sections'>): Record<string, string[]> {
  const columns: Record<string, Set<string>> = {}
  for (const section of entry.sections)
    for (const sentence of section.sentences)
      for (const slot of Object.values(sentence.slots))
        if ('column' in slot) (columns[slot.cite] ??= new Set()).add(slot.column)
  return Object.fromEntries(Object.entries(columns).map(([name, set]) => [name, [...set]]))
}

/** 一份稿整体：有一处变了或没了就是「数据已更新」；全都取不到是 unknown（不说没变）。 */
export function entryDrift(drifts: Readonly<Record<string, CiteDrift>>): 'same' | 'changed' | 'unknown' {
  const values = Object.values(drifts)
  if (values.some((drift) => drift.state === 'changed' || drift.state === 'gone')) return 'changed'
  if (values.length > 0 && values.every((drift) => drift.state === 'same')) return 'same'
  return 'unknown'
}
