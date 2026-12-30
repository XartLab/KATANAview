// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine, type PineBar } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'
import { toStudyOutput } from './translate'

// 用户的 Pine 脚本画线、标签、框：真引擎跑一遍，译出的标注跟脚本写的坐标对得上。
const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))
const bars = Array.from({ length: 10 }, (_, i): PineBar => [1.7e12 + i * 60_000, 100 + i, 102 + i, 99 + i, 101 + i, 10])

const run = async (body: string, overlay = true) => {
  const engine = await loadPine(wasm)
  const source = `//@version=6\nindicator("画图", overlay=${overlay})\nif barstate.islast\n${body}`
  const out = engine.run({ source, bars, intervalMs: 60_000, ticker: 'SIM1USDT', tick: 0.1 })
  if (!out.ok) throw new Error(JSON.stringify(out))
  return toStudyOutput(out, bars.length).marks
}

describe('Pine 脚本的画图对象', () => {
  it('line / label / box 的坐标、线型、文字照脚本', async () => {
    const marks =
      await run(`    line.new(2, 100, 8, 110, color=color.red, width=2, style=line.style_dashed, extend=extend.right)
    label.new(5, 105, "高点\\n第二行", style=label.style_label_down)
    box.new(3, 112, 6, 101, text="区间")
`)
    expect(marks?.segments).toEqual([
      expect.objectContaining({
        from: { index: 2, price: 100 },
        to: { index: 8, price: 110 },
        width: 2,
        dashed: true,
        extend: 'right',
      }),
    ])
    expect(marks?.shapes).toEqual([
      expect.objectContaining({ index: 5, price: 105, shape: 'label', tip: 'down', text: '高点\n第二行', drawn: true }),
    ])
    expect(marks?.rects).toEqual([expect.objectContaining({ from: 3, to: 6, top: 112, bottom: 101, text: '区间' })])
  })

  it('按时间定位的换成序号', async () => {
    const marks = await run(`    line.new(time[4], 100, time, 101, xloc=xloc.bar_time)\n`)
    expect(marks?.segments?.map((s) => [s.from.index, s.to.index])).toEqual([[5, 9]])
  })

  it('副图脚本只画 force_overlay 的', async () => {
    const marks = await run(`    line.new(1, 100, 2, 101)\n    line.new(3, 100, 4, 101, force_overlay=true)\n`, false)
    expect(marks?.segments?.map((s) => s.from.index)).toEqual([3])
  })

  it('max_lines_count 写多大都只留 500 条', async () => {
    const engine = await loadPine(wasm)
    const source = `//@version=6
indicator("上限", overlay=true, max_lines_count=100000)
if barstate.islast
    for i = 0 to 599
        line.new(0, 100, 1, 101)
`
    const out = engine.run({ source, bars, intervalMs: 60_000, ticker: 'SIM1USDT', tick: 0.1 })
    if (!out.ok) throw new Error(JSON.stringify(out))
    expect(toStudyOutput(out, bars.length).marks?.segments).toHaveLength(500)
  })
})
