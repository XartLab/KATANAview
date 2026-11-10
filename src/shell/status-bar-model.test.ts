// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { startReplay } from '../connections/replay'
import { feedsReading, statusSegments } from './status-bar-model'

describe('底栏状态段', () => {
  it('没有回放时只有 SERVICE 与 FEEDS，回放段不渲染', () => {
    expect(statusSegments({ replay: null })).toEqual(['service', 'feeds'])
  })

  it('回放中多出 REPLAY 段，排在最后', () => {
    const replay = startReplay({ session: 1, scope: 'single', owner: 'p1', start: 0, step: 60_000, speed: 1 }, 1_000)
    expect(statusSegments({ replay })).toEqual(['service', 'feeds', 'replay'])
  })

  it('FEEDS 读数是已连接数 / 总数', () => {
    expect(feedsReading({ counts: { error: 1, connecting: 1, connected: 2, off: 1 } })).toEqual({
      connected: 2,
      total: 5,
    })
    expect(feedsReading({ counts: { error: 0, connecting: 0, connected: 0, off: 0 } })).toEqual({
      connected: 0,
      total: 0,
    })
  })
})
