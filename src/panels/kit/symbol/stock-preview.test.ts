// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { createStockPreview, previewPosition, type StockPreviewRequest } from './stock-preview'

const request = (patch: Partial<StockPreviewRequest> = {}): StockPreviewRequest => ({
  symbol: 'B.XSHE',
  symbols: ['A.XSHG', 'B.XSHE', 'C.XSHE'],
  name: '自选',
  source: 'w1',
  widget: 'w1',
  linked: true,
  ...patch,
})

describe('个股预览的状态（#2985）', () => {
  it('打开：记下请求、先看哪只与来源的顺序；重复的代码只留第一次', () => {
    const preview = createStockPreview()
    expect(preview.open(request({ symbols: ['A.XSHG', 'B.XSHE', 'A.XSHG', 'C.XSHE'] }))).toBe(true)
    expect(preview.get()).toMatchObject({ symbol: 'B.XSHE', symbols: ['A.XSHG', 'B.XSHE', 'C.XSHE'], serial: 1 })
  })

  it('品种不是非空字符串时不开、不动已开的（照 TSP 的 openStockPreview 返回 false）', () => {
    const preview = createStockPreview()
    preview.open(request())
    expect(preview.open(request({ symbol: '' }))).toBe(false)
    expect(preview.get()?.symbol).toBe('B.XSHE')
  })

  it('翻页只换品种；来源刷新只认同一个来源，顺序没变不通知', () => {
    const preview = createStockPreview()
    const listener = vi.fn()
    preview.subscribe(listener)
    preview.open(request())
    preview.go('C.XSHE')
    expect(preview.get()?.symbol).toBe('C.XSHE')
    preview.update('别的面板', ['X.XSHG'])
    expect(preview.get()?.symbols).toEqual(['A.XSHG', 'B.XSHE', 'C.XSHE'])
    const before = listener.mock.calls.length
    preview.update('w1', ['A.XSHG', 'B.XSHE', 'C.XSHE'])
    expect(listener.mock.calls.length).toBe(before)
    preview.update('w1', ['C.XSHE', 'A.XSHG'])
    expect(preview.get()?.symbols).toEqual(['C.XSHE', 'A.XSHG'])
    expect(preview.get()?.symbol).toBe('C.XSHE')
  })

  it('关掉时把最后看的那只回给来源；没开着关不做事', () => {
    const preview = createStockPreview()
    const onReturn = vi.fn()
    preview.close()
    preview.open(request({ onReturn }))
    preview.go('A.XSHG')
    preview.close()
    expect(preview.get()).toBeNull()
    expect(onReturn).toHaveBeenCalledWith('A.XSHG')
  })

  it('开着时从另一处再开：换成新请求，入场动效的序号加一', () => {
    const preview = createStockPreview()
    preview.open(request())
    preview.open(request({ symbol: 'A.XSHG', source: 'w2' }))
    expect(preview.get()).toMatchObject({ symbol: 'A.XSHG', serial: 2, request: { source: 'w2' } })
  })
})

describe('位置', () => {
  it('第几只、上一只与下一只；到头是 null（不循环）', () => {
    expect(previewPosition(['A', 'B', 'C'], 'A')).toEqual({ index: 0, total: 3, previous: null, next: 'B' })
    expect(previewPosition(['A', 'B', 'C'], 'C')).toEqual({ index: 2, total: 3, previous: 'B', next: null })
  })

  it('来源刷新后按代码重新定位，不按下标；被刷出列表的是 null', () => {
    expect(previewPosition(['C', 'A', 'B'], 'B')).toMatchObject({ index: 2, previous: 'A', next: null })
    expect(previewPosition(['A', 'C'], 'B')).toBeNull()
  })
})
