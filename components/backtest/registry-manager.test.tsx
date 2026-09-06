// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RegistryManager } from './registry-manager'
import type { VbtFactor, VbtStrategy } from '@/lib/vbt-client'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

const baseFactor: VbtFactor = {
  id: 'ema_slope',
  name: 'EMA Slope',
  category: 'trend',
  description: 'EMA slope factor',
  expression: 'sma(close, window)',
  inputs: ['close'],
  params: [{ name: 'window', type: 'int', default: 20, min: 2, max: 500 }],
  direction: 'higher_is_better',
  normalization: 'none',
  status: 'active',
  provenance: 'user',
  version: 3,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const baseStrategy: VbtStrategy = {
  id: 'trend_follow',
  name: 'Trend Follow',
  description: '',
  factor_ids: ['ema_slope'],
  weights: { ema_slope: 1 },
  params: [],
  entry_expression: 'score > 0.5',
  exit_expression: 'score < 0',
  status: 'draft',
  provenance: 'user',
  version: 1,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const vbtClientMocks = vi.hoisted(() => ({
  fetchVbtFactors: vi.fn(),
  fetchVbtStrategies: vi.fn(),
  updateVbtFactor: vi.fn(),
  createVbtFactor: vi.fn(),
  updateVbtStrategy: vi.fn(),
  createVbtStrategy: vi.fn(),
  archiveVbtFactor: vi.fn(),
  archiveVbtStrategy: vi.fn(),
}))

vi.mock('@/lib/vbt-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/vbt-client')>('@/lib/vbt-client')
  return { ...actual, ...vbtClientMocks }
})

let host: HTMLDivElement
let root: Root
let queryClient: QueryClient

function setNativeValue(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const proto = Object.getPrototypeOf(el)
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  setter?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

function findParamsTextarea(): HTMLTextAreaElement {
  const label = Array.from(host.querySelectorAll('label')).find((l) => l.textContent?.includes('参数 JSON'))
  const field = label?.querySelector('textarea')
  if (!field) throw new Error('params JSON textarea not found')
  return field
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  vbtClientMocks.fetchVbtFactors.mockResolvedValue([baseFactor])
  vbtClientMocks.fetchVbtStrategies.mockResolvedValue([baseStrategy])
  vbtClientMocks.updateVbtFactor.mockResolvedValue({ ...baseFactor, version: 4 })
  vbtClientMocks.createVbtFactor.mockResolvedValue({ ...baseFactor, id: 'new_factor', version: 1 })
  vbtClientMocks.updateVbtStrategy.mockResolvedValue({ ...baseStrategy, version: 2 })
  vbtClientMocks.archiveVbtFactor.mockResolvedValue({ ...baseFactor, status: 'archived' })
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.clearAllMocks()
})

async function flush(times = 10) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

async function renderManager() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <RegistryManager />
      </QueryClientProvider>,
    )
  })
  // let the initial queries resolve
  await flush()
}

describe('RegistryManager server state', () => {
  it('loads factors via query and renders the record', async () => {
    await renderManager()
    expect(host.textContent).toContain('EMA Slope')
    expect(vbtClientMocks.fetchVbtFactors).toHaveBeenCalledTimes(1)
  })

  it('blocks save and shows no false success message when params JSON is invalid', async () => {
    await renderManager()

    const selectButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('EMA Slope'))
    expect(selectButton).toBeTruthy()
    await act(async () => selectButton!.click())

    const paramsField = findParamsTextarea()
    await act(async () => setNativeValue(paramsField, '{ this is not valid json'))

    const saveButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('保存版本'))
    expect(saveButton).toBeTruthy()
    await act(async () => saveButton!.click())
    await flush()

    expect(vbtClientMocks.updateVbtFactor).not.toHaveBeenCalled()
    expect(host.textContent).not.toContain('已保存')
    expect(host.textContent?.toLowerCase()).toMatch(/json|无效|格式/)
  })

  it('submits the parsed value the operator entered when JSON is valid', async () => {
    await renderManager()

    const selectButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('EMA Slope'))
    await act(async () => selectButton!.click())

    const paramsField = findParamsTextarea()
    const edited = JSON.stringify([{ name: 'window', type: 'int', default: 30, min: 2, max: 500 }])
    await act(async () => setNativeValue(paramsField, edited))

    const saveButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('保存版本'))
    await act(async () => saveButton!.click())
    await flush()

    expect(vbtClientMocks.updateVbtFactor).toHaveBeenCalledTimes(1)
    const [, payload] = vbtClientMocks.updateVbtFactor.mock.calls[0]
    expect(payload.params).toEqual([{ name: 'window', type: 'int', default: 30, min: 2, max: 500 }])
  })
})
