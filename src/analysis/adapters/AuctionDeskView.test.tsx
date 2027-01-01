// SPDX-License-Identifier: AGPL-3.0-only
import { querySimCnPremarket } from '@katanaview/market/sim'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { fractionRows, itemsOf } from '../auction-model'
import { AuctionDeskView, auctionColumnWidths } from './AuctionDeskView'

beforeAll(() => activateLocale('zh-CN'))

describe('AuctionDeskView 列宽（RC-20）', () => {
  it('默认排序的竞价金额与其余 4 字以上可排序列在宽格下留足排序箭头宽度，窄格保持 312px 四列预算', async () => {
    const wide = auctionColumnWidths(false)
    expect(wide.amount).toBeGreaterThanOrEqual(88)
    expect(wide.late).toBeGreaterThanOrEqual(84)
    expect(wide.fromOpen).toBeGreaterThanOrEqual(92)
    // 宽格 10 列总宽仍可在 980px 面板内不溢出。
    const wideTotal = Object.values(wide).reduce((sum, width) => sum + width, 0)
    expect(wideTotal).toBeLessThanOrEqual(980)

    const narrow = auctionColumnWidths(true)
    expect(narrow.name! + narrow.change! + narrow.trail! + narrow.fromOpen!).toBe(312)

    const at = { now: () => Date.parse('2026-12-22T20:00:00+08:00') }
    const raw = (await querySimCnPremarket(at, 'cn.auction', { date: '2026-12-18' })).rows
    const items = itemsOf(fractionRows(raw), new Set())
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <AuctionDeskView
          items={items}
          date="2026-12-18"
          requested=""
          asOf={Date.parse('2026-12-18T09:25:00+08:00')}
          now={at.now()}
          reason={null}
          stale={null}
          filters={{ tiers: [], sides: [], boards: [] }}
          onFilters={() => {}}
          pin
          onPin={() => {}}
          onLink={() => {}}
        />
      </I18nProvider>,
    )
    expect(html).toContain('竞价金额')
  })
})
