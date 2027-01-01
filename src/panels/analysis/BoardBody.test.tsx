// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vite-plus/test'
import { boardText, BUILT_IN_BOARDS } from '../../analysis/board'
import { CN_PENDING } from '../../analysis/cn-pending'
import { i18n } from '../../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { BoardBody } from './BoardBody'
import { BoardLibrary } from './BoardLibrary'

it('盘前、盘中、盘后都保留断线横幅，不显示「未接入」', () => {
  const prefs = { connections: [], datasetSources: {}, myTools: [], appearance: {} }
  const host = { store: createStore({ prefs }) } as unknown as PanelHost
  const review = BUILT_IN_BOARDS.find((item) => item.id === 'cn-review')!.board
  for (const [page, { id, tiles }] of review.pages!.entries()) {
    const board = boardText({ ...review, page, tiles, pagePicked: true })
    const settings: PanelContext['settings'] = { board }
    const ctx = { instance: { id }, settings } as PanelContext
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <PanelHostContext value={host}>
          <BoardBody ctx={ctx} />
        </PanelHostContext>
      </I18nProvider>,
    )
    expect(html).toContain('未连接 A 股数据源')
    expect(html).not.toContain('未接入')
  }
})

it('组件库能查到待接组件，但不能把它们加成空格子', () => {
  const html = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <BoardLibrary used={new Set()} onAdd={() => {}} onClose={() => {}} />
    </I18nProvider>,
  )
  const disabled = html.match(/<button[^>]* disabled=""[^>]*>.*?<\/button>/gs) ?? []
  for (const item of CN_PENDING) expect(disabled.some((row) => row.includes(`<b>${i18n._(item.name)}</b>`))).toBe(true)
})
