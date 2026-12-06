// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { sentenceSegments } from './display'
import type { FrozenCite, StoredSection } from './resolve'

// 稿导出成 Markdown（#2165 决定 4）：标题、节、句子，句末 [^n] 脚注写数据集、参数、数据时点与来源（冻结的那一份，不是现在的表）。
// 数由槽位按冻结的行填，跟看板上画的是同一份。没显示的句子不进文件，只在末尾写一共几句。纯函数。

export type MarkdownBrief = {
  title: string
  /** 一节没有句子时写在节名下面的一句（个股分析稿缺数据的节，#2770）。 */
  sections: readonly (StoredSection & { note?: string })[]
  cites: Readonly<Record<string, FrozenCite>>
  hidden: number
  /** 标题下面的几行（个股分析稿的关注方向、数据时刻）。 */
  lead?: readonly string[]
  /** 文末固定的几行（个股分析稿的合规提示与数据口径，界面写的，#2770 H07）。 */
  tail?: readonly string[]
}

export function briefMarkdown({ title, sections, cites, hidden, lead = [], tail = [] }: MarkdownBrief): string {
  const order: string[] = []
  const lines = [`# ${title}`, '']
  for (const line of lead) lines.push(line, '')
  for (const section of sections) {
    lines.push(`## ${section.title}`, '')
    if (section.sentences.length === 0 && section.note) lines.push(section.note, '')
    for (const sentence of section.sentences) {
      const text = sentenceSegments(sentence.text, sentence.slots, cites)
        .map((segment) => segment.text)
        .join('')
      const marks = sentence.cites.flatMap((name) => {
        if (!cites[name]) return []
        if (!order.includes(name)) order.push(name)
        return [`[^${order.indexOf(name) + 1}]`]
      })
      lines.push(`${text}${marks.join('')}`, '')
    }
  }
  order.forEach((name, index) => {
    const cite = cites[name]!
    const note = [
      cite.key === null ? t`整张表（${cite.count} 行）` : t`引的是 ${cite.key} 这一行`,
      t`数据时点 ${new Date(cite.asOf).toISOString()}`,
      t`来源 ${cite.provider}`,
    ].join(' · ')
    lines.push(`[^${index + 1}]: ${cite.dataset} ${JSON.stringify(cite.params)} · ${note}`)
  })
  if (hidden > 0) lines.push('', t`${hidden} 句没显示。`)
  if (tail.length > 0) lines.push('', '---', '', ...tail.flatMap((line) => [line, '']))
  return `${lines.join('\n').trimEnd()}\n`
}
