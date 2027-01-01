// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { feedNotes } from './feed-notes'

const ready = { state: 'ready', live: true, loadingHistory: false, exhausted: false } as const
const offline = { source: '本机日线', through: '2026-12-29', older: false }

describe('图上的行情提示', () => {
  afterEach(() => void vi.useRealTimers())

  it('行情断了：只留一句，离线数据和没取到更早的都不叠；图上是离线历史时写它停在哪天', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 30) })
    const down = { ...ready, live: false, historyError: '限流' }
    const message = '行情断了，数据停在 12-30 10:21，会自动重试'
    expect(feedNotes({ ...down, message })).toEqual({ down: message })
    expect(feedNotes({ ...down, message, offline: { ...offline, older: true } })).toEqual({ down: message })
    for (const said of [message, '行情断了，会自动重试'])
      expect(feedNotes({ ...down, message: said, offline })).toEqual({ down: '行情断了，数据停在 12-29，会自动重试' })
    expect(feedNotes({ ...down, message, offline: { ...offline, through: '2025-12-31' } })).toEqual({
      down: '行情断了，数据停在 2025-12-31，会自动重试',
    })
  })

  it('往回拖没取到：一短句，不带原因；行情好着时离线的那段照样标', () => {
    expect(feedNotes({ ...ready, historyError: '腾讯 K 线：连不上' })).toEqual({ older: '更早的没取到，往回拖再试' })
    expect(feedNotes({ ...ready, offline: { ...offline, older: true } })).toEqual({
      offline: '更早的 K 线是本机离线数据',
    })
    expect(feedNotes({ ...ready, live: false, offline })).toEqual({ offline: '本机离线数据，停在 2026-12-29' })
  })

  it('一切正常：什么都不写', () => {
    expect(feedNotes(ready)).toEqual({})
    expect(feedNotes(null)).toEqual({})
  })

  it('断线保留态写明「本机服务断了 / 行情断了 · 停在 HH:MM，正在重连」（#3881）', () => {
    const at = Date.UTC(2026, 11, 30, 14, 5)
    expect(feedNotes(ready, { reason: 'service', stoppedAt: at, zone: 'UTC' })).toEqual({
      down: '本机服务断了 · 停在 14:05，正在重连',
    })
    expect(feedNotes(ready, { reason: 'feed', stoppedAt: at, zone: 'UTC' })).toEqual({
      down: '行情断了 · 停在 14:05，正在重连',
    })
  })
})
