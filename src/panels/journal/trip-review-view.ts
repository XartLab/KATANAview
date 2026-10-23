// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { MAX_REVIEW_NOTE, MAX_TAG_NAME, type Tag, type TripReview } from '@katanaview/ledger'

// 单笔复盘页（#576，#390）的 view 逻辑：笔记长度、错误类型的勾选与增删改。纯函数，不碰台账；写入由页面经 ledgerAction 做。
// 字数照台账的校验（actions.ts 的 reviewAction 按 String.length 数），页面上的提示与台账拒绝的线是同一条。

export type NoteState = {
  length: number
  limit: number
  /** 超出多少字（没超是 0）。超了不存：台账会拒绝，页面先说明白。 */
  over: number
  /** 和台账里存的不一样（有没存的改动）。 */
  dirty: boolean
}

export function noteState(draft: string, saved: string): NoteState {
  return {
    length: draft.length,
    limit: MAX_REVIEW_NOTE,
    over: Math.max(0, draft.length - MAX_REVIEW_NOTE),
    dirty: draft !== saved,
  }
}

/** 笔记框下面的提示：超了说超多少、不会存；没超写字数。 */
export const noteHint = (state: NoteState): string =>
  state.over > 0
    ? t`超出 ${state.over} 字，不会保存；删到 ${state.limit} 字以内才存得下`
    : t`${state.length} / ${state.limit} 字`

/** 错误类型清单：「错误」组的标签，先建的在前。 */
export const mistakeTags = (tags: readonly Tag[]): Tag[] =>
  tags
    .filter((tag) => tag.group === 'mistake')
    .sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name))

/** 勾选或取消一个错误类型后，复盘里该存的 tagIds（保持清单里的先后）。 */
export function toggleTagId(ids: readonly string[], id: string, on: boolean): string[] {
  const rest = ids.filter((item) => item !== id)
  return on ? [...rest, id] : rest
}

/** 有多少份复盘挂着这个错误类型（删除前说一声）。 */
export const tagUsage = (tagId: string, reviews: readonly TripReview[]): number =>
  reviews.filter((review) => review.tagIds.includes(tagId)).length

/** 新建或改名时名字不行的原因；可以就是 null。同组不重名，和台账的规则一致（台账还会再查一遍）。 */
export function tagNameError(name: string, tags: readonly Tag[], exceptId?: string): string | null {
  const trimmed = name.trim()
  if (trimmed.length === 0) return t`先写个名字`
  if (trimmed.length > MAX_TAG_NAME) return t`名字不超过 ${MAX_TAG_NAME} 个字`
  if (mistakeTags(tags).some((tag) => tag.id !== exceptId && tag.name.toLowerCase() === trimmed.toLowerCase()))
    return t`已经有叫「${trimmed}」的错误类型`
  return null
}
