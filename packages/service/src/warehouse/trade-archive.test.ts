// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, open, readdir, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { isBackground } from '../priority.ts'
import {
  createTradeArchive,
  sealPages,
  TRADE_WINDOW_MAX_ROWS,
  TradeWindowLimit,
  type TradeArchive,
  type TradeArchivePort,
} from './trade-archive.ts'
import { INDEX_FRAME_LEN, INDEX_PATTERN } from './dbn.ts'
import type { TradeRow } from './trade-frames.ts'
import { DEFAULT_TRADE_SETTINGS, openTradeSettings, type TradeSettingsData } from './trade-settings.ts'
import type { TradesStore } from './trades-store.ts'
import { openWarehouse } from './warehouse.ts'

const BTC = 'BTCUSDT-PERP.OKX'
const DAY = 86_400_000
/** 某个 UTC 日的中午。 */
const NOON = Date.UTC(2026, 11, 20, 12)
const SECOND = 1000

/** 假交易所：成交号从 1 起连着，第 i 笔在 start + i 秒；missing 里的号本来就没有。 */
function fakeExchange(options: { first: number; last: number; at: (id: number) => number }) {
  const state = {
    ...options,
    missing: new Set<number>(),
    pages: [] as number[],
    fail: 0,
    floor: 0,
    background: true,
    decimals: 2,
    refused: '',
  }
  const rowOf = (id: number, count = 1): TradeRow => ({
    id,
    count,
    time: state.at(id),
    price: (100 + (id % 5)) * 1e9,
    size: count,
    side: id % 3 === 0 ? 'sell' : 'buy',
  })
  let emit: (rows: TradeRow[]) => void = () => {}
  let link: (up: boolean) => void = () => {}
  let up = true
  let subscribed = false
  const port: TradeArchivePort = {
    source: 'okx',
    pageRows: 10,
    describe: async () => (state.refused ? { refused: state.refused } : { decimals: state.decimals }),
    subscribe(_instrument, _decimals, on) {
      emit = on
      subscribed = true
      return () => {
        emit = () => {}
        subscribed = false
      }
    },
    onLink(listener) {
      link = listener
      return () => {}
    },
    linkUp: () => up,
    async page(_instrument, _decimals, before) {
      state.pages.push(before)
      state.background &&= isBackground()
      if (state.fail > 0) {
        state.fail -= 1
        throw new Error('OKX 50011 Too Many Requests')
      }
      const rows: TradeRow[] = []
      for (
        let id = Math.min(before - 1, state.last);
        rows.length < 10 && id >= Math.max(state.first, state.floor);
        id--
      )
        if (!state.missing.has(id)) rows.unshift(rowOf(id))
      return rows
    },
  }
  return {
    state,
    port,
    rowOf,
    subscribed: () => subscribed,
    push: (...rows: TradeRow[]) => emit(rows),
    setLink(next: boolean) {
      up = next
      link(next)
    },
  }
}

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'kv-trades-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  return dir
}

/** 开一份存档；waits 记下它每次歇多久（歇是立刻醒的，但没活时停住，免得空转）。 */
async function start(
  dir: string,
  exchange: ReturnType<typeof fakeExchange>,
  options: {
    now?: () => number
    settings?: Partial<TradeSettingsData>
    store?: (store: TradesStore) => TradesStore
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  } = {},
) {
  const now = options.now ?? (() => NOON)
  const warehouse = await openWarehouse({ dir: join(dir, 'warehouse'), now })
  const settings = await openTradeSettings(join(dir, 'trade-archive.json'))
  if (options.settings || settings.get() === DEFAULT_TRADE_SETTINGS)
    await settings.set({ instruments: [BTC], days: 1, ...options.settings })
  const waits: number[] = []
  const logs: string[] = []
  const archive = createTradeArchive({
    store: options.store?.(warehouse.trades) ?? warehouse.trades,
    settings,
    now,
    log: (message) => logs.push(message),
    sleep: (ms, signal) => {
      waits.push(ms)
      if (options.sleep) return options.sleep(ms, signal)
      // 让出一轮事件循环：真的歇会等很久，这里只要别空转。
      if (signal.aborted || (ms < 60_000 && waits.length < 200)) return new Promise((resolve) => setImmediate(resolve))
      return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
    },
  })
  let open = true
  const stop = async () => {
    if (!open) return
    open = false
    await archive.close()
    await warehouse.close()
  }
  cleanups.push(stop)
  archive.attach(exchange.port)
  await vi.waitFor(async () => expect((await archive.coverage(BTC, 0, now())) !== null).toBe(true))
  // 订阅上了才能推：早推的一笔没人收。
  if (settings.get().instruments.includes(BTC)) await vi.waitFor(() => expect(exchange.subscribed()).toBe(true))
  return { archive, warehouse, settings, waits, logs, stop, now }
}

const idsOf = async (archive: TradeArchive, from = 0, to = Infinity) =>
  (await archive.trades(BTC, from, to)).map((trade) => Number(trade.id))
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
// 真的读写盘：盘忙的时候一次写要等好几秒。
const settled = (check: () => unknown) => vi.waitFor(check, { timeout: 20_000 })

/** 每 2 秒一笔、价位轮着变：并不到一起，成交号与行一一对应。 */
const every2s = (start: number) => (id: number) => start + id * 2 * SECOND

