// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { compileScript, runScript } from './engine.ts'
import { BAR_FIELDS, MAX_INTENTS_PER_BAR, MAX_OBJECTS, type ObjectKind } from './index.ts'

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
    const [line, marks] = runScript(await compiled(EMA), bars([10, 12, 8, 14]), 2).outputs
    expect([...line]).toEqual([10, 11, 9.5, 11.75])
    // 第 2 根收盘 12 上穿 11、第 4 根 14 上穿 11.75（前一根都在均线下或贴着），标在那根的低点。
    expect(marks.map((value) => (Number.isNaN(value) ? -1 : value))).toEqual(new Float64Array([-1, 11, -1, 13]))
  })

  it('每次运行都从零状态开始，结果可复现', async () => {
    const module = await compiled(EMA)
    expect([...runScript(module, bars([10, 12]), 1).outputs[0]]).toEqual([
      ...runScript(module, bars([10, 12]), 1).outputs[0],
    ])
  })

  it('onStart 在第一根之前调一次', async () => {
    const module = await compiled(`
let n: f64 = 0
export function onStart(): void { n = 100 }
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { n += 1; out(0, n) }`)
    expect([...runScript(module, bars([1, 1]), 1).outputs[0]]).toEqual([101, 102])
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
    const [scaled, missing] = runScript(module, bars([2]), 2, new Float64Array([3])).outputs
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

const SIGNATURE = 'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {'
const KINDS: ObjectKind[] = ['segment', 'rect']

/** 一个脚本，n 是当前根的序号（从 0 起），body 里写这一根要调什么。 */
async function objects(body: string, count: number, kinds: ObjectKind[] = KINDS) {
  const module = await compiled(`let n: i32 = 0\n${SIGNATURE}\n${body}\n  n++\n}`)
  return runScript(module, bars(Array.from({ length: count }, () => 10)), 0, new Float64Array(0), kinds).objects
}

describe('脚本画跨根对象（线段、区间框）', () => {
  it('seg、rect 建对象：ago 换算成序号 = 当前根 − ago，一个 kind 一组，按建的先后', async () => {
    const [segments, rects] = await objects(
      `
  if (n == 4) { seg(0, 1, 3, 10.0, 0, 20.0); rect(1, 7, 2, 30.0, 25.0) }
  if (n == 5) seg(0, 2, 0, 1.0, 0, 2.0)`,
      6,
    )
    expect(segments).toEqual([
      { id: 1, from: 1, fromPrice: 10, to: 4, toPrice: 20, stop: null },
      { id: 2, from: 5, fromPrice: 1, to: 5, toPrice: 2, stop: null },
    ])
    // 框：fromPrice 是上沿、toPrice 是下沿；右端没定（stop 是 null）。
    expect(rects).toEqual([{ id: 7, from: 2, fromPrice: 30, to: 2, toPrice: 25, stop: null }])
  })

  it('同一个 (kind, id) 再调是改：几何整个换掉、stop 清掉；stop 定下右端', async () => {
    const [, rects] = await objects(
      `
  if (n == 1) rect(1, 1, 0, 10.0, 5.0)
  if (n == 2) stop(1, 1, 0)
  if (n == 3) rect(1, 1, 1, 12.0, 6.0)
  if (n == 1) rect(1, 2, 0, 1.0, 0.0)
  if (n == 4) stop(1, 2, 1)`,
      5,
    )
    expect(rects).toEqual([
      { id: 1, from: 2, fromPrice: 12, to: 2, toPrice: 6, stop: null },
      { id: 2, from: 1, fromPrice: 1, to: 1, toPrice: 0, stop: 3 },
    ])
  })

  it('remove 删掉对象；删没有的不报错；删了再建是新的一个', async () => {
    const [segments] = await objects(
      `
  if (n == 1) { seg(0, 1, 0, 1.0, 0, 2.0); seg(0, 2, 0, 3.0, 0, 4.0) }
  if (n == 2) { remove(0, 1); remove(0, 99); remove(7, 1) }
  if (n == 3) seg(0, 1, 0, 5.0, 0, 6.0)`,
      4,
    )
    expect(segments.map((item) => [item.id, item.fromPrice])).toEqual([
      [2, 3],
      [1, 5],
    ])
  })

  it('越界与不合规的调用直接忽略：ago 为负、kind 越界、kind 种类不对、价格不是有限数；ago 超过已有的根数按 0', async () => {
    const [segments, rects] = await objects(
      `
  if (n == 2) {
    seg(0, 1, -1, 1.0, 0, 2.0)
    seg(0, 2, 0, 1.0, -3, 2.0)
    seg(2, 3, 0, 1.0, 0, 2.0)
    seg(-1, 4, 0, 1.0, 0, 2.0)
    seg(1, 5, 0, 1.0, 0, 2.0)
    seg(0, 6, 0, NaN, 0, 2.0)
    seg(0, 7, 0, 1.0, 0, Infinity)
    rect(0, 8, 0, 2.0, 1.0)
    rect(1, 9, -1, 2.0, 1.0)
    rect(1, 10, 0, NaN, 1.0)
    rect(1, 11, 0, 2.0, -Infinity)
    rect(9, 12, 0, 2.0, 1.0)
    seg(0, 20, 99, 1.0, 0, 2.0)
    rect(1, 21, 0, 2.0, 1.0)
    stop(1, 21, -1)
    stop(1, 404, 0)
    stop(5, 21, 0)
    remove(-3, 21)
  }`,
      4,
    )
    expect(segments).toEqual([{ id: 20, from: 0, fromPrice: 1, to: 2, toPrice: 2, stop: null }])
    expect(rects).toEqual([{ id: 21, from: 2, fromPrice: 2, to: 2, toPrice: 1, stop: null }])
  })

  it(`每个 kind 最多 ${MAX_OBJECTS} 个：超了删最早建的；改已有的不算新建`, async () => {
    const [, rects] = await objects(
      `
  if (n < ${MAX_OBJECTS}) rect(1, n, 0, 2.0, 1.0)
  if (n == ${MAX_OBJECTS}) rect(1, 0, 0, 9.0, 8.0)
  if (n == ${MAX_OBJECTS + 1}) rect(1, 999, 0, 2.0, 1.0)`,
      MAX_OBJECTS + 2,
    )
    // 第 500 根改了 id 0（没有新建，不挤掉谁，也不算新的）；第 501 根新建 999，挤掉最早建的 id 0。
    expect(rects).toHaveLength(MAX_OBJECTS)
    expect(rects.map((item) => item.id)).toEqual([...Array.from({ length: MAX_OBJECTS - 1 }, (_, i) => i + 1), 999])
  })

  it('线段的 500 个上限与框互不相干；每次运行从空表开始', async () => {
    const module = await compiled(`let n: i32 = 0\n${SIGNATURE}\n  seg(0, n, 0, 1.0, 0, 2.0)\n  n++\n}`)
    const run = () => runScript(module, bars(Array.from({ length: MAX_OBJECTS + 100 }, () => 1)), 0, undefined, KINDS)
    const first = run().objects
    expect(first[0]).toHaveLength(MAX_OBJECTS)
    expect(first[0][0].id).toBe(100)
    expect(first[1]).toEqual([])
    expect(run().objects[0][0].id).toBe(100)
  })

  it('没声明对象（kinds 空）时四个调用都被忽略，对象表是空的', async () => {
    expect(await objects('  seg(0, 1, 0, 1.0, 0, 2.0)\n  rect(1, 1, 0, 2.0, 1.0)', 2, [])).toEqual([])
  })
})

describe('策略意图（决策记录 2026-11-15「脚本策略接口」）', () => {
  const CROSS = `
let fast: f64 = NaN
let slow: f64 = NaN
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  const prevFast = fast
  const prevSlow = slow
  fast = isNaN(fast) ? close : 0.5 * close + 0.5 * fast
  slow = isNaN(slow) ? close : 0.25 * close + 0.75 * slow
  if (!isNaN(prevFast) && prevFast <= prevSlow && fast > slow) strategyEntry(0, 1, 0)
  if (!isNaN(prevFast) && prevFast >= prevSlow && fast < slow) strategyClose(0)
  if (close > 1000) strategyCloseAll()
}`

  it('脚本调的进出场按根记成意图，数量不是正数记成 null，宿主不算仓位', async () => {
    const { intents } = runScript(await compiled(CROSS), bars([10, 10, 14, 15, 8, 7]), 0)
    expect(intents).toEqual([
      { bar: 2, kind: 'entry', signal: 0, direction: 1, qty: null },
      { bar: 4, kind: 'close', signal: 0 },
    ])
  })

  it('方向只认 1 与 -1，每根最多 MAX_INTENTS_PER_BAR 条，指标脚本没有意图', async () => {
    const SPAM = `
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  strategyEntry(1, 2, 1)
  for (let i = 0; i < 100; i++) strategyEntry(i, -1, 2.5)
  strategyCloseAll()
}`
    const { intents } = runScript(await compiled(SPAM), bars([10, 11]), 0)
    expect(intents).toHaveLength(2 * MAX_INTENTS_PER_BAR)
    expect(intents[0]).toEqual({ bar: 0, kind: 'entry', signal: 0, direction: -1, qty: 2.5 })
    expect(intents.every((item) => item.kind === 'entry')).toBe(true)
    expect(runScript(await compiled(EMA), bars([10, 12]), 2).intents).toEqual([])
  })
})
