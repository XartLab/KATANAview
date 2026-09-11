import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLocalStorageSaveLoadAdapter, removeWorkspaceLayouts } from './localStorageSaveLoad'

type TestStorage = Storage & { data: Map<string, string> }

function storage(): TestStorage {
  const data = new Map<string, string>()
  return {
    data,
    get length() { return data.size },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  } as TestStorage
}

let store: TestStorage

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('localStorage save/load adapter', () => {
  it('round-trips charts and all template families', async () => {
    store = storage()
    vi.stubGlobal('localStorage', store)
    const adapter = createLocalStorageSaveLoadAdapter('katana', { workspaceId: 'w1' })
    const chartId = await adapter.saveChart({ name: 'layout', symbol: 'AAPL', resolution: '5', content: '{"x":1}' })
    await adapter.saveStudyTemplate({ name: 'study', content: '{"length":20}' })
    await adapter.saveDrawingTemplate('LineTool', 'drawing', '{"color":"var(--tv-blue)"}')
    await adapter.saveChartTemplate('chart', { pane: 2 })

    expect(await adapter.getChartContent(chartId)).toBe('{"x":1}')
    expect(await adapter.getAllStudyTemplates()).toEqual([{ name: 'study' }])
    expect(await adapter.getStudyTemplateContent({ name: 'study' })).toBe('{"length":20}')
    expect(await adapter.getDrawingTemplates('LineTool')).toEqual(['drawing'])
    expect(await adapter.loadDrawingTemplate('LineTool', 'drawing')).toContain('var(--tv-blue)')
    expect(await adapter.getAllChartTemplates()).toEqual(['chart'])
    expect(await adapter.getChartTemplateContent('chart')).toEqual({ content: { pane: 2 } })
  })

  it('rejects quota errors and reports them through onError', async () => {
    store = storage()
    vi.stubGlobal('localStorage', store)
    const error = new DOMException('quota', 'QuotaExceededError')
    const onError = vi.fn()
    vi.spyOn(store, 'setItem').mockImplementation(() => { throw error })
    const adapter = createLocalStorageSaveLoadAdapter('katana', { workspaceId: 'w1', onError })

    await expect(adapter.saveChart({ name: 'layout', symbol: 'AAPL', resolution: '5', content: '{}' })).rejects.toBe(error)
    expect(onError).toHaveBeenCalledWith(error)
  })

  it('returns defaults and reports corrupt JSON without deleting the blob', async () => {
    store = storage()
    vi.stubGlobal('localStorage', store)
    const key = 'katana.tv.w1.charts'
    store.setItem(key, '{not-json')
    const onError = vi.fn()
    const adapter = createLocalStorageSaveLoadAdapter('katana', { workspaceId: 'w1', onError })

    expect(await adapter.getAllCharts()).toEqual([])
    expect(store.getItem(key)).toBe('{not-json')
    expect(onError).toHaveBeenCalledOnce()
  })

  it('isolates workspace keys and removes only the selected workspace', async () => {
    store = storage()
    vi.stubGlobal('localStorage', store)
    const one = createLocalStorageSaveLoadAdapter('katana', { workspaceId: 'one' })
    const two = createLocalStorageSaveLoadAdapter('katana', { workspaceId: 'two' })
    await one.saveStudyTemplate({ name: 'one', content: '{}' })
    await two.saveStudyTemplate({ name: 'two', content: '{}' })

    removeWorkspaceLayouts('katana', 'one')

    expect(await one.getAllStudyTemplates()).toEqual([])
    expect(await two.getAllStudyTemplates()).toEqual([{ name: 'two' }])
  })

  it('migrates an unversioned v0 payload on read and stores version 1 envelopes', async () => {
    store = storage()
    vi.stubGlobal('localStorage', store)
    const key = 'katana.tv.w1.charts'
    const old = [{ id: 'old', name: 'old', symbol: 'AAPL', resolution: '1D', timestamp: 1, content: '{}' }]
    store.setItem(key, JSON.stringify(old))
    const adapter = createLocalStorageSaveLoadAdapter('katana', { workspaceId: 'w1' })

    expect(await adapter.getAllCharts()).toEqual([{ id: 'old', name: 'old', symbol: 'AAPL', resolution: '1D', timestamp: 1 }])
    expect(JSON.parse(store.getItem(key) ?? '').schemaVersion).toBe(1)
    await adapter.saveChartTemplate('new', { kind: 'line' })
    expect(JSON.parse(store.getItem('katana.tv.w1.chartTemplates') ?? '').schemaVersion).toBe(1)
  })
})
