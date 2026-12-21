// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import {
  append,
  emptyJournal,
  MAX_SUMMARY,
  parseKinds,
  since,
  type EventInput,
  type EventKind,
  type Journal,
} from './journal.ts'

// 事件流续传账的金样例（golden/journal.golden.json）：编号、缓冲挤掉最旧的、Last-Event-ID 续传补推哪些、什么时候先报缺口、按令牌的事件范围过滤。

const golden = JSON.parse(readFileSync(new URL('./golden/journal.golden.json', import.meta.url), 'utf8')) as {
  epoch: string
  capacity: number
  appends: EventInput[]
  expectIds: string[]
  expectFirstSummary: string
  resumes: {
    why: string
    lastEventId: string | null
    kinds: EventKind[]
    expect: { gap: string | null; ids: string[] }
  }[]
  kinds: { value: unknown; expect: EventKind[] | null }[]
}

const build = (): Journal =>
  golden.appends.reduce((journal, input) => append(journal, input, golden.capacity).journal, emptyJournal(golden.epoch))

describe('MCP 事件流续传账（金样例）', () => {
  it('编号是 <启动编号>-<序号>，缓冲只留最近的，摘要压成一行', () => {
    const journal = build()
    expect(journal.events.map((event) => event.id)).toEqual(golden.expectIds)
    expect(journal.seq).toBe(golden.appends.length)
    const first = append(emptyJournal('x'), golden.appends[0]!).event
    expect(first.summary).toBe(golden.expectFirstSummary)
  })

  for (const item of golden.resumes)
    it(`续传：${item.why}`, () => {
      const resume = since(build(), item.lastEventId, item.kinds)
      expect({ gap: resume.gap, ids: resume.events.map((event) => event.id) }).toEqual(item.expect)
    })

  it('事件范围：认得的类去重、固定次序；有认不得的整个不收', () => {
    for (const item of golden.kinds) expect(parseKinds(item.value), JSON.stringify(item.value)).toEqual(item.expect)
  })

  it('摘要太长截到上限，末尾带省略号', () => {
    const { event } = append(emptyJournal('x'), { kind: 'task', ref: 'r', summary: '字'.repeat(500), at: 0 })
    expect(event.summary.length).toBe(MAX_SUMMARY)
    expect(event.summary.endsWith('…')).toBe(true)
  })
})
