// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConceptMembershipPanel } from './concept-membership'

let container: HTMLDivElement
let root: Root

const result = {
  records: [
    { symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒', '消费'] },
    { symbol: '000001.SZ', name: '平安银行', concepts: ['银行'] },
  ],
  fetchedAt: 1_700_000_000_000,
  source: 'TSP ths-concepts · 低频研究数据',
  status: 'ok',
  dropped: 0,
} as const

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(result), { status: 200 })))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('ConceptMembershipPanel', () => {
  it('shows source metadata, indexes concepts, filters members, and routes selection', async () => {
    const onSelect = vi.fn()
    await act(async () => root.render(<ConceptMembershipPanel symbol="600519.SS" onSelect={onSelect} />))
    await act(async () => {})

    expect(container.textContent).toContain('TSP ths-concepts')
    expect(container.textContent).toContain('白酒')
    expect(container.textContent).toContain('贵州茅台')

    const search = container.querySelector<HTMLInputElement>('input[aria-label="搜索概念名称或成员代码"]')
    expect(search).not.toBeNull()
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setValue.call(search, '平安银行')
      search!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(container.textContent).toContain('平安银行')
    expect(container.textContent).not.toContain('贵州茅台')

    const member = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('平安银行'))
    expect(member).toBeDefined()
    await act(async () => member!.click())
    expect(onSelect).toHaveBeenCalledWith('000001.SZ')
  })

  it('explains partial data without hiding source metadata', async () => {
    const partialResult = {
      ...result,
      status: 'partial',
      dropped: 2,
      warning: '已丢弃 2 条非法概念成分记录',
    }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(partialResult), { status: 200 })))
    await act(async () => root.render(<ConceptMembershipPanel symbol="600519.SS" onSelect={vi.fn()} />))
    await act(async () => {})

    expect(container.textContent).toContain('部分数据')
    expect(container.textContent).toContain('已丢弃 2 条非法概念成分记录')
    expect(container.textContent).toContain('TSP ths-concepts')
  })

  it('shows network failures with retry and verifies pagination and sorting', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ...result,
        records: Array.from({ length: 25 }, (_, index) => ({
          symbol: `600${String(index).padStart(3, '0')}.SS`,
          name: `股票${index}`,
          concepts: [`概念${String(index).padStart(2, '0')}`],
        })),
      }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => root.render(<ConceptMembershipPanel symbol="600519.SS" onSelect={vi.fn()} />))
    await act(async () => {})

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('概念成分数据暂不可用')
    expect(container.textContent).toContain('TSP ths-concepts')

    await act(async () => container.querySelector<HTMLButtonElement>('button')?.click())
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain('第 1 / 2 页')
    expect(container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')).not.toBeNull()

    const sort = container.querySelector<HTMLSelectElement>('select[aria-label="概念排序方式"]')
    expect(sort).not.toBeNull()
    await act(async () => {
      sort!.value = 'name-desc'
      sort!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(container.querySelector('h3')?.textContent).toBe('概念24')

    const next = [...container.querySelectorAll('button')].find((button) => button.textContent === '下一页') as HTMLButtonElement | undefined
    expect(next?.disabled).toBe(false)
    await act(async () => next?.click())
    expect(container.textContent).toContain('第 2 / 2 页')
    expect(container.textContent).toContain('概念00')
  })
  
  it('expands a concept beyond the bounded initial member list', async () => {
    const members = Array.from({ length: 41 }, (_, index) => ({
      symbol: `600${String(index).padStart(3, '0')}.SS`,
      name: `成员${index}`,
      concepts: ['大概念'],
    }))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...result, records: members }), { status: 200 })))
    await act(async () => root.render(<ConceptMembershipPanel symbol="600519.SS" onSelect={vi.fn()} />))
    await act(async () => {})

    expect(container.textContent).not.toContain('成员40')
    const expand = container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')
    expect(expand).not.toBeNull()
    await act(async () => expand!.click())
    expect(container.textContent).toContain('成员40')
    expect(container.querySelector('button[aria-expanded="true"]')).not.toBeNull()
  })

  it('通过统一代理读取概念成分（唯一 TSP 客户端边界）', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(result), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => root.render(<ConceptMembershipPanel symbol="600519.SS" onSelect={vi.fn()} />))
    await act(async () => {})

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/data-management?view=tsp-concepts')
    expect(container.textContent).toContain('已更新')
  })

  it('excludes non-A-share records and explains the exclusion', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      ...result,
      records: [...result.records, { symbol: '00700.HK', name: '腾讯控股', concepts: ['互联网'] }],
    }), { status: 200 })))
    await act(async () => root.render(<ConceptMembershipPanel symbol="600519.SS" onSelect={vi.fn()} />))
    await act(async () => {})

    expect(container.textContent).not.toContain('腾讯控股')
    expect(container.textContent).not.toContain('互联网')
    expect(container.querySelector('[role="status"]')?.textContent).toContain('已排除 1 个非 A 股交易品种')
    expect(container.textContent).toContain('贵州茅台')
  })

  it('degrades explicitly on a 502 error envelope without falling back to fixtures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      records: [],
      fetchedAt: null,
      source: 'TSP ths-concepts · 低频研究数据',
      status: 'error',
      dropped: 0,
      error: 'TSP 接口请求失败',
    }), { status: 502 })))
    await act(async () => root.render(<ConceptMembershipPanel symbol="600519.SS" onSelect={vi.fn()} />))
    await act(async () => {})

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('概念成分数据暂不可用')
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.textContent).not.toContain('贵州茅台')
    expect(container.textContent).not.toContain('白酒')
  })

  it('非 A 股交易品种显式不适用：不读 TSP、不显示任何数据', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(result), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => root.render(<ConceptMembershipPanel symbol="AAPL" onSelect={vi.fn()} />))
    await act(async () => {})

    expect(fetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('不适用于当前交易品种')
    expect(container.textContent).toContain('AAPL')
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.textContent).not.toContain('贵州茅台')
    expect(container.textContent).not.toContain('白酒')
    expect(container.querySelector('input[aria-label="搜索概念名称或成员代码"]')).toBeNull()
  })

  it('切到 A 股交易品种后才读取 TSP', async () => {
    const fetchMock = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>(
      async () => new Response(JSON.stringify(result), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => root.render(<ConceptMembershipPanel symbol="00700.HK" onSelect={vi.fn()} />))
    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()

    await act(async () => root.render(<ConceptMembershipPanel symbol="000001.SZ" onSelect={vi.fn()} />))
    await act(async () => {})

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/data-management?view=tsp-concepts')
    expect(container.textContent).toContain('贵州茅台')
  })
})
