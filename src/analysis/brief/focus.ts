// SPDX-License-Identifier: AGPL-3.0-only
import type { BriefModule } from './doc'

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

/**
 * 格子里「特别关注」框默认填什么（#3014 评审）：这一天请求时记下的；没有就填这一天最后收的那份稿上的方向；都没有是空串。
 * 按模块 + 交易日取：换了交易日就换成那天的，不带着上一天的；稿件库异步读完后重算，那天存过的方向会填回来。
 */
type FocusState = {
  focus: Readonly<Record<string, string>>
  entries: readonly { module: BriefModule; tradeDate: string; focus?: string; receivedAt: number }[]
}

export function dayFocus(state: FocusState, module: BriefModule, date: string): string {
  const asked = state.focus[`${module}:${date}`]
  if (asked) return asked
  let latest: { at: number; focus: string } | null = null
  for (const entry of state.entries)
    if (entry.module === module && entry.tradeDate === date && entry.focus && entry.receivedAt >= (latest?.at ?? -1))
      latest = { at: entry.receivedAt, focus: entry.focus }
  return latest?.focus ?? ''
}
