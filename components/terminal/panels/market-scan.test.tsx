// @vitest-environment jsdom
// 只测外部可观察行为：给定代理返回的信封，面板渲染什么状态。网络通过 stub 的 fetch 注入。
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MarketScanPanel } from './market-scan'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const SNAPSHOT_SOURCE = 'TSP 市场快照 · A 股研究数据'
const CONCEPTS_SOURCE = 'TSP ths-concepts · 低频研究数据'
const FETCHED_AT = 1_700_000_000_000

const snapshot = {
  records: [
    { symbol: '600519.SS', name: '贵州茅台', close: 1304.66, changePct: 0.025, amount: 6_299_794_441 },
    { symbol: '000001.SZ', name: '平安银行', close: 11.2, changePct: -0.012, amount: 1_200_000_000 },
  ],
  fetchedAt: FETCHED_AT,
  source: SNAPSHOT_SOURCE,
  status: 'ok',
  dropped: 0,
}

const concepts = {
  records: [
    { symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒'] },
    { symbol: '000001.SZ', name: '平安银行', concepts: ['银行'] },
  ],
  fetchedAt: FETCHED_AT,
  source: CONCEPTS_SOURCE,
  status: 'ok',
  dropped: 0,
}

function errorEnvelope(source: string) {
  return { records: [], fetchedAt: null, source, status: 'error', dropped: 0, error: 'TSP 接口返回 HTTP 500' }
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

function defaultRoutes(extra: Record<string, Route> = {}): Record<string, Route> {
  return {
    'tsp-market-snapshot': { body: snapshot },
    'tsp-concepts': { body: concepts },
    ...extra,
  }
}

function button(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === text)
  if (found === undefined) throw new Error(`找不到按钮 ${text}`)
  return found
}

async function render(symbol: string) {
  await act(async () => root.render(<MarketScanPanel symbol={symbol} />))
  await act(async () => {})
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

describe('MarketScanPanel', () => {
  it('概念维度按快照与概念成分两个 TSP 读聚合，并分别标注来源', async () => {
    stubRoutes(defaultRoutes())
    await render('600519.SS')

    expect(container.textContent).toContain('已更新')
    expect(container.textContent).toContain(SNAPSHOT_SOURCE)
    expect(container.textContent).toContain(CONCEPTS_SOURCE)
    expect(container.textContent).toContain('白酒')
    expect(container.textContent).toContain('1 只成分')
    expect(container.textContent).toContain('+2.50%')
    // 领涨方向：概念按平均涨跌幅排序，白酒在银行之前
    const rows = [...container.querySelectorAll('.market-scan-row')].map((row) => row.textContent ?? '')
    expect(rows[0]).toContain('白酒')

    await act(async () => button('领跌').click())
    const reversed = [...container.querySelectorAll('.market-scan-row')].map((row) => row.textContent ?? '')
    expect(reversed[0]).toContain('银行')
  })

  it('个股维度只读快照，展示快照里的个股行', async () => {
    const fetchMock = stubRoutes(defaultRoutes())
    await render('600519.SS')

    await act(async () => button('个股').click())
    await act(async () => {})

    expect(container.textContent).toContain('贵州茅台')
    expect(container.textContent).toContain('600519.SS')
    expect(container.textContent).toContain('63.00 亿')
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('view=tsp-market-snapshot'))).toHaveLength(1)
  })

  it('板块维度显式为空并说明上游没有行业字段，不用概念或代码段冒充', async () => {
    stubRoutes(defaultRoutes())
    await render('600519.SS')

    await act(async () => button('板块').click())
    await act(async () => {})

    expect(container.textContent).toContain('暂无数据')
    expect(container.textContent).toContain('TSP 市场快照不含行业字段')
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.querySelectorAll('.market-scan-row')).toHaveLength(0)
  })

  it('空快照显式为空而不是错误态', async () => {
    stubRoutes(defaultRoutes({ 'tsp-market-snapshot': { body: { ...snapshot, records: [], status: 'empty' } } }))
    await render('600519.SS')

    expect(container.textContent).toContain('暂无数据')
    expect(container.textContent).toContain('当前快照无匹配标的')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('部分数据显示被丢弃的记录数', async () => {
    stubRoutes(
      defaultRoutes({
        'tsp-market-snapshot': {
          body: { ...snapshot, status: 'partial', dropped: 2, warning: '已丢弃 2 条非法市场快照记录' },
        },
      }),
    )
    await render('600519.SS')

    expect(container.textContent).toContain('部分数据')
    expect(container.textContent).toContain('已丢弃 2 条非法市场快照记录')
    expect(container.textContent).toContain('白酒')
  })

  it('上游失败显式降级，fixture 数据不出现在渲染结果里', async () => {
    stubRoutes({
      'tsp-market-snapshot': { body: errorEnvelope(SNAPSHOT_SOURCE), status: 502 },
      'tsp-concepts': { body: errorEnvelope(CONCEPTS_SOURCE), status: 502 },
    })
    await render('600519.SS')

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('市场快照暂不可用')
    expect(container.textContent).toContain('TSP 接口返回 HTTP 500')
    expect(container.textContent).toContain('未显示本地 fixture')
    // 旧 fixture 路径的痕迹：演示数据标注与本地生成的扫描行，一个都不许出现。
    expect(container.textContent).not.toContain('SYNTHETIC FIXTURE')
    expect(container.textContent).not.toContain('贵州茅台')
    expect(container.querySelectorAll('.market-scan-row')).toHaveLength(0)
  })

  it('概念成分读失败时整体进入错误态，不用半份数据充当完整视图', async () => {
    stubRoutes(defaultRoutes({ 'tsp-concepts': { body: errorEnvelope(CONCEPTS_SOURCE), status: 502 } }))
    await render('600519.SS')

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('市场快照暂不可用')
    expect(container.querySelectorAll('.market-scan-row')).toHaveLength(0)
  })

  it('非 A 股交易品种显式不适用：不读 TSP、不显示任何数据', async () => {
    const fetchMock = stubRoutes(defaultRoutes())
    await render('00700.HK')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('不适用于当前交易品种')
    expect(container.textContent).toContain('00700.HK')
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.textContent).not.toContain('SYNTHETIC FIXTURE')
    expect(container.querySelectorAll('.market-scan-row')).toHaveLength(0)
  })
})
