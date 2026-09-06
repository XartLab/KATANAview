// @vitest-environment jsdom
// TSP 支撑面板的门控输入必须由注册表接上主组品种：接错时面板会永久停在「不适用」，
// 而面板自身的测试传 symbol 进去，看不出这层缺失。这里从注册表渲染，测可观察结果。
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderPanel, type PanelContext, type PanelInstance, type PanelType } from '../panel-registry'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

function context(mainSymbol: string): PanelContext {
  return {
    quotes: [],
    indices: [],
    news: [],
    predictions: [],
    groupQuotes: { A: mainSymbol, B: null, C: null, D: null },
    onSelect: vi.fn(),
    executionGateway: {},
  } as unknown as PanelContext
}

function instance(type: PanelType): PanelInstance {
  return { id: `${type}-1`, type, containerId: 'c1', group: null, config: {} } as PanelInstance
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ records: [], fetchedAt: 1, source: 'TSP', status: 'empty', dropped: 0 }), {
          status: 200,
        }),
    ),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe('TSP 面板的主组品种接线', () => {
  for (const type of ['screener', 'marketscan', 'concepts'] as const) {
    it(`${type} 面板在主组是 A 股时读取 TSP，非 A 股时显式不适用`, async () => {
      await act(async () => root.render(renderPanel(instance(type), context('600519.SS'), vi.fn())))
      await act(async () => {})
      expect(vi.mocked(fetch)).toHaveBeenCalled()
      expect(host.textContent).not.toContain('不适用于当前交易品种')

      vi.mocked(fetch).mockClear()
      await act(async () => root.render(renderPanel(instance(type), context('AAPL'), vi.fn())))
      await act(async () => {})
      expect(vi.mocked(fetch)).not.toHaveBeenCalled()
      expect(host.textContent).toContain('不适用于当前交易品种')
    })
  }
})
