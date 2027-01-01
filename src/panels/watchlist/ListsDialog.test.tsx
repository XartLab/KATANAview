// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { TooltipProvider } from '@katana-ui/react'
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { resolveSettings } from '../kit/config'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { DEFAULT_WATCHLISTS } from '../kit/symbol/watchlists'
import { ListManager } from './ListsDialog'
import { watchlistSpec } from './spec'

function render(listSetting: string) {
  const host = { store: createStore({ prefs: { watchlists: DEFAULT_WATCHLISTS } }) } as unknown as PanelHost
  const ctx = {
    spec: watchlistSpec,
    settings: resolveSettings(watchlistSpec, { list: listSetting }),
    dispatch: () => {},
    openPanelDialog: () => {},
  } as unknown as PanelContext
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <TooltipProvider>
        <PanelHostContext value={host}>
          <ListManager ctx={ctx} />
        </PanelHostContext>
      </TooltipProvider>
    </I18nProvider>,
  )
}

describe('管理自选列表弹窗（#2807）', () => {
  it.each(['@all', '@ungrouped'])('处在虚拟视图 %s 时，不把第一个真实列表误标成「显示中」', (view) => {
    const html = render(view)
    expect(html).not.toContain('显示中')
    expect(html).not.toContain('is-current')
  })

  it('处在真实列表时，只把该列表标成「显示中」', () => {
    const html = render(DEFAULT_WATCHLISTS[0].id)
    expect(html).toContain('显示中')
    expect(html.match(/is-current/g)).toHaveLength(1)
  })
})
