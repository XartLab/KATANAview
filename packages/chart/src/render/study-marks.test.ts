// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions, type DeepPartial } from '../model/types'
import type { Frame } from './frame'
import { barPaint, bubbleBoxes, cellsByBar, drawMarks, drawRects, edgeLabels, lineBoxes } from './study-marks'

type Call = { op: string; args: number[]; fill?: unknown; stroke?: unknown; font?: unknown; align?: unknown }
/** 记录型画布：量字宽按字号的 0.6 倍一个字。 */
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText')
        return (text: string) => ({
          width: text.length * 0.6 * Number(String(target.font).match(/(\d+(?:\.\d+)?)px/)![1]),
        })
      return (...args: number[]) =>
        calls.push({
          op: key,
          args,
          fill: target.fillStyle,
          stroke: target.strokeStyle,
          font: target.font,
          align: target.textAlign,
        })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const bars: Bar[] = [0, 1, 2, 3].map((index) => ({
  time: index * 60_000,
  open: 100,
  high: 104,
  low: 96,
  close: 101,
  volume: 1,
}))

function frame(patch: DeepPartial<ChartOptions> = {}, spacing = 20): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    timeScale: { barSpacing: spacing, rightOffset: 0, maxBarSpacing: 400 },
    ...patch,
    footprint: { tickSize: 1, ...patch.footprint },
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(200)
  price.autoFit(90, 110, 100)
  return {
    bars,
    time,
    price,
    options,
    precision: 0,
    now: 0,
    layout: {
      width: 460,
      height: 228,
      paneWidth: 400,
      paneHeight: 200,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
  }
}

const extent = { from: 0, to: 3 }