describe('逐笔存档：收与补', () => {
  it('收到实时成交后往回补到保留天数的头，请求都是后台的', async () => {
    const exchange = fakeExchange({ first: 1, last: 300, at: every2s(NOON - 700 * SECOND) })
    const { archive } = await start(await tempDir(), exchange)
    exchange.push(exchange.rowOf(301))
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 301)))
    expect(exchange.state.background).toBe(true)
  })

  it('回放撮合认的那一段：从最新一段一笔不缺的整点起，录着就到现在，断着就到最后一笔；变了通知', async () => {
    const exchange = fakeExchange({ first: 1, last: 5400, at: every2s(NOON - 3 * 3600 * SECOND) })
    const { archive } = await start(await tempDir(), exchange)
    let told = 0
    archive.watch(() => told++)
    expect(archive.kept()).toEqual([])
    exchange.push(exchange.rowOf(5401))
    await settled(async () => expect(await idsOf(archive)).toHaveLength(5401))
    await settled(() => expect(archive.kept()).toEqual([{ instrument: BTC, from: expect.any(Number), to: null }]))
    expect(archive.kept()[0].from).toBeLessThanOrEqual(NOON - 2 * 3600 * SECOND)
    expect(archive.kept()[0].from % (3600 * SECOND)).toBe(0)
    await settled(() => expect(told).toBeGreaterThan(0))
    exchange.setLink(false)
    expect(archive.kept()[0].to).toBe(exchange.rowOf(5401).time)
  })

  it('重复、乱序的推送只留一份，按成交号排好', async () => {
    const exchange = fakeExchange({ first: 100, last: 99, at: every2s(NOON - 700 * SECOND) })
    const { archive } = await start(await tempDir(), exchange)
    const { rowOf } = exchange
    exchange.push(rowOf(105), rowOf(103), rowOf(104))
    exchange.push(rowOf(104), rowOf(106), rowOf(105))
    expect(await idsOf(archive)).toEqual([103, 104, 105, 106])
  })

  it('断线期间漏掉的几笔：先如实报缺口，重连后补上', async () => {
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const { archive } = await start(await tempDir(), exchange)
    exchange.push(...range(1, 20).map((id) => exchange.rowOf(id)))
    exchange.setLink(false)
    const down = await archive.coverage(BTC, exchange.state.at(1), NOON)
    expect(down!.from).toBeGreaterThan(NOON)
    exchange.state.fail = 2
    exchange.setLink(true)
    exchange.push(exchange.rowOf(51))
    const gap = await archive.coverage(BTC, exchange.state.at(1), NOON)
    expect(gap).toMatchObject({
      rest: 'filling',
      gaps: [{ from: exchange.state.at(20), to: exchange.state.at(51), lost: false }],
    })
    exchange.state.last = 51
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 51)))
    expect(await archive.coverage(BTC, exchange.state.at(2), NOON)).toEqual({
      from: exchange.state.at(2),
      rest: 'complete',
      gaps: [],
    })
  })

  it('断网时往回补一直失败、越等越久；一连上就接着补，不等那一次歇完', async () => {
    const exchange = fakeExchange({ first: 1, last: 50, at: every2s(NOON - 700 * SECOND) })
    let resting = 0
    // 歇着的只有被叫醒才起来。
    const sleep = (ms: number, signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        if (signal.aborted) return resolve()
        if (ms < 60_000) resting += 1
        signal.addEventListener('abort', () => resolve(), { once: true })
      })
    const { archive } = await start(await tempDir(), exchange, { sleep })
    exchange.state.fail = Infinity
    exchange.push(exchange.rowOf(51))
    await settled(() => expect(resting).toBe(1))
    exchange.setLink(false)
    exchange.state.fail = 0
    // 来了新活也不提前试：限频的时候要等够。
    await archive.set({ days: 2 })
    expect(await idsOf(archive)).toEqual([51])
    exchange.setLink(true)
    // 断网那会儿的报错不留在设置页上。
    const status = await archive.status()
    expect(status.available && status.items[0].error).toBeUndefined()
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 51)))
  })

  it('交易所给不出的缺口标成补不回来，不装作连续', async () => {
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const { archive } = await start(await tempDir(), exchange)
    exchange.push(...range(1, 20).map((id) => exchange.rowOf(id)))
    exchange.state.last = 51
    exchange.state.floor = 45
    exchange.push(exchange.rowOf(51))
    await settled(async () => {
      const coverage = await archive.coverage(BTC, exchange.state.at(1), NOON)
      expect(coverage).toMatchObject({ rest: 'lost', lost: { from: exchange.state.at(20), to: exchange.state.at(45) } })
      expect(coverage!.gaps).toEqual([{ from: exchange.state.at(20), to: exchange.state.at(45), lost: true }])
    })
  })

  it('刚发生的缺口交易所暂时答不出：先等着，不当成补不回来', async () => {
    // 缺口前的那一笔很早、缺口后的刚到：按缺口本身的时间是新的。
    const at = (id: number) => (id <= 20 ? NOON - 3600 * SECOND + id : NOON - SECOND + id)
    let clock = NOON
    const exchange = fakeExchange({ first: 1, last: 20, at })
    const { archive } = await start(await tempDir(), exchange, { now: () => clock })
    exchange.push(...range(1, 20).map((id) => exchange.rowOf(id)))
    exchange.push(exchange.rowOf(31))
    const asked = () => exchange.state.pages.filter((before) => before === 31).length
    await settled(() => expect(asked()).toBeGreaterThan(0))
    expect(await archive.coverage(BTC, at(20), NOON)).toMatchObject({ rest: 'filling', gaps: [{ lost: false }] })
    // 落库了就补上。
    exchange.state.last = 31
    clock += 3 * SECOND
    exchange.push(exchange.rowOf(32))
    await archive.set({})
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 32)))
  })

  it('重连上了、还没收到新成交：最新那一段不算到现在', async () => {
    const exchange = fakeExchange({ first: 1, last: 20, at: every2s(NOON - 700 * SECOND) })
    const { archive } = await start(await tempDir(), exchange)
    exchange.push(...range(1, 20).map((id) => exchange.rowOf(id)))
    const recording = async () => {
      const status = await archive.status()
      return status.available && status.items[0].recording
    }
    expect(await recording()).toBe(true)
    expect((await archive.coverage(BTC, exchange.state.at(10), NOON))!.rest).toBe('complete')
    exchange.setLink(false)
    exchange.setLink(true)
    expect(await recording()).toBe(false)
    // 最后一笔到现在这一段写成正在补的缺口：界面先画它前面的，不是整张图空着。
    expect(await archive.coverage(BTC, exchange.state.at(10), NOON)).toEqual({
      from: NOON + 1,
      rest: 'filling',
      gaps: [{ from: exchange.state.at(20), to: NOON, lost: false }],
    })
  })

  it('重复推来的不再存一遍，存进去的不和已存的重叠', async () => {
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const { archive, warehouse, logs } = await start(await tempDir(), exchange)
    exchange.push(...range(1, 10).map((id) => exchange.rowOf(id)))
    await archive.set({ instruments: [] })
    await archive.set({ instruments: [BTC] })
    await vi.waitFor(() => expect(exchange.subscribed()).toBe(true))
    exchange.push(...range(5, 12).map((id) => exchange.rowOf(id)), exchange.rowOf(7), exchange.rowOf(12))
    await archive.close()
    expect(logs).toEqual([])
    expect(await warehouse.trades.runs(BTC)).toMatchObject([{ firstId: 1, lastId: 12 }])
    const seen: number[] = []
    await warehouse.trades.read(BTC, 0, NOON, (columns) => seen.push(...columns.id.subarray(0, columns.rows)))
    expect(seen).toEqual(range(1, 12))
    await expect(
      warehouse.trades.append({ instrument: BTC, source: 'okx', decimals: 2, rows: [exchange.rowOf(12)] }),
    ).rejects.toThrow('已经存过')
  })

  it('补到一半时柱只给整根的，不拿半根冒充', async () => {
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const { archive } = await start(await tempDir(), exchange)
    // 第一笔落在 11:49:20，五分钟柱从 11:50 起才是整的。
    exchange.push(...range(30, 200).map((id) => exchange.rowOf(id)))
    const found = (await archive.timeBars({ instrument: BTC, ms: 300_000, tickSize: 1, start: NOON - 3600 * SECOND }))!
    expect(found.from).toBe(NOON - 600 * SECOND)
    expect(found.bars.map((bar) => bar.time)).toEqual([NOON - 600 * SECOND, NOON - 300 * SECOND])
    expect(found.bars[0].volume).toBeCloseTo(1.5, 9)
  })

  it('交易所改了下单步长：以前存的按新刻度换算，量不变', async () => {
    const dir = await tempDir()
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const first = await start(dir, exchange)
    exchange.push(...range(1, 10).map((id) => exchange.rowOf(id)))
    await first.stop()
    exchange.state.decimals = 4
    const { archive } = await start(dir, exchange)
    exchange.push({ ...exchange.rowOf(11), size: 700 })
    const amounts = (await archive.trades(BTC, 0, Infinity)).map((trade) => trade.amount)
    expect(amounts).toEqual([...Array.from({ length: 10 }, () => 0.01), 0.07])
    const rows = await archive.volumeAtPrice(BTC, NOON - 700 * SECOND, NOON, 1)
    expect(rows!.reduce((sum, row) => sum + row.volume, 0)).toBeCloseTo(0.17, 9)
  })

  it('单笔数量超过 32 位整数（PEPE、SHIB 这类）：原样存、原样读', async () => {
    const dir = await tempDir()
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const first = await start(dir, exchange)
    const sizes = [5, 2 ** 32 - 1, 2 ** 32, 123_456_789_012, 7]
    exchange.push(...sizes.map((size, i) => ({ ...exchange.rowOf(i + 1), size })))
    await first.stop()
    expect(first.logs).toEqual([])
    const { archive } = await start(dir, exchange)
    const trades = await archive.trades(BTC, 0, Infinity)
    expect(trades.map((trade) => Math.round(trade.amount * 100))).toEqual(sizes)
    expect(trades.map((trade) => Number(trade.id))).toEqual(range(1, 5))
  })

  it('重启后接着录：存过的还在，关着的那段按成交号补齐，不重', async () => {
    const dir = await tempDir()
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const first = await start(dir, exchange)
    exchange.push(...range(1, 30).map((id) => exchange.rowOf(id)))
    await first.stop()
    exchange.state.last = 80
    const second = await start(dir, exchange)
    expect(await idsOf(second.archive)).toEqual(range(1, 30))
    exchange.push(exchange.rowOf(81))
    await settled(async () => expect(await idsOf(second.archive)).toEqual(range(1, 81)))
  })

  it('被限频：越等越久，之后从原处接着补', async () => {
    const exchange = fakeExchange({ first: 1, last: 100, at: every2s(NOON - 700 * SECOND) })
    exchange.state.fail = 12
    const { archive, waits } = await start(await tempDir(), exchange)
    exchange.push(exchange.rowOf(101))
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 101)))
    const retries = waits.filter((ms) => ms < 60_000)
    expect(retries.slice(0, 3)).toEqual([2000, 4000, 8000])
  })

  it('一批取到一半被限频：头上连着取到的那几页留下，不重取', async () => {
    const exchange = fakeExchange({ first: 1, last: 300, at: every2s(NOON - 700 * SECOND) })
    const page = exchange.port.page
    let calls = 0
    exchange.port.page = (...args) => (++calls === 12 ? Promise.reject(new Error('OKX 50011')) : page(...args))
    const { archive } = await start(await tempDir(), exchange)
    exchange.push(exchange.rowOf(301))
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 301)))
    // 一共 30 页 + 探到头的一两页 + 失败的一页，加上失败时另两路已经在路上的。
    expect(calls).toBeLessThan(36)
  })

  it('同一个 IP 上还有别的程序、隔几页就被限一次：每次都取到了几页，就不越等越久', async () => {
    const exchange = fakeExchange({ first: 1, last: 300, at: every2s(NOON - 700 * SECOND) })
    const page = exchange.port.page
    let calls = 0
    exchange.port.page = (...args) => (++calls % 7 === 0 ? Promise.reject(new Error('OKX 50011')) : page(...args))
    const { archive, waits } = await start(await tempDir(), exchange)
    exchange.push(exchange.rowOf(301))
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 301)))
    const rests = waits.filter((ms) => ms < 60_000)
    expect(rests.length).toBeGreaterThan(3)
    expect(new Set(rests)).toEqual(new Set([2000]))
  })

  it('跨过 UTC 0 点的一段分到两个日文件，读出来还是连的', async () => {
    const midnight = NOON - 12 * 3600 * SECOND
    const exchange = fakeExchange({ first: 1, last: 60, at: every2s(midnight - 60 * SECOND) })
    const dir = await tempDir()
    const { archive } = await start(dir, exchange, { now: () => midnight + 300 * SECOND })
    exchange.push(exchange.rowOf(61))
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 61)))
    const [folder] = await readdir(join(dir, 'warehouse', 'data', 'trades'))
    expect(await readdir(join(dir, 'warehouse', 'data', 'trades', folder))).toEqual([
      '2026-12-19.dbn.zst',
      '2026-12-20.dbn.zst',
    ])
  })
})

