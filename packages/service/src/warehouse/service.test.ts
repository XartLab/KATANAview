// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import type { BarsRequest } from '@katanaview/market/datafeed'
import { createSimFeed, loadSimDirectory } from '@katanaview/market/sim'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { createServiceHistoryCache, type ServiceHistoryCache } from './service-cache.ts'

// 服务级（#1623 验收，写法照 OKX 的一致性测试 packages/service/src/exchanges/okx/conformance.test.ts）：
// 模拟行情的 K 线经历史块缓存、落进本地仓库、再读出来，要与直接从源取的逐项相等；第二次读（新的进程：新的缓存对象，内存是空的）不再问源，断网也读得出已存的；
// 币安样子的 K 线（带主动买入量）也进仓库；没过完的最新一块走增量更新（最后一根先存成没收完的，下次被替换、不重复）；数据源重连触发回补。

const NOW = Date.UTC(2026, 9, 25, 12, 0, 0)
const clock = { now: () => NOW, every: () => () => {} }
const feed = createSimFeed(clock)
const { instruments } = loadSimDirectory(clock)
const ASHARE = instruments.find((i) => i.venue === 'XSHG')!
const signal = () => new AbortController().signal

let root: string
let live: ServiceHistoryCache[]
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-service-warehouse-'))
  live = []
})
afterEach(async () => {
  await Promise.all(live.map((c) => c.close()))
  await rm(root, { recursive: true, force: true })
})

/**
 * 一个会数请求的、可以「断网」的源：包着模拟行情。plain 为真时把 K 线整理成真实 A 股连接器给的样子（没有主动买入量、成交量是整股）；
 * 为假时整理成币安的样子（成交量与主动买入量都是三位小数，买入量不超过成交量）。模拟行情本身的 K 线是逐段浮点累加的，标准装不下，所以都要整理。
 */
function sourceOf(plain = true) {
  const state = { calls: 0, offline: false }
  const served: ServedFeed = {
    ...feed,
    async getBars(request: BarsRequest) {
      state.calls++
      if (state.offline) throw new Error('断网了')
      return direct(request, plain)
    },
    subscribeBars: feed.subscribeBars as ServedFeed['subscribeBars'],
  }
  return { state, served }
}

const direct = async (request: BarsRequest, plain: boolean) =>
  (await feed.getBars(request)).map((bar) => {
    if (!plain) {
      const volume = Math.round(bar.volume * 1000) / 1000
      return { ...bar, volume, buyVolume: Math.min(volume, Math.round((bar.buyVolume ?? 0) * 1000) / 1000) }
    }
    const { buyVolume: _omit, ...rest } = bar
    return { ...rest, volume: Math.round(bar.volume) }
  })

function open(options: { now?: () => number; backfill?: boolean; takeOverMs?: number } = {}) {
  const service = createServiceHistoryCache(root, undefined, { now: () => NOW, backfill: false, ...options })
  live.push(service)
  return service
}

const DAY = 86_400_000
const requests = (symbol: string, interval: string, from: number, to: number, limit: number): BarsRequest => ({
  symbol,
  interval,
  start: from,
  end: to,
  limit,
  signal: signal(),
})

