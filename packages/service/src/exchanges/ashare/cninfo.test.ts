// SPDX-License-Identifier: AGPL-3.0-only
// 巨潮公告的翻页（#2745）：翻到时间段开头为止、翻到上限写没取全、第一次取等不到翻完先给翻到的、取全以后隔 5 分钟才重翻。
// 上游用桩（不连网）：provider.request 按表单里的页码回一页。归类与判定本身的金样例在市场包 cn-announcements.test.ts。
import { describe, expect, it } from 'vite-plus/test'
import type { Provider } from '../http.ts'
import { createCninfo } from './cninfo.ts'

const beijing = (text: string) => Date.parse(`${text}+08:00`)
/** 2026-12-04（周五）北京时间 10:00：时间段是 12-03 15:00 以来。 */
const NOW = beijing('2026-12-04T10:00:00')
const FROM = beijing('2026-12-03T15:00:00')

type StubRow = { id: number; time: number; title?: string }

/** 上游桩：pages[n - 1] 是第 n 页；hold 里的页码要等放行才回。 */
function stub(pageOf: (n: number) => { rows: StubRow[]; hasMore: boolean }, hold = new Set<number>()) {
  const asked: number[] = []
  const waiting = new Map<number, () => void>()
  const provider: Provider = {
    async request<T>(_url: string, parse: (body: Uint8Array) => T, init?: { body?: string }): Promise<T> {
      const n = Number(new URLSearchParams(init?.body).get('pageNum'))
      asked.push(n)
      if (hold.has(n)) await new Promise<void>((resolve) => waiting.set(n, resolve))
      const { rows, hasMore } = pageOf(n)
      const body = {
        hasMore,
        announcements: rows.map((row) => ({
          secCode: '600519',
          secName: 'Fake Moutai',
          announcementId: String(row.id),
          announcementTitle: row.title ?? `Fake ${row.id}`,
          announcementTime: row.time,
          adjunctUrl: '',
          announcementType: '01010503',
        })),
      }
      return parse(new TextEncoder().encode(JSON.stringify(body)))
    },
    optional: () => Promise.reject(new Error('unused')),
    health: () => ({ state: 'ok', failures: 0, reason: null, until: 0 }),
  }
  return { provider, asked, release: (n: number) => waiting.get(n)?.() }
}

/** 一页 30 条、从 start 起每条早一分钟。 */
const minutes = (page: number, start: number) =>
  Array.from({ length: 30 }, (_, i) => ({ id: page * 100 + i, time: start - ((page - 1) * 30 + i) * 60_000 }))

