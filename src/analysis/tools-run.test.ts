// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { createSimFeed, SIM_INSTRUMENTS, subscribeSimQuotes, type SimClock } from '@katanaview/market/sim'
import { MessageProcessor } from '@a2ui/web_core/processing'
import { DataContext } from '@a2ui/web_core/v0_9'
import { describe, expect, it } from 'vite-plus/test'
import type { DataSource } from '../connections/sources'
import type { AnalysisEnv } from './functions'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { mergeParams } from './AnalysisSurface'
import { rowsOf, type Row } from './tables'
import { BUILT_IN_TOOLS } from './tools'
import { openPlot } from './vega/plot'
import { plotConfig } from './vega/plot-theme'

// 三个示例工具（#1026）跑真实的函数链：模拟行情（固定时钟）→ 函数 → 变换 → 图的数据流。
// 渲染的部分（canvas 像素）在浏览器里验；这里验到场景图里的标记。

const NOW = Date.UTC(2026, 9, 8, 3, 0, 15)
const clock: SimClock = { now: () => NOW, every: () => () => {} }
const feed = createSimFeed(clock)
const source = {
  id: 'sim',
  venues: ['sim'],
  name: '模拟行情',
  scope: '测试',
  note: '',
  state: 'ready',
  replay: false,
  firstTime: 0,
  feed: () => feed,
  now: clock.now,
  directory: async () => ({ instruments: [], quotes: new Map() }),
  subscribeQuotes: (refs, onQuotes) => subscribeSimQuotes(refs, onQuotes, clock),
} satisfies DataSource
const env: AnalysisEnv = {
  source: (symbol) => (symbol.endsWith('@sim') ? source : null),
  link: () => {},
  dataset: () => null,
}
const SYMBOLS = SIM_INSTRUMENTS.slice(0, 4).map((item) => item.ref)

function open(id: string, host: Record<string, unknown>) {
  const tool = BUILT_IN_TOOLS.find((item) => item.id === id)!
  const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
    version: 'v1.0',
  })
  processor.processMessages([
    {
      version: 'v1.0',
      createSurface: {
        surfaceId: id,
        catalogId: CATALOG_ID,
        components: tool.definition.components,
        dataModel: { ...tool.definition.dataModel, ...host },
      },
    },
  ])
  const surface = processor.model.surfacesMap.get(id)!
  const component = (name: string) => tool.definition.components.find((item) => item.id === name)!
  return { surface, context: new DataContext(surface, '/'), component }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
/** 等值到（vega 按需加载，第一次要等一会儿）。 */
async function resolve<T>(context: DataContext, value: unknown, wait = 8000): Promise<T> {
  const subscription = context.subscribeDynamicValue<T>(value, () => {})
  for (let waited = 0; subscription.value === undefined && waited < wait; waited += 20) await settle()
  const out = subscription.value as T
  subscription.unsubscribe()
  return out
}

type Mark = { marktype: string; items: (Record<string, unknown> & { items?: Mark[] })[] }
function marks(node: Mark, type: string, out: Record<string, unknown>[] = []) {
  if (node.marktype === type) out.push(...node.items)
  else if (node.marktype === 'group')
    for (const item of node.items) for (const child of item.items ?? []) marks(child, type, out)
  return out
}
const config = plotConfig(() => '#123456', 'sans-serif')
async function draw(spec: Record<string, unknown>, tables: Record<string, readonly Row[]>) {
  const plot = openPlot({ spec, config, renderer: 'none', width: 480 })
  await plot.setData(tables)
  return (type: string) => marks((plot.view.scenegraph() as unknown as { root: Mark }).root, type)
}

describe('示例工具：自选散点', () => {
  it('stats 的行进 Plot：一个品种一个点', async () => {
    const { context, component } = open('watchlist-scatter', { watchlist: SYMBOLS, interval: 'H1', count: 60 })
    const plot = component('plot') as unknown as { spec: Record<string, unknown>; data: Record<string, unknown> }
    const rows = rowsOf(await resolve(context, plot.data.rows)) as Row[]
    expect(rows.map((row) => row.symbol)).toEqual(SYMBOLS)
    const points = (await draw(plot.spec, { rows }))('symbol')
    expect(points).toHaveLength(SYMBOLS.length)
  })
})

describe('示例工具：收益分布直方图', () => {
  it('closes → transform（算收益、分箱）→ Plot；切周期后用新周期的数重算', async () => {
    const { surface, context, component } = open('return-histogram', { symbol: SIM_INSTRUMENTS[0].ref, count: 61 })
    const plot = component('plot') as unknown as { spec: Record<string, unknown>; data: Record<string, unknown> }
    const h1 = rowsOf(await resolve(context, plot.data.rets)) as Row[]
    expect(h1).toHaveLength(60)
    expect(h1.every((row) => typeof row.ret === 'number' && 'bin' in row && 'bin_end' in row)).toBe(true)
    const bars = await draw(plot.spec, { rets: h1 })
    const total = bars('rect').reduce((sum, bar) => sum + ((bar.datum as { __count?: number }).__count ?? 0), 0)
    expect(total).toBe(60)

    surface.dataModel.set('/params/interval', 'D')
    const daily = rowsOf(await resolve(context, plot.data.rets)) as Row[]
    expect(daily).toHaveLength(60)
    expect(daily.map((row) => row.ret)).not.toEqual(h1.map((row) => row.ret))
  })
})

describe('示例工具：仓位计算器', () => {
  it('四个输入 → transform → field → 读数；改输入后读数跟着变', async () => {
    const { surface, context, component } = open('position-calculator', {})
    const read = (id: string) => resolve<number>(context, component(id).value, 3000)
    // 权益 10000、风险 1%、入场 100、止损 95：风险 100，每份亏 5，20 份，名义 2000
    expect(await read('size')).toBeCloseTo(20, 9)
    expect(await read('riskAmount')).toBeCloseTo(100, 9)
    expect(await read('notional')).toBeCloseTo(2000, 9)
    surface.dataModel.set('/params/stop', 90)
    expect(await read('size')).toBeCloseTo(10, 9)
    surface.dataModel.set('/params/equity', 20000)
    expect(await read('size')).toBeCloseTo(20, 9)
  })

  it('入场价等于止损价：算不出，读数是空的（不是 0、不是无穷）', async () => {
    const { context, component } = open('position-calculator', {})
    const surface = context.surface
    surface.dataModel.set('/params/stop', 100)
    expect(await resolve<number>(context, component('size').value, 500)).toBeUndefined()
  })
})

describe('存下来的输入值', () => {
  it('盖在默认值上；定义里没有的名字、类型不同的丢掉', () => {
    expect(mergeParams({ a: 1, b: 'H1' }, { a: 5, b: 3, c: 9 })).toEqual({ a: 5, b: 'H1' })
    expect(mergeParams(undefined, { a: 1 })).toEqual({})
  })
})