describe('主图标注（指标的 marks）', () => {
  it('数框：一行的上下边按价格轴，能往上下挪几行；宽是柱间距减缝，什么图型都画', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawMarks(ctx, f, [{ boxes: [{ index: 1, price: 100, color: 'box', rows: -2 }] }], extent)
    const [box] = calls.filter((call) => call.op === 'fillRect')
    expect(box.fill).toBe('box')
    expect(box.args[1]).toBe(Math.round(f.price.yOf(98.5)))
    expect(box.args[3]).toBe(Math.round(f.price.yOf(97.5)) - Math.round(f.price.yOf(98.5)))
    expect(box.args[2]).toBe(18)
  })

  it('画成足迹时数框跟足迹的行对齐：几个最小价位并一行时按行挪', () => {
    const { ctx, calls } = recorder()
    const g = frame({ seriesType: 'footprint', footprint: { rows: 5 } }, 120)
    drawMarks(ctx, g, [{ boxes: [{ index: 1, price: 101, color: 'c', rows: 1 }] }], extent)
    // 101 在 [100, 105) 那一行，往上一行是 [105, 110)，占 [104.5, 109.5]
    const [box] = calls.filter((call) => call.op === 'fillRect')
    expect([box.args[1], box.args[2]]).toEqual([Math.round(g.price.yOf(109.5)), 118])
  })

  it('价位格子不在这里画，按柱分好交给足迹', () => {
    const { ctx, calls } = recorder()
    const list = [
      {
        cells: [
          { index: 1, price: 100, color: 'a' },
          { index: 2, price: 100, color: 'b' },
        ],
      },
      { cells: [{ index: 1, price: 101, color: 'c' }] },
    ]
    drawMarks(ctx, frame({ seriesType: 'footprint', footprint: { rows: 1 } }, 120), list, extent)
    expect(calls.filter((call) => call.op === 'fillRect')).toEqual([])
    const byBar = cellsByBar(list)!
    expect([byBar.get(1)!.map((cell) => cell.color), byBar.get(2)!.map((cell) => cell.color)]).toEqual([
      ['a', 'c'],
      ['b'],
    ])
    expect(cellsByBar([{ dots: [] }])).toBeUndefined()
  })

  it('气泡：先画完所有的圆再写字，后画的圆不盖前面的字；字跟别的气泡的字相交就都不写（#1132）', () => {
    const f = frame()
    const draw = (bubbles: { index: number; price: number; value: number }[]) => {
      const { ctx, calls } = recorder()
      drawMarks(ctx, f, [{ bubbles: bubbles.map((b) => ({ ...b, color: 'up', size: 40 })) }], extent)
      return calls
    }
    // 两个相交的气泡（圆心差 20px，直径 40），字「5」「6」各宽 6.6px，不相交：两个字都写，而且都在两个圆之后写。
    const crossing = draw([
      { index: 1, price: 100, value: 5 },
      { index: 2, price: 100, value: 6 },
    ])
    const ops = crossing.filter((call) => call.op === 'arc' || call.op === 'fillText').map((call) => call.op)
    expect(ops).toEqual(['arc', 'arc', 'fillText', 'fillText'])
    // 同一根同一价位的两个气泡：字叠在一起，都不写，圆照画。
    const stacked = draw([
      { index: 1, price: 100, value: 5 },
      { index: 1, price: 100, value: 6 },
    ])
    expect(stacked.filter((call) => call.op === 'arc')).toHaveLength(2)
    expect(stacked.filter((call) => call.op === 'fillText')).toEqual([])
  })

  it('水平线从起点那根的中线画到终点那根；没有终点画到右边；看不见的不画', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawMarks(
      ctx,
      f,
      [
        {
          lines: [
            { from: 1, to: 2, price: 102, color: 'a', width: 4 },
            { from: 2, to: null, price: 98, color: 'b', width: 1 },
            { from: 40, to: 50, price: 98, color: 'x', width: 1 },
          ],
        },
      ],
      extent,
    )
    const lines = calls.filter((call) => call.op === 'fillRect')
    expect(lines.map((call) => call.fill)).toEqual(['a', 'b'])
    expect(lines[0].args).toEqual([
      Math.round(f.time.xOf(1)),
      Math.round(f.price.yOf(102) - 2),
      Math.round(f.time.xOf(2)) - Math.round(f.time.xOf(1)),
      4,
    ])
    expect(lines[1].args[0] + lines[1].args[2]).toBe(400)
  })

  it('点线、虚线只画视口里的段：起点在视口左边 100 万像素也只画几十段，视口里每段的位置与宽跟从起点画起时一样（#1079）', () => {
    const f = frame()
    const viewport = f.layout.paneWidth * f.layout.dpr
    // 柱距 20，往左 5 万根是视口左边 100 万像素；第二条再往右伸到视口右边 100 万像素外。
    const from = -50_000
    for (const [dash, width, to] of [
      ['dotted', 1, null],
      ['dashed', 2, null],
      ['dotted', 1, 50_000],
    ] as const) {
      const { ctx, calls } = recorder()
      drawMarks(ctx, f, [{ lines: [{ from, to, price: 100, color: 'c', width, dash }] }], extent)
      const drawn = calls.filter((call) => call.op === 'fillRect').map((call) => [call.args[0], call.args[2]])
      const thick = Math.max(1, Math.round(width * f.layout.dpr))
      const len = dash === 'dashed' ? thick * 6 : thick
      const step = len + Math.max(thick * 3, 2 * f.layout.dpr)
      expect(drawn.length).toBeLessThanOrEqual(viewport / step + 2)
      // 改之前的画法：从 x0 起每 step 一段，画到 x1；留下落在视口里的那些段，跟现在画出来的视口里的段逐一对上。
      const x0 = Math.round(f.time.xOf(from))
      const x1 = to === null ? viewport : Math.round(f.time.xOf(to))
      const before: number[][] = []
      for (let at = x0; at < x1; at += step) {
        const w = Math.max(1, Math.min(len, x1 - at))
        if (at + w > 0 && at < viewport) before.push([at, w])
      }
      expect(before.length).toBeGreaterThan(10)
      expect(drawn.filter(([at, w]) => at! + w! > 0 && at! < viewport)).toEqual(before)
    }
  })

  it('水平线上的字：写在线上方、用线的颜色，贴着起点左对齐或贴着终点右对齐', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawMarks(
      ctx,
      f,
      [
        {
          lines: [
            { from: 1, to: 2, price: 102, color: 'orange', width: 1, text: 'P (102)' },
            { from: 1, to: 2, price: 98, color: 'blue', width: 1, text: 'S1', textSide: 'right' },
          ],
        },
      ],
      extent,
    )
    const [p, s1] = calls.filter((call) => call.op === 'fillText')
    expect([p.args[0], p.args[1], p.align, p.fill]).toEqual([
      'P (102)',
      Math.round(f.time.xOf(1)) + 2,
      'left',
      'orange',
    ])
    expect(p.args[2]).toBeLessThan(f.price.yOf(102))
    expect([s1.args[0], s1.args[1], s1.align, s1.fill]).toEqual(['S1', Math.round(f.time.xOf(2)) - 2, 'right', 'blue'])
  })

  it('气泡的外框：普通图上是那个圆；足迹图上给了价位段的是那一段，没给 id 的不算', () => {
    const bubbles = [
      { id: 'cell', index: 1, price: 100, size: 16, color: 'red', row: { low: 99, high: 101 } },
      { index: 2, price: 100, size: 16, color: 'red' },
    ]
    const boxOf = (f: Frame) => {
      const found = bubbleBoxes(f, [{ owner: 'k', marks: { bubbles } }], extent)
      expect(found.map((item) => item.bubble.id)).toEqual(['cell'])
      return found[0].box
    }
    const plain = frame()
    expect(boxOf(plain)).toEqual({
      left: plain.time.xOf(1) - 8,
      right: plain.time.xOf(1) + 8,
      top: plain.price.yOf(100) - 8,
      bottom: plain.price.yOf(100) + 8,
    })
    const flow = frame({ seriesType: 'footprint' }, 120)
    const box = boxOf(flow)
    expect(Math.abs(box.top - flow.price.yOf(101))).toBeLessThanOrEqual(1)
    expect(Math.abs(box.bottom - flow.price.yOf(99))).toBeLessThanOrEqual(1)
    expect(box.right - box.left).toBeGreaterThan(16)
  })

  // 手算：价格轴高 200 像素、autoFit(90, 110) 把 90–110 摆满；价 100 在正中，y = 100 左右（用 f.price.yOf 读，不另写死）。
  // 线从第 1 根的中线到第 2 根的中线：命中带的左右就是这两根的 xOf，上下各 3 像素。
  it('给了 id 的水平线有命中带：起点到终点、价上下各 3 像素；没给 id 的、价在视口外的不算', () => {
    const f = frame()
    const owners = [
      {
        owner: 'k',
        marks: {
          lines: [
            { from: 1, to: 2, price: 100, color: 'red', width: 1, id: 'a' },
            { from: 1, to: null, price: 102, color: 'red', width: 1, id: 'b' },
            { from: 0, to: null, price: 98, color: 'red', width: 1 },
            { from: 0, to: null, price: 5000, color: 'red', width: 1, id: 'far' },
          ],
        },
      },
    ]
    const boxes = lineBoxes(f, owners, extent, 200)
    expect(boxes.map((item) => item.line.id)).toEqual(['a', 'b'])
    const [a, b] = boxes
    expect(a.box.left).toBe(f.time.xOf(1))
    expect(a.box.right).toBe(f.time.xOf(2))
    expect(a.box.top).toBeCloseTo(f.price.yOf(100) - 3, 9)
    expect(a.box.bottom).toBeCloseTo(f.price.yOf(100) + 3, 9)
    // 没有终点的线一直到图的右边。
    expect(b.box.right).toBe(f.layout.paneWidth)
  })

  it('below 的区间框：drawRects 画在 K 线下面，drawMarks 不再画；上下边按价格轴', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    const marks = [
      {
        rects: [
          { from: 1, to: 2, bottom: 98, top: 102, fill: 'green', below: true },
          { from: 2, to: null, bottom: 100, top: 104, fill: 'red', below: true },
        ],
      },
    ]
    drawRects(ctx, f, marks, extent)
    const [a, b] = calls.filter((call) => call.op === 'fillRect')
    const half = f.time.barSpacing / 2
    const x1 = Math.round(f.time.xOf(1) - half)
    const x2 = Math.round(f.time.xOf(2) + half)
    const top = Math.round(f.price.yOf(102))
    expect(a.args).toEqual([x1, top, x2 - x1, Math.round(f.price.yOf(98)) - top])
    expect([a.fill, b.fill]).toEqual(['green', 'red'])
    expect(b.args[0] + b.args[2]).toBe(400)
    const again = recorder()
    drawMarks(again.ctx, f, marks, extent)
    expect(again.calls.filter((call) => call.op === 'fillRect')).toEqual([])
  })

  it('线段：两端各自按价格轴换算后连直线，对数轴上也是直的', () => {
    const { ctx, calls } = recorder()
    const f = frame({ priceScale: { mode: 'log' } })
    f.price.autoFit(90, 410, 100)
    drawMarks(
      ctx,
      f,
      [{ segments: [{ from: { index: 0, price: 100 }, to: { index: 2, price: 400 }, color: 'blue', width: 2 }] }],
      extent,
    )
    const path = calls.filter((call) => ['moveTo', 'lineTo', 'stroke'].includes(call.op))
    const y = (price: number) => f.price.yOf(price)
    expect(path.map((call) => [call.op, ...call.args])).toEqual([
      ['moveTo', f.time.xOf(0), y(100)],
      ['lineTo', f.time.xOf(2), y(400)],
      ['stroke'],
    ])
    // 屏幕上的直线：100 到 400 这一段画面上的中点是 200（对数轴上等比的中点），不是按价格插值的 250
    expect((y(100) + y(400)) / 2).toBeCloseTo(y(200), 6)
    expect(Math.abs((y(100) + y(400)) / 2 - y(250))).toBeGreaterThan(5)
  })

  it('点：在那根的中线、价格处再挪几个像素；K 线涂色后挂的盖前面的', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawMarks(ctx, f, [{ dots: [{ index: 1, price: 104, color: 'red', size: 8, offset: -10 }] }], extent)
    const arc = calls.find((call) => call.op === 'arc')!
    expect(arc.args.slice(0, 3)).toEqual([Math.round(f.time.xOf(1)), f.price.yOf(104) - 10, 4])
    const paint = barPaint([{ barColors: ['a', null, 'b'] }, { barColors: [null, null, 'c'] }])!
    expect([paint(0), paint(1), paint(2)]).toEqual(['a', null, 'c'])
    expect(barPaint([{ dots: [] }])).toBeUndefined()
  })

  it('框里的字放不下就缩小（照 ATAS 的 GetFittingFont），小到 6px 还放不下就不写', () => {
    const write = (spacing: number, text: string) => {
      const { ctx, calls } = recorder()
      drawMarks(
        ctx,
        frame({ seriesType: 'footprint', footprint: { rows } }, spacing),
        [{ boxes: [{ index: 1, price: 100, color: 'c', text }] }],
        extent,
      )
      return calls.find((call) => call.op === 'fillText')
    }
    // 一行 5 档（四十多 px 高），默认字号 11px：「3x1」宽 3 × 6.6 = 19.8，框宽 118 时照原样写
    let rows = 5
    expect(write(120, '3x1')!.font).toMatch(/^11px/)
    // 框宽 18 − 2 留边 = 16：缩到 floor(11 × 16 / 19.8) = 8px；「12x10」要缩到 5px，不写
    expect(write(20, '3x1')!.font).toMatch(/^8px/)
    expect(write(20, '12x10')).toBeUndefined()
    // 一档一行（不到 10px 高）：字不超过框高
    rows = 1
    expect(Number(String(write(120, '3x1')!.font).match(/^(\d+)px/)![1])).toBeLessThan(10)
  })

  it('固定像素的格（照 ATAS Spread Volumes）：从最后一根柱往左按格宽排；一档不到最小高时卖一往上、买一往下撑，挨着不重叠', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    const shape = { width: 20, gap: 2, offset: 1, minHeight: 14 }
    const slots = [
      { ...shape, slot: 0, price: 101, color: 'buy', grow: 'up' as const, value: 12_345 },
      { ...shape, slot: 0, price: 100, color: 'sell', grow: 'down' as const, value: 0.5 },
      { ...shape, slot: 2, price: 100, color: 'far', grow: 'down' as const, value: 1 },
      { ...shape, slot: 50, price: 100, color: 'gone', grow: 'down' as const, value: 1 },
    ]
    drawMarks(ctx, f, [{ slots }], extent)
    const rects = calls.filter((call) => call.op === 'fillRect')
    const last = f.time.xOf(3)
    // 一个最小价位约 10px，不到 14px：卖一那格的下沿是 100.5 那条线，往上撑 14px；买一那格从同一条线往下撑。
    const edge = Math.round(f.price.yOf(100.5))
    expect(f.price.yOf(100) - f.price.yOf(101)).toBeLessThan(14)
    expect(rects.map((rect) => [rect.fill, ...rect.args])).toEqual([
      ['buy', Math.round(last - 1), edge - 14, 20, 14],
      ['sell', Math.round(last - 1), edge, 20, 14],
      ['far', Math.round(last - 1 - 2 * 22), edge, 20, 14],
    ])
    // 字按成交量的写法缩写，写在格子正中。
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toEqual(['12.3K', '0.5', '1'])
  })

  it('贴着右边的水平线：从右边往左画定长，字在线上方右对齐；要价格轴标签的交给价格轴', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    const edges = [
      { price: 102, color: 'blue', width: 2, length: 300, text: '今天', value: 12_345, textOffset: 6, axis: true },
      { price: 98, color: 'x', width: 1, length: 1000 },
    ]
    drawMarks(ctx, f, [{ edges }], extent)
    const [line, long] = calls.filter((call) => call.op === 'fillRect')
    expect(line.args).toEqual([100, Math.round(f.price.yOf(102) - 1), 300, 2])
    expect(long.args[0]).toBe(0)
    const text = calls.find((call) => call.op === 'fillText')!
    expect([text.args[0], text.args[1], text.align]).toEqual(['今天 12.3K', 400 - 4 - 6, 'right'])
    expect(text.args[2]).toBeLessThan(line.args[1])
    expect(edgeLabels([{ edges }, { dots: [] }])).toEqual([{ price: 102, color: 'blue' }])
  })

  it('形状：标签画在高点之上、尖角朝下，字写在框里；同一根同一边第二个往外排；低点之下的往下', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    const shapes = [
      { index: 1, position: 'above' as const, shape: 'label' as const, color: 'red', text: 'BE' },
      { index: 1, position: 'above' as const, shape: 'triangle-down' as const, color: 'blue' },
      { index: 2, position: 'below' as const, shape: 'label' as const, color: 'green', text: 'D' },
    ]
    drawMarks(ctx, f, [{ shapes }], extent)
    const texts = calls.filter((call) => call.op === 'fillText')
    const high = f.price.yOf(104)
    const low = f.price.yOf(96)
    const be = texts.find((call) => call.args[0] === ('BE' as unknown as number))!
    const d = texts.find((call) => call.args[0] === ('D' as unknown as number))!
    expect(be.args[1]).toBe(f.time.xOf(1))
    expect(be.args[2]).toBeLessThan(high)
    expect(d.args[2]).toBeGreaterThan(low)
    // 三角在标签外面（更高）。
    const moves = calls.filter((call) => call.op === 'moveTo' && call.fill === 'blue')
    expect(Math.max(...moves.map((call) => call.args[1]))).toBeLessThan(be.args[2])
  })

  it('区间框：从起点那根的左沿到终点那根的右沿、价格上下边之间，先填色再描边；没有终点画到右边；看不见的不画', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    const rects = [
      { from: 1, to: 2, top: 104, bottom: 98, fill: 'zone', border: 'edge', borderWidth: 2, dashed: true },
      { from: 2, to: null, top: 100, bottom: 102, fill: 'open' },
      { from: 40, to: 50, top: 100, bottom: 102, fill: 'x' },
    ]
    drawMarks(ctx, f, [{ rects }], extent)
    const fills = calls.filter((call) => call.op === 'fillRect')
    expect(fills.map((call) => call.fill)).toEqual(['zone', 'open'])
    const left = Math.round(f.time.xOf(1) - 10)
    const top = Math.round(f.price.yOf(104))
    const height = Math.round(f.price.yOf(98)) - top
    expect(fills[0].args).toEqual([left, top, Math.round(f.time.xOf(2) + 10) - left, height])
    // 描边画在框里面（线宽 2，往里收 1），虚线按线宽放大。
    const stroke = calls.find((call) => call.op === 'strokeRect')!
    expect(stroke.stroke).toBe('edge')
    expect(stroke.args).toEqual([left + 1, top + 1, fills[0].args[2] - 2, height - 2])
    expect(calls.find((call) => call.op === 'setLineDash')!.args[0]).toEqual([4, 6])
    // 上下边给反了也一样；没有终点到图的右边。
    expect(fills[1].args[1]).toBe(Math.round(f.price.yOf(102)))
    expect(fills[1].args[0] + fills[1].args[2]).toBe(400)
  })

  it('区间框里的字按对齐方式写，竖直居中；放不下就缩小，小到 6px 还放不下就不写', () => {
    const write = (rect: { from: number; to: number; text: string; textAlign?: 'left' | 'center' | 'right' }) => {
      const { ctx, calls } = recorder()
      const f = frame()
      drawMarks(ctx, f, [{ rects: [{ top: 104, bottom: 96, fill: 'c', textColor: 'ink', ...rect }] }], extent)
      return { f, text: calls.find((call) => call.op === 'fillText') }
    }
    // 第 0 到第 3 根：框宽 80，留边各 4px；「亚盘」宽 2 × 6.6 = 13.2，照原样写
    const { f, text } = write({ from: 0, to: 3, text: '亚盘', textAlign: 'left' })
    const left = Math.round(f.time.xOf(0) - 10)
    expect([text!.args[1], text!.align, text!.fill]).toEqual([left + 4, 'left', 'ink'])
    expect(text!.font).toMatch(/^11px/)
    expect(text!.args[2]).toBe((Math.round(f.price.yOf(104)) + Math.round(f.price.yOf(96))) / 2)
    expect(write({ from: 0, to: 3, text: '亚盘', textAlign: 'right' }).text!.args[1]).toBe(
      Math.round(f.time.xOf(3) + 10) - 4,
    )
    // 一根宽 20 − 8 留边 = 12：「供给区间」宽 26.4 缩到 5px，不写
    expect(write({ from: 1, to: 1, text: '供给区间' }).text).toBeUndefined()
  })

  it('线段：两根的中线、各自价格处之间的直线，点的先后不论；向右延伸到图的右边；看不见的不画', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    const segments = [
      { from: { index: 1, price: 98 }, to: { index: 2, price: 102 }, color: 'up', width: 2, dashed: true },
      {
        from: { index: 2, price: 100 },
        to: { index: 1, price: 99 },
        color: 'right',
        width: 1,
        extend: 'right' as const,
      },
      { from: { index: 40, price: 98 }, to: { index: 50, price: 102 }, color: 'x', width: 1 },
    ]
    drawMarks(ctx, f, [{ segments }], extent)
    const strokes = calls.filter((call) => call.op === 'stroke')
    expect(strokes.map((call) => call.stroke)).toEqual(['up', 'right'])
    const moves = calls.filter((call) => call.op === 'moveTo').map((call) => call.args)
    const lines = calls.filter((call) => call.op === 'lineTo').map((call) => call.args)
    expect([moves[0], lines[0]]).toEqual([
      [f.time.xOf(1), f.price.yOf(98)],
      [f.time.xOf(2), f.price.yOf(102)],
    ])
    expect(calls.find((call) => call.op === 'setLineDash')!.args[0]).toEqual([4, 6])
    // 延伸：从右边那个点（第 2 根、100）顺着斜率画到 x = 400。
    const x1 = f.time.xOf(1)
    const x2 = f.time.xOf(2)
    const slope = (f.price.yOf(100) - f.price.yOf(99)) / (x2 - x1)
    expect(moves[1]).toEqual([x1, f.price.yOf(99)])
    expect(lines[1][0]).toBe(400)
    expect(lines[1][1]).toBeCloseTo(f.price.yOf(100) + slope * (400 - x2))
  })
})
