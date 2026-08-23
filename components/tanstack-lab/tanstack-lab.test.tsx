// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/tanstack-ai/route'
import { ContentAiLab } from './content-ai-lab'
import { DataStateLab, loadLabQuote, type QuoteLoader, type QuoteSnapshot } from './data-state-lab'
import { HeadlessUiLab } from './headless-ui-lab'
import { LabErrorBoundary } from './product-card'

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(globalThis, 'ResizeObserver', {
  configurable: true,
  value: TestResizeObserver,
})

const successfulQuote: QuoteSnapshot = {
  source: 'tdx',
  fetchedAt: 1_780_000_000_000,
  marketOpen: true,
  quotes: [{ symbol: '600519.SS', name: '贵州茅台', price: 1_588.88 }],
}

function renderDataState(loader: QuoteLoader) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <DataStateLab quoteLoader={loader} />
    </QueryClientProvider>,
  )
}

function product(container: HTMLElement, name: string): HTMLElement {
  const card = container.querySelector<HTMLElement>(`[data-product="${name}"]`)
  if (!card) throw new Error(`Missing ${name} product card`)
  return card
}

function FailingCapability(): never {
  throw new Error('v0 capability failed')
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('TanStack data and state contracts', () => {
  it('keeps quote failures honest and retries the real Query path', async () => {
    const loader = vi.fn<QuoteLoader>()
      .mockRejectedValueOnce(new Error('aquote upstream unavailable'))
      .mockResolvedValueOnce(successfulQuote)
    const { container } = renderDataState(loader)

    expect((await within(product(container, 'Query')).findByRole('alert')).textContent).toContain('upstream unavailable')
    expect(product(container, 'Query').dataset.runtimeStatus).toBe('error')

    fireEvent.click(within(product(container, 'Query')).getByRole('button', { name: '重试行情' }))
    await waitFor(() => expect(product(container, 'Query').dataset.runtimeStatus).toBe('ready'))
    expect(within(product(container, 'Query')).getByText(/TDX/).textContent).toContain('TDX')
    expect(loader).toHaveBeenCalledTimes(2)
  })
  it('rejects malformed quote payloads and does not render non-finite prices', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      fetchedAt: 1_780_000_000_000,
      marketOpen: true,
      quotes: [{ symbol: '600519.SS', price: 1_588.88 }],
    })))
    await expect(loadLabQuote()).rejects.toThrow('行情响应格式无效')

    const invalidPrice: QuoteSnapshot = {
      ...successfulQuote,
      quotes: [{ symbol: '600519.SS', price: Number.POSITIVE_INFINITY }],
    }
    const { container } = renderDataState(async () => invalidPrice)
    await waitFor(() => expect(product(container, 'Query').dataset.runtimeStatus).toBe('ready'))
    expect(within(product(container, 'Query')).getByText('报价字段不可用')).toBeTruthy()
  })


  it('updates Store selectors and DB live queries without touching terminal state', async () => {
    const { container } = renderDataState(async () => successfulQuote)
    await waitFor(() => expect(product(container, 'DB').dataset.runtimeStatus).toBe('ready'))

    fireEvent.click(within(product(container, 'Store')).getByRole('button', { name: '切换 selector' }))
    expect(within(product(container, 'Store')).getByTestId('store-symbol').textContent).toBe('300750.SZ')

    fireEvent.click(within(product(container, 'DB')).getByRole('button', { name: '更新 collection' }))
    await waitFor(() => expect(within(product(container, 'DB')).getByTestId('db-pinned').textContent).toBe('PINNED'))
  })

  it('isolates an unstable capability failure from sibling lab content', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { container } = render(
      <div>
        <span>healthy sibling</span>
        <LabErrorBoundary label="DB"><FailingCapability /></LabErrorBoundary>
      </div>,
    )

    expect(within(product(container, 'DB')).getByRole('alert').textContent).toContain('v0 capability failed')
    expect(product(container, 'DB').dataset.runtimeStatus).toBe('error')
    expect(within(container).getByText('healthy sibling')).toBeTruthy()
  })
})