describe('模拟行情的 K 线经仓库读出', () => {
  it('A 股日线：第一次从源取并存进仓库，第二次（新缓存对象）从仓库读，逐项相等、不问源；断网也读得出', async () => {
    const { state, served } = sourceOf()
    // 请求的终点离现在远一点：终点所在的那个 28 天的块要整块过完才进缓存，没过完的块每次都直接问源（历史块缓存的设计）
    const request = requests(ASHARE.ref, 'D', NOW - 130 * DAY, NOW - 40 * DAY, 200)
    const want = await direct(request, true)
    expect(want.length).toBeGreaterThan(30)

    const first = open()
    const viaFirst = await first.cache.wrap(served, 'sim').getBars(request)
    expect(viaFirst).toEqual(want)
    await first.close()
    const series = await (await first.warehouse)!.list()
    expect(series.map((s) => s.instrument)).toContain(ASHARE.ref) // 真的进了仓库，不是旧缓存

    const calls = state.calls
    state.offline = true // 断网
    const second = open()
    const viaSecond = await second.cache.wrap(served, 'sim').getBars({ ...request, signal: signal() })
    expect(viaSecond).toEqual(want)
    expect(state.calls).toBe(calls) // 一次都没问源
  })

  it('A 股 1 分钟线：同样逐项相等', async () => {
    const { served } = sourceOf()
    const day = Date.UTC(2026, 8, 14) // 2026-09-14 周一，早于现在一个多月，所在的块都过完了
    const request = requests(ASHARE.ref, 'M1', day, day + 2 * DAY, 2000)
    const want = await direct(request, true)
    expect(want.length).toBeGreaterThan(200)
    const first = open()
    expect(await first.cache.wrap(served, 'sim').getBars(request)).toEqual(want)
    await first.close()
    expect((await (await first.warehouse)!.list()).map((s) => s.schema)).toEqual(['ohlcv-1m'])
    const second = open()
    expect(await second.cache.wrap(served, 'sim').getBars({ ...request, signal: signal() })).toEqual(want)
  })
})

describe('币安样子的 K 线（带主动买入量）也进仓库', () => {
  it('主动买入量存进仓库、读回来逐项相等；第二次不问源，断网也读得出', async () => {
    const { state, served } = sourceOf(false)
    const request = requests(ASHARE.ref, 'D', NOW - 130 * DAY, NOW - 40 * DAY, 200)
    const want = await direct(request, false)
    expect(want.some((bar) => ((bar as { buyVolume?: number }).buyVolume ?? 0) > 0)).toBe(true)
    const first = open()
    expect(await first.cache.wrap(served, 'sim').getBars(request)).toEqual(want)
    await first.close()
    expect((await (await first.warehouse)!.list()).map((s) => s.instrument)).toContain(ASHARE.ref)
    const calls = state.calls
    state.offline = true
    const second = open()
    expect(await second.cache.wrap(served, 'sim').getBars({ ...request, signal: signal() })).toEqual(want)
    expect(state.calls).toBe(calls)
  })
})

