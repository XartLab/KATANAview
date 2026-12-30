// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { applyBarUpdate, normalizeBars, prependBars } from '../model/bars'
import { attachDatafeed, type Datafeed, type FeedStatus } from './datafeed'
import type { Bar } from '../model/types'

// 测试用的内存图表：只实现数据控制器用到的几个方法（数据放进主序列）。
function memoryChart() {
  let bars: Bar[] = []
  const ranges = new Set<(event: { from: number; to: number; count: number }) => void>()
  const main = {
    setData(next: readonly Bar[]) {
      bars = normalizeBars(next)
    },
    prependData(next: readonly Bar[]) {
      const result = prependBars(bars, next)
      bars = result.bars
      return result.added
    },
    update(bar: Bar) {
      bars = applyBarUpdate(bars, bar).bars
    },
    bars: () => bars,
  }
  return {
    get bars() {
      return bars
    },
    mainSeries: () => main,
    subscribeVisibleRange(listener: (event: { from: number; to: number; count: number }) => void) {
      ranges.add(listener)
      return () => {
        ranges.delete(listener)
      }
    },
    scroll(from: number) {
      for (const listener of ranges) listener({ from, to: from + 50, count: bars.length })
    },
  }
}

const bar = (time: number): Bar => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1 })
const history = Array.from({ length: 1200 }, (_, index) => bar(index * 60_000))

