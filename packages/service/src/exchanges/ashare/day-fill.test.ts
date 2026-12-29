// SPDX-License-Identifier: AGPL-3.0-only
// 日线自动补缺（#2499）：断了续、查过才写、状态。
import { mkdtemp, rm } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeLake } from '@katanaview/data-engine'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken, MAIN_PRINCIPAL } from '../../access.ts'
import { createService } from '../../server.ts'
import { goodHeaders, send } from '../../test-support.ts'
import { UpstreamError } from '../http.ts'
import { checkDay, NEIGHBOR_DAYS, ROW_DROP_LIMIT } from './day-check.ts'
import { dayBarsState } from './day-status.ts'
import { createDayBars, createDayBarsStore, lakeDirOf, latestPackageDay, wantedDays, type DayRow } from './day-bars.ts'
import { createAshareHistoryAdmin } from './history-admin.ts'
import type { PackageRow } from './tdx-package.ts'

/** 2026-11-20 周五，北京 20:00。 */
const NOW = Date.parse('2026-11-20T12:00:00Z')
const DAYS = wantedDays('2026-11-20')

const bar = (
  symbol: string,
  patch: Partial<Record<'open' | 'high' | 'low' | 'close' | 'volume', number>> = {},
): DayRow => {
  const { open = 10, high = 11, low = 9, close = 10, volume = 100 } = patch
  return [symbol, '名', open, high, low, close, 10, volume, volume * 10]
}
const stocks = (count: number): DayRow[] => Array.from({ length: count }, (_, i) => bar(`${600000 + i}.XSHG`))
const packageRows = (count: number, patch: Partial<PackageRow> = {}): PackageRow[] =>
  Array.from({ length: count }, (_, i) => ({
    venue: 'XSHG',
    code: String(600000 + i),
    name: '名',
    prevClose: 10,
    open: 10,
    high: 11,
    low: 9,
    close: 10,
    volume: 100,
    amount: 1000,
    ...patch,
  }))

/** 内存存档里先放好这些天。 */
async function storeWith(dates: readonly string[], count = 100) {
  const store = createDayBarsStore({})
  for (const date of dates) await store.write({ date, rows: stocks(count) })
  return store
}

let folder = ''
afterEach(async () => {
  if (!folder) return
  closeLake(lakeDirOf(folder))
  await rm(folder, { recursive: true, force: true })
  folder = ''
})

describe('一天的数进湖前的检查', () => {
  const id = (rows: DayRow[], neighbor: number | null = null) =>
    checkDay('2026-11-20', rows, neighbor === null ? null : { date: '2026-11-19', rows: neighbor })
      ?.id.split('.')
      .at(-1)

  it('正常行与停牌行（开高低、量额是 0，收 = 昨收）都过', () => {
    expect(id([bar('600000.XSHG'), bar('600001.XSHG', { open: 0, high: 0, low: 0, volume: 0 })])).toBeUndefined()
  })

  it.each([
    ['停牌行收是 0', { open: 0, high: 0, low: 0, close: 0, volume: 0 }],
    ['开是 0 而高低不是', { open: 0 }],
    ['低比开高', { low: 10.5, open: 10, close: 10.6 }],
    ['低比收高', { low: 9.5, close: 9 }],
    ['高比开低', { high: 10.5, open: 10.8 }],
    ['高比收低', { high: 10.5, close: 10.8 }],
    ['负价', { low: -1 }],
    ['不是数', { high: Number.NaN }],
    ['没开盘却有成交', { open: 0, high: 0, low: 0, volume: 1 }],
  ])('%s：不过', (_, patch) => {
    expect(id([bar('600000.XSHG', patch)])).toBe('prices')
  })

  it('代码重复、一只都没有：不过', () => {
    expect(id([bar('600000.XSHG'), bar('600000.XSHG')])).toBe('duplicate')
    expect(id([])).toBe('empty')
  })

  it('股票数比临近一天少过界才不过；没有临近的不比', () => {
    const edge = 1000 * (1 - ROW_DROP_LIMIT)
    expect(id(stocks(edge), 1000)).toBeUndefined()
    expect(id(stocks(edge - 1), 1000)).toBe('rows')
    expect(id(stocks(1))).toBeUndefined()
  })
})

