// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine, type PineBar } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'

// 引擎里的 ta.* 必须真的读用户传的长度等参数（修之前 ta.macd 永远按 12/26/9 算）。
// 同一份 K 线上，参数换一组，输出必须不一样；输出会随参数变的函数都在这里列一遍。

const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))

function walk(count: number): PineBar[] {
  let seed = 20261227
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  let close = 100
  return Array.from({ length: count }, (_, index) => {
    const open = close
    close = Math.max(1, open * (1 + (random() - 0.5) * 0.02))
    const high = Math.max(open, close) * (1 + random() * 0.004)
    const low = Math.min(open, close) * (1 - random() * 0.004)
    return [1.7e12 + index * 300_000, open, high, low, close, 100 + random() * 900]
  })
}
const BARS = walk(300)

// 每项：名字、用长度 n 写出来的表达式（取第一个输出画出来）。
const CASES: [string, (n: number) => string][] = [
  ['ta.sma', (n) => `ta.sma(close, ${n})`],
  ['ta.ema', (n) => `ta.ema(close, ${n})`],
  ['ta.rma', (n) => `ta.rma(close, ${n})`],
  ['ta.wma', (n) => `ta.wma(close, ${n})`],
  ['ta.hma', (n) => `ta.hma(close, ${n})`],
  ['ta.highest', (n) => `ta.highest(close, ${n})`],
  ['ta.lowest', (n) => `ta.lowest(close, ${n})`],
  ['ta.change', (n) => `ta.change(close, ${n})`],
  ['ta.mom', (n) => `ta.mom(close, ${n})`],
  ['ta.roc', (n) => `ta.roc(close, ${n})`],
  ['ta.rsi', (n) => `ta.rsi(close, ${n})`],
  ['ta.cmo', (n) => `ta.cmo(close, ${n})`],
  ['ta.cci', (n) => `ta.cci(close, ${n})`],
  ['ta.stdev', (n) => `ta.stdev(close, ${n})`],
  ['ta.variance', (n) => `ta.variance(close, ${n})`],
  ['ta.dev', (n) => `ta.dev(close, ${n})`],
  ['ta.median', (n) => `ta.median(close, ${n})`],
  ['ta.range', (n) => `ta.range(close, ${n})`],
  ['ta.percentrank', (n) => `ta.percentrank(close, ${n})`],
  ['ta.linreg', (n) => `ta.linreg(close, ${n}, 0)`],
  ['ta.atr', (n) => `ta.atr(${n})`],
  ['ta.bb', (n) => `[m, u, l] = ta.bb(close, ${n}, 2.0)\nm\nu`],
  ['ta.kc', (n) => `[m, u, l] = ta.kc(close, ${n}, 2.0)\nm\nu`],
  ['ta.stoch', (n) => `ta.stoch(close, high, low, ${n})`],
  ['ta.wpr', (n) => `ta.wpr(${n})`],
  ['ta.mfi', (n) => `ta.mfi(hlc3, ${n})`],
  ['ta.vwma', (n) => `ta.vwma(close, ${n})`],
  ['ta.alma', (n) => `ta.alma(close, ${n}, 0.85, 6)`],
  ['ta.correlation', (n) => `ta.correlation(close, open, ${n})`],
  ['ta.pivothigh', (n) => `ta.pivothigh(high, ${n}, ${n})`],
  ['ta.supertrend', (n) => `[s, d] = ta.supertrend(3.0, ${n})\ns\nd`],
  ['ta.dmi', (n) => `[p, m, a] = ta.dmi(${n}, ${n})\np\nm\na`],
  ['ta.macd', (n) => `[m, s, h] = ta.macd(close, ${n}, ${n * 2 + 1}, ${n})\nm\ns\nh`],
]

// 脚本最后一行是 plot 的内容；多行表达式里前面几行是解构，最后几个名字各画一条线，这里比所有线。
async function series(expr: string): Promise<(number | null)[][]> {
  const lines = expr.split('\n')
  const body = lines.length === 1 ? [`plot(${expr})`] : [lines[0]!, ...lines.slice(1).map((name) => `plot(${name})`)]
  const pine = await loadPine(wasm)
  const result = pine.run({
    source: `//@version=6\nindicator("t")\n${body.join('\n')}\n`,
    bars: BARS,
    intervalMs: 300_000,
    ticker: 'SIM1',
    tick: 0.01,
  })
  if (!result.ok) throw new Error(`${expr}: ${JSON.stringify(result.diagnostics ?? result)}`)
  return result.plots.map((plot) => plot.values)
}