describe('逐笔存档：补到头', () => {
  // 边界（两天前的 0 点）前后都有成交，第一笔不在整点上：每 97 秒一笔，和整点错开 13.7 秒。
  const LIMIT = NOON - DAY / 2 - DAY
  const at = (id: number) => LIMIT - 2 * DAY + 13_700 + id * 97 * SECOND
  const idAt = (time: number) => Math.floor((time - at(0)) / (97 * SECOND))

  /** 时间由测试拨：歇着的到点才醒。 */
  function clockwork(start: number) {
    let time = start
    const sleepers = new Set<{ at: number; wake: () => void }>()
    const settle = async () => {
      for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve))
    }
    return {
      now: () => time,
      sleep: (ms: number, signal: AbortSignal) =>
        new Promise<void>((resolve) => {
          if (signal.aborted) return resolve()
          const sleeper = { at: time + ms, wake: () => (sleepers.delete(sleeper), resolve()) }
          sleepers.add(sleeper)
          signal.addEventListener('abort', sleeper.wake, { once: true })
        }),
      async advance(ms: number) {
        time += ms
        for (const sleeper of sleepers) if (sleeper.at <= time) sleeper.wake()
        await settle()
      },
      settle,
    }
  }

  it('补满以后再过 24 小时：不再向交易所要，只写新录的；更早的成交不存；重启也只问一两页', async () => {
    const dir = await tempDir()
    const clock = clockwork(NOON)
    let live = idAt(NOON)
    const exchange = fakeExchange({ first: 1, last: live, at })
    let written = 0
    const counting = (store: TradesStore): TradesStore => ({
      ...store,
      append: (input) => ((written += input.rows.length), store.append(input)),
    })
    const { archive, warehouse, stop } = await start(dir, exchange, {
      now: clock.now,
      sleep: clock.sleep,
      store: counting,
    })
    const oldest = idAt(LIMIT) + 1
    expect(at(oldest)).toBeGreaterThan(LIMIT)
    expect(at(oldest - 1)).toBeLessThan(LIMIT)
    exchange.push(exchange.rowOf(++live))
    exchange.state.last = live
    const filling = async () => {
      const status = await archive.status()
      return status.available && status.items[0].filling
    }
    await settled(async () => {
      await clock.advance(SECOND)
      expect(await filling()).toBe(false)
    })
    const ids = await idsOf(archive)
    expect(ids).toEqual(range(oldest, live))
    expect((await archive.coverage(BTC, LIMIT, NOON))!.rest).toBe('complete')
    // 正好翻到边界那一页就停：路上最多多取两页。
    expect(exchange.state.pages.length).toBeLessThanOrEqual(Math.ceil((live - oldest + 1) / 10) + 3)

    const pages = exchange.state.pages.length
    for (let minute = 0; minute < 24 * 60; minute++) {
      await clock.advance(60_000)
      while (at(live + 1) <= clock.now()) {
        exchange.push(exchange.rowOf(++live))
        exchange.state.last = live
      }
    }
    expect(exchange.state.pages.length - pages).toBe(0)
    // 过了一个 0 点：最早的一天删掉了，剩下的仍然是从新的边界起一笔不缺。
    expect((await archive.coverage(BTC, LIMIT + DAY, clock.now()))!.rest).toBe('complete')
    expect((await warehouse.trades.days())[0].day).toBe((LIMIT + DAY) / DAY)
    await stop()
    // 每一笔只写过一次：没有写了又删的。
    expect(written).toBe(live - oldest + 1)

    const again = exchange.state.pages.length
    const second = await start(dir, exchange, { now: clock.now, sleep: clock.sleep })
    exchange.push(exchange.rowOf(++live))
    exchange.state.last = live
    for (let minute = 0; minute < 30; minute++) await clock.advance(60_000)
    expect(exchange.state.pages.length - again).toBeLessThanOrEqual(3)
    expect((await second.archive.coverage(BTC, LIMIT + DAY, clock.now()))!.rest).not.toBe('filling')
  }, 120_000)

  it('默认只补最近 3 天；点了往回补满才补到保留天数，已经存着的更早的不丢', async () => {
    const day = (n: number) => (Math.floor(NOON / DAY) - n) * DAY
    const hourly = (id: number) => day(6) + 1234 + id * 3600 * SECOND
    const last = Math.floor((NOON - hourly(0)) / (3600 * SECOND))
    const exchange = fakeExchange({ first: 1, last, at: hourly })
    const { archive } = await start(await tempDir(), exchange, { settings: { days: 5 } })
    exchange.push(exchange.rowOf(last + 1))
    exchange.state.last = last + 1
    const oldest = async () => hourly((await idsOf(archive))[0])
    await settled(async () => expect(await oldest()).toBe(day(3) + 1234))
    await settled(async () =>
      expect(await archive.coverage(BTC, day(5), NOON)).toMatchObject({ from: day(3), rest: 'end' }),
    )
    const status = await archive.set({ backfill: 'all' })
    expect(status).toMatchObject({ backfill: 'all', target: day(5) })
    await settled(async () => expect(await oldest()).toBe(day(5) + 1234))
  })
})

