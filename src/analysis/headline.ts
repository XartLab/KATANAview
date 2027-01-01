// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '../i18n/i18n'
import type { Problem } from '../i18n/problem'
import { formatValue, isStaleValue, isUnavailable, plainText, type Stale } from './format'

// 结论句（Headline，#1029）：一句话，文字夹着从平台函数算出来的数。数只来自平台函数（part.value），Agent 只写句式。
// A2UI 自带的 formatString 只能把值拼成一串字，不能给其中某个数单独上色，也不认我们的百分比、价格写法，所以这里自己做。
// 纯函数：parts 是解析完的值（函数调用已经变成了结果），产出一段一段带颜色的字。

export const HEADLINE_FORMATS = ['percent', 'price', 'number', 'compact', 'cnAmount', 'text'] as const
export const HEADLINE_TONES = ['auto', 'up', 'down', 'accent'] as const

export type HeadlineSegment = {
  text: string
  /** 是算出来的值（不是句式里的字）：用读数的字体写。 */
  value: boolean
  tone?: 'up' | 'down' | 'accent'
  unavailable?: boolean
  /** 取不到的原因（只在 unavailable 时有）：数的位置写「—」，原因由整句写一次（sentenceReasons），不跟着每个数重复（#2863）。 */
  reason?: string
  /** 这个值来自停住的表（最后一次的结果）：句子下面写停在什么时候和原因（决策记录 0037）。 */
  stale?: Stale
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const oneOf = <T extends string>(list: readonly T[], value: unknown): T | undefined =>
  list.find((item) => item === value)

/** 整句句式（sentence）：一条译文，里面的数用 slots 里的名字占位，译文怎么换序都行（英文句式换序，不用拆成几段）。 */
const SLOT_MARK = '\u0001'

/** 占位用的空格（figure space）：跟数字一样宽，不参与折行合并。 */
const FIGURE_SPACE = '\u2007'

/**
 * 数还在路上时「—」后面垫到跟到手后差不多宽：句子的折行在数到之前就定下来，窄格子里不会从一行变两行、
 * 把下面整列顶下去。宽度按这个写法写一个寻常的数量出来。
 */
function waiting(format: (typeof HEADLINE_FORMATS)[number], part: Record<string, unknown>): string {
  const width =
    format === 'text'
      ? 4
      : formatValue(format === 'percent' ? 0.1 : 100, format, {
          digits: typeof part.digits === 'number' ? part.digits : undefined,
          signed: typeof part.signed === 'boolean' ? part.signed : undefined,
        }).text.length
  return '—' + FIGURE_SPACE.repeat(Math.max(0, width - 1))
}

function valueSegments(part: Record<string, unknown>, reserve: boolean): HeadlineSegment[] {
  const format = oneOf(HEADLINE_FORMATS, part.format) ?? 'number'
  const tone = oneOf(HEADLINE_TONES, part.tone)
  // 停住的值是 { stale, value }：按里面的值格式化、定颜色（auto 看正负），stale 另带在片段上。
  const stale = isStaleValue(part.value) ? part.value.stale : undefined
  const raw = isStaleValue(part.value) ? part.value.value : part.value
  // 取不到是数据源的事，不是这个数的事：一句话里从同一张表取的几个数原因相同，写进数的位置就重复几遍（#2863）。
  // 数的位置写「—」，原因带在片段上，整句写一次。
  if (isUnavailable(raw)) return [{ text: '—', value: true, unavailable: true, reason: plainText(raw) }]
  if (reserve && part.value === undefined) return [{ text: waiting(format, part), value: true, tone: undefined }]
  // 语气色说的是这个数（涨、跌、要留意），缺值的「—」没有数可说，一律中性（第 98 轮：「情绪」没值时「—」是橙色）。
  if (format === 'text') {
    const text = raw === undefined || raw === null ? '' : plainText(raw)
    if (text === '') return [{ text: '—', value: true, tone: undefined, stale }]
    return [{ text, value: true, tone: tone === 'auto' ? undefined : tone, stale }]
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return [{ text: '—', value: true, tone: undefined, stale }]
  const digits = typeof part.digits === 'number' ? part.digits : undefined
  const formatted = formatValue(raw, format, {
    digits,
    signed: typeof part.signed === 'boolean' ? part.signed : undefined,
  })
  const sign = Math.sign(raw)
  const colour = tone === 'auto' ? (sign > 0 ? 'up' : sign < 0 ? 'down' : undefined) : tone
  return [{ text: formatted.text, value: true, tone: colour, stale }]
}

/** reserve：画在屏上时给还没到的数占好宽度（waiting）；只要数的调用方不开。 */
export function headlineSegments(parts: unknown, { reserve = false } = {}): HeadlineSegment[] {
  if (!Array.isArray(parts)) return []
  return parts.flatMap((part): HeadlineSegment[] => {
    if (typeof part === 'string') return [{ text: part, value: false }]
    if (!isRecord(part)) return []
    if ('sentence' in part && isRecord(part.slots)) {
      const names = Object.keys(part.slots)
      const marks = Object.fromEntries(names.map((name, i) => [name, `${SLOT_MARK}${i}${SLOT_MARK}`]))
      const pieces = i18n
        ._({ ...(part.sentence as Problem), values: marks })
        .split(new RegExp(`${SLOT_MARK}(\\d+)${SLOT_MARK}`))
      return pieces.flatMap((piece, i): HeadlineSegment[] => {
        if (i % 2 === 0) return piece === '' ? [] : [{ text: piece, value: false }]
        const slot = part.slots as Record<string, unknown>
        const value = slot[names[Number(piece)]]
        return isRecord(value) && 'value' in value ? valueSegments(value, reserve) : []
      })
    }
    if (!('value' in part)) return []
    return valueSegments(part, reserve)
  })
}

/** 一句话里取不到的原因：按出现的先后，同一条只算一次（几个数取自同一张表时原因相同，#2863）。 */
export function sentenceReasons(segments: readonly HeadlineSegment[]): string[] {
  return [...new Set(segments.flatMap((segment) => (segment.reason === undefined ? [] : [segment.reason])))]
}
