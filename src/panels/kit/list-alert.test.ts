// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { listAlertHits, listAlertKey } from './list-alert'
import { applyWatchlistAction, decodeWatchlists, type Watchlist, type WatchlistAction } from './watchlists'

const base: Watchlist = {
  id: 'a',
  name: 'a',
  items: ['X1', 'X2', 'X3'].map((ref) => ({ type: 'symbol', ref })),
  sort: null,
}
let n = 0
const apply = (lists: Watchlist[], action: WatchlistAction) => applyWatchlistAction(lists, action, () => `w-${++n}`)
const day = () => '2026-11-11'
const q = (change: number) => ({ change, last: 100 })

describe('列表告警', () => {
  beforeAll(() => activateLocale('zh-CN'))
  it('涨跌幅的绝对值到了幅度才响（涨跌都算），今天响过的不再响，换一天再响', () => {
    let lists = apply([base], { type: 'listAlert', list: 'a', pct: 5 }).lists
    const changes = new Map([
      ['X1', q(5)],
      ['X2', q(-7.5)],
      ['X3', q(4.99)],
    ])
    expect(listAlertHits(lists[0], changes, day).map((hit) => hit.ref)).toEqual(['X1', 'X2'])
    lists = apply(lists, {
      type: 'listAlertFired',
      list: 'a',
      keys: [listAlertKey('X1', '2026-11-11')],
      day: '2026-11-11',
    }).lists
    expect(listAlertHits(lists[0], changes, day).map((hit) => hit.ref)).toEqual(['X2'])
    expect(listAlertHits(lists[0], changes, () => '2026-11-12').map((hit) => hit.ref)).toEqual(['X1', 'X2'])
    // 新的一天记下响过时，昨天的记录丢掉
    lists = apply(lists, { type: 'listAlertFired', list: 'a', keys: ['X2:2026-11-12'], day: '2026-11-12' }).lists
    expect(lists[0].alert?.fired).toEqual(['X2:2026-11-12'])
  })

  it('暂停了不响；没有行情的品种不响；改幅度重新生效（已响记录清掉）；删掉就没了', () => {
    let lists = apply([base], { type: 'listAlert', list: 'a', pct: 1 }).lists
    const changes = new Map([['X1', q(3)]])
    lists = apply(lists, { type: 'listAlertFired', list: 'a', keys: ['X1:2026-11-11'], day: '2026-11-11' }).lists
    expect(listAlertHits(lists[0], changes, day)).toEqual([])
    lists = apply(lists, { type: 'listAlert', list: 'a', pct: 2 }).lists
    expect(lists[0].alert).toEqual({ pct: 2 })
    expect(listAlertHits(lists[0], changes, day).map((hit) => hit.ref)).toEqual(['X1'])
    lists = apply(lists, { type: 'listAlertPause', list: 'a', paused: true }).lists
    expect(listAlertHits(lists[0], changes, day)).toEqual([])
    lists = apply(lists, { type: 'listAlertPause', list: 'a', paused: false }).lists
    expect(lists[0].alert).toEqual({ pct: 2 })
    expect(apply(lists, { type: 'listAlert', list: 'a', pct: null }).lists[0].alert).toBeUndefined()
  })

  it('幅度要大于 0、不超过 100；复制的列表不带告警；存档读回来；「已删除的品种」不能设', () => {
    for (const pct of [0, -1, 101, Number.NaN])
      expect(apply([base], { type: 'listAlert', list: 'a', pct }).result.ok).toBe(false)
    const withAlert = apply([base], { type: 'listAlert', list: 'a', pct: 3 }).lists
    expect(apply(withAlert, { type: 'duplicate', list: 'a' }).lists[1].alert).toBeUndefined()
    expect(decodeWatchlists(JSON.parse(JSON.stringify(withAlert)))[0].alert).toEqual({ pct: 3 })
    const gone = apply(withAlert, { type: 'clear', list: 'a' }).lists
    const id = gone.find((list) => list.deleted)!.id
    expect(apply(gone, { type: 'listAlert', list: id, pct: 3 }).result.ok).toBe(false)
  })
})