describe('逐笔存档：存不进盘', () => {
  /** 一段写到一半就失败；calls 记写了几次。 */
  function flaky() {
    const state = { broken: true, calls: 0, half: true, failures: Infinity }
    const wrap = (store: TradesStore): TradesStore => ({
      ...store,
      async append(input) {
        state.calls += 1
        if (state.calls > state.failures) state.broken = false
        if (!state.broken) return store.append(input)
        if (state.half) {
          state.half = false
          await store.append({ ...input, rows: input.rows.slice(0, Math.floor(input.rows.length / 2)) })
        }
        throw new Error('ENOSPC: no space left on device')
      },
    })
    return { state, wrap }
  }

  it('写到一半失败：一笔不丢，按退避重试（不是每来一笔就重写），好了以后接着写剩下的', async () => {
    let clock = NOON
    const { state, wrap } = flaky()
    const exchange = fakeExchange({ first: 1, last: 0, at: (id) => NOON - DAY / 4 + id })
    const { archive, warehouse } = await start(await tempDir(), exchange, { now: () => clock, store: wrap })
    exchange.push(...range(1, 20_000).map((id) => exchange.rowOf(id)))
    await settled(async () =>
      expect(await archive.status()).toMatchObject({ error: expect.stringContaining('ENOSPC') }),
    )
    expect(state.calls).toBe(1)
    expect(await warehouse.trades.runs(BTC)).toMatchObject([{ firstId: 1, lastId: 10_000 }])
    for (const id of range(20_001, 20_100)) exchange.push(exchange.rowOf(id))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state.calls).toBe(1)
    expect((await idsOf(archive)).length).toBe(20_100)
    // 退避过了还是失败：再等更久。
    clock += 2 * SECOND
    exchange.push(...range(20_101, 31_000).map((id) => exchange.rowOf(id)))
    await settled(() => expect(state.calls).toBe(2))
    await new Promise((resolve) => setTimeout(resolve, 20))
    clock += 2 * SECOND
    exchange.push(exchange.rowOf(31_001))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state.calls).toBe(2)
    state.broken = false
    clock += 2 * SECOND
    exchange.push(exchange.rowOf(31_002))
    await settled(async () => expect(await warehouse.trades.runs(BTC)).toMatchObject([{ firstId: 1, lastId: 31_002 }]))
    expect((await archive.status()) as object).not.toHaveProperty('error')
    expect((await idsOf(archive)).length).toBe(31_002)
  })

  it('补回来的写到一半失败：剩下的重取，不会永远存不进', async () => {
    const { state, wrap } = flaky()
    state.failures = 2
    const exchange = fakeExchange({ first: 1, last: 300, at: every2s(NOON - 700 * SECOND) })
    const { archive } = await start(await tempDir(), exchange, { store: wrap })
    exchange.push(exchange.rowOf(301))
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 301)))
  })
})

describe('逐笔存档：写入锁建不了', () => {
  it.each([
    ['no_hard_links', '不支持硬链接'],
    ['lock_failed', '写入锁建不了'],
  ] as const)('%s：不录，现状里带原因，改设置报这个原因，不说成别的服务在录', async (lockProblem, reason) => {
    const dir = await tempDir()
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON) })
    const warehouse = await openWarehouse({ dir: join(dir, 'warehouse'), now: () => NOON })
    const archive = createTradeArchive({
      store: { ...warehouse.trades, readOnly: true, lockProblem },
      settings: await openTradeSettings(join(dir, 'trade-archive.json')),
      now: () => NOON,
      sleep: () => new Promise((resolve) => setTimeout(resolve, 5)),
    })
    cleanups.push(async () => (await archive.close(), await warehouse.close()))
    archive.attach(exchange.port)
    expect(await archive.status()).toMatchObject({ available: true, readOnly: true, lockProblem })
    expect(exchange.subscribed()).toBe(false)
    await expect(archive.set({ days: 2 })).rejects.toThrow(reason)
  })
})

describe('逐笔存档：两个服务', () => {
  it('先开的退出后，后开的接着录：用它改过的设置，它存的都在', async () => {
    const dir = await tempDir()
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const first = await start(dir, exchange)
    exchange.push(...range(1, 10).map((id) => exchange.rowOf(id)))

    const other = fakeExchange({ first: 1, last: 0, at: exchange.state.at })
    const warehouse = await openWarehouse({ dir: join(dir, 'warehouse'), now: () => NOON, takeOverMs: 10 })
    const settings = await openTradeSettings(join(dir, 'trade-archive.json'))
    const archive = createTradeArchive({
      store: warehouse.trades,
      settings,
      now: () => NOON,
      sleep: () => new Promise((resolve) => setTimeout(resolve, 5)),
    })
    cleanups.push(async () => (await archive.close(), await warehouse.close()))
    archive.attach(other.port)
    expect(await archive.status()).toMatchObject({ readOnly: true })
    expect(await archive.coverage(BTC, 0, NOON)).toBeNull()
    await expect(archive.set({ days: 2 })).rejects.toThrow('另一个本机服务')
    await first.archive.set({ days: 7 })
    await first.stop()
    await settled(() => expect(other.subscribed()).toBe(true))
    expect(await archive.status()).toMatchObject({ readOnly: false, days: 7 })
    other.push(...range(11, 15).map((id) => other.rowOf(id)))
    expect(await idsOf(archive)).toEqual(range(1, 15))
    await archive.close()
    expect(await warehouse.trades.runs(BTC)).toMatchObject([{ firstId: 1, lastId: 15 }])
  })
})

