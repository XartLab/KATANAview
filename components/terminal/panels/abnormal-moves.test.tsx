// @vitest-environment jsdom
// 只测外部可观察行为：给定代理返回的信封，面板渲染什么状态、行序是什么、点击行发生什么。
// 网络通过 stub 的 fetch 注入，不触真实网络；时间来自信封里的 fetchedAt，不依赖挂钟。
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ABNORMAL_MOVES_SPEC, AbnormalMovesPanel } from './abnormal-moves'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const SOURCE = 'TSP 异动 · A 股研究数据'
const FETCHED_AT = 1_700_000_000_000

// 行序 = 上游信号优先级（涨停 > 炸板 > 翘板 > 跌停 > 新高 > 新低 > 放量），故意不按涨跌幅排序。
const intraday = {
  records: [
    { symbol: '600519.SH', signal: 'limit_up', change_pct: 10.02 },
    { symbol: '000001.SZ', signal: 'broken_limit', change_pct: 4.31 },
    { symbol: '300750.SZ', signal: 'new_high', change_pct: 6.55 },
    { symbol: '002104.SZ', signal: 'volume_surge', change_pct: 1.87 },
  ],
  fetchedAt: FETCHED_AT,
  source: SOURCE,
  status: 'ok',
  dropped: 0,
}

const overview = {
  records: [
    { section: 'counts', counts: { triggered: 2, edge: 3, watch: 9 } },
    {
      section: 'rule',
      board: '主板',
      st: false,
      thresholds: { '3d': { up: 0.2, down: 0.2 }, '10d': { up: 1, down: 0.5 } },
      note: '3日±20% 异常波动',
    },
    { section: 'edge', row: { symbol: '600000.SH', closeness: 0.72, window: '3d' } },
  ],
  fetchedAt: FETCHED_AT,
  source: SOURCE,
  status: 'ok',
  dropped: 0,
}

const errorEnvelope = {
  records: [],
  fetchedAt: null,
  source: SOURCE,
  status: 'error',
  dropped: 0,
  error: 'TSP 接口返回 HTTP 502',
}

type Route = { body: unknown; status?: number }

let container: HTMLDivElement
let root: Root

