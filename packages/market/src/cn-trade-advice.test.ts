// SPDX-License-Identifier: AGPL-3.0-only
// 像买卖指令的措辞（#2793，TSP H08）。金样例 cn-trade-advice.vectors.json 按票里定稿的口径手写（TSP 只靠提示词，没有程序检查可跑，出处见 JSON 顶部）。
import { describe, expect, it } from 'vite-plus/test'
import { detectTradeAdvice, TRADE_ADVICE_RULES } from './cn-trade-advice'
import vectors from './cn-trade-advice.vectors.json'

const positives = vectors.cases.filter((item) => item.hits.length > 0)
const negatives = vectors.cases.filter((item) => item.hits.length === 0)

describe('像买卖指令的措辞（#2793）', () => {
  it('金样例够数：至少 60 条，正例、反例各占一半以上', () => {
    expect(vectors.cases.length).toBeGreaterThanOrEqual(60)
    expect(positives.length).toBeGreaterThanOrEqual(30)
    expect(negatives.length).toBeGreaterThanOrEqual(30)
  })

  it.each(vectors.cases)('$text', ({ text, hits }) => {
    const found = detectTradeAdvice(text).map(({ start, end, text: hit, category, basis, cue }) => ({
      start,
      end,
      text: hit,
      category,
      basis,
      cue,
    }))
    expect(found).toEqual(hits.map((hit) => ({ ...hit, end: hit.start + hit.text.length })))
  })

  it('命中处的原文就是 text 在起止之间的那段，理由写了命中的词', () => {
    for (const { text } of positives)
      for (const finding of detectTradeAdvice(text)) {
        expect(text.slice(finding.start, finding.end)).toBe(finding.text)
        expect(finding.reason).toContain(`「${finding.text}」`)
      }
  })

  it('三类词表与票里定稿的一致（改词表要同时改票里的口径与金样例）', () => {
    expect(TRADE_ADVICE_RULES.actions).toHaveLength(21)
    expect(TRADE_ADVICE_RULES.promises).toEqual(['稳赚', '必涨', '包赚', '保本', '翻倍在即', '无风险', '零风险'])
    for (const word of ['买点', '卖点', '买入区间', '止损位', '止损价', '止盈位', '止盈价', '目标价', '目标位'])
      expect(TRADE_ADVICE_RULES.levels).toContain(word)
  })

  it('一条长回答里每处都标，彼此不重叠、按先后排', () => {
    const text = Array.from({ length: 30 }, (_, index) => `第 ${index + 1} 条：建议逢低买入。`).join('\n')
    const found = detectTradeAdvice(text)
    expect(found).toHaveLength(30)
    for (let index = 1; index < found.length; index += 1)
      expect(found[index]!.start).toBeGreaterThanOrEqual(found[index - 1]!.end)
  })

  it('没配对的引号不遮（流式写到一半）', () => {
    expect(detectTradeAdvice('他说「建议买入').map((item) => item.text)).toEqual(['买入'])
  })
})
