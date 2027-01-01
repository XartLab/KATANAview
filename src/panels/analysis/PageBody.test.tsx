// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import type { UserPage } from '../../analysis/user-page'
import type { WebParams } from '../../analysis/web-page'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { PanelAction, PanelContext } from '../kit/types'
import { PageBody } from './PageBody'

const captured: { params?: WebParams; onZoom?: (next: number) => void } = {}
const state: {
  prefs: {
    userPages: UserPage[]
    connections: Record<string, unknown>
    datasetSources: Record<string, string>
    watchlists: { id: string; name: string; symbols: string[] }[]
  }
} = {
  prefs: {
    userPages: [],
    connections: {},
    datasetSources: {},
    watchlists: [{ id: 'default', name: '自选', symbols: [] }],
  },
}

vi.mock('@tanstack/react-store', () => ({
  useSelector: (_store: unknown, pick: (s: typeof state) => unknown) => pick(state),
}))
vi.mock('../kit/host', () => ({
  usePanelHost: () => ({
    store: {},
    watchlistAction: vi.fn(),
    userPageAction: vi.fn(),
  }),
}))
vi.mock('../../time/use-display-zone', () => ({ useDisplayZone: () => 'Asia/Shanghai' }))
vi.mock('./WebPageView', () => ({
  WebPageView: ({ params, onZoom }: { params: WebParams; onZoom: (next: number) => void }) => {
    captured.params = params
    captured.onZoom = onZoom
    return <div data-url={params.url} data-zoom={params.zoom} />
  },
}))

beforeAll(() => activateLocale('zh-CN'))

const makeCtx = (params: string, dispatch: (action: PanelAction) => void): PanelContext =>
  ({
    instance: { id: 'w-embed', kind: 'analysis', symbol: null, group: null },
    settings: { tool: 'page:pg-embed1', params },
    dispatch,
    openDialog: vi.fn(),
  }) as unknown as PanelContext

describe('自建嵌入页缩放参数（#3473）', () => {
  it('改缩放只存缩放值、不存网址；网址始终取自页面定义', () => {
    const dispatched: PanelAction[] = []
    state.prefs.userPages = [
      {
        id: 'pg-embed1',
        enabled: true,
        definition: {
          name: '外链页',
          template: 'embed',
          dataset: '',
          url: 'https://docs.example.org/new',
          columns: [],
          filters: [],
        },
      },
    ]
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <PageBody
          ctx={makeCtx('{"url":"https://stale.example.org/old","zoom":150}', (action) => dispatched.push(action))}
        />
      </I18nProvider>,
    )
    expect(html).toContain('data-url="https://docs.example.org/new"')
    expect(captured.params).toEqual({ preset: null, url: 'https://docs.example.org/new', zoom: 150 })
    captured.onZoom?.(125)
    captured.onZoom?.(100)
    expect(dispatched).toEqual([
      { type: 'set', key: 'params', value: '{"zoom":125}' },
      { type: 'set', key: 'params', value: '' },
    ])
  })
})