describe('TanStack headless interaction contracts', () => {
  it('sorts rows, rejects invalid form values, and accepts a valid value', async () => {
    const { container } = render(<HeadlessUiLab />)
    const table = product(container, 'Table')
    fireEvent.click(within(table).getByRole('button', { name: /名义金额/ }))
    fireEvent.click(within(table).getByRole('button', { name: /名义金额/ }))
    expect(within(table).getAllByTestId('table-row')[0]?.textContent).toContain('300750.SZ')

    const form = product(container, 'Form')
    fireEvent.click(within(form).getByRole('button', { name: '校验并提交' }))
    expect((await within(form).findByRole('alert')).textContent).toContain('大于 0')
    expect(within(form).queryByText(/已提交/)).toBeNull()
    fireEvent.change(within(form).getByLabelText('名义金额'), { target: { value: '1e999' } })
    fireEvent.click(within(form).getByRole('button', { name: '校验并提交' }))
    expect((await within(form).findByRole('alert')).textContent).toContain('有效且大于 0')
    expect(within(form).queryByText(/已提交/)).toBeNull()


    fireEvent.change(within(form).getByLabelText('名义金额'), { target: { value: '250000' } })
    fireEvent.click(within(form).getByRole('button', { name: '校验并提交' }))
    await waitFor(() => expect(within(form).getByText(/已提交 250000/)).toBeTruthy())
  })

  it('ignores hotkeys in inputs, debounces locally, and mounts only a virtual window', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 640,
      height: 224,
      top: 0,
      left: 0,
      right: 640,
      bottom: 224,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    const { container } = render(<HeadlessUiLab />)
    const hotkeys = product(container, 'Hotkeys')

    fireEvent.keyDown(document, { code: 'KeyL', key: 'L', shiftKey: true })
    expect(within(hotkeys).getByTestId('hotkey-count').textContent).toBe('1')
    const guardedInput = within(hotkeys).getByLabelText('输入保护验证')
    guardedInput.focus()
    fireEvent.keyDown(guardedInput, { code: 'KeyL', key: 'L', shiftKey: true })
    expect(within(hotkeys).getByTestId('hotkey-count').textContent).toBe('1')

    const virtual = product(container, 'Virtual')
    await waitFor(() => {
      expect(Number(within(virtual).getByTestId('virtual-count').textContent)).toBeGreaterThan(0)
    })
    const mounted = Number(within(virtual).getByTestId('virtual-count').textContent)
    expect(mounted).toBeLessThan(100)
    expect(within(virtual).getAllByTestId('virtual-row')).toHaveLength(mounted)

    vi.useFakeTimers()
    const pacer = product(container, 'Pacer')
    fireEvent.change(within(pacer).getByLabelText('本地筛选输入'), { target: { value: '300750' } })
    expect(within(pacer).getByTestId('pacer-output').textContent).toBe('600519')
    await act(async () => { await vi.advanceTimersByTimeAsync(301) })
    expect(within(pacer).getByTestId('pacer-output').textContent).toBe('300750')
  })
})

describe('TanStack content and AI contracts', () => {
  it('renders deterministic chart, Markdown, and highlighted tokens', () => {
    const { container } = render(<ContentAiLab />)
    expect(product(container, 'Charts').querySelector('svg')).toBeTruthy()
    expect(within(product(container, 'Markdown')).getByText('Provenance contract')).toBeTruthy()
    expect(within(product(container, 'Highlight')).getByTestId('highlight-output').innerHTML).toContain('th-keyword')
    expect(product(container, 'Devtools').dataset.runtimeStatus).toBe('pending')
  })

  it('streams the protocol-only route through the TanStack AI React client', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      return POST(new Request('http://localhost/api/tanstack-ai', {
        method: 'POST',
        headers: init?.headers,
        body: init?.body,
      }))
    })
    const { container } = render(<ContentAiLab />)
    const ai = product(container, 'AI')

    fireEvent.click(within(ai).getByRole('button', { name: '验证协议边界' }))
    await waitFor(() => expect(within(ai).getByTestId('ai-transcript').textContent).toContain('不是模型推理'))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('rejects malformed AI input and labels successful SSE as protocol-only', async () => {
    const malformedJson = await POST(new Request('http://localhost/api/tanstack-ai', {
      method: 'POST',
      body: '{not-json',
    }))
    expect(malformedJson.status).toBe(400)
    await expect(malformedJson.json()).resolves.toEqual({ error: '请求体必须是 JSON' })

    const invalidBodies = [
      null,
      { messages: [] },
      { messages: [null] },
      { messages: [{ role: 'user' }] },
    ]
    for (const body of invalidBodies) {
      const invalid = await POST(new Request('http://localhost/api/tanstack-ai', {
        method: 'POST',
        body: JSON.stringify(body),
      }))
      expect(invalid.status).toBe(400)
    }

    const response = await POST(new Request('http://localhost/api/tanstack-ai', {
      method: 'POST',
      body: JSON.stringify({ messages: [{ role: 'user', content: 'compatibility' }] }),
    }))
    expect(response.headers.get('X-Katana-AI-Mode')).toBe('protocol-only')
    const stream = await response.text()
    expect(stream).toContain('TEXT_MESSAGE_CONTENT')
    expect(stream).toContain('不是模型推理')
  })
})