describe('补缺', () => {
  it('没过检查的不写、记原因，过 30 分钟再取；别的日子照补', async () => {
    let now = NOW
    let broken = true
    const asked: string[] = []
    const store = await storeWith(DAYS.slice(2))
    const bars = createDayBars({
      store,
      now: () => now,
      fetchDay: async (date) => {
        asked.push(date)
        return packageRows(100, date === DAYS[0] && broken ? { low: 12 } : {})
      },
    })
    await bars.sync()
    expect(asked).toEqual([DAYS[0], DAYS[1]])
    expect(await store.read(DAYS[0]!)).toBeNull()
    expect(await store.read(DAYS[1]!)).not.toBeNull()
    expect(await bars.status()).toMatchObject({
      state: 'down',
      missing: 1,
      lastError: { id: 'service.ashare.history.check.prices', values: { date: DAYS[0], count: 100 } },
      retryAt: NOW + 30 * 60_000,
    })
    broken = false
    await bars.sync()
    expect(asked).toHaveLength(2)
    now += 30 * 60_000
    await bars.sync()
    expect(await bars.status()).toMatchObject({
      state: 'ok',
      missing: 0,
      lastError: null,
      retryAt: null,
      lastOkAt: now,
    })
  })

  it('跟湖里临近的一天比股票数：残的不写', async () => {
    const store = await storeWith(DAYS.slice(1))
    await createDayBars({ store, now: () => NOW, fetchDay: async () => packageRows(90) }).sync()
    expect(await store.read(DAYS[0]!)).toBeNull()
  })

  it(`临近的一天隔 ${NEIGHBOR_DAYS} 个交易日以内才比`, async () => {
    for (const [gap, written] of [
      [NEIGHBOR_DAYS, false],
      [NEIGHBOR_DAYS + 1, true],
    ] as const) {
      const store = await storeWith([DAYS[gap]!])
      await createDayBars({
        store,
        now: () => NOW,
        fetchDay: async (date) => {
          if (date !== DAYS[0]) throw new UpstreamError('超时', 'timeout')
          return packageRows(90)
        },
      }).sync()
      expect((await store.read(DAYS[0]!)) !== null).toBe(written)
    }
  })

  it('空湖的第一天没得比；昨收跟前一天收盘不等（除权、停牌）照写', async () => {
    const store = createDayBarsStore({})
    await createDayBars({
      store,
      now: () => NOW,
      fetchDay: async (date) => {
        if (date < DAYS[1]!) throw new UpstreamError('超时', 'timeout')
        return packageRows(3, { prevClose: date === DAYS[0] ? 20 : 10 })
      },
    }).sync()
    expect(await store.days()).toEqual([DAYS[1], DAYS[0]])
  })

  it('重启后只补还缺的日子（湖和休市记录都在盘上）', async () => {
    folder = await mkdtemp(join(tmpdir(), 'fill-'))
    const open = () => createDayBarsStore({ dataDir: folder, now: () => NOW })
    const run = async (script: Record<string, PackageRow[] | null>) => {
      const asked: string[] = []
      await createDayBars({
        store: open(),
        now: () => NOW,
        fetchDay: async (date) => {
          asked.push(date)
          if (!(date in script)) throw new UpstreamError('超时', 'timeout')
          return script[date]!
        },
      }).sync()
      return asked
    }
    // DAYS[5] 早于三天前：404 记成休市；DAYS[1] 那次没通，这一轮停下。
    await open().write({ date: DAYS[0]!, rows: stocks(3) })
    await open().write({ date: DAYS[2]!, rows: stocks(3) })
    expect(await run({})).toEqual([DAYS[1]])
    const full = packageRows(3)
    expect(await run({ [DAYS[1]!]: full, [DAYS[3]!]: full, [DAYS[4]!]: full, [DAYS[5]!]: null })).toEqual(
      DAYS.slice(1, 7).filter((date) => date !== DAYS[2]),
    )
    expect(await run({})).toEqual([DAYS[6]])
  })
})

