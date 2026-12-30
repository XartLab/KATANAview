// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { InboxEntry } from './inbox'
import { foldOutages, settledUnread } from './inbox-outages'

const at = (ts: number, title: string, patch: Partial<InboxEntry> = {}): InboxEntry => ({
  id: String(ts),
  ts,
  source: 'alerts',
  title,
  body: title,
  files: [],
  readAt: null,
  origin: { kind: 'manual' },
  ...patch,
})
const down = (ts: number, who = 'source:okx') => at(ts, `连接断线：${who}`)
const up = (ts: number, who = 'source:okx') => at(ts, `连接恢复：${who}`)
const brief = (entries: InboxEntry[]) =>
  foldOutages(entries).map((row) =>
    row.kind === 'entry' ? row.entry.title : [row.subject, ...row.outages.map((o) => [o.from, o.to])],
  )

it('一次断线到恢复合成一行；连着几次并在一起，两个连接交错着断也各并各的', () => {
  expect(brief([up(2), down(1)])).toEqual([['source:okx', [1, 2]]])
  expect(brief([up(8), up(7, 'engine'), down(6, 'engine'), down(5), up(4), down(3)])).toEqual([
    ['source:okx', [5, 8], [3, 4]],
    ['engine', [6, 7]],
  ])
})

it('还没恢复的照旧单独一条、不标已读；别的消息隔开就另起一行', () => {
  const fill = at(5, '提醒触发：BTC')
  const list = [down(9), up(8), down(7), fill, up(4), down(3)]
  expect(brief(list)).toEqual(['连接断线：source:okx', ['source:okx', [7, 8]], '提醒触发：BTC', ['source:okx', [3, 4]]])
  expect(settledUnread(list)).toEqual(['8', '7', '4', '3'])
})

it('断得久提醒了两次算同一次；断开那条翻不到时只写恢复；已读的不重复标；别的来源同名标题不管', () => {
  expect(brief([up(3), down(2), down(1)])).toEqual([['source:okx', [1, 3]]])
  expect(brief([up(3)])).toEqual([['source:okx', [null, 3]]])
  expect(settledUnread([{ ...up(2), readAt: 9 }, down(1)])).toEqual(['1'])
  const other = at(1, '连接恢复：x', { source: 'agent' })
  expect(brief([other])).toEqual(['连接恢复：x'])
})