describe('逐笔存档：没确认过的不删', () => {
  /** 60 天前起每天一笔的旧数据，A 留着 89 天；B 开的时候还是 30 天。 */
  async function handover() {
    const dir = await tempDir()
    const exchange = fakeExchange({ first: 1, last: 0, at: (id) => NOON - 60 * DAY + (id - 1) * DAY })
    const first = await start(dir, exchange, { settings: { days: 30 } })
    const warehouse = await openWarehouse({ dir: join(dir, 'warehouse'), now: () => NOON, takeOverMs: 10 })
    const settings = await openTradeSettings(join(dir, 'trade-archive.json'))
    // 接手的那一圈一直睡着：用户比它先动手。
    const archive = createTradeArchive({ store: warehouse.trades, settings, now: () => NOON, sleep: forever })
    cleanups.push(async () => (await archive.close(), await warehouse.close()))
    await first.archive.set({ days: 89 })
    exchange.push(...range(1, 61).map((id) => exchange.rowOf(id)))
    return { dir, exchange, first, warehouse, settings, archive }
  }
  const forever = (_ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))

  it('刚拿到写入锁、还没重读设置就被改：先重读再改，前一个进程留的天数不退回去', async () => {
    const { exchange, first, warehouse, settings, archive } = await handover()
    archive.attach(exchange.port)
    await first.stop()
    await settled(() => expect(warehouse.readOnly).toBe(false))
    expect(await archive.set({ backfill: 'all' })).toMatchObject({ days: 89, backfill: 'all' })
    expect(settings.get().days).toBe(89)
    expect((await warehouse.trades.days()).length).toBe(61)
  })

  it('只读的时候清空本地历史：不拿这边旧的设置盖掉正在录的那一个改过的', async () => {
    const { dir, archive, warehouse } = await handover()
    await archive.clear(() => warehouse.clear())
    expect((await openTradeSettings(join(dir, 'trade-archive.json'))).get().days).toBe(89)
  })

  it('设置文件读不出来：不按默认天数删；用户改的时候先问，确认了才删', async () => {
    const { dir, exchange, first, warehouse } = await handover()
    await first.stop()
    await settled(() => expect(warehouse.readOnly).toBe(false))
    const file = join(dir, 'trade-archive.json')
    await writeFile(file, '{')
    const settings = await openTradeSettings(file)
    const archive = createTradeArchive({ store: warehouse.trades, settings, now: () => NOON })
    archive.attach(exchange.port)
    await settled(() => expect(exchange.subscribed()).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect((await warehouse.trades.days()).length).toBe(61)
    // 自己记的东西不把读不出来的文件盖掉。
    expect(await readFile(file, 'utf8')).toBe('{')
    const asked = await archive.set({ days: 30 })
    expect(asked).toMatchObject({ confirm: { days: 30 } })
    expect((await warehouse.trades.days()).length).toBe(61)
    await archive.set({ days: 30, confirm: asked.available ? asked.confirm!.token : '' })
    expect((await warehouse.trades.days()).length).toBe(31)
    expect((await openTradeSettings(file)).get().days).toBe(30)
    await archive.close()
  })
})

describe('逐笔存档：删旧', () => {
  const daily = (start: number) => (id: number) => start + id * 3600 * SECOND

  it('过了保留天数的整天删掉', async () => {
    let now = NOON
    const exchange = fakeExchange({ first: 1, last: 0, at: daily(NOON - 60 * 3600 * SECOND) })
    const { archive, settings, warehouse } = await start(await tempDir(), exchange, {
      now: () => now,
      settings: { days: 5 },
    })
    exchange.push(...range(1, 60).map((id) => exchange.rowOf(id)))
    now = NOON + 1
    await archive.close()
    expect((await warehouse.trades.days()).length).toBe(3)
    await settings.set({ days: 1 })
    const again = createTradeArchive({ store: warehouse.trades, settings, now: () => now })
    again.attach(exchange.port)
    await settled(async () => expect((await warehouse.trades.days()).length).toBe(2))
    await again.close()
  })

  it('到了容量上限先删最旧的一天，记下来不再往那天以前补，今天的不删', async () => {
    const exchange = fakeExchange({ first: 1, last: 0, at: daily(NOON - 60 * 3600 * SECOND) })
    const { archive, warehouse, settings } = await start(await tempDir(), exchange, { settings: { days: 5 } })
    exchange.push(...range(1, 60).map((id) => exchange.rowOf(id)))
    await archive.close()
    const files = await warehouse.trades.days()
    const total = files.reduce((sum, file) => sum + file.bytes, 0)
    await settings.set({ capBytes: total - 1 })
    const again = createTradeArchive({ store: warehouse.trades, settings, now: () => NOON })
    again.attach(exchange.port)
    await settled(() => expect(settings.get().evicted).toBe(files[0].day))
    expect((await warehouse.trades.days()).map((file) => file.day)).toEqual(files.slice(1).map((file) => file.day))
    await settings.set({ capBytes: 1 })
    await again.close()
    const last = createTradeArchive({ store: warehouse.trades, settings, now: () => NOON })
    last.attach(exchange.port)
    await settled(async () =>
      expect((await warehouse.trades.days()).map((file) => file.day)).toEqual([NOON / DAY - 0.5]),
    )
    await last.close()
  })
})

