// SPDX-License-Identifier: AGPL-3.0-only
import { MOOD_LACK } from '@katanaview/market/cn-pools-derived'
import { isStaleValue, isUnavailable } from './format'
import { tableData } from './table-rows'

/** 没有情绪总分是哪一种：还在取、往日没有、没取到。detail 是上游写的原因，放悬停。 */
export type MoodLack = { kind: 'loading' | 'past' | 'failed'; detail: string }

/** 整张表没有是哪一种；有行是 null。 */
export function tableLack(value: unknown): MoodLack | null {
  if (value === undefined) return { kind: 'loading', detail: '' }
  if (tableData(isStaleValue(value) ? value.value : value).rows.length > 0) return null
  return { kind: isUnavailable(value) && value.absent ? 'past' : 'failed', detail: '' }
}

/** cn.sentiment 那张表里没有总分是为什么；有总分是 null。总分要全市场行情，服务刚起来要取两三分钟，这时表已经有了、总分还空着。 */
export function moodLack(value: unknown): MoodLack | null {
  if (value === undefined) return { kind: 'loading', detail: '' }
  const table = isStaleValue(value) ? value.value : value
  if (typeof tableData(table).rows[0]?.emotionScore === 'number') return null
  if (isUnavailable(table) && table.absent) return { kind: 'past', detail: '' }
  const source = (table as { source?: { incomplete?: unknown } } | null)?.source
  const detail = typeof source?.incomplete === 'string' ? source.incomplete : ''
  if (detail.includes(MOOD_LACK.loading)) return { kind: 'loading', detail }
  return { kind: detail.includes(MOOD_LACK.past) ? 'past' : 'failed', detail }
}
