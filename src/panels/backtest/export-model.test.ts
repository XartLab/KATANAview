// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { BacktestTrade } from '../../connections/sources/research'
import { sectionsCsv, symbolRows } from './export-model'

const trade = (pnl: number): BacktestTrade => ({
  id: 0,
  side: 'long',
  signal: 0,
  exitSignal: null,
  entryBar: 0,
  entryTime: 0,
  entryPrice: 10,
  exitBar: 1,
  exitTime: 1,
  exitPrice: 10 + pnl,
  quantity: 1,
  commission: 1,
  pnl,
  maxRunup: 0,
  maxDrawdown: 0,
  open: false,
})

describe('分标的统计与 CSV', () => {
  it('一个品种一行：笔数、胜率、净盈亏、总收益、最大回撤比例、手续费', () => {
    const rows = symbolRows([
      {
        symbol: '600519.XSHG',
        name: '贵州茅台',
        initialCapital: 1000,
        trades: [trade(30), trade(-10)],
        equity: [1000, 1030, 1010, 1020],
      },
      { symbol: '000001.XSHE', name: '平安银行', initialCapital: 1000, trades: [], equity: [1000, 1000] },
    ])
    expect(rows[0]).toMatchObject({ trades: 2, winRate: 0.5, netProfit: 20, totalReturn: 0.02, commission: 2 })
    expect(rows[0].maxDrawdownPct).toBeCloseTo(-20 / 1030, 10)
    expect(rows[1]).toMatchObject({ trades: 0, winRate: null, netProfit: 0 })
  })

  it('有没平的：净盈亏和收益率都算到期末，跟概要页一样', () => {
    // 本金 1000，已平赚 5，没平的浮亏 10。
    const rows = symbolRows([
      {
        symbol: 'X',
        name: '',
        initialCapital: 1000,
        trades: [trade(5), { ...trade(-10), open: true }],
        equity: [1005, 995],
      },
    ])
    expect(rows[0]).toMatchObject({ trades: 1, netProfit: -5, totalReturn: expect.closeTo(-0.005) })
  })

  it('CSV：段标题、表头、数据行；含逗号、引号、换行的格子加引号；没有的值留空', () => {
    const text = sectionsCsv([
      {
        title: '概要',
        header: ['指标', '值'],
        rows: [
          ['夏普', null],
          ['名字', 'a,"b"'],
        ],
      },
      { title: '交易明细', header: ['#'], rows: [[1], [2]] },
    ])
    expect(text).toBe('概要\n指标,值\n夏普,\n名字,"a,""b"""\n\n交易明细\n#\n1\n2')
  })
})
