// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, PriceVolume, Trade, VolumeAtPriceRequest } from '@katanaview/chart'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { setDisplayZone } from '../../time/current'
import { AUTO_SIZE } from '@katana-ui/react/quant/format'
import type { PainterEnv } from '../kit/paint/paint-protocol'
import { ALL_PRICES_COLUMN_IDS } from './all-prices-draw'
import {
  ALL_PRICES_EXPORT,
  ALL_PRICES_RETRY,
  createAllPricesPainter,
  type AllPricesExport,
  type AllPricesPaintView,
  type AllPricesStatus,
} from './all-prices-painter'

const at = (text: string) => Date.parse(text)
const NOW = at('2026-10-08T03:00:00Z')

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

const trade = (id: string, time: number, price: number, amount: number, side: Trade['side']): Trade => ({
  id,
  time,
  price,
  amount,
  side,
})

type Pending = { request: VolumeAtPriceRequest; resolve: (rows: PriceVolume[]) => void; reject: (error: Error) => void }

function setup(overrides: Partial<AllPricesPaintView> = {}) {
  const { canvas, texts } = fakeCanvas()
  let push: (batch: Trade[]) => void = () => {}
  let stopped = false
  const requests: Pending[] = []
  const feed = {
    subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => {
      push = onTrades
      return () => {
        stopped = true
      }
    },
    getVolumeAtPrice: (request: VolumeAtPriceRequest) =>
      new Promise<PriceVolume[]>((resolve, reject) => {
        requests.push({ request, resolve, reject })
      }),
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
  const view: AllPricesPaintView = {
    period: 'today',
    custom: { start: '', end: '' },
    tick: 0.1,
    step: 10,
    decimals: 0,
    sort: { key: 'price', descending: true },
    columns: ALL_PRICES_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })),
    csvColumns: [
      ['price', '价格'],
      ['volume', '成交量'],
      ['delta', 'Delta'],
    ],
    palette: { text: '#fff', muted: '#888', poc: '#f60', up: '#0f0', down: '#f00', scroll: '#444', altRow: null },
    font: '12px sans-serif',
    rowHeight: 20,
    size: AUTO_SIZE,
    ...overrides,
  }
  const painter = createAllPricesPainter(env, view, { width: 600, height: 40, ratio: 1 })
  const statuses = () => reports.filter((item): item is AllPricesStatus => (item as AllPricesStatus).type === 'status')
  const prices = () => {
    painter.draw()
    return texts.filter((text) => /^\d+$/.test(text) && Number(text) >= 90)
  }
  return {
    painter,
    view,
    push: (batch: Trade[]) => push(batch),
    requests,
    reports,
    statuses,
    prices,
    stopped: () => stopped,
  }
}

