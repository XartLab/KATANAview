// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { lastCloseOf, noteLastClose } from './last-close'

const legend = (close: number, latest = true, precision = 1) =>
  ({
    latest,
    precision,
    volume24h: null,
    bar: { time: 0, open: close, high: close, low: close, close, volume: 1 },
  }) as Parameters<typeof noteLastClose>[1]

afterEach(() => noteLastClose('c1', null))

describe('每张图最后一根的收盘价', () => {
  it('图例读到最后一根时记下收盘价与精度', () => {
    noteLastClose('c1', legend(107_738.5))
    expect(lastCloseOf('c1')).toEqual({ close: 107_738.5, precision: 1 })
    noteLastClose('c1', legend(107_740))
    expect(lastCloseOf('c1')?.close).toBe(107_740)
  })

  it('十字线停在历史某一根上时不更新：头上的价是最后一根，不是鼠标指的那根', () => {
    noteLastClose('c1', legend(100))
    noteLastClose('c1', legend(5, false))
    expect(lastCloseOf('c1')?.close).toBe(100)
  })

  it('没有读数（没品种、数据没来、图卸掉）清掉', () => {
    noteLastClose('c1', legend(100))
    noteLastClose('c1', null)
    expect(lastCloseOf('c1')).toBeNull()
  })

  it('每张图各记各的', () => {
    noteLastClose('c1', legend(1))
    noteLastClose('c2', legend(2))
    expect(lastCloseOf('c1')?.close).toBe(1)
    expect(lastCloseOf('c2')?.close).toBe(2)
    noteLastClose('c2', null)
  })
})

describe('换了品种、还没有新数据', () => {
  it('旧品种的价不再给：没有报价就没有价格', () => {
    noteLastClose('s1', { latest: true, bar: { close: 3583.4 } as never, precision: 1 }, 'XAUUSDT-PERP.OKX')
    expect(lastCloseOf('s1', 'XAUUSDT-PERP.OKX')?.close).toBe(3583.4)
    expect(lastCloseOf('s1', '600519.XSHG')).toBeNull()
    noteLastClose('s1', null)
  })
})
