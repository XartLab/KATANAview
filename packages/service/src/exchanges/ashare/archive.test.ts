// SPDX-License-Identifier: AGPL-3.0-only
// 每日存档（#447）：存一天读回来一样、坏文件当没有、没定的那天不存；定时：启动只补缺的天、上游没有的那天不再问、别的失败过 30 分钟再试、
// 09:26 存昨日涨停的竞价快照。数据目录用临时目录，时钟注入。不连外网。
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetTable } from '@katanaview/market/wire/dataset'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { startFakeAshare } from '../../dev/fake-ashare.ts'
import { createArchive } from './archive.ts'
import { replaceFile } from './replace-file.ts'
import { AUCTION_KEY, recentTradingDays, startDailyArchive } from './daily.ts'
import { UpstreamError } from '../http.ts'
import { isBackground } from '../../priority.ts'
import { ashareAdapter } from './index.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00。 */
const EVENING = utc('2026-10-22T12:00:00')
const signal = new AbortController().signal

let folder: string | undefined
afterEach(async () => {
  // 连接器的后台写盘可能还没收完，删不掉就等一下再删。
  if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 10 })
  folder = undefined
})

const table = (dataset: string, date: string): DatasetTable => ({
  dataset,
  asOf: utc(`${date}T07:00:00`),
  availableAt: utc(`${date}T07:00:00`),
  source: { provider: 'test', fallback: false },
  rows: [{ symbol: '600519.XSHG', note: date }],
})

/** 手动拨的时钟：every 记下 tick，测试自己调。 */
function manualClock(start: number) {
  let at = start
  const ticks: (() => void)[] = []
  const clock: ServiceClock = {
    now: () => at,
    every: (_ms, tick) => {
      ticks.push(tick)
      return () => {}
    },
  }
  return { clock, set: (time: number) => (at = time), tick: () => ticks.forEach((tick) => tick()) }
}