describe('逐笔存档：文件坏了', () => {
  const MAGIC = Buffer.from('28b52ffd', 'hex')
  const short = () => new Promise<void>((resolve) => setTimeout(resolve, 5))
  async function recorded() {
    const dir = await tempDir()
    const exchange = fakeExchange({ first: 1, last: 200, at: every2s(NOON - 700 * SECOND) })
    const first = await start(dir, exchange)
    exchange.push(exchange.rowOf(201))
    await settled(async () => expect(await idsOf(first.archive)).toEqual(range(1, 201)))
    await first.stop()
    const folder = join(
      dir,
      'warehouse',
      'data',
      'trades',
      (await readdir(join(dir, 'warehouse', 'data', 'trades')))[0],
    )
    return { dir, exchange, file: join(folder, '2026-12-20.dbn.zst') }
  }

  it('末尾没写完：截掉那一帧，别的照用，缺的补回来', async () => {
    const { dir, exchange, file } = await recorded()
    await truncate(file, (await readFile(file)).length - 20)
    exchange.state.last = 201
    const { archive } = await start(dir, exchange)
    expect((await idsOf(archive)).length).toBeLessThan(201)
    exchange.push(exchange.rowOf(202))
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 202)))
  })

  it('中间被写坏：读到时丢掉那一帧，变成缺口重新取', async () => {
    const { dir, exchange, file } = await recorded()
    // 第一帧的数据：从文件头后面的索引帧里读出长度，改它的数据中间一个字节。
    const bytes = await readFile(file)
    const at = bytes.indexOf(MAGIC, 4)
    const handle = await open(file, 'r+')
    await handle.write(Buffer.from([bytes[at + 30] ^ 0xff]), 0, 1, at + 30)
    await handle.close()
    exchange.state.last = 201
    exchange.state.fail = Infinity
    const { archive } = await start(dir, exchange, { sleep: short })
    const from = exchange.state.at(1)
    const to = exchange.state.at(201)
    // 索引还好好的，没读过之前看不出来。
    expect((await archive.coverage(BTC, from + 1, to))!.rest).toBe('complete')
    const bars = (await archive.timeBars({ instrument: BTC, ms: 60_000, tickSize: 1, start: from + 1, end: to }))!
    expect(bars.rest).toBe('filling')
    expect(bars.from).toBeGreaterThan(from + 1)
    expect((await archive.coverage(BTC, from + 1, to))!.rest).toBe('filling')
    expect((await idsOf(archive)).length).toBeLessThan(201)
    // 不用改设置、不用等新成交：丢掉的那几笔自己去取回来，按价位的汇总也跟着对。
    exchange.state.fail = 0
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 201)))
    const rows = await archive.volumeAtPrice(BTC, from, to, 1)
    expect(rows!.reduce((sum, row) => sum + row.trades, 0)).toBe(201)
  })

  it('同一个文件坏了两帧：一次都丢掉，按天的汇总不留坏的那一份', async () => {
    const { dir, exchange, file } = await recorded()
    const bytes = await readFile(file)
    const handle = await open(file, 'r+')
    for (let at = bytes.indexOf(MAGIC, 4), hit = 0; at >= 0 && hit < 4; at = bytes.indexOf(MAGIC, at + 4), hit++)
      await handle.write(Buffer.from([bytes[at + 12] ^ 0xff]), 0, 1, at + 12)
    await handle.close()
    exchange.state.last = 201
    exchange.state.fail = Infinity
    const next = NOON + DAY
    const { archive, warehouse } = await start(dir, exchange, {
      now: () => next,
      settings: { days: 2 },
      sleep: short,
    })
    const day = NOON - DAY / 2
    const total = async () =>
      (await archive.volumeAtPrice(BTC, day, day + DAY - 1, 1))!.reduce((sum, row) => sum + row.trades, 0)
    expect(await total()).toBeLessThan(201)
    const left = (await warehouse.trades.runs(BTC)).reduce((sum, run) => sum + run.lastId - run.firstId + 1, 0)
    expect(await total()).toBe(left)
    exchange.state.fail = 0
    // 整个文件都没了，要有一笔新的才知道从哪儿往回接。
    exchange.push(exchange.rowOf(202))
    await settled(async () => expect(await total()).toBe(202))
  })

  /** 7 天前的一天，三帧（每帧 50 笔）；默认只往回补最近 3 天。 */
  async function threeFrames(options: {
    drop: 'index' | 'data' | 'ids' | 'length' | 'decimals' | 'time'
    frame?: number
  }) {
    const dir = await tempDir()
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 7 * DAY) })
    const first = await start(dir, exchange, { settings: { days: 30, backfill: 'recent' } })
    for (const from of [1, 51, 101]) {
      await vi.waitFor(() => expect(exchange.subscribed()).toBe(true))
      exchange.push(...range(from, from + 49).map((id) => exchange.rowOf(id)))
      await first.archive.set({ enabled: false })
      await first.archive.set({ enabled: true })
    }
    await first.stop()
    const root = join(dir, 'warehouse', 'data', 'trades')
    const file = join(root, (await readdir(root))[0], '2026-12-13.dbn.zst')
    const bytes = await readFile(file)
    const starts: number[] = []
    for (let at = bytes.indexOf(INDEX_PATTERN); at >= 0; at = bytes.indexOf(INDEX_PATTERN, at + 1)) starts.push(at)
    expect(starts.length).toBe(3)
    const second = starts[options.frame ?? 1]
    const at = {
      index: second,
      length: second + 32,
      decimals: second + 93,
      time: second + 19,
      data: second + INDEX_FRAME_LEN + 6,
      ids: second + INDEX_FRAME_LEN + bytes.readUInt32LE(second + 32),
    }[options.drop]
    bytes[at] ^= options.drop === 'time' ? 0x80 : options.drop === 'decimals' ? 1 : 0x1f
    await writeFile(file, bytes)
    return { dir, exchange, file }
  }

  it.each(['ids', 'index', 'length', 'data', 'decimals', 'time'] as const)(
    '中间一帧坏了（%s）：只丢那一帧，后面完好的留着；缺的那段标成要补，早于往回补的那几天也补回来',
    async (drop) => {
      const { dir, exchange } = await threeFrames({ drop })
      exchange.state.last = 150
      exchange.state.fail = Infinity
      const first = await start(dir, exchange, { sleep: short })
      const from = exchange.state.at(1) + 1
      const to = exchange.state.at(150)
      const kept = [...range(1, 50), ...range(101, 150)]
      expect(await idsOf(first.archive)).toEqual(kept)
      expect((await first.archive.coverage(BTC, from, to))!.gaps).toEqual([
        { from: exchange.state.at(50), to: exchange.state.at(101), lost: false },
      ])
      await settled(() => expect(exchange.state.pages.length).toBeGreaterThan(0))
      // 没补上就关了：下次接着补。
      await first.stop()
      const second = await start(dir, exchange, { sleep: short })
      expect(await idsOf(second.archive)).toEqual(kept)
      exchange.state.fail = 0
      await settled(async () => expect(await idsOf(second.archive)).toEqual(range(1, 150)))
      await settled(() => expect(second.settings.get().damaged).toEqual([]))
    },
  )

  it('第一帧的索引坏了：后面两帧留着，缺的照样标成要补、补回来', async () => {
    const { dir, exchange } = await threeFrames({ drop: 'index', frame: 0 })
    exchange.state.last = 150
    const { archive, settings } = await start(dir, exchange, { sleep: short })
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 150)))
    await settled(() => expect(settings.get().damaged).toEqual([]))
  })

  it('整个文件不认识：当没有，从头补', async () => {
    const { dir, exchange, file } = await recorded()
    const handle = await open(file, 'r+')
    await handle.write(Buffer.alloc(400), 0, 400, 0)
    await handle.close()
    exchange.state.last = 201
    const { archive } = await start(dir, exchange)
    expect(await idsOf(archive)).toEqual([])
    exchange.push(exchange.rowOf(202))
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 202)))
  })

  it('设置文件读不懂就用默认的', async () => {
    const dir = await tempDir()
    const file = join(dir, 'trade-archive.json')
    const handle = await open(file, 'w')
    await handle.write('{"days":-1}')
    await handle.close()
    expect((await openTradeSettings(file)).get()).toEqual(DEFAULT_TRADE_SETTINGS)
  })
})

describe('执行分析的只读逐笔窗口', () => {
  const instrument = '605990.XSHG'
  const row = (id: number, time: number, count = 1): TradeRow => ({
    id,
    count,
    time,
    price: (25 + id) * 1e9,
    size: 12_345,
    side: 'buy',
  })
  const emptyExchange = () => fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
  it('存档跨帧连续，始端之前、末端当时有成交才出具覆盖；同毫秒与聚合成交都保留', async () => {
    const exchange = emptyExchange()
    const { archive, warehouse } = await start(await tempDir(), exchange)
    const append = (rows: TradeRow[]) => warehouse.trades.append({ instrument, source: 'sim', decimals: 2, rows })
    expect(await archive.window(instrument, NOON, NOON + 2)).toBeNull()
    await append([row(10, NOON - 1), row(11, NOON)])
    await append([row(13, NOON, 2), row(14, NOON + 2)])
    const snapshot = await archive.window(instrument, NOON, NOON + 2)
    expect(snapshot?.coverage).toEqual({ from: NOON, rest: 'complete', gaps: [] })
    expect(snapshot?.trades.map((trade) => trade.id)).toEqual(['11', '13', '14'])
    expect(snapshot?.trades[0]).toEqual({ id: '11', price: 36, amount: 123.45, time: NOON, side: 'buy' })
    expect((await archive.window(instrument, NOON - 1, NOON + 2))?.coverage).toBeNull()
    expect((await archive.window(instrument, NOON, NOON + 3))?.coverage).toBeNull()
    expect(await archive.window(instrument, NOON + 1, NOON + 1)).toEqual({
      trades: [],
      coverage: { from: NOON + 1, rest: 'complete', gaps: [] },
    })
    expect(await archive.coverage(instrument, NOON, NOON + 2)).toBeNull()
    expect(exchange.state.pages).toEqual([])
    await archive.set({ enabled: false })
    expect(await archive.window(instrument, NOON, NOON + 2)).toBeNull()
  })
  it('断号或仓库报告坏帧保留读出的逐笔，不证明完整覆盖', async () => {
    let damage = false,
      removed = false,
      removing = false
    const { archive, warehouse } = await start(await tempDir(), emptyExchange(), {
      store: (store) => ({
        ...store,
        async runs(symbol) {
          return symbol === instrument && removed ? [] : store.runs(symbol)
        },
        async read(...args) {
          const broken = await store.read(...args)
          if (args[0] === instrument && removing) removed = true
          return broken || (args[0] === instrument && damage)
        },
      }),
    })
    const append = (rows: TradeRow[]) => warehouse.trades.append({ instrument, source: 'sim', decimals: 0, rows })
    await append([row(10, NOON - 1), row(11, NOON)])
    await append([row(13, NOON + 2)])
    const partial = await archive.window(instrument, NOON, NOON + 2)
    expect(partial?.coverage).toBeNull()
    expect(partial?.trades.map((trade) => trade.id)).toEqual(['11', '13'])
    await append([row(12, NOON + 1)])
    damage = true
    const broken = await archive.window(instrument, NOON, NOON + 2)
    expect(broken?.coverage).toBeNull()
    expect(broken?.trades.map((trade) => trade.id)).toEqual(['11', '12', '13'])
    damage = false
    removing = true
    expect((await archive.window(instrument, NOON, NOON + 2))?.coverage).toBeNull()
  })
  it('超过条数上限直接停止读取，不返回截断的前缀', async () => {
    const { archive } = await start(await tempDir(), emptyExchange(), {
      store: (store) => ({
        ...store,
        instruments: async () => [instrument],
        async read(symbol, from, to, visit) {
          if (symbol !== instrument) return store.read(symbol, from, to, visit)
          const rows = TRADE_WINDOW_MAX_ROWS + 1
          visit({
            rows,
            decimals: 0,
            id: Float64Array.from({ length: rows }, (_, i) => i + 1),
            time: new Float64Array(rows).fill(NOON),
            price: new Float64Array(rows).fill(25e9),
            size: new Float64Array(rows).fill(100),
            buy: new Uint8Array(rows).fill(1),
          })
          return false
        },
      }),
    })
    await expect(archive.window(instrument, NOON, NOON)).rejects.toBeInstanceOf(TradeWindowLimit)
  })
})

