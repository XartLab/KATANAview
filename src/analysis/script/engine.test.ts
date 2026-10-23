// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { compileScript, runScript } from './engine'
import { BAR_FIELDS } from './protocol'

const EMA = `
let ema: f64 = NaN
let prev: f64 = NaN
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  ema = isNaN(ema) ? close : 0.5 * close + 0.5 * ema
  out(0, ema)
  if (!isNaN(prev) && prev <= ema && close > ema) out(1, low)
  prev = close
}`

function bars(closes: number[]): Float64Array {
  const out = new Float64Array(closes.length * BAR_FIELDS)
  closes.forEach((close, index) =>
    out.set([index * 60_000, close, close + 1, close - 1, close, 100], index * BAR_FIELDS),
  )
  return out
}

async function compiled(source: string) {
  const result = await compileScript(source)
  if (!result.ok) throw new Error(result.error)
  return result.module
}

describe('指标脚本的编译与运行', () => {
  it('逐根推进，模块变量带着状态；没写的槽是 NaN', async () => {
    const [line, marks] = runScript(await compiled(EMA), bars([10, 12, 8, 14]), 2)
    expect([...line]).toEqual([10, 11, 9.5, 11.75])
    // 第 2 根收盘 12 上穿 11、第 4 根 14 上穿 11.75（前一根都在均线下或贴着），标在那根的低点。
    expect(marks.map((value) => (Number.isNaN(value) ? -1 : value))).toEqual(new Float64Array([-1, 11, -1, 13]))
  })

  it('每次运行都从零状态开始，结果可复现', async () => {
    const module = await compiled(EMA)
    expect([...runScript(module, bars([10, 12]), 1)[0]]).toEqual([...runScript(module, bars([10, 12]), 1)[0]])
  })

  it('onStart 在第一根之前调一次', async () => {
    const module = await compiled(`
let n: f64 = 0
export function onStart(): void { n = 100 }
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { n += 1; out(0, n) }`)
    expect([...runScript(module, bars([1, 1]), 1)[0]]).toEqual([101, 102])
  })

  it('编译不过返回编译器的报错', async () => {
    const result = await compileScript('export function onBar(): void { nope() }')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/nope/)
  })

  it('要别的导入（Math.random 要 env.seed）不放行：脚本只碰得到 K 线与输出槽', async () => {
    const result = await compileScript(
      'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { out(0, Math.random()) }',
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/not allowed: env\.seed/)
  })

  it('input(i) 读第 i 个参数的值，越界是 NaN', async () => {
    const module = await compiled(`
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  out(0, close * input(0))
  out(1, input(5))
}`)
    const [scaled, missing] = runScript(module, bars([2]), 2, new Float64Array([3]))
    expect([...scaled]).toEqual([6])
    expect(Number.isNaN(missing[0])).toBe(true)
  })

  it('没有导出 onBar 不放行', async () => {
    const result = await compileScript('export function tick(): void {}')
    expect(result).toEqual({ ok: false, error: 'missing export: onBar' })
  })

  it('内存最多 4 MiB：一直要内存的脚本在运行时停下', async () => {
    const module = await compiled(`
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  const big = new StaticArray<f64>(1 << 20)
  out(0, big[0])
}`)
    expect(() => runScript(module, bars([1, 1, 1, 1, 1, 1]), 1)).toThrow()
  })
})
