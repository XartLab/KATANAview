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
import { formatValue } from './format'
import { headlineSegments, type HeadlineSegment } from './headline'

// 三个示例工具（#1026，#1029 重做）跑真实的函数链：模拟行情（固定时钟）→ 函数 → 变换 → 图的数据流，再到结论句。
// 渲染的部分（canvas 像素、悬停提示）在浏览器里验；这里验到场景图里的标记与结论句里的数。

const NOW = Date.UTC(2026, 9, 8, 3, 0, 15)
const clock: SimClock = { now: () => NOW, every: () => () => {} }
const feed = createSimFeed(clock)
const source = {
  id: 'sim',
  venues: ['SIM'],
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
  source: (symbol) => (symbol.endsWith('.SIM') ? source : null),
  link: () => {},
  dataset: () => null,
}
const SYMBOLS = SIM_INSTRUMENTS.slice(0, 4).map((item) => item.ref)

function open(id: string, host: Record<string, unknown>) {
  const tool = BUILT_IN_TOOLS.find((item) => item.id === id)!
  const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
    version: '1.0',
  })
  processor.processMessages([
    {
      version: '1.0',
      createSurface: {
        surfaceId: id,
        catalogId: CATALOG_ID,
        components: tool.definition.components,
        // 复制一份：A2UI 会就地改数据模型，改到内置工具的默认值上，后面的用例就读到上一个用例改过的值。
        dataModel: structuredClone({ ...tool.definition.dataModel, ...host }),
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

type Mark = { marktype: string; role?: string; items: (Record<string, unknown> & { items?: Mark[] })[] }
function marks(node: Mark, type: string, out: Record<string, unknown>[] = []) {
  if (node.marktype === type && node.role === 'mark') out.push(...node.items)
  else if (node.marktype === 'group')
    for (const item of node.items) for (const child of item.items ?? []) marks(child, type, out)
  return out
}
const COLORS: Record<string, string> = {
  '--div-pos': '#00aa00',
  '--div-neg': '#aa0000',
  '--div-pos-200': '#2a7a2a',
  '--div-neg-200': '#7a2a2a',
  '--signal-orange': '#ff6600',
  '--ink-300': '#888888',
}
const config = plotConfig((name) => COLORS[name] ?? '#123456', 'sans-serif')
/** 点阵纹理在无头渲染器里没有 CanvasPattern：用写着名字的字符串代替，场景图里 fill 就是它。 */
const dotSentinels = (phase: number) => ({
  dotUp: `dot-up@${phase}`,
  dotDown: `dot-down@${phase}`,
  dotNeutral: `dot-neutral@${phase}`,
})
/** 光晕用的大一圈淡色点（opacity 0.2），不算数据点。 */
const notGlow = (items: Record<string, unknown>[]) => items.filter((item) => item.opacity !== 0.2)
async function draw(spec: Record<string, unknown>, tables: Record<string, readonly Row[]>) {
  const plot = openPlot({ spec, config, renderer: 'none', width: 480, dots: dotSentinels })
  await plot.setData(tables)
  return (type: string) => marks((plot.view.scenegraph() as unknown as { root: Mark }).root, type)
}

/** 结论句的各段：等所有的值都到（不再是「—」）再返回；等不到就返回当时的样子。 */
async function sentence(context: DataContext, parts: unknown, wait = 8000): Promise<HeadlineSegment[]> {
  const subscription = context.subscribeDynamicValue<unknown[]>(parts, () => {})
  let segments = headlineSegments(subscription.value)
  for (
    let waited = 0;
    waited < wait && segments.some((segment) => segment.value && segment.text === '—');
    waited += 20
  ) {
    await settle()
    segments = headlineSegments(subscription.value)
  }
  subscription.unsubscribe()
  return segments
}
const said = (segments: readonly HeadlineSegment[]) => segments.map((segment) => segment.text).join('')
const texts = (items: Record<string, unknown>[]) => items.map((item) => item.text)

type Spec = { spec: Record<string, unknown>; data: Record<string, unknown>; parts?: unknown[] }

describe('示例工具：强弱象限', () => {
  const watch = { watchlist: SYMBOLS, interval: 'H1', count: 60, symbol: SYMBOLS[1] }

  it('结论句：领涨的品种与涨幅、波动最大的品种与波动，都是算出来的，不是「—」', async () => {
    const { context, component } = open('watchlist-scatter', watch)
    const plot = component('plot') as unknown as Spec
    const rows = rowsOf(await resolve(context, plot.data.rows)) as Row[]
    expect(rows).toHaveLength(SYMBOLS.length)
    const byChange = [...rows].sort((a, b) => (b.change as number) - (a.change as number))
    const byVolatility = [...rows].sort((a, b) => (b.volatility as number) - (a.volatility as number))
    const segments = await sentence(context, component('headline').parts)
    expect(
      segments.filter((segment) => segment.value).every((segment) => segment.text !== '—' && !segment.unavailable),
    ).toBe(true)
    const short = (row: Row) => String(row.symbol).slice(0, String(row.symbol).lastIndexOf('.')).replace('-PERP', '.P')
    expect(segments.map((segment) => segment.text)).toEqual([
      short(byChange[0]),
      ' 领涨 ',
      expect.stringMatching(/^[+−]\d+\.\d{2}%$/),
      '，',
      // 领涨的和波动最大的是同一个品种时不重复写名字
      short(byVolatility[0]) === short(byChange[0]) ? '波动也最大' : `${short(byVolatility[0])} 波动最大`,
      ' ',
      expect.stringMatching(/^\d+\.\d{2}%$/),
    ])
    // 涨幅按正负着色（领涨的可能是负的，也按负的上色）
    expect(segments[2].tone).toBe((byChange[0].change as number) >= 0 ? 'up' : 'down')
  })

  it('排名：涨幅第一与波动第一各有一行，名字去掉了数据源后缀，联动组的品种被标成焦点', async () => {
    const { context, component } = open('watchlist-scatter', watch)
    const rows = rowsOf(await resolve(context, (component('plot') as unknown as Spec).data.rows)) as Row[]
    expect(rows.filter((row) => row.gainRank === 1)).toHaveLength(1)
    expect(rows.filter((row) => row.volRank === 1)).toHaveLength(1)
    expect(rows.map((row) => row.name)).toEqual(
      SYMBOLS.map((ref) => ref.slice(0, ref.lastIndexOf('.')).replace('-PERP', '.P')),
    )
    expect(rows.map((row) => row.focused)).toEqual(SYMBOLS.map((ref) => (ref === SYMBOLS[1] ? 1 : 0)))
    expect(rows.map((row) => row.ring)).toEqual(
      rows.map((row) => (row.focused === 1 ? 'accent' : (row.side as string))),
    )
  })

  it('图：每个品种一个点按涨跌上色、焦点的更大；零线、中位数线、四个象限名、每个点旁边写名字', async () => {
    const { context, component } = open('watchlist-scatter', watch)
    const plot = component('plot') as unknown as Spec
    const rows = rowsOf(await resolve(context, plot.data.rows)) as Row[]
    const scene = await draw(plot.spec, { rows })
    const points = notGlow(scene('symbol'))
    expect(points).toHaveLength(SYMBOLS.length)
    // 点是 9px 以上；联动组当前的品种有一圈强调色的光晕
    for (const point of points) expect(Math.sqrt(point.size as number)).toBeGreaterThanOrEqual(9)
    const glow = scene('symbol').filter((item) => item.opacity === 0.2)
    expect(glow).toHaveLength(1)
    expect(glow[0].fill).toBe(COLORS['--signal-orange'])
    const sizes = points.map((point) => point.size as number)
    expect(sizes.filter((size) => size > 100)).toHaveLength(1)
    expect(points.map((point) => point.fill)).toEqual(
      rows.map((row) => (row.side === 'up' ? COLORS['--div-pos'] : COLORS['--div-neg'])),
    )
    // 焦点描强调色边，其余不描
    expect(points.map((point) => point.strokeWidth)).toEqual(rows.map((row) => (row.focused === 1 ? 2.5 : 0)))
    expect(points.find((point) => (point.strokeWidth as number) > 0)?.stroke).toBe(COLORS['--signal-orange'])
    const labels = texts(scene('text'))
    for (const row of rows) expect(labels).toContain(row.name)
    expect(labels).toEqual(expect.arrayContaining(['强势高波动', '强势低波动', '弱势高波动', '弱势低波动']))
    expect(labels.find((text) => String(text).startsWith('波动中位数 '))).toMatch(/^波动中位数 \d+(\.\d+)?%$/)
    expect(scene('rule')).toHaveLength(2)
  })

  it('悬停提示：每个点带上品种和写好格式的四项数', async () => {
    const { context, component } = open('watchlist-scatter', watch)
    const plot = component('plot') as unknown as Spec
    const rows = rowsOf(await resolve(context, plot.data.rows)) as Row[]
    const first = notGlow((await draw(plot.spec, { rows }))('symbol'))[0].tooltip as Record<string, string>
    expect(Object.keys(first)).toEqual(['品种', '最新价', '区间涨跌', '每根波动', '最大回撤'])
    expect(first['品种']).toBe(SYMBOLS[0])
    expect(first['区间涨跌']).toMatch(/^[+−]\d+\.\d{2}%$/)
  })
})

describe('示例工具：收益分布：当前在哪', () => {
  const host = { symbol: SIM_INSTRUMENTS[0].ref, count: 61 }

  it('每根收益一行，带均值、σ、上涨占比、根数、最近收盘一根的百分位；行的顺序不变，最后一行是最近收盘一根（没收盘的那根已去掉）', async () => {
    const { context, component } = open('return-histogram', host)
    const rows = rowsOf(await resolve(context, (component('plot') as unknown as Spec).data.rets)) as Row[]
    expect(rows).toHaveLength(59)
    expect(rows.map((row) => row.i)).toEqual(Array.from({ length: 59 }, (_, i) => i + 1))
    expect(rows.map((row) => row.isLatest)).toEqual([...Array(58).fill(0), 1])
    const rets = rows.map((row) => row.ret as number)
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length
    const sd = Math.sqrt(rets.reduce((sum, ret) => sum + (ret - mean) ** 2, 0) / (rets.length - 1))
    const last = rows[58]
    expect(last.n).toBe(59)
    expect(last.mean as number).toBeCloseTo(mean, 12)
    expect(last.sd as number).toBeCloseTo(sd, 12)
    expect(last.lo as number).toBeCloseTo(mean - sd, 12)
    expect(last.hi as number).toBeCloseTo(mean + sd, 12)
    expect(last.upShare as number).toBeCloseTo(rets.filter((ret) => ret > 0).length / 59, 12)
    // 百分位：比最近收盘一根小的收益占其余的多少
    expect(last.pctile).toBe(Math.round((rets.filter((ret) => ret < rets[58]).length / 58) * 100))
  })

  it('结论句：最近收盘一根的收益、根数、百分位，与表里一致', async () => {
    const { context, component } = open('return-histogram', host)
    const rows = rowsOf(await resolve(context, (component('plot') as unknown as Spec).data.rets)) as Row[]
    const segments = await sentence(context, component('headline').parts)
    expect(segments.filter((segment) => segment.value).every((segment) => segment.text !== '—')).toBe(true)
    expect(segments.map((segment) => segment.text)).toEqual([
      '最近收盘一根 ',
      expect.stringMatching(/^[+−]\d+\.\d{2}%$/),
      '，高于近 ',
      '59',
      ' 根里的 ',
      String(rows[58].pctile),
      '%',
    ])
    expect(segments[1].tone).toBe((rows[58].ret as number) >= 0 ? 'up' : 'down')
  })

  it('最后一根还没收盘：结论取的是倒数第二根的收益，没收盘的那根不进分布', async () => {
    const { context, component } = open('return-histogram', host)
    const closes = await resolve<number[]>(context, {
      '@call': 'closes',
      args: { symbol: host.symbol, interval: 'H1', count: 61 },
    })
    const closed = closes[59] / closes[58] - 1
    const forming = closes[60] / closes[59] - 1
    expect(closed).not.toBe(forming)
    const rows = rowsOf(await resolve(context, (component('plot') as unknown as Spec).data.rets)) as Row[]
    expect(rows.at(-1)?.ret as number).toBeCloseTo(closed, 12)
    expect(rows.map((row) => row.ret)).not.toContain(forming)
    const segments = await sentence(context, component('headline').parts)
    expect(segments[1].text).toBe(formatValue(closed, 'percent').text)
  })

  it('图：柱子按正负分两色、总数是 59；0 线、两条 ±1σ 虚线和最近收盘一根的线（最后画，在最上层）', async () => {
    const { context, component } = open('return-histogram', host)
    const plot = component('plot') as unknown as Spec
    const rows = rowsOf(await resolve(context, plot.data.rets)) as Row[]
    const scene = await draw(plot.spec, { rets: rows })
    const bars = scene('rect')
    expect(bars.reduce((sum, bar) => sum + ((bar.datum as { __count?: number }).__count ?? 0), 0)).toBe(59)
    // 大面积不用全饱和：柱是点阵纹理（涨一种、跌一种），全饱和的涨跌色只给最近收盘那一根所在的柱
    const full = bars.filter((bar) => [COLORS['--div-pos'], COLORS['--div-neg']].includes(String(bar.fill)))
    expect(full).toHaveLength(1)
    const latest = rows[58]
    const { bin, bin_end: binEnd } = full[0].datum as { bin: number; bin_end: number }
    expect(bin).toBeLessThanOrEqual(latest.ret as number)
    expect(binEnd).toBeGreaterThan(latest.ret as number)
    expect(full[0].fill).toBe((latest.ret as number) >= 0 ? COLORS['--div-pos'] : COLORS['--div-neg'])
    for (const bar of bars.filter((item) => item !== full[0])) {
      const { bin: start } = bar.datum as { bin: number }
      expect(bar.fill).toMatch(start >= 0 ? /^dot-up@\d$/ : /^dot-down@\d$/)
    }
    // 柱顶端 2px 圆角，全饱和那一根也一样
    for (const bar of bars) expect(bar.cornerRadiusTopLeft).toBe(2)
    const rules = scene('rule')
    expect(rules).toHaveLength(4)
    expect(rules.filter((rule) => rule.stroke === COLORS['--signal-orange'])).toHaveLength(1)
    expect(rules.at(-1)?.stroke).toBe(COLORS['--signal-orange'])
    const labels = texts(scene('text'))
    expect(labels.filter((text) => text === '±1σ')).toHaveLength(2)
    expect(labels.find((text) => String(text).startsWith('最近收盘 '))).toMatch(/^最近收盘 [+−]\d+\.\d{2}%$/)
    // 橙线是最后一层（不被柱子和 0 线挡住），在最近收盘一根的收益那里：它的 x 跟同一刻的 0 线、σ 线按同一个比例尺排
    const x = (rule: Record<string, unknown>) => rule.x as number
    const [zero, lo, hi] = [rules[0], rules[1], rules[2]]
    expect(x(lo)).toBeLessThan(x(hi))
    expect(x(rules[3])).toBeCloseTo(
      x(zero) + ((rows[58].ret as number) / ((rows[58].hi as number) - (rows[58].lo as number))) * (x(hi) - x(lo)),
      6,
    )
  })

  it('读数：均值、σ、上涨占比', async () => {
    const { context, component } = open('return-histogram', host)
    const rows = rowsOf(await resolve(context, (component('plot') as unknown as Spec).data.rets)) as Row[]
    expect(await resolve<number>(context, component('mean').value)).toBeCloseTo(rows[58].mean as number, 12)
    expect(await resolve<number>(context, component('sd').value)).toBeCloseTo(rows[58].sd as number, 12)
    expect(await resolve<number>(context, component('upShare').value)).toBeCloseTo(rows[58].upShare as number, 12)
  })

  it('切周期后用新周期的数重算', async () => {
    const { surface, context, component } = open('return-histogram', host)
    const data = (component('plot') as unknown as Spec).data.rets
    const h1 = rowsOf(await resolve(context, data)) as Row[]
    surface.dataModel.set('/params/interval', 'D')
    const daily = rowsOf(await resolve(context, data)) as Row[]
    expect(daily).toHaveLength(59)
    expect(daily.map((row) => row.ret)).not.toEqual(h1.map((row) => row.ret))
  })
})

describe('示例工具：仓位计算器', () => {
  const read = (context: DataContext, component: (id: string) => Record<string, unknown>, id: string) =>
    resolve<number>(context, component(id).value, 3000)

  it('四个输入 → transform → field → 读数；改输入后读数跟着变', async () => {
    const { surface, context, component } = open('position-calculator', {})
    // 权益 10000、风险 1%、入场 100、止损 95：风险 100，每份亏 5，20 份，名义 2000
    expect(await read(context, component, 'size')).toBeCloseTo(20, 9)
    expect(await read(context, component, 'riskAmount')).toBeCloseTo(100, 9)
    expect(await read(context, component, 'notional')).toBeCloseTo(2000, 9)
    surface.dataModel.set('/params/stop', 90)
    expect(await read(context, component, 'size')).toBeCloseTo(10, 9)
    surface.dataModel.set('/params/equity', 20000)
    expect(await read(context, component, 'size')).toBeCloseTo(20, 9)
  })

  it('做多（入场价高于止损价）：止损距离 5%，1R / 2R / 3R 在入场价上方，结论句写数量、名义、占权益', async () => {
    const { context, component } = open('position-calculator', {})
    expect(await read(context, component, 'stopPct')).toBeCloseTo(0.05, 12)
    expect(await read(context, component, 'r1')).toBeCloseTo(105, 9)
    expect(await read(context, component, 'r2')).toBeCloseTo(110, 9)
    expect(await read(context, component, 'r3')).toBeCloseTo(115, 9)
    expect(said(await sentence(context, component('headline').parts))).toBe('可开 20.0000，名义 2000.00，占权益 20.0%')
    expect(await resolve<string>(context, component('warning').text, 3000)).toBe('')
  })

  it('做空（入场价低于止损价）：目标价在入场价下方，距离一样', async () => {
    const { surface, context, component } = open('position-calculator', {})
    surface.dataModel.set('/params/stop', 104)
    expect(await read(context, component, 'stopPct')).toBeCloseTo(0.04, 12)
    expect(await read(context, component, 'r1')).toBeCloseTo(96, 9)
    expect(await read(context, component, 'r2')).toBeCloseTo(92, 9)
    expect(await read(context, component, 'r3')).toBeCloseTo(88, 9)
    // 风险 100，每份亏 4，25 份，名义 2500
    expect(said(await sentence(context, component('headline').parts))).toBe('可开 25.0000，名义 2500.00，占权益 25.0%')
  })

  it('名义价值超过权益：出杠杆警示（倍数一位小数）；没超过就是空的，徽标不画', async () => {
    const { surface, context, component } = open('position-calculator', {})
    const warning = () => resolve<string>(context, component('warning').text, 3000)
    surface.dataModel.set('/params/stop', 99.5)
    // 风险 100，每份亏 0.5，200 份，名义 20000，2 倍
    expect(await warning()).toBe('杠杆 2×')
    surface.dataModel.set('/params/stop', 99.9)
    // 1000 份，名义 100000，10 倍
    expect(await warning()).toBe('杠杆 10×')
    surface.dataModel.set('/params/stop', 99)
    // 100 份，名义 10000，正好 1 倍：不算超过
    expect(await warning()).toBe('')
  })

  it('价位条：五个价位同一根轴上，亏的一段用跌色、赚的一段用涨色，每个点标名字和价', async () => {
    const { context, component } = open('position-calculator', {})
    const plot = component('plot') as unknown as Spec
    const levels = rowsOf(await resolve(context, plot.data.levels)) as Row[]
    expect(levels).toHaveLength(1)
    const scene = await draw(plot.spec, { levels })
    const levelPoints = notGlow(scene('symbol'))
    expect(levelPoints).toHaveLength(5)
    const x = levelPoints.map((point) => point.x as number)
    expect(x).toEqual([...x].sort((a, b) => a - b))
    // 亏的一段、赚的一段是 10px 粗的点阵条（4 实 2 空），低饱和的跌、涨色（200 档）；入场价有光晕
    const [loss, gain] = scene('rule')
    expect(loss.stroke).toBe(COLORS['--div-neg-200'])
    expect(gain.stroke).toBe(COLORS['--div-pos-200'])
    for (const segment of [loss, gain]) {
      expect(segment.strokeWidth).toBe(10)
      expect(segment.strokeDash).toEqual([4, 2])
    }
    expect(scene('symbol').filter((item) => item.opacity === 0.2)).toHaveLength(1)
    expect(levelPoints.map((point) => point.fill)).toEqual([
      COLORS['--div-neg'],
      COLORS['--signal-orange'],
      COLORS['--div-pos'],
      COLORS['--div-pos'],
      COLORS['--div-pos'],
    ])
    expect(texts(scene('text'))).toEqual(['止损', '入场', '1R', '2R', '3R', '95', '100', '105', '110', '115'])
  })

  it('入场价等于止损价：算不出，读数、结论句、警示都是空的（不是 0、不是无穷）', async () => {
<<<<<<< HEAD
    const { surface, context, component } = open('position-calculator', {})
    surface.dataModel.set('/params/stop', 100)
=======
    const { context, component } = open('position-calculator', {})
    context.surface!.dataModel.set('/params/stop', 100)
>>>>>>> origin/main
    expect(await resolve<number>(context, component('size').value, 500)).toBeUndefined()
    expect(await resolve<number>(context, component('r1').value, 500)).toBeUndefined()
    expect(said(await sentence(context, component('headline').parts, 500))).toBe('可开 —，名义 —，占权益 —')
  })
})

describe('存下来的输入值', () => {
  it('盖在默认值上；定义里没有的名字、类型不同的丢掉', () => {
    expect(mergeParams({ a: 1, b: 'H1' }, { a: 5, b: 3, c: 9 })).toEqual({ a: 5, b: 'H1' })
    expect(mergeParams(undefined, { a: 1 })).toEqual({})
  })
})
