// SPDX-License-Identifier: AGPL-3.0-only
import type { NewsRow } from '../kit/news/news-data'

// 面板已载入的全部行，按面板记：工具条上的「复制」「导出」读它（工具条不在面板主体里，拿不到主体的状态）。
// 给的是已载入的全部行，不是屏幕上看得见的那些。
const loaded = new Map<string, readonly NewsRow[]>()

export const setLoadedNews = (id: string, rows: readonly NewsRow[] | null) => {
  if (rows === null) loaded.delete(id)
  else loaded.set(id, rows)
}
export const loadedNews = (id: string): readonly NewsRow[] => loaded.get(id) ?? []
