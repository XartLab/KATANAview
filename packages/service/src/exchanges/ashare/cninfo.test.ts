// SPDX-License-Identifier: AGPL-3.0-only
// 巨潮公告的取数（#2745）：翻到时间段开头为止、一天一天问、多问明天的、翻到上限写没取全、第一遍等不到翻完先给翻到的、
// 翻完以后只接新的、接不严才重翻、取不到照原因报。上游用桩（不连网）：按表单里的披露日与页码从一张公告清单里切页。
// 归类与判定本身的金样例在市场包 cn-announcements.test.ts。
import { describe, expect, it, vi } from 'vite-plus/test'
import type { CnAnnouncementsCoverage } from '@katanaview/market/wire/cn/premarket'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import type { Provider } from '../http.ts'
import { createCninfo } from './cninfo.ts'

const beijing = (text: string) => Date.parse(`${text}+08:00`)
/** 2026-12-04（周五）北京时间 20:00：时间段是当天 15:00 以来，晚上披露的上游记到 12-05 00:00。 */
const NOW = beijing('2026-12-04T20:00:00')
const FROM = beijing('2026-12-04T15:00:00')
const MIDNIGHT = beijing('2026-12-05T00:00:00')
const MINUTE = 60_000

type Item = { id: number; time: number; title?: string }
const day = (time: number) => new Date(time + 8 * 3_600_000).toISOString().slice(0, 10)

/** 上游桩：items 可以中途改（新来、撤下）；fail 是抛的错；hold 里的「披露日:页码」要等放行才回。 */
function stub(items: Item[], hold: readonly string[] = []) {
  const upstream = { items, fail: null as Error | null, asked: [] as string[], release: () => {} }
  const gate = new Promise<void>((resolve) => (upstream.release = resolve))
  const provider: Provider = {
    rate: () => ({
      rpm: null,
      burst: 1,
      tokens: 1,
      queued: 0,
      inflight: 0,
      oldestWaitMs: null,
      etaMs: 0,
      cooling: null,
      minute: { sent: 0, limited: 0, rejected: 0, remaining: null },
    }),
    async request<T>(_url: string, parse: (body: Uint8Array) => T | Promise<T>, init?: { body?: string }): Promise<T> {
      const form = new URLSearchParams(init?.body)
      const [first, last] = form.get('seDate')!.split('~')
      const n = Number(form.get('pageNum'))
      const key = `${last.slice(5)}:${n}`
      upstream.asked.push(key)
      if (hold.includes(key)) await gate
      if (upstream.fail) throw upstream.fail
      const all = upstream.items
        .filter((item) => day(item.time) >= first && day(item.time) <= last)
        .sort((a, b) => b.time - a.time || b.id - a.id)
      const body = {
        totalAnnouncement: all.length,
        hasMore: n * 30 < all.length,
        announcements: all.slice((n - 1) * 30, n * 30).map((item) => ({
          secCode: '600519',
          secName: 'Fake Moutai',
          announcementId: String(item.id),
          announcementTitle: item.title ?? `Fake ${item.id}`,
          announcementTime: item.time,
          adjunctUrl: '',
          announcementType: '01010503',
        })),
      }
      return parse(new TextEncoder().encode(JSON.stringify(body)))
    },
    optional: () => Promise.reject(new Error('unused')),
    health: () => ({ state: 'ok', failures: 0, reason: null, until: 0 }),
  }
  return { provider, upstream }
}

/** 从 start 起每条早一分钟的 count 条，编号从 id 往下。 */
const minutes = (count: number, start: number, id = 10_000): Item[] =>
  Array.from({ length: count }, (_, i) => ({ id: id - i, time: start - i * MINUTE }))

const coverageOf = (table: DatasetTable) => (table as { coverage?: CnAnnouncementsCoverage }).coverage!