function stubRoutes(routes: Record<string, Route>) {
  const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
    const url = String(input)
    const view = new URLSearchParams(url.slice(url.indexOf('?'))).get('view') ?? ''
    const route = routes[view]
    if (route === undefined) return new Response(JSON.stringify({ error: `未预置的读 ${view}` }), { status: 500 })
    return new Response(JSON.stringify(route.body), { status: route.status ?? 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function findButton(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === text)
  if (found === undefined) throw new Error(`找不到按钮 ${text}`)
  return found
}

function rowCells(index: number): string[] {
  const rows = [...container.querySelectorAll('tbody tr')]
  return [...(rows[index]?.querySelectorAll('td') ?? [])].map((cell) => cell.textContent ?? '')
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('AbnormalMovesPanel', () => {
  it('渲染来源、获取时间、信号分布与逐行透传的异动表', async () => {
    stubRoutes({ 'tsp-abnormal-intraday': { body: intraday } })
    await act(async () => root.render(<AbnormalMovesPanel />))
    await act(async () => {})

    expect(container.textContent).toContain(SOURCE)
    expect(container.textContent).toContain('更新于')
    expect(container.textContent).toContain('已更新')
    // 信号分布按首次出现顺序累计，读起来就是上游的信号优先级。
    expect(container.textContent).toContain('涨停 1 · 炸板 1 · 新高 1 · 放量 1')
    expect(container.textContent).toContain('600519.SH')
    expect(container.textContent).toContain('10.02')
    expect(container.querySelectorAll('tbody tr')).toHaveLength(4)
  })

  it('行序就是上游的信号优先级，不按涨跌幅重排', async () => {
    stubRoutes({ 'tsp-abnormal-intraday': { body: intraday } })
    await act(async () => root.render(<AbnormalMovesPanel />))
    await act(async () => {})

    const symbols = [...container.querySelectorAll('tbody tr')].map(
      (row) => row.querySelector('td')?.textContent ?? '',
    )
    expect(symbols).toEqual(['600519.SH', '000001.SZ', '300750.SZ', '002104.SZ'])
    // 信号列显示中文标签，但顺序仍是上游行序（涨幅最大的 600519 在首行只是巧合，末行涨幅最小的放量没有被提前）。
    expect(rowCells(1)[1]).toBe('炸板')
    expect(rowCells(3)[1]).toBe('放量')
  })

  it('点击异动行把该交易品种推给主组（TSP 侧 .SH 转成项目内 .SS）', async () => {
    stubRoutes({ 'tsp-abnormal-intraday': { body: intraday } })
    const onSelect = vi.fn()
    await act(async () => root.render(<AbnormalMovesPanel onSelect={onSelect} />))
    await act(async () => {})

    const first = container.querySelector('tbody tr')
    expect(first?.getAttribute('title')).toBe('切换主组至 600519.SS')
    await act(async () => (first as HTMLElement).click())
    expect(onSelect).toHaveBeenCalledWith('600519.SS')
  })

  it('盘中按刷新间隔周期重读，手动模式不建定时器，刷新按钮可强制重读', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const withLimitDown = {
      ...intraday,
      records: [...intraday.records, { symbol: '601398.SH', signal: 'limit_down', change_pct: -10.01 }],
    }
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(intraday), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await act(async () => root.render(<AbnormalMovesPanel config={{ refreshSeconds: '15' }} />))
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(container.textContent).not.toContain('601398.SH')

    fetchMock.mockImplementation(async () => new Response(JSON.stringify(withLimitDown), { status: 200 }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain('601398.SH')
    expect(container.textContent).toContain('跌停 1')

    // 「手动」间隔要新挂一次面板：未受控面板的设置只在挂载时从 config 取一次，改 prop 不回灌本地设置。
    fetchMock.mockClear()
    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(<AbnormalMovesPanel config={{ refreshSeconds: '0' }} />))
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await act(async () => findButton('刷新').click())
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('总览把 counts / rule / edge 三种判别式分区展示', async () => {
    stubRoutes({ 'tsp-abnormal-intraday': { body: intraday }, 'tsp-abnormal-overview': { body: overview } })
    await act(async () => root.render(<AbnormalMovesPanel />))
    await act(async () => {})

    await act(async () => findButton('异动边缘总览').click())
    await act(async () => {})

    expect(container.textContent).toContain('已触发 2')
    expect(container.textContent).toContain('临界 3')
    expect(container.textContent).toContain('观察 9')
    expect(container.textContent).toContain('主板')
    expect(container.textContent).toContain('非 ST')
    expect(container.textContent).toContain('3d: up 0.2 / down 0.2')
    expect(container.textContent).toContain('10d: up 1 / down 0.5')
    expect(container.textContent).toContain('3日±20% 异常波动')
    expect(container.textContent).toContain('0.72')
    expect(container.querySelector('tbody tr')?.getAttribute('title')).toBe('切换主组至 600000.SS')
  })

  it('空结果显示「当前没有异动」而不是错误态', async () => {
    stubRoutes({ 'tsp-abnormal-intraday': { body: { ...intraday, records: [], status: 'empty' } } })
    await act(async () => root.render(<AbnormalMovesPanel />))
    await act(async () => {})

    expect(container.textContent).toContain('暂无数据')
    expect(container.textContent).toContain('当前没有触发异动的标的')
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).toContain(SOURCE)
  })

  it('部分数据显示被丢弃的记录数且保留已解析的行', async () => {
    stubRoutes({
      'tsp-abnormal-intraday': {
        body: { ...intraday, status: 'partial', dropped: 2, warning: '已丢弃 2 条非法盘中异动记录' },
      },
    })
    await act(async () => root.render(<AbnormalMovesPanel />))
    await act(async () => {})

    expect(container.textContent).toContain('部分数据')
    expect(container.textContent).toContain('已丢弃 2 条非法盘中异动记录')
    expect(container.textContent).toContain('600519.SH')
  })

  it('上游失败显式降级，渲染结果里不出现任何合成数字', async () => {
    stubRoutes({ 'tsp-abnormal-intraday': { body: errorEnvelope, status: 502 } })
    await act(async () => root.render(<AbnormalMovesPanel />))
    await act(async () => {})

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('盘中异动数据暂不可用')
    expect(container.textContent).toContain('TSP 接口返回 HTTP 502')
    expect(container.textContent).toContain('未显示本地 fixture')
    // 正常路径上的每一个数字与代码都不许在错误态出现，任何一条都意味着回落了本地数据。
    expect(container.textContent).not.toContain('600519')
    expect(container.textContent).not.toContain('10.02')
    expect(container.textContent).not.toContain('涨停')
    expect(container.textContent).not.toContain('SYNTHETIC FIXTURE')
    expect(container.querySelectorAll('tbody tr')).toHaveLength(0)
  })

  it('工作区市场范围不含 A 股时显式不适用：不读 TSP、不显示任何数据', async () => {
    const fetchMock = stubRoutes({ 'tsp-abnormal-intraday': { body: intraday } })
    await act(async () => root.render(<AbnormalMovesPanel universe="crypto" />))
    await act(async () => {})

    expect(fetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('不适用')
    expect(container.textContent).toContain('当前工作区市场范围 crypto')
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.textContent).not.toContain('600519')
    expect(container.querySelector('select[aria-label="刷新间隔"]')).toBeNull()
  })

  it('市场范围切回含 A 股后才读 TSP，旧存档缺省同样适用', async () => {
    const fetchMock = stubRoutes({ 'tsp-abnormal-intraday': { body: intraday } })
    await act(async () => root.render(<AbnormalMovesPanel universe="global" />))
    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()

    await act(async () => root.render(<AbnormalMovesPanel universe="cn" />))
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/data-management?view=tsp-abnormal-intraday')

    // universe 缺席（旧存档）按含 A 股处理：新挂一次面板同样发起读。
    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(<AbnormalMovesPanel />))
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('PanelSpec 声明市场级视图的接线：命令别名、非 quoteBound、设置 schema', () => {
    expect(ABNORMAL_MOVES_SPEC.type).toBe('abnormal')
    expect(ABNORMAL_MOVES_SPEC.commands).toEqual(['ABN', 'ABNORMAL'])
    expect(ABNORMAL_MOVES_SPEC.quoteBound).toBe(false)
    expect(ABNORMAL_MOVES_SPEC.multiInstance).toBe(false)
    expect(ABNORMAL_MOVES_SPEC.settings.map((field) => field.key)).toEqual(['view', 'refreshSeconds'])
  })
})
