// SPDX-License-Identifier: GPL-3.0-only
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import { loadPine, type PineBar, type PineResult, type PineStrategy } from './index'

// 审查（Astra）对 e8e5b1030 找出的五个真问题，各一条原例；再加一组随机单子序列，把风控平仓、反手、手续费、
// margin 0/20/100 混在一起，查账本的不变量。规则见 docs/architecture/adr/0066-pine-margin-and-ruin.md。

const wasm = readFileSync(fileURLToPath(new URL('../wasm/pine.wasm', import.meta.url)))
const HOUR = 3_600_000
type Ohlc = readonly [open: number, high: number, low: number, close: number]
const bars = (list: readonly (number | Ohlc)[]): PineBar[] =>
  list.map((item, index) => {
    const [open, high, low, close] = typeof item === 'number' ? [item, item, item, item] : item
    return [1.7e12 + index * HOUR, open, high, low, close, 100] as const
  })

async function execute(source: string, list: readonly (number | Ohlc)[]): Promise<Extract<PineResult, { ok: true }>> {
  const pine = await loadPine(wasm)
  const result = pine.run({ source, bars: bars(list), intervalMs: HOUR, ticker: 'T', tick: 0.01 })
  if (!result.ok || !result.strategy) throw new Error(JSON.stringify(result))
  return result
}
const run = async (source: string, list: readonly (number | Ohlc)[]) => (await execute(source, list)).strategy!

const closed = (strategy: PineStrategy) => strategy.trades.slice(0, strategy.closed)
const net = (strategy: PineStrategy) => closed(strategy).reduce((sum, trade) => sum + trade.profit, 0)
const last = (strategy: PineStrategy) => strategy.equity.at(-1) ?? 0

