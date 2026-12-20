// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { describe, expect, it } from 'vite-plus/test'
import { markdownMarks, renderMarkdown } from '../ui/Markdown'
import { splitByMarks } from '../ui/text-marks'
import { parseBrief } from './brief/doc'
import { adviceMarker, briefAdviceCount, reportAdviceCount } from './trade-advice'

// 像买卖指令的措辞接进界面（#2793）：Markdown 按段落取纯文字、稿按句式查，计数小标与画出来的标注同一套。
// 判定本身的口径在 packages/market/src/cn-trade-advice 的金样例里，这里只测怎么接。

const marker = adviceMarker(i18n)

describe('Markdown 里的标注', () => {
  it('按段落查：粗体切开的词照样标，行内代码与代码块里的不标', () => {
    const text = '**建议**逢低买入。\n\n`建议买入` 是字段值。\n\n```\n建议买入\n```\n\n- 止损位 9.8 元'
    expect(markdownMarks(text, marker).map((mark) => mark.label)).toEqual([
      '像操作指令：「买入」前面有「建议」，是在劝人这样操作',
      '像价位或仓位指令：「止损位」本身就是在给价位或仓位',
    ])
  })

  it('表格按格子查：龙虎榜的表头与读数不标', () => {
    const table = '| 席位 | 买入额 | 卖出额 | 净额 |\n|---|---|---|---|\n| 机构专用 | 3.45 亿 | 1.02 亿 | 2.43 亿 |'
    expect(markdownMarks(table, marker)).toEqual([])
  })

  it('不给 marks 就照原样画（帮助文档、用户的话不受影响）', () => {
    expect(renderMarkdown('建议买入。')).toBe('<p>建议买入。</p>\n')
  })
})

describe('计数', () => {
  const fence = (doc: unknown) => `\`\`\`katana-brief\n${JSON.stringify(doc)}\n\`\`\``
  const brief = {
    module: 'morning',
    tradeDate: '2026-12-08',
    cites: { s: { dataset: 'cn.sentiment', params: {} } },
    sections: [
      {
        title: '情绪',
        sentences: [
          { text: '涨停 {up} 家，可以低吸。', slots: { up: { cite: 's', column: 'limitUp' } } },
          { text: '跌停 {down} 家。', slots: { down: { cite: 's', column: 'limitDown' } } },
        ],
      },
    ],
  }

  it('稿按句式查，槽位里的数不算', () => {
    const parsed = parseBrief(JSON.stringify(brief))
    expect(parsed.ok && briefAdviceCount(parsed.doc)).toBe(1)
  })

  it('报告：正文与稿件块加起来；脚注里的字不算', () => {
    const report = `复盘[^external:建议买入的研报]\n\n建议减仓。\n\n${fence(brief)}\n\n本报告不构成投资建议。`
    expect(reportAdviceCount(report)).toBe(2)
    expect(reportAdviceCount('龙虎榜：机构净买入 1.2 亿，买入额 3.45 亿。')).toBe(0)
  })
})

describe('splitByMarks', () => {
  it('一处标注跨两段时切成两截，只有第一截是 head', () => {
    const marks = [{ start: 2, end: 6, label: 'x' }]
    expect(splitByMarks('建议买入', marks, 0)).toEqual([
      { text: '建议' },
      { text: '买入', mark: { index: 0, label: 'x', head: true } },
    ])
    expect(splitByMarks('前面', marks, 4)).toEqual([{ text: '前面', mark: { index: 0, label: 'x', head: false } }])
  })
})
