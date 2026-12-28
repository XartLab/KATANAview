// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, Quote, Trade } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { AUTO_SIZE } from '@katana-ui/react/quant/format'
import type { PainterEnv } from '../kit/paint/paint-protocol'
import { SPREAD_COLUMN_IDS } from './bid-ask-draw'
import { CLEAR_COMMAND } from '../kit/toolbar/clear-command'
import { BID_ASK_EXPORT, createBidAskPainter, type BidAskPaintView, type BidAskStatus } from './bid-ask-painter'

const quote = (bid: number, ask: number): Quote => ({ bid, bidSize: 1, ask, askSize: 1 })
const trade = (id: string, price: number, amount: number, side: Trade['side'], before?: Quote, time = 1000): Trade => ({
  id,
  time,
  price,
  amount,
  side,
  before,
})

function fakeCanvas() {
  const texts: string[] = []
  const g = {
    fillStyle: '',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    setTransform() {},
    clearRect() {
      texts.length = 0
    },
    fillRect() {},
    fillText(text: string) {
      texts.push(text)
    },
  }
  return { canvas: { getContext: () => g } as unknown as OffscreenCanvas, texts }
}

function setup(history: Promise<Trade[]>) {
  const { canvas, texts } = fakeCanvas()
  let push: (batch: Trade[]) => void = () => {}
  let stopped = false
  let aborted: AbortSignal | null = null
  const feed = {
    subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => {
      push = onTrades
      return () => {
        stopped = true
      }
    },
    getTrades: ({ signal }: { signal: AbortSignal }) => {
      aborted = signal
      return history
    },
  } as unknown as Datafeed
  const reports: unknown[] = []
  const env: PainterEnv = {
    canvas,
    feed,
    now: () => Date.now(),
    symbol: 'X',
    invalidate: () => {},
    report: (status) => reports.push(status),
    gpu: { draw: () => false, error: () => null },
  }
  const view: BidAskPaintView = {
    columns: SPREAD_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })),
    palette: { text: '#fff', muted: '#888', buy: '#0f0', sell: '#f00', between: '#00f', outside: '#fa0', altRow: null },
    font: '12px sans-serif',
    rowHeight: 20,
    decimals: 1,
    size: AUTO_SIZE,
    milliseconds: false,
    frozen: false,
  }
  const painter = createBidAskPainter(env, view, { width: 700, height: 100, ratio: 1 })
  const statuses = () => reports.filter((item): item is BidAskStatus => (item as BidAskStatus).type === 'status')
  /** 画出来的买一价，从上到下。 */
  const bids = () => {
    painter.draw()
    return texts.filter((text) => /^\d+\.\d$/.test(text) && Number(text) % 2 === 0)
  }
  return {
    painter,
    view,
    push: (batch: Trade[]) => push(batch),
    reports,
    statuses,
    bids,
    stopped: () => stopped,
    aborted: () => aborted?.aborted,
  }
}