describe('审查的五个原例', () => {
  it('1 风控平仓的手续费把本金亏穿：照样亏光封底，净利润不低于本金亏完', async () => {
    const strategy = await run(
      [
        '//@version=6',
        'strategy("t", initial_capital=1000, margin_long=0, margin_short=0, commission_type=strategy.commission.percent, commission_value=0.1)',
        'strategy.risk.max_drawdown(20, strategy.percent_of_equity)',
        'if bar_index == 0',
        '    strategy.entry("L", strategy.long, 50)',
        '',
      ].join('\n'),
      [100, 100, 80.15, 105],
    )
    expect(strategy.ruin).not.toBeNull()
    expect(net(strategy)).toBeGreaterThanOrEqual(-1000 - 1e-6)
    expect(Math.min(...strategy.equity.map((value) => value ?? 0))).toBeGreaterThanOrEqual(-1e-6)
  })

  it('2 平仓手续费耗尽本金：同一单反手的开仓那半不成交，不会开空再记成盈利', async () => {
    const strategy = await run(
      [
        '//@version=6',
        'strategy("t", initial_capital=1000, margin_long=0, margin_short=0, commission_type=strategy.commission.percent, commission_value=0.1)',
        'if bar_index == 0',
        '    strategy.entry("L", strategy.long, 50)',
        'if bar_index == 1',
        '    strategy.entry("S", strategy.short, 50)',
        '',
      ].join('\n'),
      [100, 100, 80.15, 100, 100],
    )
    expect(strategy.ruin?.bar).toBe(2)
    expect(strategy.trades.filter((trade) => !trade.long)).toHaveLength(0)
    expect(strategy.trades.filter((trade) => trade.profit > 0)).toHaveLength(0)
    expect(net(strategy)).toBeGreaterThanOrEqual(-1000 - 1e-6)
  })

  it('2 强平以后挂着的单也不成交', async () => {
    const strategy = await run(
      [
        '//@version=6',
        'strategy("t", initial_capital=1000, margin_long=0, margin_short=0, commission_type=strategy.commission.percent, commission_value=0.1)',
        'if bar_index == 0',
        '    strategy.entry("L", strategy.long, 50)',
        'if bar_index == 1',
        '    strategy.entry("S", strategy.short, 50, limit=90)',
        '    strategy.entry("M", strategy.long, 50, stop=120)',
        '',
      ].join('\n'),
      [100, 100, 80.15, 100, 130, 130],
    )
    expect(strategy.ruin).not.toBeNull()
    const bar = strategy.ruin!.bar
    expect(strategy.trades.every((trade) => trade.entry_bar <= bar)).toBe(true)
  })

  it('3 强平的交易只算到强平那一刻：最大浮盈不含离场以后的行情，也就不会改后面的信号', async () => {
    const strategy = await run(
      [
        '//@version=6',
        'strategy("t", initial_capital=1000, margin_long=20)',
        'if bar_index == 0',
        '    strategy.entry("L", strategy.long, 50)',
        'if strategy.closedtrades > 0 and strategy.closedtrades.max_runup(0) > 0',
        '    strategy.entry("S", strategy.short, 1)',
        '',
      ].join('\n'),
      [100, 100, [100, 115, 90, 100], 100, 130],
    )
    expect(strategy.trades[0]!.exit_id).toBe('Margin call')
    expect(strategy.trades[0]!.max_runup).toBe(0)
    expect(strategy.trades).toHaveLength(1)
    expect(last(strategy)).toBeCloseTo(500, 6)
  })

  it('4 margin_long 写成常量表达式（math.*、input 默认值）：算出来用，不静默按 100', async () => {
    const script = (margin: string, pre = '') =>
      `//@version=6\n${pre}strategy("t", initial_capital=1000, margin_long=${margin})\nif bar_index == 0\n    strategy.entry("L", strategy.long, 50)\n`
    for (const [margin, pre] of [
      ['20', ''],
      ['math.round(100.0 / 5)', ''],
      ['math.max(10, 20)', ''],
      ['m', 'm = input.int(20, "m")\n'],
      ['m * 2', 'm = 10\n'],
    ] as const) {
      const result = await execute(script(margin, pre), [100, 100, 101])
      expect(result.strategy!.margin, margin).toEqual({ long: 20, short: 100, declared: true })
      expect(last(result.strategy!), margin).toBeCloseTo(1050, 6)
    }
  })

  it('4 算不出或写错的参数明确警告，不静默', async () => {
    for (const [argument, name] of [
      ['margin_long=close', 'margin_long'],
      ['margin_long=-5', 'margin_long'],
      ['commission_value=close', 'commission_value'],
      ['initial_capital=0', 'initial_capital'],
      ['default_qty_value=close', 'default_qty_value'],
      ['pyramiding=close', 'pyramiding'],
      ['default_qty_type=5', 'default_qty_type'],
    ] as const) {
      const result = await execute(
        `//@version=6\nstrategy("t", ${argument})\nif bar_index == 0\n    strategy.entry("L", strategy.long, 1)\n`,
        [100, 100, 101],
      )
      expect(
        result.warnings.some((item) => item.code === 'PINE7010' && item.message.includes(`'${name}'`)),
        argument,
      ).toBe(true)
    }
    const fine = await execute(
      '//@version=6\nstrategy("t", initial_capital=2000, commission_value=math.abs(-0.1), margin_long=0)\nif bar_index == 0\n    strategy.entry("L", strategy.long, 1)\n',
      [100, 100, 101],
    )
    expect(fine.warnings.filter((item) => item.code === 'PINE7010')).toHaveLength(0)
    expect(fine.strategy!.initial_capital).toBe(2000)
  })

  it('5 Margin call 的成交算进日内成交次数：入场加强平两次，风控当日停手', async () => {
    const strategy = await run(
      [
        '//@version=6',
        'strategy("t", initial_capital=1000, margin_long=20)',
        'strategy.risk.max_intraday_filled_orders(2)',
        'if bar_index == 0',
        '    strategy.entry("L", strategy.long, 50)',
        '',
      ].join('\n'),
      [100, [100, 103, 98, 102], 130],
    )
    expect(strategy.trades.some((trade) => trade.exit_id === 'Margin call')).toBe(true)
    expect(strategy.trades.at(-1)!.exit_id).toBe('Close position order')
    expect(strategy.open_profit).toBe(0)
    expect(last(strategy)).toBeCloseTo(1034.69, 1)
  })
})

