// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { openPlot } from './plot'
import { plotConfig } from './plot-theme'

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
  const css = readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8')
  /** 一套主题的变量：默认主题是 :root，graphite 在 :root[data-theme='graphite'] 里覆盖；var(--x) 引用跟着解析。 */
  function theme(name: 'console' | 'graphite') {
    const vars = new Map<string, string>()
    const blocks = [...css.matchAll(/:root(\[data-theme='graphite'\])?\s*\{([^}]*)\}/g)]
    for (const [, graphite, body] of blocks)
      if (!graphite || name === 'graphite')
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
    expect(a.axis.gridColor).toBe(theme('console')('--chart-grid'))
    expect(a.mark.color).toBe(theme('console')('--signal-orange'))
    for (const pick of [
      (c: typeof a) => c.background,
      (c: typeof a) => c.axis.gridColor,
      (c: typeof a) => c.mark.color,
    ])
      expect(pick(a)).not.toEqual(pick(b))
    for (const value of [a.background, a.axis.labelColor, a.axis.gridColor, a.mark.color]) expect(value).toMatch(/^#/)
  })
})