describe('逐笔存档：设置', () => {
  it('天数、上限调小会删掉存过的：没确认就不改也不删，说清会删几天、多少；确认了才删', async () => {
    const exchange = fakeExchange({ first: 1, last: 0, at: (id) => NOON - 27 * DAY + id * 6 * 3600 * SECOND })
    const { archive, warehouse, settings } = await start(await tempDir(), exchange, { settings: { days: 30 } })
    exchange.push(...range(1, 108).map((id) => exchange.rowOf(id)))
    await archive.set({ enabled: false })
    const files = await warehouse.trades.days()
    expect(files.length).toBe(28)
    const doomed = files.slice(0, -7)
    const bytes = doomed.reduce((sum, file) => sum + file.bytes, 0)
    const asked = await archive.set({ days: 6 })
    expect(asked).toMatchObject({ days: 30, confirm: { days: 21, bytes } })
    expect(await warehouse.trades.days()).toEqual(files)
    expect(settings.get().days).toBe(30)
    // 上限也一样；1 GB 的下限由线上约定管，这里直接给小的。
    const total = files.reduce((sum, file) => sum + file.bytes, 0)
    expect(await archive.set({ capBytes: total - 1 })).toMatchObject({ confirm: { days: 1, bytes: files[0].bytes } })
    expect(await warehouse.trades.days()).toEqual(files)
    // 不删东西的改动不用确认。
    expect(await archive.set({ days: 29 })).not.toHaveProperty('confirm')
    expect(await archive.set({ days: 60 })).not.toHaveProperty('confirm')
    expect(await warehouse.trades.days()).toEqual(files)
    const confirm = asked.available ? asked.confirm!.token : ''
    expect(await archive.set({ days: 6, confirm })).toMatchObject({ days: 6 })
    expect(await warehouse.trades.days()).toEqual(files.slice(-7))
  })

  it('确认的是当时说的那一批：会删的多了就不删，重新说清、重新确认；问着的时候不往会删的那几天补', async () => {
    let now = NOON
    // 每 6 小时一笔；10 号是 7 天前那天的第一笔，先只有它和它后面的。
    const at = (id: number) => NOON - 10 * DAY + id * 6 * 3600 * SECOND
    const exchange = fakeExchange({ first: 1, last: 0, at })
    const { archive, warehouse, settings } = await start(await tempDir(), exchange, {
      now: () => now,
      settings: { days: 30, backfill: 'recent' },
    })
    exchange.push(...range(10, 40).map((id) => exchange.rowOf(id)))
    // 关一次再开，内存里的落盘。
    await archive.set({ enabled: false })
    await archive.set({ enabled: true })
    await vi.waitFor(() => expect(exchange.subscribed()).toBe(true))
    exchange.push(exchange.rowOf(41))
    const tokenOf = (status: Awaited<ReturnType<TradeArchive['status']>>) =>
      status.available ? status.confirm : undefined
    const first = tokenOf(await archive.set({ days: 6 }))!
    const before = await warehouse.trades.days()
    // 另一个窗口点了往回补满：问着的这一会儿，会删的那几天不补。
    exchange.state.last = 41
    await archive.set({ backfill: 'all' })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(tokenOf(await archive.set({ days: 6 }))).toEqual(first)
    // 放久了才去补，补来的不在用户答应的里面。
    now += 61 * SECOND
    await archive.set({ backfill: 'all' })
    await settled(async () => expect((await warehouse.trades.days()).length).toBeGreaterThan(before.length))
    await settled(async () => {
      const [item] = ((await archive.status()) as { items: { filling: boolean }[] }).items
      expect(item.filling).toBe(false)
    })
    const files = await warehouse.trades.days()
    const again = tokenOf(await archive.set({ days: 6, confirm: first.token }))!
    expect(again.days).toBeGreaterThan(first.days)
    expect(again.bytes).toBeGreaterThan(first.bytes)
    expect(settings.get().days).toBe(30)
    expect(await warehouse.trades.days()).toEqual(files)
    expect(await archive.set({ days: 6, confirm: again.token })).toMatchObject({ days: 6 })
    expect(await warehouse.trades.days()).toEqual(files.slice(again.days))
  })

  it('确认的那一刻正往会删的那天写：等它写完再算，多出来的重新问', async () => {
    const at = (id: number) => NOON - 8 * DAY + id * SECOND
    const exchange = fakeExchange({ first: 1, last: 0, at })
    let gate: Promise<void> | null = null
    let blocked = false
    const { archive, warehouse } = await start(await tempDir(), exchange, {
      settings: { days: 30, backfill: 'recent' },
      store: (store) => ({
        ...store,
        get readOnly() {
          return store.readOnly
        },
        async append(input) {
          if (gate) {
            blocked = true
            await gate
          }
          return store.append(input)
        },
      }),
    })
    exchange.push(exchange.rowOf(101))
    await archive.set({ enabled: false })
    await archive.set({ enabled: true })
    await vi.waitFor(() => expect(exchange.subscribed()).toBe(true))
    const [{ bytes }] = await warehouse.trades.days()
    let open = () => {}
    gate = new Promise((resolve) => (open = resolve))
    exchange.state.last = 100
    await archive.set({ backfill: 'all' })
    await settled(() => expect(blocked).toBe(true))
    const asked = await archive.set({ days: 7 })
    expect(asked).toMatchObject({ confirm: { days: 1, bytes } })
    const token = asked.available ? asked.confirm!.token : ''
    open()
    const again = await archive.set({ days: 7, confirm: token })
    const files = await warehouse.trades.days()
    expect(again).toMatchObject({ days: 30, confirm: { bytes: files[0].bytes } })
    expect(files).toEqual([expect.objectContaining({ bytes: expect.any(Number) })])
    expect(files[0].bytes).toBeGreaterThan(bytes)
  })

  it('确认删掉以后，删之前就在路上的那几页到了：不写回去', async () => {
    const at = (id: number) => NOON - 8 * DAY + id * SECOND
    const exchange = fakeExchange({ first: 1, last: 0, at })
    const { archive, warehouse } = await start(await tempDir(), exchange, {
      settings: { days: 30, backfill: 'recent' },
    })
    exchange.push(exchange.rowOf(101))
    await archive.set({ enabled: false })
    await archive.set({ enabled: true })
    await vi.waitFor(() => expect(exchange.subscribed()).toBe(true))
    const page = exchange.port.page
    let open = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    exchange.port.page = async (...args) => (await gate, page(...args))
    exchange.state.last = 100
    await archive.set({ backfill: 'all' })
    const asked = await archive.set({ days: 7 })
    await archive.set({ days: 7, confirm: asked.available ? asked.confirm!.token : '' })
    expect(await warehouse.trades.days()).toEqual([])
    open()
    await vi.waitFor(() => expect(exchange.state.pages.length).toBeGreaterThan(0))
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(await warehouse.trades.days()).toEqual([])
    expect(await idsOf(archive)).toEqual([])
  })

  it('总开关：关了不录、不答，存过的留着；开了接着录', async () => {
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const { archive } = await start(await tempDir(), exchange)
    exchange.push(...range(1, 5).map((id) => exchange.rowOf(id)))
    expect(await archive.set({ enabled: false })).toMatchObject({ enabled: false })
    expect(exchange.subscribed()).toBe(false)
    expect(await archive.coverage(BTC, 0, NOON)).toBeNull()
    await archive.set({ enabled: true })
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 5)))
  })

  it('录不了的品种：不让加并说明原因；设置里已经有的不反复试，读的时候当没在录', async () => {
    const PEPE = 'PEPEUSDT-PERP.OKX'
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const { archive, settings, waits } = await start(await tempDir(), exchange)
    exchange.state.refused = '价格的小数位多于 9 位'
    expect(await archive.set({ instruments: [BTC, PEPE] })).toMatchObject({ refused: '价格的小数位多于 9 位' })
    expect(settings.get().instruments).toEqual([BTC])
    await settings.set({ instruments: [BTC, PEPE] })
    const tried = waits.filter((ms) => ms < 60_000).length
    await archive.set({ days: 1 })
    await settled(async () => {
      const status = await archive.status()
      expect(status.available && status.items[1].error).toBe('价格的小数位多于 9 位')
    })
    expect(await archive.coverage(PEPE, 0, NOON)).toBeNull()
    expect(waits.filter((ms) => ms < 60_000).length).toBe(tried)
  })

  it('执行分析能按原来的数量精度读取已入库的其他场所，不开订阅、不越过总开关', async () => {
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const { archive, warehouse } = await start(await tempDir(), exchange)
    const instrument = '605990.XSHG'
    await warehouse.trades.append({
      instrument,
      source: 'sim',
      decimals: 2,
      rows: [
        { id: 41, count: 1, time: NOON - 2000, price: 25000000000, size: 12345, side: 'buy' },
        { id: 42, count: 1, time: NOON, price: 25010000000, size: 1000, side: 'sell' },
      ],
    })
    expect(await archive.trades(instrument, NOON - 2000, NOON - 1)).toEqual([
      { id: '41', time: NOON - 2000, price: 25, amount: 123.45, side: 'buy' },
    ])
    expect(await archive.trades('605990.XSHE', NOON - 2000, NOON)).toEqual([])
    expect(await archive.coverage(instrument, NOON - 2000, NOON)).toBeNull()
    await archive.set({ enabled: false })
    expect(await archive.trades(instrument, NOON - 2000, NOON)).toEqual([])
  })
  it('去掉的品种不再录、数据留着；加回来接着录', async () => {
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const { archive, warehouse } = await start(await tempDir(), exchange)
    exchange.push(...range(1, 5).map((id) => exchange.rowOf(id)))
    await archive.set({ instruments: [] })
    expect(await archive.coverage(BTC, 0, NOON)).toBeNull()
    expect(await warehouse.trades.runs(BTC)).toMatchObject([{ firstId: 1, lastId: 5 }])
    await archive.set({ instruments: [BTC] })
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 5)))
  })

  it('清空：盘上与内存里的都没了，之后从新的一笔录起', async () => {
    const exchange = fakeExchange({ first: 1, last: 0, at: every2s(NOON - 700 * SECOND) })
    const { archive, warehouse } = await start(await tempDir(), exchange)
    exchange.push(...range(1, 5).map((id) => exchange.rowOf(id)))
    await archive.clear(() => warehouse.clear())
    expect(await idsOf(archive)).toEqual([])
    exchange.push(exchange.rowOf(6))
    expect(await idsOf(archive)).toEqual([6])
  })
})

