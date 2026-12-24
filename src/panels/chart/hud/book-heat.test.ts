// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartPrimitive, DepthSnapshot, PrimitiveScope } from '@katanaview/chart'
import { createRemoteSource } from '@katanaview/market/wire/remote'
import { describe, expect, it, vi } from 'vite-plus/test'
import { simInfo, simWire } from '../../../connections/service/test-service'
import { attachBookHeat } from './book-heat'
import { BookHeat, HISTORY_MS, LEVELS, SAMPLE_MS } from './book-heat-layer'

const end = Date.UTC(2026, 0, 5, 3)
const symbol = 'SIM1USDT-PERP.SIM'
const sample = (time: number, amount = 1): DepthSnapshot => ({ time, bids: [{ price: 100, amount }], asks: [] })

function paint(layer: ChartPrimitive, zoom = 1, offset = 0) {
  const cells: { left: number; top: number; width: number; height: number; alpha: number; color: string }[] = []
  const ctx = {
    save() {},
    restore() {},
    globalAlpha: 1,
    fillStyle: '',
    fillRect(left: number, top: number, width: number, height: number) {
      cells.push({ left, top, width, height, alpha: this.globalAlpha, color: this.fillStyle })
    },
  }
  layer.draw?.({
    ctx,
    dpr: 2,
    width: 200,
    height: 200,
    bars: Array.from({ length: 16 }, (_, index) => ({ time: end - (15 - index) * 60_000 })),
    options: { intervalMs: 60_000, colors: { bid: 'blue', ask: 'red' }, priceScale: { mode: 'normal' } },
    x: (index: number) => zoom * (index - 14) * 60 - offset,
    y: (price: number) => 100 - (price - 100) * 10 * zoom,
    priceAt: (y: number) => 100 + (100 - y) / (10 * zoom),
  } as unknown as PrimitiveScope)
  return cells
}

