// @vitest-environment jsdom
// 只测外部可观察行为：给定代理返回的信封，三块各自渲染什么状态、主线自述有没有被吞掉、点击主线行发生什么。
// 网络通过 stub 的 fetch 注入，不触真实网络；时间来自信封里的 fetchedAt，不依赖挂钟。
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MARKET_REGIME_SPEC, MarketRegimePanel } from './market-regime'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const REGIME_SOURCE = 'TSP 市场环境 · A 股研究数据'
const MAINLINE_SOURCE = 'TSP 概念行业主线 · A 股研究数据'
const MEMBERSHIP_NOTE = '概念成分为当前快照回看历史，早年有归属漂移'
const FETCHED_AT = 1_700_000_000_000

function envelope(records: unknown[], source: string, extra: Record<string, unknown> = {}) {
  return { records, fetchedAt: FETCHED_AT, source, status: 'ok', dropped: 0, ...extra }
}

const latest = envelope(
  [{ date: '2026-09-07', state: 'weak', score: 16, seal_rate: 0.5, trend_score: 51 }],
  REGIME_SOURCE,
)

const states = envelope(
  [
    { state: 'strong', label: '强势', count: 4, pct: 6.7 },
    { state: 'moderate_strong', label: '偏强', count: 9, pct: 15 },
    { state: 'range', label: '震荡', count: 21, pct: 35 },
    { state: 'moderate_weak', label: '偏弱', count: 6, pct: 10 },
    { state: 'weak', label: '弱势', count: 20, pct: 33.3 },
  ],
  REGIME_SOURCE,
)

const history = envelope(
  [
    { date: '2026-09-04', state: 'range', score: 42 },
    { date: '2026-09-07', state: 'weak', score: 16 },
  ],
  REGIME_SOURCE,
)

const phases = envelope(
  [
    {
      phase: 'ice',
      label: '冰点',
      start: '2025-08-11',
      end: '2025-08-13',
      days: 3,
      avgHeight: 1,
      avgSealRate: 0.639,
      topMainlines: [
        { member: '车联网(车路协同)', top5Days: 2, scoreSum: 139.5, maxBoards: 2, leaderSymbol: '002104.SZ' },
        { member: '海工装备', top5Days: 1, scoreSum: 88.25 },
      ],
    },
    {
      phase: 'main_rise',
      start: '2025-08-14',
      end: '2025-08-25',
      days: 12,
      topMainlines: [],
    },
  ],
  REGIME_SOURCE,
)

const mainline = envelope(
  [
    {
      section: 'daily',
      row: { date: '2025-08-12', kind: 'concept', member: '新型城镇化', leader_symbol: '600000.SH', score: 67.5, rank: 1 },
    },
    { section: 'leader', leader: { member: '海工装备', top1_days: 18, avg_score: 91.8, max_boards: 8 } },
  ],
  MAINLINE_SOURCE,
  { warning: MEMBERSHIP_NOTE },
)