describe('并过的成交跨两批往回补', () => {
  it.each([902, 903, 904])('从 %s 往回补：同一毫秒、同价、同向的 2、3 号都算一笔，量不变', async (top) => {
    // 一批 90 页、每页 10 笔：从 903 往回，第一批到 3 号，2 号在下一批。
    const start0 = NOON - 3000 * SECOND
    const exchange = fakeExchange({
      first: 1,
      last: top - 1,
      at: (id) => start0 + (id === 3 ? 2 : id) * 2 * SECOND,
    })
    const page = exchange.port.page
    exchange.port.page = async (...args) =>
      (await page(...args)).map((row) => (row.id === 3 ? { ...row, price: 102e9, side: 'buy' } : row))
    const { archive } = await start(await tempDir(), exchange)
    exchange.push(exchange.rowOf(top))
    await settled(async () => expect((await idsOf(archive))[0]).toBe(1))
    const at = exchange.state.at(2)
    const rows = (await archive.volumeAtPrice(BTC, at, at, 1))!
    expect(rows).toMatchObject([{ trades: 1, volume: 0.02 }])
    expect((await idsOf(archive)).length).toBe(top - 1)
  })
})

describe('sealPages', () => {
  const row = (id: number, time = 0, price = 1): TradeRow => ({ id, count: 1, time, price, size: 1, side: 'buy' })

  it('同一毫秒同价同向的并成一行，号都算上', () => {
    expect(sealPages([{ before: 6, rows: [row(3), row(4), row(5, 1)] }], 0, 100, 9)).toEqual([
      { ...row(4), count: 2, size: 2 },
      row(5, 1),
    ])
  })

  it('够老的空号算进后面那一笔；还新的整段先不要', () => {
    const pages = [{ before: 8, rows: [row(3), row(6, 5)] }]
    expect(sealPages(pages, 0, 100, 9)).toEqual([row(3), { ...row(6, 5), id: 7, count: 4 }])
    // 6 号前面的空号还新；够老的 7 号空着、后面接的那一段却是刚来的。
    expect(sealPages(pages, 0, 4, 9)).toBeNull()
    expect(sealPages(pages, 0, 6, 9)).toBeNull()
    // 顶上不空，只有中间那一处空号还新。
    expect(sealPages([{ ...pages[0], before: 7 }], 0, 4, 9)).toBeNull()
  })

  it('某一页少给、跟下一页接不上：只要前面接得上的', () => {
    const pages = [
      { before: 21, rows: [row(18, 3), row(19, 4), row(20, 5)] },
      { before: 11, rows: [row(9, 1), row(10, 2)] },
    ]
    expect(sealPages(pages, 0, 100, 9)!.map((item) => item.id)).toEqual([18, 19, 20])
  })
})
