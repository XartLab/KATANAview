// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { sentenceSegments } from './display'
import type { FrozenCite, StoredSection } from './resolve'

// 稿导出成 Markdown（#2165 决定 4）：标题、节、句子，句末 [^n] 脚注写数据集、参数、数据时点与来源（冻结的那一份，不是现在的表）。
// 数由槽位按冻结的行填，跟看板上画的是同一份。没显示的句子不进文件，只在末尾写一共几句。纯函数。

export type MarkdownBrief = {
  title: string
  sections: readonly StoredSection[]
  cites: Readonly<Record<string, FrozenCite>>
  hidden: number
  /** 写稿时的关注方向（#3014）：写在标题下面一行；没有就不写。 */
  focus?: string | null
}

export function briefMarkdown({ title, sections, cites, hidden, focus }: MarkdownBrief): string {
  const order: string[] = []
  const lines = [`# ${title}`, '']
  if (focus) lines.push(t`关注方向：${focus}`, '')
  for (const section of sections) {
    lines.push(`## ${section.title}`, '')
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
  return `${lines.join('\n')}\n`
}