describe('第二轮审查的三条原例', () => {
  it('1 部分平仓带滑点：剩下的仓位按行情价估，不按带滑点的成交价估，不会误判亏光', async () => {
    const strategy = await run(
      [
        '//@version=6',
        'strategy("t", initial_capital=1000, margin_long=0, margin_short=0, slippage=10)',
        'if bar_index == 0',
        '    strategy.entry("L", strategy.long, 50)',
        'if bar_index == 1',
        '    strategy.close("L", qty=1)',
        '',
      ].join('\n'),
      [100, 100, 80.15, 100],
    )
    expect(strategy.ruin).toBeNull()
    expect(last(strategy)).toBeCloseTo(975.05, 1)
  })

  it('2 风控平仓在记权益之后：这一根的权益点要重记，扣掉平仓手续费', async () => {
    const strategy = await run(
      [
        '//@version=6',
        'strategy("t", initial_capital=1000, margin_long=20, commission_type=strategy.commission.percent, commission_value=0.1)',
        'strategy.risk.max_intraday_filled_orders(2)',
        'if bar_index == 0',
        '    strategy.entry("L", strategy.long, 50)',
        '',
      ].join('\n'),
      [100, [100, 103, 98, 102]],
    )
    expect(strategy.open_profit).toBe(0)
    expect(last(strategy)).toBeCloseTo(1000 + net(strategy), 6)
  })

  it('2 风控平仓亏穿本金的那一根：权益点是 0，不是平仓前的 2.5', async () => {
    const strategy = await run(
      [
        '//@version=6',
        'strategy("t", initial_capital=1000, margin_long=0, margin_short=0, commission_type=strategy.commission.percent, commission_value=0.1)',
        'strategy.risk.max_drawdown(20, strategy.percent_of_equity)',
        'if bar_index == 0',
        '    strategy.entry("L", strategy.long, 50)',
        '',
      ].join('\n'),
      [100, 100, 80.15, 105],
    )
    expect(strategy.ruin?.bar).toBe(2)
    expect(strategy.equity[2]).toBeCloseTo(0, 9)
  })

  it('3 math.* 的具名参数按名字对位，不按写的顺序；认不出的名字警告，不硬套', async () => {
    const script = (margin: string) =>
      `//@version=6\nstrategy("t", initial_capital=1000, margin_long=${margin})\nif bar_index == 0\n    strategy.entry("L", strategy.long, 5)\n`
    for (const [margin, want] of [
      ['math.round(precision=1, number=20.04)', 20],
      ['math.round(20.04, precision=1)', 20],
      ['math.pow(exponent=2, base=3)', 9],
      ['math.max(number1=5, number0=20)', 20],
      ['math.abs(number=-20)', 20],
    ] as const) {
      const result = await execute(script(margin), [100, 100, 101])
      expect(result.strategy!.margin.long, margin).toBe(want)
      expect(
        result.warnings.filter((item) => item.code === 'PINE7010'),
        margin,
      ).toHaveLength(0)
    }
    const pine = await loadPine(wasm)
    const badName = pine.run({
      source: script('math.round(num=20.04)'),
      bars: bars([100, 100, 101]),
      intervalMs: HOUR,
      ticker: 'T',
      tick: 0.01,
    })
    expect(badName.ok).toBe(false)
    if (!badName.ok) {
      expect(badName.diagnostics?.some((item) => item.code === 'PINE3077' && item.message.includes("'num'"))).toBe(true)
    }
    for (const margin of ['math.round(number=20, number=30)', 'math.max(number0=1, number2=5)']) {
      const result = await execute(script(margin), [100, 100, 101])
      expect(result.strategy!.margin.long, margin).toBe(100)
      expect(
        result.warnings.some((item) => item.code === 'PINE7010' && item.message.includes("'margin_long'")),
        margin,
      ).toBe(true)
    }
  })
})

function generator(seed: number) {
  let state = seed >>> 0
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
}

