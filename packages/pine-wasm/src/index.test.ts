// SPDX-License-Identifier: GPL-3.0-only
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import {
  BUNDLED_SOURCES,
  loadPine,
  type PineBar,
  type PineSeries,
  type PineSeriesBar,
  type SessionOutcome,
} from './index'

const wasm = readFileSync(fileURLToPath(new URL('../wasm/pine.wasm', import.meta.url)))

// 固定种子的随机游走：哪台机器上都是同一份 K 线。
function walk(count: number): PineBar[] {
  let seed = 12345
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  let close = 90000
  return Array.from({ length: count }, (_, index) => {
    const open = close
    close = Math.max(1, open * (1 + (random() - 0.5) * 0.01))
    const high = Math.max(open, close) * (1 + random() * 0.002)
    const low = Math.min(open, close) * (1 - random() * 0.002)
    return [1.7e12 + index * 300_000, open, high, low, close, 100 + random() * 900] as const
  })
}

const BARS = walk(2000)
const CLOSE = BARS.map((bar) => bar[4])
const request = (source: string) => ({ source, bars: BARS, intervalMs: 300_000, ticker: 'SIM1USDT', tick: 0.1 })

it.each([
  ['order', 'cash_per_order', 5, 15],
  ['entry', 'cash_per_order', 5, 15],
  ['order', 'cash_per_contract', 5, 20],
  ['entry', 'percent', 1, 4],
] as const)('%s 反手只成交一单，按 %s 计费', async (command, mode, fee, cost) => {
  const engine = await loadPine(wasm)
  const source = `//@version=6
strategy("反手", initial_capital=10000, commission_type=strategy.commission.${mode}, commission_value=${fee})
if bar_index == 0
    strategy.order("L", strategy.long, qty=1)
if bar_index == 1
    strategy.${command}("S", strategy.short, qty=${command === 'entry' ? 1 : 2})
if bar_index == 2
    strategy.close_all()
`
  const bars = BARS.slice(0, 4).map(([time]): PineBar => [time, 100, 100, 100, 100, 10])
  const out = engine.run({ ...request(source), bars })
  if (!out.ok || !out.strategy) throw new Error(JSON.stringify(out))
  expect(out.strategy.equity.at(-1)).toBe(10000 - cost)
  expect(out.strategy.trades.map((trade) => trade.long)).toEqual([true, false])
  expect(out.strategy.trades.reduce((total, trade) => total + trade.commission, 0)).toBe(cost)
})

// 对数用的另一份实现，照定义直接写（不调仓库里别的指标代码）。
function wilderRsi(close: readonly number[], length: number): (number | null)[] {
  const out: (number | null)[] = Array(close.length).fill(null)
  let gain = 0
  let loss = 0
  for (let index = 1; index < close.length; index++) {
    const change = close[index] - close[index - 1]
    const up = Math.max(change, 0)
    const down = Math.max(-change, 0)
    if (index <= length) {
      gain += up / length
      loss += down / length
    } else {
      gain = (gain * (length - 1) + up) / length
      loss = (loss * (length - 1) + down) / length
    }
    if (index >= length) out[index] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)
  }
  return out
}

function sma(close: readonly number[], length: number): (number | null)[] {
  return close.map((_, index) =>
    index < length - 1
      ? null
      : close.slice(index - length + 1, index + 1).reduce((sum, value) => sum + value, 0) / length,
  )
}

/** 两条序列在都有值的位置上最大差多少，以及比了多少个位置。 */
function compare(got: readonly (number | null)[], want: readonly (number | null)[]) {
  let worst = 0
  let compared = 0
  got.forEach((value, index) => {
    const expected = want[index]
    if (value === null || expected === null) return
    worst = Math.max(worst, Math.abs(value - expected))
    compared += 1
  })
  return { worst, compared }
}

