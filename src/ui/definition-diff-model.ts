// SPDX-License-Identifier: AGPL-3.0-only
// 差异视图 DefinitionDiff（#1070）的纯逻辑：把两份定义文本变成统一视图的行，并决定哪些未变化的段折起来。
// 行级差异用 jsdiff 的 diffLines：https://github.com/kpdecker/jsdiff，diff 9.0.0，BSD-3-Clause，
// Copyright (c) 2009-2015 Kevin Decker；作为 npm 依赖用，没有拷贝源码（记在 THIRD_PARTY_NOTICES.md）。
import { diffLines } from 'diff'

export type DiffRowKind = 'ctx' | 'add' | 'del'

export interface DiffRow {
  kind: DiffRowKind
  text: string
  /** 旧文本里的行号；新增行没有。 */
  oldNo?: number
  /** 新文本里的行号；删除行没有。 */
  newNo?: number
}

/** 两边合起来的显示行数超过这个数才折叠未变化的段（#1070 定：不超过就全显示）。 */
export const FOLD_TOTAL_ROWS = 400
/** 连续未变化的段长于这个行数才折（再短，折起来的行数比「展开」按钮本身还不值）。 */
export const FOLD_RUN_MIN = 7
/** 折叠时，段的开头和结尾各留几行上下文。 */
export const FOLD_CONTEXT = 3

/** 定义的来源：字符串原样用；对象（工具定义的 JSON）先 `JSON.stringify(_, null, 2)`，键序按定义原样。 */
export type DefinitionSource = string | object

export function definitionText(source: DefinitionSource): string {
  return typeof source === 'string' ? source : JSON.stringify(source, null, 2)
}

function linesOf(value: string): string[] {
  const lines = value.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** 统一视图的行：未变化的、删除的、新增的，按文本顺序排好，并带上新旧两边的行号。 */
export function diffRows(before: string, after: string): DiffRow[] {
  const rows: DiffRow[] = []
  let oldNo = 1
  let newNo = 1
  // 末尾有没有换行不算一处差异；Windows 的回车换行不算。
  for (const part of diffLines(before, after, { ignoreNewlineAtEof: true, stripTrailingCr: true })) {
    for (const text of linesOf(part.value)) {
      if (part.added) rows.push({ kind: 'add', text, newNo: newNo++ })
      else if (part.removed) rows.push({ kind: 'del', text, oldNo: oldNo++ })
      else rows.push({ kind: 'ctx', text, oldNo: oldNo++, newNo: newNo++ })
    }
  }
  return rows
}

export function diffCounts(rows: readonly DiffRow[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const row of rows) {
    if (row.kind === 'add') added++
    else if (row.kind === 'del') removed++
  }
  return { added, removed }
}

export type DiffItem =
  | { type: 'row'; row: DiffRow; index: number }
  /** 折起来的一段：from 是它在 rows 里的起点（也是展开的键），count 是藏起来的行数。 */
  | { type: 'fold'; from: number; count: number }

/**
 * 决定哪些行显示、哪些折起来。整份差异不超过 FOLD_TOTAL_ROWS 行就全显示；超过时，连续未变化的段只要长于
 * FOLD_RUN_MIN 行，就折成「上 3 行 + 展开 N 行 + 下 3 行」。expanded 里的 from 对应的段保持展开。
 */
export function foldItems(rows: readonly DiffRow[], expanded: ReadonlySet<number> = new Set()): DiffItem[] {
  const items: DiffItem[] = []
  const folding = rows.length > FOLD_TOTAL_ROWS
  let index = 0
  while (index < rows.length) {
    if (!folding || rows[index].kind !== 'ctx') {
      items.push({ type: 'row', row: rows[index], index })
      index++
      continue
    }
    let end = index
    while (end < rows.length && rows[end].kind === 'ctx') end++
    const length = end - index
    if (length <= FOLD_RUN_MIN) {
      for (let i = index; i < end; i++) items.push({ type: 'row', row: rows[i], index: i })
    } else {
      const hiddenFrom = index + FOLD_CONTEXT
      const hiddenTo = end - FOLD_CONTEXT
      for (let i = index; i < hiddenFrom; i++) items.push({ type: 'row', row: rows[i], index: i })
      if (expanded.has(hiddenFrom)) {
        for (let i = hiddenFrom; i < hiddenTo; i++) items.push({ type: 'row', row: rows[i], index: i })
      } else {
        items.push({ type: 'fold', from: hiddenFrom, count: hiddenTo - hiddenFrom })
      }
      for (let i = hiddenTo; i < end; i++) items.push({ type: 'row', row: rows[i], index: i })
    }
    index = end
  }
  return items
}
