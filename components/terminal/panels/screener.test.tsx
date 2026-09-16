// @vitest-environment jsdom
// 只测外部可观察行为：给定代理返回的信封，面板渲染什么状态、点击结果行发生什么。
// 网络通过 stub 的 fetch 注入，不触真实网络；时间来自信封里的 fetchedAt，不依赖挂钟。
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScreenerPanel } from './screener'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const SOURCE = 'TSP 选股 · A 股研究数据'
const FETCHED_AT = 1_700_000_000_000

const strategies = {
  records: [
    { id: 'boll_breakout', label: '布林突破', description: '突破布林上轨 + 放量' },
    { id: 'value_rank', label: '低估值' },
  ],
  fetchedAt: FETCHED_AT,
  source: SOURCE,
  status: 'ok',
  dropped: 0,
}

const cacheSummary = {
  records: [{ strategy: 'custom_katana_tail_pullback', total: 16, asOf: '2026-08-11' }],
  fetchedAt: FETCHED_AT,
  source: SOURCE,
  status: 'ok',
  dropped: 0,
}

const hits = {
  records: [
    { symbol: '603039.SS', name: '泛微网络', date: '2026-08-11', close: 44.73, changePct: -0.018 },
    { symbol: '002115.SZ', name: '三维通信', date: '2026-08-11', close: 10.9, score: 88.5 },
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
  error: 'TSP 接口返回 HTTP 500',
}

type Route = { body: unknown; status?: number }

let container: HTMLDivElement
let root: Root

function stubRoutes(routes: Record<string, Route>) {
  const fetchMock = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = String(input)
    const view = new URLSearchParams(url.slice(url.indexOf('?'))).get('view') ?? ''
    const route = routes[view]
    if (route === undefined) return new Response(JSON.stringify({ error: `未预置的读 ${view}` }), { status: 500 })
    void init
    return new Response(JSON.stringify(route.body), { status: route.status ?? 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function catalogRoutes(extra: Record<string, Route> = {}): Record<string, Route> {
  return {
    'tsp-screener-strategies': { body: strategies },
    'tsp-screener-cache': { body: cacheSummary },
    ...extra,
  }
}

function button(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === text)
  if (found === undefined) throw new Error(`找不到按钮 ${text}`)
  return found
}

async function render(symbol: string, onSelect = vi.fn()) {
  await act(async () => root.render(<ScreenerPanel symbol={symbol} onSelect={onSelect} />))
  await act(async () => {})
  return onSelect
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

describe('ScreenerPanel', () => {
  it('运行内置策略后展示命中结果与来源、获取时间', async () => {
    stubRoutes(catalogRoutes({ 'tsp-screener-preset': { body: hits } }))
    await render('600519.SS')

    expect(container.textContent).toContain(SOURCE)
    const strategySelect = container.querySelector<HTMLSelectElement>('select[aria-label="内置选股策略"]')
    expect(strategySelect?.value).toBe('boll_breakout')
    expect(container.textContent).toContain('布林突破')

    await act(async () => button('运行策略').click())
    await act(async () => {})

    expect(container.textContent).toContain('已更新')
    expect(container.textContent).toContain('603039.SS')
    expect(container.textContent).toContain('泛微网络')
    expect(container.textContent).toContain('-1.80%')
    expect(container.textContent).toContain('88.5')
  })

  it('点击结果行把该交易品种推给主组', async () => {
    stubRoutes(catalogRoutes({ 'tsp-screener-preset': { body: hits } }))
    const onSelect = await render('600519.SS')

    await act(async () => button('运行策略').click())
    await act(async () => {})

    const row = [...container.querySelectorAll('tbody tr')].find((item) => item.textContent?.includes('三维通信'))
    expect(row).toBeDefined()
    await act(async () => (row as HTMLElement).click())
    expect(onSelect).toHaveBeenCalledWith('002115.SZ')
  })

  it('运行自定义条件走只读 POST 并展示结果', async () => {
    const fetchMock = stubRoutes(catalogRoutes({ 'tsp-screener-custom': { body: hits } }))
    await render('600519.SS')

    await act(async () => button('自定义条件').click())
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="自定义筛选条件"]')
    expect(textarea).not.toBeNull()
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setValue.call(textarea, 'close > ma20\nvol_ratio_5d > 2')
      textarea!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => button('运行条件').click())
    await act(async () => {})

    const customCall = fetchMock.mock.calls.find(([input]) => String(input).includes('view=tsp-screener-custom'))
    expect(customCall?.[0]).toBe('/api/data-management?view=tsp-screener-custom')
    expect(customCall?.[1]?.method).toBe('POST')
    expect(JSON.parse(String(customCall?.[1]?.body))).toEqual({ conditions: ['close > ma20', 'vol_ratio_5d > 2'] })
    expect(container.textContent).toContain('泛微网络')
  })

  it('读缓存结果时展示这批结果的截止时间', async () => {
    stubRoutes(catalogRoutes({ 'tsp-screener-cached-result': { body: hits } }))
    await render('600519.SS')

    await act(async () => button('缓存结果').click())
    const cacheSelect = container.querySelector<HTMLSelectElement>('select[aria-label="缓存选股策略"]')
    expect(cacheSelect?.value).toBe('custom_katana_tail_pullback')
    expect(container.textContent).toContain('16 只')

    await act(async () => button('读取缓存结果').click())
    await act(async () => {})

    expect(container.textContent).toContain('结果截止 2026-08-11')
    expect(container.textContent).toContain('603039.SS')
  })

  it('空结果显示「没有符合条件的标的」而不是错误态', async () => {
    stubRoutes(
      catalogRoutes({
        'tsp-screener-preset': { body: { ...hits, records: [], status: 'empty' } },
      }),
    )
    await render('600519.SS')
    await act(async () => button('运行策略').click())
    await act(async () => {})

    expect(container.textContent).toContain('暂无数据')
    expect(container.textContent).toContain('没有符合条件的标的')
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).toContain(SOURCE)
  })

  it('部分数据显示被丢弃的记录数', async () => {
    stubRoutes(
      catalogRoutes({
        'tsp-screener-preset': {
          body: { ...hits, status: 'partial', dropped: 2, warning: '已丢弃 2 条非法选股结果记录' },
        },
      }),
    )
    await render('600519.SS')
    await act(async () => button('运行策略').click())
    await act(async () => {})

    expect(container.textContent).toContain('部分数据')
    expect(container.textContent).toContain('已丢弃 2 条非法选股结果记录')
    expect(container.textContent).toContain('泛微网络')
  })

  it('上游失败显式降级，fixture 数据不出现在渲染结果里', async () => {
    stubRoutes({
      'tsp-screener-strategies': { body: errorEnvelope, status: 502 },
      'tsp-screener-cache': { body: errorEnvelope, status: 502 },
    })
    await render('600519.SS')

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('选股策略清单暂不可用')
    expect(container.textContent).toContain('TSP 接口返回 HTTP 500')
    expect(container.textContent).toContain('未显示本地 fixture')
    // 旧 fixture 路径的痕迹：确定性伪随机指标列与演示数据标注，一个都不许出现。
    expect(container.textContent).not.toContain('SYNTHETIC FIXTURE')
    expect(container.textContent).not.toContain('市盈率')
    expect(container.textContent).not.toContain('信号')
    expect(container.querySelectorAll('tbody tr')).toHaveLength(0)
  })

  it('非 A 股交易品种显式不适用：不读 TSP、不显示任何数据', async () => {
    const fetchMock = stubRoutes(catalogRoutes())
    await render('AAPL')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('不适用于当前交易品种')
    expect(container.textContent).toContain('AAPL')
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.textContent).not.toContain('SYNTHETIC FIXTURE')
    expect(container.querySelector('select[aria-label="内置选股策略"]')).toBeNull()
  })
})
