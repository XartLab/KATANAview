// SPDX-License-Identifier: AGPL-3.0-only
import type { GridColumn } from '@katana-ui/react/blocks'
import type { HitRecord, ScanHit } from './scan-model'

// 结果表的行（#3068）：现在命中的行在前（评分排好、截好），今天前面命中、现在不命中的「失效行」接在表尾，
// 按从哪一次扫描起落空分节（DataGrid 的分节标题行写「HH:MM 那次起不再命中」、带个数、能收起）。
// 按列排序时 DataGrid 只在节内排（分节标题不动），所以失效行点了表头也留在表尾，不混进命中的行。

export type ResultRow =
  | { kind: 'hit'; hit: ScanHit }
  | { kind: 'expired'; hit: ScanHit; lastHitAt: number; missedAt: number }
  | { kind: 'section'; missedAt: number }

/** 分节标题行的 id：不会跟品种代码撞上。 */
export const sectionId = (missedAt: number) => `§expired:${missedAt}`
export const rowKey = (row: ResultRow) => (row.kind === 'section' ? sectionId(row.missedAt) : row.hit.symbol)

/** 表里的行：命中的在前，失效的按落空时刻分节（expired 已按时刻新的在前排好），节内按代码。 */
export function resultRows(hits: readonly ScanHit[], expired: readonly (HitRecord & { missedAt: number })[]) {
  const rows: ResultRow[] = hits.map((hit) => ({ kind: 'hit', hit }))
  let section: number | null = null
  for (const record of expired) {
    if (record.missedAt !== section) {
      section = record.missedAt
      rows.push({ kind: 'section', missedAt: record.missedAt })
    }
    rows.push({ kind: 'expired', hit: record.last, lastHitAt: record.lastHitAt, missedAt: record.missedAt })
  }
  return rows
}

/** 品种那一行的读数（分节标题行没有）。 */
export const hitOf = (row: ResultRow): ScanHit | null => (row.kind === 'section' ? null : row.hit)

/**
 * 按一行读数写的列 → 结果表的列：分节标题行不画格子（DataGrid 用标题行盖住整行），排序、复制、导出时给空。
 * csvSection 给了的话，导出时分节标题行在这一列写它（CSV 里能看出下面几行是失效行）。
 */
export function liftColumn(
  column: GridColumn<ScanHit>,
  csvSection?: (row: Extract<ResultRow, { kind: 'section' }>) => string,
): GridColumn<ResultRow> {
  const on =
    <T, E>(read: ((hit: ScanHit) => T) | undefined, empty: E) =>
    (row: ResultRow): T | E => {
      const hit = hitOf(row)
      return hit && read ? read(hit) : empty
    }
  const { value, text, sort, tone, fill, title, cell, render, csv, format, heat, ...rest } = column
  return {
    ...rest,
    ...(value && { value: on(value, undefined) }),
    ...(text && { text: on(text, '') }),
    ...(sort && { sort: on(sort, undefined) }),
    ...(tone && { tone: on(tone, undefined) }),
    ...(fill && { fill: on(fill, undefined) }),
    ...(title && { title: on(title, undefined) }),
    ...(cell && { cell: on(cell, null) }),
    ...(render && { render: on(render, null) }),
    ...(heat && { heat: { domain: heat.domain, ...(heat.rank && { rank: on(heat.rank, undefined) }) } }),
    ...(format && { format: typeof format === 'function' ? (row: ResultRow) => on(format, {})(row) : format }),
    ...((csv || csvSection) && {
      csv: (row: ResultRow) =>
        row.kind === 'section' ? (csvSection?.(row) ?? '') : csv ? csv(row.hit) : (text?.(row.hit) ?? ''),
    }),
  }
}
