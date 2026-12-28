// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { BacktestTrade } from '../../connections/sources/research'
import type { MessageDescriptor } from '@lingui/core'
import { EXAMPLE_SCRIPTS } from '../../analysis/script/examples'
import { exampleReportName } from '../../analysis/script/strategy-labels'
import {
  closedTrades,
  drawdownAt,
  drawdownWindow,
  equityPoints,
  focusedTrade,
  overlappingTrades,
  reportTitle,
  tradeAtTime,
  tradingHours,
} from './report-model'
import { reportStats } from '@katanaview/market/backtest-stats'

const trade = (pnl: number, open = false): BacktestTrade => ({
  id: 0,
  side: 'long',
  signal: 0,
  exitSignal: null,
  entryBar: 0,
  entryTime: 0,
  entryPrice: 100,
  exitBar: open ? null : 1,
  exitTime: open ? null : 1,
  exitPrice: open ? null : 100 + pnl,
  quantity: 1,
  commission: 0.5,
  pnl,
  maxRunup: 0,
  maxDrawdown: 0,
  open,
})

describe('策略报告的读数', () => {
  it('选区保留跨过前高的仓位、区间内开平的交易和未平仓，不猜测缺少出场时间的平仓', () => {
    const before = { ...trade(1), entryTime: 1, exitTime: 2 }
    const carry = { ...trade(2), entryTime: 2, exitTime: 5 }
    const inside = { ...trade(3), entryTime: 4, exitTime: 4 }
    const open = { ...trade(4, true), entryTime: 5 }
    const later = { ...trade(-1), entryTime: 6, exitTime: 7 }
    const unknown = { ...trade(0), entryTime: 1, exitTime: null }
    expect(overlappingTrades([before, carry, inside, open, later, unknown], 3, 5)).toEqual([carry, inside, open])
    expect(overlappingTrades([before, carry], 2, 2)).toEqual([before, carry])
  })

  it('框选回撤只用区间内前高，金额和比例从选区首点起算', () => {
    const times = [1, 2, 3, 4, 5]
    const range = { start: 2, end: 4 }
    for (const outside of [150, 1000]) {
      const equity = [100, outside, 130, 125, 151]
      const points = equityPoints(times, equity, 100, 'amount', range)
      expect(points.map((point) => point.drawdown)).toEqual([0, -5])
      expect(drawdownWindow(points)).toEqual({ peak: 0, trough: 1, recovered: null })
      expect(equityPoints(times, equity, 100, 'rate', range)[1]?.drawdown).toBeCloseTo(-5 / 130, 10)
    }
    const inside = equityPoints(times, [500, 90, 120, 100, 121], 100, 'amount', { start: 1, end: 5 })
    expect(drawdownAt(inside, 2)).toEqual({ peak: 1, trough: 2, recovered: 3 })
  })

  it('按回撤金额找最近前高、最早谷底和首次收复，百分比最大的一段不一定相同', () => {
    const window = (equity: number[]) =>
      drawdownWindow(
        equityPoints(
          equity.map((_, i) => i),
          equity,
          100,
        ),
      )
    expect(window([100, 80, 100, 200, 200, 170, 170, 190, 201, 205])).toEqual({ peak: 4, trough: 5, recovered: 8 })
    expect(window([100, 90, 100, 110, 85])).toEqual({ peak: 3, trough: 4, recovered: null })
    expect(window([80, 85, 100])).toEqual({ peak: null, trough: 0, recovered: 2 })
    expect(window([90])).toEqual({ peak: null, trough: 0, recovered: null })
    expect(window([100, 100, 101])).toBeNull()
    expect(window([])).toBeNull()
  })

  it('只按完整平仓的进场时段合计，零净盈亏仍能查到原交易，切换时区跨周重新分组', () => {
    const entryTime = Date.UTC(2026, 11, 20, 23, 59)
    const first = { ...trade(8), entryTime, exitTime: Date.UTC(2026, 11, 21, 2) }
    const second = { ...first, id: 1, pnl: -8 }
    const next = { ...first, id: 2, entryTime: Date.UTC(2026, 11, 21), pnl: -1 }
    const trades = [
      first,
      second,
      next,
      { ...first, open: true },
      { ...first, exitTime: null },
      { ...first, exitPrice: null },
    ]
    const utc = tradingHours(trades, 'utc')
    expect(utc[6]![23]).toEqual({ pnl: 0, trades: [first, second] })
    expect(utc[0]![0]).toEqual({ pnl: -1, trades: [next] })
    expect(utc[0]![2]).toBeNull()
    const shanghai = tradingHours(trades, 'Asia/Shanghai')
    expect(shanghai[6]![23]).toBeNull()
    expect(shanghai[0]![7]?.trades[1]).toBe(second)
    expect(shanghai[0]![8]?.pnl).toBe(-1)
  })

  it('没有已平仓交易时全周 24 小时都没有读数', () => {
    expect(tradingHours([trade(7, true)], 'utc').flat()).toEqual(Array(7 * 24).fill(null))
  })

  it('夏令时退回同一小时，保留两段的全部交易，切换时段后不沿用原交易的回放', () => {
    const run = { key: 'chart:ma', symbol: 'BTCUSDT' }
    const trades = Array.from({ length: 10_000 }, (_, id) => {
      const entryTime = Date.UTC(2026, 10, 1, 5, 0, id)
      return { ...trade(-1), id, entryTime, exitTime: entryTime + 1000 }
    })
    const sunday = tradingHours(trades, 'America/New_York')[6]!
    expect(sunday[1]?.pnl).toBe(-7200)
    expect(sunday[2]?.trades).toHaveLength(2800)
    const focus = { runKey: run.key, symbol: run.symbol, trade: trades[0]! }
    expect(focusedTrade(run, sunday[1]!.trades, focus)).toBe(trades[0])
    expect(focusedTrade(run, sunday[2]!.trades, focus)).toBeUndefined()
  })

  it('重算后只选中同一策略、品种、编号和进场时间的交易，回放用最新的平仓信息', () => {
    const run = { key: 'chart:ma', symbol: 'BTCUSDT' }
    const focus = { runKey: run.key, symbol: run.symbol, trade: trade(3, true) }
    const closed = trade(5)
    const trades = [{ ...closed, id: 1 }, closed]
    expect(focusedTrade(run, trades, focus)).toBe(closed)
    expect(focusedTrade(run, trades, null)).toBeUndefined()
    expect(focusedTrade({ ...run, key: 'chart:tsmom' }, trades, focus)).toBeUndefined()
    expect(focusedTrade({ ...run, symbol: 'ETHUSDT' }, trades, focus)).toBeUndefined()
    expect(focusedTrade(run, [{ ...closed, entryTime: 2 }], focus)).toBeUndefined()
  })

  it('原件只收完整平仓，保留盈亏、浮盈浮亏、信号和精确价格', () => {
    const closed = { ...trade(-2), id: 4, entryPrice: 0.0000000125, maxRunup: 2, maxDrawdown: -3, exitSignal: 1 }
    const trades = [closed, trade(200, true), { ...trade(10), exitTime: null }, { ...trade(30), exitPrice: null }]
    expect(closedTrades(trades, ['买入', '止损'], '平仓')).toEqual([
      {
        id: '4',
        side: 'long',
        entryTime: 0,
        exitTime: 1,
        entryPrice: closed.entryPrice,
        exitPrice: 98,
        quantity: 1,
        pnl: -2,
        maxRunup: 2,
        maxDrawdown: -3,
        entrySignal: '买入',
        exitSignal: '止损',
      },
    ])
    expect(closedTrades([trade(0)], [], '平仓')[0]).toMatchObject({ entrySignal: '#0', exitSignal: '平仓' })
  })

  it('已平的交易进净盈亏、胜率、盈亏因子；没平的单列', () => {
    // 已平 +30、−10、+5：净 25，总盈利 35，总亏损 −10，因子 3.5，胜率 2/3；未平 +7。
    const stats = reportStats([trade(30), trade(-10), trade(5), trade(7, true)], [1000, 1030, 1020, 1025], 1000)
    expect(stats).toMatchObject({
      count: 3,
      wins: 2,
      losses: 1,
      netProfit: 25,
      grossProfit: 35,
      grossLoss: -10,
      profitFactor: 3.5,
      openPnl: 7,
      largestWin: 30,
      largestLoss: -10,
      commission: 2,
      finalEquity: 1025,
    })
    expect(stats.winRate).toBeCloseTo(2 / 3, 10)
    expect(stats.totalReturn).toBeCloseTo(0.025, 10)
    // 前高 1030 回到 1020：−10，−10 / 1030。
    expect(stats.maxDrawdown).toBe(-10)
    expect(stats.maxDrawdownPct).toBeCloseTo(-10 / 1030, 10)
  })

  it('没有交易：胜率、平均是空，因子是空', () => {
    const stats = reportStats([], [1000], 1000)
    expect(stats).toMatchObject({ count: 0, winRate: null, avgTrade: null, profitFactor: null, netProfit: 0 })
  })

  it('最大回撤额与回撤率各按自己的谷底和恢复点定位，不把百分比除以期初资金', () => {
    const equity = [100, 80, 100, 200, 170, 190, 201]
    const times = equity.map((_, i) => i)
    // 先从 100 跌到 80（-20%），再从 200 跌到 170（-15%），金额更深的是后一次。
    const amounts = equityPoints(times, equity, 100)
    const rates = equityPoints(times, equity, 100, 'rate')
    const stats = reportStats([], equity, 100)
    expect(drawdownWindow(amounts)).toEqual({ peak: 3, trough: 4, recovered: 6 })
    expect(drawdownWindow(rates)).toEqual({ peak: 0, trough: 1, recovered: 2 })
    expect(amounts[4]!.drawdown).toBe(stats.maxDrawdown)
    expect(rates[1]!.drawdown).toBe(stats.maxDrawdownPct)
    expect(rates[4]!.drawdown).toBeCloseTo(-0.15)
    expect(rates.map((point) => point.equity)).toEqual(equity)
    expect(drawdownWindow(equityPoints([1, 2], [80, 90], 100, 'rate'))).toEqual({
      peak: null,
      trough: 0,
      recovered: null,
    })
    expect(drawdownWindow(equityPoints([1, 2], [110, 120], 100, 'rate'))).toBeNull()
    expect(equityPoints([1], [0], 0, 'rate')).toEqual([])
  })

  it('权益曲线每根一点，回撤离前高', () => {
    expect(equityPoints([1, 2, 3], [1000, 990, 1010], 1000)).toEqual([
      { time: 1, equity: 1000, drawdown: 0 },
      { time: 2, equity: 990, drawdown: -10 },
      { time: 3, equity: 1010, drawdown: 0 },
    ])
  })
})

