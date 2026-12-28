// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { openPlot } from './plot'
import { isSolidRow } from './plot-dots'
import { plotConfig } from './plot-theme'
import { tooltipRows } from './plot-tooltip'

const tokensCss = readFileSync(createRequire(import.meta.url).resolve('@katana-ui/tokens/tokens.css'), 'utf8')

type Mark = { marktype: string; items: (Record<string, unknown> & { items?: Mark[] })[] }

/** 场景图里某种标记的所有元素（group 一层层往里找）。 */
function marks(node: Mark, type: string, out: Record<string, unknown>[] = []) {
  if (node.marktype === type) out.push(...node.items)
  else if (node.marktype === 'group')
    for (const item of node.items) for (const child of item.items ?? []) marks(child, type, out)
  return out
}

const sceneRoot = (plot: { view: { scenegraph: () => unknown } }) => (plot.view.scenegraph() as { root: Mark }).root

const config = plotConfig(() => '#123456', 'sans-serif')
const open = (spec: Record<string, unknown>) => openPlot({ spec, config, renderer: 'none', width: 400 })

const rows = [
  { symbol: 'A', change: -0.02, quoteVolume: 100 },
  { symbol: 'B', change: 0.01, quoteVolume: 400 },
  { symbol: 'C', change: 0.03, quoteVolume: 900 },
  { symbol: 'D', change: 0.05, quoteVolume: 250 },
]
const scatter = {
  data: { name: 'rows' },
  mark: 'point',
  encoding: { x: { field: 'change', type: 'quantitative' }, y: { field: 'quoteVolume', type: 'quantitative' } },
}

describe('Plot 的数据流（renderer none，看场景图）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('散点：一行一个点，位置按编码走（x 随涨跌增大、y 值大的更靠上）', async () => {
    const plot = open(scatter)
    await plot.setData({ rows })
    const points = marks(sceneRoot(plot), 'symbol')
    expect(points).toHaveLength(4)
    const x = points.map((p) => p.x as number)
    expect(x).toEqual([...x].sort((a, b) => a - b))
    const y = points.map((p) => p.y as number)
    expect(y[2]).toBeLessThan(Math.min(y[0], y[1], y[3]))
    plot.finalize()
  })

  it('换数据：旧的点去掉、新的点画出来', async () => {
    const plot = open(scatter)
    await plot.setData({ rows })
    await plot.setData({ rows: rows.slice(0, 2) })
    expect(marks(sceneRoot(plot), 'symbol')).toHaveLength(2)
  })

  it('直方图：bin + count 出柱，params 改了阈值柱的总数跟着变', async () => {
    const plot = open({
      data: { name: 'rows' },
      params: [{ name: 'cut', value: -1 }],
      transform: [{ filter: 'datum.change > cut' }],
      mark: 'bar',
      encoding: { x: { field: 'change', bin: { maxbins: 4 }, type: 'quantitative' }, y: { aggregate: 'count' } },
    })
    await plot.setData({ rows })
    const count = () =>
      marks(sceneRoot(plot), 'rect').reduce((sum, bar) => sum + ((bar.datum as { __count?: number })?.__count ?? 0), 0)
    expect(count()).toBe(4)
    await plot.setParams({ cut: 0 })
    expect(count()).toBe(3)
  })

  it('Plot 的 data 多给了规格没用的名字：跳过，不报错', async () => {
    const plot = open(scatter)
    await expect(plot.setData({ rows, extra: [{ a: 1 }] })).resolves.toBeUndefined()
  })

  it('不用 eval：全局 Function 换成会抛错的，图和表达式照样跑通', async () => {
    vi.stubGlobal('Function', function () {
      throw new Error('不许用 Function 构造器')
    })
    const plot = open({ ...scatter, transform: [{ calculate: 'datum.change * 100', as: 'pct' }] })
    await plot.setData({ rows })
    expect(marks(sceneRoot(plot), 'symbol')).toHaveLength(4)
  })

  it('宽度没写数字时跟容器；写了数字的不动', () => {
    expect(open(scatter).fluid).toBe(true)
    expect(open({ ...scatter, width: 300 }).fluid).toBe(false)
  })
})

