// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { FIN_BLOCKS, type FinBlock } from './doc'
import { finSentenceText } from './display'
import { finFootnotes, footnoteText } from './footnotes'
import { basisNotes, gapText, listText, periodOf, riskNote } from './notes'
import type { FinResolved } from './resolve'

// 财务分析稿导出成 Markdown（复制用，#3009）：四块（摘要、关注点、风险、口径）加数据缺口；句末 [^n] 脚注写数据集、品种、
// 报告期与公告日（冻结的那一份）。数由槽位按冻结的数填，跟界面上画的是同一份。纯函数。

export const blockTitle = (block: FinBlock | 'basis' | 'gaps'): string =>
  block === 'summary'
    ? t`报告摘要`
    : block === 'focus'
      ? t`关注点`
      : block === 'risks'
        ? t`风险`
        : block === 'basis'
          ? t`口径说明`
          : t`数据缺口`

export function finMarkdown(resolved: FinResolved, { draft }: { draft: boolean }): string {
  const symbol = resolved.symbol
  const name = resolved.name ? t`${resolved.name}（${symbol}）` : symbol
  const period = resolved.latestPeriod ? periodOf(resolved.latestPeriod) : '—'
  const lines = [t`# AI 财务分析 · ${name} · ${period}`, '']
  if (draft) lines.push(t`> 草稿：还没有接受。`, '')
  // 脚注照界面（footnotes.ts）：同一行只编一个号，句末 [^n]，文末一条一条列「表 · 报告期 · 行」与引了哪些数。
  const notes = finFootnotes(resolved)
  for (const block of FIN_BLOCKS) {
    const risk = block === 'risks' ? riskNote(resolved.risk) : null
    if (resolved.blocks[block].length === 0 && !risk) continue
    lines.push(`## ${blockTitle(block)}`, '')
    if (risk) lines.push(`- ${risk}`)
    for (const sentence of resolved.blocks[block]) {
      const marks = notes.of(sentence).map((n) => `[^${n}]`)
      lines.push(`- ${finSentenceText(sentence, resolved.facts)}${marks.join('')}`)
    }
    lines.push('')
  }
  lines.push(`## ${blockTitle('basis')}`, '', ...basisNotes(resolved).map((note) => `- ${note}`), '')
  const gaps = resolved.gaps.flatMap((gap) => gapText(gap, resolved))
  if (resolved.coverage.missing.length > 0 || gaps.length > 0) {
    lines.push(`## ${blockTitle('gaps')}`, '')
    if (resolved.coverage.missing.length > 0)
      lines.push(`- ${t`报告期缺：${listText(resolved.coverage.missing.map(periodOf))}`}`)
    for (const gap of gaps) lines.push(`- ${gap}`)
    lines.push('')
  }
  for (const note of notes.list) {
    const uses = listText(note.uses)
    lines.push(`[^${note.n}]: ${footnoteText(note, symbol, 'cn.financials')} · ${t`引了：${uses}`}`)
  }
  if (notes.list.length > 0) lines.push('')
  lines.push(t`> AI 生成，仅供参考，不构成投资建议；数由 KATANA 按引用从 cn.financials 取。`)
  return `${lines.join('\n')}\n`
}
