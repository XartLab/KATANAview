// SPDX-License-Identifier: AGPL-3.0-only
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { waveExamples, waveGroups, waveOverview } from '../design/account-board/wave'

describe('工作区组件白板', () => {
  it('总览和五个分组各覆盖一次同一批用例', () => {
    const ids = [...waveExamples.keys()].sort()
    expect(ids).toHaveLength(12)
    expect(waveGroups).toHaveLength(6)
    for (const overview of [true, false]) {
      const pieces = waveGroups.filter(([name]) => (name === waveOverview) === overview).flatMap(([, parts]) => parts)
      expect(pieces.map(([id]) => id).sort()).toEqual(ids)
    }
  })

  it.each([
    ['ticker', 'ticker-tape'],
    ['detail', 'symbol-info', 'key-stats', 'performance-strip'],
    ['sequence', 'sequence-nav'],
    ['freshness', 'freshness-badge'],
    ['note', 'symbol-note-trigger'],
    ['risk', 'k-meter-track', '125%'],
    ['stats', 'metric-card-grid', 'metric-card'],
    ['calendar', 'calendar-heatmap', 'calendar-cell'],
    ['alerts', 'data-grid-body', '价格提醒', '成交提醒'],
    ['monitor', 'k-sysmon-body', '急停'],
    ['report', 'strategy-report', '交易列表'],
    ['trace', 'trace-waterfall', 'trace-span', 'trace-details'],
  ])('%s 渲染真实库组件', (key, ...markers) => {
    const id = 'wave-' + key
    const html = renderToStaticMarkup(createElement(waveExamples.get(id)!, { id }))
    for (const marker of markers) expect(html.includes(marker), marker).toBe(true)
  })
})
