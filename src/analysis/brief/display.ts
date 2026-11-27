// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { datasetName } from '../../connections/dataset-names'
import { renderProblem, type Problem } from '../../i18n/problem'
import type { CitedSource } from '../cite-source'
import { unavailable } from '../format'
import { headlineSegments, type HeadlineSegment } from '../headline'
import { PLACEHOLDER, type Slot } from './doc'
import { formatDateTime } from '../../time/format'
import { slotValue, type FrozenCite } from './resolve'

// 稿件怎么画（规格 #1802）：一句 = 句式里的字 + 槽位里平台填的数，跟结论句（Headline，#1029）同一套分段与格式；
// 句末的来源角标（Cite，#1069）指向冻结的那一行。纯函数。

const isProblem = (value: unknown): value is Problem =>
  typeof value === 'object' && value !== null && typeof (value as Problem).id === 'string'

/** 一句的分段：句式里的字原样，占位换成槽位的值（数用读数字体、按格式写）；取不到的写成「取不到」那一段。 */
export function sentenceSegments(
  text: string,
  slots: Readonly<Record<string, Slot>>,
  cites: Readonly<Record<string, FrozenCite>>,
  threshold: number | null = null,
  /** 阈值的单位是 %（比的那一列是百分比字段）。 */
  thresholdPercent = false,
): HeadlineSegment[] {
  const parts: unknown[] = []
  let last = 0
  for (const match of text.matchAll(PLACEHOLDER)) {
    if (match.index > last) parts.push(text.slice(last, match.index))
    last = match.index + match[0].length
    const slot = slots[match[1]]
    if (!slot) {
      parts.push(match[0])
      continue
    }
    const raw = slotValue(slot, cites, threshold)
    const format = 'format' in slot && slot.format ? slot.format : 'count' in slot ? 'number' : undefined
    // 百分比字段存的是原值（66.67 是 66.67%），按百分比格式写要换成小数（formatValue 照分析组件的约定乘 100）。
    const percentField =
      'threshold' in slot
        ? thresholdPercent
        : 'column' in slot && (cites[slot.cite]?.percent.includes(slot.column) ?? false)
    const value = typeof raw === 'number' && format === 'percent' && percentField ? raw / 100 : raw
    parts.push({
      value: isProblem(value) ? unavailable(value) : value,
      format: format ?? (typeof value === 'number' ? 'number' : 'text'),
      ...('tone' in slot && slot.tone ? { tone: slot.tone } : {}),
      // 没写位数的整数（家数、板数）按整数写，不写成 2.00。
      ...('digits' in slot && slot.digits !== undefined
        ? { digits: slot.digits }
        : (format ?? 'number') === 'number' && Number.isInteger(value)
          ? { digits: 0 }
          : {}),
      // 阈值是一个水位，不是涨跌：不带正负号。
      ...('signed' in slot && slot.signed !== undefined
        ? { signed: slot.signed }
        : 'threshold' in slot
          ? { signed: false }
          : {}),
    })
  }
  if (last < text.length) parts.push(text.slice(last))
  return headlineSegments(parts)
}

const text = (cell: unknown): string | null => (typeof cell === 'string' && cell !== '' ? cell : null)

/**
 * 稿件引的是一条新闻时（news.feed 的某一行，#2189 第 7 节）：弹层写「新闻 · 来源 · 时间 · 标题」加原文链接。
 * 写的是冻结的那一行；链接只认 http(s)（第三方内容，不让 javascript: 之类进 href）。
 */
function newsItem(i18n: I18n, cite: FrozenCite): CitedSource['item'] {
  const row = cite.row
  if (cite.dataset !== 'news.feed' || !row) return undefined
  const title = text(row.title)
  if (title === null || typeof row.time !== 'number') return undefined
  const source = text(row.source) ?? '—'
  const url = text(row.url)
  const when = formatDateTime(row.time)
  return {
    label: renderProblem(msg`新闻 · ${source} · ${when} · ${title}`, i18n),
    ...(url !== null && /^https?:\/\//i.test(url) ? { url } : {}),
  }
}

/** 冻结的引用 → 来源角标要的样子。名字按当前语言翻；弹层里写引的是哪一行。 */
export function citedSource(i18n: I18n, cite: FrozenCite): CitedSource {
  const notes: string[] = []
  if (cite.key !== null) notes.push(renderProblem(msg`引的是 ${cite.key} 这一行`, i18n))
  else notes.push(renderProblem(msg`引的是整张表（${cite.count} 行）`, i18n))
  if (cite.fallback) notes.push(renderProblem(msg`备用来源，口径差：${cite.fallback}`, i18n))
  if (cite.external) notes.push(renderProblem(msg`这张表里的文字是第三方写的（外部内容），没有核对过`, i18n))
  return {
    kind: 'dataset',
    id: cite.dataset,
    name: datasetName(i18n, cite.dataset, cite.name),
    provider: cite.provider,
    official: cite.official,
    asOf: cite.asOf,
    availableAt: cite.availableAt,
    fields: cite.fields,
    note: notes.join(' '),
    params: cite.params,
    item: newsItem(i18n, cite),
  }
}

/** 一句引的来源（按引用名去重，取不到的不画）。 */
export const sentenceSources = (
  i18n: I18n,
  names: readonly string[],
  cites: Readonly<Record<string, FrozenCite>>,
): CitedSource[] => names.flatMap((name) => (cites[name] ? [citedSource(i18n, cites[name])] : []))