describe('报告标题：策略显示名 · 品种名称（#2271）', () => {
  const translate = (message: MessageDescriptor) => String(message.message)
  const maCross = exampleReportName('ma-cross')

  it('内置示例用中文显示名，品种用目录里的简称，不显示内部 id', () => {
    expect(
      reportTitle(
        { title: 'MA Cross', titleMessage: maCross, symbol: '300750.XSHE', symbolName: '宁德时代' },
        translate,
      ),
    ).toBe('均线交叉 · 宁德时代')
  })

  it('加密品种写显示代码（永续带 .P）；目录没到、没有简称时也写显示代码，不是 300750.XSHE', () => {
    expect(reportTitle({ title: 'MA Cross', titleMessage: maCross, symbol: 'BTCUSDT-PERP.BINANCE' }, translate)).toBe(
      '均线交叉 · BTCUSDT.P',
    )
    expect(reportTitle({ title: 'MA Cross', titleMessage: maCross, symbol: '300750.XSHE' }, translate)).toBe(
      '均线交叉 · 300750',
    )
  })

  it('用户改过的脚本、Pine 策略没有中文显示名，用脚本声明的标题', () => {
    expect(reportTitle({ title: 'My Strategy', symbol: '600519.XSHG', symbolName: '贵州茅台' }, translate)).toBe(
      'My Strategy · 贵州茅台',
    )
  })

  it('三个内置策略示例都有报告用的名字，形态示例没有', () => {
    const named = EXAMPLE_SCRIPTS.filter((example) => exampleReportName(example.id) !== undefined).map((e) => e.id)
    expect(named).toEqual(['ma-cross', 'turtle', 'limit-up'])
  })
})

