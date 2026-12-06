// SPDX-License-Identifier: AGPL-3.0-only
// 公告归类与「取全了没有」对上金样例（#2745）。cn-announcements.vectors.json 由 packages/market/scripts/cn_announcements_vectors.py 写出：
// classify 是巨潮真实标题的手工标注（带公告编号），window / complete / coverage / scan 是脚本自己用 Python 算的，不读 TS 实现。
import { describe, expect, it } from 'vite-plus/test'
import {
  announcementCoverage,
  announcementWindow,
  classifyAnnouncement,
  scanAnnouncements,
  scanComplete,
  type AnnouncementPageRow,
} from './cn-announcements'
import vectors from './cn-announcements.vectors.json'

describe('公告归类（金样例：巨潮真实标题，手工标注）', () => {
  it.each(vectors.classify)('$type ← $title', ({ title, type }) => {
    expect(classifyAnnouncement(title)).toBe(type)
  })

  it('七类都有样例（撤掉哪一类的规则都会红）', () => {
    expect(new Set(vectors.classify.map((item) => item.type))).toEqual(
      new Set(['severeAbnormal', 'abnormal', 'regulatory', 'suspend', 'resume', 'holdings', 'other']),
    )
  })
})

describe('取数的时间段（金样例：Python 独立算）', () => {
  it.each(vectors.window)('$name', ({ now, requested, expected }) => {
    expect(announcementWindow(now, requested)).toEqual(expected)
  })
})

describe('取全了没有（金样例：Python 独立算）', () => {
  it.each(vectors.complete)('$name', ({ from, last, expected }) => {
    expect(scanComplete(from, last)).toBe(expected)
  })

  it.each(vectors.coverage)('覆盖范围：$name', ({ window, readAt, scan, expected }) => {
    expect(announcementCoverage(window, readAt, scan)).toEqual(expected)
  })

  it.each(vectors.scan)('翻页：$name', async ({ pages, from, maxPages, expected }) => {
    const fetched: number[] = []
    const result = await scanAnnouncements<AnnouncementPageRow>(
      async (page) => {
        fetched.push(page)
        return pages[page - 1] ?? { rows: [], hasMore: false }
      },
      from,
      maxPages,
    )
    expect({
      ids: result.rows.map((row) => row.id),
      pages: result.pages,
      complete: result.complete,
      oldest: result.oldest,
    }).toEqual(expected)
    expect(fetched).toEqual(Array.from({ length: expected.pages }, (_, i) => i + 1))
  })

  it('每翻完一页报一次进度，没翻完的那几次 complete 是 false', async () => {
    const seen: boolean[] = []
    const pages = vectors.scan[2].pages
    await scanAnnouncements<AnnouncementPageRow>(
      async (page) => pages[page - 1],
      vectors.scan[2].from,
      10,
      (progress) => seen.push(progress.complete),
    )
    expect(seen).toEqual([false, false, true])
  })
})
