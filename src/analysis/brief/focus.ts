// SPDX-License-Identifier: AGPL-3.0-only

// 写稿前填的「特别关注的方向」（#3014，TSP R03）：一行、可选，随稿存档、在稿头显示、进 Markdown。纯函数。
// 口径参考 TSP（shy3130/tick-stock-panel@2fcd397，MIT，2026-12-23 读）frontend/src/custom/review/Page.tsx 的关注点输入
// （可选、一行、可清除）与 frontend/src/lib/reviewStore.ts 里 focus 随生成任务走；没有拷代码，按 katana-brief 的收稿路重写。

/** 最多几个字：#3014 实现决定第 1 条（≤ 80 字）。按看得见的字（字素）数，汉字、字母、一个 emoji 都算一个。 */
export const FOCUS_MAX = 80

const graphemes = (text: string): string[] =>
  Array.from(new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(text), (part) => part.segment)

/** 一段字有几个看得见的字（字素）。 */
export const focusLength = (text: string): number => graphemes(text).length

/**
 * 清洗一个关注方向：换行与连续空白并成一个空格（它要放进请求里的一行，不能另起一行冒充机器行）、去首尾空白、
 * 超过 FOCUS_MAX 个字截掉；空串、只有空白、不是字串的都当没有（null）。
 */
export function cleanFocus(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.replace(/\s+/g, ' ').trim()
  if (text === '') return null
  const chars = graphemes(text)
  return chars.length > FOCUS_MAX ? chars.slice(0, FOCUS_MAX).join('').trimEnd() : text
}
