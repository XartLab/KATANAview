import type { Datafeed, Trade } from '@katanaview/chart'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveSettings } from '../kit/config'
import type { PainterEnv } from '../kit/paint-protocol'
import { tapeSpec } from './spec'
import { TAPE_COLUMN_IDS } from './tape-draw'
import { createTapePainter, type TapePaintView, type TapeStatus } from './tape-painter'
import { tapeView } from './tape-settings'

function fakeCanvas() {
  const texts: string[] = []
  const g = {
    fillStyle: '', font: '', textAlign: 'left', textBaseline: 'alphabetic',
    setTransform() {}, clearRect() { texts.length = 0 }, fillRect() {},
    fillText(text: string) { texts.push(text) },
  }
  return { canvas: { getContext: () => g } as unknown as OffscreenCanvas, texts }
}

const trade = (id: string, price: number, amount: number, side: Trade['side'], time = 0): Trade => ({ id, time, price, amount, side })

function setup(history: Promise<Trade[]>, settings = {}) {
  const { canvas, texts } = fakeCanvas()
  let push: ((batch: Trade[]) => void) | null = null
  let stopped = false
  const feed = {
    subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => { push = onTrades; return () => { stopped = true } },
    getTrades: () => history,
  } as unknown as Datafeed
  const statuses: TapeStatus[] = []
  const env: PainterEnv = { canvas, feed, symbol: 'X', invalidate: () => {}, report: (status) => statuses.push(status as TapeStatus), gpu: { add() {}, remove() {}, place() {}, setVisible() {}, invalidate() {}, error: () => null } }
  const base = tapeView({ ...resolveSettings(tapeSpec, {}), ...settings }, TAPE_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })))
  const view: TapePaintView = { ...base, palette: { text: '#fff', muted: '#888', buy: '#0f0', sell: '#f00', neutral: '#ccc', altRow: null }, font: '12px sans-serif', decimals: 1 }
  const painter = createTapePainter(env, view, { width: 400, height: 100, ratio: 1 })
  return { painter, push: (batch: Trade[]) => push!(batch), texts, statuses, stopped: () => stopped }
}

describe('逐笔成交带的画家（Worker 里那一半）', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('先订后拉：历史回来之前到的实时成交排在前面，按 id 去重，最新的在最上面', async () => {
    let resolve: (trades: Trade[]) => void = () => {}
    const { painter, push, texts, statuses } = setup(new Promise((done) => { resolve = done }))
    push([trade('c', 102, 1, 'buy', 3)])
    expect(statuses).toEqual([])
    resolve([trade('a', 100, 1, 'sell', 1), trade('b', 101, 1, 'buy', 2), trade('c', 102, 1, 'buy', 3)])
    await vi.runAllTicks()
    await Promise.resolve()
    expect(statuses.at(-1)).toMatchObject({ ready: true })
    painter.draw()
    expect(texts.filter((text) => text.endsWith('.0') && Number(text) > 99)).toEqual(['102.0', '101.0', '100.0'])
  })

  it('全被筛掉时回报 filteredOut，放宽之后恢复', async () => {
    const { painter, texts, statuses } = setup(Promise.resolve([trade('a', 100, 1, 'sell')]), { side: 'buy' })
    await Promise.resolve()
    await Promise.resolve()
    painter.draw()
    expect(statuses.at(-1)).toMatchObject({ ready: true, filteredOut: true })
    expect(texts).toEqual([])
    painter.view({ ...tapeView(resolveSettings(tapeSpec, {}), TAPE_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 }))), palette: { text: '#fff', muted: '#888', buy: '#0f0', sell: '#f00', neutral: '#ccc', altRow: null }, font: '12px sans-serif', decimals: 1 })
    painter.draw()
    expect(statuses.at(-1)).toMatchObject({ filteredOut: false })
  })

  it('每半秒回报一次速率；释放时退订、停掉计时', async () => {
    const { push, statuses, painter, stopped } = setup(Promise.resolve([]))
    await Promise.resolve()
    await Promise.resolve()
    const now = Date.now()
    push([trade('a', 100, 1, 'buy', now - 1000), trade('b', 100, 1, 'buy', now)])
    vi.advanceTimersByTime(500)
    expect(statuses.at(-1)?.rate).toBeGreaterThan(0)
    painter.dispose()
    const count = statuses.length
    vi.advanceTimersByTime(2000)
    expect(statuses.length).toBe(count)
    expect(stopped()).toBe(true)
  })
})
