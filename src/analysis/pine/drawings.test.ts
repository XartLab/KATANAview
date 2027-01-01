// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine, type PineBar } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'
import { toStudyOutput } from './translate'

// 用户的 Pine 脚本画线、标签、框：真引擎跑一遍，译出的标注跟脚本写的坐标对得上。
const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))
const bars = Array.from({ length: 10 }, (_, i): PineBar => [1.7e12 + i * 60_000, 100 + i, 102 + i, 99 + i, 101 + i, 10])

const runOutput = async (body: string, overlay = true) => {
  const engine = await loadPine(wasm)
  const source = `//@version=6\nindicator("画图", overlay=${overlay})\nif barstate.islast\n${body}`
  const out = engine.run({ source, bars, intervalMs: 60_000, ticker: 'SIM1USDT', tick: 0.1 })
  if (!out.ok) throw new Error(JSON.stringify(out))
  return toStudyOutput(out, bars.length)
}

const run = async (body: string, overlay = true) => (await runOutput(body, overlay)).marks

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

  it('table：位置、合并与更新后无旧值，删除后移除', async () => {
    const out = await runOutput(
      `    t = table.new(position.bottom_right, 2, 1, force_overlay=true)
    table.cell(t, 0, 0, "初始", text_color=color.white)
    table.cell(t, 0, 0, "更新", text_color=color.white)
    table.merge_cells(t, 0, 0, 1, 0)
`,
      false,
    )
    expect(out.tables).toEqual([
      expect.objectContaining({
        position: 'bottom_right',
        columns: 2,
        rows: 1,
        forceOverlay: true,
        cells: [expect.objectContaining({ column: 0, row: 0, text: '更新', columnSpan: 2 })],
      }),
    ])
    const cleared = await runOutput(`    t = table.new(position.bottom_right, 1, 1)
    table.cell(t, 0, 0, "删")
    table.delete(t)
`)
    expect(cleared.tables).toBeUndefined()
  })

  it('polyline：坐标、样式与 force_overlay 归属，删除后无残留', async () => {
    const marks = await run(
      `    p1 = array.from(chart.point.from_index(1, 100), chart.point.from_index(4, 106))
    polyline.new(p1, line_color=color.yellow)
    p2 = array.from(chart.point.from_index(2, 101), chart.point.from_index(5, 108), chart.point.from_index(8, 103))
    polyline.new(p2, curved=true, closed=true, line_color=color.lime, fill_color=color.new(color.lime, 80), line_width=2, force_overlay=true)
`,
      false,
    )
    expect(marks?.polylines).toEqual([
      expect.objectContaining({
        closed: true,
        curved: true,
        width: 2,
        points: [
          { index: 2, price: 101 },
          { index: 5, price: 108 },
          { index: 8, price: 103 },
        ],
      }),
    ])
    const cleared = await run(
      `    pts = array.from(chart.point.from_index(1, 100), chart.point.from_index(4, 106))
    p = polyline.new(pts, line_color=color.lime)
    polyline.delete(p)
`,
    )
    expect(cleared?.polylines).toBeUndefined()
  })

  it('linefill：双边线坐标、改色与删除后无残留', async () => {
    const marks = await run(
      `    l1 = line.new(1, 106, 7, 110, extend=extend.right, force_overlay=true)
    l2 = line.new(1, 100, 7, 104, extend=extend.right, force_overlay=true)
    lf = linefill.new(l1, l2, color.new(color.blue, 80))
    linefill.set_color(lf, color.new(color.orange, 50))
`,
      false,
    )
    expect(marks?.linefills).toHaveLength(1)
    expect(marks?.linefills?.[0]).toMatchObject({
      line1: { from: { index: 1, price: 106 }, to: { index: 7, price: 110 }, extend: 'right' },
      line2: { from: { index: 1, price: 100 }, to: { index: 7, price: 104 }, extend: 'right' },
    })
    const cleared = await run(
      `    l1 = line.new(1, 106, 7, 110)
    l2 = line.new(1, 100, 7, 104)
    lf = linefill.new(l1, l2, color.new(color.blue, 80))
    linefill.delete(lf)
`,
    )
    expect(cleared?.linefills).toBeUndefined()
  })

  it('非叠加脚本的 force_overlay plot 保留主图标记', async () => {
    const engine = await loadPine(wasm)
    const source = `//@version=6
indicator("混合", overlay=false)
plot(ta.ema(close, 3), title="EMA", force_overlay=true)
plot(ta.rsi(close, 3), title="RSI")
`
    const out = engine.run({ source, bars, intervalMs: 60_000, ticker: 'SIM1USDT', tick: 0.1 })
    if (!out.ok) throw new Error(JSON.stringify(out))
    const study = toStudyOutput(out, bars.length)
    expect(study.plots.find((item) => item.title === 'EMA')?.forceOverlay).toBe(true)
    expect(study.plots.find((item) => item.title === 'RSI')?.forceOverlay).toBeUndefined()
  })
})
