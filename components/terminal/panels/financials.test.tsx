// @vitest-environment jsdom
// 只测外部可观察行为：给定代理返回的信封，面板渲染什么状态。网络通过 stub 的 fetch 注入。
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Quote } from '@/lib/market-data'
import { FinancialsPanel } from './financials'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const SOURCE = 'TSP 财务 · A 股研究数据'

function quote(symbol: string, name: string): Quote {
  return {
    symbol,
    name,
    market: 'SSE',
    price: 1300,
    prevClose: 1290,
    open: 1290,
    high: 1310,
    low: 1280,
    volume: 1000,
    universe: 'cn',
  }
}

const A_SHARE = quote('600519.SS', '贵州茅台')
const US_STOCK = quote('AAPL', 'Apple')

const financials = {
  records: [
    { symbol: '600519.SH', report_date: '2026-06-30', revenue: 81.9, net_profit: 41.7 },
    { symbol: '600519.SH', report_date: '2025-12-31', revenue: 160.4, net_profit: 78.2 },
  ],
  fetchedAt: 1_700_000_000_000,
  source: SOURCE,
  status: 'ok',
  dropped: 0,
}

let container: HTMLDivElement
let root: Root

function stubEnvelope(body: unknown, status = 200) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function render(target: Quote) {
  await act(async () => root.render(<FinancialsPanel quote={target} />))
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

describe('FinancialsPanel', () => {
  it('按上游返回的字段渲染财务行，并显示来源与获取时间', async () => {
    stubEnvelope(financials)
    await render(A_SHARE)

    expect(container.textContent).toContain('财务报表 · 600519.SS')
    expect(container.textContent).toContain(SOURCE)
    expect(container.textContent).toContain('已更新')
    expect([...container.querySelectorAll('th')].map((cell) => cell.textContent)).toEqual([
      'symbol',
      'report_date',
      'revenue',
      'net_profit',
    ])
    expect(container.textContent).toContain('2026-06-30')
    expect(container.textContent).toContain('81.9')
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2)
  })

  it('切换财务表读取对应上游表', async () => {
    const fetchMock = stubEnvelope(financials)
    await render(A_SHARE)

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('view=tsp-financials&symbol=600519.SS')
    const incomeTab = [...container.querySelectorAll('button')].find((item) => item.textContent === '利润表')
    await act(async () => incomeTab!.click())
    await act(async () => {})

    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('table=income')
  })

  it('空结果显式为空而不是错误态', async () => {
    stubEnvelope({ ...financials, records: [], status: 'empty' })
    await render(A_SHARE)

    expect(container.textContent).toContain('暂无数据')
    expect(container.textContent).toContain('TSP 未提供 600519.SS 的核心指标数据')
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.querySelector('table')).toBeNull()
  })

  it('部分数据显示被丢弃的记录数', async () => {
    stubEnvelope({ ...financials, status: 'partial', dropped: 2, warning: '已丢弃 2 条非法财务记录' })
    await render(A_SHARE)

    expect(container.textContent).toContain('部分数据')
    expect(container.textContent).toContain('已丢弃 2 条非法财务记录')
    expect(container.textContent).toContain('2026-06-30')
  })

  it('上游失败显式降级，fixture 数据不出现在渲染结果里', async () => {
    stubEnvelope(
      {
        records: [],
        fetchedAt: null,
        source: SOURCE,
        status: 'error',
        dropped: 0,
        error: 'TSP 接口请求超时',
      },
      502,
    )
    await render(A_SHARE)

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('核心指标数据暂不可用')
    expect(container.textContent).toContain('TSP 接口请求超时')
    expect(container.textContent).toContain('未显示本地 fixture')
    // 旧 fixture 报表的痕迹：确定性伪随机科目、FY 年列与单位标注，一个都不许出现。
    expect(container.textContent).not.toContain('SYNTHETIC FIXTURE')
    expect(container.textContent).not.toContain('营业收入')
    expect(container.textContent).not.toContain('单位：亿元')
    expect(container.querySelector('table')).toBeNull()
  })

  it('非 A 股交易品种显式不适用：不读 TSP、不显示任何数据', async () => {
    const fetchMock = stubEnvelope(financials)
    await render(US_STOCK)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('不适用于当前交易品种')
    expect(container.textContent).toContain('AAPL')
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.textContent).not.toContain('SYNTHETIC FIXTURE')
    expect(container.querySelector('table')).toBeNull()
  })
})
