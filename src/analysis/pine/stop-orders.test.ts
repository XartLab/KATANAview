// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { loadPine, type PineBar } from '@katanaview/pine-wasm'
import { expect, it } from 'vite-plus/test'

const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))

async function trades(body: string, prices: number[], settings = '', tick = 0.01) {
  const pine = await loadPine(wasm)
  const source = `//@version=6\nstrategy("stop"${settings ? `, ${settings}` : ''})\n${body}\n`
  const bars = prices.map((p, i): PineBar => [1.7e12 + i * 60_000, p, p + 0.5, p - 0.5, p, 10])
  const run = pine.run({ source, bars, intervalMs: 60_000, ticker: 'T', tick })
  if (!run.ok || !run.strategy) throw new Error(JSON.stringify(run))
  return run.strategy.trades
}

it('卖出止损下单时已触发，反向跳高仍按开盘成交', async () => {
  const result = await trades('if bar_index == 0\n    strategy.order("S", strategy.short, stop=11)', [10, 13])
  expect(result[0]).toMatchObject({ entry_bar: 1, entry_price: 13, long: false })
})

it('止损限价在下单时激活，未到限价不成交，后续无须再触发', async () => {
  const result = await trades(
    'if bar_index == 0\n    strategy.entry("L", strategy.long, stop=9, limit=6)',
    [12, 7, 6.25],
  )
  expect(result[0]).toMatchObject({ entry_bar: 2, entry_price: 6 })
})

it('同一开盘激活并成交全部已触价的止损限价单', async () => {
  const orders = Array.from({ length: 33 }, (_, i) => `    strategy.order("L${i}", strategy.long, stop=9, limit=8)`)
  const result = await trades(`if bar_index == 0\n${orders.join('\n')}`, [12, 7])
  expect(result.map((trade) => trade.entry_price)).toEqual(Array(33).fill(7))
})

it('同名持仓的止损在反跳开盘对每笔只平一次指定比例', async () => {
  const result = await trades(
    `if bar_index < 2
    strategy.order("E", strategy.long, qty=2)
if bar_index == 2
    strategy.exit("X", "E", stop=11, qty_percent=50)`,
    [12, 12, 10, 13, 9],
  )
  expect(result.map((trade) => [trade.entry_bar, trade.quantity, trade.exit_price])).toEqual([
    [1, 1, 13],
    [2, 1, 13],
    [1, 1, null],
    [2, 1, null],
  ])
})

it('同一根改价替换先前已激活的止损单', async () => {
  const result = await trades(
    'if bar_index == 0\n    strategy.entry("L", strategy.long, stop=9)\n    strategy.entry("L", strategy.long, stop=15)',
    [12, 7, 14.75],
  )
  expect(result[0]).toMatchObject({ entry_bar: 2, entry_price: 15 })
})

it('出场止损只对下单时已有的仓位触发一次，按指定数量平仓', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("E", strategy.long, qty=2)
if bar_index == 1
    strategy.exit("X", "E", stop=11, qty=1)`,
    [12, 10, 13],
  )
  expect(result.map((trade) => [trade.quantity, trade.exit_price])).toEqual([
    [1, 13],
    [1, null],
  ])
})

it('等待入场的保护单不能被入场前的收盘价触发', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("E", strategy.long)
    strategy.exit("X", "E", stop=11)`,
    [10, 13, 12],
  )
  expect(result[0]).toMatchObject({ entry_bar: 1, exit_bar: null })
})

for (const [side, price, stop, limit, next] of [
  ['long', 10, 11, 16, 13],
  ['short', 14, 13, 8, 11],
] as const) {
  it(`${side} 已持仓的出场止损下单即触发，下一根退回也平仓`, async () => {
    const result = await trades(
      `if bar_index == 0
    strategy.entry("E", strategy.${side})
if bar_index == 1
    strategy.exit("X", "E", stop=${stop}, limit=${limit})`,
      [12, price, next],
    )
    expect(result[0]).toMatchObject({ exit_bar: 2, exit_price: next, exit_id: 'X' })
  })
}

for (const [side, stop, limit] of [
  ['long', 10.54, 9.46],
  ['short', 9.46, 10.54],
] as const) {
  for (const [kind, price] of [
    ['stop', stop],
    ['limit', limit],
  ] as const) {
    it(`${side} 入场 ${kind} 先收至 0.1 再判断触价`, async () => {
      const result = await trades(
        `if bar_index == 0\n    strategy.entry("E", strategy.${side}, ${kind}=${price})`,
        [10, 10],
        '',
        0.1,
      )
      expect(result[0]).toMatchObject({ entry_bar: 1, entry_price: price > 10 ? 10.5 : 9.5 })
    })
    it(`${side} 出场 ${kind} 先收至 0.1 再判断触价`, async () => {
      const trigger = kind === 'stop' ? limit : stop
      const result = await trades(
        `if bar_index == 0\n    strategy.entry("E", strategy.${side})\nif bar_index == 1\n    strategy.exit("X", ${kind}=${trigger})`,
        [10, 10, 10],
        '',
        0.1,
      )
      expect(result[0]).toMatchObject({ exit_bar: 2, exit_price: trigger > 10 ? 10.5 : 9.5 })
    })
  }
}

