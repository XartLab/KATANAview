// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, open, readdir, readFile, rm, truncate } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { isBackground } from '../priority.ts'
import { createTradeArchive, sealPages, type TradeArchive, type TradeArchivePort } from './trade-archive.ts'
import type { TradeRow } from './trade-frames.ts'
import { DEFAULT_TRADE_SETTINGS, openTradeSettings, type TradeSettingsData } from './trade-settings.ts'
import { openWarehouse } from './warehouse.ts'

const BTC = 'BTCUSDT-PERP.OKX'
const DAY = 86_400_000
/** 某个 UTC 日的中午。 */
const NOON = Date.UTC(2026, 11, 20, 12)
const SECOND = 1000

/** 假交易所：成交号从 1 起连着，第 i 笔在 start + i 秒；missing 里的号本来就没有。 */
function fakeExchange(options: { first: number; last: number; at: (id: number) => number }) {
  const state = { ...options, missing: new Set<number>(), pages: [] as number[], fail: 0, floor: 0, background: true }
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
    describe: async () => ({ decimals: 2 }),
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
  options: { now?: () => number; settings?: Partial<TradeSettingsData> } = {},
) {
  const now = options.now ?? (() => NOON)
  const warehouse = await openWarehouse({ dir: join(dir, 'warehouse'), now })
  const settings = await openTradeSettings(join(dir, 'trade-archive.json'))
  if (options.settings || settings.get() === DEFAULT_TRADE_SETTINGS)
    await settings.set({ instruments: [BTC], days: 1, ...options.settings })
  const waits: number[] = []
  const archive = createTradeArchive({
    store: warehouse.trades,
    settings,
    now,
    sleep: (ms, signal) => {
      waits.push(ms)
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
  return { archive, warehouse, settings, waits, stop, now }
}

const idsOf = async (archive: TradeArchive, from = 0, to = Infinity) =>
  (await archive.trades(BTC, from, to)).map((trade) => Number(trade.id))
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const settled = (check: () => unknown) => vi.waitFor(check, { timeout: 5000 })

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
    const at = bytes.indexOf(Buffer.from('28b52ffd', 'hex'), 200)
    const handle = await open(file, 'r+')
    await handle.write(Buffer.from([bytes[at + 30] ^ 0xff]), 0, 1, at + 30)
    await handle.close()
    exchange.state.last = 201
    const { archive } = await start(dir, exchange)
    await idsOf(archive)
    exchange.push(exchange.rowOf(202))
    await archive.set({ days: 1 })
    await settled(async () => expect(await idsOf(archive)).toEqual(range(1, 202)))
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

describe('逐笔存档：设置', () => {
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

describe('sealPages', () => {
  const row = (id: number, time = 0, price = 1): TradeRow => ({ id, count: 1, time, price, size: 1, side: 'buy' })

  it('同一毫秒同价同向的并成一行，号都算上', () => {
    expect(sealPages([{ before: 6, rows: [row(3), row(4), row(5, 1)] }], 0, 100)).toEqual([
      { ...row(4), count: 2, size: 2 },
      row(5, 1),
    ])
  })

  it('够老的空号算进后面那一笔；还新的整段先不要', () => {
    const pages = [{ before: 8, rows: [row(3), row(6, 5)] }]
    expect(sealPages(pages, 0, 100)).toEqual([row(3), { ...row(6, 5), id: 7, count: 4 }])
    expect(sealPages(pages, 0, 4)).toBeNull()
  })

  it('某一页少给、跟下一页接不上：只要前面接得上的', () => {
    const pages = [
      { before: 21, rows: [row(18, 3), row(19, 4), row(20, 5)] },
      { before: 11, rows: [row(9, 1), row(10, 2)] },
    ]
    expect(sealPages(pages, 0, 100)!.map((item) => item.id)).toEqual([18, 19, 20])
  })
})