describe('没过完的最新一块：增量更新', () => {
  const SPAN = 28 * DAY
  const chunkStart = Math.floor(NOW / SPAN) * SPAN
  const today = chunkStart + 10 * DAY // 这一天中午是「现在」，这一天的那根没收完
  const clock = { value: 0 }
  beforeEach(() => {
    clock.value = today + 12 * 3_600_000
  })

  /** 每天一根日线：close = 第几天 + version，version 变了就是同一根的值变了（这一天收完以后的值与盘中不同）。 */
  function upstream() {
    const state = { version: 0, asked: [] as [number | undefined, number | undefined][], offline: false }
    const served: ServedFeed = {
      ...feed,
      async getBars(request: BarsRequest) {
        state.asked.push([request.start, request.end])
        if (state.offline) throw new Error('断网了')
        const out = []
        const first = Math.ceil((request.start ?? chunkStart) / DAY) * DAY
        for (let time = first; time <= (request.end ?? 0) && time <= clock.value; time += DAY)
          out.push({
            time,
            open: 100,
            high: 200,
            low: 50,
            close: 100 + (time - chunkStart) / DAY + (time === today ? state.version : 0),
            volume: 1000,
          })
        return out
      },
      subscribeBars: feed.subscribeBars as ServedFeed['subscribeBars'],
    }
    return { state, served }
  }
  const ask = (cache: ServiceHistoryCache, served: ServedFeed) =>
    cache.cache.wrap(served, 'sim').getBars({
      symbol: ASHARE.ref,
      interval: 'D',
      start: chunkStart + 2 * DAY,
      end: clock.value,
      limit: 100,
      signal: signal(),
    })

  it('最后一根先存成没收完的；下一天 update 之后被替换成收完的值，不重复，只问了缺的那一段', async () => {
    const { state, served } = upstream()
    const first = open({ now: () => clock.value })
    const bars = await ask(first, served)
    expect(bars.map((bar) => bar.time)).toEqual(Array.from({ length: 9 }, (_, i) => chunkStart + (2 + i) * DAY))
    expect(bars.at(-1)).toMatchObject({ time: today, close: 110 })
    // 存进仓库了：闭合的覆盖到今天零点，今天那根在暂定帧里
    const warehouse = (await first.warehouse)!
    const series = { schema: 'ohlcv-1d' as const, instrument: ASHARE.ref }
    const to = BigInt(today) * 1_000_000n
    expect((await warehouse.coverage(series)).at(-1)?.to).toBe(to)
    const stored = await warehouse.read({ ...series, start: to, end: to + 86_400_000_000_000n })
    expect(stored.map((r) => r.close)).toEqual([110_000_000_000n])
    await first.close()

    // 第二天（新进程）：昨天（today）收完了，值变了
    clock.value = today + DAY + 3_600_000
    state.version = 5
    state.asked.length = 0
    const second = open({ now: () => clock.value })
    const again = await ask(second, served)
    expect(again.map((bar) => bar.time)).toEqual(Array.from({ length: 10 }, (_, i) => chunkStart + (2 + i) * DAY))
    expect(again.filter((bar) => bar.time === today)).toHaveLength(1)
    expect(again.find((bar) => bar.time === today)).toMatchObject({ close: 115 }) // 被替换
    expect(again.find((bar) => bar.time === today - DAY)).toMatchObject({ close: 109 }) // 更早的没重取
    // 只问了缺的：从上次闭合覆盖的末尾（today）起，没有再把整块取一遍
    expect(state.asked.every(([start]) => start === today)).toBe(true)
  })

  it('数据源断了：错误原样抛出，仓库里已存的不丢', async () => {
    const { state, served } = upstream()
    const first = open({ now: () => clock.value })
    await ask(first, served)
    await first.close()
    state.offline = true
    const second = open({ now: () => clock.value })
    await expect(ask(second, served)).rejects.toThrow('断网了')
    const warehouse = (await second.warehouse)!
    expect(
      await warehouse.read({ schema: 'ohlcv-1d', instrument: ASHARE.ref, start: 0n, end: 2n ** 62n }),
    ).toHaveLength(11)
  })
})

describe('旧的块缓存', () => {
  it('每次启动写入方把旧的 history/ 与 history-cache.json 整个删掉（不迁移）；只读的进程不动它们', async () => {
    await mkdir(join(root, 'history', 'binance', 'BTCUSDT~2eP', 'bars-M1'), { recursive: true })
    await writeFile(join(root, 'history', 'binance', 'BTCUSDT~2eP', 'bars-M1', 'x.json.gz'), 'old')
    await writeFile(join(root, 'history-cache.json'), '{"capBytes":1073741824}')
    const first = open()
    await first.warehouse
    expect(await readdir(root)).not.toContain('history')
    expect(await readdir(root)).not.toContain('history-cache.json')
    // 第二个进程拿不到写入锁，只读：新造出来的旧文件它不删
    await writeFile(join(root, 'history-cache.json'), '{}')
    const second = open()
    expect((await second.warehouse)!.readOnly).toBe(true)
    expect(await readdir(root)).toContain('history-cache.json')
  })
})