const onClose = 'process_orders_on_close=true'
for (const [side, args] of [
  ['long', 'stop=9'],
  ['short', 'stop=11'],
  ['long', 'limit=11'],
  ['short', 'limit=9'],
  ['long', 'stop=9, limit=11'],
]) {
  it(`收盘撮合 ${side} ${args} 当根以 10 成交`, async () => {
    const result = await trades(
      `if bar_index == 0\n    strategy.entry("E", strategy.${side}, ${args})`,
      [10, 7],
      onClose,
    )
    expect(result).toMatchObject([{ entry_bar: 0, entry_price: 10 }])
  })
}

it('收盘新挂的止损不回看前收与盘中高点', async () => {
  const result = await trades(
    'if bar_index == 1\n    strategy.entry("E", strategy.long, stop=10.4)',
    [12, 10, 7],
    onClose,
  )
  expect(result).toEqual([])
})

const sellLimit = `if bar_index == 0
    strategy.entry("E", strategy.long)
if bar_index == 1
    strategy.exit("X", limit=11, stop=8)`

it('收盘撮合按 12 卖出已满足限价 11 的持仓', async () => {
  expect((await trades(sellLimit, [12, 12, 9], onClose))[0]).toMatchObject({ exit_bar: 1, exit_price: 12 })
})

it('默认撮合不按跳空开盘 9 卖出限价 11 的持仓', async () => {
  expect((await trades(sellLimit, [12, 12, 9]))[0]).toMatchObject({ exit_bar: null })
})

it('无来源的部分出场持续覆盖后续加仓，每笔只平一次 50%', async () => {
  const result = await trades(
    `if bar_index == 0 or bar_index == 2
    strategy.entry("E", strategy.long, qty=2)
if bar_index == 1
    strategy.exit("X", stop=11, qty_percent=50)`,
    [10, 10, 13, 13, 8],
    'pyramiding=5',
  )
  expect(result.map((t) => [t.entry_bar, t.quantity, t.exit_price])).toEqual([
    [1, 1, 13],
    [3, 1, 8],
    [1, 1, null],
    [3, 1, null],
  ])
})

for (const [label, from] of [
  ['指定', 'from_entry="E", '],
  ['省略', ''],
  ['空串', 'from_entry="", '],
] as const) {
  it(`${label} from_entry 时同名后续加仓的出场范围`, async () => {
    const result = await trades(
      `if bar_index == 0
    strategy.entry("E", strategy.long, qty=4)
if bar_index == 1
    strategy.exit("X", ${from}stop=9, qty_percent=50)
if bar_index == 2
    strategy.entry("E", strategy.long, qty=10)`,
      [10, 10, 10, 10, 8, 8],
      'pyramiding=5',
    )
    expect(result.filter((t) => t.exit_id === 'X').map((t) => [t.entry_bar, t.quantity])).toEqual(
      label === '指定'
        ? [[1, 2]]
        : [
            [1, 2],
            [3, 5],
          ],
    )
  })
}

it('反手平仓后原来的通用止损不再保护新仓', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("E", strategy.long)
if bar_index == 1
    strategy.exit("X", stop=9)
if bar_index == 2
    strategy.entry("S", strategy.short)`,
    [10, 10, 10, 10],
  )
  expect(result).toMatchObject([{ exit_id: 'S' }, { long: false, exit_bar: null }])
})

it('相对止盈先计算触发价再对齐 0.1', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("E", strategy.long)
    strategy.exit("X", profit=5.4)`,
    [10, 10],
    '',
    0.1,
  )
  expect(result[0]).toMatchObject({ exit_bar: 1, exit_price: 10.5 })
})

it('同批平仓再开仓后不沿用原通用出场单', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("E", strategy.long)
if bar_index == 1
    strategy.exit("X", stop=9)
if bar_index == 2
    strategy.close_all()
    strategy.entry("N", strategy.long)`,
    [10, 10, 10, 10, 8],
  )
  expect(result[1]).toMatchObject({ entry_bar: 3, exit_bar: null })
})

it('指定来源的出场也保护调用时已经挂出但尚未成交的同名入场', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("E", strategy.long, qty=2)
if bar_index == 1
    strategy.entry("E", strategy.long, qty=4, limit=8)
    strategy.exit("X", "E", stop=9, qty_percent=50)`,
    [10, 10, 9, 8],
    'pyramiding=5',
  )
  expect(result.filter((t) => t.exit_id === 'X').map((t) => [t.entry_bar, t.quantity])).toEqual([
    [1, 1],
    [3, 2],
  ])
})