// Pine v6 参考手册 https://www.tradingview.com/pine-script-reference/v6/ （2026-12-27）。
// 每行按位置顺序列出形参，具名调用把整行倒过来。元组的每条线都比较。
const signatures: [string, string, ('bool' | 'pair' | 'triple' | 'array')?][] = [
  [
    'sma ema rma wma hma highest lowest highestbars lowestbars median range dev percentrank rsi roc mom cci cog mode vwma rci',
    'source=open length=7',
  ],
  ['stdev variance', 'source=open length=7 biased=true'],
  ['cmo', 'series=close length=2'],
  ['cmo', 'source=hlc3 length=7'],
  ['mfi', 'series=hlc3 length=7'],
  ['change', 'source=open length=3'],
  ['change swma max min cum vwap', 'source=open'],
  ['highest lowest highestbars lowestbars atr wpr', 'length=7'],
  ['rising falling', 'source=close length=3', 'bool'],
  ['cross crossover crossunder', 'source1=close source2=open', 'bool'],
  ['macd', 'source=close fastlen=2 slowlen=5 siglen=3', 'triple'],
  ['supertrend', 'factor=2 atrPeriod=7', 'pair'],
  ['sar', 'start=0.01 inc=0.03 max=0.2'],
  ['pivothigh pivotlow', 'source=close leftbars=3 rightbars=2'],
  ['pivothigh pivotlow', 'leftbars=3 rightbars=2'],
  ['stoch', 'source=close high=high low=low length=7'],
  ['stoch', 'source=close peak=high valley=low length=7'],
  ['dmi', 'diLength=7 adxSmoothing=3', 'triple'],
  ['bb', 'series=close length=7 mult=2.5', 'triple'],
  ['bbw', 'series=close length=7 mult=2.5'],
  ['kc', 'series=close length=7 mult=2.5 useTrueRange=false', 'triple'],
  ['kcw', 'series=close length=7 mult=2.5 useTrueRange=false'],
  ['alma', 'series=close length=7 offset=0.6 sigma=5 floor=true'],
  ['percentile_nearest_rank percentile_linear_interpolation', 'source=open length=8 percentage=37'],
  ['valuewhen', 'condition=close>open source=low occurrence=1'],
  ['barssince', 'condition=close>open'],
  ['tsi', 'source=close short_length=3 long_length=9'],
  ['pivot_point_levels', 'type="Classic" anchor=close>open developing=false', 'array'],
  ['tr', 'handle_na=true'],
  ['vwap', 'source=open anchor=close>open'],
  ['vwap', 'source=open anchor=close>open stdev_mult=1.5', 'triple'],
  ['correlation', 'source1=close source2=low length=7'],
  ['linreg', 'source=open length=7 offset=2'],
]

describe('ta.* 具名参数换序与位置调用一致', () => {
  for (const [names, signature, output] of signatures) {
    for (const name of names.split(' ')) {
      const args = signature.split(' ')
      const expr = (values: string[]) => {
        const call = `ta.${name}(${values.join(', ')})`
        if (output === 'bool') return `${call} ? 1 : 0`
        if (output === 'pair') return `[a,b] = ${call}\na\nb`
        if (output === 'triple') return `[a,b,c] = ${call}\na\nb\nc`
        if (output === 'array') return `array.get(${call}, 0)`
        return call
      }
      it(`ta.${name}(${signature})`, async () => {
        const expected = await series(expr(args.map((arg) => arg.slice(arg.indexOf('=') + 1))))
        expect(expected.every((line) => line.some((v) => v !== null))).toBe(true)
        const named = args.reverse()
        expect(await series(expr(named))).toEqual(expected)
        if (signature.startsWith('series=') || signature.startsWith('source=')) {
          const alias = signature.startsWith('series=') ? 'source=' : 'series='
          expect(await series(expr(named.map((arg) => arg.replace(/^(series|source)=/, alias))))).toEqual(expected)
        }
      })
    }
  }
})

it('ta.macd 接受未重赋值的 var 长度', async () => {
  const pine = await loadPine(wasm)
  const result = pine.run({
    source: '//@version=6\nindicator("t")\nvar int n = 2\n[m,s,h] = ta.macd(close,n,3,2)\nplot(m)\n',
    bars: BARS,
    intervalMs: 300_000,
    ticker: 'SIM1',
    tick: 0.01,
  })
  if (!result.ok) throw new Error(JSON.stringify(result))
  expect(result.plots[0]!.values).toEqual((await series('[m,s,h] = ta.macd(close,2,3,2)\nm'))[0])
})

for (const [label, init, after, accepted] of [
  ['局部同名变量单独赋值', 'var int n = 2', 'if bar_index > 0\n    int n = 3\n    n += 1', true],
  ['保留序列初值', 'var int n = bar_index + 2', '', false],
  ['保留 if 序列条件', 'var int n = if bar_index == 0\n    2\nelse\n    3', '', false],
  ['保留 switch 序列条件', 'var int n = switch bar_index\n    0 => 2\n    => 3', '', false],
  ['调用之后重赋值', 'var n = 2', 'if bar_index > 0\n    n := 3', false],
  ['调用之后复合赋值', 'var int n = 2', 'n += 1', false],
] as const) {
  it(`自定义 simple 参数按声明判断 var：${label}`, async () => {
    const pine = await loadPine(wasm)
    const result = pine.run({
      source: `//@version=6\nindicator("t")\nf(simple int length) => length\n${init}\nplot(f(n))\n${after}\n`,
      bars: BARS,
      intervalMs: 300_000,
      ticker: 'SIM1',
      tick: 0.01,
    })
    if (accepted) {
      if (!result.ok) throw new Error(JSON.stringify(result))
      expect(result.plots[0]!.values).toEqual(BARS.map(() => 2))
    } else {
      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ category: 'semantic', message: expect.stringContaining('simple') }],
      })
    }
  })
}

