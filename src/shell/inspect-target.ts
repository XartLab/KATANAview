// SPDX-License-Identifier: AGPL-3.0-only

// 检查模式下，右键点在哪条文案上（#1513，规格 #1460 实现决定 5）：伪语言把每条文案显示成 ⟦#哈希⟧ 或 ⟦显式 id⟧（src/i18n/inspect.ts），
// 从点中的文字里把这个标记认回 id。纯函数；怎么取点中的文字和偏移在 InspectContextMenu.tsx。

const LABEL = /⟦(#?)([^⟧\s]+)⟧/g

/** 一段文字里所有 ⟦…⟧ 标记，id 已去掉哈希前的 #。 */
export function labelsIn(text: string): { id: string; start: number; end: number }[] {
  return [...text.matchAll(LABEL)].map((match) => ({
    id: match[2],
    start: match.index,
    end: match.index + match[0].length,
  }))
}

/** 点中的是哪一条：给了字符偏移就取覆盖它的那个标记（没覆盖到取最近的）；没有偏移时只有一条才认。 */
export function pickLabel(text: string, offset: number | null): string | null {
  const labels = labelsIn(text)
  if (labels.length === 0) return null
  if (offset === null) return labels.length === 1 ? labels[0].id : null
  const hit = labels.find((label) => offset >= label.start && offset <= label.end)
  if (hit) return hit.id
  const distance = (label: { start: number; end: number }) =>
    Math.min(Math.abs(offset - label.start), Math.abs(offset - label.end))
  return labels.reduce((best, label) => (distance(label) < distance(best) ? label : best)).id
}
