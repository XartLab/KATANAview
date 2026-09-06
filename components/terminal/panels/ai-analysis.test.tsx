// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Quote } from '@/lib/market-data'
import { AiAnalysisPanel } from './ai-analysis'

let container: HTMLDivElement
let root: Root

const A_SHARE_QUOTE: Quote = {
  symbol: '600519.SS',
  name: '贵州茅台',
  market: 'SSE',
  price: 1_480.5,
  prevClose: 1_460,
  open: 1_465,
  high: 1_492,
  low: 1_458,
  volume: 3_120_000,
  universe: 'cn',
}

const US_QUOTE: Quote = { ...A_SHARE_QUOTE, symbol: 'AAPL', name: '苹果', market: 'NASDAQ', universe: 'us' }

const PROVENANCE = JSON.stringify({
  type: 'provenance',
  source: 'TSP 轮动 AI 分析 · A 股研究数据',
  fetchedAt: 1_700_000_000_000,
  dimension: 'concept',
  days: 12,
  level: null,
})
const META = JSON.stringify({ type: 'meta', days: 12, summary: '近 12 日概念轮动矩阵，覆盖 86 个概念' })

const encoder = new TextEncoder()

/** 手动推送的 NDJSON 流：测试自己控制节奏，观察逐事件增量渲染。 */
function openStream() {
  let streamController!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller
    },
  })
  const fetchMock = vi.fn(
    async (_input: URL | RequestInfo, _init?: RequestInit) =>
      new Response(body, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return {
    fetchMock,
    async push(line: string) {
      streamController.enqueue(encoder.encode(`${line}\n`))
      await flush()
    },
    async close() {
      streamController.close()
      await flush()
    },
  }
}

async function flush() {
  await act(async () => {})
  await act(async () => {})
}

function button(text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find((node) => node.textContent?.trim() === text)
}

async function generate() {
  await act(async () => root.render(<AiAnalysisPanel quote={A_SHARE_QUOTE} />))
  await flush()
  await act(async () => button('生成分析')!.click())
  await flush()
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

describe('AiAnalysisPanel · A 股轮动 AI 流式分析', () => {
  it('不在挂载时自动发起分析，点击后才读代理', async () => {
    const stream = openStream()
    await act(async () => root.render(<AiAnalysisPanel quote={A_SHARE_QUOTE} />))
    await flush()

    expect(stream.fetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('不会自动发起')

    await act(async () => button('生成分析')!.click())
    await flush()

    expect(stream.fetchMock).toHaveBeenCalledTimes(1)
    expect(stream.fetchMock.mock.calls[0]?.[0]).toBe('/api/data-management?view=tsp-rotation-analysis')
    const init = stream.fetchMock.mock.calls[0]?.[1]
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ kind: 'concept', days: 12 })
    expect(container.textContent).toContain('分析中')
  })

  it('行业维度带上层级参数，回看天数按选择发送', async () => {
    const stream = openStream()
    await act(async () => root.render(<AiAnalysisPanel quote={A_SHARE_QUOTE} />))
    await flush()

    const dimension = container.querySelector<HTMLSelectElement>('select[aria-label="轮动维度"]')!
    await act(async () => {
      dimension.value = 'industry'
      dimension.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const lookback = container.querySelector<HTMLSelectElement>('select[aria-label="回看天数"]')!
    await act(async () => {
      lookback.value = '30'
      lookback.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => button('生成分析')!.click())
    await flush()

    expect(JSON.parse(String(stream.fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      kind: 'industry',
      days: 30,
      level: 1,
    })
  })

  it('逐个 delta 增量渲染：流未结束就能读到已生成片段', async () => {
    const stream = openStream()
    await generate()

    await stream.push(PROVENANCE)
    await stream.push(JSON.stringify({ type: 'delta', content: '第一段：新能源接力。' }))

    expect(container.querySelector('pre')?.textContent).toBe('第一段：新能源接力。')
    expect(container.textContent).toContain('分析中')
    expect(container.textContent).not.toContain('已完成')

    await stream.push(JSON.stringify({ type: 'delta', content: '第二段：资金回流白酒。' }))

    expect(container.querySelector('pre')?.textContent).toBe('第一段：新能源接力。第二段：资金回流白酒。')
    expect(container.textContent).not.toContain('已完成')
  })

  it('done 收尾进入 ok：显示已完成、来源、更新时间与矩阵摘要', async () => {
    const stream = openStream()
    await generate()

    await stream.push(PROVENANCE)
    await stream.push(META)
    await stream.push(JSON.stringify({ type: 'delta', content: '概念轮动进入扩散期。' }))
    await stream.push(JSON.stringify({ type: 'done' }))
    await stream.close()

    expect(container.textContent).toContain('已完成')
    expect(container.textContent).toContain('TSP 轮动 AI 分析 · A 股研究数据')
    expect(container.textContent).toContain('更新于')
    expect(container.textContent).not.toContain('更新于 —')
    expect(container.textContent).toContain('近 12 日概念轮动矩阵，覆盖 86 个概念')
    expect(container.textContent).toContain('回看 12 日')
    expect(container.querySelector('pre')?.textContent).toBe('概念轮动进入扩散期。')
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(button('生成分析')).toBeDefined()
  })

  it('流中断（无 done）保留已接收正文并进入部分数据', async () => {
    const stream = openStream()
    await generate()

    await stream.push(PROVENANCE)
    await stream.push(JSON.stringify({ type: 'delta', content: '半段结论：' }))
    await stream.push(JSON.stringify({ type: 'delta', content: '锂电领涨。' }))
    await stream.close()

    expect(container.textContent).toContain('部分数据')
    expect(container.textContent).not.toContain('已完成')
    expect(container.querySelector('pre')?.textContent).toBe('半段结论：锂电领涨。')
    expect(container.querySelector('[role="status"]')?.textContent).toContain('已中断')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('非法行只计丢弃不使整条流失败，最终为部分数据', async () => {
    const stream = openStream()
    await generate()

    await stream.push(PROVENANCE)
    await stream.push('not json')
    await stream.push(JSON.stringify({ type: 'delta', content: '有效结论仍然渲染。' }))
    await stream.push(JSON.stringify({ type: 'unknown' }))
    await stream.push(JSON.stringify({ type: 'done' }))
    await stream.close()

    expect(container.querySelector('pre')?.textContent).toBe('有效结论仍然渲染。')
    expect(container.textContent).toContain('已丢弃 2 条')
    expect(container.textContent).toContain('部分数据')
    expect(container.textContent).not.toContain('已完成')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('干净流但无正文显示暂无内容，且与错误态区分', async () => {
    const stream = openStream()
    await generate()

    await stream.push(PROVENANCE)
    await stream.push(META)
    await stream.push(JSON.stringify({ type: 'done' }))
    await stream.close()

    expect(container.textContent).toContain('分析未产生内容')
    expect(container.textContent).toContain('暂无内容')
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.querySelector('pre')).toBeNull()
    expect(container.textContent).not.toContain('未显示本地 fixture')
  })

  it('代理 502 显式降级：不回落 fixture，可重试', async () => {
    const fetchMock = vi.fn(
      async (_input: URL | RequestInfo, _init?: RequestInit) =>
        new Response(JSON.stringify({ error: 'TSP 轮动分析上游不可用' }), { status: 502 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await generate()

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('轮动 AI 分析暂不可用')
    expect(container.textContent).toContain('TSP 轮动分析上游不可用')
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.textContent).toContain('错误')
    expect(container.querySelector('pre')).toBeNull()
    expect(container.textContent).not.toContain('目标价')

    await act(async () => button('重试')!.click())
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('上游 error 事件但已有正文：保留正文并降级为部分数据', async () => {
    const stream = openStream()
    await generate()

    await stream.push(PROVENANCE)
    await stream.push(JSON.stringify({ type: 'delta', content: '已生成的一半。' }))
    await stream.push(JSON.stringify({ type: 'error', message: '上游模型超时' }))
    await stream.close()

    expect(container.querySelector('pre')?.textContent).toBe('已生成的一半。')
    expect(container.textContent).toContain('部分数据')
    expect(container.textContent).toContain('上游模型超时')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })
})

describe('AiAnalysisPanel · 非 A 股交易品种', () => {
  it('显式不适用：不发任何请求，只保留标注为 fixture 的评分', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await act(async () => root.render(<AiAnalysisPanel quote={US_QUOTE} />))
    await flush()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('不适用于当前交易品种')
    expect(container.textContent).toContain('SYNTHETIC FIXTURE')
    expect(container.textContent).toContain('目标价')
    expect(container.textContent).toContain('关键因子')
    expect(button('生成分析')).toBeUndefined()
    expect(container.querySelector('select[aria-label="轮动维度"]')).toBeNull()
    expect(container.querySelector('select[aria-label="回看天数"]')).toBeNull()
  })
})