it('ta.macd 经自定义函数传入的长度也不能逐根变化', async () => {
  const pine = await loadPine(wasm)
  const result = pine.run({
    source: `//@version=6
indicator("t")
line(int n) =>
    [m,s,h] = ta.macd(close, n, 3, 2)
    m
plot(line(bar_index < 3 ? 2 : 3))\n`,
    bars: BARS,
    intervalMs: 300_000,
    ticker: 'T',
    tick: 0.01,
  })
  expect(result).toMatchObject({ ok: false, diagnostics: [{ message: expect.stringContaining('simple int') }] })
})

for (const [parameter, args] of [
  ['fastlen', 'close, bar_index < 3 ? 2 : 3, 3, 2'],
  ['slowlen', 'close, 2, bar_index < 3 ? 3 : 1, 2'],
  ['siglen', 'siglen=bar_index * 0 + 2, fastlen=2, slowlen=3, source=close'],
] as const) {
  it(`ta.macd 拒绝 series int ${parameter} 并指出需要 simple int`, async () => {
    const pine = await loadPine(wasm)
    const result = pine.run({
      source: `//@version=6\nindicator("t")\n[m,s,h] = ta.macd(${args})\nplot(m)\n`,
      bars: [10, 11, 13, 10].map((p, i): PineBar => [1.7e12 + i * 60_000, p, p, p, p, 10]),
      intervalMs: 60_000,
      ticker: 'T',
      tick: 0.01,
    })
    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ category: 'semantic', message: expect.stringMatching(new RegExp(`${parameter}.*simple int`)) }],
    })
  })
}

describe('ta.* 读用户传的参数', () => {
  for (const [name, expr] of CASES)
    it(`${name}：长度 5 与 20 的输出不同`, async () => {
      const [a, b] = await Promise.all([series(expr(5)), series(expr(20))])
      expect(
        a.some((line) => line.some((v) => v !== null)),
        `${name} 长度 5 全是 na`,
      ).toBe(true)
      const same = a.every((line, i) => line.every((v, j) => v === b[i]![j]))
      expect(same, `${name} 换了长度输出一样：它没读长度`).toBe(false)
    })
})

// 长度以外的参数也一样：换一组，输出要变。
const OTHER: [string, string, string][] = [
  ['ta.bb 倍数', '[m, u, l] = ta.bb(close, 20, 1.0)\nu', '[m, u, l] = ta.bb(close, 20, 3.0)\nu'],
  ['ta.kc 倍数', '[m, u, l] = ta.kc(close, 20, 1.0)\nu', '[m, u, l] = ta.kc(close, 20, 3.0)\nu'],
  ['ta.alma 偏移', 'ta.alma(close, 20, 0.5, 6)', 'ta.alma(close, 20, 0.95, 6)'],
  ['ta.alma sigma', 'ta.alma(close, 20, 0.85, 3)', 'ta.alma(close, 20, 0.85, 9)'],
  ['ta.linreg 偏移', 'ta.linreg(close, 20, 0)', 'ta.linreg(close, 20, 5)'],
  ['ta.sar 起始', 'ta.sar(0.01, 0.02, 0.2)', 'ta.sar(0.05, 0.02, 0.2)'],
  ['ta.sar 步长', 'ta.sar(0.02, 0.01, 0.2)', 'ta.sar(0.02, 0.05, 0.2)'],
  ['ta.sar 上限', 'ta.sar(0.02, 0.05, 0.1)', 'ta.sar(0.02, 0.05, 0.5)'],
  ['ta.supertrend 倍数', '[s, d] = ta.supertrend(1.0, 10)\ns', '[s, d] = ta.supertrend(4.0, 10)\ns'],
  ['ta.pivothigh 右边', 'ta.pivothigh(high, 3, 1)', 'ta.pivothigh(high, 3, 4)'],
  ['ta.macd 信号线', '[m, s, h] = ta.macd(close, 12, 26, 3)\ns', '[m, s, h] = ta.macd(close, 12, 26, 15)\ns'],
  ['ta.dmi 平滑', '[p, m, a] = ta.dmi(14, 3)\na', '[p, m, a] = ta.dmi(14, 20)\na'],
  ['ta.stoch 长度', 'ta.stoch(close, high, low, 3)', 'ta.stoch(close, high, low, 30)'],
]
describe('ta.* 读长度以外的参数', () => {
  for (const [name, a, b] of OTHER)
    it(name, async () => {
      const [x, y] = await Promise.all([series(a), series(b)])
      expect(x.some((line) => line.some((v) => v !== null))).toBe(true)
      expect(
        x.every((line, i) => line.every((v, j) => v === y[i]![j])),
        `${name}：换了参数输出一样`,
      ).toBe(false)
    })
})
