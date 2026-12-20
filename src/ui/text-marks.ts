// SPDX-License-Identifier: AGPL-3.0-only

// 文字里的带理由标注（#2793）：一段原文上标出几处，每处带一句理由（悬停看）。原文不改写、不隐藏，只是在原处加下划虚线。
// 通用件：谁来标、标什么由调用方给（现在是 Agent 回答里像买卖指令的措辞），应搬到 KatanaUI。纯函数。

/** 一处标注：在调用方给的那段纯文字里的起止（UTF-16 码元，左闭右开）与理由。 */
export type TextMark = { start: number; end: number; label: string }

/** 切出来的一段：没标的原文，或某处标注的一截（一处标注跨了几段时切成几截，只有第一截是 head）。 */
export type MarkPiece = { text: string; mark?: { index: number; label: string; head: boolean } }

/**
 * 把从 offset 起的一段文字按标注切开。marks 是整段纯文字里的位置（offset 是这段在整段里的起点），按起点排好、互不重叠；
 * index 是标注在 marks 里的序号。
 */
export function splitByMarks(text: string, marks: readonly TextMark[], offset = 0): MarkPiece[] {
  const pieces: MarkPiece[] = []
  let at = 0
  for (const [index, mark] of marks.entries()) {
    const from = Math.max(mark.start - offset, at)
    const to = Math.min(mark.end - offset, text.length)
    if (to <= from) continue
    if (from > at) pieces.push({ text: text.slice(at, from) })
    pieces.push({ text: text.slice(from, to), mark: { index, label: mark.label, head: mark.start - offset === from } })
    at = to
  }
  if (at < text.length) pieces.push({ text: text.slice(at) })
  return pieces
}
