// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { bullParams } from '../bull-history-model'
import { tableData } from '../table-rows'
import { BullHistoryView } from './BullHistoryView'

beforeAll(() => activateLocale('zh-CN'))

const table = {
  dataset: 'cn.bullHistory',
  asOf: 0,
  availableAt: 0,
  source: { provider: 'sim', fallback: false },
  rows: [
    {
      rank: 1,
      symbol: '600999.XSHG',
      name: '*ST模拟超长简称退市整理股份',
      startDate: '2026-07-09',
      peakDate: '2026-09-17',
      changePercent: 12.3456,
      limitUps: 18,
      maxStreak: 12,
      theme: '固态电池',
      ongoing: false,
      archiveFrom: '2025-09-22',
    },
    {
      rank: 2,
      symbol: '301999.XSHE',
      name: '模拟次新',
      startDate: '2026-10-21',
      peakDate: '2026-10-23',
      changePercent: 0.0321,
      limitUps: 0,
      maxStreak: 0,
      theme: null,
      ongoing: true,
      archiveFrom: '2025-09-22',
    },
  ],
}

const render = (params: Record<string, string> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <BullHistoryView
        data={tableData(table)}
        params={bullParams(params)}
        onParam={() => {}}
        onShow={() => ({ ok: true })}
      />
    </I18nProvider>,
  )

describe('历史牛股件（#2729）', () => {
  it('写明存档从哪天起、段数与进行中；进行中的见顶日带标，没有题材写「—」；N 的三档都在', () => {
    const html = render()
    expect(html).toContain('日线存档从 2025-09-22 起')
    expect(html).toContain('进行中')
    expect(html).toContain('2026-10-23 进行中')
    expect(html).toContain('固态电池')
    expect(html).toContain('—')
    for (const label of ['10 日', '20 日', '60 日']) expect(html).toContain(label)
  })

  it('筛到一段都没有时写空态，说清只在前 N 段里筛', () => {
    const html = render({ year: '2024' })
    expect(html).toContain('只在前 2 段里筛')
  })
})