describe('点图找回撤和交易（权益图联动）', () => {
  const equity = [100, 80, 100, 200, 170, 150, 190, 201]
  const points = equityPoints(
    equity.map((_, i) => i),
    equity,
    100,
  )

  it('点到哪一根，就是包着它的那一段回撤：前高、谷底、收复；在前高上的点不属于任何一段', () => {
    expect(drawdownAt(points, 1)).toEqual({ peak: 0, trough: 1, recovered: 2 })
    expect(drawdownAt(points, 4)).toEqual({ peak: 3, trough: 5, recovered: 7 })
    expect(drawdownAt(points, 5)).toEqual({ peak: 3, trough: 5, recovered: 7 })
    expect(drawdownAt(points, 3)).toBeNull()
    // 期末还没收复：recovered 是 null；一开始就亏时没有前高。
    expect(drawdownAt(equityPoints([0, 1, 2], [100, 90, 95], 100), 2)).toEqual({ peak: 0, trough: 1, recovered: null })
    expect(drawdownAt(equityPoints([0, 1], [80, 85], 100), 1)).toEqual({ peak: null, trough: 0, recovered: null })
  })

  it('点哪个时刻，就是那时持有的那笔；空仓时取离得最近的一笔；没有交易是空', () => {
    const a = { ...trade(5), id: 0, entryTime: 10, exitTime: 20 }
    const b = { ...trade(-3), id: 1, entryTime: 40, exitTime: 60 }
    const c = { ...trade(1, true), id: 2, entryTime: 80 }
    expect(tradeAtTime([a, b, c], 15)).toBe(a)
    expect(tradeAtTime([a, b, c], 50)).toBe(b)
    expect(tradeAtTime([a, b, c], 200)).toBe(c)
    expect(tradeAtTime([a, b, c], 28)).toBe(a)
    expect(tradeAtTime([a, b, c], 33)).toBe(b)
    expect(tradeAtTime([], 5)).toBeNull()
  })
})