const settle = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('All Prices 的画家（Worker 里那一半）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    // 自定义起止按显示时区读：固定成 UTC，测试不随运行机器的时区变
    setDisplayZone('utc')
  })
  afterEach(() => {
    vi.useRealTimers()
    setDisplayZone('local')
  })

  it('要今天 0 点到现在的汇总，档位折成价格；先订再拉：汇总之前到的成交只加汇总之后的那些', async () => {
    const { push, requests, statuses, prices, painter, reports } = setup()
    expect(requests.map(({ request }) => [request.start, request.end, request.group])).toEqual([
      [at('2026-10-08T00:00:00Z'), NOW, 1],
    ])
    expect(statuses().at(-1)).toMatchObject({
      state: 'loading',
      start: at('2026-10-08T00:00:00Z'),
      end: at('2026-10-09T00:00:00Z') - 1,
      live: true,
    })
    push([trade('counted', NOW, 100.5, 5, 'buy'), trade('new', NOW + 1, 101.2, 2, 'sell')])
    requests[0].resolve([{ price: 100, volume: 5, trades: 1, buyVolume: 5, sellVolume: 0 }])
    await settle()
    expect(statuses().at(-1)).toMatchObject({ state: 'ready', rows: 2 })
    expect(prices()).toEqual(['101', '100'])
    // 时刻正好是汇总的止（含）的那一笔已经在汇总里，不再加一遍：100 那档还是 5。
    painter.input({ type: 'command', name: ALL_PRICES_EXPORT })
    expect(reports.at(-1)).toEqual({ type: 'csv', text: '价格,成交量,Delta\r\n101,2,-2\r\n100,5,5\r\n' })
    // 实时成交接着加：新的一档进表（看得见两行，表里有三行）。
    push([trade('later', NOW + 2, 99.9, 1, 'buy')])
    expect(statuses().at(-1)).toMatchObject({ rows: 3 })
    painter.input({ type: 'wheel', deltaY: 20 })
    expect(prices()).toEqual(['100', '99'])
  })

  it('导出 CSV：按现在的排序、导出的列', async () => {
    const { requests, reports, painter } = setup({ sort: { key: 'delta', descending: false } })
    requests[0].resolve([
      { price: 100, volume: 5, trades: 1, buyVolume: 5, sellVolume: 0 },
      { price: 101, volume: 4, trades: 2, buyVolume: 0, sellVolume: 4 },
    ])
    await settle()
    painter.input({ type: 'command', name: ALL_PRICES_EXPORT })
    expect(reports.at(-1)).toEqual({
      type: 'csv',
      text: '价格,成交量,Delta\r\n101,4,-4\r\n100,5,5\r\n',
    } satisfies AllPricesExport)
  })

  it('换时段、换档位就重新要，旧的那次作废（晚到的结果不用）', async () => {
    const { painter, view, requests, prices } = setup()
    painter.view({ ...view, period: 'yesterday' })
    expect(requests[0].request.signal.aborted).toBe(true)
    expect(requests[1].request).toMatchObject({
      start: at('2026-10-07T00:00:00Z'),
      end: at('2026-10-08T00:00:00Z') - 1,
    })
    painter.view({ ...view, period: 'yesterday', step: 50 })
    expect(requests[2].request.group).toBe(5)
    requests[0].resolve([{ price: 100, volume: 1, trades: 1, buyVolume: 1, sellVolume: 0 }])
    requests[2].resolve([{ price: 95, volume: 1, trades: 1, buyVolume: 1, sellVolume: 0 }])
    await settle()
    expect(prices()).toEqual(['95'])
    // 只改排序、颜色不重新要。
    painter.view({ ...view, period: 'yesterday', step: 50, sort: { key: 'volume', descending: true } })
    expect(requests).toHaveLength(3)
  })

  it('昨天也跟着日界往后挪：过了 UTC 0 点就是新的「昨天」', () => {
    vi.setSystemTime(at('2026-10-08T23:59:59.500Z'))
    const { requests } = setup({ period: 'yesterday' })
    expect(requests[0].request.start).toBe(at('2026-10-07T00:00:00Z'))
    vi.advanceTimersByTime(1000)
    expect(requests[0].request.signal.aborted).toBe(true)
    expect(requests[1].request).toMatchObject({
      start: at('2026-10-08T00:00:00Z'),
      end: at('2026-10-09T00:00:00Z') - 1,
    })
    vi.advanceTimersByTime(5000)
    expect(requests).toHaveLength(2)
  })

  it('自定义的起还没到：不去要，起之前的实时成交不算、之后的才加', () => {
    const { push, requests, statuses, prices } = setup({
      period: 'custom',
      custom: { start: '2026-10-08 05:00', end: '' },
    })
    expect(requests).toEqual([])
    expect(statuses().at(-1)).toMatchObject({ state: 'empty', start: at('2026-10-08T05:00:00Z'), live: true })
    push([trade('early', NOW + 1, 100, 1, 'buy'), trade('on-time', at('2026-10-08T05:00:00Z'), 101, 1, 'buy')])
    expect(prices()).toEqual(['101'])
    expect(statuses().at(-1)).toMatchObject({ state: 'ready', rows: 1 })
  })

  it('选的不是自定义时，改自定义的起止不重新要', () => {
    const { painter, view, requests } = setup()
    painter.view({ ...view, custom: { start: '2026-10-0', end: '' } })
    expect(requests).toHaveLength(1)
    painter.view({ ...view, period: 'custom', custom: { start: '2026-10-08', end: '' } })
    expect(requests).toHaveLength(2)
  })

  it('显示时区变了：自定义时段按新时区重新要；日、周、月的界不跟时区，不重新要；释放后不再跟', () => {
    const custom = { start: '2026-10-08 00:00', end: '2026-10-08 01:00' }
    const { painter, view, requests } = setup({ period: 'custom', custom })
    expect(requests[0].request.start).toBe(at('2026-10-08T00:00:00Z'))
    setDisplayZone('Asia/Shanghai')
    expect(requests).toHaveLength(2)
    expect(requests[0].request.signal.aborted).toBe(true)
    expect(requests[1].request.start).toBe(at('2026-10-07T16:00:00Z'))
    painter.view({ ...view, period: 'today' })
    expect(requests).toHaveLength(3)
    setDisplayZone('Asia/Tokyo')
    expect(requests).toHaveLength(3)
    painter.view({ ...view, period: 'custom', custom })
    painter.dispose()
    setDisplayZone('utc')
    expect(requests).toHaveLength(4)
  })

  it('自定义时段写错了不去要，回报 invalid', () => {
    const { requests, statuses } = setup({ period: 'custom', custom: { start: '昨天', end: '' } })
    expect(requests).toEqual([])
    expect(statuses().at(-1)).toMatchObject({ state: 'invalid' })
  })

  it('没要到回报 error 与原因；这一段没有成交回报 empty', async () => {
    const failed = setup()
    failed.requests[0].reject(new Error('超时'))
    await settle()
    expect(failed.statuses().at(-1)).toMatchObject({ state: 'error', message: '超时' })
    const empty = setup()
    empty.requests[0].resolve([])
    await settle()
    expect(empty.statuses().at(-1)).toMatchObject({ state: 'empty', rows: 0 })
  })

  it('空汇总收到首次实时成交后，跨日刷新失败仍保留真实快照', async () => {
    vi.setSystemTime(at('2026-10-08T23:59:59.500Z'))
    const { painter, requests, statuses, prices, push } = setup()
    requests[0].resolve([])
    await settle()
    expect(statuses().at(-1)).toMatchObject({ state: 'empty', rows: 0 })
    const stamp = Date.now() + 1
    push([trade('first', stamp, 100, 1, 'buy')])
    expect(statuses().at(-1)).toMatchObject({ state: 'ready', rows: 1 })
    expect(prices()).toEqual(['100'])
    vi.advanceTimersByTime(1000)
    requests[1].reject(new Error('刷新失败'))
    await settle()
    expect(statuses().at(-1)).toMatchObject({
      state: 'stale',
      rows: 1,
      start: at('2026-10-08T00:00:00Z'),
      end: stamp,
      live: false,
    })
    expect(prices()).toEqual(['100'])
    painter.dispose()
  })

  it('跨日请求失败保留原汇总；冻结行与范围、禁导出，连续失败后重试成功才换新数据（#2543）', async () => {
    vi.setSystemTime(at('2026-10-08T23:59:59.500Z'))
    const { painter, requests, statuses, prices, push, reports } = setup()
    const oldEnd = Date.now()
    requests[0].resolve([{ price: 100, volume: 5, trades: 1, buyVolume: 5, sellVolume: 0 }])
    await settle()
    expect(prices()).toEqual(['100'])
    vi.advanceTimersByTime(1000)
    requests[1].reject(new Error('模拟源暂不可用'))
    await settle()
    expect(statuses().at(-1)).toMatchObject({
      state: 'stale',
      start: at('2026-10-08T00:00:00Z'),
      end: oldEnd,
      live: false,
      rows: 1,
      retrying: false,
    })
    push([trade('next-day', Date.now(), 111, 1, 'buy')])
    expect(prices()).toEqual(['100'])
    const reportCount = reports.length
    painter.input({ type: 'command', name: ALL_PRICES_EXPORT })
    expect(reports).toHaveLength(reportCount)

    painter.input({ type: 'command', name: ALL_PRICES_RETRY })
    painter.input({ type: 'command', name: ALL_PRICES_RETRY }) // 请求未完，再按不重复
    expect(requests).toHaveLength(3)
    expect(prices()).toEqual(['100'])
    expect(statuses().at(-1)).toMatchObject({ state: 'stale', retrying: true, end: oldEnd })
    requests[2].reject(new Error('还没恢复'))
    await settle()
    expect(prices()).toEqual(['100'])
    expect(statuses().at(-1)).toMatchObject({ state: 'stale', retrying: false, end: oldEnd })
    painter.input({ type: 'command', name: ALL_PRICES_RETRY })
    requests[3].resolve([{ price: 110, volume: 3, trades: 1, buyVolume: 0, sellVolume: 3 }])
    await settle()
    expect(statuses().at(-1)).toMatchObject({
      state: 'ready',
      start: at('2026-10-09T00:00:00Z'),
      live: true,
      rows: 1,
      message: undefined,
    })
    expect(prices()).toEqual(['110'])
    painter.input({ type: 'command', name: ALL_PRICES_EXPORT })
    expect(reports.at(-1)).toEqual({ type: 'csv', text: '价格,成交量,Delta\r\n110,3,-3\r\n' })
    painter.dispose()
  })

  it.each(['grouping', 'custom', 'empty'] as const)('不把已失效的旧结果当作快照：%s', async (change) => {
    const { painter, view, requests, prices, statuses } = setup()
    requests[0].resolve([{ price: 100, volume: 1, trades: 1, buyVolume: 1, sellVolume: 0 }])
    await settle()
    if (change === 'grouping') painter.view({ ...view, step: 50 })
    else if (change === 'custom')
      painter.view({ ...view, period: 'custom', custom: { start: '2026-10-07', end: '2026-10-08' } })
    else {
      painter.view({ ...view, period: 'yesterday' })
      requests[1].resolve([])
      await settle()
      expect(statuses().at(-1)).toMatchObject({ state: 'empty', rows: 0 })
      painter.view({ ...view, period: 'today' })
    }
    requests.at(-1)!.reject(new Error('模拟源暂不可用'))
    await settle()
    expect(statuses().at(-1)).toMatchObject({ state: 'error', rows: 0 })
    expect(prices()).toEqual([])
    painter.dispose()
  })

  it('「今天」过了 UTC 0 点自动换到新的一天', async () => {
    vi.setSystemTime(at('2026-10-08T23:59:59.500Z'))
    const { requests } = setup()
    expect(requests).toHaveLength(1)
    vi.advanceTimersByTime(1000)
    expect(requests[0].request.signal.aborted).toBe(true)
    expect(requests[1].request.start).toBe(at('2026-10-09T00:00:00Z'))
  })

  it('滚轮按行翻，翻不过最后一页；换排序回到最上面', async () => {
    const { painter, view, requests, prices } = setup()
    requests[0].resolve(
      [100, 101, 102, 103].map((price) => ({ price, volume: 1, trades: 1, buyVolume: 1, sellVolume: 0 })),
    )
    await settle()
    expect(prices()).toEqual(['103', '102'])
    painter.input({ type: 'wheel', deltaY: 30 })
    expect(prices()).toEqual(['102', '101'])
    painter.input({ type: 'wheel', deltaY: 200 })
    expect(prices()).toEqual(['101', '100'])
    painter.view({ ...view, sort: { key: 'price', descending: false } })
    expect(prices()).toEqual(['100', '101'])
  })

  it('释放时作废请求、退订、停掉计时', () => {
    const { painter, requests, stopped } = setup()
    painter.dispose()
    expect(requests[0].request.signal.aborted).toBe(true)
    expect(stopped()).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('数据源存着的逐笔还在往回补（#1786）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([true, false])(
    '先出已有的并说从哪一刻起；过半分钟再要一次换上，期间的实时成交不丢不重；补全了不再要（补不回来的缺口 %s）',
    async (lost) => {
      const { canvas } = fakeCanvas()
      const start = at('2026-10-08T00:00:00Z')
      const since = at('2026-10-08T02:00:00Z')
      let push: (batch: Trade[]) => void = () => {}
      let calls = 0
      const reports: AllPricesStatus[] = []
      const volume = (volume: number): PriceVolume => ({
        price: 100,
        volume,
        trades: 1,
        buyVolume: volume,
        sellVolume: 0,
      })
      const env = {
        canvas,
        feed: {
          subscribeTrades: (_request: unknown, onTrades: typeof push) => ((push = onTrades), () => {}),
          getTradeCoverage: async () =>
            calls <= 1
              ? { from: since, rest: 'filling', gaps: [{ from: 1, to: 2, lost }] }
              : { from: start, rest: 'complete', gaps: [] },
          getVolumeAtPrice: async () => {
            calls += 1
            return [volume(calls * 10)]
          },
        },
        now: () => Date.now(),
        symbol: 'X',
        invalidate: () => {},
        report: (status: unknown) => reports.push(status as AllPricesStatus),
        gpu: { draw: () => false, error: () => null },
      } as unknown as PainterEnv
      const view = {
        period: 'today',
        custom: { start: '', end: '' },
        tick: 1,
        step: 1,
        sort: { key: 'price', descending: true },
        csvColumns: [['volume', 'v']],
        columns: [],
        decimals: 0,
        rowHeight: 20,
      }
      const painter = createAllPricesPainter(env, view, { width: 100, height: 100, ratio: 1 })
      await vi.advanceTimersByTimeAsync(10)
      // 第一次问覆盖在要汇总之前（calls 还是 0）。缺口正在补时，缺口前面的已经算进来了，不说「只有从那一刻起的」。
      expect(reports.at(-1)).toMatchObject({ state: 'ready', since: lost ? since : null, filling: true, gaps: 1 })
      push([trade('n', NOW + 20, 100, 1, 'buy')])
      await vi.advanceTimersByTimeAsync(30_000)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(reports.at(-1)).toMatchObject({ state: 'ready', since: null, filling: false, gaps: 0 })
      const settled = calls
      await vi.advanceTimersByTimeAsync(120_000)
      expect(calls).toBe(settled)
      painter.input!({ type: 'command', name: ALL_PRICES_EXPORT })
      expect((reports.at(-1) as unknown as AllPricesExport).text).toContain(String(settled * 10))
      painter.dispose()
    },
  )

  it('断线重连、汇总时发现存着的坏了一段：都重新要，不拿缺的当全的', async () => {
    const { canvas } = fakeCanvas()
    let status: (live: boolean) => void = () => {}
    let rest: 'complete' | 'filling' = 'complete'
    let asked = 0
    const reports: AllPricesStatus[] = []
    const env = {
      canvas,
      feed: {
        subscribeTrades: (_request: unknown, _on: unknown, onStatus: typeof status) => ((status = onStatus), () => {}),
        getTradeCoverage: async ({ start }: { start: number }) => ({ from: start, rest, gaps: [] }),
        getVolumeAtPrice: async () => {
          asked += 1
          // 第一次汇总时丢了坏帧。
          if (asked === 1) rest = 'filling'
          return [{ price: 100, volume: asked, trades: 1, buyVolume: asked, sellVolume: 0 }]
        },
      },
      now: () => Date.now(),
      symbol: 'X',
      invalidate: () => {},
      report: (next: unknown) => reports.push(next as AllPricesStatus),
      gpu: { draw: () => false, error: () => null },
    } as unknown as PainterEnv
    const view = {
      period: 'today',
      custom: { start: '', end: '' },
      tick: 1,
      step: 1,
      sort: { key: 'price', descending: true },
      csvColumns: [],
      columns: [],
      decimals: 0,
      rowHeight: 20,
    }
    const painter = createAllPricesPainter(env, view, { width: 100, height: 100, ratio: 1 })
    await vi.advanceTimersByTimeAsync(10)
    expect(reports.at(-1)).toMatchObject({ state: 'ready', filling: true })
    rest = 'complete'
    await vi.advanceTimersByTimeAsync(30_000)
    expect(asked).toBe(2)
    expect(reports.at(-1)).toMatchObject({ filling: false })
    status(true)
    await vi.advanceTimersByTimeAsync(10)
    expect(asked).toBe(2)
    status(false)
    status(true)
    await vi.advanceTimersByTimeAsync(10)
    expect(asked).toBe(3)
    painter.dispose()
  })

  /** 服务那边存着的成交；汇总按要的起止现算，差 latency 才答。 */
  function archived(options: { skew?: number } = {}) {
    const { canvas } = fakeCanvas()
    const stored: Trade[] = []
    let on: (batch: Trade[]) => void = () => {}
    let onStatus: (live: boolean) => void = () => {}
    let asked = 0
    const reports: unknown[] = []
    const env = {
      canvas,
      feed: {
        subscribeTrades: (_request: unknown, push: typeof on, status: typeof onStatus) => (
          (on = push),
          (onStatus = status),
          () => {}
        ),
        getTradeCoverage: async ({ start }: { start: number }) => ({ from: start, rest: 'complete', gaps: [] }),
        getVolumeAtPrice: async ({ start, end }: VolumeAtPriceRequest) => {
          asked += 1
          const volume = stored
            .filter((item) => item.time >= start && item.time <= end)
            .reduce((sum, item) => sum + item.amount, 0)
          return [{ price: 100, volume, trades: 1, buyVolume: volume, sellVolume: 0 }]
        },
      },
      now: () => Date.now() + (options.skew ?? 0),
      symbol: 'X',
      invalidate: () => {},
      report: (next: unknown) => reports.push(next),
      gpu: { draw: () => false, error: () => null },
    } as unknown as PainterEnv
    const view = {
      period: 'today',
      custom: { start: '', end: '' },
      tick: 1,
      step: 1,
      sort: { key: 'price', descending: true },
      csvColumns: [['volume', 'v']],
      columns: [],
      decimals: 0,
      rowHeight: 20,
    }
    const painter = createAllPricesPainter(env, view, { width: 100, height: 100, ratio: 1 })
    let id = 0
    return {
      painter,
      asked: () => asked,
      status: (live: boolean) => onStatus(live),
      record: (time: number, amount: number) => stored.push(trade(String(++id), time, 100, amount, 'buy')),
      live(time: number, amount: number) {
        this.record(time, amount)
        on([stored.at(-1)!])
      },
      total: () => stored.reduce((sum, item) => sum + item.amount, 0),
      csv() {
        painter.input!({ type: 'command', name: ALL_PRICES_EXPORT })
        return (reports.at(-1) as AllPricesExport).text.trim().split(/\s+/).at(-1)
      },
    }
  }

  it('重连后的汇总截止以前的成交晚到了：过一会儿重新要一次补上，不丢不重', async () => {
    const it = archived()
    it.record(NOW - 1000, 10)
    await vi.advanceTimersByTimeAsync(1000)
    it.status(false)
    it.record(Date.now() - 500, 2)
    it.status(true)
    const until = Date.now()
    await vi.advanceTimersByTimeAsync(20)
    expect(it.csv()).toBe('12')
    it.live(until - 50, 1)
    it.live(until + 10, 4)
    await vi.advanceTimersByTimeAsync(3000)
    expect(it.csv()).toBe('17')
    const asked = it.asked()
    it.live(Date.now(), 1)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(it.csv()).toBe('18')
    expect(it.asked()).toBe(asked)
    it.painter.dispose()
  })

  it('这台机器的钟比交易所快几秒：多等几次就停，不一直重新要，也不少算', async () => {
    const it = archived({ skew: 5000 })
    for (let i = 0; i < 600; i++) {
      await vi.advanceTimersByTimeAsync(200)
      it.live(Date.now() - 50, 1)
    }
    await vi.advanceTimersByTimeAsync(100)
    expect(it.asked()).toBeLessThanOrEqual(5)
    expect(it.csv()).toBe(String(it.total()))
    it.painter.dispose()
  })
})