describe('巨潮公告的翻页', () => {
  it('翻到早于起点就停：取全，coverage 从起点到读取时刻；行带按标题归的类别', async () => {
    // 第 1 页从 09:59 往前，第 2 页跨过 15:00，第 3 页不该翻。
    const { provider, asked } = stub((n) => ({
      rows:
        n === 1 ? [{ id: 1, time: NOW - 60_000, title: '关于股票交易异常波动的公告' }] : minutes(n, FROM + 40 * 60_000),
      hasMore: true,
    }))
    const table = await createCninfo(provider, { now: () => NOW }).query('all', undefined)
    expect(asked).toEqual([1, 2])
    expect(table.source.incomplete).toBeUndefined()
    expect((table as { coverage?: unknown }).coverage).toEqual({ from: FROM, to: NOW, reached: FROM, complete: true })
    expect(table.availableAt).toBe(NOW)
    expect(table.rows[0]).toMatchObject({ id: '1', type: 'abnormal' })
    expect(table.rows.every((row) => (row.time as number) >= FROM)).toBe(true)
  })

  it('翻到 100 页还没到起点：没取全，写查到哪一刻，source.incomplete 写原因', async () => {
    const { provider, asked } = stub((n) => ({ rows: [{ id: n, time: NOW - n * 60_000 }], hasMore: true }))
    const table = await createCninfo(provider, { now: () => NOW }).query('all', undefined)
    expect(asked).toHaveLength(100)
    expect((table as { coverage?: unknown }).coverage).toEqual({
      from: FROM,
      to: NOW,
      reached: NOW - 100 * 60_000,
      complete: false,
    })
    expect(table.source.incomplete).toContain('100-page limit')
    expect(table.rows).toHaveLength(100)
  })

  it('第一次取等不到翻完：先给翻到的（没取全），后台接着翻，翻完的下一次给全的', async () => {
    const { provider, release } = stub(
      (n) =>
        n === 1 ? { rows: minutes(1, NOW), hasMore: true } : { rows: [{ id: 999, time: FROM - 1 }], hasMore: false },
      new Set([2]),
    )
    const cninfo = createCninfo(provider, { now: () => NOW, firstWaitMs: 10 })
    const first = await cninfo.query('all', undefined)
    expect((first as { coverage?: { complete: boolean } }).coverage?.complete).toBe(false)
    expect(first.source.incomplete).toContain('Still paging')
    expect(first.rows).toHaveLength(30)
    release(2)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const second = await cninfo.query('all', undefined)
    expect((second as { coverage?: { complete: boolean } }).coverage?.complete).toBe(true)
    expect(second.source.incomplete).toBeUndefined()
  })

  it('取全以后 5 分钟内给同一份（读取时刻不变）；过了 5 分钟从头重翻，翻完之前先给上一份', async () => {
    let at = NOW
    const { provider, asked } = stub(() => ({ rows: [{ id: 1, time: FROM - 1 }], hasMore: false }))
    const cninfo = createCninfo(provider, { now: () => at })
    const first = await cninfo.query('all', undefined)
    at = NOW + 4 * 60_000
    const again = await cninfo.query('all', undefined)
    expect(again.availableAt).toBe(first.availableAt)
    expect(asked).toEqual([1])
    at = NOW + 5 * 60_000
    const meanwhile = await cninfo.query('all', undefined)
    expect(asked).toEqual([1, 1])
    expect(meanwhile.availableAt).toBe(first.availableAt)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const fresh = await cninfo.query('all', undefined)
    expect(fresh.availableAt).toBe(at)
  })

  it('第一页就出错：照上游的原因报；下一次重新翻', async () => {
    let fail = true
    const { provider } = stub(() => {
      if (fail) throw new Error('boom')
      return { rows: [], hasMore: false }
    })
    const cninfo = createCninfo(provider, { now: () => NOW })
    await expect(cninfo.query('all', undefined)).rejects.toThrow('boom')
    fail = false
    const table = await cninfo.query('all', undefined)
    expect((table as { coverage?: { complete: boolean } }).coverage?.complete).toBe(true)
  })

  it('有过完整的一份、之后重翻出错：照原因报错（前端留旧数写停更），不悄悄给旧表；翻成功后恢复', async () => {
    let at = NOW
    let fail = false
    const { provider } = stub(() => {
      if (fail) throw new Error('upstream down')
      return { rows: [{ id: 1, time: FROM - 1 }], hasMore: false }
    })
    const cninfo = createCninfo(provider, { now: () => at })
    await cninfo.query('all', undefined)
    fail = true
    at = NOW + 6 * 60_000
    await cninfo.query('all', undefined)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await expect(cninfo.query('all', undefined)).rejects.toThrow('upstream down')
    await expect(cninfo.query('all', undefined)).rejects.toThrow('upstream down')
    fail = false
    at = NOW + 12 * 60_000
    // 上面最后一次又起了一轮（还是失败的）：这一次收掉它；下一次起一轮成功的，翻完之前照旧报上一次的原因；翻完才恢复。
    await expect(cninfo.query('all', undefined)).rejects.toThrow('upstream down')
    await expect(cninfo.query('all', undefined)).rejects.toThrow('upstream down')
    await new Promise((resolve) => setTimeout(resolve, 0))
    const back = await cninfo.query('all', undefined)
    expect(back.availableAt).toBe(at)
  })
})