describe('Pine 引擎（wasm）', () => {
  it('停在指定那一根的指定行，交回变量；走不到的行说明原因', async () => {
    const pine = await loadPine(wasm)
    const source = [
      '//@version=6',
      'indicator("d")',
      'double = close * 2',
      'var count = 0',
      'count += 1',
      'plot(double)',
    ].join('\n')
    const found = pine.inspect(request(source), { line: 6, bar: 3 })
    if (!found.ok || !found.stop) throw new Error(JSON.stringify(found))
    expect(found.stop).toMatchObject({ line: 6, bar_index: 3, time: BARS[3][0] })
    const variables = found.stop.groups.flatMap((group) => group.variables)
    expect(Number(variables.find((v) => v.name === 'double')?.value)).toBeCloseTo(CLOSE[3] * 2, 1)
    expect(variables.find((v) => v.name === 'count')?.value).toBe('4')

    // 超出最后一根：走不到。
    expect(pine.inspect(request(source), { line: 6, bar: BARS.length })).toEqual({ ok: true, stop: null, requests: [] })
    const comment = pine.inspect(request(source), { line: 1, bar: 0 })
    expect(comment.ok).toBe(false)
  })

  it('停下后能单步进函数、跨过、跳出，监视表达式按停下的地方算，写错的报原因', async () => {
    const pine = await loadPine(wasm)
    const source = [
      '//@version=6',
      'indicator("s")',
      'twice(x) =>',
      '    y = x * 2',
      '    y',
      'a = twice(close)',
      'b = a + 1',
      'plot(b)',
    ].join('\n')
    const at = (steps: ('into' | 'over' | 'out')[], watches: string[] = []) => {
      const result = pine.inspect(request(source), { line: 6, bar: 2, steps, watches })
      if (!result.ok || !result.stop) throw new Error(JSON.stringify(result))
      return result.stop
    }
    expect(at([])).toMatchObject({ line: 6, bar_index: 2, function: null })
    expect(at(['into'])).toMatchObject({ line: 4, function: 'twice()' })
    expect(at(['into', 'out'])).toMatchObject({ line: 7, function: null })
    expect(at(['over'])).toMatchObject({ line: 7, function: null })
    // 走过脚本末尾就到下一根。
    expect(at(['over', 'over', 'over'])).toMatchObject({ line: 6, bar_index: 3 })

    const watched = at(['over'], ['a / close', 'close > 0', 'nope + 1', 'a ='])
    expect(watched.watches[0]).toEqual({ expression: 'a / close', value: '2' })
    expect(watched.watches[1]).toEqual({ expression: 'close > 0', value: 'true' })
    expect(watched.watches[2].error).toBeTruthy()
    expect(watched.watches[3].error).toBeTruthy()
    // 最后一根走到头：没有下一处可停。
    expect(pine.inspect(request(source), { line: 8, bar: BARS.length - 1, steps: ['over'] })).toEqual({
      ok: true,
      stop: null,
      requests: [],
    })
  })

  it('性能分析逐行记执行次数与耗时占比；不要求时不带', async () => {
    let clock = 0
    // 时钟每读一次走 1 微秒：耗时由读的次数定，结果可重复（步子太大会撞上引擎自己的 deadline）。
    const pine = await loadPine(wasm, () => (clock += 0.001))
    const source = [
      '//@version=6',
      'indicator("p")',
      'total = 0.0',
      'for i = 0 to 9',
      '    total += close',
      'plot(total)',
    ].join('\n')
    const plain = pine.run(request(source))
    expect(plain.ok && plain.profile).toBeUndefined()
    const result = pine.run({ ...request(source), profile: true })
    if (!result.ok || !result.profile) throw new Error(JSON.stringify(result))
    const { bars, total_ms, lines } = result.profile
    expect(bars).toBe(2000)
    expect(total_ms).toBeGreaterThan(0)
    expect(lines.map((line) => line.line)).toEqual([3, 4, 5, 6])
    expect(lines.map((line) => line.executions)).toEqual([2000, 2000, 20000, 2000])
    // 循环那一行含循环体，占比比循环体大。
    expect(lines[1].share).toBeGreaterThan(lines[2].share)
    expect(lines.every((line) => line.share > 0 && line.share <= 1)).toBe(true)
  })

  it('ta.rsi 与 ta.sma 跟照定义写的另一份实现逐根对得上', async () => {
    const pine = await loadPine(wasm)
    const result = pine.run(
      request('//@version=6\nindicator("对数")\nplot(ta.rsi(close, 14), "RSI")\nplot(ta.sma(close, 20), "SMA")\n'),
    )
    if (!result.ok) throw new Error(JSON.stringify(result))
    expect(result.bars).toBe(BARS.length)
    expect(result.plots.map((plot) => plot.title)).toEqual(['RSI', 'SMA'])
    const rsi = compare(result.plots[0].values, wilderRsi(CLOSE, 14))
    expect(rsi.compared).toBeGreaterThan(BARS.length - 20)
    expect(rsi.worst).toBeLessThan(1e-9)
    const average = compare(result.plots[1].values, sma(CLOSE, 20))
    expect(average.compared).toBe(BARS.length - 19)
    expect(average.worst).toBeLessThan(1e-6)
  })

  it('策略脚本出成交与期末权益；指标脚本没有策略报告', async () => {
    const pine = await loadPine(wasm)
    const strategy = pine.run(
      request(
        [
          '//@version=6',
          'strategy("均线交叉", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10)',
          'fast = ta.sma(close, 10)',
          'slow = ta.sma(close, 30)',
          'if ta.crossover(fast, slow)',
          '    strategy.entry("L", strategy.long)',
          'if ta.crossunder(fast, slow)',
          '    strategy.close("L")',
          'plot(fast)',
          '',
        ].join('\n'),
      ),
    )
    if (!strategy.ok) throw new Error(JSON.stringify(strategy))
    expect(strategy.overlay).toBe(true)
    expect(strategy.strategy?.closed).toBeGreaterThan(5)
    expect(strategy.strategy?.equity.at(-1)).toBeGreaterThan(0)
    const indicator = pine.run(request('//@version=6\nindicator("x")\nplot(close)\n'))
    expect(indicator.ok && indicator.strategy).toBeNull()
  })

  it('策略保留已平和未平交易的注释，空注释和没有挂单的 pending 不输出', async () => {
    const pine = await loadPine(wasm)
    const source = [
      '//@version=6',
      'strategy("成交注释", initial_capital=1000000)',
      'if bar_index == 0',
      '    strategy.entry("L", strategy.long, comment="突破")',
      'if bar_index == 1',
      '    strategy.close("L", comment="止盈")',
      'if bar_index == 2',
      '    strategy.entry("S", strategy.short)',
      'if bar_index == 3',
      '    strategy.close("S", comment="")',
      'if bar_index == 4',
      '    strategy.entry("L2", strategy.long, comment="再入场")',
      '',
    ].join('\n')
    const result = pine.run({ ...request(source), bars: BARS.slice(0, 6) })
    if (!result.ok || !result.strategy) throw new Error(JSON.stringify(result))
    expect(result.strategy).not.toHaveProperty('pending')
    expect(result.strategy.closed).toBe(2)
    const [first, second, open] = result.strategy.trades
    expect(first).toMatchObject({ entry_id: 'L', entry_comment: '突破', exit_comment: '止盈' })
    expect(second).not.toHaveProperty('entry_comment')
    expect(second).not.toHaveProperty('exit_comment')
    expect(open).toMatchObject({ entry_id: 'L2', entry_comment: '再入场', exit_id: null })
    expect(open).not.toHaveProperty('exit_comment')
  })

  it('只列期末仍挂着的限价单和保护单，方向只给入场单', async () => {
    const pine = await loadPine(wasm)
    const source = [
      '//@version=6',
      'strategy("挂单", initial_capital=10000)',
      'if bar_index == 0',
      '    strategy.entry("L", strategy.long, qty=4)',
      'if bar_index == 1',
      '    strategy.entry("S", strategy.short, qty=2, limit=130, comment="等反弹")',
      '    strategy.order("B", strategy.long, stop=120)',
      '    strategy.exit("X", from_entry="L", profit=20, loss=10, qty_percent=25)',
      '',
    ].join('\n')
    const bars: PineBar[] = BARS.slice(0, 3).map(([time]) => [time, 100, 100, 100, 100, 100])
    const result = pine.run({ ...request(source), bars })
    if (!result.ok || !result.strategy) throw new Error(JSON.stringify(result))
    expect(result.strategy.intents).toEqual([])
    expect(result.strategy.pending).toStrictEqual([
      { id: 'S', kind: 'entry', long: false, quantity: 2, limit: 130, comment: '等反弹' },
      { id: 'B', kind: 'order', long: true, stop: 120 },
      { id: 'X', kind: 'exit', from: 'L', profit: 20, loss: 10, percent: 25 },
    ])
  })

  it('收盘意图保留当根成交和同号替换，排除脚本撤单', async () => {
    const pine = await loadPine(wasm)
    const source = `//@version=6
strategy("收盘", process_orders_on_close=true)
strategy.entry("S", strategy.short, limit=130)
strategy.entry("B", strategy.long, limit=80)
strategy.cancel("B")
if bar_index == 1
    strategy.entry("L", strategy.long, comment="突破")
`
    const bars: PineBar[] = BARS.slice(0, 2).map(([time]) => [time, 100, 100, 100, 100, 100])
    const result = pine.run({ ...request(source), bars })
    if (!result.ok || !result.strategy) throw new Error(JSON.stringify(result))
    expect(result.strategy.intents).toEqual([
      { id: 'S', kind: 'entry', long: false, limit: 130 },
      { id: 'L', kind: 'entry', long: true, comment: '突破' },
    ])
    expect(result.strategy.trades[0]?.entry_bar).toBe(1)
  })

  it('写错的脚本回诊断，不抛错；引擎接着还能用', async () => {
    const pine = await loadPine(wasm)
    const bad = pine.run(request('//@version=6\nindicator("x")\nplot(ta.nope(close))\n'))
    expect(bad.ok).toBe(false)
    const messages = bad.ok ? [] : (bad.diagnostics ?? []).map((item) => item.message)
    expect(messages).toEqual([expect.stringContaining('ta.nope')])
    // 上游文案里的产品名换成了中性说法。
    expect(messages.join('')).not.toMatch(/degenview/i)
    expect(bad.ok ? 0 : bad.diagnostics?.[0].range.start.line).toBe(3)
    expect(pine.run(request('//@version=6\nindicator("x")\nplot(close)\n')).ok).toBe(true)
  })

  it('自带的 20 个指标都编得过、跑得出线', async () => {
    const pine = await loadPine(wasm)
    const list = pine.bundled()
    expect(list).toHaveLength(20)
    expect(list.map((item) => item.id)).toContain('ichimoku-cloud')
    // 同步取的源码跟 wasm 交回的是同一份、同样的 id。
    expect(Object.keys(BUNDLED_SOURCES).sort()).toEqual(list.map((item) => item.id).sort())
    for (const item of list) expect(BUNDLED_SOURCES[item.id]).toBe(item.source)
    expect(list.map((item) => item.source).join('')).not.toMatch(/degenview/i)
    const failed: string[] = []
    for (const item of list) {
      const result = pine.run(request(item.source))
      if (!result.ok) failed.push(`${item.id}: ${JSON.stringify(result).slice(0, 160)}`)
      else {
        // 画线的看 plot 有没有值；只画标记的（威廉分形）看标记的个数。
        const lines = result.plots.some((plot) => plot.values.some((value) => value !== null))
        if (!lines && result.markers.every((marker) => marker.points.length === 0))
          failed.push(`${item.id}: 什么都没画`)
      }
    }
    expect(failed).toEqual([])
  })

  it('交回 plot 的颜色、水平线、标记与填充的内容，不只是个数', async () => {
    const pine = await loadPine(wasm)
    const result = pine.run(
      request(
        [
          '//@version=6',
          'indicator("画面", overlay=true)',
          'a = ta.sma(close, 10)',
          'b = ta.sma(close, 30)',
          'fast = plot(a, "快", color=color.new(#ff0000, 0))',
          'slow = plot(b, "慢", color=#0000ff)',
          'fill(fast, slow, color=color.new(color.green, 80))',
          'hline(100, "线", color=color.gray)',
          'plotshape(ta.crossover(a, b), "上穿", style=shape.triangleup, location=location.belowbar, color=color.green, text="多")',
          'bgcolor(close > open ? color.new(color.green, 90) : na)',
          'barcolor(close > open ? color.blue : na)',
        ].join('\n'),
      ),
    )
    if (!result.ok) throw new Error(JSON.stringify(result))
    expect(result.plots[0]).toMatchObject({ title: '快', color: '#ff0000ff', shown: true, style: 'line' })
    expect(result.plots[1].color).toBe('#0000ffff')
    expect(result.hlines).toEqual([expect.objectContaining({ value: 100, title: '线' })])
    expect(result.fills).toEqual([expect.objectContaining({ plot_a: result.plots[0].id, plot_b: result.plots[1].id })])
    expect(result.fills[0].colors.at(-1)).toMatch(/^#[0-9a-f]{8}$/)
    const marker = result.markers[0]
    expect(marker).toMatchObject({ shape: 'shape.triangleup', location: 'belowbar' })
    expect(marker.points.length).toBeGreaterThan(3)
    expect(marker.points[0]).toMatchObject({ text: '多' })
    // 标记点的 bar 就是快线上穿慢线的那一根：快线这一根在慢线上方、上一根不在。
    const fast = result.plots[0].values
    const slow = result.plots[1].values
    for (const point of marker.points) {
      expect(fast[point.bar]! > slow[point.bar]!).toBe(true)
      expect(fast[point.bar - 1]! <= slow[point.bar - 1]!).toBe(true)
    }
    expect(result.backgrounds[0].colors.filter(Boolean).length).toBeGreaterThan(100)
    expect(result.bar_colors[0].colors.filter(Boolean).length).toBeGreaterThan(100)
  })

  it('输入参数：交回声明的表，传值改参数，类型不对的用默认', async () => {
    const pine = await loadPine(wasm)
    const source =
      '//@version=6\nindicator("参数")\nlength = input.int(14, "长度", minval=1, maxval=100)\nplot(ta.sma(close, length), "SMA")\n'
    const base = pine.run(request(source))
    if (!base.ok) throw new Error(JSON.stringify(base))
    expect(base.inputs).toEqual([
      expect.objectContaining({ id: 'length', kind: 'int', default: 14, title: '长度', min: 1, max: 100 }),
    ])
    expect(base.declaration).toMatchObject({ title: '参数', overlay: false, kind: 'indicator' })
    const changed = pine.run({ ...request(source), inputs: { length: 50 } })
    if (!changed.ok) throw new Error(JSON.stringify(changed))
    expect(compare(changed.plots[0].values, sma(CLOSE, 50)).worst).toBeLessThan(1e-6)
    // 类型对不上：照默认的 14 算。
    const wrong = pine.run({ ...request(source), inputs: { length: 'x' } })
    if (!wrong.ok) throw new Error(JSON.stringify(wrong))
    expect(compare(wrong.plots[0].values, sma(CLOSE, 14)).worst).toBeLessThan(1e-6)
  })

  it('plot 的 offset 不套：往后挪的部分交回原值，由宿主画到未来', async () => {
    const pine = await loadPine(wasm)
    const result = pine.run(request('//@version=6\nindicator("x", overlay=true)\nplot(close, "后挪", offset=5)\n'))
    if (!result.ok) throw new Error(JSON.stringify(result))
    expect(result.plots[0].offset).toBe(5)
    expect(result.plots[0].values.at(-1)).toBeCloseTo(CLOSE.at(-1)!, 9)
  })

  it('反复跑不涨内存：每次的缓冲都还回去了', async () => {
    const pine = await loadPine(wasm)
    const source = '//@version=6\nindicator("x")\nplot(ta.ema(close, 21))\n'
    for (let round = 0; round < 5; round++) expect(pine.run(request(source)).ok).toBe(true)
    const settled = pine.memoryBytes()
    for (let round = 0; round < 50; round++) expect(pine.run(request(source)).ok).toBe(true)
    expect(pine.memoryBytes()).toBe(settled)
  })
})

describe('符号解析（跳转定义、改名）', () => {
  const SOURCE = '//@version=6\nindicator("符号")\n数值 = close * 2\nplot(数值 + 数值)\n'
  const offsetOf = (text: string, nth = 0) => {
    let at = -1
    for (let k = 0; k <= nth; k++) at = SOURCE.indexOf(text, at + 1)
    return at
  }

  it('使用处找到声明；所有出现的位置是 UTF-16 偏移（名字是中文也对）', async () => {
    const pine = await loadPine(wasm)
    const use = offsetOf('数值', 1)
    const found = pine.symbol(SOURCE, use + 1)
    if (!found.found) throw new Error('没找到')
    expect(found.name).toBe('数值')
    expect(found.range).toEqual([use, use + 2])
    expect(found.definition).toEqual([offsetOf('数值'), offsetOf('数值') + 2])
    expect(found.occurrences).toHaveLength(3)
    expect(SOURCE.slice(...found.occurrences[2])).toBe('数值')
  })

  it('改名：给全部替换；撞名与非法的名字被拒绝；空白处没有符号', async () => {
    const pine = await loadPine(wasm)
    const at = offsetOf('数值') + 1
    const ok = pine.symbol(SOURCE, at, 'value')
    if (!ok.found || !ok.rename?.ok) throw new Error(JSON.stringify(ok))
    expect(ok.rename.edits).toHaveLength(3)
    const clash = pine.symbol(SOURCE.replace('plot(数值 + 数值)', 'other = 1\nplot(数值 + 数值 + other)'), at, 'other')
    expect(clash.found && clash.rename).toMatchObject({ ok: false, reason: 'conflict' })
    const bad = pine.symbol(SOURCE, at, '1abc')
    expect(bad.found && bad.rename).toMatchObject({ ok: false, reason: 'invalid' })
    expect(pine.symbol(SOURCE, 3).found).toBe(false)
  })
})

describe('符号解析：前面有 UTF-16 里占两个单元的字符（表情）', () => {
  it('位置仍是 UTF-16 偏移', async () => {
    const pine = await loadPine(wasm)
    const source = '//@version=6\n// 表情 😀\nindicator("x")\nvalue = close\nplot(value)\n'
    const use = source.lastIndexOf('value')
    const found = pine.symbol(source, use + 1)
    if (!found.found) throw new Error('没找到')
    expect(found.definition).toEqual([source.indexOf('value'), source.indexOf('value') + 5])
    expect(found.range).toEqual([use, use + 5])
  })
})

describe('时段统计（手算的 K 线）', () => {
  const DAY = 86_400_000
  const HOUR = 3_600_000
  // 2024-01-01 是周一，UTC 零点。
  const START = Date.UTC(2024, 0, 1)
  const daily = (days: [number, number, number, number][]) =>
    days.map(([open, high, low, close], index): [number, number, number, number, number, number] => [
      START + index * DAY,
      open,
      high,
      low,
      close,
      1,
    ])
  // 周一到周五，开高低收：
  //   一 100 105 95 102
  //   二 104 106 101 105  跳空高开 2/102，当天低点 101 碰到前收 102（回补）；收阳；最高 106 破前高 105
  //   三 103 104 100 101  跳空低开（前收 105，最高 104 没碰到）；最低 100 破前低 101；收阴
  //   四 101 103 99 102   不跳空（开 101 = 前收 101）；最低 99 破前低 100；收阳
  //   五 102 102 102 102  不跳空；一字，不算阳
  const week = daily([
    [100, 105, 95, 102],
    [104, 106, 101, 105],
    [103, 104, 100, 101],
    [101, 103, 99, 102],
    [102, 102, 102, 102],
  ])
  const ask = (pine: Awaited<ReturnType<typeof loadPine>>, outcome: SessionOutcome, filter = {}) =>
    pine.sessionStats({ bars: week, barMs: DAY, usStock: false, outcome, filter })

  it('日线：四个问题的命中与样本数都跟手算的一致', async () => {
    const pine = await loadPine(wasm)
    const counts = (outcome: SessionOutcome) => {
      const result = ask(pine, outcome)
      if (!result.ok) throw new Error(result.reason)
      return [result.estimate.hits, result.estimate.n]
    }
    expect(counts('day_up')).toEqual([3, 5])
    expect(counts('prior_high_break')).toEqual([1, 4])
    expect(counts('prior_low_break')).toEqual([2, 4])
    expect(counts('gap_fill')).toEqual([1, 2])
    const result = ask(pine, 'day_up')
    if (!result.ok) throw new Error(result.reason)
    expect(result.sessions).toBe(5)
    expect(result.span).toEqual([
      [2024, 1, 1],
      [2024, 1, 5],
    ])
    expect(result.estimate.proportion).toBeCloseTo(0.6, 12)
    // 5 天样本太小：两半各不足 10 天，不给稳定性对比。
    expect(result.stability).toBeNull()
    expect(result.per_year).toEqual([{ year: 2024, estimate: result.estimate }])
  })

  it('条件缩小样本：只看周二的收阳；跳空高开的日子里回补率', async () => {
    const pine = await loadPine(wasm)
    const tuesday = ask(pine, 'day_up', { weekdays: ['Tue'] })
    expect(tuesday.ok && [tuesday.estimate.hits, tuesday.estimate.n]).toEqual([1, 1])
    const gapUp = ask(pine, 'gap_fill', { gap: 'up' })
    expect(gapUp.ok && [gapUp.estimate.hits, gapUp.estimate.n]).toEqual([1, 1])
    const gapDown = ask(pine, 'gap_fill', { gap: 'down' })
    expect(gapDown.ok && [gapDown.estimate.hits, gapDown.estimate.n]).toEqual([0, 1])
    // 缺口大小：周二的缺口是 2/102≈1.96%，要求至少 3% 就一天也不剩。
    const big = ask(pine, 'gap_fill', { gap_min_pct: 3 })
    expect(big.ok && [big.estimate.hits, big.estimate.n, big.estimate.proportion, big.estimate.interval]).toEqual([
      0,
      0,
      null,
      null,
    ])
  })

  it('小时线：第一根的高低被后面哪一根破了，带第几根的分位', async () => {
    const pine = await loadPine(wasm)
    const tuesday = START + DAY
    const hour = (day: number, index: number, high: number, low: number) =>
      [day + index * HOUR, 7, high, low, 7, 1] as [number, number, number, number, number, number]
    const bars = [
      // 周二：第一根高 10 低 5；第二根高 11 破了高点；第三根低 4 破了低点。
      hour(tuesday, 0, 10, 5),
      hour(tuesday, 1, 11, 6),
      hour(tuesday, 2, 9, 4),
      // 周三：后两根都没破。
      hour(tuesday + DAY, 0, 10, 5),
      hour(tuesday + DAY, 1, 9, 6),
      hour(tuesday + DAY, 2, 9.5, 5.5),
    ]
    const high = pine.sessionStats({ bars, barMs: HOUR, usStock: false, outcome: 'first_bar_high_break' })
    if (!high.ok) throw new Error(high.reason)
    expect([high.estimate.hits, high.estimate.n, high.intraday]).toEqual([1, 2, true])
    expect(high.timing).toMatchObject({ n: 1, median: 1 })
    const low = pine.sessionStats({ bars, barMs: HOUR, usStock: false, outcome: 'first_bar_low_break' })
    if (!low.ok) throw new Error(low.reason)
    expect([low.estimate.hits, low.estimate.n]).toEqual([1, 2])
    expect(low.timing).toMatchObject({ n: 1, median: 2 })
  })

  it('没有答案的几种情况各有原因，请求写错了也不静默当成别的', async () => {
    const pine = await loadPine(wasm)
    expect(pine.sessionStats({ bars: [], barMs: DAY, usStock: false, outcome: 'day_up' })).toEqual({
      ok: false,
      reason: 'no_bars',
    })
    expect(pine.sessionStats({ bars: week, barMs: 2 * DAY, usStock: false, outcome: 'day_up' })).toEqual({
      ok: false,
      reason: 'too_coarse',
    })
    expect(ask(pine, 'first_bar_high_break')).toEqual({ ok: false, reason: 'needs_intraday' })
    expect(ask(pine, 'nope' as SessionOutcome)).toEqual({ ok: false, reason: 'unknown_outcome' })
    expect(ask(pine, 'day_up', { gap: 'sideways' })).toEqual({ ok: false, reason: 'bad_filter' })
    expect(ask(pine, 'day_up', { weekdays: ['Mon', 'Funday'] })).toEqual({ ok: false, reason: 'bad_filter' })
  })

  it('没有跳空的市场问回补率：样本是 0，带「没有跳空」的说明', async () => {
    const pine = await loadPine(wasm)
    const flat = daily([
      [100, 101, 99, 100],
      [100, 101, 99, 100],
      [100, 101, 99, 100],
    ])
    const result = pine.sessionStats({ bars: flat, barMs: DAY, usStock: false, outcome: 'gap_fill' })
    if (!result.ok) throw new Error(result.reason)
    expect(result.estimate.n).toBe(0)
    expect(result.notes).toContain('no_gaps')
  })
})

// 停盘缺口（午休、隔夜、周末、长假）后的第一根仍按 intervalMs 算时长（#2151）。
describe('停盘缺口后的一根时长', async () => {
  const engine = await loadPine(wasm)
  const HOUR = 3_600_000
  const DAY = 24 * HOUR
  const T0 = Date.UTC(2026, 0, 5)
  const bar = (time: number, close: number): PineBar => [time, close, close, close, close, 1]
  const values = (expression: string, bars: readonly PineBar[], intervalMs: number) => {
    const source = `//@version=6\nindicator("s")\nplot(${expression})`
    const result = engine.run({ source, bars, intervalMs, ticker: 'SIM', tick: 0.01 })
    if (!result.ok) throw new Error(JSON.stringify(result))
    return result.plots[0]!.values
  }

  it('日线图长假后取周线不报错', () => {
    const bars = [0, 1, 2, 3, 4, 14, 15, 16].map((d) => bar(T0 + d * DAY, d))
    expect(values('request.security(syminfo.tickerid, "W", close)', bars, DAY)).toEqual([
      ...Array<null>(5).fill(null),
      4,
      4,
      4,
    ])
  })

  it('午休后的第一根不把没走完的 4 小时当成收盘了', () => {
    // 15 分钟图：01:30–02:30 与 03:30–04:15，4 小时那根到 04:00 才收。
    const bars = [1.5, 1.75, 2, 2.25, 2.5, 3.5, 3.75, 4, 4.25].map((hour, i) => bar(T0 + hour * HOUR, i))
    expect(values('request.security(syminfo.tickerid, "240", close)', bars, HOUR / 4)).toEqual([
      ...Array<null>(6).fill(null),
      6,
      6,
      6,
    ])
  })

  it('timeframe.period 和 time_close 不随缺口变', () => {
    const bars = [bar(T0, 1), bar(T0 + HOUR, 2), bar(T0 + 20 * HOUR, 3)]
    expect(values('timeframe.in_seconds(timeframe.period)', bars, HOUR)).toEqual([3600, 3600, 3600])
    expect(values('time_close - time', bars, HOUR)).toEqual([HOUR, HOUR, HOUR])
  })
})

// request.security（#2151）。重点是不用到未来数据：高周期只能在收盘以后被看到。
describe('request.security', async () => {
  const engine = await loadPine(wasm)
  const MINUTE = 60_000
  const T0 = Date.UTC(2026, 0, 5)
  const bar = (time: number, close: number): PineBar => [time, close, close, close, close, 1]
  // 48 根 15 分钟柱（12 个小时），价格一直涨，拿到哪一根的值看数就知道。
  const chart = Array.from({ length: 48 }, (_, i) => bar(T0 + i * 15 * MINUTE, 100 + i))
  const values = (source: string, bars: readonly PineBar[], series?: PineSeries[]) => {
    const result = engine.run({ source, bars, intervalMs: 15 * MINUTE, ticker: 'BTCUSDT', tick: 0.1, series })
    if (!result.ok) throw new Error(JSON.stringify(result))
    return { values: result.plots[0]!.values, requests: result.requests }
  }
  const script = (call: string) => `//@version=6\nindicator("s")\nplot(${call})`

  for (const lookahead of ['barmerge.lookahead_off', 'barmerge.lookahead_on']) {
    it(`本品种高周期：后面的 K 线不改变前面的值（${lookahead}）`, () => {
      const source = script(`request.security(syminfo.tickerid, "60", close, lookahead=${lookahead})`)
      const full = values(source, chart).values
      for (let count = 1; count < chart.length; count++)
        expect(values(source, chart.slice(0, count)).values, `前 ${count} 根`).toEqual(full.slice(0, count))
    })
  }

  it('本品种高周期：没收盘的那一小时看不到，看到的是上一小时的收盘', () => {
    const got = values(script('request.security(syminfo.tickerid, "60", close)'), chart).values
    // 第 i 根属于第 floor(i/4) 小时，那一小时到第 4k+3 根收盘。
    expect(got).toEqual(chart.map((_, i) => (i < 3 ? null : 100 + Math.floor((i + 1) / 4) * 4 - 1)))
  })

  it('其他品种：没给数据时列出要的品种和周期', () => {
    const got = values(script('request.security("BINANCE:ETHUSDT", "60", close)'), chart)
    expect(got.requests).toEqual([{ symbol: 'BINANCE:ETHUSDT', interval: 3600 }])
    expect(got.values.every((value) => value === null)).toBe(true)
  })

  it('停盘缺口后的第一根，读不到还没收盘的高周期', () => {
    const day = 24 * 60 * MINUTE
    // 图上只有周一和周四 01:00–06:00：周四第一根跟前一根隔了三天。
    const session = [0, 3].flatMap((d) =>
      Array.from({ length: 6 }, (_, h) => bar(T0 + d * day + (h + 1) * 60 * MINUTE, 10 * (d + 1) + h)),
    )
    const run = (call: string, series?: PineSeries[]) => {
      const result = engine.run({
        source: script(call),
        bars: session,
        intervalMs: 60 * MINUTE,
        ticker: 'BTCUSDT',
        tick: 0.1,
        series,
      })
      if (!result.ok) throw new Error(JSON.stringify(result))
      return result.plots[0]!.values
    }
    const daily = [0, 1, 2, 3].map((d) => closing(bar(T0 + d * day, 1000 + d), day))
    expect(
      run('request.security("ETHUSDT", "D", close)', [{ symbol: 'ETHUSDT', interval: 86_400, bars: daily }]),
    ).toEqual([...Array<null>(6).fill(null), ...Array<number>(6).fill(1002)])
    // 本品种：周四盘中看到的是周一那根日线（收在 15），不是正在走的周四。
    expect(run('request.security(syminfo.tickerid, "D", close)')).toEqual([
      ...Array<null>(6).fill(null),
      ...Array<number>(6).fill(15),
    ])
  })

  const closing = (one: PineBar, length: number): PineSeriesBar => [...one, one[0] + length]
  const hours = (opens: number[], length = 60 * MINUTE) => opens.map((time, k) => closing(bar(time, 1000 + k), length))

  it('其他品种高周期：给到未来的数据也只用收了盘的', () => {
    const series = [
      { symbol: 'ETHUSDT', interval: 3600, bars: hours(Array.from({ length: 30 }, (_, k) => T0 + k * 60 * MINUTE)) },
    ]
    const got = values(script('request.security("ETHUSDT", "60", close)'), chart, series)
    expect(got.requests).toEqual([])
    expect(got.values).toEqual(chart.map((_, i) => (i < 3 ? null : 1000 + Math.floor((i + 1) / 4) - 1)))
  })

  it('月线图读日线：每个月只看到当月最后一天，二月看不到三月头几天', () => {
    const day = 24 * 60 * MINUTE
    const months = [0, 1, 2].map((m) => bar(Date.UTC(2026, m, 1), 100 + m))
    // 日线的值是「月*100+日」，看数就知道读到了哪一天。
    const daily = Array.from({ length: 100 }, (_, i) => {
      const time = Date.UTC(2026, 0, 1 + i)
      const date = new Date(time)
      return closing(bar(time, (date.getUTCMonth() + 1) * 100 + date.getUTCDate()), day)
    })
    const result = engine.run({
      source: script('request.security("ETHUSDT", "D", close)'),
      bars: months,
      intervalMs: 30 * day,
      ticker: 'BTCUSDT',
      tick: 0.1,
      series: [{ symbol: 'ETHUSDT', interval: 86_400, bars: daily }],
    })
    if (!result.ok) throw new Error(JSON.stringify(result))
    expect(result.plots[0]!.values).toEqual([131, 228, 331])
  })

  it('月线图读本品种季线、年线：季末、年末那根就拿到当季、当年的值', () => {
    const day = 24 * 60 * MINUTE
    const months = Array.from({ length: 12 }, (_, m) => bar(Date.UTC(2025, m, 1), m + 1))
    const run = (call: string) => {
      const result = engine.run({
        source: script(call),
        bars: months,
        intervalMs: 30 * day,
        ticker: 'BTCUSDT',
        tick: 0.1,
      })
      if (!result.ok) throw new Error(JSON.stringify(result))
      return result.plots[0]!.values
    }
    expect(run('request.security(syminfo.tickerid, "3M", close)')).toEqual([null, null, 3, 3, 3, 6, 6, 6, 9, 9, 9, 12])
    expect(run('request.security(syminfo.tickerid, "12M", close)')).toEqual([...Array<null>(11).fill(null), 12])
    expect(run('time_close')).toEqual(months.map((_, m) => Date.UTC(2025, m + 1, 1)))
  })

  // A 股这类日线的开盘时间记在前一天 16:00 UTC：不能因为它所在的 UTC 日过完了就当这根日线收盘了。
  it('其他品种的日线不在 UTC 零点开：当天盘中看不到当天的日线', () => {
    const day = 24 * 60 * MINUTE
    const open = T0 - 8 * 60 * MINUTE
    const series = [{ symbol: '600000', interval: 86_400, bars: hours([open, open + day, open + 2 * day], day) }]
    // 图上两天的小时柱：第一天 01:00–06:00、第二天 01:00–06:00 UTC（A 股交易时段）。
    const session = [0, 1].flatMap((d) =>
      Array.from({ length: 6 }, (_, h) => bar(T0 + d * day + (h + 1) * 60 * MINUTE, 10)),
    )
    const result = engine.run({
      source: script('request.security("600000", "D", close)'),
      bars: session,
      intervalMs: 60 * MINUTE,
      ticker: 'SIM',
      tick: 0.01,
      series,
    })
    if (!result.ok) throw new Error(JSON.stringify(result))
    expect(result.plots[0]!.values).toEqual([...Array<null>(6).fill(null), ...Array<number>(6).fill(1000)])
  })

  it('同一调用点在循环里换着品种读，各算各的', () => {
    const opens = Array.from({ length: 12 }, (_, k) => T0 + k * 60 * MINUTE)
    const series = ['ETHUSDT', 'SOLUSDT'].map((symbol, i) => ({
      symbol,
      interval: 3600,
      bars: opens.map((time, k) => closing(bar(time, (i === 0 ? 100 : 10) + k), 60 * MINUTE)),
    }))
    const source = `//@version=6
indicator("pair")
float total = 0.0
for i = 0 to 1
    sym = i == 0 ? "ETHUSDT" : "SOLUSDT"
    total += request.security(sym, "60", close)
plot(total)`
    expect(values(source, chart, series).values.slice(3, 9)).toEqual([110, 110, 110, 110, 112, 112])
  })

  it('security_lower_tf 在循环里换着品种读，各算各的', () => {
    const series = ['ETHUSDT', 'SOLUSDT'].map((symbol, i) => ({
      symbol,
      interval: 60,
      bars: Array.from({ length: 30 }, (_, k) => closing(bar(T0 + k * MINUTE, i === 0 ? 100 : 10), MINUTE)),
    }))
    const source = `//@version=6
indicator("pair")
float total = 0.0
for i = 0 to 1
    sym = i == 0 ? "ETHUSDT" : "SOLUSDT"
    total += array.sum(request.security_lower_tf(sym, "1", close))
plot(total)`
    expect(values(source, chart, series).values.slice(0, 2)).toEqual([1650, 1650])
  })

  it('security_lower_tf 同周期读别的品种，拿的是那个品种的值', () => {
    const series = [
      {
        symbol: 'ETHUSDT',
        interval: 900,
        bars: chart.map(([time]) => closing(bar(time, 7), 15 * MINUTE)),
      },
    ]
    const source = script('array.sum(request.security_lower_tf("ETHUSDT", "15", close))')
    expect(values(source, chart, series).values.slice(0, 2)).toEqual([7, 7])
    expect(values(source, chart).requests).toEqual([{ symbol: 'ETHUSDT', interval: 900 }])
  })

  it('security_lower_tf：别的品种没取到要报错；跨过图上收盘的那根不算进来', () => {
    const source = script('array.sum(request.security_lower_tf("ETHUSDT", "3", close))')
    const five = Array.from({ length: 4 }, (_, i) => bar(T0 + i * 5 * MINUTE, 100))
    const run = (bars: PineSeriesBar[] | null) =>
      engine.run({
        source,
        bars: five,
        intervalMs: 5 * MINUTE,
        ticker: 'BTCUSDT',
        tick: 0.1,
        series: [{ symbol: 'ETHUSDT', interval: 180, bars }],
      })
    expect(run(null).ok).toBe(false)
    const got = run(Array.from({ length: 8 }, (_, k) => closing(bar(T0 + k * 3 * MINUTE, 10 + k), 3 * MINUTE)))
    if (!got.ok) throw new Error(JSON.stringify(got))
    // 00:03 那根到 00:06 才收盘，不在 00:00–00:05 里。
    expect(got.plots[0]!.values[0]).toBe(10)
  })

  it('取不到的品种报错；脚本写了 ignore_invalid_symbol 的跳过', () => {
    const series = [{ symbol: 'NOPE', interval: 3600, bars: null }]
    const run = (call: string) =>
      engine.run({ source: script(call), bars: chart, intervalMs: 15 * MINUTE, ticker: 'BTCUSDT', tick: 0.1, series })
    expect(run('request.security("NOPE", "60", close)')).toMatchObject({ ok: false })
    expect(run('request.security("NOPE", "60", close, ignore_invalid_symbol=true)')).toMatchObject({ ok: true })
  })
})

describe('table / polyline / linefill 输出与清理', () => {
  const sampleBars = BARS.slice(0, 12)
  const runScript = async (source: string) => {
    const engine = await loadPine(wasm)
    const out = engine.run({ source, bars: sampleBars, intervalMs: 300_000, ticker: 'SIM1USDT', tick: 0.1 })
    if (!out.ok) throw new Error(JSON.stringify(out))
    return out
  }

  it('table：创建、合并、更新与删除后无残留', async () => {
    const kept = await runScript(`//@version=6
indicator("表格", overlay=false)
var table t = table.new(position.top_right, 2, 2, bgcolor=color.new(color.black, 20), force_overlay=true)
if barstate.islast
    table.cell(t, 0, 0, "旧值", text_color=color.white, tooltip="提示")
    table.cell(t, 0, 0, "新值", text_color=color.white, tooltip="提示")
    table.merge_cells(t, 0, 0, 1, 0)
`)
    expect(kept.unrendered.tables).toBe(0)
    expect(kept.tables).toHaveLength(1)
    expect(kept.tables?.[0]).toMatchObject({ position: 'top_right', columns: 2, rows: 2, force_overlay: true })
    expect(kept.tables?.[0]?.cells[0]).toMatchObject({ column: 0, row: 0, text: '新值', colspan: 2, tooltip: '提示' })

    const deleted = await runScript(`//@version=6
indicator("删表", overlay=true)
var table t = table.new(position.top_right, 1, 1)
if barstate.islast
    table.cell(t, 0, 0, "待删")
    table.delete(t)
`)
    expect(deleted.unrendered.tables).toBe(0)
    expect(deleted.tables).toEqual([])
  })

  it('polyline：创建、更新与删除后无残留', async () => {
    const kept = await runScript(`//@version=6
indicator("折线", overlay=true)
if barstate.islast
    pts = array.from(chart.point.from_index(1, 100), chart.point.from_index(5, 110), chart.point.from_index(9, 104))
    polyline.new(pts, curved=true, closed=true, line_color=color.aqua, fill_color=color.new(color.aqua, 80), line_width=2)
`)
    expect(kept.unrendered.polylines).toBe(0)
    expect(kept.polylines).toHaveLength(1)
    expect(kept.polylines?.[0]).toMatchObject({
      closed: true,
      curved: true,
      width: 2,
      points: [
        { x: 1, y: 100 },
        { x: 5, y: 110 },
        { x: 9, y: 104 },
      ],
    })

    const deleted = await runScript(`//@version=6
indicator("删折线", overlay=true)
if barstate.islast
    pts = array.from(chart.point.from_index(1, 100), chart.point.from_index(5, 110))
    p = polyline.new(pts, line_color=color.aqua)
    polyline.delete(p)
`)
    expect(deleted.unrendered.polylines).toBe(0)
    expect(deleted.polylines).toEqual([])
  })

  it('linefill：创建、改色与删除后无残留', async () => {
    const kept = await runScript(`//@version=6
indicator("填充", overlay=false)
if barstate.islast
    l1 = line.new(1, 105, 8, 108, extend=extend.right, force_overlay=true)
    l2 = line.new(1, 95, 8, 98, extend=extend.right, force_overlay=true)
    lf = linefill.new(l1, l2, color.new(color.blue, 80))
    linefill.set_color(lf, color.new(color.red, 60))
`)
    expect(kept.unrendered.linefills).toBe(0)
    expect(kept.linefills).toHaveLength(1)
    expect(kept.linefills?.[0]).toMatchObject({
      force_overlay: true,
      line1: { x1: 1, y1: 105, x2: 8, y2: 108, extend: 'right' },
      line2: { x1: 1, y1: 95, x2: 8, y2: 98, extend: 'right' },
    })

    const deleted = await runScript(`//@version=6
indicator("删填充", overlay=true)
if barstate.islast
    l1 = line.new(1, 105, 8, 108)
    l2 = line.new(1, 95, 8, 98)
    lf = linefill.new(l1, l2, color.new(color.blue, 80))
    linefill.delete(lf)
`)
    expect(deleted.unrendered.linefills).toBe(0)
    expect(deleted.linefills).toEqual([])
  })
})

describe('log.*', () => {
  const head = '//@version=6\nindicator("Logs")\n'
  const run = async (body: string, bars: readonly PineBar[] = BARS) =>
    (await loadPine(wasm)).run({ ...request(head + body), bars })

  it('交回三个级别、K 线序号与源码行', async () => {
    const result = await run(
      'if bar_index == 2\n    log.info("i")\nif bar_index == 3\n    log.warning("w {0}", bar_index)\nif barstate.islast\n    log.error("e")\nplot(close)',
    )
    expect(result.ok).toBe(true)
    expect(result.logs).toEqual([
      { level: 'info', bar: 2, line: 4, message: 'i' },
      { level: 'warning', bar: 3, line: 6, message: 'w 3' },
      { level: 'error', bar: BARS.length - 1, line: 8, message: 'e' },
    ])
    expect(result).not.toHaveProperty('logsDropped')
  })

  it('超过 10000 条只留最近的，其余计数', async () => {
    const result = await run('for i = 0 to 5\n    log.info(str.tostring(bar_index * 6 + i))')
    expect(result.logs).toHaveLength(10_000)
    expect(result.logsDropped).toBe(BARS.length * 6 - 10_000)
    expect(result.logs?.[0]?.message).toBe(String(BARS.length * 6 - 10_000))
    expect(result.logs?.at(-1)?.message).toBe(String(BARS.length * 6 - 1))
  })

  it('没写日志或不要日志时不带字段，别的输出不变', async () => {
    const quiet = await run('plot(close)')
    expect(quiet).not.toHaveProperty('logs')
    expect(quiet).not.toHaveProperty('logsDropped')
    const pine = await loadPine(wasm)
    const noisy = request(`${head}log.info("x")\nplot(close)`)
    const { logs, ...rest } = pine.run(noisy)
    expect(logs).toHaveLength(BARS.length)
    expect(JSON.stringify(pine.run({ ...noisy, logs: false }))).toBe(JSON.stringify(rest))
  })

  it('运行时出错的结果带出错前写的日志，出错那一根写的也在', async () => {
    const result = await run('log.info(str.tostring(bar_index))\nif bar_index == 2\n    runtime.error("boom")')
    expect(result.ok).toBe(false)
    expect(result.logs?.map((log) => log.bar)).toEqual([0, 1, 2])
  })

  it('request.security 里写的记在请求那一根开始处的图上 K 线', async () => {
    const result = await run(
      'f() =>\n    log.info("q")\n    close\nplot(request.security(syminfo.tickerid, "60", f()))',
    )
    expect(result.ok).toBe(true)
    const bars = result.logs?.map((log) => log.bar) ?? []
    expect(bars.length).toBeGreaterThan(0)
    expect(bars).toEqual([...bars].sort((a, b) => a - b))
    const hour = (bar: number) => Math.floor((BARS[bar]?.[0] ?? 0) / 3_600_000)
    expect(bars.filter((bar) => bar > 0 && hour(bar) === hour(bar - 1))).toEqual([])
  })

  it('strategy(risk_free_rate) 传给报告且不报忽略警告，缺省为 2', async () => {
    const pine = await loadPine(wasm)
    const def = pine.run(request('//@version=6\nstrategy("D")\nplot(close)'))
    expect(def.ok).toBe(true)
    if (!def.ok) throw new Error('expected ok')
    expect(def.warnings).toEqual([])
    expect(def.strategy?.risk_free_rate).toBe(2)

    const custom = pine.run(request('//@version=6\nstrategy("C", risk_free_rate=5)\nplot(close)'))
    expect(custom.ok).toBe(true)
    if (!custom.ok) throw new Error('expected ok')
    expect(custom.warnings).toEqual([])
    expect(custom.strategy?.risk_free_rate).toBe(5)
  })
})