describe('回补由事件触发', () => {
  const seriesOf = () => ({ schema: 'ohlcv-1d' as const, instrument: ASHARE.ref })
  /** 两个相隔很远的块（中间有洞）存进仓库，不开回补。 */
  async function seedWithHole(served: ServedFeed) {
    const first = open()
    const wrapped = first.cache.wrap(served, 'sim')
    await wrapped.getBars(requests(ASHARE.ref, 'D', NOW - 200 * DAY, NOW - 180 * DAY, 200))
    await wrapped.getBars(requests(ASHARE.ref, 'D', NOW - 100 * DAY, NOW - 80 * DAY, 200))
    await first.close()
  }

  it('服务启动时补上仓库里的缺口（取数走数据源）', async () => {
    const { state, served } = sourceOf()
    await seedWithHole(served)
    state.calls = 0
    const second = open({ backfill: true })
    second.cache.wrap(served, 'sim')
    await (await second.backfill)!.idle()
    expect(state.calls).toBeGreaterThan(0)
    expect((await (await second.warehouse)!.coverage(seriesOf())).length).toBe(1) // 洞补上了
  })

  it('启动时没拿到写入锁、后来接过锁后自动补跑历史回补（#3478）', async () => {
    const { state, served } = sourceOf()
    await seedWithHole(served)
    state.calls = 0
    const holder = open({ backfill: false })
    expect((await holder.warehouse)!.readOnly).toBe(false)

    const reports: number[] = []
    const follower = createServiceHistoryCache(root, undefined, {
      now: () => NOW,
      backfill: true,
      takeOverMs: 10,
      onBackfill: (report) => reports.push(report.filled.length),
    })
    live.push(follower)
    follower.cache.wrap(served, 'sim')
    const warehouse = (await follower.warehouse)!
    expect(warehouse.readOnly).toBe(true)
    expect(await follower.backfill).toBeUndefined()
    expect(state.calls).toBe(0)

    await holder.close()
    await expect.poll(() => warehouse.readOnly).toBe(false)
    await expect.poll(async () => (await follower.backfill) !== undefined).toBe(true)
    await (await follower.backfill)!.idle()
    expect(state.calls).toBeGreaterThan(0)
    expect((await warehouse.coverage(seriesOf())).length).toBe(1)
    expect(reports.length).toBeGreaterThan(0)
  })

  it('数据源重连上之后补它那些序列的缺口；别的来源重连不碰；没有重连就不补', async () => {
    const { state, served } = sourceOf()
    const service = open({ backfill: true })
    const wrapped = service.cache.wrap(served, 'sim')
    const backfill = (await service.backfill)!
    await backfill.idle() // 启动那一遍：仓库是空的，什么都不补
    await wrapped.getBars(requests(ASHARE.ref, 'D', NOW - 200 * DAY, NOW - 180 * DAY, 200))
    await wrapped.getBars(requests(ASHARE.ref, 'D', NOW - 100 * DAY, NOW - 80 * DAY, 200))
    const warehouse = (await service.warehouse)!
    expect((await warehouse.coverage(seriesOf())).length).toBeGreaterThan(1) // 中间有洞
    state.calls = 0
    await backfill.idle()
    expect(state.calls).toBe(0) // 没有触发就不补
    service.reconnected('other-source')
    await backfill.idle()
    expect(state.calls).toBe(0)
    service.reconnected('sim')
    await backfill.idle()
    expect(state.calls).toBeGreaterThan(0)
    expect((await warehouse.coverage(seriesOf())).length).toBe(1)
  })

  it('包缓存时给了整块检查（accept，#3031）：回补取到的也过一遍，不齐就不写进仓库、洞留着', async () => {
    const { served } = sourceOf()
    await seedWithHole(served)
    const second = open({ backfill: true })
    const checked: string[] = []
    second.cache.wrap(served, 'sim', {
      accept: (id) => {
        checked.push(id.interval)
        return '少 1 根'
      },
    })
    await (await second.backfill)!.idle()
    expect(checked.length).toBeGreaterThan(0)
    expect((await (await second.warehouse)!.coverage(seriesOf())).length).toBeGreaterThan(1) // 洞还在
  })

  it('清空本地历史时一并调 onClear（衍生品存档也清）；onClear 失败这次清空就失败', async () => {
    let cleared = 0
    const cache = createServiceHistoryCache(root, undefined, {
      backfill: false,
      onClear: async () => {
        cleared += 1
      },
    })
    live.push(cache)
    await cache.control.clear()
    expect(cleared).toBe(1)
    const failing = createServiceHistoryCache(join(root, 'b'), undefined, {
      backfill: false,
      onClear: () => Promise.reject(new Error('清不掉')),
    })
    live.push(failing)
    await expect(failing.control.clear()).rejects.toThrow('清不掉')
  })
})
