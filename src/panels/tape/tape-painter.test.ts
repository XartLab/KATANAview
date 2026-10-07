import type { Datafeed, Trade } from '@katanaview/chart'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveSettings } from '../kit/config'
import type { PainterEnv } from '../kit/paint-protocol'
import { tapeSpec } from './spec'
import { TAPE_COLUMN_IDS } from './tape-draw'
import { CLEAR_COMMAND } from '../kit/freeze-clear'
import { createTapePainter, type TapePaintView, type TapeStatus } from './tape-painter'
import { tapeView } from './tape-settings'

function fakeCanvas() {
  const texts: string[] = []
  /** 铺满整行的底色（隔行、单笔高亮）。 */
  const fills: string[] = []
  const g = {
    fillStyle: '', font: '', textAlign: 'left', textBaseline: 'alphabetic', globalAlpha: 1,
    setTransform() {}, clearRect() { texts.length = 0; fills.length = 0 },
    fillRect(_x: number, _y: number, w: number) { if (w === 400) fills.push(String(this.fillStyle)) },
    fillText(text: string) { texts.push(text) },
  }
  return { canvas: { getContext: () => g } as unknown as OffscreenCanvas, texts, fills }
}

const trade = (id: string, price: number, amount: number, side: Trade['side'], time = 0): Trade => ({ id, time, price, amount, side })
const PALETTE = { text: '#fff', muted: '#888', buy: '#0f0', sell: '#f00', neutral: '#ccc', between: '#00f', outside: '#fa0', separated: '#f60', altRow: null }

function setup(history: Promise<Trade[]>, settings = {}) {
  const { canvas, texts, fills } = fakeCanvas()
  let push: ((batch: Trade[]) => void) | null = null
  let stopped = false
  const feed = {
    subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => { push = onTrades; return () => { stopped = true } },
    getTrades: () => history,
  } as unknown as Datafeed
  const statuses: TapeStatus[] = []
  const env: PainterEnv = { canvas, feed, symbol: 'X', invalidate: () => {}, report: (status) => statuses.push(status as TapeStatus), gpu: { draw: () => false, error: () => null } }
  const base = tapeView({ ...resolveSettings(tapeSpec, {}), ...settings }, TAPE_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })))
  const view: TapePaintView = { ...base, palette: PALETTE, font: '12px sans-serif', decimals: 1, frozen: false }
  const painter = createTapePainter(env, view, { width: 400, height: 100, ratio: 1 })
  return { painter, view, push: (batch: Trade[]) => push!(batch), texts, fills, statuses, stopped: () => stopped }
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
    painter.view({ ...tapeView(resolveSettings(tapeSpec, {}), TAPE_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 }))), palette: PALETTE, font: '12px sans-serif', decimals: 1, frozen: false })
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

  /** 画出来的价格（一位小数、在 90 以上的），从上到下。 */
  const prices = (texts: string[]) => texts.filter((text) => /^\d+\.\d$/.test(text) && Number(text) > 90)

  it('冻结：画面停在冻结那一刻，成交照收；解冻接上最新的', async () => {
    const { painter, view, push, texts } = setup(Promise.resolve([trade('a', 100, 1, 'buy', 1)]))
    await Promise.resolve()
    await Promise.resolve()
    painter.view({ ...view, frozen: true })
    push([trade('b', 101, 1, 'buy', 2)])
    painter.draw()
    expect(prices(texts)).toEqual(['100.0'])
    painter.view({ ...view, frozen: false })
    painter.draw()
    expect(prices(texts)).toEqual(['101.0', '100.0'])
  })

  it('清空：成交全清掉，设置不动；历史回来之前清空的，历史不要了', async () => {
    let resolve: (trades: Trade[]) => void = () => {}
    const { painter, push, texts } = setup(new Promise((done) => { resolve = done }))
    push([trade('a', 100, 1, 'buy', 1)])
    painter.input({ type: 'command', name: CLEAR_COMMAND })
    push([trade('b', 101, 1, 'buy', 2)])
    resolve([trade('old', 99, 1, 'buy', 0)])
    await Promise.resolve()
    await Promise.resolve()
    painter.draw()
    expect(prices(texts)).toEqual(['101.0'])
    painter.input({ type: 'command', name: CLEAR_COMMAND })
    painter.draw()
    expect(prices(texts)).toEqual([])
  })

  it('累计成交：同一毫秒同方向的几笔画成一行，写末价；最小量按数量单位筛', async () => {
    const history = [trade('a', 100, 1, 'buy', 5), trade('b', 100.5, 2, 'buy', 5), trade('c', 99, 1, 'sell', 6)]
    const merged = setup(Promise.resolve(history), { cumulative: true, units: 'base' })
    await Promise.resolve()
    await Promise.resolve()
    merged.painter.draw()
    expect(prices(merged.texts)).toEqual(['99.0', '100.5'])
    const filtered = setup(Promise.resolve(history), { cumulative: true, units: 'base', cumulativeMin: 2 })
    await Promise.resolve()
    await Promise.resolve()
    filtered.painter.draw()
    expect(prices(filtered.texts)).toEqual(['100.5'])
    const single = setup(Promise.resolve(history))
    await Promise.resolve()
    await Promise.resolve()
    single.painter.draw()
    expect(prices(single.texts)).toEqual(['99.0', '100.5', '100.0'])
  })

  it('单笔高亮：不累计时，量在范围里的那一行铺底色；累计时不用', async () => {
    const history = [trade('a', 100, 5, 'buy', 1), trade('b', 100, 1, 'buy', 2)]
    const marked = setup(Promise.resolve(history), { units: 'base', separatedMin: 3 })
    await Promise.resolve()
    await Promise.resolve()
    marked.painter.draw()
    expect(marked.fills).toEqual(['#f60'])
    const merged = setup(Promise.resolve(history), { units: 'base', separatedMin: 3, cumulative: true })
    await Promise.resolve()
    await Promise.resolve()
    merged.painter.draw()
    expect(merged.fills).toEqual([])
  })
})
