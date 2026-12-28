// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { detectTradeAdvice, type TradeAdviceFinding } from '@katanaview/market/cn-trade-advice'
import { markdownMarks } from '../ui/Markdown'
import type { TextMark } from '../ui/text-marks'
import { parseBrief, PLACEHOLDER, type BriefDoc } from './brief/doc'
import { extractFootnotes } from './reply-tools'

// 像买卖指令的措辞（#2793，TSP H08）怎么接进界面：查的是纯函数 detectTradeAdvice（packages/market），这里只把它的命中翻成
// 标注的理由（按当前语言），并给列表里的计数小标、稿的审稿条算个数。数的口径跟画出来的标注是同一套：
// Markdown 按段落取纯文字（代码、角标不算），稿按句子取句式（数的槽位不算）。只标出来、写理由，不改写、不隐藏，也不拦「接受」。

/** 一处命中的理由：「类别：为什么」。劝告词原样引用（它是原文里的字）。 */
function adviceLabel(i18n: I18n, finding: TradeAdviceFinding): string {
  const term = finding.text
  const cue = finding.cue ?? ''
  const category =
    finding.category === 'action'
      ? i18n._(msg`像操作指令`)
      : finding.category === 'level'
        ? i18n._(msg`像价位或仓位指令`)
        : i18n._(msg`像收益承诺`)
  const why =
    finding.basis === 'cue-before'
      ? i18n._(msg`「${term}」前面有「${cue}」，是在劝人这样操作`)
      : finding.basis === 'cue-after'
        ? i18n._(msg`「${term}」后面跟着「${cue}」，是在劝人这样操作`)
        : finding.basis === 'imperative'
          ? i18n._(msg`「${term}」在句首单独成句，是祈使`)
          : finding.category === 'level'
            ? i18n._(msg`「${term}」本身就是在给价位或仓位`)
            : i18n._(msg`「${term}」是在承诺收益，行情没有稳赚的事`)
  return i18n._(msg`${category}：${why}`)
}

/** 给 <Markdown marks> 与 SegmentsView 用的标注函数（理由按 i18n 当前的语言写）。 */
export const adviceMarker =
  (i18n: I18n) =>
  (plain: string): TextMark[] =>
    detectTradeAdvice(plain).map((finding) => ({
      start: finding.start,
      end: finding.end,
      label: adviceLabel(i18n, finding),
    }))

const countOnly = (plain: string): TextMark[] =>
  detectTradeAdvice(plain).map(({ start, end }) => ({ start, end, label: '' }))

/** 稿里的一句（句式）：槽位换成一个占位字再查，数不会凑成词，句子的结构不变。 */
const briefSentencePlain = (text: string): string => text.replace(PLACEHOLDER, '\uFFFC')

/** 一份稿里有几处（各节的句子与明日验证的条件，显示与没显示的都算：审稿的人两样都要看）。 */
export function briefAdviceCount(doc: BriefDoc): number {
  const texts = [
    ...doc.sections.flatMap((section) => section.sentences.map((item) => item.text)),
    ...doc.checks.map((item) => item.text),
  ]
  return texts.reduce((sum, text) => sum + detectTradeAdvice(briefSentencePlain(text)).length, 0)
}

const BRIEF_BLOCK = /```katana-brief\n([\s\S]*?)```/g

/** 一份报告（Markdown，可带 katana-brief 稿件块，同 inbox 的 ReportText）里有几处。 */
export function reportAdviceCount(text: string): number {
  let count = 0
  let last = 0
  const prose = (part: string) => markdownMarks(extractFootnotes(part, () => null).text, countOnly).length
  for (const match of text.matchAll(BRIEF_BLOCK)) {
    count += prose(text.slice(last, match.index))
    const parsed = parseBrief(match[1]!)
    if (parsed.ok) count += briefAdviceCount(parsed.doc)
    last = match.index + match[0].length
  }
  return count + prose(text.slice(last))
}
