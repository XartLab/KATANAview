// SPDX-License-Identifier: AGPL-3.0-only
// 公告归类、时间段与「取全了没有」对上金样例（#2745）。cn-announcements.vectors.json 由 packages/market/scripts/cn_announcements_vectors.py 写出：
// classify 是巨潮真实标题的手工标注（带公告编号），window / complete / days / scan 是脚本自己用 Python 算的，不读 TS 实现。
import { describe, expect, it } from 'vite-plus/test'
import {
  announcementWindow,
  classifyAnnouncement,
  isDateOnly,
  isSupportingDocument,
  mergeAnnouncementDays,
  refreshAnnouncements,
  scanAnnouncements,
  scanComplete,
  type AnnouncementPage,
  type AnnouncementPageRow,
} from './cn-announcements'
import vectors from './cn-announcements.vectors.json'
import { CN_ANNOUNCEMENT_TYPES } from './wire/cn/premarket'

type Page = AnnouncementPage<AnnouncementPageRow>
const EMPTY: Page = { rows: [], hasMore: false, total: 0 }

describe('公告归类（金样例：巨潮真实标题，手工标注）', () => {
  it.each(vectors.classify)('$type ← $title', ({ title, type }) => {
    expect(classifyAnnouncement(title)).toBe(type)
  })

  it('每一类都有样例（撤掉哪一类的规则都会红）', () => {
    expect(new Set(vectors.classify.map((item) => item.type))).toEqual(new Set(CN_ANNOUNCEMENT_TYPES))
  })

  it('中介机构的配套文件认得出；公司自己的公告（含券商当发行人的）不算', () => {
    const title = (id: string) => vectors.classify.find((item) => item.id === id)!.title
    expect(isSupportingDocument(title('1225735516'))).toBe(true)
    expect(isSupportingDocument('华泰联合证券有限责任公司关于上海微创电生理医疗科技股份有限公司问询函的回复')).toBe(
      true,
    )
    expect(isSupportingDocument('东兴证券股份有限公司关于公司A股股票连续停牌的提示性公告')).toBe(false)
    expect(isSupportingDocument(title('1225710264'))).toBe(false)
  })
})

describe('取数的时间段（金样例：Python 独立算）', () => {
  it.each(vectors.window)('$name', ({ now, requested, expected }) => {
    expect(announcementWindow(now, requested)).toEqual(expected)
  })

  it('只写了日子的是北京时间 00:00:00 整', () => {
    expect(isDateOnly(Date.parse('2026-12-22T00:00:00+08:00'))).toBe(true)
    expect(isDateOnly(Date.parse('2026-12-22T00:00:01+08:00'))).toBe(false)
  })
})

describe('取全了没有（金样例：Python 独立算）', () => {
  it.each(vectors.complete)('$name', ({ from, last, expected }) => {
    expect(scanComplete(from, last)).toBe(expected)
  })

  it.each(vectors.days)('几天合起来：$name', ({ window, readAt, days, expected }) => {
    // 每天放一条行，合出来的条数就是看过的条数。
    const scans = days.map(
      (day) =>
        day && {
          ...day,
          rows: [{ id: String(day.oldest), time: day.oldest }],
          seen: new Set<string>(),
          pages: 1,
          total: 1,
        },
    )
    const merged = mergeAnnouncementDays(window, readAt, scans)
    expect(merged.coverage).toEqual({ ...expected, scanned: days.filter(Boolean).length })
    const times = merged.rows.map((row) => row.time)
    expect(times).toEqual([...times].sort((a, b) => b - a))
  })

  it.each(vectors.scan)('翻页：$name', async ({ pages, from, maxPages, expected }) => {
    const fetched: number[] = []
    const progress: boolean[] = []
    const result = await scanAnnouncements(
      async (n) => {
        fetched.push(n)
        return pages[n - 1] ? { ...pages[n - 1], total: 9 } : EMPTY
      },
      from,
      maxPages,
      (scan) => progress.push(scan.complete),
    )
    expect({
      ids: result.rows.map((row) => row.id),
      pages: result.pages,
      complete: result.complete,
      oldest: result.oldest,
    }).toEqual(expected)
    expect(fetched).toEqual(Array.from({ length: expected.pages }, (_, i) => i + 1))
    // 每翻完一页报一次进度，最后一次才可能是取全。
    expect(progress).toHaveLength(expected.pages)
    expect(progress.slice(0, -1).every((complete) => !complete)).toBe(true)
  })
})

describe('接上新来的公告', () => {
  const row = (id: string, time: number) => ({ id, time })
  /** 上一次翻完：d、c、b、a 四条，上游说一共 4 条。 */
  const base = async () => scanAnnouncements(async () => ({ rows: list('dcba'), hasMore: false, total: 4 }), 0, 9)
  const list = (ids: string) => Array.from(ids, (id) => row(id, id.charCodeAt(0)))
  const run = async (pages: Page[], from = 0) => {
    let asked = 0
    const scan = await refreshAnnouncements(async () => pages[asked++] ?? EMPTY, await base(), from, 9)
    return { ids: scan?.rows.map((item) => item.id).join('') ?? null, asked }
  }

  it('总数没变：只看第一页；多了两条、正好找到两条：接在前面', async () => {
    expect(await run([{ rows: list('dc'), hasMore: true, total: 4 }])).toEqual({ ids: 'dcba', asked: 1 })
    expect(await run([{ rows: list('fe'), hasMore: true, total: 6 }])).toEqual({ ids: 'fedcba', asked: 1 })
  })

  it('一页接不满就接着翻', async () => {
    const pages = [
      { rows: list('gf'), hasMore: true, total: 7 },
      { rows: list('ed'), hasMore: true, total: 7 },
    ]
    expect(await run(pages)).toEqual({ ids: 'gfedcba', asked: 2 })
  })

  it('接不严就要从头重翻：多了三条只找到两条、有公告撤下、撤一条又来一条、上游没给总数', async () => {
    const twoPages = [
      { rows: list('fe'), hasMore: true, total: 7 },
      { rows: list('dc'), hasMore: true, total: 7 },
    ]
    expect((await run(twoPages)).ids).toBeNull()
    expect((await run([{ rows: list('cb'), hasMore: false, total: 3 }])).ids).toBeNull()
    expect((await run([{ rows: list('ec'), hasMore: true, total: 4 }])).ids).toBeNull()
    expect((await run([{ rows: list('ed'), hasMore: true, total: null }])).ids).toBeNull()
  })

  it('早于起点的新公告算进核对的条数，但不留在表里', async () => {
    const pages = [{ rows: [row('e', 101), row('z', -5)], hasMore: true, total: 6 }]
    expect(await run(pages)).toEqual({ ids: 'edcba', asked: 1 })
  })
})