function errorEnvelope(source: string, error: string) {
  return { records: [], fetchedAt: null, source, status: 'error', dropped: 0, error }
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

function okRoutes(extra: Record<string, Route> = {}): Record<string, Route> {
  return {
    'tsp-regime-latest': { body: latest },
    'tsp-regime-states': { body: states },
    'tsp-regime-phases': { body: phases },
    'tsp-regime-mainline': { body: mainline },
    'tsp-regime-history': { body: history },
    ...extra,
  }
}

function findButton(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === text)
  if (found === undefined) throw new Error(`找不到按钮 ${text}`)
  return found
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('MarketRegimePanel', () => {
  it('渲染五档环境分、状态分布与来源、获取时间', async () => {
    stubRoutes(okRoutes())
    await act(async () => root.render(<MarketRegimePanel />))
    await act(async () => {})

    expect(container.textContent).toContain(REGIME_SOURCE)
    expect(container.textContent).toContain('更新于')
    // 环境档位按 label 展示，未知键才回落原始键。
    expect(container.textContent).toContain('弱势')
    expect(container.textContent).toContain('16')
    expect(container.textContent).toContain('强势')
    expect(container.textContent).toContain('偏强')
    expect(container.textContent).toContain('震荡')
    expect(container.textContent).toContain('偏弱')
    expect(container.textContent).toContain('21 日 · 35.0%')
    expect(container.textContent).toContain('状态分布窗口 60 日')
  })

  it('每段情绪周期都渲染段内主导主线，不止阶段名', async () => {
    stubRoutes(okRoutes())
    await act(async () => root.render(<MarketRegimePanel />))
    await act(async () => {})

    expect(container.textContent).toContain('冰点')
    expect(container.textContent).toContain('2025-08-11 ~ 2025-08-13 · 3 日')
    // topMainlines 是本视图的核心：成员、统计与领涨代码都要出现。
    expect(container.textContent).toContain('车联网(车路协同)')
    expect(container.textContent).toContain('前五 2 日')
    expect(container.textContent).toContain('累计分 139.5')
    expect(container.textContent).toContain('最高 2 板')
    expect(container.textContent).toContain('002104.SZ')
    expect(container.textContent).toContain('海工装备')
    // 上游未给 label 的阶段回落到中文阶段名；该段没有主线时显式说明而不是留白。
    expect(container.textContent).toContain('主升')
    expect(container.textContent).toContain('该段上游未给出主导主线')
  })

  it('主线读的上游成分自述显示在 provenance 区，ok 态也不吞掉', async () => {
    stubRoutes(okRoutes())
    await act(async () => root.render(<MarketRegimePanel />))
    await act(async () => {})

    expect(container.textContent).toContain(MAINLINE_SOURCE)
    expect(container.textContent).toContain(`上游成分说明：${MEMBERSHIP_NOTE}`)
    expect(container.textContent).toContain('新型城镇化')
    expect(container.textContent).toContain('每日排行')
    expect(container.textContent).toContain('窗口领跑')
  })

  it('点击主线行把领涨交易品种推给主组（TSP 侧 .SH 转成项目内 .SS）', async () => {
    stubRoutes(okRoutes())
    const onSelect = vi.fn()
    await act(async () => root.render(<MarketRegimePanel onSelect={onSelect} />))
    await act(async () => {})

    const row = [...container.querySelectorAll('tbody tr')].find((item) => item.textContent?.includes('新型城镇化'))
    expect(row?.getAttribute('title')).toBe('切换主组至 600000.SS')
    await act(async () => (row as HTMLElement).click())
    expect(onSelect).toHaveBeenCalledWith('600000.SS')
  })

  it('切到行业维度按新维度重读主线', async () => {
    const fetchMock = stubRoutes(okRoutes())
    await act(async () => root.render(<MarketRegimePanel />))
    await act(async () => {})

    const select = container.querySelector<HTMLSelectElement>('select[aria-label="主线维度"]')
    await act(async () => {
      select!.value = 'industry'
      select!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => {})

    const mainlineCalls = fetchMock.mock.calls.map(([input]) => String(input)).filter((url) => url.includes('mainline'))
    expect(mainlineCalls).toHaveLength(2)
    expect(mainlineCalls[1]).toContain('kind=industry')
    expect(container.textContent).toContain('行业主线排名')
  })

  it('阶段分段与主线两块的 empty 与 error 各自可区分', async () => {
    stubRoutes(
      okRoutes({
        'tsp-regime-phases': { body: { ...phases, records: [], status: 'empty' } },
        'tsp-regime-mainline': { body: errorEnvelope(MAINLINE_SOURCE, 'TSP 接口返回 HTTP 502'), status: 502 },
      }),
    )
    await act(async () => root.render(<MarketRegimePanel />))
    await act(async () => {})

    // 分段块是空结果：状态提示而非告警，不带错误文案。
    expect(container.textContent).toContain('上游当期未划分出情绪周期阶段')
    // 主线块是错误态：告警 + 上游错误原因 + 明说未回落 fixture。
    const alerts = [...container.querySelectorAll('[role="alert"]')].map((node) => node.textContent ?? '')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toContain('概念主线排名暂不可用')
    expect(alerts[0]).toContain('TSP 接口返回 HTTP 502')
    expect(alerts[0]).toContain('未显示本地 fixture')
    // 环境分块不受影响，仍然渲染。
    expect(container.textContent).toContain('弱势')
    // 徽标取最坏状态：任一块坏掉不许被「已更新」盖过去。
    expect(container.textContent).toContain('错误')
    expect(container.textContent).not.toContain('新型城镇化')
  })

  it('部分数据显示被丢弃的记录数且保留已解析的分段', async () => {
    stubRoutes(
      okRoutes({
        'tsp-regime-phases': {
          body: { ...phases, status: 'partial', dropped: 2, warning: '已丢弃 2 条非法情绪周期阶段记录' },
        },
      }),
    )
    await act(async () => root.render(<MarketRegimePanel />))
    await act(async () => {})

    expect(container.textContent).toContain('部分数据')
    expect(container.textContent).toContain('已丢弃 2 条非法情绪周期阶段记录')
    expect(container.textContent).toContain('车联网(车路协同)')
  })

  it('三块全部失败时显式降级，渲染结果里不出现任何合成数字', async () => {
    stubRoutes({
      'tsp-regime-latest': { body: errorEnvelope(REGIME_SOURCE, 'TSP 接口返回 HTTP 502'), status: 502 },
      'tsp-regime-states': { body: errorEnvelope(REGIME_SOURCE, 'TSP 接口返回 HTTP 502'), status: 502 },
      'tsp-regime-phases': { body: errorEnvelope(REGIME_SOURCE, 'TSP 接口返回 HTTP 502'), status: 502 },
      'tsp-regime-mainline': { body: errorEnvelope(MAINLINE_SOURCE, 'TSP 接口返回 HTTP 502'), status: 502 },
    })
    await act(async () => root.render(<MarketRegimePanel />))
    await act(async () => {})

    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(3)
    expect(container.textContent).toContain('TSP 接口返回 HTTP 502')
    expect(container.textContent).toContain('未显示本地 fixture')
    // 正常路径上的每一个数字与名称都不许在错误态出现，任何一条都意味着回落了本地数据。
    expect(container.textContent).not.toContain('弱势')
    expect(container.textContent).not.toContain('车联网')
    expect(container.textContent).not.toContain('新型城镇化')
    expect(container.textContent).not.toContain('139.5')
    expect(container.textContent).not.toContain('SYNTHETIC FIXTURE')
    expect(container.querySelectorAll('tbody tr')).toHaveLength(0)
  })

  it('趋势开关关闭时不读历史，打开后渲染环境分趋势', async () => {
    const fetchMock = stubRoutes(okRoutes())
    await act(async () => root.render(<MarketRegimePanel />))
    await act(async () => {})
    expect(fetchMock.mock.calls.map(([input]) => String(input)).filter((url) => url.includes('history'))).toHaveLength(0)

    // 用真实 click 触发：直接改 checked 会同步 React 的 value tracker，onChange 反而不触发。
    const toggle = container.querySelector<HTMLInputElement>('input[aria-label="显示环境分趋势"]')
    await act(async () => toggle!.click())
    await act(async () => {})

    expect(fetchMock.mock.calls.map(([input]) => String(input)).filter((url) => url.includes('history'))).toHaveLength(1)
    expect(container.textContent).toContain('近 2 日环境分 42 → 16（最低 16 最高 42）')
  })

  it('工作区市场范围不含 A 股时显式不适用：不读 TSP、不显示任何数据', async () => {
    const fetchMock = stubRoutes(okRoutes())
    await act(async () => root.render(<MarketRegimePanel universe="crypto" />))
    await act(async () => {})

    expect(fetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('不适用')
    expect(container.textContent).toContain('当前工作区市场范围 crypto')
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.textContent).not.toContain('弱势')
    expect(container.textContent).not.toContain(MEMBERSHIP_NOTE)
    expect(container.querySelector('select[aria-label="主线维度"]')).toBeNull()
  })

  it('市场范围切回含 A 股后才读 TSP，旧存档缺省同样适用', async () => {
    const fetchMock = stubRoutes(okRoutes())
    await act(async () => root.render(<MarketRegimePanel universe="us_futures" />))
    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()

    await act(async () => root.render(<MarketRegimePanel universe="cn" />))
    await act(async () => {})
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toContain(
      '/api/data-management?view=tsp-regime-latest',
    )

    fetchMock.mockClear()
    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(<MarketRegimePanel />))
    await act(async () => {})
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0)
  })

  it('错误态可重试：重试后重读四条并渲染结果', async () => {
    // 客户端在挂载时绑定当时的 fetch，重试要沿用同一个 mock，改路由表而不是换 stub。
    const routes: Record<string, Route> = {
      'tsp-regime-latest': { body: errorEnvelope(REGIME_SOURCE, 'TSP 接口返回 HTTP 502'), status: 502 },
      'tsp-regime-states': { body: errorEnvelope(REGIME_SOURCE, 'TSP 接口返回 HTTP 502'), status: 502 },
      'tsp-regime-phases': { body: errorEnvelope(REGIME_SOURCE, 'TSP 接口返回 HTTP 502'), status: 502 },
      'tsp-regime-mainline': { body: errorEnvelope(MAINLINE_SOURCE, 'TSP 接口返回 HTTP 502'), status: 502 },
    }
    const fetchMock = stubRoutes(routes)
    await act(async () => root.render(<MarketRegimePanel />))
    await act(async () => {})
    expect(container.querySelectorAll('[role="alert"]').length).toBeGreaterThan(0)
    expect(fetchMock.mock.calls).toHaveLength(4)

    Object.assign(routes, okRoutes())
    await act(async () => findButton('刷新').click())
    await act(async () => {})

    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).toContain('新型城镇化')
    expect(fetchMock.mock.calls).toHaveLength(8)
  })

  it('PanelSpec 声明市场级视图的接线：命令别名、非 quoteBound、设置 schema', () => {
    expect(MARKET_REGIME_SPEC.type).toBe('regime')
    expect(MARKET_REGIME_SPEC.commands).toEqual(['REGIME', 'CYCLE'])
    expect(MARKET_REGIME_SPEC.quoteBound).toBe(false)
    expect(MARKET_REGIME_SPEC.multiInstance).toBe(false)
    expect(MARKET_REGIME_SPEC.settings.map((field) => field.key)).toEqual([
      'mainlineKind',
      'stateDays',
      'showTrend',
    ])
  })
})
