// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SectorRotationPanel } from './sector-rotation'

let container: HTMLDivElement
let root: Root

const okResult = {
  records: [
    {
      date: '2026-09-04',
      ranking: [
        { name: '人工智能', value: 0.0113 },
        { name: '半导体', value: -0.0042 },
      ],
    },
    {
      date: '2026-09-03',
      ranking: [
        { name: '半导体', value: 0.0201 },
        { name: '人工智能', value: 0.0008 },
      ],
    },
  ],
  fetchedAt: 1_700_000_000_000,
  source: 'TSP RPS 轮动 · A 股研究数据',
  status: 'ok',
  dropped: 0,
} as const

function envelope(patch: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ ...okResult, ...patch }), { status: 200 })
}

function stubFetch(implementation: () => Promise<Response>) {
  const fetchMock = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>(implementation)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function render(symbol: string) {
  await act(async () => root.render(<SectorRotationPanel symbol={symbol} />))
  await act(async () => {})
}

async function changeSelect(label: string, value: string) {
  const select = container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)
  expect(select).not.toBeNull()
  await act(async () => {
    select!.value = value
    select!.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await act(async () => {})
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  stubFetch(async () => envelope())
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('SectorRotationPanel', () => {
  it('渲染 TSP 轮动矩阵的来源、更新时间、板块名称与涨幅', async () => {
    await render('600519.SS')

    expect(container.textContent).toContain('TSP RPS 轮动 · A 股研究数据')
    expect(container.textContent).toContain('更新于')
    expect(container.textContent).toContain('已更新')
    expect(container.textContent).toContain('2026-09-04')
    expect(container.textContent).toContain('人工智能')
    expect(container.textContent).toContain('+1.13%')
    expect(container.textContent).toContain('-0.42%')
    expect(container.textContent).toContain('共 2 列')
    expect(container.querySelector('table.data-table')).not.toBeNull()

    const up = container.querySelector('.value-up')
    expect(up?.textContent).toBe('+1.13%')
    expect(container.querySelector('.value-down')?.textContent).toBe('-0.42%')
  })

  it('标出接力上升的板块（相对上一交易日前进位次）', async () => {
    await render('600519.SS')

    // 人工智能：上一交易日第 2 位 → 最新交易日第 1 位，属于接力上升。
    const relay = [...container.querySelectorAll('[title]')].find((node) => node.textContent === '↑')
    expect(relay).toBeDefined()
    expect(relay!.getAttribute('title')).toContain('2026-09-03')
    expect(relay!.closest('td')?.textContent).toContain('人工智能')
    // 半导体在最新一列位次后退，不应带接力标记。
    const semiconductorCell = [...container.querySelectorAll('td')].find((cell) =>
      cell.textContent?.includes('半导体') && cell.textContent?.includes('-0.42%'),
    )
    expect(semiconductorCell?.textContent).not.toContain('↑')
  })

  it('空态显示暂无数据，不显示错误文案', async () => {
    stubFetch(async () => envelope({ records: [], status: 'empty', fetchedAt: null }))
    await render('600519.SS')

    expect(container.textContent).toContain('暂无轮动数据')
    expect(container.textContent).toContain('暂无数据')
    expect(container.textContent).not.toContain('轮动矩阵数据暂不可用')
    expect(container.textContent).not.toContain('未显示本地 fixture')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('错误态显式降级并可重试后读取成功', async () => {
    const fetchMock = vi
      .fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            records: [],
            fetchedAt: null,
            source: 'TSP RPS 轮动 · A 股研究数据',
            status: 'error',
            dropped: 0,
            error: 'TSP 接口请求失败',
          }),
          { status: 502 },
        ),
      )
      .mockResolvedValueOnce(envelope())
    vi.stubGlobal('fetch', fetchMock)
    await render('600519.SS')

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('轮动矩阵数据暂不可用')
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.textContent).toContain('错误')
    expect(container.textContent).not.toContain('人工智能')

    const retry = [...container.querySelectorAll('button')].find((button) => button.textContent === '重试')
    expect(retry).toBeDefined()
    await act(async () => retry!.click())
    await act(async () => {})

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).toContain('人工智能')
    expect(container.textContent).toContain('+1.13%')
  })

  it('partial 态显示丢弃告警且照常渲染已有列', async () => {
    stubFetch(async () => envelope({ status: 'partial', dropped: 3, warning: '已丢弃 3 条非法轮动记录' }))
    await render('600519.SS')

    expect(container.textContent).toContain('部分数据')
    expect(container.querySelector('[role="status"]')?.textContent).toContain('已丢弃 3 条非法轮动记录')
    expect(container.textContent).toContain('人工智能')
    expect(container.textContent).toContain('TSP RPS 轮动 · A 股研究数据')
  })

  it.each(['AAPL', '00700.HK'])('非 A 股交易品种 %s 显式不适用且不读 TSP', async (symbol) => {
    const fetchMock = stubFetch(async () => envelope())
    await render(symbol)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('不适用于当前交易品种')
    expect(container.textContent).toContain(symbol)
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.textContent).not.toContain('人工智能')
    expect(container.querySelector('select[aria-label="轮动维度"]')).toBeNull()
    expect(container.querySelector('select[aria-label="回看天数"]')).toBeNull()
  })

  it('切换回看天数后按新参数重新读取', async () => {
    const fetchMock = stubFetch(async () => envelope())
    await render('600519.SS')
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('days=12')

    await changeSelect('回看天数', '30')

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const url = String(fetchMock.mock.calls.at(-1)?.[0])
    expect(url).toContain('view=tsp-rotation')
    expect(url).toContain('days=30')
    expect(container.textContent).toContain('人工智能')
  })

  it('概念维度不请求行业层级，也不渲染层级选择', async () => {
    const fetchMock = stubFetch(async () => envelope())
    await render('600519.SS')

    const url = String(fetchMock.mock.calls.at(-1)?.[0])
    expect(url).toContain('kind=concept')
    expect(url).not.toContain('level')
    expect(container.querySelector('select[aria-label="行业层级"]')).toBeNull()
  })

  it('切到行业维度后出现层级选择，并把 kind 与 level 带进请求', async () => {
    const fetchMock = stubFetch(async () => envelope())
    await render('600519.SS')

    await changeSelect('轮动维度', 'industry')
    expect(container.querySelector('select[aria-label="行业层级"]')).not.toBeNull()
    let url = String(fetchMock.mock.calls.at(-1)?.[0])
    expect(url).toContain('kind=industry')
    expect(url).toContain('level=1')

    await changeSelect('行业层级', '2')
    url = String(fetchMock.mock.calls.at(-1)?.[0])
    expect(url).toContain('kind=industry')
    expect(url).toContain('level=2')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})
