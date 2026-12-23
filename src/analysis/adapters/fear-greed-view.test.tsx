// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { serverProblem } from '../../i18n/problem'
import type { TableData } from '../table-rows'
import { FearGreedBoardView } from './FearGreedBoardView'

// 恐贪指数的件（#2679）：取数停住（定时刷新失败、留着上一次的表）时要写停更说明，不能让读数看着像还在更新（#2683 评审）。

const DAY = 86_400_000
const rows = Array.from({ length: 80 }, (_, at) => ({
  date: new Date(Date.UTC(2026, 0, 1) + at * DAY).toISOString().slice(0, 10),
  risingShare: (at * 37) % 100,
  newHigh100: (at * 13) % 90,
  limitUp: (at * 7) % 50,
  limitDown: (at * 3) % 10,
  sealRate: (at * 11) % 100,
  maxStreak: 2 + (at % 6),
}))
const data = (stale: TableData['stale']): TableData => ({
  rows,
  fields: null,
  reason: null,
  stale,
  incomplete: null,
  exchangeZone: null,
  cn: true,
})
const render = (value: TableData) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <FearGreedBoardView data={value} asOf={null} />
    </I18nProvider>,
  )

describe('FearGreedBoardView', () => {
  it('取数停住时写停更说明，读数照最后一次的表画', () => {
    const html = render(data({ at: Date.UTC(2026, 3, 1, 6, 32), reason: serverProblem('连接断了') }))
    expect(html).toContain('kc-stale-note')
    expect(html).toContain('连接断了')
    expect(html).toContain('kc-an-fg-score')
  })

  it('取数正常时没有停更说明', () => {
    expect(render(data(null))).not.toContain('kc-stale-note')
  })
})
