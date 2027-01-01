// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vite-plus/test'
import * as pending from '../../analysis/cn-pending'
import { i18n } from '../../i18n/i18n'
import type { PanelContext } from '../kit/types'
import { DataPanelBody } from './DataPanelBody'
import { useDataHealth } from './use-data-health'

vi.mock('./use-instrument-info', () => ({ useInstrumentInfo: () => () => ({ name: null, precision: 2 }) }))
vi.mock('./use-data-health', () => ({ useDataHealth: vi.fn() }))

function render(series: number | null) {
  vi.mocked(useDataHealth).mockReturnValue({
    health:
      series === null
        ? null
        : {
            warehouse: 'ready',
            at: 0,
            today: '2026-12-31',
            profile: { coverage: null, tradingDays: 0, badRows: 0, snapshotRows: 0, haltedDays: 0, minuteGaps: 0 },
            series,
            skipped: 0,
            groups: [],
          },
    running: false,
    failed: series === null,
    rerun: () => {},
  })
  const settings: PanelContext['settings'] = { page: 'health' }
  const ctx = { settings, instance: { symbol: null } } as PanelContext
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <DataPanelBody ctx={ctx} />
    </I18nProvider>,
  )
}

it.each([1, 0, null])('体检按清单逐行显示组件名与缺口，不依赖本机数据（序列数 %s）', (series) => {
  const section = render(series).match(/<section[^>]*aria-label="未接入的组件"[^>]*>.*?<\/section>/s)?.[0]
  expect(section).toBeDefined()
  expect(section).not.toContain('<button')
  const rows = section!.match(/<li\b[^>]*>.*?<\/li>/gs) ?? []
  expect(rows).toHaveLength(pending.CN_PENDING.length)
  for (const [index, item] of pending.CN_PENDING.entries()) {
    expect(rows[index]).toContain(`>${i18n._(item.name)}<`)
    expect(rows[index]).toContain(`>${i18n._(item.need)}<`)
  }
})

it('清单为空时体检整段不出现', () => {
  const list = vi.spyOn(pending, 'CN_PENDING', 'get').mockReturnValue([])
  try {
    const html = render(1)
    expect(html).toContain('体检全过')
    expect(html).not.toContain('未接入的组件')
  } finally {
    list.mockRestore()
  }
})