describe('账本不变量：风控平仓、反手、手续费、margin 0/20/100 混在一起的随机单子序列', () => {
  it('净利润 = 各笔盈亏之和、权益曲线终点 = 本金 + 净利润、亏光以后成交数不增、权益不为负', async () => {
    let ruined = 0
    let risked = 0
    let called = 0
    for (let index = 0; index < 300; index++) {
      const random = generator(31_000 + index)
      const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
      const count = 50 + Math.floor(random() * 50)
      const wild = pick([0.02, 0.06, 0.15, 0.3])
      let close = 100
      const list: Ohlc[] = Array.from({ length: count }, () => {
        const open = close
        close = Math.max(0.5, open * (1 + (random() - 0.5) * wild * 2))
        return [
          open,
          Math.max(open, close) * (1 + random() * wild * 0.5),
          Math.min(open, close) * (1 - random() * wild * 0.5),
          close,
        ]
      })
      const actions = Array.from({ length: count }, () => pick([0, 0, 0, 1, 1, 2, 2, 3, 4, 5, 6]))
      const margin = pick([
        '',
        ', margin_long=0, margin_short=0',
        ', margin_long=20, margin_short=20',
        ', margin_long=100, margin_short=100',
      ])
      const commissionKind = pick(['none', 'percent', 'order'] as const)
      const commission = {
        none: '',
        percent: ', commission_type=strategy.commission.percent, commission_value=0.1',
        order: ', commission_type=strategy.commission.cash_per_order, commission_value=3',
      }[commissionKind]
      const slippage = pick(['', ', slippage=8'])
      const quantity = pick([
        'default_qty_type=strategy.percent_of_equity, default_qty_value=' + pick([30, 100, 300, 900]),
        'default_qty_type=strategy.fixed, default_qty_value=' + pick([1, 6, 40]),
      ])
      const risk = pick([
        '',
        'strategy.risk.max_drawdown(' + pick([10, 30]) + ', strategy.percent_of_equity)',
        'strategy.risk.max_intraday_filled_orders(' + pick([2, 4]) + ')',
        'strategy.risk.max_intraday_loss(' + pick([5, 20]) + ', strategy.percent_of_equity)',
      ])
      const source = [
        '//@version=6',
        `strategy("r", initial_capital=1000, ${quantity}, pyramiding=${pick([1, 3])}${commission}${slippage}${margin})`,
        risk,
        `var acts = array.from(${actions.join(', ')})`,
        'act = array.get(acts, bar_index)',
        'if act == 1',
        '    strategy.entry("L", strategy.long)',
        'if act == 2',
        '    strategy.entry("S", strategy.short)',
        'if act == 3',
        '    strategy.close_all()',
        'if act == 4',
        '    strategy.order("O", strategy.long, 3)',
        'if act == 5',
        '    strategy.order("P", strategy.short, 3)',
        'if act == 6',
        '    strategy.exit("X", "L", stop=close * 0.97, limit=close * 1.04)',
        '',
      ].join('\n')
      const strategy = await run(source, list)
      const where = `case ${index}: ${source}`
      const equity = strategy.equity.map((value) => value ?? 0)
      expect(Math.min(...equity), where).toBeGreaterThanOrEqual(-1e-6)
      const total = net(strategy)
      expect(total, where).toBeGreaterThanOrEqual(-1000 - 1e-6)
      // 权益曲线终点 = 本金 + 净利润 + 没平仓的浮盈。
      expect(last(strategy), where).toBeCloseTo(1000 + total + strategy.open_profit, 5)
      if (strategy.ruin) {
        ruined += 1
        const bar = strategy.ruin.bar
        expect(
          strategy.trades.every((trade) => trade.entry_bar <= bar),
          where,
        ).toBe(true)
        expect(
          strategy.trades.every((trade) => trade.exit_bar === null || trade.exit_bar <= bar),
          where,
        ).toBe(true)
        expect(strategy.open_profit, where).toBe(0)
        expect(
          equity.slice(bar).every((value) => Math.abs(value) < 1e-6),
          where,
        ).toBe(true)
        expect(total, where).toBeCloseTo(-1000, 5)
      }
      // 每一根的权益点 = 本金 + 到这一根为止已平的盈亏 + 这一根收盘还开着的仓位的浮盈（扣进场手续费）。
      // 按每笔进场手续费能从交易行算出来的（没手续费、按比例）逐根断言，按单收费的只在空仓的根断言。
      for (let at = 0; at < count; at++) {
        const realized = strategy.trades
          .filter((trade) => trade.exit_bar !== null && trade.exit_bar <= at)
          .reduce((sum, trade) => sum + trade.profit, 0)
        const open = strategy.trades.filter(
          (trade) => trade.entry_bar <= at && (trade.exit_bar === null || trade.exit_bar > at),
        )
        if (commissionKind === 'order' && open.length > 0) continue
        const closePrice = Math.round(list[at]![3] * 100) / 100
        const floating = open.reduce((sum, trade) => {
          const entryFee = commissionKind === 'percent' ? (trade.quantity * trade.entry_price * 0.1) / 100 : 0
          return sum + (closePrice - trade.entry_price) * (trade.long ? 1 : -1) * trade.quantity - entryFee
        }, 0)
        expect(equity[at], `${where} bar ${at}`).toBeCloseTo(
          strategy.ruin && at >= strategy.ruin.bar ? 0 : 1000 + realized + floating,
          5,
        )
      }
      // 每笔交易的最大浮盈浮亏只算到它离场：浮盈不超过「最好价 - 进场价」的量，浮亏同理，且都是正数。
      for (const trade of closed(strategy)) {
        expect(trade.max_runup, where).toBeGreaterThanOrEqual(0)
        expect(trade.max_drawdown, where).toBeGreaterThanOrEqual(0)
      }
      risked += strategy.trades.filter((trade) => trade.exit_id === 'Close position order').length
      called += strategy.trades.filter((trade) => trade.exit_id === 'Margin call').length
    }
    expect(ruined).toBeGreaterThan(5)
    expect(risked).toBeGreaterThan(5)
    expect(called).toBeGreaterThan(5)
  })
})