function memoryFeed(source: Bar[] = history) {
  let push: ((bar: Bar) => void) | null = null
  let reset: (() => void) | null = null
  const feed: Datafeed = {
    getBars: vi.fn(async ({ start, end, limit }) => {
      const older = source.filter(
        (item) => (start === undefined || item.time >= start) && (end === undefined || item.time <= end),
      )
      return older.slice(Math.max(0, older.length - limit))
    }),
    subscribeBars: vi.fn((_request, onBar, _onStatus, onReset) => {
      push = onBar
      reset = onReset ?? null
      return () => {
        push = null
        reset = null
      }
    }),
  }
  return { feed, push: (item: Bar) => push?.(item), reset: () => reset?.() }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('数据控制器', () => {
  it('新周期历史为空时清掉旧柱，首根实时柱使图表就绪', async () => {
    const chart = memoryChart()
    chart.mainSeries().setData([bar(0)])
    const { feed, push, reset } = memoryFeed([])
    const states: string[] = []
    attachDatafeed(chart, feed, {
      symbol: 'BTCUSDT',
      interval: '1m',
      onStatus: (status) => states.push(status.state),
    })
    await settle()
    expect(states.at(-1)).toBe('empty')
    expect(chart.bars).toEqual([])
    reset()
    await settle()
    push(bar(60_000))
    expect(states.at(-1)).toBe('ready')
    expect(chart.bars).toEqual([bar(60_000)])
  })

  it('先拉最近一段，再订阅实时', async () => {
    const chart = memoryChart()
    const { feed, push } = memoryFeed()
    const statuses: FeedStatus[] = []
    attachDatafeed(chart, feed, {
      symbol: 'BTCUSDT',
      interval: '1m',
      initial: 500,
      onStatus: (status) => statuses.push(status),
    })
    await settle()
    expect(chart.bars).toHaveLength(500)
    expect(chart.bars[499].time).toBe(1199 * 60_000)
    push(bar(1200 * 60_000))
    expect(chart.bars).toHaveLength(501)
    expect(statuses.at(-1)).toMatchObject({ state: 'ready' })
  })

  it('翻到左边缘时往前补一页，补完不再请求', async () => {
    const chart = memoryChart()
    const { feed } = memoryFeed()
    attachDatafeed(chart, feed, { symbol: 'BTCUSDT', interval: '1m', initial: 500, page: 500 })
    await settle()
    chart.scroll(10)
    await settle()
    expect(chart.bars).toHaveLength(1000)
    expect(feed.getBars).toHaveBeenLastCalledWith(expect.objectContaining({ end: 700 * 60_000 - 1, limit: 500 }))
    chart.scroll(5)
    await settle()
    expect(chart.bars).toHaveLength(1200)
    chart.scroll(0)
    await settle()
    chart.scroll(0)
    await settle()
    expect(feed.getBars).toHaveBeenCalledTimes(4)
  })

  it('第一批不满 initial 根不直接当到头：看到左边再翻一页，回空才报 exhausted', async () => {
    const chart = memoryChart()
    const { feed } = memoryFeed(history.slice(0, 300))
    const statuses: FeedStatus[] = []
    attachDatafeed(chart, feed, {
      symbol: 'X',
      interval: '1m',
      initial: 500,
      onStatus: (status) => statuses.push(status),
    })
    await settle()
    expect(statuses.at(-1)).toMatchObject({ state: 'ready', exhausted: false })
    chart.scroll(0)
    await settle()
    expect(feed.getBars).toHaveBeenCalledTimes(2)
    expect(statuses.at(-1)).toMatchObject({ exhausted: true })
  })

  it('往左翻一页出错：报 historyError、不标 exhausted，再看到左边会重试，取到了就清掉原因', async () => {
    const chart = memoryChart()
    const { feed } = memoryFeed()
    const statuses: FeedStatus[] = []
    attachDatafeed(chart, feed, {
      symbol: 'X',
      interval: '1m',
      initial: 500,
      onStatus: (status) => statuses.push(status),
    })
    await settle()
    vi.mocked(feed.getBars).mockRejectedValueOnce(new Error('东方财富：上游回了 504'))
    chart.scroll(0)
    await settle()
    expect(statuses.at(-1)).toMatchObject({
      loadingHistory: false,
      exhausted: false,
      historyError: '东方财富：上游回了 504',
    })
    expect(chart.bars).toHaveLength(500)
    chart.scroll(1)
    await settle()
    expect(chart.bars).toHaveLength(1000)
    expect(statuses.at(-1)).toMatchObject({ exhausted: false, historyError: undefined })
  })

  it('边缘挪了不到一根发来的重复事件不再翻页：整根序号没变就跟没来过一样', async () => {
    const chart = memoryChart()
    const { feed } = memoryFeed()
    attachDatafeed(chart, feed, { symbol: 'BTCUSDT', interval: '1m', initial: 500, page: 500 })
    await settle()
    // 这一页没拿到（出错）：不算补完，翻页的开关放开了。
    vi.mocked(feed.getBars).mockRejectedValueOnce(new Error('断了'))
    chart.scroll(10)
    await settle()
    expect(feed.getBars).toHaveBeenCalledTimes(2)
    // 图表为宿主跟拖动，边缘挪了不到一根也发事件，整根序号一样：不重试，范围真的挪了整根才再翻。
    chart.scroll(10)
    chart.scroll(10)
    await settle()
    expect(feed.getBars).toHaveBeenCalledTimes(2)
    chart.scroll(9)
    await settle()
    expect(feed.getBars).toHaveBeenCalledTimes(3)
  })

  it('加载期间来的实时 K 线不丢', async () => {
    const chart = memoryChart()
    const { feed, push } = memoryFeed()
    attachDatafeed(chart, feed, { symbol: 'BTCUSDT', interval: '1m', initial: 500 })
    push(bar(1200 * 60_000))
    await settle()
    expect(chart.bars.at(-1)?.time).toBe(1200 * 60_000)
  })

  it('没有数据报 empty，出错报 error', async () => {
    const statuses: FeedStatus[] = []
    attachDatafeed(memoryChart(), memoryFeed([]).feed, {
      symbol: 'X',
      interval: '1m',
      onStatus: (status) => statuses.push(status),
    })
    await settle()
    expect(statuses.at(-1)).toMatchObject({ state: 'empty' })
    const failing: Datafeed = {
      getBars: async () => {
        throw new Error('HTTP 451')
      },
      subscribeBars: () => () => {},
    }
    const errors: FeedStatus[] = []
    attachDatafeed(memoryChart(), failing, { symbol: 'X', interval: '1m', onStatus: (status) => errors.push(status) })
    await settle()
    expect(errors.at(-1)).toMatchObject({ state: 'error', message: 'HTTP 451' })
  })

  describe('补历史到指定时刻（loadUntil）', () => {
    // 1200 根：0–1199 分钟。先拉最新 500 根（700–1199）。
    const open = async (source: Bar[] = history, statuses?: FeedStatus[]) => {
      const chart = memoryChart()
      const { feed } = memoryFeed(source)
      const handle = attachDatafeed(chart, feed, {
        symbol: 'BTCUSDT',
        interval: '1m',
        initial: 500,
        onStatus: (status) => statuses?.push({ ...status }),
      })
      await settle()
      return { chart, feed, handle }
    }

    it('往前拉到盖住那一刻，拉到的一次放进去', async () => {
      const statuses: FeedStatus[] = []
      const { chart, feed, handle } = await open(history, statuses)
      const spy = vi.spyOn(chart.mainSeries(), 'prependData')
      expect(await handle.loadUntil(100 * 60_000)).toBe('covered')
      // 一页最多 1000 根：700 之前只有 700 根，一页拉完；只放进去一次。
      expect(chart.bars[0].time).toBe(0)
      expect(chart.bars).toHaveLength(1200)
      expect(feed.getBars).toHaveBeenLastCalledWith(expect.objectContaining({ end: 700 * 60_000 - 1, limit: 1000 }))
      expect(spy).toHaveBeenCalledTimes(1)
      // 补的时候报在补历史，补完收回；不是「再往前没有了」。
      expect(statuses.some((status) => status.loadingHistory)).toBe(true)
      expect(statuses.at(-1)).toMatchObject({ loadingHistory: false, exhausted: false })
    })

    it('已经盖住就不再请求', async () => {
      const { feed, handle } = await open()
      const calls = vi.mocked(feed.getBars).mock.calls.length
      expect(await handle.loadUntil(900 * 60_000)).toBe('covered')
      expect(vi.mocked(feed.getBars).mock.calls.length).toBe(calls)
    })

    it('时刻在数据源的第一根之前：补光为止，报 exhausted 并标上再往前没有', async () => {
      const statuses: FeedStatus[] = []
      const { chart, handle } = await open(history, statuses)
      expect(await handle.loadUntil(-60_000)).toBe('exhausted')
      expect(chart.bars).toHaveLength(1200)
      expect(statuses.at(-1)).toMatchObject({ loadingHistory: false, exhausted: true })
    })

    it('休市的空档：不带 start 往前拉，空档前的最后一根也拉到', async () => {
      // 100–599 分钟没有成交（空档）；要的时刻在空档里。
      const gap = history.filter((item) => item.time < 100 * 60_000 || item.time >= 600 * 60_000)
      const { chart, handle } = await open(gap)
      expect(await handle.loadUntil(300 * 60_000)).toBe('covered')
      expect(chart.bars[0].time).toBe(0)
    })

    it('maxBars 封顶：补到根数上限就停，报 capped', async () => {
      const { chart, handle } = await open()
      expect(await handle.loadUntil(0, { maxBars: 800 })).toBe('capped')
      expect(chart.bars).toHaveLength(800)
      expect(chart.bars[0].time).toBe(400 * 60_000)
    })

    it('正在翻页时排在后面，不重复请求同一段', async () => {
      const { chart, feed, handle } = await open()
      // 把翻页的那一次拉取拦住，在它还没回来时调 loadUntil。
      const original = vi.mocked(feed.getBars).getMockImplementation()!
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      vi.mocked(feed.getBars).mockImplementationOnce(async (request) => {
        await gate
        return original(request)
      })
      chart.scroll(10)
      const until = handle.loadUntil(0)
      await settle()
      // 翻页还没回来：loadUntil 在等它，没有另发一份请求（初始一次 + 翻页一次）。
      expect(feed.getBars).toHaveBeenCalledTimes(2)
      release()
      expect(await until).toBe('covered')
      expect(chart.bars).toHaveLength(1200)
      // 翻页（700→200）之后 loadUntil 只补剩下的 200 根，没有哪一段拉了两遍。
      const ends = vi.mocked(feed.getBars).mock.calls.map(([request]) => request.end)
      expect(new Set(ends).size).toBe(ends.length)
    })

    it('数据还没到、没有数据、拉取出错时的行为', async () => {
      const chart = memoryChart()
      const early = attachDatafeed(chart, memoryFeed().feed, { symbol: 'X', interval: '1m', initial: 500 })
      // 还在拉第一页：等它到了再补。
      expect(await early.loadUntil(0)).toBe('covered')
      expect(chart.bars).toHaveLength(1200)
      const empty = attachDatafeed(memoryChart(), memoryFeed([]).feed, { symbol: 'X', interval: '1m' })
      expect(await empty.loadUntil(0)).toBe('exhausted')
      // 出错：已经拉到的先放进去，再抛错；状态里写原因。
      const flaky = memoryFeed()
      let calls = 0
      const getBars = flaky.feed.getBars
      flaky.feed.getBars = vi.fn(async (request) => {
        if (++calls === 3) throw new Error('HTTP 429')
        return getBars(request)
      })
      const statuses: FeedStatus[] = []
      const failed = memoryChart()
      const handle = attachDatafeed(failed, flaky.feed, {
        symbol: 'X',
        interval: '1m',
        initial: 100,
        onStatus: (status) => statuses.push({ ...status }),
      })
      await settle()
      await expect(handle.loadUntil(0, { maxBars: 100_000 })).rejects.toThrow('HTTP 429')
      expect(failed.bars.length).toBeGreaterThan(100)
      expect(statuses.at(-1)).toMatchObject({ loadingHistory: false, message: 'HTTP 429' })
    })

    it('补的途中解除：不再往图里放', async () => {
      const { chart, handle } = await open()
      const pending = handle.loadUntil(0)
      handle.detach()
      await pending
      expect(chart.bars).toHaveLength(500)
    })
  })

  describe('加上的序列', () => {
    /** 加上的序列：存在内存里。 */
    function memorySeries() {
      let bars: Bar[] = []
      return {
        get bars() {
          return bars
        },
        setData(next: readonly Bar[]) {
          bars = normalizeBars(next)
        },
        prependData(next: readonly Bar[]) {
          const result = prependBars(bars, next)
          bars = result.bars
          return result.added
        },
        update(item: Bar) {
          bars = applyBarUpdate(bars, item).bars
        },
      }
    }

    it('先拉最新一段、订实时，再往左补到主序列最早那一根；主序列往左翻页后跟着补，不看可见范围', async () => {
      const chart = memoryChart()
      attachDatafeed(chart, memoryFeed().feed, { symbol: 'BTCUSDT', interval: '1m', initial: 500, page: 500 })
      const series = memorySeries()
      const { feed, push } = memoryFeed()
      attachDatafeed(chart, feed, { symbol: 'ETHUSDT', interval: '1m', initial: 100, page: 150, series })
      await settle()
      // 主序列 700–1199 分钟；序列先拉最新 100 根（1100 起），再补两页（按 start 只要主序列那段），盖住 700。
      expect(series.bars[0].time).toBe(700 * 60_000)
      expect(series.bars).toHaveLength(500)
      expect(feed.getBars).toHaveBeenLastCalledWith(expect.objectContaining({ start: 700 * 60_000, limit: 150 }))
      push(bar(1200 * 60_000))
      expect(series.bars.at(-1)!.time).toBe(1200 * 60_000)
      // 可见范围动了、主序列没翻页：不补。
      const calls = vi.mocked(feed.getBars).mock.calls.length
      chart.scroll(300)
      await settle()
      expect(vi.mocked(feed.getBars).mock.calls.length).toBe(calls)
      // 主序列翻到 200 分钟：序列跟着补到 200。
      chart.scroll(10)
      await settle()
      chart.scroll(400)
      await settle()
      expect(chart.bars[0].time).toBe(200 * 60_000)
      expect(series.bars[0].time).toBe(200 * 60_000)
    })

    it('那段时间数据源没有就停，主序列不再往左翻就不再问', async () => {
      const chart = memoryChart()
      attachDatafeed(chart, memoryFeed().feed, { symbol: 'BTCUSDT', interval: '1m', initial: 500 })
      const series = memorySeries()
      // 序列从 1000 分钟才有。
      const { feed } = memoryFeed(history.slice(1000))
      attachDatafeed(chart, feed, { symbol: 'NEW', interval: '1m', initial: 100, page: 50, series })
      await settle()
      expect(series.bars[0].time).toBe(1000 * 60_000)
      const calls = vi.mocked(feed.getBars).mock.calls.length
      chart.scroll(300)
      await settle()
      expect(vi.mocked(feed.getBars).mock.calls.length).toBe(calls)
    })

    it('序列的数据源出错只报在它自己的状态里，主序列照常', async () => {
      const chart = memoryChart()
      const mains: FeedStatus[] = []
      attachDatafeed(chart, memoryFeed().feed, {
        symbol: 'BTCUSDT',
        interval: '1m',
        initial: 500,
        onStatus: (status) => mains.push(status),
      })
      const failing: Datafeed = {
        getBars: async () => {
          throw new Error('HTTP 451')
        },
        subscribeBars: () => () => {},
      }
      const statuses: FeedStatus[] = []
      const series = memorySeries()
      attachDatafeed(chart, failing, {
        symbol: 'X',
        interval: '1m',
        series,
        onStatus: (status) => statuses.push(status),
      })
      await settle()
      expect(statuses.at(-1)).toMatchObject({ state: 'error', message: 'HTTP 451' })
      expect(mains.at(-1)).toMatchObject({ state: 'ready' })
      expect(chart.bars).toHaveLength(500)
      expect(series.bars).toHaveLength(0)
    })

    it('断开后不再往序列里放', async () => {
      const chart = memoryChart()
      attachDatafeed(chart, memoryFeed().feed, { symbol: 'BTCUSDT', interval: '1m', initial: 500 })
      const series = memorySeries()
      const { feed, push } = memoryFeed()
      const handle = attachDatafeed(chart, feed, { symbol: 'ETHUSDT', interval: '1m', initial: 100, series })
      handle.detach()
      await settle()
      push(bar(1200 * 60_000))
      expect(series.bars).toHaveLength(0)
    })
  })

  it('解除后不再写入图表', async () => {
    const chart = memoryChart()
    const { feed, push } = memoryFeed()
    const handle = attachDatafeed(chart, feed, { symbol: 'BTCUSDT', interval: '1m', initial: 10 })
    await settle()
    handle.detach()
    push(bar(1200 * 60_000))
    expect(chart.bars).toHaveLength(10)
  })

  describe('数据源要求整张重取（onResetCacheNeeded）', () => {
    it('丢掉缓存按已有的根数重新取：数据源在断线期间多出的柱补齐，没有缺口', async () => {
      const source = history.slice(0, 1000)
      const chart = memoryChart()
      const { feed, reset } = memoryFeed(source)
      attachDatafeed(chart, feed, { symbol: 'BTCUSDT', interval: '1m', initial: 500 })
      await settle()
      expect(chart.bars.at(-1)!.time).toBe(999 * 60_000)
      // 「断线期间」数据源里多出 150 根，图只靠订阅补会缺这一段。
      source.push(...history.slice(1000, 1150))
      reset()
      await settle()
      const times = chart.bars.map((item) => item.time)
      expect(times.at(-1)).toBe(1149 * 60_000)
      expect(times).toHaveLength(500)
      expect(times.every((time, index) => index === 0 || time - times[index - 1] === 60_000)).toBe(true)
    })

    it('重取期间到的实时柱排着，取完补上', async () => {
      const source = history.slice(0, 1000)
      const chart = memoryChart()
      const { feed, push, reset } = memoryFeed(source)
      attachDatafeed(chart, feed, { symbol: 'BTCUSDT', interval: '1m', initial: 500 })
      await settle()
      reset()
      push(bar(1000 * 60_000))
      await settle()
      expect(chart.bars.at(-1)!.time).toBe(1000 * 60_000)
      expect(chart.bars).toHaveLength(501)
    })

    it('重取失败：图上原来的数据留着，状态报错误文字，排着的实时柱照放', async () => {
      const chart = memoryChart()
      const { feed, push, reset } = memoryFeed()
      const statuses: FeedStatus[] = []
      attachDatafeed(chart, feed, {
        symbol: 'BTCUSDT',
        interval: '1m',
        initial: 500,
        onStatus: (status) => statuses.push(status),
      })
      await settle()
      vi.mocked(feed.getBars).mockRejectedValueOnce(new Error('HTTP 500'))
      reset()
      push(bar(1200 * 60_000))
      await settle()
      expect(chart.bars).toHaveLength(501)
      expect(statuses.at(-1)).toMatchObject({ state: 'ready', message: 'HTTP 500' })
    })
  })
})

describe('离线历史', () => {
  const found = { source: '本机日线', through: '2024-10-15' }
  /** 联网的断着时答离线的（叫 offline），之后照常答。 */
  function offlineFeed() {
    const inner = memoryFeed()
    const state = { down: true }
    const get = inner.feed.getBars
    const feed: Datafeed = {
      ...inner.feed,
      getBars: vi.fn(async (request) => {
        if (state.down) request.offline?.(found)
        return get(request)
      }),
    }
    return { ...inner, feed, state }
  }

  it('看图的带许可，状态写明离线到哪天；重取拿到联网的就去掉', async () => {
    const chart = memoryChart()
    const { feed, state, reset } = offlineFeed()
    let status: FeedStatus | undefined
    attachDatafeed(chart, feed, {
      symbol: 'BTCUSDT',
      interval: '1m',
      offline: 'allow',
      onStatus: (next) => (status = next),
    })
    await settle()
    expect(status!.offline).toEqual({ ...found, older: false })
    expect(vi.mocked(feed.subscribeBars).mock.calls[0]![0].offline).toBe(true)
    state.down = false
    reset()
    await settle()
    expect(status!.offline).toBeUndefined()
    // 往左补到离线的：只说更早的那段是。
    state.down = true
    chart.scroll(0)
    await settle()
    expect(status!.offline).toEqual({ ...found, older: true })
  })

  it('不写 offline 的请求不带许可', async () => {
    const chart = memoryChart()
    const { feed } = offlineFeed()
    let status: FeedStatus | undefined
    attachDatafeed(chart, feed, { symbol: 'BTCUSDT', interval: '1m', onStatus: (next) => (status = next) })
    await settle()
    expect(status!.offline).toBeUndefined()
    expect(vi.mocked(feed.getBars).mock.calls[0]![0].offline).toBeUndefined()
    expect(vi.mocked(feed.subscribeBars).mock.calls[0]![0].offline).toBeUndefined()
  })
})
