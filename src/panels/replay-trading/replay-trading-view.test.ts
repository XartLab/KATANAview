// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { formatSignedMoney } from '../../ledger/format'
import { utcClock } from '../../ledger/journal-clock'
import { filterRows } from '../../ledger/journal-filter'
import { statsByCurrency } from '../../ledger/journal-stats'
import { createLedger } from '../../ledger/ledger-store'
import { dec } from '../../ledger/num'
import { createMemoryPort } from '../../ledger/port'
import { buildReplayReport } from '../../ledger/replay-report'
import { BTC_PERP, T0, trade, usdt } from '../../ledger/test-data'
import type { Account } from '../../ledger/types'
import { formatPercent, formatRatio } from '../journal/journal-view'
import { journalColumns, journalColumnSpecs } from '../journal/journal-columns'
import {
  equityBars,
  isPage,
  metricTables,
  overviewCards,
  PAGES,
  performanceCsv,
  resultCards,
  tradesCsv,
} from './replay-trading-view'

// 回放交易面板的纯函数：报告 → 指标表、数字卡、导出。数字手算，并断言「同一个账户，交易日志里的统计和面板上的是同一份」。
// 账户：初始资金 10000；多头 买 2@100、卖 2@110（+20，佣金 0.4 + 0.44）；空头 卖 1@120、买 1@125（−5，佣金 0.12 + 0.125）。
// 多头净 19.16，空头净 −5.245，合计 13.915，权益 10013.915。

const options = { clock: utcClock, annualDays: 365 }

async function build() {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => T0 + 86_400_000 })
  await ledger.ready
  const writer = ledger.claimAdapter('venue')
  const made = writer({
    type: 'account.create',
    name: '回放一',
    currency: 'USDT',
    source: 'replay',
    external: { provider: 'venue', ref: 'x' },
    replay: {
      instrument: BTC_PERP.ref,
      start: T0,
      cash: '10000',
      commissionRate: '0.0004',
      commissionPerUnit: '0',
      slippageTicks: 0,
      limitTouchFills: false,
      lastTime: T0 + 10 * 60_000,
      endedAt: null,
    },
  }) as { id: string }
  writer({ type: 'instrument.upsert', spec: BTC_PERP })
  writer({
    type: 'trade.add',
    account: made.id,
    trades: [
      trade(1, 'buy', '2', '100', { fees: [usdt('0.4')] }),
      trade(2, 'sell', '2', '110', { fees: [usdt('0.44')] }),
      trade(3, 'sell', '1', '120', { fees: [usdt('0.12')] }),
      trade(4, 'buy', '1', '125', { fees: [usdt('0.125')] }),
    ],
  } as never)
  const account = (ledger.query({ kind: 'accounts' }) as Account[]).find((a) => a.id === made.id)!
  return { ledger, account, report: buildReplayReport(account, ledger.journalRows(), options)! }
}

const cellsOf = (rows: ReturnType<typeof metricTables>['performance'], id: string) =>
  rows.find((row) => row.id === id)!.cells.map((cell) => cell?.text ?? null)

