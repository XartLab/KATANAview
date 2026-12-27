// SPDX-License-Identifier: GPL-3.0-only
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import { loadPine, type PineBar, type PineStrategy } from './index'

// 随机对照（#3254 对脚本策略也是这么做的）：
// 1. 任何随机的单子序列，权益到 0 或以下之后没有新开仓，净利润不低于本金亏完；
// 2. margin 写成 0（不检查）时，只要没亏光，结果跟加保证金模型之前的引擎逐笔相同（指纹存在 margin-zero.golden.json，
//    是用改动前的引擎跑出来的；UPDATE_MARGIN_GOLDEN=1 重写，只在引擎有意改了撮合时用）。

const wasm = readFileSync(fileURLToPath(new URL('../wasm/pine.wasm', import.meta.url)))
const GOLDEN = fileURLToPath(new URL('./margin-zero.golden.json', import.meta.url))
const HOUR = 3_600_000
const CASES = 120

function generator(seed: number) {
  let state = seed >>> 0
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
}

type Case = { source: (margin: string) => string; bars: PineBar[] }

function makeCase(index: number): Case {
  const random = generator(9000 + index)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  const count = 60 + Math.floor(random() * 60)
  const wild = pick([0.01, 0.04, 0.12, 0.3])
  let close = 100
  const bars: PineBar[] = Array.from({ length: count }, (_, at) => {
    const open = close
    close = Math.max(0.5, open * (1 + (random() - 0.5) * wild * 2))
    const high = Math.max(open, close) * (1 + random() * wild * 0.5)
    const low = Math.min(open, close) * (1 - random() * wild * 0.5)
    return [1.7e12 + at * HOUR, open, high, low, close, 100] as const
  })
  const actions = Array.from({ length: count }, () => pick([0, 0, 0, 1, 1, 2, 2, 3, 4, 5]))
  const quantity = pick([
    'default_qty_type=strategy.percent_of_equity, default_qty_value=' + pick([20, 100, 250, 600]),
    'default_qty_type=strategy.fixed, default_qty_value=' + pick([1, 5, 40]),
    'default_qty_type=strategy.cash, default_qty_value=' + pick([500, 3000]),
  ])
  const pyramiding = pick([1, 2, 4])
  const commission = pick(['', ', commission_type=strategy.commission.percent, commission_value=0.1'])
  const source = (margin: string) =>
    [
      '//@version=6',
      `strategy("r", initial_capital=1000, ${quantity}, pyramiding=${pyramiding}${commission}${margin})`,
      `var acts = array.from(${actions.join(', ')})`,
      'act = array.get(acts, bar_index)',
      'if act == 1',
      '    strategy.entry("L" + str.tostring(bar_index % 3), strategy.long)',
      'if act == 2',
      '    strategy.entry("S" + str.tostring(bar_index % 3), strategy.short)',
      'if act == 3',
      '    strategy.close_all()',
      'if act == 4',
      '    strategy.order("O", strategy.long, 2)',
      'if act == 5',
      '    strategy.order("P", strategy.short, 2)',
      '',
    ].join('\n')
  return { source, bars }
}

async function run(testCase: Case, margin: string): Promise<PineStrategy> {
  const pine = await loadPine(wasm)
  const result = pine.run({
    source: testCase.source(margin),
    bars: testCase.bars,
    intervalMs: HOUR,
    ticker: 'T',
    tick: 0.01,
  })
  if (!result.ok || !result.strategy) throw new Error(JSON.stringify(result))
  return result.strategy
}

const fingerprint = (strategy: PineStrategy) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        // 历史基准没有试算的开仓序号与根内位置。原有成交字段和权益仍逐项比对。
        trades: strategy.trades.map(
          ({ entry_sequence: _order, entry_point: _in, exit_point: _out, ...trade }) => trade,
        ),
        closed: strategy.closed,
        equity: strategy.equity,
        open_profit: strategy.open_profit,
      }),
    )
    .digest('hex')

type Golden = Record<string, { fingerprint: string; broke: boolean }>

describe('Pine 保证金与亏光：随机单子序列', () => {
  it('权益到 0 或以下之后没有新开仓，净利润不低于本金亏完（各种保证金）', async () => {
    let ruined = 0
    let called = 0
    for (let index = 0; index < CASES; index++) {
      const testCase = makeCase(index)
      for (const margin of ['', ', margin_long=0, margin_short=0', ', margin_long=20, margin_short=50']) {
        const strategy = await run(testCase, margin)
        const where = `case ${index} ${margin}`
        const equity = strategy.equity.map((value) => value ?? 0)
        const first = equity.findIndex((value) => value <= 1e-9)
        if (first >= 0) {
          ruined += 1
          expect(strategy.ruin, where).not.toBeNull()
          expect(strategy.ruin!.bar, where).toBe(first)
          expect(
            strategy.trades.every((trade) => trade.entry_bar <= first),
            where,
          ).toBe(true)
          expect(
            strategy.trades.every((trade) => trade.exit_bar === null || trade.exit_bar <= first),
            where,
          ).toBe(true)
          expect(
            equity.slice(first).every((value) => Math.abs(value) < 1e-6),
            where,
          ).toBe(true)
        } else {
          expect(strategy.ruin, where).toBeNull()
        }
        expect(Math.min(...equity), where).toBeGreaterThanOrEqual(-1e-6)
        const net = strategy.trades.reduce((sum, trade) => sum + trade.profit, 0)
        expect(net, where).toBeGreaterThanOrEqual(-1000 - 1e-6)
        called += strategy.trades.filter((trade) => trade.exit_id === 'Margin call').length
      }
    }
    // 生成器要真的碰到这两种情况，不然上面是空测。
    expect(ruined).toBeGreaterThan(5)
    expect(called).toBeGreaterThan(5)
  })

  it('margin 写 0：没亏光的跟加保证金之前的引擎逐笔相同', async () => {
    const found: Golden = {}
    const ruined = new Set<string>()
    for (let index = 0; index < CASES; index++) {
      const strategy = await run(makeCase(index), ', margin_long=0, margin_short=0')
      found[String(index)] = {
        fingerprint: fingerprint(strategy),
        broke: strategy.equity.some((value) => (value ?? 0) <= 1e-9),
      }
      // 以前的引擎只看每根收盘的权益；现在 K 线里亏光也算，这样的不比（上一条测它们）。
      if (strategy.ruin !== null) ruined.add(String(index))
    }
    if (process.env.UPDATE_MARGIN_GOLDEN === '1') {
      writeFileSync(GOLDEN, JSON.stringify(found, null, 1) + '\n')
      return
    }
    const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Golden
    let compared = 0
    for (const [index, want] of Object.entries(golden)) {
      if (want.broke || ruined.has(index)) continue
      compared += 1
      expect(found[index]!.fingerprint, `case ${index}`).toBe(want.fingerprint)
    }
    expect(compared).toBeGreaterThan(60)
  })
})
