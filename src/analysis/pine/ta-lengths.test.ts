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

describe('ta.* 具名参数换序与位置调用一致', () => {
  for (const [positional, named] of [
    [
      '[m,s,h] = ta.macd(close, 2, 3, 2)\nm\ns\nh',
      '[m,s,h] = ta.macd(source=close, slowlen=3, fastlen=2, siglen=2)\nm\ns\nh',
    ],
    ['[s,d] = ta.supertrend(2, 7)\ns\nd', '[s,d] = ta.supertrend(atrPeriod=7, factor=2)\ns\nd'],
    ['ta.sar(0.01, 0.03, 0.2)', 'ta.sar(max=0.2, start=0.01, inc=0.03)'],
    ['ta.crossover(close, open) ? 1 : 0', 'ta.crossover(source2=open, source1=close) ? 1 : 0'],
    ['ta.pivothigh(close, 3, 2)', 'ta.pivothigh(close, rightbars=2, leftbars=3)'],
    ['ta.sma(close, 5)', 'ta.sma(length=5, source=close)'],
    ['ta.highest(5)', 'ta.highest(length=5)'],
    ['ta.stoch(close, high, low, 7)', 'ta.stoch(length=7, low=low, source=close, high=high)'],
    ['ta.stoch(close, high, low, 7)', 'ta.stoch(length=7, valley=low, source=close, peak=high)'],
    ['[p,m,a] = ta.dmi(7, 3)\np\nm\na', '[p,m,a] = ta.dmi(adxSmoothing=3, diLength=7)\np\nm\na'],
    ['[m,u,l] = ta.bb(close, 7, 2)\nm\nu\nl', '[m,u,l] = ta.bb(mult=2, series=close, length=7)\nm\nu\nl'],
    ['ta.alma(close, 7, 0.5, 6)', 'ta.alma(sigma=6, offset=0.5, length=7, series=close)'],
  ] as const) {
    it(named.split('\n')[0]!, async () => {
      const expected = await series(positional)
      expect(expected.some((line) => line.some((v) => v !== null))).toBe(true)
      expect(await series(named)).toEqual(expected)
    })
  }
})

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