const settle = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('Bid/Ask Tape 的画家（Worker 里那一半）', () => {
  it('先订再拉：历史回来之前到的成交接在历史后面，跟历史重复的按 id 去掉', async () => {
    let resolve: (trades: Trade[]) => void = () => {}
    const { push, statuses, bids, reports, painter } = setup(
      new Promise((done) => {
        resolve = done
      }),
    )
    push([trade('b', 103, 1, 'buy', quote(102, 103)), trade('c', 105, 1, 'buy', quote(104, 105))])
    expect(statuses()).toEqual([])
    resolve([trade('a', 101, 1, 'buy', quote(100, 101)), trade('b', 103, 1, 'buy', quote(102, 103))])
    await settle()
    expect(statuses().at(-1)).toMatchObject({ ready: true, rows: 3 })
    expect(bids()).toEqual(['104.0', '102.0', '100.0'])
    painter.input({ type: 'command', name: BID_ASK_EXPORT })
    expect(
      (reports.at(-1) as { text: string }).text
        .split('\r\n')
        .slice(1, 4)
        .map((line) => line.split(',')[3]),
    ).toEqual(['3', '2', '1'])
  })

  it('历史回来之后，订阅再推历史里已有的成交也不重复算', async () => {
    const { push, painter, reports } = setup(
      Promise.resolve([
        trade('a', 101, 1, 'buy', quote(100, 101), 1000),
        trade('b', 103, 1, 'buy', quote(102, 103), 1001),
      ]),
    )
    await settle()
    push([
      trade('a', 101, 1, 'buy', quote(100, 101), 1000),
      trade('b', 103, 1, 'buy', quote(102, 103), 1001),
      trade('c', 105, 1, 'buy', quote(104, 105), 1001),
    ])
    painter.input({ type: 'command', name: BID_ASK_EXPORT })
    expect(
      (reports.at(-1) as { text: string }).text
        .split('\r\n')
        .slice(1, 4)
        .map((line) => line.split(',').slice(1, 4).join(' ')),
    ).toEqual(['104.0 105.0 3', '102.0 103.0 2', '100.0 101.0 1'])
  })

  it('历史回来之前就清空：历史不要了，只接着收实时的', async () => {
    let resolve: (trades: Trade[]) => void = () => {}
    const { painter, push, bids } = setup(
      new Promise((done) => {
        resolve = done
      }),
    )
    push([trade('a', 101, 1, 'buy', quote(100, 101))])
    painter.input({ type: 'command', name: CLEAR_COMMAND })
    push([trade('b', 103, 1, 'buy', quote(102, 103), 1001)])
    resolve([trade('old', 99, 1, 'buy', quote(98, 99), 900)])
    await settle()
    expect(bids()).toEqual(['102.0'])
  })

  it('冻结：画面停在冻结那一刻，成交照收；解冻接上最新的', async () => {
    const { painter, view, push, bids, statuses } = setup(Promise.resolve([trade('a', 101, 1, 'buy', quote(100, 101))]))
    await settle()
    painter.view({ ...view, frozen: true })
    push([trade('b', 103, 1, 'buy', quote(102, 103)), trade('c', 101, 5, 'buy', quote(100, 101))])
    expect(bids()).toEqual(['100.0'])
    // 段数跟着画面走：冻结时是冻结那一刻的。
    expect(statuses().at(-1)).toMatchObject({ rows: 1 })
    painter.view({ ...view, frozen: false })
    expect(statuses().at(-1)).toMatchObject({ rows: 3 })
    expect(bids()).toEqual(['100.0', '102.0', '100.0'])
  })

  it('清空：行与累计 Delta 都清掉，之后的从零算；冻结时清空画面也空', async () => {
    const { painter, view, push, bids, statuses, reports } = setup(
      Promise.resolve([trade('a', 101, 2, 'buy', quote(100, 101))]),
    )
    await settle()
    painter.input({ type: 'command', name: CLEAR_COMMAND })
    expect(bids()).toEqual([])
    expect(statuses().at(-1)).toMatchObject({ rows: 0 })
    push([trade('b', 100, 1, 'sell', quote(100, 101))])
    painter.input({ type: 'command', name: BID_ASK_EXPORT })
    expect((reports.at(-1) as { text: string }).text.split('\r\n')[1].split(',')[3]).toBe('-1')
    painter.view({ ...view, frozen: true })
    painter.input({ type: 'command', name: CLEAR_COMMAND })
    expect(bids()).toEqual([])
  })

  it('成交都不带买一卖一时回报 unquoted（主体说这个数据源分不了列）', async () => {
    const { statuses } = setup(Promise.resolve([trade('a', 101, 1, 'buy')]))
    await settle()
    expect(statuses().at(-1)).toMatchObject({ ready: true, rows: 0, unquoted: true })
  })

  it('历史没拉到也照样开始收实时的', async () => {
    const { push, bids, statuses } = setup(Promise.reject(new Error('超时')))
    await settle()
    expect(statuses().at(-1)).toMatchObject({ ready: true })
    push([trade('a', 101, 1, 'buy', quote(100, 101))])
    expect(bids()).toEqual(['100.0'])
  })

  it('释放时作废请求、退订', () => {
    const { painter, stopped, aborted } = setup(new Promise(() => {}))
    painter.dispose()
    expect(stopped()).toBe(true)
    expect(aborted()).toBe(true)
  })
})