describe('状态', () => {
  const state = (missing: string[], failed: string[], upstreamDown = false) =>
    dayBarsState({ missing, expected: 'b', failed: new Set(failed), upstreamDown })

  it('不缺 ok；有能取的 filling；最新一天失败且没别的能取（或上游不通）down', () => {
    expect(state([], [])).toBe('ok')
    expect(state(['b', 'a'], [])).toBe('filling')
    expect(state(['a'], ['a'])).toBe('filling')
    expect(state(['b', 'a'], ['b'])).toBe('filling')
    expect(state(['b'], ['b'])).toBe('down')
    expect(state(['b', 'a'], ['b', 'a'])).toBe('down')
    expect(state(['b', 'a'], ['b'], true)).toBe('down')
    expect(state(['a'], ['a'], true)).toBe('filling')
  })

  it('上游不通：down，带原因；取到一天就回到 filling', async () => {
    let now = NOW
    let up = false
    const bars = createDayBars({
      store: createDayBarsStore({}),
      now: () => now,
      fetchDay: async (date) => {
        if (!up || date !== DAYS[0]) throw new UpstreamError('超时', 'timeout')
        return packageRows(3)
      },
    })
    await bars.sync()
    expect(await bars.status()).toMatchObject({
      state: 'down',
      latest: null,
      stored: 0,
      wanted: 260,
      missing: 260,
      lastOkAt: null,
      lastError: { id: 'service.ashare.history.fetch', values: { date: DAYS[0], error: '超时' } },
    })
    up = true
    now += 30 * 60_000
    await bars.sync()
    expect(await bars.status()).toMatchObject({ state: 'filling', latest: DAYS[0], stored: 1, lastOkAt: now })
  })

  it('current 是正在取的那天；写不进湖记成写的原因', async () => {
    const seen: (string | null)[] = []
    const memory = await storeWith(DAYS.slice(1))
    const bars = createDayBars({
      store: { ...memory, write: async () => Promise.reject(new Error('盘满')) },
      now: () => NOW,
      fetchDay: async () => {
        seen.push((await bars.status()).current)
        return packageRows(100)
      },
    })
    await bars.sync()
    expect(seen).toEqual([DAYS[0]])
    expect(await bars.status()).toMatchObject({
      current: null,
      lastError: { id: 'service.ashare.history.write', values: { error: '盘满' } },
    })
  })

  it('休市日不算缺，应有日往前挪；近三天没发布的算缺', async () => {
    const store = await storeWith(DAYS.slice(1))
    const bars = createDayBars({ store, now: () => NOW, fetchDay: async () => null })
    await bars.sync()
    expect(await bars.status()).toMatchObject({
      state: 'down',
      expected: DAYS[0],
      latest: DAYS[1],
      lastError: { id: 'service.ashare.history.unpublished' },
    })
    await store.markMissing(DAYS[0]!, '休市')
    expect(await bars.status()).toMatchObject({
      state: 'ok',
      expected: DAYS[1],
      wanted: 259,
      stored: 259,
      missing: 0,
      lastError: null,
    })
  })

  it('本机湖打不开：不抛，down 带原因，知道的照填', async () => {
    const store = { ...createDayBarsStore({}), days: async () => Promise.reject(new Error('别的进程占着')) }
    const bars = createDayBars({ store, now: () => NOW, fetchDay: async () => null })
    expect(await bars.status()).toMatchObject({
      state: 'down',
      latest: null,
      expected: DAYS[0],
      stored: 0,
      wanted: 260,
      missing: 260,
      lastError: { id: 'service.ashare.history.lake', values: { error: '别的进程占着' } },
    })
  })

  it('17:30 前不把当天算缺', async () => {
    const store = await storeWith(wantedDays('2026-11-19'))
    let now = Date.parse('2026-11-20T09:29:00Z')
    const bars = createDayBars({ store, now: () => now, fetchDay: async () => null })
    expect(await bars.status()).toMatchObject({ state: 'ok', expected: '2026-11-19', missing: 0 })
    now += 60_000
    expect(latestPackageDay(now)).toBe('2026-11-20')
    expect(await bars.status()).toMatchObject({ state: 'filling', expected: '2026-11-20', missing: 1 })
  })
})

describe('GET /ashare/history', () => {
  it('经服务走 HTTP：ui 拿到状态，agent 403，凭据不对 401', async () => {
    const token = generateToken()
    const agent = generateToken()
    const origin = 'http://localhost:5173'
    const bars = createDayBars({ store: await storeWith(DAYS.slice(1)), now: () => NOW, fetchDay: async () => null })
    const service = createService({
      token,
      allowedOrigins: [origin],
      version: '1',
      dev: {
        resolveToken: (given) => (given === agent ? { principal: MAIN_PRINCIPAL, role: 'agent' } : null),
        route: async () => false,
      },
      ashareRouting: createAshareHistoryAdmin(bars),
    })
    try {
      const port = await service.listen()
      const get = (bearer: string) =>
        send({ port, path: '/ashare/history', method: 'GET', headers: goodHeaders(port, origin, bearer) })
      const reply = await get(token)
      expect(reply.status).toBe(200)
      expect(JSON.parse(reply.body)).toEqual({
        state: 'filling',
        latest: DAYS[1],
        expected: DAYS[0],
        stored: 259,
        wanted: 260,
        missing: 1,
        current: null,
        lastOkAt: null,
        lastError: null,
        retryAt: null,
      })
      expect((await get(agent)).status).toBe(403)
      expect((await get(generateToken())).status).toBe(401)
    } finally {
      await service.close()
    }
  })

  const status = { state: 'ok' } as never
  const route = createAshareHistoryAdmin({ status: async () => status })
  const get = { method: 'GET' } as IncomingMessage

  it('只给 ui 角色、只读；别的路径不认', async () => {
    expect(await route(get, '/ashare/history', 'ui')).toEqual({ status: 200, body: status })
    expect(await route(get, '/ashare/history', 'agent' as never)).toMatchObject({ status: 403 })
    expect(await route({ method: 'PUT' } as IncomingMessage, '/ashare/history', 'ui')).toMatchObject({ status: 405 })
    expect(await route(get, '/ashare/routing', 'ui')).toBeNull()
  })
})