for (const onClose of [false, true]) {
  it(`同批平旧开新保留本批止损，收盘撮合=${onClose}`, async () => {
    const result = await trades(
      `if bar_index == 0
    strategy.entry("E", strategy.long)
if bar_index == 1
    strategy.close_all()
    strategy.entry("N", strategy.long)
    strategy.exit("X", stop=9)`,
      [10, 10, 10, 8],
      `process_orders_on_close=${onClose}`,
    )
    expect(result[1]).toMatchObject({ entry_id: 'N', exit_id: 'X', exit_bar: 3, exit_price: 8 })
  })

  it(`平旧仓后先下通用止损再开新仓，收盘撮合=${onClose}`, async () => {
    const result = await trades(
      `if bar_index == 0
    strategy.entry("E", strategy.long)
if bar_index == 1
    strategy.close_all()
    strategy.exit("X", stop=9)
    strategy.entry("N", strategy.long)`,
      [10, 10, 10, 8],
      `process_orders_on_close=${onClose}`,
    )
    expect(result[1]).toMatchObject({ entry_id: 'N', exit_id: 'X', exit_bar: 3, exit_price: 8 })
  })

  it(`反手只保留新仓的止损，收盘撮合=${onClose}`, async () => {
    const result = await trades(
      `if bar_index == 0
    strategy.entry("E", strategy.long)
if bar_index == 1
    strategy.exit("X", stop=9)
if bar_index == 2
    strategy.entry("S", strategy.short)
    strategy.exit("Y", stop=11)`,
      [10, 10, 10, 10, 12],
      `process_orders_on_close=${onClose}`,
    )
    expect(result[1]).toMatchObject({ entry_id: 'S', exit_id: 'Y', exit_bar: 4, exit_price: 12 })
  })
}

it('同名重挂限价单保留指定来源止损', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("E", strategy.long, limit=9)
    strategy.exit("X", "E", stop=8)
if bar_index == 1
    strategy.entry("E", strategy.long, limit=9)`,
    [10, 10, 9, 7],
  )
  expect(result).toMatchObject([{ entry_bar: 2, exit_id: 'X', exit_bar: 3, exit_price: 7 }])
})

for (const [label, orders, expected] of [
  ['买入止损', 'strategy.entry("E", strategy.long, stop=10.075)', { entry_bar: 2, entry_price: 10.08 }],
  ['卖出限价', 'strategy.entry("E", strategy.short, limit=10.075)', { entry_bar: 2, entry_price: 10.08 }],
  [
    '多头止盈',
    'strategy.entry("E", strategy.long)\n    strategy.exit("X", limit=10.075)',
    { exit_bar: 2, exit_price: 10.08 },
  ],
] as const) {
  it(`半跳 10.075 向上取到 10.08，最高 10.07 不触发${label}`, async () => {
    const pine = await loadPine(wasm)
    const result = pine.run({
      source: `//@version=6\nstrategy("half")\nif bar_index == 0\n    ${orders}\n`,
      bars: [10, 10.07, 10.08].map((high, i): PineBar => [1.7e12 + i * 60_000, 10, high, 10, 10, 10]),
      intervalMs: 60_000,
      ticker: 'T',
      tick: 0.01,
    })
    expect(result).toMatchObject({ ok: true, strategy: { trades: [expected] } })
  })
}

it('半跳 16500.0000065 向上，最高 16500.000006 不触发买入止损', async () => {
  const pine = await loadPine(wasm)
  const result = pine.run({
    source: `//@version=6
strategy("half")
if bar_index == 0
    strategy.entry("N", strategy.long, stop=math.round_to_mintick(16500.0000065))
`,
    bars: [16500, 16500.000006, 16500.000007].map((high, i): PineBar => [
      1.7e12 + i * 60_000,
      16500,
      high,
      16500,
      16500,
      10,
    ]),
    intervalMs: 60_000,
    ticker: 'T',
    tick: 0.000001,
  })
  expect(result).toMatchObject({ ok: true, strategy: { trades: [{ entry_bar: 2, entry_price: 16500.000007 }] } })
})

it('大跳数的十进制半跳仍向上', async () => {
  const pine = await loadPine(wasm)
  const result = pine.run({
    source: '//@version=6\nindicator("ticks")\nplot(math.round_to_mintick(close))\n',
    bars: [140000.000000315, -140000.000000315, -85.899344645].map((p, i): PineBar => [
      1.7e12 + i * 60_000,
      p,
      p,
      p,
      p,
      10,
    ]),
    intervalMs: 60_000,
    ticker: 'T',
    tick: 1e-8,
  })
  if (!result.ok) throw new Error(JSON.stringify(result))
  expect(result.plots[0]!.values).toEqual([140000.00000032, -140000.00000031, -85.89934464])
})