describe('巨潮公告的取数', () => {
  it('翻到早于收盘就停；晚上披露、记到次日 00:00 的也在；提醒只给归得进类的，公告总数写在表头', async () => {
    const { provider, upstream } = stub([
      { id: 20_001, time: MIDNIGHT, title: '关于收到中国证券监督管理委员会立案告知书的公告' },
      { id: 20_000, time: MIDNIGHT },
      { id: 19_000, time: NOW - MINUTE, title: '关于股票交易异常波动的公告' },
      ...minutes(100, FROM + 40 * MINUTE),
    ])
    const cninfo = createCninfo(provider, { now: () => NOW })
    const all = await cninfo.query('all', undefined)
    // 12-04 的第 2 页跨过 15:00，第 3 页不该翻；12-05 只有一页。
    expect(upstream.asked.toSorted()).toEqual(['12-04:1', '12-04:2', '12-05:1'])
    expect(coverageOf(all)).toEqual({ from: FROM, to: NOW, reached: FROM, complete: true, scanned: 44 })
    expect(all.source.incomplete).toBeUndefined()
    expect(all.rows.every((row) => (row.time as number) >= FROM)).toBe(true)
    // 同一次翻页：换成提醒不再问上游。
    const reminders = await cninfo.query('reminders', undefined)
    expect(reminders.rows.map((row) => row.type)).toEqual(['regulatory', 'abnormal'])
    expect(coverageOf(reminders).scanned).toBe(44)
    expect(upstream.asked).toHaveLength(3)
  })

  it('翻到上游的上限（100 页）还没到起点：没取全，写查到哪一刻，source.incomplete 写原因', async () => {
    const seconds = Array.from({ length: 3100 }, (_, i) => ({ id: 10_000 - i, time: NOW - i * 1000 }))
    const { provider, upstream } = stub(seconds)
    const table = await createCninfo(provider, { now: () => NOW }).query('all', undefined)
    expect(upstream.asked).toHaveLength(101)
    expect(coverageOf(table)).toEqual({
      from: FROM,
      to: NOW,
      reached: NOW - 2999 * 1000,
      complete: false,
      scanned: 3000,
    })
    expect(table.source.incomplete).toContain('100-page limit')
  })

  it('第一遍等不到翻完：先给翻到的（没取全），后台接着翻，翻完的下一次给全的', async () => {
    const { provider, upstream } = stub(minutes(40, NOW), ['12-04:2'])
    const cninfo = createCninfo(provider, { now: () => NOW, firstWaitMs: 10 })
    const first = await cninfo.query('all', undefined)
    expect(coverageOf(first)).toMatchObject({ complete: false, reached: NOW - 29 * MINUTE, scanned: 30 })
    expect(first.source.incomplete).toContain('Still paging')
    upstream.release()
    await vi.waitFor(async () => expect(coverageOf(await cninfo.query('all', undefined)).complete).toBe(true))
    expect((await cninfo.query('all', undefined)).rows).toHaveLength(40)
  })

  it('明天那一段还没看全时，不说查到了更早的哪一刻', async () => {
    const { provider } = stub([...minutes(5, NOW), { id: 20_000, time: MIDNIGHT }], ['12-05:1'])
    const table = await createCninfo(provider, { now: () => NOW, firstWaitMs: 10 }).query('all', undefined)
    expect(coverageOf(table)).toMatchObject({ complete: false, reached: NOW })
  })

  it('翻完以后一分钟内给同一份；过了一分钟只看第一页，把新来的接上，读取时刻跟着走', async () => {
    let at = NOW
    const { provider, upstream } = stub(minutes(40, NOW))
    const cninfo = createCninfo(provider, { now: () => at })
    await cninfo.query('all', undefined)
    expect(upstream.asked).toHaveLength(3)
    at = NOW + 59_000
    expect((await cninfo.query('all', undefined)).availableAt).toBe(NOW)
    expect(upstream.asked).toHaveLength(3)
    at = NOW + 60_000
    upstream.items = [{ id: 11_000, time: at - 1000 }, ...upstream.items]
    const next = await cninfo.query('all', undefined)
    expect(upstream.asked.slice(3).toSorted()).toEqual(['12-04:1', '12-05:1'])
    expect(next).toMatchObject({ availableAt: at, rows: [{ id: '11000' }, ...Array(40).fill({})] })
  })

  it('接不严（有公告撤下）：手里的一份读取时刻不动，满 5 分钟在后台从头重翻', async () => {
    let at = NOW
    const { provider, upstream } = stub(minutes(40, NOW))
    const cninfo = createCninfo(provider, { now: () => at })
    await cninfo.query('all', undefined)
    upstream.items = upstream.items.slice(1)
    at = NOW + 60_000
    expect(await cninfo.query('all', undefined)).toMatchObject({ availableAt: NOW })
    at = NOW + 5 * 60_000
    await vi.waitFor(async () => {
      const table = await cninfo.query('all', undefined)
      expect(table.availableAt).toBe(at)
      expect(table.rows).toHaveLength(39)
    })
  })

  it('第一页就出错：照上游的原因报；下一次重新翻', async () => {
    const { provider, upstream } = stub(minutes(3, NOW))
    upstream.fail = new Error('boom')
    const cninfo = createCninfo(provider, { now: () => NOW })
    await expect(cninfo.query('all', undefined)).rejects.toThrow('boom')
    upstream.fail = null
    expect(coverageOf(await cninfo.query('all', undefined)).complete).toBe(true)
  })

  it('第一遍翻到一半出错：给翻到的、写明第几页为什么；下一次从头重翻', async () => {
    let at = NOW
    const { provider, upstream } = stub(minutes(40, NOW), ['12-04:2'])
    const cninfo = createCninfo(provider, { now: () => at })
    const pending = cninfo.query('all', undefined)
    await vi.waitFor(() => expect(upstream.asked).toHaveLength(3))
    upstream.fail = new Error('boom')
    upstream.release()
    const half = await pending
    expect(half.rows).toHaveLength(30)
    expect(half.source.incomplete).toContain('2026-12-04 page 2 failed (boom)')
    upstream.fail = null
    at = NOW + 60_000
    await vi.waitFor(async () => expect(coverageOf(await cninfo.query('all', undefined)).complete).toBe(true))
  })

  it('翻完过一遍、之后取不到：每次都照原因报错（前端留旧数写停更），不悄悄给旧表；取成了恢复', async () => {
    let at = NOW
    const { provider, upstream } = stub(minutes(3, NOW))
    const cninfo = createCninfo(provider, { now: () => at })
    await cninfo.query('all', undefined)
    upstream.fail = new Error('upstream down')
    at = NOW + 6 * 60_000
    await expect(cninfo.query('all', undefined)).rejects.toThrow('upstream down')
    await expect(cninfo.query('all', undefined)).rejects.toThrow('upstream down')
    await expect(cninfo.latest()).rejects.toThrow('upstream down')
    upstream.fail = null
    expect((await cninfo.query('all', undefined)).availableAt).toBe(at)
  })

  it('写了日子：那一天的全部，不多问明天；还没到的日子报 not_ready', async () => {
    const { provider, upstream } = stub(minutes(40, beijing('2026-12-03T12:00:00')))
    const cninfo = createCninfo(provider, { now: () => NOW })
    expect((await cninfo.query('all', '2026-12-03')).rows).toHaveLength(40)
    expect(upstream.asked).toEqual(['12-03:1', '12-03:2'])
    await expect(cninfo.query('all', '2026-12-05')).rejects.toMatchObject({ reason: { code: 'not_ready' } })
  })

  it('周一盘前：周五 15:00 以来一天一段；过去的日子 5 分钟才再看一次，今天与明天一分钟一次', async () => {
    let at = beijing('2026-12-07T08:30:00')
    const { provider, upstream } = stub([
      { id: 4, time: beijing('2026-12-07T00:00:00') },
      { id: 3, time: MIDNIGHT },
      { id: 2, time: FROM + MINUTE },
      { id: 1, time: FROM - MINUTE },
    ])
    const cninfo = createCninfo(provider, { now: () => at })
    const table = await cninfo.query('all', undefined)
    expect(table.rows.map((row) => row.id)).toEqual(['4', '3', '2'])
    expect(upstream.asked.toSorted()).toEqual(['12-04:1', '12-05:1', '12-06:1', '12-07:1', '12-08:1'])
    at += MINUTE
    expect((await cninfo.query('all', undefined)).availableAt).toBe(at)
    expect(upstream.asked.slice(5).toSorted()).toEqual(['12-07:1', '12-08:1'])
    at += 4 * MINUTE
    await cninfo.query('all', undefined)
    expect(upstream.asked).toHaveLength(12)
  })

  it('重点资讯拿的是到此刻最新的 90 条，不含记到明天的；跟提醒共用一次翻页，凑够 90 条就给', async () => {
    const { provider, upstream } = stub([{ id: 20_000, time: MIDNIGHT }, ...minutes(200, NOW)], ['12-04:4'])
    const cninfo = createCninfo(provider, { now: () => NOW })
    const latest = await cninfo.latest()
    expect(latest.rows.map((row) => row.id)).toEqual(minutes(90, NOW).map((item) => String(item.id)))
    expect(latest.source).toEqual({ provider: 'cninfo', fallback: false })
    upstream.release()
    await cninfo.query('reminders', undefined)
    expect(upstream.asked.filter((key) => key.startsWith('12-04')).length).toBe(7)
  })

  it('重点资讯不够 90 条又没翻完：写明只看到哪里；翻完了就不写', async () => {
    const { provider, upstream } = stub(minutes(40, NOW), ['12-04:2'])
    const cninfo = createCninfo(provider, { now: () => NOW, firstWaitMs: 10 })
    const first = await cninfo.latest()
    expect(first.rows).toHaveLength(30)
    expect(first.source.incomplete).toContain('Still paging')
    upstream.release()
    await vi.waitFor(async () => expect((await cninfo.latest()).rows).toHaveLength(40))
    expect((await cninfo.latest()).source.incomplete).toBeUndefined()
  })

  it('重点资讯等不到第一页：报没取到，不当成没有公告', async () => {
    const { provider } = stub(minutes(40, NOW), ['12-04:1'])
    const cninfo = createCninfo(provider, { now: () => NOW, firstWaitMs: 10 })
    await expect(cninfo.latest()).rejects.toMatchObject({ reason: { code: 'preparing' } })
  })
})
