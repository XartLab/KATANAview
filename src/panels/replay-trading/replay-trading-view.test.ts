// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { i18n } from '@lingui/core'
import { activateLocale } from '../../i18n/i18n'
import {
  formatSignedMoney,
  utcClock,
  statsByCurrency,
  createLedger,
  dec,
  createMemoryPort,
  buildReplayReport,
  type Account,
  type Ledger,
  type Trip,
  type TripReview,
} from '@katanaview/ledger'
import { BTC_PERP, T0, trade, usdt } from '@katanaview/ledger/testing'
import { formatDateTime } from '../../time/format'
import { formatPercent, formatRatio } from '../ledger-tables/journal-view'
import { journalColumns, journalColumnSpecs } from '../ledger-tables/journal-columns'
import { timeX } from '../kit/EquityCurve'
import { textOf } from '../../i18n/text'
import { tripRows } from '../journal/trips-view'
import {
  analysisCards,
  equityCurve,
  formatHoldShort,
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
  return { ledger, account, writer, report: report(ledger, account) }
}

const tripsOf = (ledger: Ledger) => ledger.queryAll({ kind: 'trips' }) as Trip[]
const report = (ledger: Ledger, account: Account) =>
  buildReplayReport(account, tripsOf(ledger), ledger.journalRows(), options)!

/** 交易日志统计页走的路：台账的交易 → 交易页的行（给统计用、只按这个账户过滤）→ 按币种统计。 */
function journalStatsOf(ledger: Ledger, accountId: string) {
  const rows = tripRows({
    trips: tripsOf(ledger),
    reviews: ledger.queryAll({ kind: 'tripReviews' }) as TripReview[],
    accounts: ledger.queryAll({ kind: 'accounts' }) as Account[],
    filter: {
      period: 'all',
      from: '',
      to: '',
      account: accountId,
      source: '',
      instrument: '',
      playbook: '',
      fills: '',
    },
    now: 0,
    clock: utcClock,
    forStats: true,
  })
  return statsByCurrency(rows, options)
}

const cellsOf = (rows: ReturnType<typeof metricTables>['performance'], id: string) =>
  rows.find((row) => row.id === id)!.cells.map((cell) => cell?.text ?? null)

beforeAll(() => activateLocale('zh-CN'))