/** 等定时的这一轮跑完（一轮里是一串 await）。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('存档', () => {
  it('同一份同时写几次：都写成，留下的是最后那次，没有剩下的临时文件', async () => {
    folder = await mkdtemp(join(tmpdir(), 'ashare-archive-'))
    const archive = createArchive({ dataDir: folder, now: () => EVENING })
    const nth = (index: number) => ({
      ...table('cn.limitUp', '2026-10-22'),
      rows: [{ index, pad: 'x'.repeat(index * 9_999) }],
    })
    await Promise.all(Array.from({ length: 12 }, (_, index) => archive.write('2026-10-22', 'cn.limitUp', nth(index))))
    expect(await archive.read('2026-10-22', 'cn.limitUp')).toEqual(nth(11))
    expect(await readdir(join(folder, 'ashare', 'archive', '2026-10-22'))).toEqual(['cn.limitUp.json'])
  })

  it('存一天、读回来一样；文件在 ashare/archive/{日期}/{编号}.json；坏文件当没有并记日志', async () => {
    folder = await mkdtemp(join(tmpdir(), 'ashare-archive-'))
    const logs: string[] = []
    const archive = createArchive({ dataDir: folder, now: () => EVENING, log: (text) => void logs.push(text) })
    await archive.write('2026-10-22', 'cn.limitUp', table('cn.limitUp', '2026-10-22'))
    expect(await archive.read('2026-10-22', 'cn.limitUp')).toEqual(table('cn.limitUp', '2026-10-22'))
    expect(
      JSON.parse(await readFile(join(folder, 'ashare', 'archive', '2026-10-22', 'cn.limitUp.json'), 'utf8')),
    ).toEqual(table('cn.limitUp', '2026-10-22'))
    expect(await archive.read('2026-10-21', 'cn.limitUp')).toBeNull()
    await writeFile(join(folder, 'ashare', 'archive', '2026-10-22', 'cn.limitUp.json'), '{"dataset":')
    expect(await archive.read('2026-10-22', 'cn.limitUp')).toBeNull()
    expect(logs).toHaveLength(1)
  })

  it('15:05 之后才算定了：之前每次都问上游、不存；之后问一次存下，再取读存档', async () => {
    let at = utc('2026-10-22T07:04:00')
    let loads = 0
    const archive = createArchive({ now: () => at })
    const load = async () => (loads++, table('cn.limitUp', '2026-10-22'))
    await archive.through('cn.limitUp', '2026-10-22', load)
    await archive.through('cn.limitUp', '2026-10-22', load)
    expect(loads).toBe(2)
    expect(await archive.read('2026-10-22', 'cn.limitUp')).toBeNull()
    at = utc('2026-10-22T07:05:00')
    await archive.through('cn.limitUp', '2026-10-22', load)
    await archive.through('cn.limitUp', '2026-10-22', load)
    expect(loads).toBe(3)
  })

  it('存着的那份不全就当没有、重新问，问来的不全就不存', async () => {
    const archive = createArchive({ now: () => utc('2026-10-22T08:00:00') })
    const bad = { ...table('cn.limitUp', '2026-10-22'), rows: [] }
    const good = table('cn.limitUp', '2026-10-22')
    const whole = (item: { rows: readonly unknown[] }) => item.rows.length > 0
    await archive.write('2026-10-22', 'cn.limitUp', bad)
    expect(await archive.through('cn.limitUp', '2026-10-22', async () => bad, whole)).toEqual(bad)
    expect(await archive.through('cn.limitUp', '2026-10-22', async () => good, whole)).toEqual(good)
    expect(await archive.read('2026-10-22', 'cn.limitUp')).toEqual(good)
  })

  it('存着的那份不好、重新问又失败：给修过的旧存档，不让这一天打不开；给不出修过的才报错', async () => {
    const archive = createArchive({ now: () => utc('2026-10-22T08:00:00') })
    const old = table('cn.limitUp', '2026-10-22')
    await archive.write('2026-10-22', 'cn.limitUp', old)
    const gone = async (): Promise<DatasetTable> => {
      throw new UpstreamError('gone')
    }
    const mend = (stored: DatasetTable): DatasetTable => ({
      ...stored,
      source: { provider: 'test', fallback: false, incomplete: 'mended' },
    })
    const ask = (fix?: typeof mend, load = gone) => archive.through('cn.limitUp', '2026-10-22', load, () => false, fix)
    expect((await ask(mend)).source.incomplete).toBe('mended')
    expect((await ask(mend)).rows).toEqual(old.rows)
    // 快过保留期时上游回一张空的：同样不拿它顶。
    expect((await ask(mend, async () => ({ ...old, rows: [] }))).rows).toEqual(old.rows)
    await expect(ask()).rejects.toThrow('gone')
    // 修过的只是这次给的，存档不动。
    expect(await archive.read('2026-10-22', 'cn.limitUp')).toEqual(old)
  })

  it('两个进程同时写同一份：各用各的临时文件，不留下来', async () => {
    folder = await mkdtemp(join(tmpdir(), 'ashare-archive-'))
    const file = join(folder, 'a.json')
    const used = new Set<string>()
    const move = async (from: string, to: string) => (used.add(from), rename(from, to))
    await Promise.all(Array.from({ length: 8 }, (_, index) => replaceFile(file, String(index), { rename: move })))
    expect(used.size).toBe(8)
    expect([...used].every((name) => name.includes(`.${process.pid}.`))).toBe(true)
    expect(await readdir(folder)).toEqual(['a.json'])
  })

  it('改名遇上 EPERM（Windows 上有人正开着那个文件）等一下再试；一直不行就报错，临时文件删掉', async () => {
    folder = await mkdtemp(join(tmpdir(), 'ashare-archive-'))
    const file = join(folder, 'a.json')
    let left = 2
    const move = async (from: string, to: string) => {
      if (left-- > 0) throw Object.assign(new Error('busy'), { code: 'EPERM' })
      await rename(from, to)
    }
    await replaceFile(file, 'one', { rename: move, sleep: async () => {} })
    expect(await readFile(file, 'utf8')).toBe('one')
    left = Infinity
    await expect(replaceFile(file, 'two', { rename: move, sleep: async () => {} })).rejects.toThrow('busy')
    expect(await readdir(folder)).toEqual(['a.json'])
  })

  it('只读的第二个进程：存的只留在自己内存里，不动数据目录', async () => {
    folder = await mkdtemp(join(tmpdir(), 'ashare-archive-'))
    const archive = createArchive({
      dataDir: folder,
      now: () => EVENING,
      writer: { held: () => false, write: async () => undefined },
    })
    await archive.write('2026-10-22', 'cn.limitUp', table('cn.limitUp', '2026-10-22'))
    expect(await archive.read('2026-10-22', 'cn.limitUp')).toEqual(table('cn.limitUp', '2026-10-22'))
    expect(await readdir(folder)).toEqual([])
    // 数据目录里已经有的照样读得到。
    await mkdir(join(folder, 'ashare', 'archive', '2026-10-21'), { recursive: true })
    await writeFile(
      join(folder, 'ashare', 'archive', '2026-10-21', 'cn.limitUp.json'),
      JSON.stringify(table('cn.limitUp', '2026-10-21')),
    )
    expect(await archive.read('2026-10-21', 'cn.limitUp')).toEqual(table('cn.limitUp', '2026-10-21'))
  })

  it('给了数据目录：再开一个连接器取同一天，读存档不问上游', async () => {
    folder = await mkdtemp(join(tmpdir(), 'ashare-archive-'))
    const fake = await startFakeAshare({ now: () => EVENING })
    try {
      const open = () =>
        ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING, dataDir: folder }).open({
          now: () => EVENING,
          every: () => () => {},
        })
      const first = await open().query!('cn.limitUpReasons', { date: '2026-10-22' }, signal)
      const again = await open().query!('cn.limitUpReasons', { date: '2026-10-22' }, signal)
      expect(again).toEqual(first)
      expect(fake.requests.filter((path) => path.startsWith('/ths/'))).toHaveLength(1)
    } finally {
      await fake.close()
    }
  })
})

describe('定时存档', () => {
  it('正式装配：存着的涨停池有重复行，每日任务自己重取覆盖', async () => {
    const day = '2026-10-21'
    folder = await mkdtemp(join(tmpdir(), 'ashare-archive-'))
    const fake = await startFakeAshare({ now: () => EVENING })
    const at = { now: () => EVENING, every: () => () => {} }
    const open = (extra: { dataDir?: string; schedule?: ServiceClock }) =>
      ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING, ...extra }).open(at)
    try {
      const good = await open({}).query!('cn.limitUp', { date: day }, signal)
      expect(good.rows.length).toBeGreaterThan(1)
      const archive = createArchive({ dataDir: folder, now: () => EVENING })
      // 每日任务从最早的一天做起，请求之间真的隔着：别的都先存好，只剩这一份要取。
      const keys = ['cn.limitUp', 'cn.broken', 'cn.limitDown', 'cn.prevLimitUp', 'cn.limitUpReasons', 'cn.dragonTiger']
      for (const date of recentTradingDays('2026-10-22'))
        for (const key of keys) await archive.write(date, key, table(key, date))
      await archive.write(day, 'cn.limitUp', { ...good, rows: [good.rows[0], good.rows[0]] })
      open({ dataDir: folder, schedule: at })
      const symbols = async () => (await archive.read(day, 'cn.limitUp'))!.rows.map((row) => row.symbol)
      await expect.poll(symbols, { timeout: 4_000 }).toEqual(good.rows.map((row) => row.symbol))
    } finally {
      await fake.close()
    }
  })

  it('最近 30 个自然日里的交易日：国庆长假不算', () => {
    const days = recentTradingDays('2026-10-22')
    expect(days[0]).toBe('2026-09-23')
    expect(days).not.toContain('2026-10-01')
    expect(days.at(-1)).toBe('2026-10-22')
  })

  it('启动时只补存档里没有的天；没定的今天不存；下一轮不再重复问', async () => {
    const archive = createArchive({ now: () => utc('2026-10-22T03:00:00') })
    await archive.write('2026-10-21', 'cn.limitUp', table('cn.limitUp', '2026-10-21'))
    const asked: string[] = []
    const { clock, tick } = manualClock(utc('2026-10-22T03:00:00'))
    startDailyArchive({
      clock,
      archive,
      jobs: [
        {
          key: 'cn.limitUp',
          load: (date) =>
            archive.through('cn.limitUp', date, async () => (asked.push(date), table('cn.limitUp', date))),
        },
      ],
    })
    await settle()
    expect(asked).toEqual(recentTradingDays('2026-10-22').filter((day) => day !== '2026-10-21' && day !== '2026-10-22'))
    tick()
    await settle()
    expect(asked).toHaveLength(recentTradingDays('2026-10-22').length - 2)
  })

  it('存档的取数标成后台请求：各上游的请求口据此让用户正在看的请求先走', async () => {
    const start = utc('2026-10-22T12:00:00')
    const archive = createArchive({ now: () => start })
    const seen: boolean[] = []
    const { clock } = manualClock(start)
    startDailyArchive({
      clock,
      archive,
      jobs: [
        {
          key: 'cn.limitUp',
          load: async (date) => {
            seen.push(isBackground())
            return table('cn.limitUp', date)
          },
        },
      ],
    })
    await settle()
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every(Boolean)).toBe(true)
    // 定时任务之外不是后台。
    expect(isBackground()).toBe(false)
  })

  it('存着的那份有毛病：趁上游还留着重取覆盖；没修好的过 30 分钟再试，修好就不再问', async () => {
    const start = utc('2026-10-22T12:00:00')
    const archive = createArchive({ now: () => start })
    for (const date of recentTradingDays('2026-10-22'))
      await archive.write(date, 'cn.limitUp', table('cn.limitUp', date))
    const bad = { ...table('cn.limitUp', '2026-10-15'), rows: [{ bad: true }] }
    await archive.write('2026-10-15', 'cn.limitUp', bad)
    const asked: string[] = []
    let fixed = false
    const { clock, set, tick } = manualClock(start)
    startDailyArchive({
      clock,
      archive,
      jobs: [
        {
          key: 'cn.limitUp',
          lack: (item) => (item.rows[0]?.bad ? 'bad rows' : undefined),
          load: async (date) => {
            asked.push(date)
            if (fixed) await archive.write(date, 'cn.limitUp', table('cn.limitUp', date))
            return table('cn.limitUp', date)
          },
        },
      ],
    })
    await settle()
    tick()
    await settle()
    expect(asked).toEqual(['2026-10-15'])
    fixed = true
    set(start + 30 * 60_000)
    tick()
    await settle()
    set(start + 60 * 60_000)
    tick()
    await settle()
    expect(asked).toEqual(['2026-10-15', '2026-10-15'])
    expect(await archive.read('2026-10-15', 'cn.limitUp')).toEqual(table('cn.limitUp', '2026-10-15'))
  })

  it('上游没有这一天（non_trading_day）不再问；别的失败过 30 分钟再试', async () => {
    const start = utc('2026-10-22T12:00:00')
    const archive = createArchive({ now: () => start })
    const asked: string[] = []
    const { clock, set, tick } = manualClock(start)
    startDailyArchive({
      clock,
      archive,
      jobs: [
        {
          key: 'cn.limitUp',
          load: async (date) => {
            asked.push(date)
            if (date === '2026-09-23')
              throw new WireError('source_error', 'gone', { code: 'non_trading_day', text: 'gone' })
            if (date === '2026-09-24') throw new UpstreamError('timeout', 'timeout')
            await archive.write(date, 'cn.limitUp', table('cn.limitUp', date))
            return table('cn.limitUp', date)
          },
        },
      ],
    })
    await settle()
    const first = asked.length
    set(start + 10 * 60_000)
    tick()
    await settle()
    expect(asked).toHaveLength(first)
    set(start + 31 * 60_000)
    tick()
    await settle()
    expect(asked.slice(first)).toEqual(['2026-09-24'])
  })

  it('09:26 到 09:30 之间存一份昨日涨停池的竞价快照；09:30 以后不再存', async () => {
    const archive = createArchive({ now: () => utc('2026-10-22T01:27:00') })
    const { clock, set, tick } = manualClock(utc('2026-10-22T01:20:00'))
    let auctions = 0
    startDailyArchive({
      clock,
      archive,
      jobs: [],
      auction: async (date) => (auctions++, table('cn.prevLimitUp', date)),
    })
    await settle()
    expect(auctions).toBe(0)
    set(utc('2026-10-22T01:27:00'))
    tick()
    await settle()
    tick()
    await settle()
    expect(auctions).toBe(1)
    expect(await archive.read('2026-10-22', AUCTION_KEY)).toEqual(table('cn.prevLimitUp', '2026-10-22'))
    set(utc('2026-10-23T01:31:00'))
    tick()
    await settle()
    expect(auctions).toBe(1)
  })
})