it('同一出场 ID 的不同来源独立更新，已减过的进场不再减仓', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("A", strategy.long, qty=4)
    strategy.entry("B", strategy.long, qty=6)
    strategy.exit("X", "A", stop=9, qty_percent=50)
    strategy.exit("X", "B", stop=7)
if bar_index == 2
    strategy.exit("X", "A", stop=8, qty_percent=50)`,
    [10, 10, 8, 6],
    'pyramiding=3',
  )
  expect(result.map((t) => [t.entry_id, t.quantity, t.exit_bar])).toEqual([
    ['A', 2, 2],
    ['B', 6, 3],
    ['A', 2, null],
  ])
})

it('撤单后再建同名挂单不继承旧止损', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("A", strategy.long, limit=9)
    strategy.exit("X", "A", stop=8)
if bar_index == 1
    strategy.cancel("A")
    strategy.entry("A", strategy.long, limit=9)`,
    [10, 10, 9, 7],
  )
  expect(result).toMatchObject([{ entry_bar: 2, exit_bar: null }])
})

it('通用止损平掉最后一笔后仍保护已绑定的限价挂单', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("A", strategy.long)
    strategy.entry("B", strategy.long, limit=8)
    strategy.exit("X", stop=9)`,
    [10, 10, 9, 8],
  )
  expect(result.map((t) => [t.entry_id, t.exit_id, t.exit_price])).toEqual([
    ['A', 'X', 9],
    ['B', 'X', 8],
  ])
})

it('math.round_to_mintick 与十进制精确值对照，1 到 2^40 跳的正负半跳及两侧', async () => {
  const pine = await loadPine(wasm)
  const ticks = new Set([
    ...SIM_INSTRUMENTS.map((instrument) => instrument.tickSize),
    1e-9,
    1e-8,
    1e-7,
    1e-6,
    0.0001,
    0.0003,
    0.05,
    0.2,
    0.25,
    0.3,
    0.5,
    1,
    1.25,
    5,
  ])
  let seed = 31227
  for (const tick of ticks) {
    const expected: number[] = []
    const bars: PineBar[] = []
    // 用整数表示十亿分之一报价单位，拼十进制字符串后只在 WASM 边界转一次浮点。
    const units = BigInt(Math.round(tick * 1e9))
    for (let i = 0; i <= 512; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const exponent = i === 0 || i === 512 ? i : i + seed / 2 ** 32
      const n = BigInt(Math.floor(2 ** ((40 * exponent) / 512)))
      // 一格为 0.01 跳，大于 2^40 跳处的容差。负数同样朝正无穷取半跳。
      for (const whole of [n, -n - 1n]) {
        for (const fraction of [49n, 50n, 51n]) {
          const price = Number(`${(whole * 100n + fraction) * units}e-11`)
          const nearest = fraction < 50n ? whole : whole + 1n
          expected.push(Number(`${nearest * units}e-9`))
          bars.push([1.7e12 + bars.length * 60_000, price, price, price, price, 10])
        }
      }
    }
    const result = pine.run({
      source: '//@version=6\nindicator("ticks")\nplot(math.round_to_mintick(close))\n',
      bars,
      intervalMs: 60_000,
      ticker: 'T',
      tick,
    })
    if (!result.ok) throw new Error(JSON.stringify(result))
    expect(result.plots[0]!.values, `tick=${tick}`).toEqual(expected)
  }
})

it('半跳容差小于 0.05 跳才补偿，超出时按最近整跳取整', async () => {
  const pine = await loadPine(wasm)
  const mid = 2 ** 39
  const small = 2 ** 45
  const large = 2 ** 46
  const prices = [
    1.4999992,
    1.499998,
    -1.5000008,
    mid + 0.5 - 3 / 8192,
    mid + 0.5 - 5 / 8192,
    small + 0.484375,
    large + 0.484375,
    -(large + 0.515625),
  ]
  const result = pine.run({
    source: '//@version=6\nindicator("ticks")\nplot(math.round_to_mintick(close))\n',
    bars: prices.map((p, i): PineBar => [1.7e12 + i * 60_000, p, p, p, p, 10]),
    intervalMs: 60_000,
    ticker: 'T',
    tick: 1,
  })
  if (!result.ok) throw new Error(JSON.stringify(result))
  expect(result.plots[0]!.values).toEqual([2, 1, -1, mid + 1, mid, small + 1, large, -large - 1])
})