describe('指标表', () => {
  it('五个页签：概览、绩效、交易分析、风险比率、交易列表', () => {
    expect(PAGES.map(([, name]) => i18n._(name))).toEqual(['概览', '绩效', '交易分析', '风险比率', '交易列表'])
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
    const journal = journalStatsOf(ledger, account.id)[0]
    expect(report.stats.all).toEqual(journal)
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

  it('一笔加仓又分几次平、再留一笔进行中：日志统计与回放报告仍深度相等，笔数都按已平的笔数', async () => {
    const { ledger, account, writer } = await build()
    expect(
      writer({
        type: 'trade.add',
        account: account.id,
        trades: [
          // 一笔：买 1、再加 1、分两次平（毛 (105−100)+(106−110)... 下面只断言笔数与两边相等）
          trade(5, 'buy', '1', '100'),
          trade(6, 'buy', '1', '110'),
          trade(7, 'sell', '1', '120'),
          trade(8, 'sell', '1', '90'),
          // 进行中的一笔：开仓后一直没平
          trade(9, 'buy', '1', '100'),
        ],
      } as never).ok,
    ).toBe(true)
    const rebuilt = report(ledger, account)
    const journal = journalStatsOf(ledger, account.id)[0]
    expect(rebuilt.stats.all).toEqual(journal)
    // 原来 2 笔，加上分批平的 1 笔 = 3 笔；进行中的不算。日志的行是 4 条平仓
    expect(rebuilt.stats.all.trades).toBe(3)
    expect(rebuilt.rows).toHaveLength(4)
    expect(cellsOf(metricTables(rebuilt).analysis, 'trades')[0]).toBe('3')
  })

  it('这个文件自己不算统计：没有 computeStats、胜率、回撤的实现', () => {
    const source = readFileSync(new URL('./replay-trading-view.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/computeStats|statsByCurrency|Math\.sqrt|winRate\s*=(?!=)|profitFactor\s*=(?!=)/)
  })
})

describe('概览', () => {
  it('一行六格（组件卡 PerformanceReport）：净盈亏、权益、最大回撤、胜率、盈亏比、笔数；币种在小字里，数字里只有数', async () => {
    const { report } = await build()
    const cards = (floating: ReturnType<typeof dec> | null) =>
      Object.fromEntries(overviewCards(report, floating).map((card) => [card.id, card]))
    expect(overviewCards(report, null).map((card) => card.tag)).toEqual([
      'NET',
      'EQUITY',
      'MAX DD',
      'WIN',
      'PF',
      'TRADES',
    ])
    expect(overviewCards(report, null).every((card) => /^[A-Z ]{1,8}$/.test(card.tag))).toBe(true)
    expect(cards(null).net).toMatchObject({ value: '+13.92', tone: 'up', note: '+0.14% · USDT' })
    // 权益：没有持仓时浮动写 0.00；有持仓加上去（浮动 +12 → 10025.915，USDT 2 位：10,025.92）
    expect(cards(null).equity).toMatchObject({ value: '10,013.92', tone: 'neutral', note: '浮动 0.00 USDT' })
    expect(cards(dec('12')).equity).toMatchObject({ value: '10,025.92', note: '浮动 +12.00 USDT' })
    expect(cards(null).drawdown).toMatchObject({ value: '−5.24', tone: 'down' })
    expect(cards(null)['win-rate']).toMatchObject({ value: '50.0%', tone: 'neutral' })
    // 只有净盈亏与最大回撤用涨跌色，其余中性
    expect(
      overviewCards(report, null)
        .filter((card) => card.tone !== 'neutral')
        .map((card) => card.id),
    ).toEqual(['net', 'drawdown'])
    // 最大回撤为 0：写 0.00，不上色
    const flat = { ...report, stats: { ...report.stats, all: { ...report.stats.all, maxDrawdown: dec('0') } } }
    expect(overviewCards(flat, null).find((card) => card.id === 'drawdown')).toMatchObject({
      value: '0.00',
      tone: 'neutral',
    })
    // 结束弹窗：回放停了没有最新价，同样六格，权益那格的小字写初始资金
    expect(resultCards(report).map((card) => card.id)).toEqual(overviewCards(report, null).map((card) => card.id))
    expect(resultCards(report).find((card) => card.id === 'equity')!.note).toBe('初始 10,000.00 USDT')
  })

  it('笔数那格写明「已平仓」；有未平仓仓位时多写一行「未平仓：多 1」，没有就不写（#1680）', async () => {
    const { report } = await build()
    const trades = (open: Parameters<typeof overviewCards>[3]) =>
      overviewCards(report, null, true, open).find((card) => card.id === 'trades')!
    expect(trades(null).note).toBe('已平仓 多 1 / 空 1')
    expect(trades(null).hint).toMatch(/^已平仓笔数/)
    expect(trades({ long: true, qty: '1' }).note).toBe('已平仓 多 1 / 空 1\n未平仓：多 1')
    expect(trades({ long: false, qty: '0.5' }).note).toContain('\n未平仓：空 0.5')
    // 还没平过仓、只有一笔开仓：已平仓 0，未平仓多 1，同屏两个数各说各的
    const fresh = {
      ...report,
      stats: {
        ...report.stats,
        long: { ...report.stats.long, trades: 0 },
        short: { ...report.stats.short, trades: 0 },
        all: { ...report.stats.all, trades: 0 },
      },
    }
    const card = overviewCards(fresh, null, true, { long: true, qty: '1' }).find((c) => c.id === 'trades')!
    expect(card).toMatchObject({ value: '0', note: '已平仓 多 0 / 空 0\n未平仓：多 1' })
  })

  it('没设初始资金：权益没有数（null，读数窗写「—」），净盈亏的小字说明', async () => {
    const { report } = await build()
    const noCash = { ...report, cash: null, finalEquity: null, returnRatio: null, drawdownRatio: null }
    const cards = Object.fromEntries(overviewCards(noCash, null).map((card) => [card.id, card]))
    expect(cards.equity).toMatchObject({ value: null, note: '未设初始资金' })
    expect(cards.net.note).toBe('未设初始资金 · USDT')
    expect(cards.drawdown.note).toBe('USDT')
  })

  it('盈亏比：没有亏损单（除数 0）不写数，小字写「无亏损单」；还没有平仓写「还没有平仓」', async () => {
    const { report } = await build()
    const winOnly = {
      ...report,
      stats: { ...report.stats, all: { ...report.stats.all, profitFactor: Number.POSITIVE_INFINITY } },
    }
    expect(overviewCards(winOnly, null).find((c) => c.id === 'profit-factor')).toMatchObject({
      value: null,
      note: '无亏损单',
    })
    // 有亏损单时照常写比率
    expect(overviewCards(report, null).find((c) => c.id === 'profit-factor')!.value).toMatch(/^\d+\.\d{2}$/)
    const none = {
      ...report,
      stats: { ...report.stats, all: { ...report.stats.all, trades: 0, profitFactor: null, winRate: null } },
    }
    const cards = Object.fromEntries(overviewCards(none, null).map((card) => [card.id, card]))
    expect(cards['profit-factor']).toMatchObject({ value: null, note: '还没有平仓' })
    expect(cards['win-rate']).toMatchObject({ value: null, note: '还没有平仓' })
  })

  it('权益曲线：起点 + 每笔平仓一个点，没有平仓就没有曲线；回撤是离此前高点的距离（≤ 0）', async () => {
    const { report } = await build()
    const points = equityCurve(report, 'utc')
    expect(points.map((point) => [point.equity, point.drawdown])).toEqual([
      [10000, 0],
      [10019.16, 0],
      [10013.915, -5.245],
    ])
    expect(points.map((point) => point.equityText)).toEqual(['10,000.00', '10,019.16', '10,013.92'])
    expect(points.map((point) => point.drawdownText)).toEqual([
      '0.00',
      '0.00',
      formatSignedMoney(dec('-5.245'), 'USDT'),
    ])
    expect(
      equityCurve({ ...report, stats: { ...report.stats, all: { ...report.stats.all, trades: 0 } } }, 'utc'),
    ).toEqual([])
    // 创新高后回撤清零，再跌从新高算
    const recover = {
      ...report,
      equity: [
        ...report.equity,
        { time: T0 + 5 * 60_000, equity: dec('10030') },
        { time: T0 + 6 * 60_000, equity: dec('10020') },
      ],
    }
    expect(equityCurve(recover, 'utc').map((point) => point.drawdown)).toEqual([0, 0, -5.245, 0, -10])
  })

  it('权益曲线的横轴是回放时间（#725）：点带平仓时刻，起点是回放起点；两笔隔得久，点就隔得远', async () => {
    const { report } = await build()
    const later = { ...report, equity: [...report.equity, { time: T0 + 5 * 60_000, equity: dec('10020') }] }
    const points = equityCurve(later, 'utc')
    expect(points.map((point) => point.time)).toEqual([T0, T0 + 2 * 60_000, T0 + 4 * 60_000, T0 + 5 * 60_000])
    const xs = points.map((point) => timeX(point.time, points[0].time, points.at(-1)!.time, 0, 500))
    // 前两笔各隔 2 分钟，最后一笔只隔 1 分钟：间距是 2 : 1，不是等距
    expect(xs[1] - xs[0]).toBeCloseTo(200)
    expect(xs[3] - xs[2]).toBeCloseTo(100)
  })

  it('提示窗第一行写「第 n 笔 · 带日期的回放时刻」，起点写「起点 · 回放起点」；同一毫秒的几笔各占一个点，时刻读真实的那一毫秒', async () => {
    const { report } = await build()
    const clash = { ...report, equity: [...report.equity, { time: T0 + 4 * 60_000, equity: dec('9999') }] }
    const points = equityCurve(clash, 'utc')
    const at = (time: number) => formatDateTime(time, 'utc')
    expect(points.map((point) => point.title)).toEqual([
      `起点 · ${at(T0)}`,
      `第 1 笔 · ${at(T0 + 2 * 60_000)}`,
      `第 2 笔 · ${at(T0 + 4 * 60_000)}`,
      `第 3 笔 · ${at(T0 + 4 * 60_000)}`,
    ])
    expect(points[2].title).toMatch(/^第 2 笔 · \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  })
})

describe('交易分析的读数行（组件卡 TradeStats）', () => {
  it('六格：笔数、胜率、盈亏比、期望、平均仓位、最大单笔亏损；只有期望与最大亏损用涨跌色；样本少于 30 笔标「样本少」', async () => {
    const { report } = await build()
    const cards = analysisCards(report)
    expect(cards.map((card) => card.tag)).toEqual([
      'TRADES',
      'WIN RATE',
      'PROFIT FACTOR',
      'EXPECTANCY',
      'AVG HOLD',
      'MAX LOSS',
    ])
    expect(cards.filter((card) => card.tone !== 'neutral').map((card) => card.id)).toEqual(['expectancy', 'worst'])
    const by = Object.fromEntries(cards.map((card) => [card.id, card]))
    expect(by.trades).toMatchObject({ value: '2', note: '多 1 / 空 1 · 样本少' })
    // 两笔：多头净 19.16、空头净 −5.245，合计 13.915，每笔 6.9575
    expect(by.expectancy).toMatchObject({
      value: formatSignedMoney(dec('6.9575'), 'USDT'),
      tone: 'up',
      note: '每笔 · USDT',
    })
    expect(by.worst).toMatchObject({
      value: formatSignedMoney(dec('-5.245'), 'USDT'),
      tone: 'down',
      note: '最长连亏 1 笔',
    })
    expect(by['win-rate'].note).toBe('多 100.0% / 空 0.0%')
    // 满 30 笔不再标样本少
    const many = { ...report, stats: { ...report.stats, all: { ...report.stats.all, trades: 30 } } }
    expect(analysisCards(many)[0].note).not.toContain('样本少')
  })

  it('持仓时长在读数窗里不写汉字：3.2d、5.4h、1m40s、45s', () => {
    expect(formatHoldShort(3.2 * 86_400_000)).toBe('3.2d')
    expect(formatHoldShort(5.4 * 3_600_000)).toBe('5.4h')
    expect(formatHoldShort(100_000)).toBe('1m40s')
    expect(formatHoldShort(120_000)).toBe('2m')
    expect(formatHoldShort(45_400)).toBe('45s')
  })

  it('没有亏损单：最大单笔亏损没有数；还没有平仓：期望、胜率、盈亏比都没有数', async () => {
    const { report } = await build()
    const winOnly = { ...report, stats: { ...report.stats, all: { ...report.stats.all, worst: dec('3') } } }
    expect(analysisCards(winOnly).find((card) => card.id === 'worst')).toMatchObject({ value: null, note: '无亏损单' })
    const none = {
      ...report,
      stats: {
        ...report.stats,
        all: { ...report.stats.all, trades: 0, winRate: null, profitFactor: null, avgHoldMs: null, worst: null },
      },
    }
    const by = Object.fromEntries(analysisCards(none).map((card) => [card.id, card]))
    expect(by.expectancy.value).toBeNull()
    expect(by['win-rate'].value).toBeNull()
    expect(by['avg-hold'].value).toBeNull()
    // 读数窗里的数字不放汉字（只有小字可以）
    expect(analysisCards(report).every((card) => !/[\u4e00-\u9fff]/.test(card.value ?? ''))).toBe(true)
    expect(overviewCards(report, null).every((card) => !/[\u4e00-\u9fff]/.test(card.value ?? ''))).toBe(true)
    expect(by.worst).toMatchObject({ value: null, note: '还没有平仓' })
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
    expect(lines[0].split(',')).toEqual(journalColumnSpecs.map((spec) => textOf(spec.label)))
    expect(lines[1]).toContain('多 2')
    expect(lines[2]).toContain('空 1')
  })
})

describe('切到英文后走文案目录', () => {
  it('指标行与概览卡切到英文后是英文，切回中文后还是中文', async () => {
    const { report } = await build()
    await activateLocale('en')
    try {
      expect(metricTables(report).performance.map((row) => row.label)).toContain('Net P&L')
      expect(overviewCards(report, null)[0].hint).toMatch(/^Realized net P&L/)
    } finally {
      await activateLocale('zh-CN')
    }
    expect(metricTables(report).performance.map((row) => row.label)).toContain('净盈亏')
  })
})