describe('指标表', () => {
  it('五个页签：概览、绩效、交易分析、风险比率、交易列表', () => {
    expect(PAGES.map(([, name]) => name)).toEqual(['概览', '绩效', '交易分析', '风险比率', '交易列表'])
    expect(isPage('ratios')).toBe(true)
    expect(isPage('stats')).toBe(false)
  })

  it('绩效页手算：净盈亏 全部 +13.915、多头 +19.16、空头 −5.245（按 USDT 2 位写：+13.92、+19.16、−5.24）；收益率 0.14%（只有全部一格）', async () => {
    const { report } = await build()
    const { performance } = metricTables(report)
    expect(cellsOf(performance, 'net')).toEqual(['+13.92', '+19.16', '−5.24'])
    expect(cellsOf(performance, 'return')).toEqual(['0.14%', null, null])
    expect(cellsOf(performance, 'max-drawdown')).toEqual(['−5.24', '0', '−5.24'])
    expect(cellsOf(performance, 'max-drawdown-ratio')).toEqual(['0.05%', null, null])
    expect(cellsOf(performance, 'gross-profit')).toEqual(['+19.16', '+19.16', '0.00'])
  })

  it('交易分析页手算：2 笔、1 盈 1 亏、胜率 50%；多头 1 笔全胜、空头 1 笔全亏', async () => {
    const { report } = await build()
    const { analysis } = metricTables(report)
    expect(cellsOf(analysis, 'trades')).toEqual(['2', '1', '1'])
    expect(cellsOf(analysis, 'wins')).toEqual(['1', '1', '0'])
    expect(cellsOf(analysis, 'losses')).toEqual(['1', '0', '1'])
    expect(cellsOf(analysis, 'win-rate')).toEqual(['50.0%', '100.0%', '0.0%'])
    expect(cellsOf(analysis, 'best')).toEqual(['+19.16', '+19.16', '−5.24'])
  })

  it('跟交易日志是同一份：面板上每个统计格子的字，等于交易日志统计出来的值排版后的字', async () => {
    const { ledger, account, report } = await build()
    const journal = statsByCurrency(
      filterRows(
        ledger.journalRows(),
        { period: 'all', from: '', to: '', account: account.id, source: '', instrument: '', playbook: '' },
        0,
        utcClock,
      ),
      options,
    )[0]
    const tables = metricTables(report)
    expect(cellsOf(tables.performance, 'net')[0]).toBe(formatSignedMoney(journal.netPnl, report.currency))
    expect(cellsOf(tables.performance, 'profit-factor')[0]).toBe(formatRatio(journal.profitFactor))
    expect(cellsOf(tables.analysis, 'win-rate')[0]).toBe(formatPercent(journal.winRate))
    expect(cellsOf(tables.analysis, 'trades')[0]).toBe(String(journal.trades))
    expect(cellsOf(tables.ratios, 'sharpe')[0]).toBe(formatRatio(journal.sharpe))
    expect(cellsOf(tables.ratios, 'recovery')[0]).toBe(formatRatio(journal.recoveryFactor))
    expect(cellsOf(tables.performance, 'max-drawdown')[0]).toBe(
      formatSignedMoney(journal.maxDrawdown.negated(), report.currency),
    )
  })

  it('这个文件自己不算统计：没有 computeStats、胜率、回撤的实现', () => {
    const source = readFileSync(new URL('./replay-trading-view.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/computeStats|statsByCurrency|Math\.sqrt|winRate\s*=|profitFactor\s*=/)
  })
})

describe('概览', () => {
  it('卡片：初始资金、已平净盈亏、权益；浮动盈亏加上去，没有时写 —', async () => {
    const { report } = await build()
    const byId = (floating: ReturnType<typeof dec> | null) =>
      Object.fromEntries(overviewCards(report, floating).map((card) => [card.id, card.value.text]))
    expect(byId(null)).toMatchObject({
      cash: '10,000.00 USDT',
      net: '+13.92 USDT',
      floating: '—',
      equity: '10,013.92 USDT',
      'win-rate': '50.0%',
    })
    // 浮动 +12 → 权益 10025.915（USDT 2 位：10,025.92）
    expect(byId(dec('12'))).toMatchObject({ floating: '+12.00 USDT', equity: '10,025.92 USDT' })
    expect(resultCards(report).map((card) => card.id)).not.toContain('floating')
  })

  it('权益曲线：起点 + 每笔平仓一个点；没有平仓就没有曲线；同一毫秒只留最后一个', async () => {
    const { report } = await build()
    expect(equityBars(report).map((bar) => [bar.time, bar.close])).toEqual([
      [T0, 10000],
      [T0 + 2 * 60_000, 10019.16],
      [T0 + 4 * 60_000, 10013.915],
    ])
    expect(equityBars({ ...report, rows: [] })).toEqual([])
    const clash = { ...report, equity: [...report.equity, { time: T0 + 4 * 60_000, equity: dec('9999') }] }
    const bars = equityBars(clash)
    expect(bars).toHaveLength(3)
    expect(bars[2].close).toBe(9999)
  })
})

describe('导出', () => {
  it('绩效 CSV：表头 + 每个指标一行，三列', async () => {
    const { report } = await build()
    const lines = performanceCsv(report).trim().split('\n')
    expect(lines[0]).toBe('指标,全部（USDT）,多头（USDT）,空头（USDT）')
    expect(lines.find((line) => line.startsWith('净盈亏'))).toBe('净盈亏,+13.92,+19.16,−5.24')
  })

  it('交易列表 CSV：列跟交易日志的日志页一样，行按平仓时间从早到晚', async () => {
    const { report } = await build()
    const columns = journalColumns({
      accountName: () => report.name,
      playbooks: [],
      act: () => ({ ok: true }) as never,
      places: () => ({ price: 1, qty: 0 }),
    })
    const lines = tradesCsv([...report.rows].reverse(), columns, journalColumnSpecs)
      .trim()
      .split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[0].split(',')).toEqual(journalColumnSpecs.map((spec) => spec.label))
    expect(lines[1]).toContain('多 2')
    expect(lines[2]).toContain('空 1')
  })
})
