// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { readJourneys, render } from './journeys-report.mjs'

const DOC = `| # | 流程 | 参考 |
|---|---|---|
| J01 | 第一次打开 | OpenMarket |
| J02 | 自选与看图 | TradingView |
| J03 | 指标与绘图 | TradingView |
| J04 | 订单流盯盘 | ATAS |
`

const test = (status: string, steps: { title: string; error?: unknown }[] = [], annotations: unknown[] = []) => ({
  projectName: 'dpr-1',
  annotations,
  status,
  results: [{ status: status === 'expected' ? 'passed' : 'failed', steps }],
})

// Playwright JSON 结果的样子：文件一层 suite，下面 specs；fixme 的用例带 fixme 标注、状态 skipped。
const REPORT = {
  suites: [
    {
      file: 'journeys/j02-watchlist-chart.spec.ts',
      specs: [{ title: 'J02 自选与看图', tests: [test('expected', [{ title: '1. 连上' }])] }],
    },
    {
      file: 'journeys/j03-indicators.spec.ts',
      specs: [
        { title: 'J03 指标与绘图', tests: [test('expected')] },
        { title: 'J03 第 4 步起：没有只存指标的模板 #699 #694', tests: [test('skipped', [], [{ type: 'fixme' }])] },
      ],
    },
    {
      file: 'e2e/journeys/j04-order-flow.spec.ts',
      specs: [
        {
          title: 'J04 订单流盯盘',
          tests: [
            test('unexpected', [{ title: '1. 连上' }, { title: '3. 足迹图读得出数字', error: { message: 'x' } }]),
          ],
        },
      ],
    },
    // 不是流程测试的文件不算。
    { file: 'watchlist.spec.ts', specs: [{ title: 'J01 冒名', tests: [test('expected')] }] },
  ],
}

describe('流程完整度报告', () => {
  it('从流程表读出流程', () => {
    expect(readJourneys(DOC).map((j) => j.id)).toEqual(['J01', 'J02', 'J03', 'J04'])
  })

  it('每条流程一行：通过、卡住（带步号与 issue）、回退（带挂的那一步）、没有测试；最后一行完整度', () => {
    expect(render(REPORT, readJourneys(DOC)).split('\n')).toEqual([
      '| 流程 | 状态 | 停在 | 挡路的 issue |',
      '|---|---|---|---|',
      '| J01 第一次打开 | 没有测试 | — | — |',
      '| J02 自选与看图 | 通过 | — | — |',
      '| J03 指标与绘图 | 卡住 | 第 4 步 | #699、#694 |',
      '| J04 订单流盯盘 | 回退（没过） | 3. 足迹图读得出数字 | — |',
      '',
      '完整度 1/4',
    ])
  })
})