describe('Plot 的主题（取自 tokens.css 的两套主题）', () => {
  const css = tokensCss
  /** 一套主题的变量：默认主题 Graphite 是 :root，console 在 :root[data-theme='console'] 里覆盖（KatanaUI#58）；var(--x) 引用跟着解析。 */
  function theme(name: 'console' | 'graphite') {
    const vars = new Map<string, string>()
    const blocks = [...css.matchAll(/:root(\[data-theme='console'\])?\s*\{([^}]*)\}/g)]
    for (const [, override, body] of blocks)
      if (!override || name === 'console')
        for (const [, key, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars.set(key, value.trim())
    const read = (key: string): string => {
      const value = vars.get(key) ?? ''
      const ref = /^var\((--[\w-]+)\)$/.exec(value)
      return ref ? read(ref[1]) : value
    }
    return read
  }

  it('前景、背景、网格、强调色四样都来自 token，两套主题的值不同', () => {
    const a = plotConfig(theme('console'), 'sans-serif') as Record<string, Record<string, unknown>>
    const b = plotConfig(theme('graphite'), 'sans-serif') as Record<string, Record<string, unknown>>
    expect(a.background).toBe(theme('console')('--bg-300'))
    expect(a.axis.labelColor).toBe(theme('console')('--ink-300'))
    expect(a.axisY.gridColor).toBe(theme('console')('--chart-grid'))
    expect(a.mark.color).toBe(theme('console')('--signal-orange'))
    for (const pick of [
      (c: typeof a) => c.background,
      (c: typeof a) => c.axisY.gridColor,
      (c: typeof a) => (c.range as unknown as { tone: string[] }).tone[0],
      (c: typeof a) => c.mark.color,
    ])
      expect(pick(a)).not.toEqual(pick(b))
    for (const value of [a.background, a.axis.labelColor, a.axisY.gridColor, a.mark.color]) expect(value).toMatch(/^#/)
  })
})

describe('Plot 的中性分类色（#2654）', () => {
  it('range.neutral 只有蓝、紫、青三档系列色，不是涨跌色、强调橙或系列里的绿', () => {
    const tokens: Record<string, string> = {
      '--series-1': '#e85a12',
      '--series-2': '#3c86d8',
      '--series-3': '#3fa652',
      '--series-4': '#9a6fe0',
      '--series-6': '#1fa3bb',
      '--pnl-up': '#e5484d',
      '--pnl-down': '#30a46c',
      '--div-pos': '#e5484d',
      '--div-neg': '#30a46c',
      '--signal-orange': '#ff6600',
    }
    const config = plotConfig((name) => tokens[name] ?? '#123456', 'sans-serif')
    const neutral = (config.range as { neutral: string[] }).neutral
    expect(neutral).toEqual(['#3c86d8', '#9a6fe0', '#1fa3bb'])
    for (const name of ['--pnl-up', '--pnl-down', '--signal-orange', '--series-1', '--series-3'])
      expect(neutral).not.toContain(tokens[name])
  })
})

describe('Plot 的语义色与悬停提示（#1029）', () => {
  const tokens: Record<string, string> = {
    '--div-pos': '#00aa00',
    '--div-neg': '#aa0000',
    '--signal-orange': '#ff6600',
  }
  const semantic = plotConfig((name) => tokens[name] ?? '#123456', 'sans-serif')
  const side = (field: string) => ({
    field,
    type: 'nominal',
    scale: { domain: ['up', 'down'], range: 'tone' },
    legend: null,
  })

  it('config.range.tone 是 [涨, 跌, 强调, 弱化]；规格写 domain 加 range: "tone" 就按字段取涨跌色', async () => {
    expect((semantic.range as { tone: string[] }).tone.slice(0, 3)).toEqual(['#00aa00', '#aa0000', '#ff6600'])
    const plot = openPlot({
      spec: {
        data: { name: 'rows' },
        transform: [{ calculate: "datum.change >= 0 ? 'up' : 'down'", as: 'side' }],
        mark: 'point',
        encoding: {
          x: { field: 'change', type: 'quantitative' },
          y: { field: 'quoteVolume', type: 'quantitative' },
          color: side('side'),
        },
      },
      config: semantic,
      renderer: 'none',
      width: 400,
    })
    await plot.setData({ rows })
    const fills = marks(sceneRoot(plot), 'symbol').map((point) => point.fill)
    expect(fills).toEqual(['#aa0000', '#00aa00', '#00aa00', '#00aa00'])
  })

  it('只留水平网格；点不透明（Vega-Lite 给散点的默认 0.7 去掉，颜色是 token 的原色）', () => {
    const c = semantic as Record<string, Record<string, unknown>>
    expect(c.axis.grid).toBe(false)
    expect(c.axisY.grid).toBe(true)
    expect(c.point.opacity).toBe(1)
  })

  it('tooltip 编码：每个点带上一行里写好格式的字段', async () => {
    const plot = open({
      ...scatter,
      encoding: {
        ...scatter.encoding,
        tooltip: [
          { field: 'symbol', type: 'nominal', title: '品种' },
          { field: 'change', type: 'quantitative', title: '涨跌', format: '+.2%' },
        ],
      },
    })
    await plot.setData({ rows })
    const first = marks(sceneRoot(plot), 'symbol')[0]
    expect(first.tooltip).toEqual({ 品种: 'A', 涨跌: '−2.00%' })
    expect(tooltipRows(first.tooltip)).toEqual([
      ['品种', 'A'],
      ['涨跌', '−2.00%'],
    ])
  })

  it('提示里的行：没格式化的数按有效数字写，空值写「—」，不出现 [object Object]', () => {
    expect(tooltipRows({ a: 1234.56789012, b: null, c: 'x', d: { k: 1 } })).toEqual([
      ['a', '1,234.57'],
      ['b', '—'],
      ['c', 'x'],
      ['d', '{"k":1}'],
    ])
    expect(tooltipRows(null)).toEqual([])
  })
})

describe('Plot 的柱与面（#1034）：低饱和、点阵、间隙与圆角', () => {
  const tokens: Record<string, string> = {
    '--div-pos': '#00ff00',
    '--div-neg': '#ff0000',
    '--div-pos-200': '#2a7a2a',
    '--div-neg-200': '#7a2a2a',
    '--seq-300': '#884400',
    '--signal-orange': '#ff6600',
  }
  const themed = plotConfig((name) => tokens[name] ?? '#123456', 'sans-serif', 'monospace')
  const dots = (phase: number) => ({
    dotUp: `dot-up@${phase}`,
    dotDown: `dot-down@${phase}`,
    dotNeutral: `dot-neutral@${phase}`,
  })
  const bars = (extra: Record<string, unknown> = {}) => ({
    data: { name: 'rows' },
    layer: [
      {
        transform: [{ filter: 'datum.change > 0' }],
        mark: { type: 'bar', fill: { expr: 'dotUp' } },
        encoding: {
          x: { field: 'change', bin: { maxbins: 4 }, type: 'quantitative' },
          y: { aggregate: 'count', type: 'quantitative' },
        },
      },
      {
        transform: [{ filter: 'datum.change <= 0' }],
        mark: { type: 'bar', fill: { expr: 'dotDown' } },
        encoding: {
          x: { field: 'change', bin: { maxbins: 4 }, type: 'quantitative' },
          y: { aggregate: 'count', type: 'quantitative' },
        },
      },
    ],
    ...extra,
  })
  const openBars = (spec: Record<string, unknown>) =>
    openPlot({ spec, config: themed, renderer: 'none', width: 400, dots })

  it('柱的填充是点阵纹理，不是全饱和的涨跌色（涨跌色全饱和值不出现在任何柱上）', async () => {
    const plot = openBars(bars())
    await plot.setData({ rows })
    const fills = marks(sceneRoot(plot), 'rect').map((bar) => String(bar.fill))
    expect(fills.length).toBeGreaterThan(1)
    for (const fill of fills) expect(fill).toMatch(/^dot-(up|down)@\d$/)
    expect(fills).not.toContain('#00ff00')
    expect(fills).not.toContain('#ff0000')
  })

  it('纹理的相位按图高算：换了高度，工厂拿到新的相位', async () => {
    const plot = openBars(bars({ height: 200 }))
    await plot.setData({ rows })
    expect(String(marks(sceneRoot(plot), 'rect')[0].fill)).toMatch(/@\d$/)
    const phases = new Set(marks(sceneRoot(plot), 'rect').map((bar) => String(bar.fill).split('@')[1]))
    expect(phases.size).toBe(1)
  })

  it('柱顶端 2px 圆角、相邻柱间 2px 间隙', async () => {
    const plot = openBars(bars())
    await plot.setData({ rows })
    const rects = marks(sceneRoot(plot), 'rect').sort((a, b) => (a.x as number) - (b.x as number))
    expect(rects.length).toBeGreaterThan(1)
    for (const bar of rects) {
      expect(bar.cornerRadiusTopLeft).toBe(2)
      expect(bar.cornerRadiusTopRight).toBe(2)
    }
    const gaps = rects
      .slice(1)
      .map((bar, i) => (bar.x as number) - ((rects[i].x as number) + (rects[i].width as number)))
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(2 - 1e-6)
  })

  it('config 里柱与面默认填点阵；soft 色是涨跌的 200 档；点 ≥ 8px；线 2px；参照线 1px 虚线', () => {
    const c = themed as Record<string, Record<string, unknown>>
    expect(c.bar.fill).toEqual({ expr: 'dotNeutral' })
    expect(c.area.fill).toEqual({ expr: 'dotNeutral' })
    expect((c.range as unknown as { soft: string[] }).soft.slice(0, 2)).toEqual(['#2a7a2a', '#7a2a2a'])
    expect(Math.sqrt(c.point.size as number)).toBeGreaterThanOrEqual(8)
    expect(c.line.strokeWidth).toBe(2)
    expect(c.rule.strokeWidth).toBe(1)
    expect(c.rule.strokeDash).toBeTruthy()
    expect(c.axis.labelFont).toBe('monospace')
  })

  it('点阵的行：从基线往上 4 实 2 空', () => {
    const rowsOf = (phase: number) => Array.from({ length: 12 }, (_, row) => (isSolidRow(row, phase) ? 1 : 0))
    // 高度是 6 的倍数：基线在第 12 行之下，第 11 到 8 行实，7、6 空，5 到 2 行实，1、0 空
    expect(rowsOf(0)).toEqual([0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1])
    // 高度 % 6 = 3：基线在第 3 行之上，柱底仍是整段的 4 行实（跨在 tile 边上）
    expect(rowsOf(3)).toEqual([1, 1, 1, 0, 0, 1, 1, 1, 1, 0, 0, 1])
  })
})
