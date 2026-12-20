// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { NewsRow } from '../../kit/news/news-data'
import { RANGE_PROMPT_ROWS, rangePrompt, rangeRowLine } from './range-prompt'

const row = (index: number, extra: Partial<NewsRow> = {}): NewsRow => ({
  key: String(index),
  groupId: index,
  seq: null,
  time: Date.parse('2026-11-24T02:00:00Z'),
  firstSeenAt: null,
  timeBasis: null,
  source: '财联社',
  sourceId: 'cls',
  title: `标题${index}`,
  url: null,
  sourcesCount: 1,
  memberSources: [],
  category: null,
  symbols: [],
  tagged: true,
  impact: '公告',
  direction: 'positive',
  gist: '要点',
  themes: null,
  market: 'cn',
  tradeDate: '2026-11-24',
  session: null,
  ...extra,
})
const target = { symbol: '605990.XSHG', from: '2026-11-23', to: '2026-11-26', range: null }
const params = { symbol: '605990.XSHG', market: 'cn', tradeDateFrom: '2026-11-23', tradeDateTo: '2026-11-26' }

describe('区间总结的提示词', () => {
  it('带区间、标的、查询参数原样和每一行的键、标题；制表符与换行不会把一行撑成两行', () => {
    const text = rangePrompt({ target, params, rows: [row(1), row(2, { title: 'a\tb\nc', gist: null })], more: false })
    expect(text).toContain('605990.XSHG')
    expect(text).toContain('2026-11-23')
    expect(text).toContain(JSON.stringify(params))
    expect(text).toContain('1\t2026-11-24T02:00:00.000Z\t标题1\t公告\t利好\t要点')
    expect(rangeRowLine(row(2, { title: 'a\tb\nc', gist: null }))).toBe(
      '2\t2026-11-24T02:00:00.000Z\ta b c\t公告\t利好\t—',
    )
    expect(text).not.toContain('没给你')
  })

  it('最多给 200 行，多出来的写明几行没给；没标过的写「未标」', () => {
    const rows = Array.from({ length: RANGE_PROMPT_ROWS + 7 }, (_, index) => row(index))
    const text = rangePrompt({ target, params, rows, more: true })
    expect(text.split('\n').filter((line) => /^\d+\t/.test(line))).toHaveLength(RANGE_PROMPT_ROWS)
    expect(text).toContain('另有 7 行没给你')
    expect(text).toContain('没取完')
    expect(rangeRowLine(row(1, { tagged: false, impact: null, direction: null }))).toContain('\t未标\t—\t')
  })
})