describe('主图订单簿热力（#838）', () => {
  it('只画收到的一本，按采样时刻、价格、缩放平移和像素比对齐，买卖共用挂单量色阶', () => {
    const heat = new BookHeat(1)
    expect(heat.primitive.layer).toBe('bottom')
    heat.depth({ ...sample(end + 500), asks: [{ price: 102, amount: 5 }], snapshot: true })
    const cells = paint(heat.primitive)
    expect(cells).toMatchObject([
      { left: 121, top: 190, width: 2, height: 20, color: 'blue' },
      { left: 121, top: 150, width: 2, height: 20, color: 'red' },
      { left: 368, top: 190, width: 32, height: 20, color: 'blue' },
      { left: 241, top: 150, width: 159, height: 20, color: 'red' },
    ])
    expect(cells[0].alpha).toBeLessThan(cells[1].alpha)
    expect(paint(heat.primitive, 2, 10)[1]).toMatchObject({ left: 222, top: 100, width: 4, height: 40 })
    expect(paint(heat.primitive, 1, 70)).toEqual([])
  })

  it('右侧条形只取最新实测盘口，按同屏最大单档归一。历史、移出末根、无留白和断流不画条', () => {
    const heat = new BookHeat(1)
    heat.history([sample(end - 30_000, 500)])
    expect(paint(heat.primitive)).toHaveLength(1)
    heat.depth({ ...sample(end, 2), snapshot: true })
    heat.depth({ ...sample(end + SAMPLE_MS, 1), snapshot: true })
    const now = paint(heat.primitive)
    expect(now).toHaveLength(4)
    expect(now.at(-1)).toMatchObject({ left: 241, top: 190, width: 159, color: 'blue' })
    expect(paint(heat.primitive, 2).every(({ width }) => width === 4)).toBe(true)
    heat.reset()
    heat.depth({ ...sample(end - SAMPLE_MS), snapshot: true })
    expect(paint(heat.primitive)).toHaveLength(1)
    heat.reset()
    expect(paint(heat.primitive)).toEqual([])
  })

  it('先订后补，同秒以实时为准，增量绝对量与撤单不回写旧秒，过期或断流后清空', () => {
    const heat = new BookHeat(1)
    const layer = heat.primitive
    heat.depth({ ...sample(end, 2), snapshot: true })
    heat.history([sample(end - 30_000, 4), sample(end, 30)])
    const [past, live] = paint(layer)
    expect(past.left).toEqual(60)
    expect(live.alpha).toBeLessThan(past.alpha)
    heat.depth({ ...sample(end, 0), snapshot: false })
    expect(paint(layer)).toEqual([past])
    heat.depth({ ...sample(end + HISTORY_MS, 0), snapshot: false })
    expect(paint(layer)).toEqual([])
    heat.reset()
    heat.depth({ ...sample(end), snapshot: false })
    expect(paint(layer)).toEqual([])
  })

  it('盘口历史满窗缩小，同一像素取峰值，不按秒数叠亮', () => {
    const heat = new BookHeat(1)
    const history = Array.from({ length: HISTORY_MS / SAMPLE_MS }, (_, i) => ({
      time: end - HISTORY_MS + i * SAMPLE_MS,
      bids: Array.from({ length: LEVELS }, (_, j) => ({ price: 100 - j, amount: i + j + 1 })),
      asks: Array.from({ length: LEVELS }, (_, j) => ({ price: 101 + j, amount: i + j + 1 })),
    }))
    heat.history(history)
    const cells = paint(heat.primitive, 0.001)
    // 覆盖 ±128 档，每档 0.02 个设备像素，中心两边各三行。
    expect(cells).toHaveLength(7)
    expect(cells.every((cell) => cell.left === 0 && cell.width === 1)).toBe(true)
    expect(new Set(cells.map((cell) => cell.top)).size).toBe(cells.length)
    expect(paint(heat.primitive, 0.001)).toEqual(cells)
    expect(paint(heat.primitive, 1)).not.toEqual(cells)
  })

  it('模拟行情线协议同时返回了真实整本和按秒历史', async () => {
    const { link, info } = simWire({ now: () => end, every: () => () => {} })
    const feed = createRemoteSource(link, info).feed!
    const api = { attachPrimitive: vi.fn((_layer: ChartPrimitive) => () => {}) }
    const report = vi.fn()
    const stop = attachBookHeat(api, feed, symbol, 0.01, end, report)!
    try {
      await vi.waitFor(() => expect(report).toHaveBeenLastCalledWith('both'))
    } finally {
      stop()
    }
  })

  it('缺盘口不挂层；断线撤掉已画挂单，晚到的旧历史、已释放订阅的回调不复活', async () => {
    const { link, info } = simWire({ now: () => end, every: () => () => {} })
    const feed = createRemoteSource(link, info).feed!
    const detach = vi.fn()
    const api = { attachPrimitive: vi.fn((_layer: ChartPrimitive) => detach) }
    const report = vi.fn()
    const missing = createRemoteSource(link, simInfo(['depth', 'depthHistory'])).feed!
    attachBookHeat(api, missing, symbol, 1, end, report)
    expect(report).toHaveBeenLastCalledWith('missing')
    expect(api.attachPrimitive).not.toHaveBeenCalled()
    let resolve!: (books: DepthSnapshot[]) => void
    const pending = new Promise<DepthSnapshot[]>((done) => {
      resolve = done
    })
    const history = vi.spyOn(feed, 'getDepthHistory').mockReturnValue(pending)
    const unsubscribe = vi.fn()
    const depth = vi.spyOn(feed, 'subscribeDepth').mockReturnValue(unsubscribe)
    const stop = attachBookHeat(api, feed, symbol, 1, end, report)!
    const layer = api.attachPrimitive.mock.calls[0][0]
    const [request, update, status] = depth.mock.calls[0]
    expect(request.symbol).toBe(symbol)
    expect(history.mock.calls[0][0]).toMatchObject({
      symbol,
      end,
      step: SAMPLE_MS,
      depth: LEVELS,
      start: end - HISTORY_MS,
    })
    update({ ...sample(end), snapshot: true })
    expect(paint(layer)).toHaveLength(2)
    status!(false)
    expect(report).toHaveBeenLastCalledWith('offline')
    expect(history.mock.calls[0][0].signal.aborted).toBe(true)
    resolve([sample(end - 30_000)])
    await pending
    status!(true)
    update({ ...sample(end), snapshot: false })
    expect(paint(layer)).toEqual([])
    update({ ...sample(end), snapshot: true })
    expect(report).toHaveBeenLastCalledWith('live')
    stop()
    update({ ...sample(end + 2_000), snapshot: true })
    expect(paint(layer)).toEqual([])
    expect(detach).toHaveBeenCalledOnce()
    expect(unsubscribe).toHaveBeenCalledOnce()
  })
})
