// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { PanelContext } from '../kit/types'
import { activateLocale, i18n } from '../../i18n/i18n'
import { DataStatusBody } from './DataStatusBody'
import { useDataStatus } from './use-data-status'

vi.mock('./use-data-status', () => ({ useDataStatus: vi.fn() }))

const show = () =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <DataStatusBody ctx={{} as PanelContext} />
    </I18nProvider>,
  )

describe('数据面板的限速队列行', () => {
  beforeEach(async () => {
    await activateLocale('zh-CN')
    vi.mocked(useDataStatus).mockReturnValue({
      status: {
        warehouse: 'none',
        at: 1,
        datasets: [],
        queues: [
          { source: 'binance', scope: 'spot', queued: 2 },
          { source: 'binance', scope: 'perp', queued: 3 },
        ],
      },
      declared: [],
      failed: false,
      updatedAt: 1,
      refresh: () => {},
      replace: () => {},
    })
  })

  it('shows one Binance queue row with each scope and waiting count when there are no datasets', () => {
    const html = show()
    expect(html).toContain('data-queue-source="binance"')
    expect(html).toContain('data-col="queue"')
    expect(html).toContain('spot: 2, perp: 3')
    expect(html.match(/data-queue-source="binance"/g)).toHaveLength(1)
    expect(html).not.toContain('还没有接数据源')
  })

  it('keeps queued counts off data rows from the same source', () => {
    vi.mocked(useDataStatus).mockReturnValue({
      status: {
        warehouse: 'ready',
        at: 2,
        datasets: [
          {
            id: 'one',
            schema: 'ohlcv-1d',
            instrument: 'BTC',
            source: 'binance',
            coverage: null,
            gapCount: 0,
            gapDays: 0,
            gaps: [],
            lastFetch: null,
            outcomes: [],
            outcomesTotal: 0,
            light: 'ok',
          },
          {
            id: 'two',
            schema: 'trades',
            instrument: 'BTC',
            source: 'binance',
            coverage: null,
            gapCount: 0,
            gapDays: 0,
            gaps: [],
            lastFetch: null,
            outcomes: [],
            outcomesTotal: 0,
            light: 'ok',
          },
        ],
        queues: [
          { source: 'binance', scope: 'spot', queued: 2 },
          { source: 'binance', scope: 'perp', queued: 3 },
        ],
      },
      declared: [],
      failed: false,
      updatedAt: 2,
      refresh: () => {},
      replace: () => {},
    })
    const html = show()
    expect(html.match(/data-queue-source="binance"/g)).toHaveLength(1)
    expect(html).toContain('spot: 2, perp: 3')
    expect(html.match(/data-queue-count="true"/g)).toHaveLength(3)
    expect(html.match(/<span data-queue-count="true">—<\/span>/g)).toHaveLength(2)
  })
})
